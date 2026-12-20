import {RAD as rad} from '../core/angles'
import {STEFAN_BOLTZMANN as sigma} from '../physics/contract'
import {bulkProperties,climateCoordinates,climateSun,type ClimateColumn,type ClimateState,type ClimateWorld,type PlanetClimate,type Substance} from './planetClimate'

/** Gas and ice giant columns on the equal-area planetClimate grid. Levels are
 * pressure layers with no solid surface: they emit and absorb, and the deepest
 * layer is heated by the interior. SI, absolute K, Pa. Compositional heights,
 * jets and cloud optics are parameterisations; see docs/climate/giants.md. */
export type GiantBody='jupiter'|'saturn'|'uranus'|'neptune'
export interface GiantGas {id:string;moleFraction:number;molarMassKgMol:number;cpJkgK:number}
export interface GiantCondensable {
  id:string;molarMassKgMol:number
  /** Deep mass fraction of the gas mixture. */
  deepMassFraction:number
  latentJkg:number
  /** Clausius-Clapeyron anchor: saturation pressure satPa at satK. */
  satK:number;satPa:number
  lwVaporM2kg:number;swVaporM2kg:number
  /** Cloud longwave absorption as a fraction of shortwave extinction. */
  lwCloudFraction:number
  particleRadiusM:number;particleDensityKgM3:number;ssa:number;asymmetry:number
}
export interface GiantModel {
  kind:'gas'|'ice';body:string
  /** Level edges, ascending Pa, top to bottom. Layers are the intervals. */
  edgesPa:number[];referencePa:number
  background:GiantGas[];condensables:GiantCondensable[]
  internalWm2:number
  radiation:{ciaM2kg:number;diffusivity:number;swGasM2kg:number;rayleighM2kg:number;hazeAbsorbTau:number;hazeLwTau:number;hazePa:number;slant:number}
  dynamics:{eddyM2s:number;barrierPerS:number;convectiveKzzM2s:number;stableKzzM2s:number;viscosityPaS:number;
    equatorLatDeg:number;jetReferencePa:number;jetDecayPa:number;jetLatDeg:number[];jetMs:number[]}
  initial:{cloudHoldup:number}
  maxStepS:number
}
export type GiantColumn = ClimateState['columns'][number] & {
  /** [species][level] kg/m² of vapor and of falling/suspended condensate. */
  vaporKgM2:number[][];condensateKgM2:number[][]
}
export interface GiantState extends ClimateState {columns:GiantColumn[]}
export interface GiantWorld extends ClimateWorld {giant:GiantModel}

const R_GAS=8.314462618
const positive=(n:number)=>Number.isFinite(n)&&n>0
const nonnegative=(n:number)=>Number.isFinite(n)&&n>=0
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))

/** Piecewise-linear jets, mirrored about the equator from northern anchors. */
function mirror(lat:number[],u:number[]){
  const l=[...lat.slice(1).reverse().map(x=>-x),...lat],v=[...u.slice(1).reverse(),...u]
  return {jetLatDeg:l,jetMs:v}
}

const HYDROGEN:GiantGas[]=[{id:'H2',moleFraction:.864,molarMassKgMol:.002016,cpJkgK:13000},{id:'He',moleFraction:.136,molarMassKgMol:.0040026,cpJkgK:5193}]
const ICE_BACKGROUND:GiantGas[]=[{id:'H2',moleFraction:.83,molarMassKgMol:.002016,cpJkgK:13000},{id:'He',moleFraction:.17,molarMassKgMol:.0040026,cpJkgK:5193}]
const AMMONIA:GiantCondensable={id:'NH3',molarMassKgMol:.01703,deepMassFraction:.002,latentJkg:1.67e6,satK:195.4,satPa:6060,
  lwVaporM2kg:.02,swVaporM2kg:.001,lwCloudFraction:.5,particleRadiusM:2e-5,particleDensityKgM3:750,ssa:.995,asymmetry:.7}
const WATER:GiantCondensable={id:'H2O',molarMassKgMol:.018015,deepMassFraction:.004,latentJkg:2.6e6,satK:273.16,satPa:611.7,
  lwVaporM2kg:.02,swVaporM2kg:.001,lwCloudFraction:.5,particleRadiusM:3e-5,particleDensityKgM3:1000,ssa:.97,asymmetry:.8}
const METHANE:GiantCondensable={id:'CH4',molarMassKgMol:.01604,deepMassFraction:.08,latentJkg:5.4e5,satK:111.7,satPa:101325,
  lwVaporM2kg:.001,swVaporM2kg:.0005,lwCloudFraction:.05,particleRadiusM:1e-5,particleDensityKgM3:500,ssa:.9995,asymmetry:.7}

