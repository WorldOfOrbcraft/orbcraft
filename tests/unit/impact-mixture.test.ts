import {expect,test} from 'bun:test'
import {
  acousticInterface,acousticMixture,auditMixtureState,equilibratePressure,frozenSoundSpeed,isMixture,massFractionsFromMasses,
  massFractionsFromVolume,mixtureDensity,mixtureEnergy,pressureFromEnergyVolume,pureLimit,stateFromVolumeFractions,validateMixture,
  volumeFractionsFromMass,withMassFractions,woodSoundSpeed
} from '../../src/physics/impact/mixture'
import type {MixtureSpec,MixtureState} from '../../src/physics/impact/mixture'
import {evaluateEOS} from '../../src/physics/impact/eos'
import {lcg} from '../fixtures/random'

// Synthetic constants chosen only to exercise the algebra. They are not data for any real material.
const dense = {kind:'stiffened',gamma:4,pInfPa:2e8} as const
const gas = {kind:'ideal',gamma:1.4} as const
const soft = {kind:'stiffened',gamma:2.5,pInfPa:5e7} as const
const spec = (...y:number[]):MixtureSpec => ({phases:[dense,gas,soft].slice(0,y.length).map((eos,k) => ({eos:{...eos},massFraction:y[k]}))})
const near = (a:number,b:number,rel = 1e-9) => expect(Math.abs(a-b)).toBeLessThanOrEqual(rel*Math.max(1,Math.abs(a),Math.abs(b)))
const pInf = (e:{kind:string,pInfPa?:number}) => e.kind==='stiffened' ? e.pInfPa! : 0

/** Independent construction of a mixture at pressure p with phase densities: returns rho and phase energies from the
 * EOS written out by hand (u = (p + gamma p_inf)/((gamma-1) rho_k)). */
function build(s:MixtureSpec,p:number,phaseRho:number[]) {
  const y = s.phases.map(f => f.massFraction)
  const u = s.phases.map((f,k) => (p+f.eos.gamma*pInf(f.eos))/((f.eos.gamma-1)*phaseRho[k]))
  const rho = 1/y.reduce((a,yk,k) => a+(yk>0 ? yk/phaseRho[k] : 0),0)
  return {rho,u}
}

// 1. Mixture specification and validation
test('validateMixture returns a fresh normalised copy, rejects bad input and keeps the original',() => {
  const input = Object.freeze({phases:Object.freeze([
    Object.freeze({name:'a',eos:Object.freeze({...dense,extra:1}),massFraction:.25,junk:true}),
    Object.freeze({eos:Object.freeze({...gas}),massFraction:.75})])})
  const out = validateMixture(input)
  expect(out).toEqual({phases:[{name:'a',eos:dense,massFraction:.25},{eos:gas,massFraction:.75}]})
  expect(out.phases[0]).not.toBe(input.phases[0])
  expect('name' in out.phases[1]).toBe(false)
  expect(validateMixture(JSON.parse(JSON.stringify(out)))).toEqual(out)
  expect(isMixture(out)).toBe(true)
  const bads:unknown[] = [null,3,{},{phases:[]},{phases:[null]},{phases:[{eos:gas,massFraction:.5}]},
    {phases:[{eos:gas,massFraction:1.0001}]},{phases:[{eos:gas,massFraction:-.1},{eos:gas,massFraction:1.1}]},
    {phases:[{eos:gas,massFraction:NaN}]},{phases:[{eos:{kind:'ideal',gamma:1},massFraction:1}]},{phases:[{eos:{kind:'stiffened',gamma:2,pInfPa:-1},massFraction:1}]},
    {phases:[{eos:{kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1},massFraction:1}]},{phases:[{eos:gas,massFraction:1,name:3}]},
    {phases:[{massFraction:1}]}]
  for (const b of bads) { expect(isMixture(b)).toBe(false); expect(() => validateMixture(b)).toThrow(RangeError) }
  expect(() => validateMixture({phases:[{eos:{kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1},massFraction:1}]})).toThrow(/mieGruneisen phases are not supported/)
  expect(validateMixture(spec(.3,.7)).phases.length).toBe(2)
  expect(isMixture({phases:[{eos:gas,massFraction:1-5e-10}]})).toBe(true) // inside the 1e-9 sum tolerance, not rescaled
  expect(validateMixture({phases:[{eos:gas,massFraction:1-5e-10}]}).phases[0].massFraction).toBe(1-5e-10)
})

