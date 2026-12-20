// Small-increment 3D solid constitutive model in SI units.
// Hypoelastic deviatoric/volumetric Hooke law, incremental objective rotation,
// J2 radial return with Drucker-Prager pressure strength, hardening and thermal
// softening. Core-only: no DOM, renderer, database or Earth dataset. Inputs are
// never mutated; every function returns fresh data. This is a continuum
// material point, not a finite-element code, an EOS or a calibrated material.
//
// Conventions: Cauchy stress is tension-positive, pressure p = -tr(sigma)/3 is
// compression-positive. Tensors are row-major 9-number arrays. L = dv/dx has
// L[3*i+j] = d v_i / d x_j. Stress, pressure and moduli in Pa, energy density in
// J/m^3, temperature in K, density in kg/m^3, time in s.

/** Row-major 3x3 tensor, 9 numbers. */
export type Tensor3 = readonly number[]

export type Hardening =
  | {kind:'perfect'}
  /** Added strength = modulus * equivalent plastic strain (Pa). */
  | {kind:'linear',modulus:number}
  /** Added strength = saturation * (1 - exp(-rate * eps)) (Pa, dimensionless). */
  | {kind:'voce',saturation:number,rate:number}
  /** Added strength = coefficient * eps^exponent (Pa, 0 < exponent <= 1). */
  | {kind:'power',coefficient:number,exponent:number}

export interface PlasticMaterialSpec {
  /** kg/m^3 at the undeformed state. */
  density:number
  /** Pa. */
  bulkModulus:number
  /** Pa. */
  shearModulus:number
  /** Pa: von Mises strength at zero pressure, zero plastic strain, reference temperature. */
  cohesion:number
  /** Drucker-Prager slope d(strength)/d(pressure). Default 0 (pure J2). */
  frictionCoefficient?:number
  /** Pa: ceiling on cohesion + hardening + friction, before thermal softening. Default Infinity. */
  strengthLimit?:number
  hardening?:Hardening
  /** J/(kg K). Required when taylorQuinney > 0. */
  heatCapacity?:number
  /** K. Default 293.15. Thermal softening starts above it. */
  referenceTemperature?:number
  /** K. Strength reaches zero here. Default Infinity (no thermal softening). */
  meltTemperature?:number
  /** Exponent m in 1 - ((T-Tref)/(Tm-Tref))^m. Default 1. */
  thermalExponent?:number
  /** Fraction of plastic work converted to heat, [0,1]. Default 0 (isothermal). */
  taylorQuinney?:number
}

export interface PlasticMaterial {
  readonly density:number
  readonly bulkModulus:number
  readonly shearModulus:number
  readonly cohesion:number
  readonly frictionCoefficient:number
  readonly strengthLimit:number
  readonly hardening:Hardening
  readonly heatCapacity:number
  readonly referenceTemperature:number
  readonly meltTemperature:number
  readonly thermalExponent:number
  readonly taylorQuinney:number
}

export interface PlasticState {
  /** Spatial-frame Cauchy stress, Pa, tension positive. */
  stress:Tensor3
  /** Accumulated plastic strain tensor, rotated with the material (traceless). */
  plasticStrain:Tensor3
  /** Accumulated rotation from the reference configuration, orthogonal. */
  rotation:Tensor3
  /** Monotone: integral of sqrt(2/3)|Dp| dt. */
  equivalentPlasticStrain:number
  /** Monotone: cumulative dissipation, J/m^3. */
  plasticWork:number
  /** Cumulative stress work integral of sigma:D dt, J/m^3. */
  workDone:number
  temperature:number
  /** Current density, kg/m^3. */
  density:number
  /** Integral of tr(D) dt; positive is expansion. */
  volumetricStrain:number
  time:number
}

export interface PlasticStepOptions {
  /** 'exact' exponentiates the spin (Rodrigues); 'cayley' is the Hughes-Winget midpoint rule. Default 'exact'. */
  rotation?:'exact'|'cayley'
}