interface Preset {
  planet:Pick<PlanetClimate,'radiusM'|'gravity'|'yearS'|'rotationS'>&{orbit:PlanetClimate['orbit']}
  model:Omit<GiantModel,'edgesPa'|'body'>
}
const PRESETS:Record<GiantBody,Preset>={
  jupiter:{planet:{radiusM:69.911e6,gravity:24.79,yearS:3.7435e8,rotationS:35730,
      orbit:{solarConstantWm2:1361/5.2044**2,eccentricity:.0489,obliquityDeg:3.13,perihelionLongitudeDeg:14.75}},
    model:{kind:'gas',referencePa:1e5,background:HYDROGEN,condensables:[AMMONIA,WATER],internalWm2:5.44,
      radiation:{ciaM2kg:1.5e-3,diffusivity:1.66,swGasM2kg:2e-5,rayleighM2kg:8e-5,hazeAbsorbTau:.02,hazeLwTau:.05,hazePa:2e3,slant:1.7},
      dynamics:{eddyM2s:3e6,barrierPerS:3e-5,convectiveKzzM2s:100,stableKzzM2s:.5,viscosityPaS:1.2e-5,equatorLatDeg:8,
        jetReferencePa:1e5,jetDecayPa:3e8,
        ...mirror([0,6,12,17,22,26,32,38,44,52,62,75,90],[100,110,40,-25,30,55,-18,30,-12,15,-6,4,0])},
      initial:{cloudHoldup:.003},maxStepS:21600}},
  saturn:{planet:{radiusM:58.232e6,gravity:10.44,yearS:9.2945e8,rotationS:38361,
      orbit:{solarConstantWm2:1361/9.5826**2,eccentricity:.0565,obliquityDeg:26.73,perihelionLongitudeDeg:92.4}},
    model:{kind:'gas',referencePa:1e5,background:HYDROGEN.map((g,i)=>i?{...g,moleFraction:.08}:{...g,moleFraction:.92}),
      condensables:[AMMONIA,WATER],internalWm2:2.01,
      radiation:{ciaM2kg:2.5e-3,diffusivity:1.66,swGasM2kg:2e-5,rayleighM2kg:8e-5,hazeAbsorbTau:.05,hazeLwTau:.05,hazePa:3e3,slant:1.7},
      dynamics:{eddyM2s:2e6,barrierPerS:3e-5,convectiveKzzM2s:100,stableKzzM2s:.5,viscosityPaS:1e-5,equatorLatDeg:8,
        jetReferencePa:1e5,jetDecayPa:2e8,
        ...mirror([0,8,16,24,32,42,52,62,75,90],[400,350,50,-30,40,90,20,70,10,0])},
      initial:{cloudHoldup:.003},maxStepS:21600}},
  uranus:{planet:{radiusM:25.362e6,gravity:8.69,yearS:2.6514e9,rotationS:-62064,
      orbit:{solarConstantWm2:1361/19.189**2,eccentricity:.0472,obliquityDeg:97.77,perihelionLongitudeDeg:170.9}},
    model:{kind:'ice',referencePa:1e5,background:ICE_BACKGROUND,condensables:[METHANE],internalWm2:.042,
      radiation:{ciaM2kg:2.5e-3,diffusivity:1.66,swGasM2kg:2e-5,rayleighM2kg:1.2e-4,hazeAbsorbTau:.01,hazeLwTau:.05,hazePa:3e3,slant:1.7},
      dynamics:{eddyM2s:5e5,barrierPerS:3e-5,convectiveKzzM2s:.02,stableKzzM2s:.005,viscosityPaS:5e-6,equatorLatDeg:10,
        jetReferencePa:1e5,jetDecayPa:2e7,
        ...mirror([0,15,30,45,60,75,90],[-80,-60,-10,80,150,60,0])},
      initial:{cloudHoldup:1e-4},maxStepS:21600}},
  neptune:{planet:{radiusM:24.622e6,gravity:11.15,yearS:5.2e9,rotationS:57996,
      orbit:{solarConstantWm2:1361/30.07**2,eccentricity:.0086,obliquityDeg:28.32,perihelionLongitudeDeg:44.1}},
    model:{kind:'ice',referencePa:1e5,background:ICE_BACKGROUND,condensables:[METHANE],internalWm2:.433,
      radiation:{ciaM2kg:2.5e-3,diffusivity:1.66,swGasM2kg:2e-5,rayleighM2kg:1.2e-4,hazeAbsorbTau:.01,hazeLwTau:.05,hazePa:3e3,slant:1.7},
      dynamics:{eddyM2s:5e5,barrierPerS:3e-5,convectiveKzzM2s:.02,stableKzzM2s:.005,viscosityPaS:5e-6,equatorLatDeg:10,
        jetReferencePa:1e5,jetDecayPa:2e7,
        ...mirror([0,15,30,45,60,75,90],[-350,-300,-100,50,200,250,0])},
      initial:{cloudHoldup:1e-4},maxStepS:21600}}
}

/** A fresh, editable model. `levels` log-spaced layers from 10 mbar to 100 bar. */
export function giantModel(body:GiantBody,levels=32):GiantModel{
  const p=PRESETS[body]
  if(!p||!Number.isInteger(levels)||levels<4)throw RangeError('Invalid giant model request')
  const top=1e3,bottom=1e7
  return structuredClone({...p.model,body,edgesPa:Array.from({length:levels+1},(_,k)=>top*(bottom/top)**(k/levels))})
}

// ---- derived constants -----------------------------------------------------
interface Prep {
  N:number;S:number;W:number;H:number;g:number;radiusM:number;m:number[];pm:number[];cp:number;rBg:number;muBg:number
  species:{R:number;ext:number;fall:number;mu:number;L:number;satK:number;satPa:number;lw:number;sw:number;lwCloud:number;ssa:number;asym:number;deep:number}[]
  cia:number[];haze:number[];hazeLw:number[];ref:number;sw0:number
}
function prep(w:GiantWorld):Prep{
  const {giant:g,planet:p}=w,N=g.edgesPa.length-1
  const mu=g.background.reduce((a,b)=>a+b.moleFraction*b.molarMassKgMol,0)
  const cp=g.background.reduce((a,b)=>a+b.moleFraction*b.molarMassKgMol/mu*b.cpJkgK,0)
  const m=Array.from({length:N},(_,k)=>(g.edgesPa[k+1]-g.edgesPa[k])/p.gravity)
  const pm=Array.from({length:N},(_,k)=>Math.sqrt(g.edgesPa[k]*g.edgesPa[k+1]))
  const hazeMass=m.reduce((a,x,k)=>a+(pm[k]<g.radiation.hazePa?x:0),0)
  let ref=0
  for(let k=1;k<=N;k++)if(Math.abs(Math.log(g.edgesPa[k]/g.referencePa))<Math.abs(Math.log(g.edgesPa[ref]/g.referencePa)))ref=k
  return {N,S:g.condensables.length,W:w.width,H:w.height,g:p.gravity,radiusM:p.radiusM,m,pm,cp,rBg:R_GAS/mu,muBg:mu,
    species:g.condensables.map(c=>{
      const ext=3*2/(4*c.particleDensityKgM3*c.particleRadiusM)
      const fall=Math.min(5,2*c.particleDensityKgM3*p.gravity*c.particleRadiusM**2/(9*g.dynamics.viscosityPaS))
      return {R:R_GAS/c.molarMassKgMol,ext,fall,mu:c.molarMassKgMol,L:c.latentJkg,satK:c.satK,satPa:c.satPa,lw:c.lwVaporM2kg,sw:c.swVaporM2kg,
        lwCloud:c.lwCloudFraction*ext,ssa:c.ssa,asym:c.asymmetry,deep:c.deepMassFraction}}),
    cia:pm.map(x=>g.radiation.ciaM2kg*x/1e5),
    haze:pm.map(x=>hazeMass&&x<g.radiation.hazePa?g.radiation.hazeAbsorbTau/hazeMass:0),
    hazeLw:pm.map(x=>hazeMass&&x<g.radiation.hazePa?g.radiation.hazeLwTau/hazeMass:0),ref,sw0:g.radiation.swGasM2kg}
}
function check(w:GiantWorld,s:GiantState){
  const {giant:g,planet:p}=w,N=g.edgesPa.length-1,n=w.width*w.height
  if(!Number.isInteger(w.width)||!Number.isInteger(w.height)||w.width<4||w.height<2||N<3||s.columns.length!==n||w.columns.length!==n||
    !nonnegative(s.timeS)||![p.radiusM,p.gravity,p.maxStepS,g.maxStepS,g.referencePa,g.radiation.diffusivity,g.radiation.slant,g.dynamics.viscosityPaS,
      g.dynamics.jetReferencePa,g.dynamics.jetDecayPa,g.dynamics.equatorLatDeg].every(positive)||
    ![g.internalWm2,g.radiation.ciaM2kg,g.radiation.swGasM2kg,g.radiation.rayleighM2kg,g.radiation.hazeAbsorbTau,g.radiation.hazeLwTau,g.radiation.hazePa,
      g.dynamics.eddyM2s,g.dynamics.barrierPerS,g.dynamics.convectiveKzzM2s,g.dynamics.stableKzzM2s,g.initial.cloudHoldup].every(nonnegative)||
    !g.edgesPa.every((e,k)=>positive(e)&&(!k||e>g.edgesPa[k-1]))||!g.background.length||
    Math.abs(g.background.reduce((a,b)=>a+b.moleFraction,0)-1)>1e-8||
    !g.background.every(b=>nonnegative(b.moleFraction)&&positive(b.molarMassKgMol)&&positive(b.cpJkgK))||
    g.dynamics.jetLatDeg.length!==g.dynamics.jetMs.length||g.dynamics.jetLatDeg.length<2||
    !g.dynamics.jetLatDeg.every((l,i)=>Number.isFinite(l)&&(!i||l>g.dynamics.jetLatDeg[i-1]))||!g.dynamics.jetMs.every(Number.isFinite)||
    !g.condensables.every(c=>positive(c.molarMassKgMol)&&nonnegative(c.deepMassFraction)&&c.deepMassFraction<1&&positive(c.latentJkg)&&
      positive(c.satK)&&positive(c.satPa)&&nonnegative(c.lwVaporM2kg)&&nonnegative(c.swVaporM2kg)&&nonnegative(c.lwCloudFraction)&&
      positive(c.particleRadiusM)&&positive(c.particleDensityKgM3)&&c.ssa>=0&&c.ssa<=1&&Math.abs(c.asymmetry)<1)||
    g.condensables.reduce((a,c)=>a+c.deepMassFraction,0)>=1)
    throw RangeError('Invalid giant world')
  s.columns.forEach((q,i)=>{
    if(q.temperatureK.length!==N||!q.temperatureK.every(positive)||q.vaporKgM2.length!==g.condensables.length||
      q.condensateKgM2.length!==g.condensables.length||
      !q.vaporKgM2.every(a=>a.length===N&&a.every(nonnegative))||!q.condensateKgM2.every(a=>a.length===N&&a.every(nonnegative)))
      throw RangeError('Invalid giant column '+i)
  })
}

