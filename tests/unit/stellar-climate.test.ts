import {test,expect} from 'bun:test'
import {advanceClimate,stepClimate} from '../../src/simulation/planetClimate'
import {STELLAR_CONSTANTS as K,laneEmden,laneEmdenAt,stellarStructure,radiativeProfile,eddingtonBeta,eddingtonLuminosity,
  eddingtonModelLuminosity,diffusionLuminosity,gasRadiationTemperature,ionizedMeanMolecularWeight,neutralMeanMolecularWeight,
  adiabaticGradient,stellarOpacity,planck,blackbodyBandFraction,limbIntensity,limbMean,grayLimbIntensity,spectralIrradiance,
  stellarSpec,stellarTemperatureMap,stellarMapLuminosity,stellarIrradiance,stellarLightCurve,stellarScenario,stellarWorld,
  photosphere,gaussLegendre} from '../../src/simulation/stellarClimate'

const near=(a:number,b:number,rel:number)=>expect(Math.abs(a-b)).toBeLessThanOrEqual(rel*Math.max(Math.abs(a),Math.abs(b),1e-300))

test('Gauss-Legendre integrates polynomials exactly',()=>{
  const g=gaussLegendre(8)
  let s=0
  for(let i=0;i<8;i++)s+=g.w[i]*g.x[i]**9
  near(s,.1,1e-13)
})

test('Lane-Emden matches analytic n=0, 1, 5 and tabulated n=1.5, 3',()=>{
  const l0=laneEmden(0),l1=laneEmden(1),l5=laneEmden(5)
  near(l0.xi1,Math.sqrt(6),1e-9);near(l0.massIntegral,2*Math.sqrt(6),1e-9);near(l0.centralDensityRatio,1,1e-9)
  near(l1.xi1,Math.PI,1e-9);near(l1.massIntegral,Math.PI,1e-9);near(l1.centralDensityRatio,Math.PI**2/3,1e-9)
  for(const x of [.3,1,2.4]){
    near(laneEmdenAt(l1,x).theta,Math.sin(x)/x,1e-8)
    near(laneEmdenAt(l0,x).theta,1-x*x/6,1e-8)
  }
  expect(l5.finite).toBe(false);expect(l5.xi1).toBe(Infinity)
  for(const x of [1,5,10])near(laneEmdenAt(l5,x).theta,(1+x*x/3)**-.5,1e-8)
  near(laneEmdenAt(l5,10).dtheta,-(10/3)*(1+100/3)**-1.5,1e-6)
  // 大 ξ：−ξ²θ' → √3
  near(l5.massIntegral,Math.sqrt(3),.02)
  const l15=laneEmden(1.5),l3=laneEmden(3)
  near(l15.xi1,3.65375,1e-5);near(l15.massIntegral,2.71406,1e-5);near(l15.centralDensityRatio,5.99071,1e-5)
  near(l3.xi1,6.89685,1e-5);near(l3.massIntegral,2.018236,1e-6);near(l3.centralDensityRatio,54.1825,1e-5)
  expect(()=>laneEmden(5.5)).toThrow()
  expect(()=>laneEmden(-1)).toThrow()
})

