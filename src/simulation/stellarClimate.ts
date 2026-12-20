import {RAD} from '../core/angles'
import {STEFAN_BOLTZMANN as SIGMA} from '../physics/contract'
import {climateCoordinates,type ClimateColumn,type ClimateState,type ClimateWorld,type PlanetClimate,type Substance} from './planetClimate'

/** 恒星结构、辐射与表面模块。SI，绝对 K，质量分数；“示意”层：Lane-Emden 多方球 + 理想气体 + 辐射压，
 * 不是恒星演化或核反应模型。参见 docs/climate/stars.md。 */
export const STELLAR_CONSTANTS=Object.freeze({
  G:6.6743e-11,c:299792458,h:6.62607015e-34,k:1.380649e-23,atomicMassKg:1.66053906660e-27,
  sigma:SIGMA,radiationConstant:4*SIGMA/299792458,wienM:2.897771955e-3,
  solarMassKg:1.98841e30,solarRadiusM:6.957e8,solarTeffK:5772,solarLuminosityW:3.828e26,astronomicalUnitM:1.495978707e11})
const {G,c:C,h:H,k:KB,atomicMassKg:MU,radiationConstant:A_RAD,astronomicalUnitM:AU}=STELLAR_CONSTANTS
const positive=(n:number)=>Number.isFinite(n)&&n>0
const nonnegative=(n:number)=>Number.isFinite(n)&&n>=0
const clip=(n:number)=>Math.max(0,Math.min(1,n))

const gl=new Map<number,{x:Float64Array;w:Float64Array}>()
/** [0,1] 上的 n 点 Gauss-Legendre 节点与权重。 */
export function gaussLegendre(n:number){
  let g=gl.get(n)
  if(g)return g
  if(!Number.isInteger(n)||n<1)throw RangeError('Invalid quadrature order')
  const x=new Float64Array(n),w=new Float64Array(n)
  for(let i=0;i<n;i++){
    let z=Math.cos(Math.PI*(i+.75)/(n+.5)),dp=1
    for(let it=0;it<100;it++){
      let p0=1,p1=z
      for(let j=2;j<=n;j++){const p2=((2*j-1)*z*p1-(j-1)*p0)/j;p0=p1;p1=p2}
      dp=n*(z*p1-p0)/(z*z-1)
      const dz=p1/dp
      z-=dz
      if(Math.abs(dz)<1e-15)break
    }
    x[i]=(1+z)/2;w[i]=1/((1-z*z)*dp*dp)
  }
  g={x,w};gl.set(n,g)
  return g
}

/* ---------- Lane-Emden ---------- */
export interface LaneEmden{
  n:number
  /** 在 xiMax 内 θ 到达 0；n=5 与 n>5 的无限解为 false。 */
  finite:boolean
  xi:Float64Array;theta:Float64Array;dtheta:Float64Array
  /** 表面（或终止点）ξ。无限解为 Infinity。 */
  xi1:number
  /** 表面（或终止点）dθ/dξ。 */
  dtheta1:number
  /** −ξ²θ'，在表面处给出质量积分；无限解取终止点值。 */
  massIntegral:number
  /** ρc/ρ̄ = ξ1/(3|θ'1|)；无限解为 Infinity。 */
  centralDensityRatio:number
}
/** 积分 θ'' + 2θ'/ξ + θⁿ = 0，θ(0)=1，θ'(0)=0。四阶 Runge-Kutta，起点用级数，
 * 表面用 RK4 步长二分求零点。解析解：n=0、1、5。 */