export interface PlasticStepDiagnostics {
  yielded:boolean
  /** Equivalent plastic strain increment. */
  plasticIncrement:number
  /** Dissipation increment, J/m^3 (end-of-step strength times plastic increment, never negative). */
  dissipation:number
  /** Temperature rise from plastic heating, K. */
  heating:number
  /** End-of-step strength, Pa. */
  yieldStrength:number
  trialEquivalentStress:number
  equivalentStress:number
  pressure:number
  /** Newton-free scalar solve iterations; 0 for an elastic step. */
  iterations:number
  strainIncrement:number
  rotationAngle:number
  workIncrement:number
  /** workIncrement - elastic energy change - dissipation. Zero for elastic steps. */
  energyResidual:number
  /** True when |D| dt exceeds 0.05: the small-increment assumption is not met. */
  largeIncrement:boolean
}

export interface PlasticStep {
  state:PlasticState
  diagnostics:PlasticStepDiagnostics
}

export interface PlasticPathOptions extends PlasticStepOptions {
  /** Largest |D| dt per substep. Default 1e-3. */
  maxStrainIncrement?:number
  /** Largest |omega| dt per substep, radians. Default 0.05. */
  maxRotation?:number
  /** Hard cap; more substeps than this throws. Default 1e6. */
  maxSubsteps?:number
  /** Keep a copy of the state after every substep. Default false. */
  history?:boolean
}

export interface PlasticPath {
  state:PlasticState
  substeps:number
  totals:{dissipation:number,workDone:number,energyResidual:number,yieldedSteps:number,maxIterations:number,largeIncrementSteps:number}
  history?:PlasticState[]
}

export interface EnergyBalance {
  /** Stress work done between two states, J/m^3. */
  work:number
  /** Change in recoverable elastic energy. */
  elastic:number
  /** Dissipated plastic work. */
  plastic:number
  /** work - elastic - plastic. */
  residual:number
}

const I3:readonly number[]=[1,0,0,0,1,0,0,0,1]
const ZERO3:readonly number[]=[0,0,0,0,0,0,0,0,0]
const LARGE_INCREMENT=0.05

// ---- small dense helpers (row-major 3x3) ----
const trace=(a:Tensor3)=>a[0]+a[4]+a[8]
function ddot(a:Tensor3,b:Tensor3):number {let s=0;for(let i=0;i<9;i++)s+=a[i]*b[i];return s}
const frob=(a:Tensor3)=>Math.sqrt(ddot(a,a))
function transpose(a:Tensor3):number[] {return [a[0],a[3],a[6],a[1],a[4],a[7],a[2],a[5],a[8]]}
function mul(a:Tensor3,b:Tensor3):number[] {
  const o=new Array<number>(9)
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)o[3*i+j]=a[3*i]*b[j]+a[3*i+1]*b[3+j]+a[3*i+2]*b[6+j]
  return o
}
function symmetric(a:Tensor3):number[] {
  const o=new Array<number>(9)
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)o[3*i+j]=.5*(a[3*i+j]+a[3*j+i])
  return o
}
const scale=(a:Tensor3,k:number)=>a.map(v=>v*k)
const add=(a:Tensor3,b:Tensor3)=>a.map((v,i)=>v+b[i])
function check(a:Tensor3,name:string):void {
  if(!a||a.length!==9)throw new RangeError(`${name} must be a 3x3 tensor of 9 numbers`)
  for(let i=0;i<9;i++)if(!Number.isFinite(a[i]))throw new RangeError(`${name}[${i}] must be finite`)
}

/** Pressure, Pa, compression positive: -tr(sigma)/3. */
export function pressureOf(stress:Tensor3):number {return -trace(stress)/3}
/** Deviatoric part of a tensor. */
export function deviatorOf(a:Tensor3):number[] {
  const m=trace(a)/3
  return [a[0]-m,a[1],a[2],a[3],a[4]-m,a[5],a[6],a[7],a[8]-m]
}
/** von Mises equivalent stress sqrt(3/2 s:s), Pa. */
export function equivalentStressOf(stress:Tensor3):number {
  const s=deviatorOf(stress)
  return Math.sqrt(Math.max(0,1.5*ddot(s,s)))
}

