/** Layered spherical planet initial conditions for impacts. SI units, pure functions,
 * no DOM, renderer, database or Earth data. A body is nested spherical shells, each
 * with a linear density (uniform when the outer density is omitted). Mass, gravity,
 * potential, hydrostatic pressure, binding energy and inertia are closed forms per
 * shell, not tabulated quadrature. This is a spherical, non-rotating, isotropic
 * idealisation: no equation of state, no phase change, no oblateness. Inputs are
 * copied, never mutated. */
export type StrataVector=[number,number,number]
export interface StrataShellInput{
  outerRadiusM:number
  /** Density at the inner boundary of the shell, kg/m³. */
  densityKgM3:number
  /** Density at the outer boundary; defaults to the inner value (uniform shell). */
  outerDensityKgM3?:number
  name?:string
}
export interface StrataOptions{
  /** Default 6.6743e-11 m³ kg⁻¹ s⁻². */
  gravityConstant?:number
  /** Pressure at r = R, Pa. Default 0. No atmosphere is modelled. */
  surfacePressurePa?:number
}
export interface StrataShell{
  index:number
  name?:string
  innerRadiusM:number
  outerRadiusM:number
  innerDensityKgM3:number
  outerDensityKgM3:number
  /** Mass inside the inner boundary (all interior shells). */
  interiorMassKg:number
  massKg:number
}
export interface StrataModel{
  readonly shells:readonly StrataShell[]
  readonly radiusM:number
  readonly massKg:number
  readonly meanDensityKgM3:number
  readonly gravityConstant:number
  readonly surfacePressurePa:number
}
interface Layer{
  a:number;b:number;rho0:number;slope:number;alpha:number
  /** m(r)=A+B r³+C r⁴ within the shell (used by integrals only). */
  A:number;B:number;C:number
  m0:number;mOut:number;phiOut:number;pOut:number
}
const G0=6.6743e-11
const FOUR_PI=4*Math.PI
const maxShells=4096
const maxParticles=1<<21
const layersOf=new WeakMap<StrataModel,Layer[]>()
const positive=(v:number)=>Number.isFinite(v)&&v>0
const nonNegative=(v:number)=>Number.isFinite(v)&&v>=0
const frac=(v:number)=>v-Math.floor(v)

/** b^n − a^n without subtracting two large powers. */
function dpow(a:number,b:number,n:number){
  let sum=0
  for(let i=0;i<n;i++)sum+=b**(n-1-i)*a**i
  return (b-a)*sum
}
/** Mass of the part of a shell between its inner boundary and inner+x. */
function shellMass(rho0:number,slope:number,a:number,x:number){
  return FOUR_PI*(rho0*(a*a*x+a*x*x+x*x*x/3)+slope*(a*a*x*x/2+2*a*x*x*x/3+x*x*x*x/4))
}
/** ∫ g dr / G over [a,b] inside one shell. */
function gravityIntegral(l:Layer,a:number,b:number){
  return (l.A!==0?l.A*(b-a)/(a*b):0)+l.B*dpow(a,b,2)/2+l.C*dpow(a,b,3)/3
}
/** ∫ ρ g dr / G over [a,b] inside one shell. */
function pressureIntegral(l:Layer,a:number,b:number){
  const {alpha:al,slope:s,A,B,C}=l
  const inv=A!==0?al*A*(b-a)/(a*b)+s*A*Math.log(b/a):0
  return inv+al*B*dpow(a,b,2)/2+(s*B+al*C)*dpow(a,b,3)/3+s*C*dpow(a,b,4)/4
}
/** ∫ m ρ r dr over [a,b] inside one shell (binding energy integrand / 4πG). */
function bindingIntegral(l:Layer,a:number,b:number){
  const {alpha:al,slope:s,A,B,C}=l
  return A*al*dpow(a,b,2)/2+A*s*dpow(a,b,3)/3+B*al*dpow(a,b,5)/5+(B*s+C*al)*dpow(a,b,6)/6+C*s*dpow(a,b,7)/7
}
/** ∫ ρ r⁴ dr over [a,b] inside one shell. */
const inertiaIntegral=(l:Layer,a:number,b:number)=>l.alpha*dpow(a,b,5)/5+l.slope*dpow(a,b,6)/6