test('withMassFractions copies the phases and validates the new fractions',() => {
  const base = Object.freeze(spec(.5,.5))
  const out = withMassFractions(base,[1,0])
  expect(out.phases.map(f => f.massFraction)).toEqual([1,0])
  expect(base.phases.map(f => f.massFraction)).toEqual([.5,.5])
  expect(() => withMassFractions(base,[1])).toThrow(RangeError)
  expect(() => withMassFractions(base,[.9,.9])).toThrow(RangeError)
})

// 2. Mass fractions from masses
test('massFractionsFromMasses is scale free and sums to one',() => {
  const y = massFractionsFromMasses([2,6,12])
  near(y[0],.1,1e-15); near(y[1],.3,1e-15); near(y[2],.6,1e-15)
  expect(massFractionsFromMasses([5e-9,5e-9])).toEqual([.5,.5])
  expect(massFractionsFromMasses([0,3])).toEqual([0,1])
  near(y.reduce((a,b) => a+b,0),1,1e-15)
  for (const m of [[],[0,0],[-1,2],[NaN,1],[1,Infinity]]) expect(() => massFractionsFromMasses(m)).toThrow(RangeError)
})

// 3. Mass and volume fractions
test('volume and mass fractions invert each other and match a hand calculation',() => {
  const y = [.2,.3,.5],rho = [1000,1,500]
  const a = volumeFractionsFromMass(y,rho)
  const total = .2/1000+.3+.5/500
  near(a[0],(.2/1000)/total,1e-14); near(a[1],.3/total,1e-14); near(a[2],(.5/500)/total,1e-14)
  near(a.reduce((s,x) => s+x,0),1,1e-14)
  massFractionsFromVolume(a,rho).forEach((v,k) => near(v,y[k],1e-13))
  expect(volumeFractionsFromMass([1,0],[800,NaN])).toEqual([1,0]) // a phase without mass ignores its density
  expect(massFractionsFromVolume([0,1],[NaN,800])).toEqual([0,1])
  expect(() => volumeFractionsFromMass([.5,.5],[1,0])).toThrow(RangeError)
  expect(() => volumeFractionsFromMass([.5],[1,2])).toThrow(RangeError)
  expect(() => massFractionsFromVolume([-.1,1.1],[1,1])).toThrow(RangeError)
  expect(() => massFractionsFromVolume([0,0],[1,1])).toThrow(RangeError)
})

// 4. Mixture density and energy
test('mixtureDensity is the harmonic mass average and mixtureEnergy the arithmetic one',() => {
  near(mixtureDensity([.5,.5],[1000,1]),1/(.0005+.5),1e-15)
  near(mixtureDensity([1],[777]),777,1e-15)
  near(mixtureDensity([.3,.7,0],[10,10,Infinity]),10,1e-15)
  near(mixtureEnergy([.25,.75,0],[4e6,2e6,NaN]),2.5e6,1e-15)
  expect(mixtureEnergy([1,0],[3,NaN])).toBe(3)
  expect(() => mixtureDensity([.5,.5],[1,-1])).toThrow(RangeError)
  expect(() => mixtureDensity([0,0],[1,1])).toThrow(RangeError)
  expect(() => mixtureEnergy([1],[NaN])).toThrow(RangeError)
  expect(() => mixtureEnergy([.5],[1,2])).toThrow(RangeError)
})

