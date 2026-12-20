import {expect,test} from 'bun:test'
import {
  GRUNEISEN,HUGONIOT_C,HUGONIOT_S,MAX_ENERGY_J_PER_KG,MAX_STEPS,MELT_ENERGY_J_PER_KG,RHO0,SHEAR_COUPLING,VAPOR_FULL_J_PER_KG,VAPOR_START_J_PER_KG,
  clearImpactFluidCache,continuityRates,eos,impactFluid,impactFluidStats,planarShock,runSlabImpact
} from '../../src/physics/impact/impactFluid'

const keys = ['melt','vapor','shock','expansion'] as const
const sweep = [1e4,1e5,3e5,1e6,2e6,5e6,1e7,3e7,1e8,2e8]

test('outputs are four numbers in 0..1 across energy, obliquity and seed', () => {
  for (const e of sweep) for (const f of [0,.2,.7,1]) for (const seed of [0,1,99]) {
    const r = impactFluid(e,f,seed)
    for (const k of keys) { expect(Number.isFinite(r[k])).toBe(true); expect(r[k]).toBeGreaterThanOrEqual(0); expect(r[k]).toBeLessThanOrEqual(1) }
  }
})

test('melt and vapor are disjoint shares of the same mass', () => {
  for (const e of sweep) for (const f of [.3,1]) {
    const r = impactFluid(e,f,3)
    expect(r.melt+r.vapor).toBeLessThanOrEqual(1+1e-12)
  }
})

test('bad inputs degrade to zero or to a clamp instead of throwing', () => {
  const zero = {melt:0,vapor:0,shock:0,expansion:0}
  for (const e of [0,-5,NaN,-Infinity]) expect(impactFluid(e,1,1)).toEqual(zero)
  expect(impactFluid(1e7,NaN,1)).toEqual(impactFluid(1e7,0,1))
  expect(impactFluid(1e7,5,1)).toEqual(impactFluid(1e7,1,1))
  expect(impactFluid(1e7,-1,1)).toEqual(impactFluid(1e7,0,1))
  expect(() => impactFluid(1e7,1,NaN)).not.toThrow()
  expect(() => impactFluid(1e7,1,-7.9)).not.toThrow()
})

test('an infinite or huge energy saturates at the solver ceiling', () => {
  expect(impactFluid(Infinity,1,1)).toEqual(impactFluid(MAX_ENERGY_J_PER_KG,1,1))
  expect(impactFluid(1e15,1,1)).toEqual(impactFluid(MAX_ENERGY_J_PER_KG,1,1))
})

test('the same seed reproduces exactly and another seed stays within a few per cent', () => {
  const a = impactFluid(5e6,.9,7),b = impactFluid(5e6,.9,7),c = impactFluid(5e6,.9,8)
  expect(b).toEqual(a)
  for (const k of keys) expect(Math.abs(c[k]-a[k])).toBeLessThan(.06)
})

test('callers cannot corrupt the cached answer', () => {
  const a = impactFluid(4e6,1,5)
  a.melt = 99
  expect(impactFluid(4e6,1,5).melt).toBeLessThan(1)
})

test('shock grows with energy and with the normal share of the speed', () => {
  let last = -1
  for (const e of [1e5,1e6,5e6,2e7]) { const s = impactFluid(e,1,1).shock; expect(s).toBeGreaterThan(last); last = s }
  expect(impactFluid(1e7,.4,1).shock).toBeLessThan(impactFluid(1e7,.8,1).shock)
  expect(impactFluid(1e7,.8,1).shock).toBeLessThan(impactFluid(1e7,1,1).shock)
})

test('melt rises from nothing, vapor takes over at high energy, and melt then falls', () => {
  expect(impactFluid(1e5,1,1).melt).toBe(0)
  expect(impactFluid(1e5,1,1).vapor).toBe(0)
  expect(impactFluid(1e7,1,1).melt).toBeGreaterThan(.9)
  const high = impactFluid(1e8,1,1)
  expect(high.vapor).toBeGreaterThan(.4)
  expect(high.melt).toBeLessThan(impactFluid(1e7,1,1).melt)
  let lastVapor = -1
  for (const e of [1e7,3e7,1e8,2e8]) { const v = impactFluid(e,1,1).vapor; expect(v).toBeGreaterThanOrEqual(lastVapor); lastVapor = v }
})