// ---- thermodynamics --------------------------------------------------------
function qsat(P:Prep,i:number,T:number,p:number){
  const c=P.species[i],x0=c.satPa*Math.exp(Math.min(60,c.L/c.R*(1/c.satK-1/T)))/p,x=Math.min(x0,.9999)
  const d=x*c.mu+(1-x)*P.muBg,q=x*c.mu/d
  return {q,dT:x0>=.9999?0:c.mu*P.muBg/(d*d)*x*c.L/(c.R*T*T)}
}
/** Moist (or dry) adiabatic dlnT/dlnp for the saturated species. */
function lapse(P:Prep,T:number,k:number,vap:Float64Array[],off:number){
  let num=P.rBg,den=P.cp,wet=false
  for(let i=0;i<P.S;i++){
    const s=qsat(P,i,T,P.pm[k])
    if(s.q>0&&vap[i][off+k]/P.m[k]>=.98*s.q){
      wet=true;num+=P.species[i].L*s.q/T;den+=P.species[i].L**2*s.q/(P.species[i].R*T*T)
    }
  }
  return wet?num/den:P.rBg/P.cp
}
/** Heat-conserving saturation adjustment of one species in one layer. */
function equilibrate(P:Prep,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],off:number,k:number,i:number){
  const m=P.m[k],c=P.species[i],q=vap[i][off+k]/m,cond=cnd[i][off+k]/m,t=T[off+k]
  const lo=-cond,hi=q
  let d=0
  for(let it=0;it<14;it++){
    const s=qsat(P,i,t+c.L*d/P.cp,P.pm[k]),g=q-d-s.q
    if(Math.abs(g)<=1e-15*(q+s.q+1e-30)||(g<0&&d<=lo)||(g>0&&d>=hi))break
    d=clamp(d-g/(-1-s.dT*c.L/P.cp),lo,hi)
  }
  if(!d)return
  vap[i][off+k]=Math.max(0,(q-d)*m);cnd[i][off+k]=Math.max(0,(cond+d)*m);T[off+k]=t+c.L*d/P.cp
}
function equilibrateColumn(P:Prep,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],off:number){
  for(let k=0;k<P.N;k++)for(let i=0;i<P.S;i++)equilibrate(P,T,vap,cnd,off,k,i)
}
/** Energy-conserving convective adjustment of neighbouring layers to the local adiabat. */
function adjust(P:Prep,T:Float64Array,vap:Float64Array[],off:number){
  const {N,m,pm,cp}=P
  for(let pass=0;pass<120;pass++){
    let moved=0
    for(let k=N-2;k>=0;k--){
      const a=T[off+k],b=T[off+k+1],ratio=(pm[k+1]/pm[k])**lapse(P,(a+b)/2,k,vap,off)
      if(b>a*ratio*(1+1e-12)){
        const Ck=m[k]*cp,Cb=m[k+1]*cp,na=(Ck*a+Cb*b)/(Ck+Cb*ratio)
        moved=Math.max(moved,b-na*ratio);T[off+k]=na;T[off+k+1]=na*ratio
      }
    }
    if(moved<1e-9)break
  }
}
/** Hydrostatic heights with composition-dependent gas constant and g(r). */
function geometry(P:Prep,w:GiantWorld,T:ArrayLike<number>,vap:Float64Array[],off:number,zEdge:Float64Array,dz:Float64Array,R:Float64Array){
  const {N,S,m}=P,e=w.giant.edgesPa,a=P.radiusM,g0=P.g
  for(let k=0;k<N;k++){
    let q=0,r=0
    for(let i=0;i<S;i++){const x=vap[i][off+k]/m[k];q+=x;r+=x*P.species[i].R}
    R[k]=Math.max(0,1-q)*P.rBg+r
  }
  const layer=(k:number,zFrom:number,sign:number)=>{
    const ln=Math.log(e[k+1]/e[k]);let d=R[k]*T[off+k]/(g0*(a/(a+zFrom))**2)*ln
    d=R[k]*T[off+k]/(g0*(a/(a+zFrom+sign*d/2))**2)*ln
    return d
  }
  zEdge[P.ref]=0
  for(let k=P.ref-1;k>=0;k--){dz[k]=layer(k,zEdge[k+1],1);zEdge[k]=zEdge[k+1]+dz[k]}
  for(let k=P.ref;k<N;k++){dz[k]=layer(k,zEdge[k],-1);zEdge[k+1]=zEdge[k]-dz[k]}
}