function layers(model:StrataModel){
  const ls=layersOf.get(model)
  if(!ls)throw new TypeError('Not a strata model created by createStrata')
  return ls
}
function radiusArg(r:number){
  if(!nonNegative(r))throw new RangeError('Radius must be finite and non-negative')
  return r
}
/** Smallest shell whose outer boundary is above r; the last shell when r ≥ R. */
function locate(ls:readonly Layer[],r:number){
  let lo=0,hi=ls.length-1
  while(lo<hi){
    const mid=(lo+hi)>>1
    if(r<ls[mid].b)hi=mid
    else lo=mid+1
  }
  return lo
}
function massIn(ls:readonly Layer[],r:number){
  const last=ls[ls.length-1]
  if(r>=last.b)return last.mOut
  const l=ls[locate(ls,r)]
  return l.m0+shellMass(l.rho0,l.slope,l.a,r-l.a)
}

/** 1. Build a validated, immutable layered model. Shell outer radii must strictly increase. */
export function createStrata(input:readonly StrataShellInput[],options:StrataOptions={}):StrataModel{
  if(!Array.isArray(input)||input.length<1||input.length>maxShells)throw new RangeError('Strata needs 1..4096 shells')
  const g=options.gravityConstant??G0,surface=options.surfacePressurePa??0
  if(!positive(g)||!nonNegative(surface))throw new RangeError('Invalid gravity constant or surface pressure')
  const ls:Layer[]=[],shells:StrataShell[]=[]
  let a=0,mass=0
  input.forEach((s,index)=>{
    const b=s.outerRadiusM,rho0=s.densityKgM3,rho1=s.outerDensityKgM3??rho0
    if(!positive(b)||b<=a||!nonNegative(rho0)||!nonNegative(rho1))throw new RangeError(`Invalid strata shell ${index}`)
    const slope=(rho1-rho0)/(b-a),alpha=rho0-slope*a
    const m=shellMass(rho0,slope,a,b-a)
    if(!Number.isFinite(m))throw new RangeError(`Strata shell ${index} mass overflows`)
    ls.push({a,b,rho0,slope,alpha,
      A:mass-FOUR_PI*(alpha*a**3/3+slope*a**4/4),B:FOUR_PI*alpha/3,C:Math.PI*slope,
      m0:mass,mOut:mass+m,phiOut:0,pOut:0})
    shells.push(Object.freeze({index,...(s.name===undefined?{}:{name:String(s.name)}),
      innerRadiusM:a,outerRadiusM:b,innerDensityKgM3:rho0,outerDensityKgM3:rho1,interiorMassKg:mass,massKg:m}))
    mass+=m
    a=b
  })
  if(!positive(mass))throw new RangeError('Strata total mass must be positive')
  let phi=-g*mass/a,p=surface
  for(let k=ls.length-1;k>=0;k--){
    const l=ls[k]
    l.phiOut=phi
    l.pOut=p
    phi-=g*gravityIntegral(l,l.a,l.b)
    p+=g*pressureIntegral(l,l.a,l.b)
  }
  const model:StrataModel=Object.freeze({shells:Object.freeze(shells),radiusM:a,massKg:mass,
    meanDensityKgM3:mass/(FOUR_PI*a**3/3),gravityConstant:g,surfacePressurePa:surface})
  layersOf.set(model,ls)
  return model
}

/** 2a. Density at radius r. A shell boundary takes the outer shell's inner value; r = R takes the
 * last outer value; beyond R the density is 0. */
export function strataDensityAt(model:StrataModel,r:number){
  const ls=layers(model)
  radiusArg(r)
  const last=ls[ls.length-1]
  if(r>last.b)return 0
  const l=ls[locate(ls,r)]
  return l.rho0+l.slope*(r-l.a)
}

/** 2b. Exact enclosed mass m(r), kg. Equals the total mass for r ≥ R. */
export function strataEnclosedMass(model:StrataModel,r:number){
  return massIn(layers(model),radiusArg(r))
}

/** 3a. Self-gravity magnitude g(r) = G m(r)/r², m/s². Zero at the centre. */
export function strataGravityAt(model:StrataModel,r:number){
  const ls=layers(model)
  radiusArg(r)
  return r===0?0:model.gravityConstant*massIn(ls,r)/(r*r)
}

/** 3b. Gravitational potential φ(r), J/kg, zero at infinity, always negative. */
export function strataPotentialAt(model:StrataModel,r:number){
  const ls=layers(model)
  radiusArg(r)
  if(r>=model.radiusM)return -model.gravityConstant*model.massKg/r
  const l=ls[locate(ls,r)]
  return l.phiOut-model.gravityConstant*gravityIntegral(l,r,l.b)
}

/** 4. Hydrostatic pressure P(r)=P_surface+∫ρ g dr, Pa. Beyond R it returns the surface pressure as an
 * ambient boundary value, not an atmosphere. */