// 5. Pressure equilibrium closure
test('equilibratePressure recovers the pressure of independently built states (400 random mixtures)',() => {
  const r = lcg(7)
  for (let i = 0; i<400; i++) {
    const n = 2+Math.floor(r()*2),raw = Array.from({length:n},() => (r()<.15 ? 1e-9 : 0)+r()+.01)
    const y = massFractionsFromMasses(raw),s = spec(...y)
    const pinf = Math.max(...s.phases.map(f => pInf(f.eos)))
    // Tension is only available when every phase is stiffened (an ideal gas needs p > 0); then p + p_inf > 0 everywhere.
    const tensile = s.phases.every(f => f.eos.kind==='stiffened'),pmin = tensile ? -.9*Math.min(...s.phases.map(f => pInf(f.eos))) : 1e3
    const p = r()<.2 ? pmin*(.2+.8*r()) : 10**(5+5*r())
    const rhoK = s.phases.map(() => 10**(r()*3.5))
    const {rho,u} = build(s,p,rhoK)
    const st = equilibratePressure(s,rho,u)
    expect(Math.abs(st.pressurePa-p)).toBeLessThanOrEqual(1e-9*Math.max(Math.abs(p),pinf,1))
    st.phases.forEach((f,k) => near(f.rhoKgM3,rhoK[k],1e-8))
    const audit = auditMixtureState(s,st,1e-9)
    expect(audit.reasons).toEqual([])
    expect(audit.ok).toBe(true)
  }
})

test('equilibratePressure matches a closed form when the phases share one stiffening',() => {
  // Same gamma and p_inf in both phases: p = (rho u_mix-like) is then an exact linear relation per phase, so the
  // common pressure follows from sum Y_k (g-1)u_k/(p+g p_inf) = 1/rho  ->  p = rho (g-1) sum Y_k u_k - g p_inf.
  const eos = {kind:'stiffened',gamma:3,pInfPa:1e8} as const
  const s:MixtureSpec = {phases:[{eos,massFraction:.4},{eos,massFraction:.6}]}
  const u = [3e6,9e6],rho = 450
  const st = equilibratePressure(s,rho,u)
  near(st.pressurePa,rho*2*(.4*3e6+.6*9e6)-3*1e8,1e-13)
  near(st.energyJkg,.4*3e6+.6*9e6,1e-15)
})

test('the equilibrium pressure rises with density, rises with energy, and handles a vanishing gas fraction',() => {
  const s = spec(.999999999,1e-9)
  const u = [3e5,4e5]
  let prev = -Infinity
  for (const rho of [800,900,1000,1100,1200]) {
    const p = equilibratePressure(spec(.6,.4),rho,u).pressurePa
    expect(p).toBeGreaterThan(prev); prev = p
  }
  prev = -Infinity
  for (const e of [2e5,3e5,4e5,5e5]) {
    const p = equilibratePressure(spec(.6,.4),500,[e,e*1.3]).pressurePa
    expect(p).toBeGreaterThan(prev); prev = p
  }
  // Trace gas: the pressure is the dense phase's own EOS value to the order of the trace volume.
  const dense1 = equilibratePressure(spec(1,0),1000,[3e5,NaN]).pressurePa
  const trace = equilibratePressure(s,1000,u)
  expect(Math.abs(trace.pressurePa-dense1)/dense1).toBeLessThan(1e-3)
  expect(auditMixtureState(s,trace).ok).toBe(true)
})

test('equilibratePressure refuses what it cannot solve and never mutates its inputs',() => {
  const s = Object.freeze(spec(.5,.5)),u = Object.freeze([3e5,4e5]) as readonly number[]
  expect(() => equilibratePressure(s,0,u)).toThrow(RangeError)
  expect(() => equilibratePressure(s,NaN,u)).toThrow(RangeError)
  expect(() => equilibratePressure(s,1000,[3e5])).toThrow(RangeError)
  expect(() => equilibratePressure(s,1000,[3e5,0])).toThrow(RangeError)
  expect(() => equilibratePressure(s,1000,[-1,4e5])).toThrow(RangeError)
  expect(() => equilibratePressure(s,1000,[3e5,NaN])).toThrow(RangeError)
  // p in (-gamma p_inf, -p_inf]: positive density but imaginary sound speed, not clamped.
  const tension = {phases:[{eos:{kind:'stiffened',gamma:4,pInfPa:1e8} as const,massFraction:1}]}
  const rho = 900,p = -3e8,ut = (p+4*1e8)/(3*rho)
  expect(() => equilibratePressure(tension,rho,[ut])).toThrow(/sound speed squared is not positive/)
  expect(equilibratePressure(tension,rho,[ut*4]).pressurePa).toBeGreaterThan(-1e8)
  const st = equilibratePressure(s,1000,u)
  expect(st.phases.length).toBe(2)
  expect(JSON.parse(JSON.stringify(st))).toEqual(st)
})