export function laneEmden(n:number,options:{step?:number;xiMax?:number}={}):LaneEmden{
  if(!(Number.isFinite(n)&&n>=0&&n<=5))throw RangeError('Polytropic index must be in [0,5]')
  const h=options.step??2e-3,xiMax=options.xiMax??(n<5?1e3:100)
  if(!positive(h)||h>.1||!positive(xiMax))throw RangeError('Invalid Lane-Emden step')
  const f=(x:number,t:number,p:number)=>-2*p/x-Math.max(t,0)**n
  const rk=(x:number,t:number,p:number,s:number):[number,number]=>{
    const a1=p,b1=f(x,t,p)
    const a2=p+s/2*b1,b2=f(x+s/2,t+s/2*a1,a2)
    const a3=p+s/2*b2,b3=f(x+s/2,t+s/2*a2,a3)
    const a4=p+s*b3,b4=f(x+s,t+s*a3,a4)
    return [t+s/6*(a1+2*a2+2*a3+a4),p+s/6*(b1+2*b2+2*b3+b4)]
  }
  const xs=[0,h],ts=[1,1-h*h/6+n*h**4/120],ps=[0,-h/3+n*h**3/30]
  let x=h,t=ts[1],p=ps[1],finite=false
  while(x<xiMax){
    const [t1,p1]=rk(x,t,p,h)
    if(t1<=0){
      let lo=0,hi=h
      for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(rk(x,t,p,mid)[0]>0)lo=mid;else hi=mid}
      const s=(lo+hi)/2
      xs.push(x+s);ts.push(0);ps.push(rk(x,t,p,s)[1]);finite=true
      break
    }
    x+=h;t=t1;p=p1
    xs.push(x);ts.push(t);ps.push(p)
  }
  const last=xs.length-1,xi1=finite?xs[last]:Infinity
  return {n,finite,xi:Float64Array.from(xs),theta:Float64Array.from(ts),dtheta:Float64Array.from(ps),xi1,dtheta1:ps[last],
    massIntegral:-(xs[last]**2)*ps[last],centralDensityRatio:finite?xs[last]/(3*Math.abs(ps[last])):Infinity}
}
/** 在积分表上用三次 Hermite 插值取 θ(ξ) 与 θ'(ξ)。 */
export function laneEmdenAt(le:LaneEmden,xi:number){
  const {xi:X,theta:T,dtheta:P,n}=le
  const x=Math.max(0,Math.min(X[X.length-1],xi))
  let lo=0,hi=X.length-1
  while(hi-lo>1){const mid=(lo+hi)>>1;if(X[mid]<=x)lo=mid;else hi=mid}
  const hh=X[hi]-X[lo],s=(x-X[lo])/hh
  const slope=(i:number)=>i?-2*P[i]/X[i]-Math.max(T[i],0)**n:-1/3
  const h00=(1+2*s)*(1-s)**2,h10=s*(1-s)**2,h01=s*s*(3-2*s),h11=s*s*(s-1)
  return {theta:h00*T[lo]+h10*hh*P[lo]+h01*T[hi]+h11*hh*P[hi],
    dtheta:h00*P[lo]+h10*hh*slope(lo)+h01*P[hi]+h11*hh*slope(hi)}
}

/* ---------- 成分、状态方程、不透明度 ---------- */
export interface StellarComposition{hydrogen:number;helium:number;metals:number}
/** 完全电离：1/μ = 2X + 3Y/4 + Z/2。 */
export function ionizedMeanMolecularWeight(x:StellarComposition){
  checkComposition(x)
  return 1/(2*x.hydrogen+.75*x.helium+.5*x.metals)
}
/** 中性气体（光球）：1/μ = X + Y/4 + Z/16，重元素按平均原子量 16 近似，忽略分子与部分电离。 */
export function neutralMeanMolecularWeight(x:StellarComposition){
  checkComposition(x)
  return 1/(x.hydrogen+.25*x.helium+x.metals/16)
}
function checkComposition(x:StellarComposition){
  if(![x.hydrogen,x.helium,x.metals].every(nonnegative)||Math.abs(x.hydrogen+x.helium+x.metals-1)>1e-6)
    throw RangeError('Composition mass fractions must be nonnegative and sum to one')
}
/** 解 P = ρkT/(μ m_u) + aT⁴/3 的 T。牛顿法从气体压与辐射压两个上界的较小者单调收敛。ρ 或 P 为 0 时返回 0。 */
export function gasRadiationTemperature(pressurePa:number,densityKgM3:number,mu:number){
  if(!(pressurePa>=0)||!(densityKgM3>=0)||!positive(mu)||!Number.isFinite(pressurePa+densityKgM3))throw RangeError('Invalid equation of state input')
  if(!pressurePa||!densityKgM3)return 0
  const g=densityKgM3*KB/(mu*MU)
  let T=Math.min(pressurePa/g,(3*pressurePa/A_RAD)**.25)
  for(let i=0;i<100;i++){
    const d=(g*T+A_RAD*T**4/3-pressurePa)/(g+4*A_RAD*T**3/3)
    T-=d
    if(Math.abs(d)<=1e-14*T)break
  }
  return T
}
/** 绝热梯度 ∇ad = 2(4−3β)/(32−24β−3β²)；β=1 为 0.4，β=0 为 0.25。 */
export function adiabaticGradient(beta:number){
  if(!(beta>=0&&beta<=1))throw RangeError('beta must be in [0,1]')
  return 2*(4-3*beta)/(32-24*beta-3*beta*beta)
}
/** 电子散射 + Kramers 自由-自由 + 束缚-自由，m²/kg。简单相加，不含 guillotine 因子，
 * 在太阳中心附近束缚-自由偏高，只用于量级与标度检验。 */