export function strataPressureAt(model:StrataModel,r:number){
  const ls=layers(model)
  radiusArg(r)
  if(r>=model.radiusM)return model.surfacePressurePa
  const l=ls[locate(ls,r)]
  return l.pOut+model.gravityConstant*pressureIntegral(l,r,l.b)
}

export interface StrataBinding{
  /** Energy needed to disperse the body to rest at infinity, J. Positive. */
  bindingEnergyJ:number
  /** Share contributed by each shell's mass in the field of everything inside it and itself; sums to the total. */
  shellEnergyJ:Float64Array
  /** bindingEnergyJ · R / (G M²); 3/5 for a uniform sphere. */
  normalized:number
}
/** 5. Gravitational binding energy U = −G ∫ m dm / r, closed form per shell. */
export function strataBindingEnergy(model:StrataModel):StrataBinding{
  const ls=layers(model),shellEnergyJ=new Float64Array(ls.length)
  let total=0
  ls.forEach((l,k)=>{
    shellEnergyJ[k]=FOUR_PI*model.gravityConstant*bindingIntegral(l,l.a,l.b)
    total+=shellEnergyJ[k]
  })
  const g=model.gravityConstant
  return {bindingEnergyJ:total,shellEnergyJ,normalized:total*model.radiusM/(g*model.massKg**2)}
}

export interface StrataInertia{
  /** Moment about any axis through the centre (the body is spherical), kg·m². */
  momentKgM2:number
  shellKgM2:Float64Array
  /** I / (M R²); 2/5 for a uniform sphere, 2/3 for a thin shell. */
  normalized:number
}
/** 6. Moment of inertia I = (8π/3) ∫ ρ r⁴ dr, closed form per shell. */
export function strataMomentOfInertia(model:StrataModel):StrataInertia{
  const ls=layers(model),shellKgM2=new Float64Array(ls.length)
  let total=0
  ls.forEach((l,k)=>{
    shellKgM2[k]=8*Math.PI/3*inertiaIntegral(l,l.a,l.b)
    total+=shellKgM2[k]
  })
  return {momentKgM2:total,shellKgM2,normalized:total/(model.massKg*model.radiusM**2)}
}

/** 7. Inverse mass coordinate: the smallest radius whose enclosed mass is ≥ m. Monotone, 0 ≤ m ≤ M.
 * Solved by bisection per shell, so zero-density shells and density jumps are safe. */
export function strataRadiusAtMass(model:StrataModel,massKg:number){
  const ls=layers(model)
  if(!Number.isFinite(massKg)||massKg<0||massKg>model.massKg)throw new RangeError('Mass outside 0..M')
  if(massKg===0)return 0
  let lo=0,hi=ls.length-1
  while(lo<hi){
    const mid=(lo+hi)>>1
    if(ls[mid].mOut>=massKg)hi=mid
    else lo=mid+1
  }
  const l=ls[lo]
  let a=l.a,b=l.b
  for(let i=0;i<64;i++){
    const mid=.5*(a+b)
    if(mid<=a||mid>=b)break
    if(l.m0+shellMass(l.rho0,l.slope,l.a,mid-l.a)>=massKg)b=mid
    else a=mid
  }
  return b
}

/** 8a. Escape speed to infinity from radius r for the non-rotating isolated body, m/s: √(−2φ). */
export function strataEscapeSpeedAt(model:StrataModel,r:number){
  return Math.sqrt(-2*strataPotentialAt(model,r))
}
/** 8b. Circular orbital speed √(G m(r)/r), m/s. Zero at the centre. */
export function strataCircularSpeedAt(model:StrataModel,r:number){
  const ls=layers(model)
  radiusArg(r)
  return r===0?0:Math.sqrt(model.gravityConstant*massIn(ls,r)/r)
}

export interface StrataProfile{
  radiusM:Float64Array
  densityKgM3:Float64Array
  enclosedMassKg:Float64Array
  gravityMs2:Float64Array
  potentialJkg:Float64Array
  pressurePa:Float64Array
  escapeSpeedMs:Float64Array
  circularSpeedMs:Float64Array
}
/** 8c. Radial profile on explicit radii, or on count evenly spaced points from 0 to R (count ≥ 2). */
export function strataProfile(model:StrataModel,radii:ArrayLike<number>|number):StrataProfile{
  let rs:number[]
  if(typeof radii==='number'){
    if(!Number.isInteger(radii)||radii<2||radii>1e7)throw new RangeError('Profile count must be an integer in 2..1e7')
    rs=Array.from({length:radii},(_,i)=>i===radii-1?model.radiusM:model.radiusM*i/(radii-1))
  }else rs=Array.from(radii,radiusArg)
  const n=rs.length,out:StrataProfile={radiusM:Float64Array.from(rs),densityKgM3:new Float64Array(n),
    enclosedMassKg:new Float64Array(n),gravityMs2:new Float64Array(n),potentialJkg:new Float64Array(n),
    pressurePa:new Float64Array(n),escapeSpeedMs:new Float64Array(n),circularSpeedMs:new Float64Array(n)}
  rs.forEach((r,i)=>{
    out.densityKgM3[i]=strataDensityAt(model,r)
    out.enclosedMassKg[i]=strataEnclosedMass(model,r)
    out.gravityMs2[i]=strataGravityAt(model,r)
    out.potentialJkg[i]=strataPotentialAt(model,r)
    out.pressurePa[i]=strataPressureAt(model,r)
    out.escapeSpeedMs[i]=Math.sqrt(-2*out.potentialJkg[i])
    out.circularSpeedMs[i]=strataCircularSpeedAt(model,r)
  })
  return out
}