// ---- radiation -------------------------------------------------------------
interface Rad {olr:number;absorbed:number;reflected:number;radK:number;radPa:number;dtMax:number}
function layerRT(tau:number,omega:number,g:number,out:Float64Array,k:number){
  if(tau<1e-12){out[2*k]=0;out[2*k+1]=1;return}
  const w=Math.min(omega,1-1e-9),g1=2-w*(1+g),g2=w*(1-g),kk=Math.sqrt(g1*g1-g2*g2)
  const x=Math.min(kk*tau,300),e=Math.exp(-2*x),th=(1-e)/(1+e),sech=2*Math.exp(-x)/(1+e),d=kk+g1*th
  out[2*k]=g2*th/d;out[2*k+1]=kk*sech/d
}
function radiate(P:Prep,w:GiantWorld,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],off:number,F0:number,heat:Float64Array,sc:Float64Array,out:Rad){
  const {N,S,m}=P,rd=w.giant.radiation,N1=N+1
  // sc layout: tau[N] | dnIn | dnOut | upIn | upOut | RT[2N] | Rb[N+1] | D[N+1]
  const tau=sc.subarray(0,N),dnIn=sc.subarray(N,2*N),dnOut=sc.subarray(2*N,3*N),upIn=sc.subarray(3*N,4*N),upOut=sc.subarray(4*N,5*N)
  const RT=sc.subarray(5*N,7*N),Rb=sc.subarray(7*N,7*N+N1),D=sc.subarray(7*N+N1,7*N+2*N1)
  let cum=0,found=false
  out.radK=T[off+N-1];out.radPa=P.pm[N-1];out.dtMax=Infinity
  for(let k=0;k<N;k++){
    let t=(P.cia[k]+P.hazeLw[k])*m[k]
    for(let i=0;i<S;i++)t+=P.species[i].lw*vap[i][off+k]+P.species[i].lwCloud*cnd[i][off+k]
    tau[k]=rd.diffusivity*t;cum+=tau[k]
    if(!found&&cum>=1){found=true;out.radK=T[off+k];out.radPa=P.pm[k]}
  }
  // Planck function linear in optical depth between interface values, so thick layers
  // exchange heat by diffusion (flux ~ dB/tau) instead of a blackbody jump.
  const edge=(k:number)=>sigma*(k<=0?T[off]:k>=N?T[off+N-1]:(T[off+k-1]+T[off+k])/2)**4
  let lastB=0
  const eDn=sc.subarray(7*N+2*N1,8*N+2*N1),eUp=sc.subarray(8*N+2*N1,9*N+2*N1)
  for(let k=0;k<N;k++){
    const x=tau[k],t=Math.exp(-x),one=-Math.expm1(-x),r=x<1e-6?1-x/2:one/x
    const c1=x<1e-4?x/2-x*x/6:1-r,c2=x<1e-4?x/2-x*x/3:r-t,Bk=sigma*T[off+k]**4,dB=edge(k+1)-edge(k),Bt=Math.max(0,Bk-dB/2)
    if(k===N-1)lastB=Bt+dB
    eDn[k]=Bt*one+dB*c1;eUp[k]=Bt*one+dB*c2
  }
  let dn=0
  for(let k=0;k<N;k++){dnIn[k]=dn;dn=dn*Math.exp(-tau[k])+eDn[k];dnOut[k]=dn}
  let up=lastB
  for(let k=N-1;k>=0;k--){upIn[k]=up;up=up*Math.exp(-tau[k])+eUp[k];upOut[k]=up}
  out.olr=up
  for(let k=0;k<N;k++){
    heat[off+k]=dnIn[k]-dnOut[k]+upIn[k]-upOut[k]
    const couple=Math.min(1,1/Math.max(1e-30,tau[k])+(k?1/Math.max(1e-30,tau[k-1]):0)+(k<N-1?1/Math.max(1e-30,tau[k+1]):0))
    out.dtMax=Math.min(out.dtMax,.2*m[k]*P.cp/Math.max(1e-30,couple*16*sigma*T[off+k]**3))
  }
  heat[off+N-1]-=lastB-dnOut[N-1] // no net radiative exchange with the deep interior
  out.absorbed=0;out.reflected=0
  if(F0>0){
    for(let k=0;k<N;k++){
      let a=P.sw0*m[k]+P.haze[k]*m[k],s=rd.rayleighM2kg*m[k],gs=0
      for(let i=0;i<S;i++){
        const c=P.species[i],ext=c.ext*cnd[i][off+k]
        a+=c.sw*vap[i][off+k]+(1-c.ssa)*ext;s+=c.ssa*ext;gs+=c.ssa*ext*c.asym
      }
      const t=rd.slant*(a+s)
      layerRT(t,t?s*rd.slant/t:0,s?gs/s:0,RT,k)
    }
    Rb[N]=0
    for(let k=N-1;k>=0;k--)Rb[k]=RT[2*k]+RT[2*k+1]**2*Rb[k+1]/(1-RT[2*k]*Rb[k+1])
    D[0]=F0
    for(let k=0;k<N;k++)D[k+1]=RT[2*k+1]*D[k]/(1-RT[2*k]*Rb[k+1])
    for(let k=0;k<N;k++){
      const sw=D[k]-Rb[k]*D[k]+Rb[k+1]*D[k+1]-D[k+1]+(k===N-1?D[N]:0)
      heat[off+k]+=sw;out.absorbed+=sw
    }
    out.reflected=Rb[0]*F0
  }
}
const scratchSize=(N:number)=>9*N+2*(N+1)

// ---- jets and transport ----------------------------------------------------
const rowLat=(H:number,j:number)=>Math.asin(1-2*(j+.5)/H)
function jetAt(g:GiantModel,latDeg:number){
  const l=g.dynamics.jetLatDeg,u=g.dynamics.jetMs
  if(latDeg<=l[0])return u[0]
  for(let i=1;i<l.length;i++)if(latDeg<=l[i]){const f=(latDeg-l[i-1])/(l[i]-l[i-1]);return u[i-1]+f*(u[i]-u[i-1])}
  return u[u.length-1]
}
/** Zonal-mean wind [row*N+level]: observed-style jet at the reference level,
 * barotropic below with a decay, thermal wind above from the zonal-mean T. */