// ---- 1. material parameters, SI checks, wave speeds ----

/** Bulk and shear modulus from Young's modulus (Pa) and Poisson's ratio, -1 < nu < 0.5. */
export function elasticConstants(youngModulus:number,poissonRatio:number):{bulkModulus:number,shearModulus:number} {
  if(!(youngModulus>0)||!Number.isFinite(youngModulus))throw new RangeError('youngModulus must be positive and finite (Pa)')
  if(!(poissonRatio>-1&&poissonRatio<.5))throw new RangeError('poissonRatio must lie in (-1, 0.5)')
  return {bulkModulus:youngModulus/(3*(1-2*poissonRatio)),shearModulus:youngModulus/(2*(1+poissonRatio))}
}

/** Human-readable problems with a spec; empty when it is usable. */
export function validatePlasticMaterial(spec:PlasticMaterialSpec):string[] {
  const bad:string[]=[]
  const positive=(v:unknown,n:string)=>{if(typeof v!=='number'||!(v>0)||!Number.isFinite(v))bad.push(`${n} must be positive and finite`)}
  positive(spec.density,'density (kg/m^3)')
  positive(spec.bulkModulus,'bulkModulus (Pa)')
  positive(spec.shearModulus,'shearModulus (Pa)')
  if(typeof spec.cohesion!=='number'||!(spec.cohesion>=0)||!Number.isFinite(spec.cohesion))bad.push('cohesion (Pa) must be non-negative and finite')
  const fr=spec.frictionCoefficient??0
  if(!(fr>=0)||!Number.isFinite(fr))bad.push('frictionCoefficient must be non-negative and finite')
  const lim=spec.strengthLimit??Infinity
  if(!(lim>=0))bad.push('strengthLimit (Pa) must be non-negative')
  const h=spec.hardening??{kind:'perfect'}
  if(h.kind==='linear'){if(!(h.modulus>=0)||!Number.isFinite(h.modulus))bad.push('hardening.modulus must be non-negative and finite')}
  else if(h.kind==='voce'){
    if(!(h.saturation>=0)||!Number.isFinite(h.saturation))bad.push('hardening.saturation must be non-negative and finite')
    if(!(h.rate>=0)||!Number.isFinite(h.rate))bad.push('hardening.rate must be non-negative and finite')
  }else if(h.kind==='power'){
    if(!(h.coefficient>=0)||!Number.isFinite(h.coefficient))bad.push('hardening.coefficient must be non-negative and finite')
    if(!(h.exponent>0&&h.exponent<=1))bad.push('hardening.exponent must lie in (0, 1]')
  }else if(h.kind!=='perfect')bad.push('hardening.kind is unknown')
  const tq=spec.taylorQuinney??0
  if(!(tq>=0&&tq<=1))bad.push('taylorQuinney must lie in [0, 1]')
  if(tq>0&&!(spec.heatCapacity!>0&&Number.isFinite(spec.heatCapacity!)))bad.push('heatCapacity (J/(kg K)) is required and positive when taylorQuinney > 0')
  if(spec.heatCapacity!==undefined&&!(spec.heatCapacity>0&&Number.isFinite(spec.heatCapacity)))bad.push('heatCapacity must be positive and finite')
  const tref=spec.referenceTemperature??293.15,tm=spec.meltTemperature??Infinity
  if(!(tref>0)||!Number.isFinite(tref))bad.push('referenceTemperature (K) must be positive and finite')
  if(!(tm>tref))bad.push('meltTemperature must exceed referenceTemperature')
  if(!((spec.thermalExponent??1)>0))bad.push('thermalExponent must be positive')
  if(bad.length===0&&spec.shearModulus!>1.5*spec.bulkModulus!)bad.push('shearModulus > 1.5 bulkModulus implies a negative Poisson ratio below -1')
  return bad
}