export interface StrataSeedOptions{
  /** Even integer 2..2,097,152. Particles come in antipodal pairs, so the centre of mass is the centre. */
  count:number
  /** Shifts the low-discrepancy direction lattice by this fraction; default 0. */
  phase?:number
  /** Rigid angular velocity about the centre, rad/s. Default none. */
  omegaRadS?:StrataVector
  centerM?:StrataVector
  /** Bulk velocity added to every particle. */
  velocityMs?:StrataVector
}
export interface StrataParticles{
  count:number
  /** Every particle has this mass, kg: M / count. */
  particleMassKg:number
  /** x,y,z triples, metres. */
  positionM:Float64Array
  velocityMs:Float64Array
  /** Distance from the body centre, metres. */
  radiusM:Float64Array
  /** Mass fraction (0..1) at the particle's radius, stratified (i+½)/(count/2). */
  massCoordinate:Float64Array
  shell:Uint16Array
}
const vec3=(v:StrataVector|undefined,name:string):StrataVector=>{
  if(v===undefined)return [0,0,0]
  if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite))throw new RangeError(`Invalid ${name}`)
  return [v[0],v[1],v[2]]
}
const R2A=0.7548776662466927,R2B=0.5698402909980532

/** 9. Equal-mass particle seeds. Radius follows the inverse mass coordinate at stratified quantiles,
 * direction follows the R₂ low-discrepancy lattice on the equal-area sphere, and each particle is paired
 * with its antipode. Fully deterministic, no random generator. Discrete samples of a continuum: the
 * enclosed mass count differs from m(r) by about one particle per shell boundary. */
export function seedStrataParticles(model:StrataModel,options:StrataSeedOptions):StrataParticles{
  const ls=layers(model),n=options.count,phase=options.phase??0
  if(!Number.isInteger(n)||n<2||n>maxParticles||n%2!==0)throw new RangeError('Particle count must be an even integer in 2..2097152')
  if(!Number.isFinite(phase))throw new RangeError('Invalid phase')
  const omega=vec3(options.omegaRadS,'omegaRadS'),center=vec3(options.centerM,'centerM'),bulk=vec3(options.velocityMs,'velocityMs')
  const h=n/2,positionM=new Float64Array(3*n),velocityMs=new Float64Array(3*n),radiusM=new Float64Array(n),
    massCoordinate=new Float64Array(n),shell=new Uint16Array(n)
  for(let i=0;i<h;i++){
    const u=(i+.5)/h,r=strataRadiusAtMass(model,u*model.massKg)
    const z=2*frac(phase+R2A*(i+1))-1,az=2*Math.PI*frac(phase+R2B*(i+1)),s=Math.sqrt(Math.max(0,1-z*z))
    const x=r*s*Math.cos(az),y=r*s*Math.sin(az),zz=r*z,k=locate(ls,r)
    for(let side=0;side<2;side++){
      const j=2*i+side,sign=side?-1:1,p:StrataVector=[sign*x,sign*y,sign*zz]
      radiusM[j]=r
      massCoordinate[j]=u
      shell[j]=k
      positionM[3*j]=center[0]+p[0]
      positionM[3*j+1]=center[1]+p[1]
      positionM[3*j+2]=center[2]+p[2]
      velocityMs[3*j]=bulk[0]+omega[1]*p[2]-omega[2]*p[1]
      velocityMs[3*j+1]=bulk[1]+omega[2]*p[0]-omega[0]*p[2]
      velocityMs[3*j+2]=bulk[2]+omega[0]*p[1]-omega[1]*p[0]
    }
  }
  return {count:n,particleMassKg:model.massKg/n,positionM,velocityMs,radiusM,massCoordinate,shell}
}