export function stellarOpacity(x:StellarComposition,densityKgM3:number,temperatureK:number){
  checkComposition(x)
  if(!positive(densityKgM3)||!positive(temperatureK))throw RangeError('Invalid opacity input')
  const k=densityKgM3*temperatureK**-3.5,electronScattering=.02*(1+x.hydrogen)
  const freeFree=3.68e18*(1-x.metals)*(1+x.hydrogen)*k,boundFree=4.34e21*x.metals*(1+x.hydrogen)*k
  return {electronScattering,freeFree,boundFree,total:electronScattering+freeFree+boundFree}
}
/** 辐射温度梯度 ∇rad = 3κLP/(16π a c G m T⁴)。 */
export function radiativeGradient(pressurePa:number,temperatureK:number,massKg:number,luminosityW:number,kappaM2kg:number){
  return 3*kappaM2kg*luminosityW*pressurePa/(16*Math.PI*A_RAD*C*G*massKg*temperatureK**4)
}
/** 扩散光度 L = −16π a c r² T³ (dT/dr) / (3κρ)。 */
export function diffusionLuminosity(radiusM:number,densityKgM3:number,temperatureK:number,dTdrKm:number,kappaM2kg:number){
  return -16*Math.PI*A_RAD*C*radiusM**2*temperatureK**3*dTdrKm/(3*kappaM2kg*densityKgM3)
}
/** Eddington 光度 4πGMc/κ。 */
export function eddingtonLuminosity(massKg:number,kappaM2kg:number){return 4*Math.PI*G*massKg*C/kappaM2kg}
const M3=2.0182358 // −ξ²θ' (n=3)
/** n=3 的 Eddington 标准模型：气体压分数 β，满足 (1−β)/β⁴ = a μ⁴ m_u⁴ K³ / (3 k⁴)，
 * K = πG (M/(4π M₃))^{2/3}。大质量时 β→0（辐射压主导），小质量时 1−β≈该右端。 */
export function eddingtonBeta(massKg:number,mu:number){
  if(!positive(massKg)||!positive(mu))throw RangeError('Invalid Eddington model input')
  const K=Math.PI*G*(massKg/(4*Math.PI*M3))**(2/3)
  const q=A_RAD*mu**4*MU**4*K**3/(3*KB**4)
  let lo=0,hi=1
  for(let i=0;i<200;i++){
    const b=(lo+hi)/2
    if((1-b)/b**4>q)lo=b;else hi=b
  }
  return (lo+hi)/2
}
/** 常数 κ 的 Eddington 标准模型光度 4πGMc(1−β)/κ。 */
export function eddingtonModelLuminosity(massKg:number,mu:number,kappaM2kg:number){
  return eddingtonLuminosity(massKg,kappaM2kg)*(1-eddingtonBeta(massKg,mu))
}