test('a grazing contact has no shock and only shear heating', () => {
  const r = impactFluid(1e7,0,1)
  expect(r.shock).toBe(0)
  expect(r.expansion).toBe(0)
  // Shear heat = SHEAR_COUPLING of the tangential energy per kilogram, v²/8 = E for equal masses.
  const shear = SHEAR_COUPLING*1e7
  expect(shear).toBeLessThan(MELT_ENERGY_J_PER_KG)
  expect(r.melt).toBeGreaterThanOrEqual(0)
  expect(r.melt).toBeLessThan(.3)
  expect(impactFluid(2e8,0,1).vapor).toBeGreaterThan(impactFluid(1e7,0,1).vapor)
})

test('the equation of state reproduces its reference state and the linear Hugoniot', () => {
  expect(eos(RHO0,0).p).toBeCloseTo(0,6)
  expect(eos(RHO0,0).c).toBeCloseTo(HUGONIOT_C,0)
  const up = 2000,us = HUGONIOT_C+HUGONIOT_S*up,rho = RHO0*us/(us-up)
  const e = .5*up*up,expected = RHO0*us*up
  expect(Math.abs(eos(rho,e).p-expected)/expected).toBeLessThan(1e-9)
  expect(planarShock(up).pressure).toBeCloseTo(expected,3)
  // Heating at constant density raises the pressure; compression raises the sound speed.
  expect(eos(rho,2*e).p).toBeGreaterThan(eos(rho,e).p)
  expect(eos(1.5*RHO0,0).c).toBeGreaterThan(eos(RHO0,0).c)
  expect(eos(.5*RHO0,0).p).toBe(0)
})

test('the SPH shock matches the planar Hugoniot pressure within the numerical tolerance', () => {
  for (const vn of [2000,4000,8000]) {
    const run = runSlabImpact(vn,1),want = planarShock(vn/2).pressure
    const mid = Array.from(run.peakP).sort((a,b) => a-b)[Math.floor(run.peakP.length/2)]
    expect(Math.abs(mid-want)/want).toBeLessThan(.3)
  }
})

test('the SPH run conserves mass and momentum and stays inside its step budget', () => {
  const run = runSlabImpact(6000,2),n = run.m.length
  let momentum = 0,initial = 0,mass = 0
  for (let i=0; i<n; i++) { momentum += run.m[i]*run.state.v[i]; initial += run.m[i]*(i<n/2 ? 3000 : -3000); mass += run.m[i] }
  // Pairwise forces are antisymmetric, so total momentum stays at its seeded initial value.
  expect(Math.abs(momentum-initial)/(mass*3000)).toBeLessThan(1e-9)
  expect(run.steps).toBeLessThanOrEqual(MAX_STEPS)
  expect(run.time).toBeCloseTo(run.endTime,12)
})

test('total energy of the SPH slab is conserved to a few per cent', () => {
  const run = runSlabImpact(5000,4)
  let kinetic = 0,internal = 0
  for (let i=0; i<run.m.length; i++) { kinetic += .5*run.m[i]*run.state.v[i]**2; internal += run.m[i]*run.state.e[i] }
  // The compressive cold energy is not tracked, so the sum can only be at or just below the initial kinetic energy.
  expect(Math.abs(kinetic+internal-run.energyBudget)/run.energyBudget).toBeLessThan(.08)
})

test('residual heat is ordered with energy and sits between the shock energy and zero', () => {
  const heat = (vn:number) => { const r = runSlabImpact(vn,1); return r.state.e.reduce((a,b) => a+b,0)/r.state.e.length }
  const h1 = heat(3000),h2 = heat(6000),h3 = heat(12000)
  expect(h1).toBeGreaterThan(0)
  expect(h2).toBeGreaterThan(h1)
  expect(h3).toBeGreaterThan(h2)
  expect(h3).toBeLessThanOrEqual(.5*6000*6000*1.05)
})

test('thresholds are ordered and a call stays cheap enough for a report', () => {
  expect(MELT_ENERGY_J_PER_KG).toBeLessThan(VAPOR_START_J_PER_KG)
  expect(VAPOR_START_J_PER_KG).toBeLessThan(VAPOR_FULL_J_PER_KG)
  const t = performance.now()
  for (let s=0; s<5; s++) impactFluid(3e6+s*1e5,1,100+s)
  expect(performance.now()-t).toBeLessThan(2000)
})

test('expansion is monotone in energy and zero for a cold, slow touch', () => {
  expect(impactFluid(1e3,1,1).expansion).toBeLessThan(.02)
  let last = -1
  for (const e of [1e4,1e5,1e6,1e7,1e8]) { const x = impactFluid(e,1,1).expansion; expect(x).toBeGreaterThanOrEqual(last); last = x }
})