test('auditMixtureState names every kind of inconsistency',() => {
  const s = spec(.4,.6),{rho,u} = build(s,5e7,[900,3])
  const st = equilibratePressure(s,rho,u)
  expect(auditMixtureState(s,st).ok).toBe(true)
  const clone = (f:(x:MixtureState) => void) => { const c = JSON.parse(JSON.stringify(st)) as MixtureState; f(c); return auditMixtureState(s,c) }
  expect(clone(c => { c.pressurePa *= 1.001 }).reasons).toContain('phases are not at the common pressure')
  expect(clone(c => { c.phases[1].rhoKgM3 *= 1.01 }).reasons).toContain('phases are not at the common pressure')
  expect(clone(c => { c.phases[0].volumeFraction += .01 }).reasons).toContain('volume fractions do not sum to 1')
  expect(clone(c => { c.rhoKgM3 *= 1.01 }).reasons).toContain('phase densities do not add to the mixture density')
  expect(clone(c => { c.energyJkg *= 1.01 }).reasons).toContain('mixture energy is not the mass average of the phase energies')
  expect(clone(c => { c.phases.pop() }).reasons).toContain('state phases do not match the active phases of the spec')
  expect(clone(c => { c.phases[0].rhoKgM3 = NaN }).ok).toBe(false)
  expect(clone(c => { c.rhoKgM3 = NaN }).ok).toBe(false)
  expect(() => auditMixtureState({phases:[]},st)).toThrow(RangeError)
})

// 6. Forward state at given volume fractions
test('stateFromVolumeFractions builds consistent states and agrees with the pressure-equilibrium closure',() => {
  const s = spec(.2,.5,.3),alpha = [.05,.9,.05]
  const rho = 150,p = 3e7
  const st = stateFromVolumeFractions(s,rho,p,alpha)
  expect(auditMixtureState(s,st).ok).toBe(true)
  st.phases.forEach((f,k) => {
    near(f.rhoKgM3,s.phases[k].massFraction*rho/alpha[k],1e-15)
    near(evaluateEOS(s.phases[k].eos,f.rhoKgM3,f.energyJkg).pressurePa,p,1e-12)
    near(evaluateEOS(s.phases[k].eos,f.rhoKgM3,f.energyJkg).soundSpeedMs,f.soundSpeedMs,1e-15)
  })
  // The other closure, fed the energies of this state, must give back its pressure and volume fractions.
  const back = equilibratePressure(s,rho,st.phases.map(f => f.energyJkg))
  near(back.pressurePa,p,1e-10)
  back.phases.forEach((f,k) => near(f.volumeFraction,alpha[k],1e-10))
  // Absent phases stay absent; volume and mass support must agree.
  const two = stateFromVolumeFractions(spec(1,0),800,1e7,[1,0])
  expect(two.phases.map(f => f.index)).toEqual([0])
  expect(() => stateFromVolumeFractions(spec(1,0),800,1e7,[.5,.5])).toThrow(RangeError)
  expect(() => stateFromVolumeFractions(s,rho,p,[.05,.9,.04])).toThrow(RangeError)
  expect(() => stateFromVolumeFractions(s,rho,p,[.05,.9])).toThrow(RangeError)
  expect(() => stateFromVolumeFractions(s,0,p,alpha)).toThrow(RangeError)
  expect(() => stateFromVolumeFractions(s,rho,NaN,alpha)).toThrow(RangeError)
  expect(() => stateFromVolumeFractions(s,rho,-1e9,alpha)).toThrow(RangeError) // p + p_inf < 0 in the dense phase
})