/* ---------- 辐射与临边昏暗 ---------- */
/** Planck 谱辐亮度 B_λ，W m⁻² sr⁻¹ m⁻¹。 */
export function planck(wavelengthM:number,temperatureK:number){
  if(!positive(wavelengthM)||!nonnegative(temperatureK))throw RangeError('Invalid Planck input')
  if(!temperatureK)return 0
  const x=H*C/(wavelengthM*KB*temperatureK)
  return x>700?0:2*H*C*C/wavelengthM**5/Math.expm1(x)
}
/** 黑体在 [λ1,λ2] 内占 σT⁴ 的份额；λ1=0 表示从 0 起，λ2=Infinity 表示到无穷。 */
export function blackbodyBandFraction(lambda1M:number,lambda2M:number,temperatureK:number){
  if(!positive(temperatureK)||!(lambda1M>=0)||!(lambda2M>lambda1M))throw RangeError('Invalid band')
  const x=(l:number)=>l===0?Infinity:l===Infinity?0:H*C/(l*KB*temperatureK)
  const a=x(lambda2M),b=Math.min(x(lambda1M),80),g=gaussLegendre(16)
  let sum=0
  const panels=Math.max(1,Math.ceil((b-a)/2))
  for(let p=0;p<panels;p++){
    const lo=a+(b-a)*p/panels,w=(b-a)/panels
    for(let i=0;i<g.x.length;i++){const u=lo+w*g.x[i];sum+=g.w[i]*w*u**3/Math.expm1(u)}
  }
  return 15/Math.PI**4*sum
}
export type LimbLaw=
  |{kind:'none'}
  |{kind:'linear';u:number}
  |{kind:'quadratic';u1:number;u2:number}
  |{kind:'power2';c:number;alpha:number}
  |{kind:'claret4';a:readonly [number,number,number,number]}
/** 灰大气 Eddington 近似的双色等效：I(μ)/I(1) = (2+3μ)/5。 */
export const EDDINGTON_GRAY_LIMB:LimbLaw=Object.freeze({kind:'linear',u:.6})
/** 归一到 I(1)=1 的临边亮度 I(μ)/I(1)。 */
export function limbIntensity(law:LimbLaw,mu:number){
  const m=clip(mu),o=1-m
  switch(law.kind){
    case 'none':return 1
    case 'linear':return 1-law.u*o
    case 'quadratic':return 1-law.u1*o-law.u2*o*o
    case 'power2':return 1-law.c*(1-m**law.alpha)
    case 'claret4':return 1-law.a.reduce((s,a,k)=>s+a*(1-m**((k+1)/2)),0)
  }
}
export function checkLimbLaw(law:LimbLaw){
  for(let i=0;i<=64;i++){const v=limbIntensity(law,i/64);if(!Number.isFinite(v)||v<0)throw RangeError('Invalid limb darkening law')}
  return law
}
/** 圆盘平均 2∫₀¹ I(μ)μ dμ = 平面流量/(π I(1))。解析：线性 1−u/3，二次 1−u1/3−u2/6，power2 1−cα/(α+2)。 */
export function limbMean(law:LimbLaw){
  checkLimbLaw(law)
  const g=gaussLegendre(32)
  let s=0
  for(let i=0;i<g.x.length;i++)s+=g.w[i]*limbIntensity(law,g.x[i]**2)*g.x[i]**3
  return 4*s
}
/** 灰大气（Eddington T⁴ = ¾Teff⁴(τ+⅔)）的出射强度。给波长为谱强度 W m⁻² sr⁻¹ m⁻¹，
 * 不给为全波段 W m⁻² sr⁻¹，其解析解 3σTeff⁴(μ+⅔)/(4π)。越短的波长临边越暗。 */
export function grayLimbIntensity(teffK:number,mu:number,wavelengthM?:number){
  if(!positive(teffK))throw RangeError('Invalid effective temperature')
  const m=clip(mu)
  if(wavelengthM===undefined)return 3*SIGMA*teffK**4*(m+2/3)/(4*Math.PI)
  const N=120,U=20,hh=U/N
  let s=0
  for(let i=0;i<=N;i++){
    const u=i*hh,w=i===0||i===N?1:i%2?4:2
    s+=w*planck(wavelengthM,teffK*(.75*(m*u+2/3))**.25)*Math.exp(-u)
  }
  return s*hh/3
}