export interface StrataParticleDiagnostics{
  massKg:number
  centerOfMassM:StrataVector
  momentumKgMs:StrataVector
  /** About the centre of mass, using velocities relative to the bulk motion. */
  angularMomentumKgM2S:StrataVector
  /** Row-major 3×3 about the centre of mass, kg·m². */
  inertiaTensorKgM2:number[]
  kineticEnergyJ:number
  kineticEnergyAboutCenterOfMassJ:number
}
/** 9b. Conserved totals of a seed, for checking it against the analytic model. */
export function strataParticleDiagnostics(seed:StrataParticles):StrataParticleDiagnostics{
  const {count:n,particleMassKg:m,positionM:q,velocityMs:v}=seed
  const com:StrataVector=[0,0,0],vcom:StrataVector=[0,0,0]
  for(let i=0;i<n;i++)for(let a=0;a<3;a++){com[a]+=q[3*i+a]/n;vcom[a]+=v[3*i+a]/n}
  const L:StrataVector=[0,0,0],I=new Array<number>(9).fill(0)
  let ke=0
  for(let i=0;i<n;i++){
    const x=q[3*i]-com[0],y=q[3*i+1]-com[1],z=q[3*i+2]-com[2]
    const u=v[3*i]-vcom[0],w=v[3*i+1]-vcom[1],t=v[3*i+2]-vcom[2]
    L[0]+=m*(y*t-z*w);L[1]+=m*(z*u-x*t);L[2]+=m*(x*w-y*u)
    const r2=x*x+y*y+z*z,p=[x,y,z]
    for(let a=0;a<3;a++)for(let b=0;b<3;b++)I[3*a+b]+=m*((a===b?r2:0)-p[a]*p[b])
    ke+=.5*m*(u*u+w*w+t*t)
  }
  const speed2=vcom[0]**2+vcom[1]**2+vcom[2]**2,mass=m*n
  return {massKg:mass,centerOfMassM:com,momentumKgMs:[mass*vcom[0],mass*vcom[1],mass*vcom[2]],
    angularMomentumKgM2S:L,inertiaTensorKgM2:I,kineticEnergyJ:ke+.5*mass*speed2,kineticEnergyAboutCenterOfMassJ:ke}
}

export interface StrataSpin{
  omegaRadS:StrataVector
  periodS:number
  momentOfInertiaKgM2:number
  angularMomentumKgM2S:StrataVector
  rotationalEnergyJ:number
  equatorialSpeedMs:number
  /** Equatorial centrifugal acceleration over surface gravity, ω² R / g. */
  centrifugalFraction:number
  /** Keplerian surface rate √(G M / R³). */
  breakupRadS:number
  /** |ω| / breakupRadS. The spherical model is only meaningful well below 1 (oblateness is ignored). */
  breakupFraction:number
}
/** 10. Rigid spin of the layered sphere: L = I ω, E = ½ I ω², centrifugal and break-up measures. */
export function strataSpin(model:StrataModel,omegaRadS:StrataVector):StrataSpin{
  const w=vec3(omegaRadS,'omegaRadS'),rate=Math.hypot(w[0],w[1],w[2])
  const {momentKgM2:I}=strataMomentOfInertia(model),R=model.radiusM,g=model.gravityConstant*model.massKg/(R*R)
  const breakup=Math.sqrt(model.gravityConstant*model.massKg/R**3)
  return {omegaRadS:w,periodS:rate===0?Infinity:2*Math.PI/rate,momentOfInertiaKgM2:I,
    angularMomentumKgM2S:[I*w[0],I*w[1],I*w[2]],rotationalEnergyJ:.5*I*rate*rate,equatorialSpeedMs:rate*R,
    centrifugalFraction:rate*rate*R/g,breakupRadS:breakup,breakupFraction:rate/breakup}
}
/** 10b. Rigid-rotation velocity v = ω × (p − centre) for flat x,y,z positions, m/s. */
export function strataSpinVelocities(positionM:ArrayLike<number>,omegaRadS:StrataVector,centerM:StrataVector=[0,0,0]):Float64Array{
  const w=vec3(omegaRadS,'omegaRadS'),c=vec3(centerM,'centerM')
  if(positionM.length%3!==0)throw new RangeError('Positions must be x,y,z triples')
  const out=new Float64Array(positionM.length)
  for(let i=0;i<positionM.length;i+=3){
    const x=positionM[i]-c[0],y=positionM[i+1]-c[1],z=positionM[i+2]-c[2]
    out[i]=w[1]*z-w[2]*y
    out[i+1]=w[2]*x-w[0]*z
    out[i+2]=w[0]*y-w[1]*x
  }
  return out
}