function wind(P:Prep,w:GiantWorld,rowT:Float64Array){
  const {N,H}=P,d=w.giant.dynamics,u=new Float64Array(H*N),omega=2*Math.PI/w.planet.rotationS
  let kj=0
  for(let k=1;k<N;k++)if(Math.abs(Math.log(P.pm[k]/d.jetReferencePa))<Math.abs(Math.log(P.pm[kj]/d.jetReferencePa)))kj=k
  const limit=2*Math.max(...d.jetMs.map(Math.abs))+50
  for(let j=0;j<H;j++){
    const phi=rowLat(H,j),ref=jetAt(w.giant,phi/rad),a=Math.max(0,j-1),b=Math.min(H-1,j+1)
    const dy=P.radiusM*(rowLat(H,a)-rowLat(H,b)),sin=Math.sin(phi)
    const f=2*omega*(sin<0?-1:1)*Math.max(Math.abs(sin),Math.sin(d.equatorLatDeg*rad))
    for(let k=kj;k<N;k++)u[j*N+k]=ref*Math.exp(-Math.max(0,P.pm[k]-d.jetReferencePa)/d.jetDecayPa)
    for(let k=kj-1;k>=0;k--){
      const shear=P.rBg/f*(((rowT[a*N+k]-rowT[b*N+k])+(rowT[a*N+k+1]-rowT[b*N+k+1]))/2/dy)*Math.log(P.pm[k]/P.pm[k+1])
      u[j*N+k]=clamp(u[j*N+k+1]+shear,-limit,limit)
    }
  }
  return u
}
function rowMean(P:Prep,T:Float64Array){
  const {N,W,H}=P,r=new Float64Array(H*N)
  for(let j=0;j<H;j++)for(let i=0;i<W;i++)for(let k=0;k<N;k++)r[j*N+k]+=T[(j*W+i)*N+k]/W
  return r
}
function transport(P:Prep,w:GiantWorld,arrays:Float64Array[],T:Float64Array,dt:number){
  const {N,W,H}=P,d=w.giant.dynamics,u=wind(P,w,rowMean(P,T)),ring=new Float64Array(W)
  for(let j=0;j<H;j++){
    const dx=2*Math.PI*P.radiusM*Math.cos(rowLat(H,j))/W
    for(let k=0;k<N;k++){
      const c=u[j*N+k]*dt/dx
      if(!c)continue
      const s=Math.floor(c),f=c-s
      for(const a of arrays){
        for(let i=0;i<W;i++)ring[i]=a[(j*W+i)*N+k]
        for(let i=0;i<W;i++)a[(j*W+i)*N+k]=(1-f)*ring[((i-s)%W+W)%W]+f*ring[((i-s-1)%W+W)%W]
      }
    }
  }
  const coef=new Float64Array(Math.max(0,H-1)),ref=new Float64Array(H)
  for(let j=0;j<H;j++)ref[j]=jetAt(w.giant,rowLat(H,j)/rad)
  let max=0
  for(let j=0;j<H-1;j++){
    const dphi=rowLat(H,j)-rowLat(H,j+1),edge=Math.asin(1-2*(j+1)/H),shear=Math.abs(ref[j]-ref[j+1])/(P.radiusM*dphi)
    const K=d.eddyM2s/(1+(d.barrierPerS?(shear/d.barrierPerS)**2:0))
    coef[j]=K*dt*H*Math.cos(edge)/(2*P.radiusM**2*dphi);max=Math.max(max,coef[j])
  }
  const n=Math.max(1,Math.ceil(max/.2))
  for(let sub=0;sub<n;sub++)for(const a of arrays)for(let j=0;j<H-1;j++){
    const c=coef[j]/n
    if(!c)continue
    for(let i=0;i<W;i++)for(let k=0;k<N;k++){
      const x=(j*W+i)*N+k,y=x+W*N,q=c*(a[y]-a[x]);a[x]+=q;a[y]-=q
    }
  }
}
/** Implicit conservative vertical mixing of vapor, stronger in near-adiabatic layers. */
function mixVapor(P:Prep,w:GiantWorld,T:Float64Array,vap:Float64Array[],off:number,dt:number,sc:Float64Array){
  const {N,S,m,pm}=P,d=w.giant.dynamics,zE=sc.subarray(0,N+1),dz=sc.subarray(N+1,2*N+1),R=sc.subarray(2*N+1,3*N+1)
  const Dk=sc.subarray(3*N+1,4*N),cp=sc.subarray(4*N,5*N),dp=sc.subarray(5*N,6*N),rhs=sc.subarray(6*N,7*N)
  geometry(P,w,T,vap,off,zE,dz,R)
  const kd=P.rBg/P.cp
  for(let k=0;k<N-1;k++){
    const excess=Math.log(T[off+k+1]/T[off+k])-kd*Math.log(pm[k+1]/pm[k])
    const K=excess>-.03?d.convectiveKzzM2s:d.stableKzzM2s
    Dk[k]=K*((m[k]/dz[k]+m[k+1]/dz[k+1])/2)/((dz[k]+dz[k+1])/2)
  }
  for(let i=0;i<S;i++){
    for(let k=0;k<N;k++){
      const lo=k?Dk[k-1]:0,hi=k<N-1?Dk[k]:0
      dp[k]=m[k]/dt+lo+hi;cp[k]=-hi;rhs[k]=vap[i][off+k]/dt
    }
    // Thomas: lower diagonal is -Dk[k-1], upper is cp[k]
    const c=new Float64Array(N),r=new Float64Array(N)
    c[0]=cp[0]/dp[0];r[0]=rhs[0]/dp[0]
    for(let k=1;k<N;k++){
      const lo=-Dk[k-1],den=dp[k]-lo*c[k-1]
      c[k]=cp[k]/den;r[k]=(rhs[k]-lo*r[k-1])/den
    }
    let q=r[N-1]
    vap[i][off+N-1]=q*m[N-1]
    for(let k=N-2;k>=0;k--){q=r[k]-c[k]*q;vap[i][off+k]=Math.max(0,q)*m[k]}
  }
}
function sediment(P:Prep,w:GiantWorld,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],off:number,dt:number,sc:Float64Array){
  const {N,S}=P,zE=sc.subarray(0,N+1),dz=sc.subarray(N+1,2*N+1),R=sc.subarray(2*N+1,3*N+1)
  geometry(P,w,T,vap,off,zE,dz,R)
  for(let i=0;i<S;i++)for(let k=N-2;k>=0;k--){
    const move=Math.min(1,P.species[i].fall*dt/dz[k])*cnd[i][off+k]
    cnd[i][off+k]-=move;cnd[i][off+k+1]+=move
  }
}