/* ---------- 恒星规格 ---------- */
export interface StellarSpot{
  latitudeDeg:number;longitudeDeg:number
  /** 完全生效区的角半径（度，沿表面）。 */
  radiusDeg:number
  /** 外缘 cos² 渐变宽度（度），0 为硬边。 */
  edgeDeg:number
  /** 区内有效温度；低于 Teff 为黑子，高于为光斑。 */
  temperatureK:number
}
export interface StellarSpec{
  massKg:number;radiusM:number;teffK:number
  /** Lane-Emden 指数 n，[0,5)。3 近似太阳辐射区，1.5 为完全对流。 */
  polytropeIndex:number
  composition:StellarComposition
  /** 带符号自转周期 s，负为逆行。 */
  rotationPeriodS:number
  /** 自转轴与视线夹角，度；90 为赤道视角。 */
  inclinationDeg:number
  limbDarkening:LimbLaw
  spots:StellarSpot[]
  /** τ=2/3 处的 Rosseland 不透明度，m²/kg，用于光球压力。 */
  photosphereOpacityM2kg:number
  /** 气候表层厚度，单位光球标高。 */
  layerScaleHeights:number
}
export type StellarSpecInput=Partial<Omit<StellarSpec,'composition'|'spots'>>&{composition?:Partial<StellarComposition>;spots?:readonly Partial<StellarSpot>[]}
/** 默认是类太阳参数和三个示意斑（不是观测）。返回新对象，不改输入。 */
export function stellarSpec(input:StellarSpecInput={}):StellarSpec{
  const spec:StellarSpec={
    massKg:STELLAR_CONSTANTS.solarMassKg,radiusM:STELLAR_CONSTANTS.solarRadiusM,teffK:STELLAR_CONSTANTS.solarTeffK,
    polytropeIndex:3,rotationPeriodS:25.4*86400,inclinationDeg:90,photosphereOpacityM2kg:.03,layerScaleHeights:10,
    limbDarkening:{kind:'quadratic',u1:.55,u2:.2},...input as object,
    composition:{hydrogen:.7381,helium:.2485,metals:.0134,...input.composition},
    spots:(input.spots??[
      {latitudeDeg:15,longitudeDeg:40,radiusDeg:8,edgeDeg:4,temperatureK:4300},
      {latitudeDeg:-22,longitudeDeg:200,radiusDeg:5,edgeDeg:3,temperatureK:4500},
      {latitudeDeg:30,longitudeDeg:120,radiusDeg:6,edgeDeg:6,temperatureK:5900}]).map(s=>({
      latitudeDeg:0,longitudeDeg:0,radiusDeg:5,edgeDeg:0,temperatureK:STELLAR_CONSTANTS.solarTeffK-1000,...s}))}
  spec.limbDarkening={...spec.limbDarkening}
  if(![spec.massKg,spec.radiusM,spec.teffK,spec.photosphereOpacityM2kg,spec.layerScaleHeights].every(positive)||
    !(spec.polytropeIndex>=0&&spec.polytropeIndex<5)||!Number.isFinite(spec.rotationPeriodS)||!spec.rotationPeriodS||
    !(spec.inclinationDeg>=0&&spec.inclinationDeg<=180))throw RangeError('Invalid stellar spec')
  checkComposition(spec.composition)
  checkLimbLaw(spec.limbDarkening)
  for(const s of spec.spots)
    if(!(Math.abs(s.latitudeDeg)<=90)||!Number.isFinite(s.longitudeDeg)||!(s.radiusDeg>=0&&s.radiusDeg<=180)||
      !nonnegative(s.edgeDeg)||s.radiusDeg+s.edgeDeg>180||!positive(s.temperatureK))throw RangeError('Invalid stellar spot')
  return spec
}
export const stellarSurfaceGravity=(s:StellarSpec)=>G*s.massKg/s.radiusM**2
export const stellarEscapeVelocity=(s:StellarSpec)=>Math.sqrt(2*G*s.massKg/s.radiusM)
export const stellarLuminosity=(s:StellarSpec)=>4*Math.PI*s.radiusM**2*SIGMA*s.teffK**4

/* ---------- 内部结构 ---------- */
export interface StellarStructure{
  spec:StellarSpec;le:LaneEmden
  meanMolecularWeight:number
  centralDensityKgM3:number;centralPressurePa:number;centralTemperatureK:number;centralBeta:number
  /** P = Kρ^{1+1/n}，n=0 为 null。 */
  polytropicK:number|null
  scaleLengthM:number
  /** −3GM²/((5−n)R)。 */
  gravitationalEnergyJ:number
  luminosityW:number
  radiusM:Float64Array;massKg:Float64Array;densityKgM3:Float64Array;pressurePa:Float64Array
  temperatureK:Float64Array;beta:Float64Array
}
/** 多方球结构：ρ=ρcθⁿ，P=Pcθ^{n+1}，m=4πa³ρc(−ξ²θ')，Pc = GM²/R⁴/(4π(n+1)θ'₁²)。
 * 温度由气体 + 辐射压方程解出；表面 ρ=P=T=0（多方球不分辨光球）。 */
