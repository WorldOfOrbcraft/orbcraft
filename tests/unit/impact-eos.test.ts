import {expect,test} from 'bun:test'
import {
  checkShockJump,densityFromPressureEnergy,energyFromPressure,evaluateEOS,hugoniotState,isentropicProcess,isImpactEOS,
  linearUsUpState,shockFromParticleSpeed,soundSpeedFromPressure,validateEOS,type EOSState,type ImpactEOS
} from '../../src/physics/impact/eos'
import {eos as basaltEos,GRUNEISEN,HUGONIOT_C,HUGONIOT_S,RHO0} from '../../src/physics/impact/impactFluid'

// Synthetic parameters chosen for the test, not material data.
const ideal:ImpactEOS = {kind:'ideal',gamma:1.4}
const stiff:ImpactEOS = {kind:'stiffened',gamma:3,pInfPa:2e8}
const mg:ImpactEOS = {kind:'mieGruneisen',rho0KgM3:3000,c0Ms:4000,s:1.5,gamma0:1.2,q:1}
const mg2:ImpactEOS = {kind:'mieGruneisen',rho0KgM3:3000,c0Ms:4000,s:1.5,gamma0:1.2,q:.5}
const rel = (a:number,b:number) => Math.abs(a-b)/Math.max(Math.abs(a),Math.abs(b),1e-300)
const airRest:EOSState = {rhoKgM3:1.2,pressurePa:1e5,energyJkg:1e5/(.4*1.2)}
const mgRest = (e:Extract<ImpactEOS,{kind:'mieGruneisen'}>):EOSState => ({rhoKgM3:e.rho0KgM3,pressurePa:0,energyJkg:0})
const mgOf = (e:ImpactEOS) => e as Extract<ImpactEOS,{kind:'mieGruneisen'}>

test('validateEOS normalises, rejects bad parameters and survives a JSON round trip', () => {
  for (const e of [ideal,stiff,mg]) expect(validateEOS(JSON.parse(JSON.stringify(e)))).toEqual(e)
  expect(validateEOS({kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1,junk:9})).toEqual({kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1,q:1})
  const bads:unknown[] = [null,3,{kind:'x'},{kind:'ideal',gamma:1},{kind:'ideal',gamma:NaN},{kind:'stiffened',gamma:2,pInfPa:-1},
    {kind:'mieGruneisen',rho0KgM3:0,c0Ms:1,s:1,gamma0:1},{kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:-1,gamma0:1},
    {kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1,q:-1}]
  for (const b of bads) { expect(isImpactEOS(b)).toBe(false); expect(() => validateEOS(b)).toThrow(RangeError) }
  expect(isImpactEOS(mg)).toBe(true)
})

test('ideal and stiffened gas follow their closed forms; stiffened with p∞ = 0 is ideal', () => {
  const r = evaluateEOS(ideal,1.2,2.5e5)
  expect(r.pressurePa).toBeCloseTo(.4*1.2*2.5e5,6)
  expect(r.soundSpeedMs).toBeCloseTo(Math.sqrt(1.4*r.pressurePa/1.2),9)
  const s = evaluateEOS(stiff,1000,1e6)
  expect(s.pressurePa).toBeCloseTo(2*1000*1e6-3*2e8,3)
  expect(s.soundSpeedMs).toBeCloseTo(Math.sqrt(3*(s.pressurePa+2e8)/1000),6)
  expect(evaluateEOS({kind:'stiffened',gamma:1.4,pInfPa:0},1.2,2.5e5)).toEqual(r)
  // tension is allowed down to -p∞
  expect(evaluateEOS(stiff,1000,2.5e5).pressurePa).toBeCloseTo(-1e8,3)
})

test('mieGruneisen sits at p = 0 and c = c0 in the reference state and follows the Hugoniot at its own energy', () => {
  for (const e of [mg,mg2]) {
    const r = evaluateEOS(e,3000,0)
    expect(r.pressurePa).toBeCloseTo(0,6); expect(r.soundSpeedMs).toBeCloseTo(4000,6)
    for (const rho of [3300,4000,5000]) {
      const chi = 1-3000/rho,pH = 3000*4000*4000*chi/(1-1.5*chi)**2,eH = .5*4000*4000*chi*chi/(1-1.5*chi)**2
      expect(rel(evaluateEOS(e,rho,eH).pressurePa,pH)).toBeLessThan(1e-12)
    }
  }
})