test('polytrope structure satisfies mass, hydrostatic equilibrium and virial energy',()=>{
  const s=stellarStructure({polytropeIndex:3},1000),N=1000,{radiusM:r,massKg:m,densityKgM3:rho,pressurePa:P}=s
  near(m[N],K.solarMassKg,1e-9);near(r[N],K.solarRadiusM,1e-12)
  near(s.centralPressurePa,11.05*K.G*K.solarMassKg**2/K.solarRadiusM**4,2e-3)
  near(s.centralDensityKgM3,54.1825*3*K.solarMassKg/(4*Math.PI*K.solarRadiusM**3),1e-5)
  // dP/dr = −G m ρ/r²
  for(const i of [100,400,800]){
    const dP=(P[i+1]-P[i-1])/(r[i+1]-r[i-1]),hydro=-K.G*m[i]*rho[i]/r[i]**2
    near(dP,hydro,5e-4)
  }
  // 质量连续 dm/dr = 4πr²ρ，Simpson
  let mass=0
  for(let i=0;i<N;i+=2)mass+=(r[i+2]-r[i])/6*(4*Math.PI*(r[i]**2*rho[i]+4*r[i+1]**2*rho[i+1]+r[i+2]**2*rho[i+2]))
  near(mass,K.solarMassKg,1e-5)
  // W = −∫ G m dm / r = −3GM²/((5−n)R)
  let W=0
  const f=(j:number)=>j?-K.G*m[j]*4*Math.PI*r[j]*rho[j]:0
  for(let i=0;i<N;i++)W+=(r[i+1]-r[i])*(f(i)+f(i+1))/2
  near(W,s.gravitationalEnergyJ,2e-3)
  near(s.gravitationalEnergyJ,-3*K.G*K.solarMassKg**2/(2*K.solarRadiusM),1e-12)
  // n=1.5 的 K 与 Pc 一致：P = Kρ^{5/3}
  const g=stellarStructure({polytropeIndex:1.5}),i=64
  near(g.pressurePa[i],g.polytropicK!*g.densityKgM3[i]**(5/3),1e-6)
  expect(stellarStructure({polytropeIndex:0}).polytropicK).toBeNull()
  expect(s.centralTemperatureK).toBeGreaterThan(5e6);expect(s.centralTemperatureK).toBeLessThan(3e7)
  expect(s.temperatureK[N]).toBe(0)
  expect(()=>stellarStructure({},4)).toThrow()
})

test('composition, equation of state and opacity limits',()=>{
  near(ionizedMeanMolecularWeight({hydrogen:1,helium:0,metals:0}),.5,1e-14)
  near(ionizedMeanMolecularWeight({hydrogen:0,helium:1,metals:0}),4/3,1e-14)
  near(neutralMeanMolecularWeight({hydrogen:1,helium:0,metals:0}),1,1e-14)
  near(neutralMeanMolecularWeight({hydrogen:0,helium:1,metals:0}),4,1e-14)
  expect(()=>ionizedMeanMolecularWeight({hydrogen:.5,helium:.2,metals:.2})).toThrow()
  // 低压：几乎全是气体压；高压：辐射压主导 T≈(3P/a)^{1/4}
  const mu=.6,rho=1e-3,Tlow=gasRadiationTemperature(1e3,rho,mu)
  near(Tlow,1e3*mu*K.atomicMassKg/(rho*K.k),1e-6)
  const Phi=1e18,Thigh=gasRadiationTemperature(Phi,1e-9,mu)
  near(Thigh,(3*Phi/K.radiationConstant)**.25,1e-3)
  const T=gasRadiationTemperature(1e14,100,mu)
  near(100*K.k*T/(mu*K.atomicMassKg)+K.radiationConstant*T**4/3,1e14,1e-12)
  expect(gasRadiationTemperature(0,5,mu)).toBe(0)
  near(adiabaticGradient(1),.4,1e-14);near(adiabaticGradient(0),.25,1e-14)
  // 不透明度：低密高温趋于电子散射；Kramers 项 ∝ ρ T^−3.5
  const x={hydrogen:.7,helium:.28,metals:.02}
  near(stellarOpacity(x,1e-8,1e8).total,.02*1.7,1e-3)
  const a=stellarOpacity(x,10,1e5),b=stellarOpacity(x,20,2e5)
  near(b.freeFree/a.freeFree,2/2**3.5,1e-12);near(b.boundFree/a.boundFree,2/2**3.5,1e-12)
  expect(()=>stellarOpacity(x,0,1e5)).toThrow()
})