export function stellarStructure(input:StellarSpecInput={},points=256):StellarStructure{
  const spec=stellarSpec(input),n=spec.polytropeIndex
  if(!Number.isInteger(points)||points<8)throw RangeError('Invalid profile resolution')
  const le=laneEmden(n),M=spec.massKg,R=spec.radiusM,mu=ionizedMeanMolecularWeight(spec.composition)
  const rhoC=3*M/(4*Math.PI*R**3)*le.centralDensityRatio,a=R/le.xi1
  const pC=G*M*M/R**4/(4*Math.PI*(n+1)*le.dtheta1**2)
  const out={radiusM:new Float64Array(points+1),massKg:new Float64Array(points+1),densityKgM3:new Float64Array(points+1),
    pressurePa:new Float64Array(points+1),temperatureK:new Float64Array(points+1),beta:new Float64Array(points+1)}
  for(let i=0;i<=points;i++){
    const xi=le.xi1*i/points,at=i===points?{theta:0,dtheta:le.dtheta1}:laneEmdenAt(le,xi)
    const th=Math.max(0,at.theta),rho=n?rhoC*th**n:rhoC,P=pC*th**(n+1)
    out.radiusM[i]=a*xi
    out.massKg[i]=4*Math.PI*a**3*rhoC*(-xi*xi*at.dtheta)
    out.densityKgM3[i]=i===points?(n?0:rhoC):rho;out.pressurePa[i]=P
    const T=gasRadiationTemperature(P,out.densityKgM3[i],mu)
    out.temperatureK[i]=T
    out.beta[i]=P>0&&T>0?out.densityKgM3[i]*KB*T/(mu*MU)/P:1
  }
  return {spec,le,meanMolecularWeight:mu,centralDensityKgM3:rhoC,centralPressurePa:pC,centralTemperatureK:out.temperatureK[0],
    centralBeta:out.beta[0],polytropicK:n?pC/rhoC**(1+1/n):null,scaleLengthM:a,
    gravitationalEnergyJ:-3*G*M*M/((5-n)*R),luminosityW:stellarLuminosity(spec),...out}
}
export interface RadiativeProfile{kappaM2kg:Float64Array;gradRad:Float64Array;gradAd:Float64Array;convective:Uint8Array;fluxWm2:Float64Array}
/** 在给定光度下逐点比较 ∇rad 与 ∇ad（Schwarzschild 判据）。中心与表面（m、T 或 ρ 为 0）给 NaN，
 * 光度取常数（外区近似），不求解能量产生。 */
export function radiativeProfile(s:StellarStructure,luminosityW=s.luminosityW,
  opacity:(densityKgM3:number,temperatureK:number)=>number=(rho,T)=>stellarOpacity(s.spec.composition,rho,T).total):RadiativeProfile{
  if(!positive(luminosityW))throw RangeError('Invalid luminosity')
  const N=s.radiusM.length,out={kappaM2kg:new Float64Array(N).fill(NaN),gradRad:new Float64Array(N).fill(NaN),
    gradAd:new Float64Array(N).fill(NaN),convective:new Uint8Array(N),fluxWm2:new Float64Array(N).fill(NaN)}
  for(let i=0;i<N;i++){
    const r=s.radiusM[i]
    if(r>0)out.fluxWm2[i]=luminosityW/(4*Math.PI*r*r)
    if(!(i&&i<N-1&&s.temperatureK[i]>0&&s.densityKgM3[i]>0&&s.massKg[i]>0))continue
    const k=opacity(s.densityKgM3[i],s.temperatureK[i])
    out.kappaM2kg[i]=k
    out.gradRad[i]=radiativeGradient(s.pressurePa[i],s.temperatureK[i],s.massKg[i],luminosityW,k)
    out.gradAd[i]=adiabaticGradient(s.beta[i])
    out.convective[i]=out.gradRad[i]>out.gradAd[i]?1:0
  }
  return out
}
/** 光球：压力 P=2g/(3κ)，ρ=Pμm_u/(kT)，标高 H=kT/(μ m_u g)，cp=5k/(2μm_u)；
 * 气候表层取 layerScaleHeights 个标高、均匀密度；relaxationS 为 C/(4σT³)。 */