test('mieGruneisen agrees with the existing basalt eos inside its linear-Hugoniot range', () => {
  const e:ImpactEOS = {kind:'mieGruneisen',rho0KgM3:RHO0,c0Ms:HUGONIOT_C,s:HUGONIOT_S,gamma0:GRUNEISEN,q:1}
  let n = 0
  for (const f of [1.05,1.2,1.5,1.8]) for (const u of [0,1e6,5e6,2e7]) {
    const rho = RHO0*f,old = basaltEos(rho,u),r = evaluateEOS(e,rho,u)
    if (!(old.p>0)||!(1-RHO0/rho<.9/HUGONIOT_S)||old.c<=.5*HUGONIOT_C) continue
    expect(rel(r.pressurePa,old.p)).toBeLessThan(1e-9); expect(rel(r.soundSpeedMs,old.c)).toBeLessThan(1e-9); n++
  }
  expect(n).toBeGreaterThan(8)
})

test('sound speed is the isentropic derivative of pressure', () => {
  const cases:[ImpactEOS,number,number][] = [[ideal,1.2,2.5e5],[stiff,1000,1e6],[mg,3600,4e6],[mg2,4200,1e7],[mg,2800,-3e5]]
  for (const [e,rho,u] of cases) {
    const p = evaluateEOS(e,rho,u).pressurePa,start:EOSState = {rhoKgM3:rho,pressurePa:p,energyJkg:u},d = rho*1e-5
    const slope = (isentropicProcess(e,start,rho+d,64).pressurePa-isentropicProcess(e,start,rho-d,64).pressurePa)/(2*d)
    expect(rel(slope,evaluateEOS(e,rho,u).soundSpeedMs**2)).toBeLessThan(1e-7)
  }
})

test('energyFromPressure, densityFromPressureEnergy and soundSpeedFromPressure invert evaluateEOS', () => {
  const cases:[ImpactEOS,number,number][] = [[ideal,1.2,2.5e5],[stiff,1000,1e6],[mg,3600,4e6],[mg2,2900,1e6],[mg,4500,2e7]]
  for (const [e,rho,u] of cases) {
    const {pressurePa,soundSpeedMs} = evaluateEOS(e,rho,u)
    expect(rel(energyFromPressure(e,rho,pressurePa),u)).toBeLessThan(1e-10)
    expect(rel(densityFromPressureEnergy(e,pressurePa,u),rho)).toBeLessThan(1e-9)
    expect(rel(soundSpeedFromPressure(e,rho,pressurePa),soundSpeedMs)).toBeLessThan(1e-9)
  }
  expect(() => energyFromPressure({...mgOf(mg),gamma0:0},3600,1e9)).toThrow(RangeError)
  expect(() => densityFromPressureEnergy(ideal,-1,1e5)).toThrow(RangeError)
  expect(() => densityFromPressureEnergy(mg,1e30,0)).toThrow(RangeError)
})

test('mieGruneisen principal Hugoniot is exactly Us = c0 + s·up with p = ρ0·Us·up', () => {
  for (const e of [mg,mg2]) for (const rho of [3100,3600,4400,5400]) {
    const m = mgOf(e),h = hugoniotState(e,mgRest(m),rho)
    expect(rel(h.shockSpeedMs,m.c0Ms+m.s*h.particleSpeedMs)).toBeLessThan(1e-12)
    expect(rel(h.pressurePa,m.rho0KgM3*h.shockSpeedMs*h.particleSpeedMs)).toBeLessThan(1e-12)
    expect(rel(h.energyJkg,.5*h.particleSpeedMs**2)).toBeLessThan(1e-12)
  }
})

test('shockFromParticleSpeed inverts the Hugoniot and matches the closed form linearUsUpState', () => {
  for (const e of [mg,mg2]) for (const up of [50,500,2000,6000]) {
    const m = mgOf(e),s = shockFromParticleSpeed(e,mgRest(m),up),c = linearUsUpState(m.rho0KgM3,m.c0Ms,m.s,up)
    for (const k of ['rhoKgM3','pressurePa','energyJkg','shockSpeedMs','particleSpeedMs'] as const) expect(rel(s[k],c[k])).toBeLessThan(1e-9)
  }
  expect(shockFromParticleSpeed(mg,mgRest(mgOf(mg)),0).shockSpeedMs).toBeCloseTo(4000,6)
})

test('ideal-gas Hugoniot reproduces the strong-shock density limit and the Mach-number pressure ratio', () => {
  const h = hugoniotState(ideal,airRest,1.2*5.9)
  const c1 = evaluateEOS(ideal,airRest.rhoKgM3,airRest.energyJkg).soundSpeedMs,M = h.shockSpeedMs/c1
  expect(rel(h.pressurePa/1e5,1+2*1.4/2.4*(M*M-1))).toBeLessThan(1e-12)
  expect(rel(h.rhoKgM3/1.2,2.4*M*M/(.4*M*M+2))).toBeLessThan(1e-12)
  expect(() => hugoniotState(ideal,airRest,1.2*6.01)).toThrow(RangeError)      // (γ+1)/(γ-1) = 6
  const s = shockFromParticleSpeed(ideal,airRest,600)
  expect(rel(s.particleSpeedMs,600)).toBeLessThan(1e-9)
  expect(s.rhoKgM3/1.2).toBeLessThan(6)
})