test('Eddington standard model: beta limits, constant-kappa luminosity and nabla_rad = 1/4',()=>{
  const mu=.6,Msun=K.solarMassKg
  // 小质量 1−β≈(1−β)/β⁴；Eddington 近似式 0.003 μ⁴ M²
  const small=eddingtonBeta(.1*Msun,mu),approx=.00298*mu**4*.01
  near(1-small,approx,.06)
  near(1-eddingtonBeta(Msun,mu),.00298*mu**4,.06)
  expect(eddingtonBeta(1e6*Msun,mu)).toBeLessThan(.01)
  near(eddingtonModelLuminosity(1e6*Msun,mu,.034),eddingtonLuminosity(1e6*Msun,.034),.01)
  expect(eddingtonBeta(20*Msun,mu)).toBeLessThan(eddingtonBeta(2*Msun,mu))
  const star=stellarStructure({massKg:10*Msun,radiusM:4.5*K.solarRadiusM,polytropeIndex:3},2000),mu1=star.meanMolecularWeight
  const beta=eddingtonBeta(10*Msun,mu1)
  // 结构中每点 β 取同一常数
  for(const i of [10,500,1000,1900])near(star.beta[i],beta,1e-6)
  near(star.centralBeta,beta,1e-6)
  // 常数 κ：L_diff = 4πGMc(1−β)/κ，且 ∇rad=1/4
  const kappa=.034,L=eddingtonModelLuminosity(10*Msun,mu1,kappa)
  for(const i of [600,1000,1400]){
    const dT=(star.temperatureK[i+1]-star.temperatureK[i-1])/(star.radiusM[i+1]-star.radiusM[i-1])
    const Ld=diffusionLuminosity(star.radiusM[i],star.densityKgM3[i],star.temperatureK[i],dT,kappa)
    near(Ld,4*Math.PI*K.G*star.massKg[i]*K.c*(1-beta)/kappa,2e-3)
    near(Ld,L*star.massKg[i]/(10*Msun),2e-3)
  }
  const rad=radiativeProfile(star,L,()=>kappa)
  // L(r)∝m 时 ∇rad=1/4；常数 L 的外区近似给 ∇rad·m/M=1/4，内区超过 ∇ad 判为对流
  for(const i of [100,1000,1900])near(rad.gradRad[i]*star.massKg[i]/(10*Msun),.25,1e-6)
  expect(rad.convective[100]).toBe(1);expect(rad.convective[1900]).toBe(0)
  expect(Number.isNaN(rad.gradRad[0])).toBe(true);expect(Number.isNaN(rad.gradRad[2000])).toBe(true)
  near(rad.fluxWm2[1000],L/(4*Math.PI*star.radiusM[1000]**2),1e-14)
  // 光度十倍则对流判据触发
  expect(radiativeProfile(star,10*L,()=>kappa).convective[1900]).toBe(1)
  // 默认 Kramers 不透明度可运行
  expect(radiativeProfile(stellarStructure({}, 64)).kappaM2kg[32]).toBeGreaterThan(0)
  expect(()=>radiativeProfile(star,0)).toThrow()
})

test('Planck law: Wien peak, Stefan-Boltzmann, solar constant and band fractions',()=>{
  for(const T of [3000,5772,12000]){
    let lo=1e-8,hi=1e-5
    const phi=(Math.sqrt(5)-1)/2
    for(let i=0;i<200;i++){
      const a=hi-phi*(hi-lo),b=lo+phi*(hi-lo)
      if(planck(a,T)>planck(b,T))hi=b;else lo=a
    }
    near((lo+hi)/2,K.wienM/T,1e-5)
  }
  // 半个球面通量 πB 对 λ 积分（对数网格梯形）= σT⁴
  const T=5772,N=4000,l0=Math.log(1e-8),l1=Math.log(1e-2)
  let s=0
  for(let i=0;i<=N;i++){
    const l=Math.exp(l0+(l1-l0)*i/N),w=i===0||i===N?.5:1
    s+=w*Math.PI*planck(l,T)*l
  }
  near(s*(l1-l0)/N,K.sigma*T**4,1e-5)
  near(blackbodyBandFraction(0,Infinity,T),1,1e-9)
  near(blackbodyBandFraction(0,K.wienM/T,T),.2501,2e-3)
  near(blackbodyBandFraction(1e-6,2e-6,T)+blackbodyBandFraction(2e-6,5e-6,T),blackbodyBandFraction(1e-6,5e-6,T),1e-10)
  near(blackbodyBandFraction(380e-9,750e-9,T),.44,.04)
  // 太阳常数
  const total=K.sigma*K.solarTeffK**4*(K.solarRadiusM/K.astronomicalUnitM)**2
  near(total,1361,2e-3)
  // Rayleigh-Jeans：B ≈ 2ckT/λ⁴
  near(planck(1e-2,T),2*K.c*K.k*T/1e-8,1e-3)
  expect(planck(1e-9,100)).toBe(0);expect(planck(1e-6,0)).toBe(0)
  expect(()=>planck(0,100)).toThrow()
  // 谱辐照度与黑体：灰大气谱积分回到 σT⁴(R/d)²
  const spec={}
  near(spectralIrradiance(spec,5e-7),Math.PI*planck(5e-7,K.solarTeffK)*(K.solarRadiusM/K.astronomicalUnitM)**2,1e-12)
  const n=600,a=Math.log(2e-8),b=Math.log(2e-3)
  let tot=0
  for(let i=0;i<=n;i++){
    const l=Math.exp(a+(b-a)*i/n),w=i===0||i===n?.5:1
    tot+=w*spectralIrradiance(spec,l,undefined,'gray')*l
  }
  near(tot*(b-a)/n,total,2e-3)
})