/** Validated material with every default filled in. Throws RangeError listing all problems. */
export function plasticMaterial(spec:PlasticMaterialSpec):PlasticMaterial {
  const bad=validatePlasticMaterial(spec)
  if(bad.length)throw new RangeError(`invalid plastic material: ${bad.join('; ')}`)
  return {
    density:spec.density,bulkModulus:spec.bulkModulus,shearModulus:spec.shearModulus,cohesion:spec.cohesion,
    frictionCoefficient:spec.frictionCoefficient??0,strengthLimit:spec.strengthLimit??Infinity,
    hardening:spec.hardening??{kind:'perfect'},heatCapacity:spec.heatCapacity??Infinity,
    referenceTemperature:spec.referenceTemperature??293.15,meltTemperature:spec.meltTemperature??Infinity,
    thermalExponent:spec.thermalExponent??1,taylorQuinney:spec.taylorQuinney??0,
  }
}

/** Longitudinal, shear and bulk wave speeds, m/s, from the elastic moduli. */
export function waveSpeeds(material:PlasticMaterial):{longitudinal:number,shear:number,bulk:number} {
  const {bulkModulus:K,shearModulus:G,density:rho}=material
  return {longitudinal:Math.sqrt((K+4*G/3)/rho),shear:Math.sqrt(G/rho),bulk:Math.sqrt(K/rho)}
}
/** Explicit-code stable time step courant * length / c_longitudinal, s. */
export function stableTimeStep(material:PlasticMaterial,length:number,courant=.5):number {
  if(!(length>0)||!Number.isFinite(length))throw new RangeError('length must be positive and finite (m)')
  return courant*length/waveSpeeds(material).longitudinal
}

// ---- 6. hardening ----

/** Strength added to the cohesion by plastic straining, Pa. Non-decreasing in eps. */
export function hardeningStress(hardening:Hardening,equivalentPlasticStrain:number):number {
  const e=Math.max(0,equivalentPlasticStrain)
  switch(hardening.kind){
    case 'perfect':return 0
    case 'linear':return hardening.modulus*e
    case 'voce':return hardening.saturation*(1-Math.exp(-hardening.rate*e))
    case 'power':return hardening.coefficient*Math.pow(e,hardening.exponent)
  }
}

// ---- 8. thermal softening ----

/** Strength multiplier 1 - theta^m in [0,1], theta = clamp((T-Tref)/(Tm-Tref)). */
export function thermalSoftening(material:PlasticMaterial,temperature:number):number {
  const span=material.meltTemperature-material.referenceTemperature
  if(!(span>0)||!Number.isFinite(span))return 1
  const theta=Math.min(1,Math.max(0,(temperature-material.referenceTemperature)/span))
  return 1-Math.pow(theta,material.thermalExponent)
}

// ---- 5. pressure-dependent yield ----

export interface YieldInput {pressure:number,equivalentPlasticStrain:number,temperature:number}
/**
 * von Mises-equivalent strength, Pa:
 * thermal(T) * clamp(cohesion + hardening(eps) + friction*p, 0, strengthLimit).
 * Pressure p is compression positive; tension (p < 0) lowers the strength, never below zero.
 */
export function yieldStrength(material:PlasticMaterial,input:YieldInput):number {
  const raw=material.cohesion+hardeningStress(material.hardening,input.equivalentPlasticStrain)+material.frictionCoefficient*input.pressure
  return thermalSoftening(material,input.temperature)*Math.min(material.strengthLimit,Math.max(0,raw))
}

// ---- 3. objective rotation ----

/**
 * Rotation increment for a spin step: 'exact' is exp(dt W), exact for a constant spin;
 * 'cayley' is (I - dt W/2)^-1 (I + dt W/2), the Hughes-Winget midpoint rule. Both are orthogonal.
 */