export function photosphere(input:StellarSpecInput={}){
  const spec=stellarSpec(input),g=stellarSurfaceGravity(spec),mu=neutralMeanMolecularWeight(spec.composition)
  const pressurePa=2*g/(3*spec.photosphereOpacityM2kg),densityKgM3=pressurePa*mu*MU/(KB*spec.teffK)
  const scaleHeightM=KB*spec.teffK/(mu*MU*g),heatCapacityJkgK=2.5*KB/(mu*MU),layerDepthM=scaleHeightM*spec.layerScaleHeights
  return {gravity:g,meanMolecularWeight:mu,pressurePa,densityKgM3,scaleHeightM,heatCapacityJkgK,layerDepthM,
    relaxationS:densityKgM3*heatCapacityJkgK*layerDepthM/(4*SIGMA*spec.teffK**3)}
}

/* ---------- 表面温度图与观测 ---------- */
function checkGrid(width:number,height:number){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<4||height<2)throw RangeError('Invalid stellar grid')
}
/** 等面积网格（与 planetClimate 相同，北到南）上的有效温度。斑与光球按 σT⁴ 通量混合，
 * 多个斑按顺序覆盖。 */
export function stellarTemperatureMap(input:StellarSpecInput={},width:number,height:number){
  const spec=stellarSpec(input)
  checkGrid(width,height)
  const out=new Float64Array(width*height),base=SIGMA*spec.teffK**4
  const spots=spec.spots.map(s=>({sl:Math.sin(s.latitudeDeg*RAD),cl:Math.cos(s.latitudeDeg*RAD),lon:s.longitudeDeg,
    flux:SIGMA*s.temperatureK**4,r:s.radiusDeg*RAD,w:s.edgeDeg*RAD}))
  for(let i=0;i<out.length;i++){
    const {lat,lon}=climateCoordinates(width,height,i),sl=Math.sin(lat*RAD),cl=Math.cos(lat*RAD)
    let flux=base
    for(const s of spots){
      const d=Math.acos(Math.max(-1,Math.min(1,sl*s.sl+cl*s.cl*Math.cos((lon-s.lon)*RAD))))
      const w=d<=s.r?1:s.w>0&&d<s.r+s.w?.5*(1+Math.cos(Math.PI*(d-s.r)/s.w)):0
      flux+=w*(s.flux-flux)
    }
    out[i]=(flux/SIGMA)**.25
  }
  return out
}
/** 等面积图的光度 4πR² ⟨σT⁴⟩。 */
export function stellarMapLuminosity(map:ArrayLike<number>,input:StellarSpecInput={}){
  const spec=stellarSpec(input)
  let s=0
  for(let i=0;i<map.length;i++)s+=SIGMA*map[i]**4
  return 4*Math.PI*spec.radiusM**2*s/map.length
}
export interface IrradianceOptions{
  /** 观测距离，默认 1 AU。 */
  distanceM?:number
  /** 给出则返回谱辐照度 W m⁻³，否则全波段 W m⁻²。 */
  wavelengthM?:number
  /** 'law'：用规格里的经验临边律并保持每格 σT⁴（通量守恒）；'gray'：灰大气出射强度（随波长）。 */
  limb?:'law'|'gray'
}
/** 自转相位 phase（周）时圆盘积分辐照度。网格来自 stellarTemperatureMap，自转按周期符号旋转。
 * 单格强度 × μ × 立体角求和，μ≤0 的背面不计。 */