test('limb darkening laws, disc means and gray atmosphere',()=>{
  near(limbMean({kind:'none'}),1,1e-12)
  near(limbMean({kind:'linear',u:.6}),1-.6/3,1e-12)
  near(limbMean({kind:'quadratic',u1:.4,u2:.25}),1-.4/3-.25/6,1e-12)
  near(limbMean({kind:'power2',c:.6,alpha:.6}),1-.6*.6/2.6,1e-6)
  near(limbMean({kind:'claret4',a:[.3,.1,.2,-.05]}),1-limbMeanClaret([.3,.1,.2,-.05]),1e-9)
  expect(limbIntensity({kind:'quadratic',u1:.4,u2:.25},1)).toBe(1)
  expect(limbIntensity({kind:'linear',u:.6},0)).toBeCloseTo(.4,14)
  expect(()=>limbMean({kind:'linear',u:1.5})).toThrow()
  // 灰大气全波段：(2+3μ)/5 = Eddington 线性 u=0.6，圆盘平均 σT⁴
  for(const mu of [0,.3,.7,1])near(grayLimbIntensity(5772,mu)/grayLimbIntensity(5772,1),limbIntensity({kind:'linear',u:.6},mu),1e-12)
  near(Math.PI*grayLimbIntensity(5772,1)*limbMean({kind:'linear',u:.6}),K.sigma*5772**4,1e-12)
  // 谱强度：μ→1 时蓝光比红外更暗于临边
  const ratio=(l:number)=>grayLimbIntensity(5772,.2,l)/grayLimbIntensity(5772,1,l)
  expect(ratio(4e-7)).toBeLessThan(ratio(1.6e-6))
  expect(ratio(1.6e-6)).toBeLessThan(1)
  // 对全波段积分与解析一致：μ=0.5
  const n=800,a=Math.log(2e-8),b=Math.log(2e-3)
  let tot=0
  for(let i=0;i<=n;i++){const l=Math.exp(a+(b-a)*i/n),w=i===0||i===n?.5:1;tot+=w*grayLimbIntensity(5772,.5,l)*l}
  near(tot*(b-a)/n,grayLimbIntensity(5772,.5),2e-3)
})
function limbMeanClaret(a:number[]){
  return a.reduce((s,v,i)=>s+v*(1-2/((i+1)/2+2)),0)
}

test('spot map is deterministic, flux-mixed, equal-area and does not mutate input',()=>{
  const input={spots:[{latitudeDeg:10,longitudeDeg:30,radiusDeg:10,edgeDeg:5,temperatureK:4400}]}
  const copy=structuredClone(input),s=stellarSpec(input)
  const map=stellarTemperatureMap(input,128,64)
  expect(input).toEqual(copy)
  s.spots[0].temperatureK=1
  expect(input.spots[0].temperatureK).toBe(4400)
  expect(stellarTemperatureMap(input,128,64)).toEqual(map)
  expect(Math.min(...map)).toBeCloseTo(4400,6)
  expect(Math.max(...map)).toBeCloseTo(K.solarTeffK,6)
  // 无斑：全部 Teff，且光度回到 4πR²σT⁴
  const flat=stellarTemperatureMap({spots:[]},32,16)
  expect(flat.every(t=>Math.abs(t-K.solarTeffK)<1e-9)).toBe(true)
  near(stellarMapLuminosity(flat,{spots:[]}),4*Math.PI*K.solarRadiusM**2*K.sigma*K.solarTeffK**4,1e-12)
  // 斑使光度低于无斑，面积占比按 σT⁴ 通量混合
  expect(stellarMapLuminosity(map,input)).toBeLessThan(stellarMapLuminosity(flat,input))
  // 光斑（T>Teff）提高光度
  const faculae={spots:[{latitudeDeg:0,longitudeDeg:0,radiusDeg:20,edgeDeg:0,temperatureK:6500}]}
  expect(stellarMapLuminosity(stellarTemperatureMap(faculae,64,32),faculae)).toBeGreaterThan(stellarMapLuminosity(flat,faculae))
  expect(()=>stellarSpec({spots:[{temperatureK:-1}]})).toThrow()
  expect(()=>stellarSpec({spots:[{latitudeDeg:95}]})).toThrow()
  expect(()=>stellarSpec({composition:{hydrogen:.9,helium:.9}})).toThrow()
  expect(()=>stellarSpec({polytropeIndex:5})).toThrow()
  expect(()=>stellarSpec({inclinationDeg:200})).toThrow()
  expect(()=>stellarTemperatureMap({},3,4)).toThrow()
})