export function incrementalRotation(velocityGradient:Tensor3,dt:number,scheme:'exact'|'cayley'='exact'):number[] {
  check(velocityGradient,'velocityGradient')
  if(!(dt>=0)||!Number.isFinite(dt))throw new RangeError('dt must be finite and non-negative (s)')
  const W=scale(add(velocityGradient,scale(transpose(velocityGradient),-1)),.5)
  if(scheme==='cayley'){
    const A=scale(W,dt/2),a2=A[7]*A[7]+A[2]*A[2]+A[3]*A[3],A2=mul(A,A)
    const k=2/(1+a2)
    return I3.map((v,i)=>v+k*(A[i]+A2[i]))
  }
  const A=scale(W,dt),A2=mul(A,A)
  const th=Math.sqrt(A[7]*A[7]+A[2]*A[2]+A[3]*A[3])
  const s=th<1e-4?1-th*th/6:Math.sin(th)/th,c=th<1e-4?.5-th*th/24:(1-Math.cos(th))/(th*th)
  return I3.map((v,i)=>v+s*A[i]+c*A2[i])
}
/** R T R^T, symmetrised so repeated steps do not accumulate asymmetry. */
export function rotateSymmetric(rotation:Tensor3,tensor:Tensor3):number[] {
  return symmetric(mul(mul(rotation,tensor),transpose(rotation)))
}
/** |omega| dt, radians, of one step. */
export function spinAngle(velocityGradient:Tensor3,dt:number):number {
  const W=scale(add(velocityGradient,scale(transpose(velocityGradient),-1)),.5)
  return Math.sqrt(W[7]*W[7]+W[2]*W[2]+W[3]*W[3])*dt
}

// ---- 2. deviatoric elastic evolution ----

/**
 * Elastic trial stress after the rotation, in the frame of the rotated stress:
 * sigma + K tr(de) I + 2 G dev(de), with de = sym(L) dt. Pass an already rotated stress.
 */
export function elasticTrial(material:PlasticMaterial,rotatedStress:Tensor3,velocityGradient:Tensor3,dt:number):number[] {
  check(rotatedStress,'stress');check(velocityGradient,'velocityGradient')
  const de=scale(symmetric(velocityGradient),dt),vol=trace(de),dev=deviatorOf(de)
  return rotatedStress.map((v,i)=>v+2*material.shearModulus*dev[i]+(i===0||i===4||i===8?material.bulkModulus*vol:0))
}

/** Recoverable elastic energy density p^2/(2K) + s:s/(4G), J/m^3. */
export function elasticEnergy(material:PlasticMaterial,stress:Tensor3):number {
  const p=pressureOf(stress),s=deviatorOf(stress)
  return p*p/(2*material.bulkModulus)+ddot(s,s)/(4*material.shearModulus)
}

// ---- 4. J2 radial return (with 5, 6, 7, 8 inside the scalar equation) ----

export interface ReturnInput {
  trialStress:Tensor3
  equivalentPlasticStrain:number
  temperature:number
  /** kg/m^3, current density, for plastic heating. */
  density:number
}
export interface ReturnResult {
  stress:number[]
  /** Plastic strain tensor increment (traceless). */
  plasticStrainIncrement:number[]
  plasticIncrement:number
  dissipation:number
  heating:number
  temperature:number
  yielded:boolean
  yieldStrength:number
  trialEquivalentStress:number
  iterations:number
}

/**
 * Closest-point return of a trial stress to the yield surface. Flow is purely deviatoric
 * (zero dilatancy), so pressure is unchanged and the return is radial in deviator space:
 * the scalar increment solves q_trial - 3G d - Y(p, eps + d, T + beta q d/(rho c)) = 0
 * on [0, q_trial/(3G)], a bracket that always contains a root. Dissipation is q_new * d >= 0.
 */