// ---- state exchange --------------------------------------------------------
function unpack(P:Prep,s:GiantState){
  const {N,S}=P,n=s.columns.length,T=new Float64Array(n*N),vap=Array.from({length:S},()=>new Float64Array(n*N)),cnd=Array.from({length:S},()=>new Float64Array(n*N))
  s.columns.forEach((q,c)=>{
    for(let k=0;k<N;k++){
      T[c*N+k]=q.temperatureK[k]
      for(let i=0;i<S;i++){vap[i][c*N+k]=q.vaporKgM2[i][k];cnd[i][c*N+k]=q.condensateKgM2[i][k]}
    }
  })
  return {T,vap,cnd}
}
function pack(P:Prep,w:GiantWorld,s:GiantState,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],timeS:number):GiantState{
  const {N,S}=P,sc=new Float64Array(scratchSize(N)),heat=new Float64Array(T.length),out:Rad={olr:0,absorbed:0,reflected:0,radK:0,radPa:0,dtMax:0}
  return {timeS,columns:s.columns.map((_,c)=>{
    const off=c*N,v=Array.from({length:S},(_,i)=>Array.from(vap[i].subarray(off,off+N))),d=Array.from({length:S},(_,i)=>Array.from(cnd[i].subarray(off,off+N)))
    radiate(P,w,T,vap,cnd,off,0,heat,sc,out)
    return {temperatureK:Array.from(T.subarray(off,off+N)),airK:out.radK,liquid:0,
      ice:d.reduce((a,x)=>a+x.reduce((b,y)=>b+y,0),0),vapor:v.reduce((a,x)=>a+x.reduce((b,y)=>b+y,0),0),vaporKgM2:v,condensateKgM2:d}
  })}
}

export interface GiantStep {
  state:GiantState;dt:number
  netTopWm2:Float64Array;absorbedWm2:Float64Array;outgoingWm2:Float64Array;reflectedWm2:Float64Array
  netMeanWm2:number;absorbedMeanWm2:number;outgoingMeanWm2:number;internalWm2:number
}
/** One conservative step of the dedicated vertical solver (independent of stepClimate):
 * grey radiation with internal heat, jets and eddy transport, vapor mixing, saturation
 * adjustment, moist convective adjustment and sedimentation with re-evaporation. */
export function stepGiant(w:GiantWorld,s:GiantState,maxS:number):GiantStep{
  if(!positive(maxS))throw RangeError('Invalid giant step')
  check(w,s)
  const P=prep(w),{N,S,W,H}=P,n=W*H,{T,vap,cnd}=unpack(P,s),g=w.giant
  const heat=new Float64Array(n*N),sc=new Float64Array(scratchSize(N)),out:Rad={olr:0,absorbed:0,reflected:0,radK:0,radPa:0,dtMax:0}
  const net=new Float64Array(n),abs=new Float64Array(n),olr=new Float64Array(n),refl=new Float64Array(n)
  let dt=Math.min(maxS,g.maxStepS,w.planet.maxStepS)
  for(let c=0;c<n;c++){
    const {lat,lon}=climateCoordinates(W,H,c)
    radiate(P,w,T,vap,cnd,c*N,climateSun(w.planet,lat,lon,s.timeS),heat,sc,out)
    heat[c*N+N-1]+=g.internalWm2
    abs[c]=out.absorbed;olr[c]=out.olr;refl[c]=out.reflected;net[c]=out.absorbed+g.internalWm2-out.olr
    dt=Math.min(dt,out.dtMax)
    for(let k=0;k<N;k++)if(heat[c*N+k])dt=Math.min(dt,3*P.m[k]*P.cp/Math.abs(heat[c*N+k]))
  }
  if(!(s.timeS+dt>s.timeS))throw RangeError('Giant timestep underflow')
  for(let c=0;c<n;c++)for(let k=0;k<N;k++)T[c*N+k]+=dt*heat[c*N+k]/(P.m[k]*P.cp)
  transport(P,w,[T,...vap,...cnd],T,dt)
  const gsc=new Float64Array(8*N+4)
  for(let c=0;c<n;c++){
    const off=c*N
    if(S){
      mixVapor(P,w,T,vap,off,dt,gsc);equilibrateColumn(P,T,vap,cnd,off)
    }
    for(let r=0;r<3;r++){adjust(P,T,vap,off);equilibrateColumn(P,T,vap,cnd,off)}
    if(S){
      sediment(P,w,T,vap,cnd,off,dt,gsc);equilibrateColumn(P,T,vap,cnd,off);adjust(P,T,vap,off);equilibrateColumn(P,T,vap,cnd,off)
    }
  }
  const mean=(a:Float64Array)=>a.reduce((x,y)=>x+y,0)/n
  const state=pack(P,w,s,T,vap,cnd,s.timeS+dt)
  check(w,state)
  return {state,dt,netTopWm2:net,absorbedWm2:abs,outgoingWm2:olr,reflectedWm2:refl,netMeanWm2:mean(net),absorbedMeanWm2:mean(abs),
    outgoingMeanWm2:mean(olr),internalWm2:g.internalWm2}
}

export function giantBudget(w:GiantWorld,s:GiantState){
  check(w,s)
  const P=prep(w),{N,S}=P
  let energy=0,vapor=0,condensate=0,temperature=0
  const species=Array.from({length:S},()=>0)
  for(const q of s.columns){
    for(let k=0;k<N;k++){
      energy+=P.m[k]*P.cp*q.temperatureK[k]
      for(let i=0;i<S;i++){
        energy+=P.species[i].L*q.vaporKgM2[i][k]
        vapor+=q.vaporKgM2[i][k];condensate+=q.condensateKgM2[i][k]
        species[i]+=q.vaporKgM2[i][k]+q.condensateKgM2[i][k]
      }
    }
    temperature+=q.temperatureK[N-1]
  }
  const n=s.columns.length
  return {energyJm2:energy/n,vaporKgM2:vapor/n,condensateKgM2:condensate/n,volatileKgM2:(vapor+condensate)/n,
    speciesKgM2:species.map(x=>x/n),deepK:temperature/n}
}

