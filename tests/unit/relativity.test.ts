import {expect,test} from 'bun:test'
import {createOrbcraftAgent} from '../../src/agent/session'
import {bendSchwarzschild, CRITICAL_IMPACT, createShadowMap, kerrShadow, localLaunch, schwarzschildField, kerrScales, schwarzschildScale,
  traceSchwarzschild} from '../../src/physics/relativity'

const fall={kind:'particle' as const,radius:8,radialRate:-.5,angularMomentum:0,interval:20}

test('mass scaling and analytic marginally bound radial free fall',()=>{
  const scale=schwarzschildScale(2e30)
  expect(scale.lengthM).toBe(kerrScales(2e30).gravitationalRadiusM)
  expect(schwarzschildScale(4e30).timeS).toBe(2*scale.timeS)
  const result=traceSchwarzschild(fall)
  expect(result.status).toBe('horizon')
  expect(result.elapsed).toBeCloseTo(28/3,8)
  expect(result.radialRate).toBeCloseTo(-1,8)
  expect(result.maxRelativeDrift).toBeLessThan(1e-9)
  expect(result.maxRelativeDrift).toBeLessThan(traceSchwarzschild({...fall,profile:'realtime'}).maxRelativeDrift)
})

test('local tetrad gives a circular orbit and trace-free exterior tides',()=>{
  const mass=1e31, {lengthM}=schwarzschildScale(mass)
  const field=schwarzschildField(mass,10*lengthM)
  expect(field.radialTidePerS2+2*field.transverseTidePerS2).toBe(0)
  expect(field.lapse*(1+field.redshiftToInfinity)).toBeCloseTo(1,14)
  expect(schwarzschildField(2*mass,20*lengthM).radialTidePerS2).toBe(field.radialTidePerS2/4)
  const particle=localLaunch(10,Math.PI/2,1/Math.sqrt(8))
  expect(traceSchwarzschild({...particle,interval:250}).radius).toBeCloseTo(10,10)
  const photon=localLaunch(10,Math.PI)
  const result=traceSchwarzschild({...photon,interval:50})
  expect(result.energy).toBeCloseTo(field.lapse,14)
  expect(result.status).toBe('horizon')
  expect(()=>schwarzschildField(mass,2*lengthM)).toThrow()
  expect(()=>localLaunch(10,0,1)).toThrow()
})

test('circular massive orbit and photon sphere remain at fixed radius',()=>{
  for(const kind of ['particle','photon'] as const) {
    const radius=kind==='particle'?10:3, angularMomentum=kind==='particle'?10/Math.sqrt(7):3
    const r=traceSchwarzschild({kind,radius,radialRate:0,angularMomentum,interval:2*Math.PI*radius**2/angularMomentum})
    expect(r.status).toBe('complete')
    expect(r.radius).toBeCloseTo(radius,10)
    expect(r.azimuthRad).toBeCloseTo(2*Math.PI,10)
  }
})

test('near-critical scattering agrees with independently integrated photon trajectory',()=>{
  for(const b of [5.2,6,8,20]) {
    const R=1e5
    const r=traceSchwarzschild({kind:'photon',radius:R,radialRate:-Math.sqrt(1-(1-2/R)*(b/R)**2),
      angularMomentum:b,interval:3*R,outerRadius:R+1})
    expect(r.status).toBe('outer')
    const ray=bendSchwarzschild(b)
    expect(r.azimuthRad-Math.PI+b/R+b/(R+1)).toBeCloseTo(ray.deflectionRad!,6)
    const u=1/ray.closestRadius!
    expect(u*u*(1-2*u)).toBeCloseTo(1/b**2,14)
  }
  expect(bendSchwarzschild(1e12).deflectionRad!*1e12).toBeCloseTo(4,9)
  expect(bendSchwarzschild(CRITICAL_IMPACT).status).toBe('critical')
  expect(bendSchwarzschild(5).status).toBe('captured')
  expect(bendSchwarzschild(CRITICAL_IMPACT+1e-15).deflectionRad!).toBeGreaterThan(30)
})