export function radialReturn(material:PlasticMaterial,input:ReturnInput):ReturnResult {
  check(input.trialStress,'trialStress')
  const G=material.shearModulus,p=pressureOf(input.trialStress),s=deviatorOf(input.trialStress)
  const q=Math.sqrt(Math.max(0,1.5*ddot(s,s)))
  const y0=yieldStrength(material,{pressure:p,equivalentPlasticStrain:input.equivalentPlasticStrain,temperature:input.temperature})
  const copy=Array.from(input.trialStress)
  if(q<=y0)return {stress:copy,plasticStrainIncrement:Array.from(ZERO3),plasticIncrement:0,dissipation:0,heating:0,temperature:input.temperature,yielded:false,yieldStrength:y0,trialEquivalentStress:q,iterations:0}
  const heatPerWork=material.taylorQuinney>0?material.taylorQuinney/(input.density*material.heatCapacity):0
  const residual=(d:number)=>{
    const qn=Math.max(0,q-3*G*d)
    return qn-yieldStrength(material,{pressure:p,equivalentPlasticStrain:input.equivalentPlasticStrain+d,temperature:input.temperature+heatPerWork*qn*d})
  }
  const hi=q/(3*G)
  let a=0,fa=q-y0,b=hi,fb=residual(hi),side=0,d=hi,iterations=0
  const tol=1e-13*Math.max(q,1)
  if(fb<0){
    for(;iterations<200;){
      iterations++
      d=(a*fb-b*fa)/(fb-fa)
      const fc=residual(d)
      if(Math.abs(fc)<=tol||Math.abs(b-a)<=1e-15*hi)break
      if(fc*fb>0){b=d;fb=fc;if(side===-1)fa/=2;side=-1}
      else{a=d;fa=fc;if(side===1)fb/=2;side=1}
    }
  }
  const qn=Math.max(0,q-3*G*d),ratio=q>0?qn/q:0
  const dissipation=qn*d,heating=heatPerWork*dissipation
  return {
    stress:copy.map((v,i)=>v-(1-ratio)*s[i]),
    plasticStrainIncrement:s.map(v=>1.5*d*v/q),
    plasticIncrement:d,dissipation,heating,temperature:input.temperature+heating,yielded:true,
    yieldStrength:qn,trialEquivalentStress:q,iterations,
  }
}

// ---- state ----

/** Fresh state, optionally pre-stressed or pre-heated. Stress is copied and checked. */
export function initialPlasticState(material:PlasticMaterial,init:{stress?:Tensor3,temperature?:number,time?:number}={}):PlasticState {
  const stress=init.stress?symmetric(init.stress):Array.from(ZERO3)
  check(stress,'stress')
  const temperature=init.temperature??material.referenceTemperature
  if(!(temperature>0)||!Number.isFinite(temperature))throw new RangeError('temperature must be positive and finite (K)')
  return {
    stress,plasticStrain:Array.from(ZERO3),rotation:Array.from(I3),equivalentPlasticStrain:0,plasticWork:0,workDone:0,
    temperature,density:material.density,volumetricStrain:0,time:init.time??0,
  }
}
const copyState=(s:PlasticState):PlasticState=>({...s,stress:Array.from(s.stress),plasticStrain:Array.from(s.plasticStrain),rotation:Array.from(s.rotation)})

// ---- 9. cohesive material step ----

/**
 * One material step with a velocity gradient L (1/s) held over dt (s), taken as the mid-step value:
 * rotate stress and plastic strain by the incremental spin, add the elastic increment of the
 * stretching, then return to the yield surface. Returns a new state; the input is untouched.
 */
export function stepPlasticMaterial(material:PlasticMaterial,state:PlasticState,velocityGradient:Tensor3,dt:number,options:PlasticStepOptions={}):PlasticStep {
  check(velocityGradient,'velocityGradient');check(state.stress,'state.stress')
  if(!(dt>=0)||!Number.isFinite(dt))throw new RangeError('dt must be finite and non-negative (s)')
  const R=incrementalRotation(velocityGradient,dt,options.rotation??'exact')
  const rotated=rotateSymmetric(R,state.stress)
  const de=scale(symmetric(velocityGradient),dt),vol=trace(de)
  const density=state.density*Math.exp(-vol)
  const trial=elasticTrial(material,rotated,velocityGradient,dt)
  const ret=radialReturn(material,{trialStress:trial,equivalentPlasticStrain:state.equivalentPlasticStrain,temperature:state.temperature,density})
  const work=.5*ddot(add(rotated,ret.stress),de)
  const elastic=elasticEnergy(material,ret.stress)-elasticEnergy(material,rotated)
  const next:PlasticState={
    stress:symmetric(ret.stress),
    plasticStrain:add(rotateSymmetric(R,state.plasticStrain),ret.plasticStrainIncrement),
    rotation:mul(R,state.rotation),
    equivalentPlasticStrain:state.equivalentPlasticStrain+ret.plasticIncrement,
    plasticWork:state.plasticWork+ret.dissipation,
    workDone:state.workDone+work,
    temperature:ret.temperature,
    density,volumetricStrain:state.volumetricStrain+vol,time:state.time+dt,
  }
  const strainIncrement=frob(de)
  return {state:next,diagnostics:{
    yielded:ret.yielded,plasticIncrement:ret.plasticIncrement,dissipation:ret.dissipation,heating:ret.heating,
    yieldStrength:ret.yieldStrength,trialEquivalentStress:ret.trialEquivalentStress,equivalentStress:equivalentStressOf(next.stress),
    pressure:pressureOf(next.stress),iterations:ret.iterations,strainIncrement,rotationAngle:spinAngle(velocityGradient,dt),
    workIncrement:work,energyResidual:work-elastic-ret.dissipation,largeIncrement:strainIncrement>LARGE_INCREMENT,
  }}
}