export function advanceGiant(w:GiantWorld,input:GiantState,durationS:number,maxSteps=100000){
  if(!positive(durationS)||!Number.isSafeInteger(maxSteps)||maxSteps<1)throw RangeError('Invalid duration or budget')
  let state=input,steps=0,forcingJm2=0
  const end=input.timeS+durationS,start=giantBudget(w,state)
  if(!(end>input.timeS&&Number.isFinite(end)))throw RangeError('Time resolution exceeded')
  while(state.timeS<end){
    if(++steps>maxSteps)throw RangeError('Giant substep budget exceeded')
    const r=stepGiant(w,state,end-state.timeS)
    state=r.state;forcingJm2+=r.netMeanWm2*r.dt
  }
  const budget=giantBudget(w,state)
  return {state,steps,budget,forcingJm2,energyResidualJm2:budget.energyJm2-start.energyJm2-forcingJm2,
    volatileResidualKgM2:budget.volatileKgM2-start.volatileKgM2}
}

/** Convective adjustment and saturation only, for inspection and tests. */
export function adjustGiant(w:GiantWorld,s:GiantState):GiantState{
  check(w,s)
  const P=prep(w),{N}=P,{T,vap,cnd}=unpack(P,s)
  for(let c=0;c<s.columns.length;c++){
    for(let r=0;r<3;r++){adjust(P,T,vap,c*N);equilibrateColumn(P,T,vap,cnd,c*N)}
  }
  return pack(P,w,s,T,vap,cnd,s.timeS)
}

export function giantColumnProfile(w:GiantWorld,s:GiantState,column:number){
  check(w,s)
  const P=prep(w),{N}=P,q=s.columns[column]
  if(!q)throw RangeError('Invalid giant column')
  const {T,vap}=unpack(P,{...s,columns:[q]}),zE=new Float64Array(N+1),dz=new Float64Array(N),R=new Float64Array(N)
  geometry(P,w,T,vap,0,zE,dz,R)
  return {pressurePa:P.pm,edgesPa:[...w.giant.edgesPa],temperatureK:[...q.temperatureK],massKgM2:P.m,
    thicknessM:Array.from(dz),heightM:Array.from(dz,(_,k)=>(zE[k]+zE[k+1])/2),
    densityKgM3:Array.from(dz,(d,k)=>P.m[k]/d),meanMolarMassKgMol:Array.from(R,r=>R_GAS/r),
    scaleHeightM:Array.from(R,(r,k)=>r*q.temperatureK[k]/(P.g*(P.radiusM/(P.radiusM+(zE[k]+zE[k+1])/2))**2))}
}

export function giantJets(w:GiantWorld,s:GiantState){
  check(w,s)
  const P=prep(w),{T}=unpack(P,s),u=wind(P,w,rowMean(P,T))
  return {latDeg:Array.from({length:P.H},(_,j)=>rowLat(P.H,j)/rad),pressurePa:P.pm,
    uMs:Array.from({length:P.H},(_,j)=>Array.from(u.subarray(j*P.N,(j+1)*P.N)))}
}

export function giantDiagnostics(w:GiantWorld,s:GiantState){
  check(w,s)
  const P=prep(w),{N,S,W,H}=P,n=W*H,{T,vap,cnd}=unpack(P,s),heat=new Float64Array(n*N),sc=new Float64Array(scratchSize(N))
  const out:Rad={olr:0,absorbed:0,reflected:0,radK:0,radPa:0,dtMax:0},g=w.giant
  let abs=0,olr=0,refl=0,inc=0,radPa=0,cloud=0,topPa=0,tops=0,radK=0
  for(let c=0;c<n;c++){
    const {lat,lon}=climateCoordinates(W,H,c),F0=climateSun(w.planet,lat,lon,s.timeS)
    radiate(P,w,T,vap,cnd,c*N,F0,heat,sc,out)
    abs+=out.absorbed;olr+=out.olr;refl+=out.reflected;inc+=F0;radPa+=out.radPa;radK+=out.radK
    let col=0,top=-1
    for(let k=0;k<N;k++){
      let x=0
      for(let i=0;i<S;i++)x+=cnd[i][c*N+k]
      col+=x
      if(top<0&&x>1e-6)top=k
    }
    cloud+=col
    if(top>=0){topPa+=P.pm[top];tops++}
  }
  const jets=giantJets(w,s),at=Math.max(0,jets.pressurePa.findIndex(p=>p>=g.dynamics.jetReferencePa))
  const u=jets.uMs.map(r=>r[at])
  return {absorbedWm2:abs/n,outgoingWm2:olr/n,internalWm2:g.internalWm2,netWm2:(abs+g.internalWm2*n-olr)/n,
    bondAlbedo:inc?refl/inc:0,effectiveK:(olr/n/sigma)**.25,equilibriumK:(abs/n/sigma)**.25,
    emissionToAbsorbed:abs?olr/abs:Infinity,radiatingPa:radPa/n,radiatingK:radK/n,cloudKgM2:cloud/n,cloudTopPa:tops?topPa/tops:null,
    cloudColumns:tops/n,jetLatDeg:jets.latDeg,jetMs:u,maxJetMs:Math.max(...u.map(Math.abs))}
}

// ---- scenario --------------------------------------------------------------
function buildColumn(P:Prep,w:GiantWorld,Tdeep:number,Tstrat:number){
  const {N,S,m,pm}=P,T=new Float64Array(N),vap=Array.from({length:S},()=>new Float64Array(N)),cnd=Array.from({length:S},()=>new Float64Array(N))
  const deep=w.giant.condensables.map(c=>c.deepMassFraction)
  for(let i=0;i<S;i++)vap[i][N-1]=deep[i]*m[N-1]
  T[N-1]=Tdeep
  for(let k=N-2;k>=0;k--){
    const t=Math.max(Tstrat,T[k+1]*(pm[k]/pm[k+1])**lapse(P,T[k+1],k+1,vap,0))
    T[k]=t
    for(let i=0;i<S;i++)vap[i][k]=Math.min(vap[i][k+1]/m[k+1],qsat(P,i,t,pm[k]).q)*m[k]
  }
  for(let i=0;i<S;i++)for(let k=0;k<N-1;k++)if(T[k]>Tstrat*(1+1e-6))
    cnd[i][k]=w.giant.initial.cloudHoldup*Math.max(0,vap[i][k+1]/m[k+1]-vap[i][k]/m[k])*m[k]
  return {T,vap,cnd}
}

/** Radiative relaxation of the isothermal upper layers, so the start is not a
 * stratosphere far from its own radiative balance. */