export function stellarIrradiance(map:ArrayLike<number>,width:number,height:number,input:StellarSpecInput={},phase=0,options:IrradianceOptions={}){
  const spec=stellarSpec(input)
  checkGrid(width,height)
  if(map.length!==width*height||!Number.isFinite(phase))throw RangeError('Invalid stellar map')
  const d=options.distanceM??AU,lambda=options.wavelengthM
  if(!positive(d)||(lambda!==undefined&&!positive(lambda)))throw RangeError('Invalid irradiance options')
  const b=(90-spec.inclinationDeg)*RAD,lon0=-360*phase*Math.sign(spec.rotationPeriodS),sb=Math.sin(b),cb=Math.cos(b)
  const dOmega=4*Math.PI/(width*height),mean=limbMean(spec.limbDarkening),gray=options.limb==='gray'
  let sum=0
  for(let i=0;i<map.length;i++){
    const {lat,lon}=climateCoordinates(width,height,i)
    const mu=Math.sin(lat*RAD)*sb+Math.cos(lat*RAD)*cb*Math.cos((lon-lon0)*RAD)
    if(mu<=0)continue
    const T=map[i]
    const I=gray?grayLimbIntensity(T,mu,lambda):
      (lambda===undefined?SIGMA*T**4/Math.PI:planck(lambda,T))*limbIntensity(spec.limbDarkening,mu)/mean
    sum+=I*mu*dOmega
  }
  return sum*(spec.radiusM/d)**2
}
/** 相位序列上的光变曲线。 */
export function stellarLightCurve(input:StellarSpecInput,width:number,height:number,phases:readonly number[],options:IrradianceOptions={}){
  const spec=stellarSpec(input),map=stellarTemperatureMap(spec,width,height)
  return phases.map(p=>stellarIrradiance(map,width,height,spec,p,options))
}
/** 无斑恒星在距离 d 的谱辐照度 W m⁻³。'blackbody'：πB_λ(Teff)(R/d)²；'gray'：灰大气临边积分
 * 2π∫I(μ)μdμ，全波段积分回到 σTeff⁴(R/d)²。 */
export function spectralIrradiance(input:StellarSpecInput,wavelengthM:number,distanceM=AU,model:'blackbody'|'gray'='blackbody'){
  const spec=stellarSpec(input)
  if(!positive(distanceM)||!positive(wavelengthM))throw RangeError('Invalid spectral irradiance input')
  const f=(spec.radiusM/distanceM)**2
  if(model==='blackbody')return Math.PI*planck(wavelengthM,spec.teffK)*f
  const g=gaussLegendre(24)
  let s=0
  for(let i=0;i<g.x.length;i++)s+=g.w[i]*grayLimbIntensity(spec.teffK,g.x[i]**2,wavelengthM)*g.x[i]**3
  return 4*Math.PI*s*f
}

/* ---------- 气候场景 ---------- */
export function stellarWorld(input:StellarSpecInput,width:number,height:number):{world:ClimateWorld;state:ClimateState}{
  const spec=stellarSpec(input),ph=photosphere(spec),map=stellarTemperatureMap(spec,width,height)
  const plasma:Substance={id:'photosphere-plasma',fraction:1,density:ph.densityKgM3,heatCapacity:ph.heatCapacityJkgK,
    conductivity:0,heatWkg:0,infraredM2kg:0,shortwaveM2kg:0}
  const planet:PlanetClimate={
    orbit:{solarConstantWm2:0,obliquityDeg:0,eccentricity:0,perihelionLongitudeDeg:0},
    radiusM:spec.radiusM,gravity:ph.gravity,yearS:Math.abs(spec.rotationPeriodS),solarDayS:null,rotationS:spec.rotationPeriodS,
    initialLongitudeDeg:0,dailyMean:true,pressurePa:0,gases:[],hazeDepth:0,cloudAlbedo:0,cloudOpacity:0,sensibleWm2K:0,
    evaporationS:1,precipitationS:1,airMixM2s:0,oceanMixM2s:0,windMs:0,currentMs:0,iceFlowM2s:0,
    maxStepS:Math.min(3600,.2*ph.relaxationS)}
  const columns:ClimateColumn[]=Array.from(map,T=>({elevationM:0,albedo:0,emissivity:1,ocean:false,volatile:null,
    weatherability:0,basalWm2:SIGMA*T**4,layers:[{depthM:ph.layerDepthM,substances:[plasma],tidalWm2:0}]}))
  return {world:{width,height,planet,columns},
    state:{timeS:0,columns:Array.from(map,T=>({temperatureK:[T],airK:T,liquid:0,ice:0,vapor:0}))}}
}
/** 默认类太阳恒星：无大气，外部光照为 0，每列底部通量 σT⁴ 使表层稳定在斑图的有效温度，
 * temperatureK[0] 即表面有效温度图。参数可用 stellarWorld 改。 */
export function stellarScenario(width:number,height:number):{world:ClimateWorld;state:ClimateState}{
  checkGrid(width,height)
  return stellarWorld({},width,height)
}