// ---- 7. plastic work and energy ledger ----

/** Energy ledger between two states of the same material. Elastic change is from the stress alone. */
export function energyBalance(material:PlasticMaterial,from:PlasticState,to:PlasticState):EnergyBalance {
  const work=to.workDone-from.workDone
  const elastic=elasticEnergy(material,to.stress)-elasticEnergy(material,from.stress)
  const plastic=to.plasticWork-from.plasticWork
  return {work,elastic,plastic,residual:work-elastic-plastic}
}

// ---- 10. substepped path integration ----

/**
 * Integrate a velocity-gradient history over `duration` seconds. `gradient` is constant or a function
 * of absolute time (state.time based), sampled at each substep midpoint. Substeps are chosen so every
 * one keeps |D| dt and |omega| dt under the limits; the count is deterministic for the same inputs.
 */
export function integratePlasticPath(material:PlasticMaterial,state:PlasticState,gradient:Tensor3|((time:number)=>Tensor3),duration:number,options:PlasticPathOptions={}):PlasticPath {
  if(!(duration>=0)||!Number.isFinite(duration))throw new RangeError('duration must be finite and non-negative (s)')
  const maxStrain=options.maxStrainIncrement??1e-3,maxRot=options.maxRotation??.05,cap=options.maxSubsteps??1e6
  if(!(maxStrain>0)||!(maxRot>0)||!(cap>=1))throw new RangeError('substep limits must be positive')
  const at=(f:number)=>typeof gradient==='function'?gradient(state.time+duration*f):gradient
  let strain=0,rot=0
  for(const f of [0,.25,.5,.75,1]){
    const L=at(f);check(L,'velocityGradient')
    strain=Math.max(strain,frob(symmetric(L))*duration);rot=Math.max(rot,spinAngle(L,duration))
  }
  if(typeof gradient!=='function')check(gradient,'velocityGradient')
  const n=duration===0?0:Math.max(1,Math.ceil(strain/maxStrain),Math.ceil(rot/maxRot))
  if(n>cap)throw new RangeError(`path needs ${n} substeps, above maxSubsteps ${cap}`)
  const h=n>0?duration/n:0
  let cur=copyState(state)
  const totals={dissipation:0,workDone:0,energyResidual:0,yieldedSteps:0,maxIterations:0,largeIncrementSteps:0}
  const history:PlasticState[]|undefined=options.history?[]:undefined
  for(let i=0;i<n;i++){
    const t=state.time+h*(i+.5)
    const L=typeof gradient==='function'?gradient(t):gradient
    const r=stepPlasticMaterial(material,cur,L,h,options)
    cur=r.state
    totals.dissipation+=r.diagnostics.dissipation;totals.workDone+=r.diagnostics.workIncrement;totals.energyResidual+=r.diagnostics.energyResidual
    if(r.diagnostics.yielded)totals.yieldedSteps++
    totals.maxIterations=Math.max(totals.maxIterations,r.diagnostics.iterations)
    if(r.diagnostics.largeIncrement)totals.largeIncrementSteps++
    history?.push(copyState(cur))
  }
  return history?{state:cur,substeps:n,totals,history}:{state:cur,substeps:n,totals}
}