function relaxUpper(P:Prep,w:GiantWorld,T:Float64Array,vap:Float64Array[],cnd:Float64Array[],F0:number,floor:number,carry:Float64Array,iters:number){
  const {N}=P,heat=new Float64Array(N),sc=new Float64Array(scratchSize(N)),out:Rad={olr:0,absorbed:0,reflected:0,radK:0,radPa:0,dtMax:0}
  let kt=0
  while(kt<N&&T[kt]<=floor*(1+1e-9))kt++
  for(let k=0;k<kt;k++)if(carry[k])T[k]=carry[k]
  for(let it=0;it<iters&&kt;it++){
    radiate(P,w,T,vap,cnd,0,F0,heat,sc,out)
    let moved=0
    for(let k=0;k<kt;k++){
      const d=clamp(.08*heat[k]/(Math.max(1e-30,1-Math.exp(-sc[k]))*16*sigma*T[k]**3),-5,5)
      T[k]=Math.max(10,T[k]+d);moved=Math.max(moved,Math.abs(d))
    }
    if(moved<1e-3)break
  }
  carry.set(T.subarray(0,kt))
}

/** A hydrogen-helium giant: `gas` is Jupiter-like, `ice` Neptune-like. Pass `body` to
 * choose Saturn or Uranus, `levels` for vertical resolution and `configure` to edit
 * the model (composition, opacities, jets, internal flux) before the balance is solved. */
export function giantScenario(kind:'gas'|'ice',width:number,height:number,options:{body?:GiantBody;levels?:number;configure?:(model:GiantModel)=>void}={}):{world:GiantWorld;state:GiantState}{
  if(kind!=='gas'&&kind!=='ice')throw RangeError('Invalid giant kind')
  const body=options.body??(kind==='gas'?'jupiter':'neptune'),preset=PRESETS[body]
  if(!preset||preset.model.kind!==kind||!Number.isInteger(width)||!Number.isInteger(height)||width<4||height<2)
    throw RangeError('Invalid giant scenario')
  const model=giantModel(body,options.levels??32)
  options.configure?.(model)
  const {planet:pl}=preset,n=width*height
  const planet:PlanetClimate={orbit:{...pl.orbit},radiusM:pl.radiusM,gravity:pl.gravity,yearS:pl.yearS,solarDayS:pl.rotationS,rotationS:pl.rotationS,
    initialLongitudeDeg:0,dailyMean:true,pressurePa:model.referencePa,gases:[],hazeDepth:0,cloudAlbedo:0,cloudOpacity:0,sensibleWm2K:0,
    evaporationS:1e6,precipitationS:1e5,airMixM2s:model.dynamics.eddyM2s,oceanMixM2s:0,windMs:Math.max(...model.dynamics.jetMs.map(Math.abs)),
    currentMs:0,iceFlowM2s:0,maxStepS:model.maxStepS}
  const world:GiantWorld={width,height,planet,columns:[],giant:model}
  const P=prep(world),{N}=P
  const rowStates:{T:Float64Array;vap:Float64Array[];cnd:Float64Array[];albedo:number;radK:number}[]=[]
  const sc=new Float64Array(scratchSize(N)),heat=new Float64Array(N),out:Rad={olr:0,absorbed:0,reflected:0,radK:0,radPa:0,dtMax:0}
  for(let j=0;j<height;j++){
    const {lat}=climateCoordinates(width,height,j*width),F0=climateSun(planet,lat,0,0)
    const target=(.7*F0+model.internalWm2)/sigma,Tstrat=.84*target**.25
    const carry=new Float64Array(N)
    const balance=(Td:number)=>{
      const c=buildColumn(P,world,Td,Tstrat)
      relaxUpper(P,world,c.T,c.vap,c.cnd,F0,Tstrat,carry,12)
      radiate(P,world,c.T,c.vap,c.cnd,0,F0,heat,sc,out)
      return {c,net:out.absorbed+model.internalWm2-out.olr}
    }
    let lo=Tstrat,hi=Tstrat*4
    while(balance(hi).net>0&&hi<5e4)hi*=1.5
    if(balance(lo).net<0||balance(hi).net>0)throw RangeError('No radiative-convective balance for the requested giant')
    for(let it=0;it<80;it++){const mid=(lo+hi)/2;if(balance(mid).net>0)lo=mid;else hi=mid}
    const c=balance((lo+hi)/2).c
    radiate(P,world,c.T,c.vap,c.cnd,0,F0,heat,sc,out)
    rowStates.push({...c,albedo:F0>0?out.reflected/F0:.3,radK:out.radK})
  }
  const columns:ClimateColumn[]=[],state:GiantState={timeS:0,columns:[]}
  const first=model.condensables[0]
  const bgMass=model.background.map(b=>b.moleFraction*b.molarMassKgMol/P.muBg)
  planet.gases=model.background.map((b,i):Substance=>({id:b.id,fraction:bgMass[i],density:b.molarMassKgMol*model.referencePa/(R_GAS*150),
    heatCapacity:b.cpJkgK,conductivity:.01,heatWkg:0,infraredM2kg:model.radiation.ciaM2kg,shortwaveM2kg:model.radiation.swGasM2kg}))
  for(let c=0;c<n;c++){
    const r=rowStates[Math.floor(c/width)],zE=new Float64Array(N+1),dz=new Float64Array(N),R=new Float64Array(N)
    geometry(P,world,r.T,r.vap,0,zE,dz,R)
    const T=Array.from(r.T),v=r.vap.map(a=>Array.from(a)),d=r.cnd.map(a=>Array.from(a))
    state.columns.push({temperatureK:T,airK:r.radK,liquid:0,
      ice:d.reduce((a,x)=>a+x.reduce((b,y)=>b+y,0),0),vapor:v.reduce((a,x)=>a+x.reduce((b,y)=>b+y,0),0),vaporKgM2:v,condensateKgM2:d})
    columns.push({elevationM:0,albedo:clamp(r.albedo,0,1),emissivity:1,ocean:false,basalWm2:model.internalWm2,weatherability:0,
      volatile:first?{id:first.id,meltingK:first.satK*.9,fusionJkg:1e5,vaporizationJkg:first.latentJkg,gasConstant:R_GAS/first.molarMassKgMol,
        referenceK:first.satK,referencePa:first.satPa,iceDensity:first.particleDensityKgM3,iceAlbedo:first.ssa*.9,coverKgM2:.05,
        vaporOpacity:first.lwVaporM2kg}:null,
      layers:Array.from({length:N},(_,k)=>({depthM:dz[k],tidalWm2:0,
        substances:model.background.map((b):Substance=>({id:b.id,fraction:b.moleFraction,density:b.molarMassKgMol*P.pm[k]/(R_GAS*T[k]),
          heatCapacity:b.cpJkgK,conductivity:.01,heatWkg:0,infraredM2kg:P.cia[k],shortwaveM2kg:model.radiation.swGasM2kg}))}))})
  }
  world.columns=columns
  columns.forEach(c=>c.layers.forEach(l=>bulkProperties(l.substances)))
  bulkProperties(planet.gases)
  return {world,state}
}