// 7. Thermodynamic inversion at fixed volume fractions
test('pressureFromEnergyVolume inverts (p) -> (u) exactly and matches the mixture stiffened-gas form',() => {
  const s = spec(.2,.5,.3),alpha = [.05,.9,.05],rho = 150
  for (const p of [1e3,1e5,3e7,4e9]) {
    const fwd = stateFromVolumeFractions(s,rho,p,alpha)
    const inv = pressureFromEnergyVolume(s,rho,fwd.energyJkg,alpha)
    near(inv.pressurePa,p,1e-9)
    near(inv.energyJkg,fwd.energyJkg,1e-12)
    inv.phases.forEach((f,k) => near(f.soundSpeedMs,fwd.phases[k].soundSpeedMs,1e-9))
  }
  // Closed form written out by hand.
  const u = 6e5,g = [4,1.4,2.5],pi = [2e8,0,5e7]
  const num_ = rho*u-alpha.reduce((a,x,k) => a+x*g[k]*pi[k]/(g[k]-1),0),den = alpha.reduce((a,x,k) => a+x/(g[k]-1),0)
  near(pressureFromEnergyVolume(s,rho,u,alpha).pressurePa,num_/den,1e-14)
  // Linear in energy at fixed volume fractions.
  const p1 = pressureFromEnergyVolume(s,rho,5e5,alpha).pressurePa,p2 = pressureFromEnergyVolume(s,rho,6e5,alpha).pressurePa,p3 = pressureFromEnergyVolume(s,rho,7e5,alpha).pressurePa
  near(p3-p2,p2-p1,1e-9)
  expect(() => pressureFromEnergyVolume(s,rho,NaN,alpha)).toThrow(RangeError)
  expect(() => pressureFromEnergyVolume(s,-1,u,alpha)).toThrow(RangeError)
  expect(() => pressureFromEnergyVolume(s,rho,u,[.5,.5,0])).toThrow(RangeError)
  expect(() => pressureFromEnergyVolume(s,rho,1,alpha)).toThrow(RangeError) // energy below the stiffening offset
})

// 8. Sound speeds
test('Wood sound speed has its closed form, matches the isentropic derivative and never exceeds the frozen speed',() => {
  const s = spec(.3,.6,.1),alpha = [.1,.8,.1],rho = 120,p = 5e6
  const st = stateFromVolumeFractions(s,rho,p,alpha)
  // 1/(rho c^2) = sum alpha_k/(gamma_k (p + p_inf,k)) for stiffened-gas phases.
  const sum = s.phases.reduce((a,f,k) => a+alpha[k]/(f.eos.gamma*(p+pInf(f.eos))),0)
  near(woodSoundSpeed(st),Math.sqrt(1/(rho*sum)),1e-12)
  // Finite-difference isentropic derivative: every phase follows (p + p_inf) rho^-gamma = const.
  const rhoAt = (q:number) => 1/st.phases.reduce((a,f) => {
    const e = s.phases[f.index].eos
    return a+f.massFraction/(f.rhoKgM3*Math.pow((q+pInf(e))/(p+pInf(e)),1/e.gamma))
  },0)
  const h = 1e-4*p
  const c2 = 2*h/(rhoAt(p+h)-rhoAt(p-h))
  near(woodSoundSpeed(st)**2,c2,1e-7)
  // Frozen: c^2 = sum Y_k c_k^2.
  near(frozenSoundSpeed(st)**2,st.phases.reduce((a,f) => a+f.massFraction*f.soundSpeedMs**2,0),1e-14)
  expect(woodSoundSpeed(st)).toBeLessThan(frozenSoundSpeed(st))
  // Many random states: Wood <= frozen, and Wood lies below the fastest phase.
  const r = lcg(11)
  for (let i = 0; i<200; i++) {
    const a1 = .01+.97*r(),a2 = (1-a1)*r() || .001,a = [a1,a2,1-a1-a2],y = massFractionsFromMasses(a.map((x,k) => x*[800,2,300][k]))
    const t = stateFromVolumeFractions(spec(...y),100+900*r(),1e5+1e9*r(),a)
    expect(woodSoundSpeed(t)).toBeLessThanOrEqual(frozenSoundSpeed(t)*(1+1e-12))
    expect(woodSoundSpeed(t)).toBeLessThanOrEqual(Math.max(...t.phases.map(f => f.soundSpeedMs))*(1+1e-12))
  }
})