const median = (a:ArrayLike<number>) => Array.from(a).sort((x,y) => x-y)[Math.floor(a.length/2)]

test('both slabs carry the same mass, so the run stays in the centre-of-mass frame', () => {
  for (const seed of [2,11,404]) {
    const run = runSlabImpact(6000,seed),n = run.m.length
    let momentum = 0,mass = 0
    for (let i=0; i<n; i++) { momentum += run.m[i]*(i<n/2 ? 3000 : -3000); mass += run.m[i] }
    // The disorder is normalised per slab: zero net momentum and exactly the nominal kinetic energy of two RHO0·1 slabs.
    expect(Math.abs(momentum)/(mass*3000)).toBeLessThan(1e-12)
    expect(Math.abs(run.energyBudget/(RHO0*3000*3000)-1)).toBeLessThan(1e-12)
  }
})

test('conduction removes the one-cell heat spike at the impact plane without losing energy', () => {
  for (const seed of [1,2,3]) for (const vn of [6000,12000,24000]) {
    const run = runSlabImpact(vn,seed),n = run.m.length
    let hot = 0,kinetic = 0,internal = 0
    for (let i=n/2-3; i<n/2+3; i++) hot = Math.max(hot,run.state.e[i])
    for (let i=0; i<n; i++) { kinetic += .5*run.m[i]*run.state.v[i]**2; internal += run.m[i]*run.state.e[i] }
    // Plain artificial viscosity leaves the contact pair 2.1–2.6 times hotter than the slab.
    expect(hot/median(run.state.e)).toBeLessThan(1.6)
    expect(Math.abs((kinetic+internal)/run.energyBudget-1)).toBeLessThan(.01)
  }
})

test('the smoothing length follows the compression and stays above its floor', () => {
  const weak = runSlabImpact(1000,1).minSmoothing,mid = runSlabImpact(6000,1).minSmoothing,strong = runSlabImpact(40000,1).minSmoothing
  expect(weak).toBeLessThan(1)
  expect(mid).toBeLessThan(weak)
  expect(strong).toBeLessThan(mid)
  expect(strong).toBeGreaterThanOrEqual(.4-1e-12)
})

test('the corrected kernel gradient estimates a linear flow exactly, at the free surfaces too', () => {
  for (const strain of [1,25,-40]) {
    const rates = continuityRates(strain)
    // Uncorrected SPH reads 0.51 of the true rate on the free-surface particles, 0.90 beside them and 1.02 inside.
    for (const r of rates) expect(Math.abs(r/strain-1)).toBeLessThan(1e-9)
  }
})

test('artificial viscosity rises with the shock and relaxes behind and ahead of it', () => {
  const run = runSlabImpact(12000,1),n = run.m.length
  // The far ends are reached last: their viscosity has decayed to its floor first, then grows when the front arrives.
  for (const i of [0,1,2,3,4,5,6,7,n-8,n-7,n-6,n-5,n-4,n-3,n-2,n-1]) {
    expect(run.viscosityTrough[i]).toBeLessThan(.12)
    expect(run.viscosityRise[i]).toBeGreaterThan(.15)
  }
  expect(run.state.alpha.reduce((a,b) => a+b,0)/n).toBeLessThan(.15)
})

test('the step follows the viscous wave speed, and a short budget still ends the release wave', () => {
  const full = runSlabImpact(6000,1),short = runSlabImpact(6000,1,48,600),floor = runSlabImpact(6000,1,48,100)
  expect(full.steps).toBeLessThan(1500)
  expect(short.steps).toBeLessThanOrEqual(600)
  expect(short.time).toBeCloseTo(short.endTime,12)
  expect(Math.abs(short.state.e.reduce((a,b) => a+b,0)/full.state.e.reduce((a,b) => a+b,0)-1)).toBeLessThan(.02)
  // A budget beyond the allowed stretch stops early but stays finite.
  expect(floor.time).toBeLessThan(floor.endTime)
  for (const k of ['x','v','rho','e'] as const) for (const q of floor.state[k]) expect(Number.isFinite(q)).toBe(true)
  // A finer slab at 20 km/s used to exhaust the 3000 steps at 76 % of the run; it now reaches the end.
  const fine = runSlabImpact(20000,1,192)
  expect(fine.steps).toBeLessThanOrEqual(MAX_STEPS)
  expect(fine.time).toBeCloseTo(fine.endTime,12)
})