test('disc-integrated flux: immaculate limit, central dark spot analytic deficit, rotation and viewing geometry',()=>{
  const W=256,Hh=128,AU=K.astronomicalUnitM
  const F0=(T:number)=>K.sigma*T**4*(K.solarRadiusM/AU)**2
  for(const limb of [{kind:'none'},{kind:'linear',u:.6},{kind:'quadratic',u1:.5,u2:.2}] as const){
    const spec={spots:[],limbDarkening:limb,inclinationDeg:60}
    const map=stellarTemperatureMap(spec,W,Hh)
    near(stellarIrradiance(map,W,Hh,spec,.3),F0(K.solarTeffK),4e-3)
    near(stellarIrradiance(map,W,Hh,spec,.3,{limb:'gray'}),F0(K.solarTeffK),4e-3)
  }
  // 中心黑子：无昏暗时相对亏损 sin²α
  const alpha=30*Math.PI/180,spot={latitudeDeg:0,longitudeDeg:0,radiusDeg:30,edgeDeg:0,temperatureK:1e-3}
  const none={spots:[spot],limbDarkening:{kind:'none'} as const,inclinationDeg:90}
  const mapN=stellarTemperatureMap(none,W,Hh),flatN=stellarTemperatureMap({spots:[]},W,Hh)
  const dN=1-stellarIrradiance(mapN,W,Hh,none,0)/stellarIrradiance(flatN,W,Hh,none,0)
  near(dN,Math.sin(alpha)**2,2e-2)
  // 线性昏暗的解析亏损
  const u=.6,c=Math.cos(alpha)
  const lin={...none,limbDarkening:{kind:'linear',u} as const}
  const mapL=stellarTemperatureMap(lin,W,Hh),flatL=stellarTemperatureMap({spots:[]},W,Hh)
  const dL=1-stellarIrradiance(mapL,W,Hh,lin,0)/stellarIrradiance(flatL,W,Hh,lin,0)
  const analytic=2*((1-c*c)/2-u*((1-c*c)/2-(1-c**3)/3))/(1-u/3)
  near(dL,analytic,2e-2)
  // 周期性：相位 0 与 1 相同；斑在背面（相位 .5）时与无斑流量相同；逆行反向
  near(stellarIrradiance(mapN,W,Hh,none,1),stellarIrradiance(mapN,W,Hh,none,0),1e-12)
  near(stellarIrradiance(mapN,W,Hh,none,.5),stellarIrradiance(flatN,W,Hh,none,.5),1e-12)
  const side={...none,spots:[{...spot,longitudeDeg:90}]},sideMap=stellarTemperatureMap(side,W,Hh)
  const retro={...side,rotationPeriodS:-25*86400}
  const f=stellarIrradiance(sideMap,W,Hh,side,.1),fr=stellarIrradiance(sideMap,W,Hh,retro,-.1)
  near(f,fr,1e-12)
  // 极向视角：只看到北半球，赤道斑不可见
  const pole={spots:[{...spot,latitudeDeg:-60,radiusDeg:20}],limbDarkening:{kind:'none'} as const,inclinationDeg:0}
  const poleMap=stellarTemperatureMap(pole,W,Hh)
  near(stellarIrradiance(poleMap,W,Hh,pole,0),stellarIrradiance(flatN,W,Hh,pole,0),1e-12)
  // 光变曲线：有限、周期、斑出现时降低
  const lc=stellarLightCurve({spots:[spot],limbDarkening:{kind:'none'},inclinationDeg:90},64,32,[0,.25,.5,.75,1])
  near(lc[0],lc[4],1e-12);expect(lc[0]).toBeLessThan(lc[2]);near(lc[1],lc[3],1e-10)
  // 谱辐照度（波段）一致：斑使蓝端相对红外对比更强
  const blue=stellarIrradiance(mapN,W,Hh,none,0,{wavelengthM:4e-7})/stellarIrradiance(flatN,W,Hh,none,0,{wavelengthM:4e-7})
  expect(stellarIrradiance(flatN,W,Hh,none,0,{wavelengthM:4e-7})).toBeGreaterThan(0)
  expect(blue).toBeLessThan(1)
  expect(()=>stellarIrradiance(mapN,W,Hh,none,0,{distanceM:0})).toThrow()
  expect(()=>stellarIrradiance(mapN.subarray(1),W,Hh,none,0)).toThrow()
})