test('shock inputs are validated', () => {
  expect(() => hugoniotState(ideal,{...airRest,pressurePa:2e5},3)).toThrow(RangeError)   // off the EOS surface
  expect(() => hugoniotState(ideal,airRest,1.2)).toThrow(RangeError)
  expect(() => hugoniotState(ideal,airRest,.9)).toThrow(RangeError)
  expect(() => shockFromParticleSpeed(ideal,airRest,-1)).toThrow(RangeError)
  expect(() => linearUsUpState(3000,4000,.5,1e5)).toThrow(RangeError)
  expect(() => linearUsUpState(3000,4000,1.5,NaN)).toThrow(RangeError)
})

test('checkShockJump accepts Hugoniot states and names the failure of tampered or expansive jumps', () => {
  const m = mgOf(mg),rest = mgRest(m),h = hugoniotState(mg,rest,4400)
  const ok = checkShockJump(mg,rest,h)
  expect(ok.ok).toBe(true); expect(ok.reasons).toEqual([])
  expect(rel(ok.shockSpeedMs,h.shockSpeedMs)).toBeLessThan(1e-12); expect(rel(ok.particleSpeedMs,h.particleSpeedMs)).toBeLessThan(1e-9)
  expect(ok.energyResidual).toBeLessThan(1e-9)
  const hot = checkShockJump(mg,rest,{...h,energyJkg:h.energyJkg*1.1})
  expect(hot.ok).toBe(false); expect(hot.reasons.join()).toContain('energy jump'); expect(hot.reasons.join()).toContain('EOS surface')
  const expansion = checkShockJump(mg,h,rest)
  expect(expansion.ok).toBe(false); expect(expansion.reasons[0]).toContain('not compressive'); expect(expansion.shockSpeedMs).toBeNaN()
  const air = hugoniotState(ideal,airRest,1.2*4)
  expect(checkShockJump(ideal,airRest,air).ok).toBe(true)
})

test('isentropic process: exact power laws, RK4 convergence, and compression heats', () => {
  const p0 = 1e5,r = isentropicProcess(ideal,airRest,3)
  expect(rel(r.pressurePa,p0*(3/1.2)**1.4)).toBeLessThan(1e-12)
  expect(rel(r.energyJkg,airRest.energyJkg*(3/1.2)**.4)).toBeLessThan(1e-12)
  const s0:EOSState = {rhoKgM3:1000,pressurePa:evaluateEOS(stiff,1000,1e6).pressurePa,energyJkg:1e6},s = isentropicProcess(stiff,s0,1100)
  expect(rel(s.pressurePa+2e8,(s0.pressurePa+2e8)*1.1**3)).toBeLessThan(1e-12)
  const start:EOSState = {rhoKgM3:3300,pressurePa:evaluateEOS(mg,3300,1e5).pressurePa,energyJkg:1e5}
  const ref = isentropicProcess(mg,start,4000,4096),a = isentropicProcess(mg,start,4000,8),b = isentropicProcess(mg,start,4000,16)
  expect(Math.abs(b.energyJkg-ref.energyJkg)).toBeLessThan(Math.abs(a.energyJkg-ref.energyJkg)/8)
  expect(ref.energyJkg).toBeGreaterThan(start.energyJkg)
  expect(ref.pressurePa).toBeGreaterThan(start.pressurePa)
  expect(isentropicProcess(mg,start,3300).energyJkg).toBe(1e5)
  expect(() => isentropicProcess(mg,start,4000,0)).toThrow(RangeError)
  expect(() => isentropicProcess(mg,{...start,pressurePa:1},4000)).toThrow(RangeError)
})

test('out-of-domain states throw instead of being clamped, and inputs are not mutated', () => {
  expect(() => evaluateEOS(ideal,0,1e5)).toThrow(RangeError)
  expect(() => evaluateEOS(ideal,-1,1e5)).toThrow(RangeError)
  expect(() => evaluateEOS(ideal,1.2,NaN)).toThrow(RangeError)
  expect(() => evaluateEOS(ideal,1.2,-5)).toThrow(RangeError)          // c² < 0
  expect(() => evaluateEOS(stiff,1000,1e5)).toThrow(RangeError)        // below u = p∞/ρ the liquid is unstable
  expect(() => evaluateEOS(mg,9100,0)).toThrow(RangeError)   // χ = 1/s
  const frozen = Object.freeze({...mg}),ref = Object.freeze({...mgRest(mgOf(mg))})
  expect(() => hugoniotState(frozen,ref,4000)).not.toThrow()
  expect(() => shockFromParticleSpeed(frozen,ref,1000)).not.toThrow()
  expect(() => checkShockJump(frozen,ref,hugoniotState(frozen,ref,4000))).not.toThrow()
})