test('the Wood speed of a gas-in-liquid mixture falls below both phase speeds; identical phases change nothing',() => {
  const s = spec(.999,.001)
  const liquidRho = 1000,gasRho = 1,p = 1e6
  const rhoK = [liquidRho,gasRho],{rho,u} = build(s,p,rhoK)
  const st = equilibratePressure(s,rho,u)
  const cw = woodSoundSpeed(st),c = st.phases.map(f => f.soundSpeedMs)
  expect(cw).toBeLessThan(Math.min(...c))
  expect(frozenSoundSpeed(st)).toBeGreaterThan(cw*2)
  const eos = {kind:'stiffened',gamma:3,pInfPa:1e8} as const
  const twin:MixtureSpec = {phases:[{eos,massFraction:.3},{eos,massFraction:.7}]}
  const t2 = stateFromVolumeFractions(twin,500,4e7,[.3,.7])
  const one = stateFromVolumeFractions({phases:[{eos,massFraction:1}]},500,4e7,[1])
  near(woodSoundSpeed(t2),one.phases[0].soundSpeedMs,1e-13)
  near(frozenSoundSpeed(t2),one.phases[0].soundSpeedMs,1e-13)
  expect(() => woodSoundSpeed({rhoKgM3:1,pressurePa:0,energyJkg:0,phases:[]})).toThrow(RangeError)
  expect(() => frozenSoundSpeed({...st,phases:[{...st.phases[0],soundSpeedMs:0}]})).toThrow(RangeError)
})

// 9. Acoustic mixture
test('acousticMixture and acousticInterface obey impedance identities',() => {
  const s = spec(.3,.7),a = [.02,.98],st = stateFromVolumeFractions(s,15,2e6,a)
  const ac = acousticMixture(st)
  near(ac.densityKgM3,15,1e-15)
  near(ac.woodImpedance,ac.densityKgM3*ac.woodSpeedMs,1e-15)
  near(ac.woodBulkModulusPa,ac.woodImpedance*ac.woodSpeedMs,1e-15)
  near(ac.frozenImpedance,ac.densityKgM3*frozenSoundSpeed(st),1e-15)
  near(ac.woodToFrozen,woodSoundSpeed(st)/frozenSoundSpeed(st),1e-15)
  expect(ac.woodToFrozen).toBeGreaterThan(0); expect(ac.woodToFrozen).toBeLessThanOrEqual(1)
  const dense_ = acousticMixture(stateFromVolumeFractions(spec(1,0),1000,1e6,[1,0]))
  const f = acousticInterface(ac.woodImpedance,dense_.woodImpedance)
  near(f.pressureTransmission,1+f.reflection,1e-14)
  near(f.intensityTransmission,1-f.reflection**2,1e-12)
  expect(f.reflection).toBeGreaterThan(.9) // light mixture into a dense phase
  near(acousticInterface(dense_.woodImpedance,ac.woodImpedance).reflection,-f.reflection,1e-14)
  expect(acousticInterface(7,7)).toEqual({reflection:0,pressureTransmission:1,intensityTransmission:1})
  expect(() => acousticInterface(0,1)).toThrow(RangeError)
  expect(() => acousticInterface(1,NaN)).toThrow(RangeError)
})