test('the peak shock pressure is a plateau, within 5 % of the planar Hugoniot at every speed', () => {
  for (const seed of [1,2,3]) for (const vn of [3000,12000,40000]) {
    const run = runSlabImpact(vn,seed),want = planarShock(vn/2).pressure
    expect(Math.abs(median(run.peakP)/want-1)).toBeLessThan(.05)
    // Single-step ringing is not read as the peak: the hottest particle stays within 10 % of the plateau.
    expect(Math.max(...run.peakP)/want).toBeLessThan(1.1)
  }
})

test('the equation of state stays consistent beyond the compression where the linear Hugoniot diverges', () => {
  const e = 1e6,a = GRUNEISEN*RHO0
  let last = -1
  for (const q of [1.5,2,2.2,2.3,2.5,3,3.5,4]) {
    const rho = q*RHO0,p = eos(rho,e).p,d = rho*1e-6
    expect(p).toBeGreaterThan(last); last = p
    // c² = (∂p/∂ρ)_e + p·Γρ0/ρ²: the sound speed must match the pressure curve it belongs to, past the cap too.
    const slope = (eos(rho+d,e).p-eos(rho-d,e).p)/(2*d),c = eos(rho,e).c
    expect(Math.abs((c*c-p*a/(rho*rho))/slope-1)).toBeLessThan(1e-4)
  }
  const cap = RHO0/(1-.9/HUGONIOT_S)
  expect(Math.abs(eos(cap*(1+1e-9),e).p/eos(cap*(1-1e-9),e).p-1)).toBeLessThan(1e-6)
})

test('each pair is evaluated once and applied to both particles', () => {
  const run = runSlabImpact(12000,1),n = run.m.length
  // The windowed double loop computed 17 kernel gradients per particle and derivative evaluation.
  expect(run.kernelEvaluations/(2*run.steps*n)).toBeLessThan(3)
  const again = runSlabImpact(12000,1)
  expect(Array.from(again.state.e)).toEqual(Array.from(run.state.e))
  expect(Array.from(again.peakP)).toEqual(Array.from(run.peakP))
})

test('a readout is the same whoever asked first, and shear reuses the solver run of its normal speed', () => {
  const bin = (e:number) => Math.round(Math.log2(Math.sqrt(8*e))*128)
  expect(bin(3e6)).toBe(bin(3.001e6))
  clearImpactFluidCache()
  const first = impactFluid(3e6,.9,4),second = impactFluid(3.001e6,.9,4)
  expect(impactFluidStats()).toEqual({runs:1,hits:1,size:1})
  clearImpactFluidCache()
  const reversed2 = impactFluid(3.001e6,.9,4),reversed1 = impactFluid(3e6,.9,4)
  expect(reversed1).toEqual(first)
  expect(reversed2).toEqual(second)
  // The same normal speed with 0 and with 1.8 MJ/kg of shear: one run, two different readouts.
  clearImpactFluidCache()
  const flat = impactFluid(1e7,1,5),oblique = impactFluid(1e7/.36,.6,5)
  expect(impactFluidStats()).toEqual({runs:1,hits:1,size:1})
  expect(oblique.expansion).toBeGreaterThan(flat.expansion+.01)
  expect(oblique.shock).toBe(flat.shock)
})

// New in orbcraft: units and edge contracts of the ported module.
test('planarShock clamps negative speed and returns SI pressure and specific energy', () => {
  expect(planarShock(-5)).toEqual({shockSpeed:HUGONIOT_C,pressure:0,energy:0})
  const p = planarShock(3000)
  expect(p.shockSpeed).toBeCloseTo(HUGONIOT_C+HUGONIOT_S*3000,9)
  expect(p.energy).toBe(4.5e6)
  expect(p.pressure).toBeCloseTo(RHO0*p.shockSpeed*3000,3)
})

test('the melt energy is the sensible heat plus the latent heat of basalt in J/kg', () => {
  expect(MELT_ENERGY_J_PER_KG).toBe(1.9e6)
})

test('a sub-metre-per-second normal speed counts as grazing and takes the shear branch', () => {
  // v = sqrt(8E) ≈ 0.0028 m/s, so normalSpeed <= 1: no solver run, no cache entry.
  clearImpactFluidCache()
  expect(impactFluid(1e-6,1,3)).toEqual({melt:0,vapor:0,shock:0,expansion:0})
  expect(impactFluidStats().runs).toBe(0)
})

test('a run at the minimum particle count returns finite per-particle arrays', () => {
  const run = runSlabImpact(8000,9,1)
  expect(run.m.length).toBe(8)
  for (const k of ['x','v','rho','e','alpha'] as const) for (const q of run.state[k]) expect(Number.isFinite(q)).toBe(true)
})