test('scattering matches 65-digit quadrature down to the first float above critical',()=>{
  // mpmath, exact binary64 b. Factor 2(u-lo)(u0-u)(hi-u), set u=u0 sin t
  // and integrate sqrt(2 u0 (1+sin t)/((u-lo)(hi-u))) on [0,π/2], minus π.
  const references=[
    [5.196152422706633,35.75572696967942805901],
    [5.2,6.810371956663450804281],
    [6,1.719388310230168612955],
    [8,.8587300180790952602383],
    [100,.04122253974927365170931],
    [1e6,.00000400001178101511779848]
  ] as const
  for(const [b,expected] of references){
    expect(Math.abs(bendSchwarzschild(b).deflectionRad!/expected-1)).toBeLessThan(1e-12)
    expect(Math.abs(bendSchwarzschild(b,'realtime').deflectionRad!/expected-1)).toBeLessThan(1e-5)
  }
})

test('exact ring reuse, immutable cache and critical mask',()=>{
  const map=createShadowMap(9,18)
  const out=map.copyInto(new Float64Array(81))
  expect(map.uniqueRays).toBeLessThan(20)
  for(let i=0;i<81;i++) {
    const b=Math.sqrt((i%9-4)**2+(Math.floor(i/9)-4)**2)*2
    expect(out[i]).toBe(bendSchwarzschild(b).deflectionRad??NaN)
  }
  out.fill(0)
  expect(map.copyInto(out)[40]).toBeNaN()
  expect(()=>map.copyInto(new Float64Array(1))).toThrow()
})

test('Kerr capture silhouette agrees with analytic limits and independent spherical orbits',()=>{
  expect(kerrShadow(0,0).halfHeight(0)).toBe(Math.sqrt(27))
  const edge=kerrShadow(1,Math.PI/2)
  expect(edge.halfHeight(-2)).toBeCloseTo(Math.sqrt(3),12)
  expect(edge.halfHeight(-2.01)).toBeNull()
  expect(edge.halfHeight(7)).toBe(0)
  for(const spin of [.01,.5,.99999999999999,1]) {
    const shadow=kerrShadow(spin,Math.PI/2)
    expect(shadow.halfHeight(2*spin)).toBeCloseTo(Math.sqrt(27),11)
    for(const r of [2.8,3,3.1]) {
      const eta=r**3*(4*spin**2-r*(r-3)**2)/(spin**2*(r-1)**2)
      if(eta<0) continue
      const alpha=(r*r*(r-3)+spin*spin*(r+1))/(spin*(r-1))
      expect(shadow.halfHeight(alpha)).toBeCloseTo(Math.sqrt(eta),10)
    }
    for(const size of [16,17]){
      const mask=shadow.maskInto(new Uint8Array(size*size),size,16)
      for(let i=0;i<mask.length;i++){
        const h=shadow.halfHeight((2*(i%size)+1-size)/(2*size)*16)
        expect(mask[i]).toBe(Number(h!==null && Math.abs((2*Math.floor(i/size)+1-size)/(2*size)*16)<=h))
      }
    }
  }
})

test('budget exhaustion and singular inputs stay explicit',()=>{
  expect(traceSchwarzschild({...fall,maxSteps:1}).status).toBe('budget')
  expect(()=>traceSchwarzschild({...fall,radius:2})).toThrow()
  expect(()=>traceSchwarzschild({...fall,kind:'photon',radialRate:0})).toThrow()
  expect(()=>schwarzschildScale(-1)).toThrow()
  expect(()=>bendSchwarzschild(NaN)).toThrow()
})

test('agent reports geometry and refuses unsupported Kerr ray requests',async()=>{
  const agent=createOrbcraftAgent()
  expect(await agent.call('inspect',{star:{K:.01,gamma:2,centralPressurePa:1e34}}))
    .toMatchObject({ok:true,star:{model:'TOV-polytrope',causal:true}})
  const binary={m1Kg:2.8e30,m2Kg:2.6e30,semiMajorAxisM:2e9,eccentricity:.5}
  expect(await agent.call('inspect',{binary})).toMatchObject({ok:true,binary:{model:'Peters',cutoff:{reason:'cutoff'}}})
  expect(await agent.call('inspect',{binary:{...binary,eccentricity:1}})).toMatchObject({ok:false,code:'invalid_input'})
  const inspect=(options:Record<string,unknown>)=>agent.call('inspect',{relativity:{massKg:2e30,...options}})
  expect(await inspect({trajectory:fall})).toMatchObject({ok:true,rev:0,relativity:{profile:'offline',trace:{status:'horizon'}}})
  expect(await inspect({spin:.9})).toMatchObject({ok:true,relativity:{geometry:'Kerr'}})
  for(const bad of [{spin:.9,impact:6},{spin:2},{spin:-.2},{trajectory:{}},{impact:-1},{extra:1}])
    expect(await inspect(bad)).toMatchObject({ok:false,code:'invalid_input'})
})