// 10. Pure phase limits
test('a single carrier of mass reproduces its own EOS to rounding for every phase',() => {
  const s = Object.freeze(spec(.2,.5,.3))
  for (const [index,rho,u] of [[0,1000,3e5],[1,1.2,2e5],[2,640,1.7e6],[0,1500,1e6]] as const) {
    const pl = pureLimit(s,index,rho,u)
    expect(pl.pressureError).toBeLessThanOrEqual(1e-13)
    expect(pl.woodError).toBeLessThanOrEqual(1e-13)
    expect(pl.frozenError).toBeLessThanOrEqual(1e-13)
    expect(pl.state.phases.map(f => f.index)).toEqual([index])
    expect(pl.state.phases[0].volumeFraction).toBeCloseTo(1,12)
    const ref = evaluateEOS(s.phases[index].eos,rho,u)
    expect(pl.referencePressurePa).toBe(ref.pressurePa)
    expect(pl.referenceSoundSpeedMs).toBe(ref.soundSpeedMs)
  }
  expect(s.phases.map(f => f.massFraction)).toEqual([.2,.5,.3])
  for (const bad of [-1,3,.5,NaN]) expect(() => pureLimit(s,bad,1000,3e5)).toThrow(RangeError)
  expect(() => pureLimit(s,1,1.2,-5)).toThrow(RangeError)
})

test('a vanishing trace of gas leaves the dense phase unchanged at first order in its mass fraction',() => {
  // Dense phase at (rho 1000, p 3e6) plus an ideal-gas trace, with the mixture density and both phase energies held. The
  // dense phase must lose volume to the gas, so the pressure moves by about K alpha_gas: first order in the trace mass.
  const rhoD = 1000,rhoG = 2.5,p = 3e6
  const ud = (p+4*2e8)/(3*rhoD),ug = p/(.4*rhoG),pure = evaluateEOS(dense,rhoD,ud),bulk = rhoD*pure.soundSpeedMs**2
  let prevP = Infinity,prevC = Infinity
  for (const eps of [1e-4,1e-5,1e-6,1e-7,1e-8,1e-9]) {
    const s = spec(1-eps,eps),st = equilibratePressure(s,rhoD,[ud,ug])
    const pErr = Math.abs(st.pressurePa-pure.pressurePa)/bulk,cErr = Math.abs(woodSoundSpeed(st)-pure.soundSpeedMs)/pure.soundSpeedMs
    expect(pErr).toBeLessThan(prevP); expect(cErr).toBeLessThan(prevC)
    expect(pErr).toBeLessThan(1000*eps) // alpha_gas = eps rho/rho_g = 400 eps
    prevP = pErr; prevC = cErr
    expect(auditMixtureState(s,st).ok).toBe(true)
  }
  expect(prevC).toBeLessThan(1e-3) // gas compliance is ~200x the dense phase per unit volume, so Wood converges slower than p
  // Zero fractions are exact: the absent phase has no state and no influence.
  const exact = equilibratePressure(spec(1,0),rhoD,[ud,NaN])
  expect(exact.phases.length).toBe(1)
  near(exact.pressurePa,pure.pressurePa,1e-13)
  expect(pureLimit(spec(1,0),0,1000,3e5).pressureError).toBeLessThanOrEqual(1e-13)
})

test('stiffened-only mixtures hold tensile states between -p_inf and 0, and the inversion keeps them',() => {
  const s:MixtureSpec = {phases:[{eos:dense,massFraction:.6},{eos:soft,massFraction:.4}]},alpha = [.7,.3]
  const fwd = stateFromVolumeFractions(s,900,-3e7,alpha) // p + p_inf > 0 in both phases (soft: 5e7)
  expect(fwd.pressurePa).toBe(-3e7)
  const inv = pressureFromEnergyVolume(s,900,fwd.energyJkg,alpha)
  near(inv.pressurePa,-3e7,1e-9)
  expect(woodSoundSpeed(inv)).toBeGreaterThan(0)
  expect(() => stateFromVolumeFractions(s,900,-6e7,alpha)).toThrow(RangeError) // beyond -p_inf of the soft phase
})