test('stellar scenario: no atmosphere, sigmaT^4 basal emission equilibrium and relaxation',()=>{
  const {world,state}=stellarScenario(32,16),p=world.planet
  expect(p.pressurePa).toBe(0);expect(p.gases).toEqual([]);expect(p.orbit.solarConstantWm2).toBe(0)
  expect(world.columns.length).toBe(512);expect(state.columns.length).toBe(512)
  const map=stellarTemperatureMap({},32,16)
  world.columns.forEach((c,i)=>{
    expect(c.volatile).toBeNull();expect(c.ocean).toBe(false);expect(c.emissivity).toBe(1)
    near(c.basalWm2,K.sigma*map[i]**4,1e-14)
    expect(state.columns[i].temperatureK[0]).toBe(map[i])
  })
  expect(Math.min(...map)).toBeLessThan(K.solarTeffK-1000)
  const copy=structuredClone(state)
  const r=stepClimate(world,state,1e4)
  expect(state).toEqual(copy)
  expect(Math.abs(r.netMeanWm2)).toBeLessThan(1e-3)
  expect(r.netWm2.every(x=>Math.abs(x)<1e-3)).toBe(true)
  expect(r.sun.every(x=>x===0)).toBe(true)
  // 扰动 +200 K 后在表层弛豫，能量账闭合
  const hot={timeS:0,columns:state.columns.map(q=>({...q,temperatureK:[q.temperatureK[0]+200]}))}
  const ph=photosphere({}),t=ph.relaxationS*20
  const a=advanceClimate(world,hot,t)
  expect(Math.abs(a.energyResidualJm2)).toBeLessThan(1e-3*Math.abs(a.budget.energyJm2)+1)
  const err=Math.max(...a.state.columns.map((q,i)=>Math.abs(q.temperatureK[0]-map[i])))
  expect(err).toBeLessThan(1)
  // 光球量级
  expect(ph.gravity).toBeGreaterThan(270);expect(ph.gravity).toBeLessThan(280)
  expect(ph.densityKgM3).toBeGreaterThan(5e-5);expect(ph.densityKgM3).toBeLessThan(1e-3)
  expect(ph.scaleHeightM).toBeGreaterThan(1e5);expect(ph.scaleHeightM).toBeLessThan(2e5)
  expect(ph.relaxationS).toBeGreaterThan(10)
  // 自定义恒星：红矮星、不同规格仍是有效世界
  const dwarf=stellarWorld({massKg:.3*K.solarMassKg,radiusM:.3*K.solarRadiusM,teffK:3300,polytropeIndex:1.5,
    spots:[{latitudeDeg:0,longitudeDeg:0,radiusDeg:30,edgeDeg:10,temperatureK:2800}]},16,8)
  expect(()=>stepClimate(dwarf.world,dwarf.state,100)).not.toThrow()
  near(dwarf.world.planet.gravity,K.G*.3*K.solarMassKg/(.3*K.solarRadiusM)**2,1e-12)
  expect(()=>stellarScenario(3,8)).toThrow();expect(()=>stellarScenario(8,1)).toThrow();expect(()=>stellarScenario(8.5,4)).toThrow()
})
