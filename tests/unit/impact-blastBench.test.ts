import {expect,test} from 'bun:test'
import {inspectHydro} from '../../src/physics/impact/hydro'
import {shockJump} from '../../src/physics/impact/shockTube'
import * as blast from '../../src/physics/impact/blastBench'
import type {RadialBin,RadialProfile} from '../../src/physics/impact/blastBench'

const problem = {gamma:1.4,energyJ:1,ambientDensityKgM3:1,ambientPressurePa:1e-3} satisfies blast.SedovProblem
const close = (a: number, b: number, rel: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel*Math.max(Math.abs(a),Math.abs(b)))

/** Shell profile sampled from the analytic solution, as a stand-in for a perfect numerical result. */
function analyticProfile(t: number, scale = 1, binsPerRadius = 40, extent = 1.5): RadialProfile {
  const R = blast.sedovShock(problem,t).radiusM, w = R/binsPerRadius, count = Math.round(extent*binsPerRadius)
  const mid = Float64Array.from({length:count},(_,i) => (i + .5)*w)
  const prof = blast.sedovProfile(problem,t,mid)
  const bins: RadialBin[] = Array.from({length:count},(_,i) => {
    const volumeM3 = 4/3*Math.PI*(((i + 1)*w)**3 - (i*w)**3)
    return {
      innerM:i*w,outerM:(i + 1)*w,volumeM3,count:100,massKg:prof.densityKgM3[i]*volumeM3,meanRadiusM:mid[i],
      shellDensityKgM3:prof.densityKgM3[i],densityKgM3:prof.densityKgM3[i]*scale,pressurePa:prof.pressurePa[i]*scale,
      radialVelocityMs:prof.velocityMs[i]*scale,tangentialSpeedMs:0,specificEnergyJkg:prof.specificEnergyJkg[i]*scale,kineticJ:0,thermalJ:0
    }
  })
  return {centreM:[0,0,0],bins,outsideCount:0,outsideMassKg:0}
}

// 1. similarity solution

test('similarity constants match the commonly quoted ξ0 and close mass and the energy split',() => {
  close(blast.sedovSimilarity(1.4).xi0,1.0328,1e-4)
  close(blast.sedovSimilarity(5/3).xi0,1.15167,1e-5)
  const kinetic: number[] = []
  for (const g of [1.2,1.4,5/3,2,3,5]) {
    const s = blast.sedovSimilarity(g)
    expect(Math.abs(3*s.massIntegral - 1)).toBeLessThan(1e-7)
    expect(s.kineticFraction + s.thermalFraction).toBeCloseTo(1,14)
    expect(s.kineticFraction).toBeGreaterThan(0)
    expect(s.thermalFraction).toBeGreaterThan(0)
    kinetic.push(s.kineticFraction)
    expect(Object.isFrozen(s)).toBe(true)
    expect(blast.sedovSimilarity(g)).toBe(s)
  }
  for (let i = 1; i < kinetic.length; i++) expect(kinetic[i]).toBeGreaterThan(kinetic[i - 1])
  for (const bad of [1,.5,7,8,NaN,Infinity]) expect(() => blast.sedovSimilarity(bad)).toThrow(RangeError)
})

// 2. front state

test('front radius, speed and strong-shock state obey R ∝ t^(2/5) and Rankine–Hugoniot',() => {
  const t = 1e-3, p = {gamma:1.4,energyJ:2e5,ambientDensityKgM3:1.2,ambientPressurePa:1e-2}
  const s = blast.sedovShock(p,t), xi0 = blast.sedovSimilarity(1.4).xi0
  close(s.radiusM,xi0*Math.pow(2e5*t*t/1.2,.2),1e-14)
  close(s.speedMs,.4*s.radiusM/t,1e-14)
  close(blast.sedovShock(p,2*t).radiusM/s.radiusM,Math.pow(2,.4),1e-14)
  close(blast.sedovShock({...p,energyJ:32*p.energyJ},t).radiusM/s.radiusM,2,1e-14)
  close(s.densityKgM3,1.2*6,1e-14)
  // Independent Rankine–Hugoniot implementation of the shock tube module: equal up to the O(1/M²) of the finite ambient pressure.
  const jump = shockJump({density:1.2,velocity:0,pressure:1e-2},s.speedMs,1.4)
  expect(s.machNumber).toBeGreaterThan(1e3)
  close(jump.density,s.densityKgM3,10/s.machNumber**2)
  close(jump.velocity,s.velocityMs,10/s.machNumber**2)
  close(jump.pressure,s.pressurePa,10/s.machNumber**2)
  close(blast.sedovTimeAtRadius(p,s.radiusM),t,1e-13)
  expect(blast.sedovShock({...p,ambientPressurePa:undefined},t).machNumber).toBe(Infinity)
  expect(() => blast.sedovShock(p,0)).toThrow(RangeError)
  expect(() => blast.sedovShock({...p,energyJ:-1},t)).toThrow(RangeError)
  expect(() => blast.sedovShock({...p,ambientPressurePa:-1},t)).toThrow(RangeError)
  expect(() => blast.sedovTimeAtRadius(p,0)).toThrow(RangeError)
})

// 3. analytic profile

test('analytic profile: front and centre limits, outside state, node exactness',() => {
  const t = .5, R = blast.sedovShock(problem,t).radiusM, front = blast.sedovShock(problem,t)
  const radii = [0,.2*R,.5*R,.9*R,R,1.5*R]
  const p = blast.sedovProfile(problem,t,radii)
  expect(p.densityKgM3[0]).toBe(0)
  expect(p.velocityMs[0]).toBe(0)
  expect(p.pressurePa[0]).toBeGreaterThan(0)
  expect(p.pressurePa[0]).toBeLessThan(front.pressurePa)
  close(p.densityKgM3[4],front.densityKgM3,1e-12)
  close(p.velocityMs[4],front.velocityMs,1e-12)
  close(p.pressurePa[4],front.pressurePa,1e-12)
  expect(p.densityKgM3[5]).toBe(1)
  expect(p.velocityMs[5]).toBe(0)
  expect(p.pressurePa[5]).toBe(1e-3)
  // Inside the front the density and the velocity rise monotonically outward.
  for (let i = 2; i <= 4; i++) {
    expect(p.densityKgM3[i]).toBeGreaterThan(p.densityKgM3[i - 1])
    expect(p.velocityMs[i]).toBeGreaterThan(p.velocityMs[i - 1])
  }
  // Deep inside the velocity is homologous: u = Ṙ ξ/γ.
  const tiny = blast.sedovProfile(problem,t,[1e-6*R])
  close(tiny.velocityMs[0],front.speedMs*1e-6/1.4,1e-9)
  // Table nodes are reproduced exactly.
  const sim = blast.sedovSimilarity(1.4), k = 2500
  const node = blast.sedovProfile(problem,t,[R*Math.exp(-k*sim.step)])
  close(node.densityKgM3[0],Math.exp(sim.lnDensity[k]),1e-9)
  expect(() => blast.sedovProfile(problem,t,[-1])).toThrow(RangeError)
  expect(() => blast.sedovProfile(problem,t,[NaN])).toThrow(RangeError)
})

// 3b. independent analytic checks

test('independent closures of mass, energy, Rankine–Hugoniot, the ODE energy integral and scaling',() => {
  for (const gamma of [1.2,1.4,5/3,2,3]) {
    const c = blast.sedovChecks({...problem,gamma},.25)
    expect(c.failures).toEqual([])
    expect(c.ok).toBe(true)
    expect(c.strongShock).toBe(true)
    expect(c.residuals.rankineHugoniot).toBeLessThan(1e-12)
    expect(c.residuals.dimensionalScaling).toBeLessThan(1e-12)
    expect(c.residuals.energyIntegralAlongOde).toBeLessThan(1e-6)
    expect(c.residuals.energyOfProfile).toBeLessThan(2e-5)
  }
  const tight = blast.sedovChecks(problem,.25,1e-12)
  expect(tight.ok).toBe(false)
  expect(tight.failures.length).toBeGreaterThan(0)
  expect(blast.sedovChecks({...problem,ambientPressurePa:1},.25).strongShock).toBe(false)
  expect(blast.sedovChecks({...problem,ambientPressurePa:undefined},.25).machNumber).toBe(Infinity)
})

// 4. seed and energy deposition

const seedOptions = {...problem,domainRadiusM:.6,spacingM:.1,depositionRadiusM:.25}

test('seed deposits exactly E about the centre on a symmetric uniform lattice',() => {
  const copy = JSON.stringify(seedOptions)
  const seed = blast.seedSedovBlast(seedOptions)
  expect(JSON.stringify(seedOptions)).toBe(copy)
  close(seed.depositedJ,1,1e-13)
  const centre = [0,0,0]
  let thermal = 0
  for (const q of seed.state.particles) {
    for (let i = 0; i < 3; i++) centre[i] += q.massKg*q.energyJkg*q.positionM[i]
    thermal += q.massKg*q.energyJkg
    expect(q.velocityMs).toEqual([0,0,0])
    expect(Math.hypot(...q.positionM)).toBeLessThanOrEqual(.6)
  }
  for (const c of centre) expect(Math.abs(c)).toBeLessThan(1e-13)
  close(thermal,seed.initialTotalJ,1e-13)
  close(seed.initialTotalJ,seed.ambientThermalJ + 1,1e-13)
  expect(seed.state.gravity).toBe(0)
  expect(seed.state.hM).toBeCloseTo(.12,14)
  expect(seed.state.materials).toEqual([{kind:'ideal',gamma:1.4}])
  expect(seed.particleMassKg).toBeCloseTo(1e-3,14)
  const outside = seed.state.particles.filter(q => Math.hypot(...q.positionM) > .25).length
  expect(outside).toBe(seed.particleCount - seed.depositedParticles)
  expect(seed.depositedParticles).toBeGreaterThan(8)
  // Ambient pressure is uniform on the discrete SPH density, including at the free surface.
  const report = inspectHydro(seed.state)
  seed.state.particles.forEach((q,i) => {
    if (Math.hypot(...q.positionM) > .25) close(report.fields[i].pressurePa,1e-3,1e-10)
  })
  expect(seed.interiorDensityKgM3).toBeGreaterThan(.9)
  expect(seed.interiorDensityKgM3).toBeLessThan(1.1)
  const uniform = blast.seedSedovBlast({...seedOptions,deposition:'uniform'})
  close(uniform.depositedJ,1,1e-13)
  const energies = new Set(uniform.state.particles.filter(q => Math.hypot(...q.positionM) <= .25).map(q => q.energyJkg.toPrecision(10)))
  expect(energies.size).toBeGreaterThan(0)
  const weights = new Set(uniform.state.particles.filter(q => Math.hypot(...q.positionM) <= .25)
    .map(q => ((q.energyJkg - 1e-3/(.4*1))*uniform.particleMassKg).toPrecision(3)))
  expect(weights.size).toBeLessThan(6)
})

test('seed rejects invalid input',() => {
  for (const bad of [{energyJ:0},{ambientPressurePa:0},{ambientDensityKgM3:-1},{spacingM:NaN},{gamma:1},{gamma:7},{domainRadiusM:.2},
    {depositionRadiusM:.5},{smoothingRatio:0},{viscosity:-1},{maxParticles:10},{deposition:'point' as 'kernel'},{depositionRadiusM:.01}]) {
    expect(() => blast.seedSedovBlast({...seedOptions,...bad})).toThrow(RangeError)
  }
})

// 5. energy budget

test('energy budget reproduces inspectHydro and flags gravity',() => {
  const seed = blast.seedSedovBlast(seedOptions)
  const budget = blast.energyBudget(seed.state,seed)
  const report = inspectHydro(seed.state)
  close(budget.totalJ,report.totalJ,1e-13)
  close(budget.thermalJ,report.thermalJ,1e-13)
  expect(budget.kineticJ).toBe(0)
  expect(Math.abs(budget.relativeDrift)).toBeLessThan(1e-13)
  expect(budget.momentumNorm).toBe(0)
  const moving = structuredClone(seed.state)
  moving.particles[0].velocityMs = [2,0,0]
  const b = blast.energyBudget(moving,seed)
  close(b.kineticJ,.5*seed.particleMassKg*4,1e-14)
  close(b.kineticOverDeposited,b.kineticJ,1e-14)
  close(b.momentum[0],2*seed.particleMassKg,1e-14)
  close(b.driftJ,b.kineticJ,1e-9)
  moving.gravity = 1
  expect(() => blast.energyBudget(moving,seed)).toThrow(RangeError)
  expect(() => blast.energyBudget(seed.state,{depositedJ:0,initialTotalJ:1})).toThrow(RangeError)
})

// 6. radial bins

test('radial profiles conserve mass and energy, leave empty bins NaN and reject bad edges',() => {
  const seed = blast.seedSedovBlast(seedOptions)
  const before = JSON.stringify(seed.state)
  const prof = blast.radialProfiles(seed.state,{count:6,maxRadiusM:.5})
  expect(JSON.stringify(seed.state)).toBe(before)
  const mass = prof.bins.reduce((s,b) => s + b.massKg,0) + prof.outsideMassKg
  close(mass,seed.particleCount*seed.particleMassKg,1e-13)
  const beyond = seed.state.particles.filter(q => Math.hypot(...q.positionM) >= .5)
  close(prof.bins.reduce((s,b) => s + b.thermalJ,0) + beyond.reduce((s,q) => s + q.massKg*q.energyJkg,0),seed.initialTotalJ,1e-13)
  expect(prof.outsideCount).toBe(beyond.length)
  expect(prof.bins[1].count).toBeGreaterThan(0)
  for (const b of prof.bins) {
    if (b.count) expect(b.radialVelocityMs).toBe(0)
    close(b.volumeM3,4/3*Math.PI*(b.outerM**3 - b.innerM**3),1e-14)
  }
  // A shell between lattice radii holds nothing: NaN means, zero mass.
  const empty = blast.radialProfiles(seed.state,{edgesM:[0,.01,.04]})
  expect(empty.bins[0].count).toBe(0)
  expect(empty.bins[0].massKg).toBe(0)
  expect(Number.isNaN(empty.bins[0].densityKgM3)).toBe(true)
  expect(Number.isNaN(empty.bins[1].radialVelocityMs)).toBe(true)
  // Radial and tangential speed of every particle on one lattice shell (equal radius by symmetry).
  const moving = structuredClone(seed.state)
  const r0 = Math.hypot(...moving.particles[0].positionM)
  const shell = moving.particles.filter(q => Math.abs(Math.hypot(...q.positionM) - r0) < 1e-9)
  expect(shell.length).toBeGreaterThan(1)
  for (const q of shell) q.velocityMs = [3*q.positionM[0]/r0,3*q.positionM[1]/r0,3*q.positionM[2]/r0]
  const one = blast.radialProfiles(moving,{edgesM:[r0 - 1e-9,r0 + 1e-9]})
  expect(one.bins[0].count).toBe(shell.length)
  close(one.bins[0].radialVelocityMs,3,1e-12)
  expect(one.bins[0].tangentialSpeedMs).toBeLessThan(1e-7)
  for (const q of shell) { const h = Math.hypot(q.positionM[0],q.positionM[1]); q.velocityMs = [-3*q.positionM[1]/h,3*q.positionM[0]/h,0] }
  const spin = blast.radialProfiles(moving,{edgesM:[r0 - 1e-9,r0 + 1e-9]})
  expect(Math.abs(spin.bins[0].radialVelocityMs)).toBeLessThan(1e-12)
  close(spin.bins[0].tangentialSpeedMs,3,1e-12)
  for (const bad of [{edgesM:[1,1]},{edgesM:[2,1]},{edgesM:[-1,1]},{edgesM:[0]},{count:0,maxRadiusM:1},{count:3},{count:3,maxRadiusM:0}]) {
    expect(() => blast.radialProfiles(seed.state,bad)).toThrow(RangeError)
  }
  expect(() => blast.radialProfiles(seed.state,{count:2,maxRadiusM:1,fields:[]})).toThrow(RangeError)
})

// 7. shock location

test('shock location recovers the analytic front on an analytic shell profile',() => {
  const t = .5, R = blast.sedovShock(problem,t).radiusM, w = R/40
  const prof = analyticProfile(t)
  const half = blast.measureShock(prof,1)
  expect(half.valid).toBe(true)
  expect(Math.abs(half.radiusM - R)).toBeLessThanOrEqual(w)
  const peak = blast.measureShock(prof,1,{method:'peak'})
  expect(peak.valid).toBe(true)
  expect(Math.abs(peak.radiusM - R)).toBeLessThanOrEqual(w)
  // The bin next to the front sits inside it, where the Sedov density has already fallen below the front value 6.
  expect(half.peakDensityKgM3).toBeGreaterThan(4)
  expect(half.peakDensityKgM3).toBeLessThan(6)
  expect(half.contrast).toBeGreaterThan(3)
  expect(half.widthM).toBeLessThanOrEqual(w)
  // A crossing at a lower fraction lies farther out.
  const low = blast.measureShock(prof,1,{fraction:.1}), high = blast.measureShock(prof,1,{fraction:.9})
  expect(low.radiusM).toBeGreaterThanOrEqual(high.radiusM)
  // Invalid cases name the reason and never return a radius.
  const flat = analyticProfile(t)
  flat.bins.forEach(b => { b.densityKgM3 = 1 })
  const none = blast.measureShock(flat,1)
  expect(none.valid).toBe(false)
  expect(none.reason).toContain('contrast')
  expect(Number.isNaN(none.radiusM)).toBe(true)
  const edge = analyticProfile(t)
  edge.bins = edge.bins.filter(b => b.outerM <= R)
  const cut = blast.measureShock(edge,1)
  expect(cut.valid).toBe(false)
  expect(cut.reason).toContain('beyond')
  expect(blast.measureShock({...prof,bins:prof.bins.map(b => ({...b,count:0}))},1).valid).toBe(false)
  expect(() => blast.measureShock(prof,0)).toThrow(RangeError)
  expect(() => blast.measureShock(prof,1,{fraction:1})).toThrow(RangeError)
  expect(() => blast.measureShock(prof,1,{method:'fit' as 'peak'})).toThrow(RangeError)
})

// 8. radius–time law

test('shock law fit recovers exponent, coefficient, ξ0 and the analytic speed',() => {
  const times = [.05,.1,.2,.4,.8], radii = times.map(t => blast.sedovShock(problem,t).radiusM)
  const free = blast.fitShockLaw(times,radii)
  close(free.exponent,.4,1e-12)
  expect(free.rmsLogResidual).toBeLessThan(1e-12)
  expect(free.points).toBe(5)
  const fixed = blast.fitShockLaw(times,radii,{fixedExponent:.4,problem})
  close(fixed.coefficient,blast.sedovSimilarity(1.4).xi0,1e-12)
  close(fixed.xi0Estimate as number,blast.sedovSimilarity(1.4).xi0,1e-12)
  expect(Math.abs(fixed.xi0RelativeError as number)).toBeLessThan(1e-12)
  // A different exponent, or no problem, gives no ξ0.
  expect(blast.fitShockLaw(times,radii,{fixedExponent:.5,problem}).xi0Estimate).toBeUndefined()
  expect(blast.fitShockLaw(times,radii).xi0Estimate).toBeUndefined()
  // Finite-difference speeds on a doubling time grid are first/second-order estimates only.
  const speeds = blast.shockSpeeds(times,radii)
  speeds.forEach((v,i) => close(v,blast.sedovShock(problem,times[i]).speedMs,i === 0 || i === 4 ? .35 : .15))
  // Non-positive samples are dropped; too few give NaN.
  expect(blast.fitShockLaw([0,.1,.2],[1,1,2.2]).points).toBe(2)
  expect(Number.isNaN(blast.fitShockLaw([.1],[1]).exponent)).toBe(true)
  expect(Number.isNaN(blast.fitShockLaw([.1,.1],[1,2]).exponent)).toBe(true)
  expect(blast.fitShockLaw([.1],[1],{fixedExponent:.4}).points).toBe(1)
  expect(() => blast.fitShockLaw([1],[1,2])).toThrow(RangeError)
  expect(() => blast.shockSpeeds([1],[1])).toThrow(RangeError)
  expect(() => blast.shockSpeeds([1,1],[1,2])).toThrow(RangeError)
})

// 9. profile error

test('profile error is zero for the analytic profile and scales with a known perturbation',() => {
  const t = .5
  const exact = blast.profileError(analyticProfile(t),problem,t)
  for (const f of [exact.density,exact.pressure,exact.velocity,exact.specificEnergy]) {
    expect(f.bins).toBeGreaterThan(10)
    expect(f.relativeL1).toBeLessThan(1e-12)
    expect(f.maxRelative).toBeLessThan(1e-12)
  }
  expect(exact.window).toEqual([.3,.9])
  const off = blast.profileError(analyticProfile(t,1.1),problem,t)
  for (const f of [off.density,off.pressure,off.velocity,off.specificEnergy]) {
    close(f.relativeL1,.1,1e-9)
    close(f.relativeL2,.1,1e-9)
    close(f.maxRelative,.1,1e-9)
  }
  const wide = blast.profileError(analyticProfile(t),problem,t,{minFraction:.1,maxFraction:.95})
  expect(wide.density.bins).toBeGreaterThan(exact.density.bins)
  const few = blast.profileError(analyticProfile(t),problem,t,{minCount:1000})
  expect(few.density.bins).toBe(0)
  expect(Number.isNaN(few.density.relativeL1)).toBe(true)
  expect(() => blast.profileError(analyticProfile(t),problem,t,{minFraction:.9,maxFraction:.3})).toThrow(RangeError)
})

// 10. run and convergence

const runBox = {...problem,domainRadiusM:1.2,spacingM:.12,depositionRadiusM:.3}

test('SPH blast run: conservation, symmetry, determinism and honest accuracy at this resolution',() => {
  const seed = blast.seedSedovBlast(runBox)
  const before = JSON.stringify(seed.state)
  const options = {problem,timesS:[.35,.5],maxStepS:.01,maxRadiusM:1.2,binCount:20,reference:seed,shock:{minContrast:.2}}
  const run = blast.runBlast(seed.state,options)
  expect(JSON.stringify(seed.state)).toBe(before)
  expect(run.ok).toBe(true)
  expect(run.samples.length).toBe(2)
  expect(run.state.timeS).toBeCloseTo(.5,10)
  for (const s of run.samples) {
    // Energy is conserved by the pairwise-work scheme to rounding; momentum stays zero by symmetry of the lattice.
    expect(Math.abs(s.budget.relativeDrift)).toBeLessThan(1e-10)
    expect(s.budget.momentumNorm).toBeLessThan(1e-12)
    expect(s.budget.kineticOverDeposited).toBeGreaterThan(.05)
    expect(s.budget.kineticOverDeposited).toBeLessThan(.4)
    expect(s.shock.valid).toBe(true)
    // At this resolution the front is smeared over more than one spacing. A loose bound, not a convergence claim.
    expect(Math.abs(s.radiusRelativeError)).toBeLessThan(.2)
    expect(s.shock.widthM).toBeGreaterThan(seed.spacingM)
    expect(s.analytic.machNumber).toBeGreaterThan(10)
    for (const f of [s.error.density,s.error.pressure,s.error.velocity,s.error.specificEnergy]) expect(Number.isFinite(f.relativeL1)).toBe(true)
  }
  expect(run.samples[1].shock.radiusM).toBeGreaterThan(run.samples[0].shock.radiusM)
  expect(run.samples[1].steps).toBeGreaterThan(run.samples[0].steps)
  expect(run.sedovFit.xi0Estimate).toBeDefined()
  expect(Math.abs(run.sedovFit.xi0RelativeError as number)).toBeLessThan(.2)
  const inner = run.samples[1].profile.bins.filter(b => b.count >= 4 && b.outerM < .7*run.samples[1].shock.radiusM)
  expect(inner.some(b => b.radialVelocityMs > 0)).toBe(true)
},120000)

test('runs are deterministic and leave the input alone',() => {
  const seed = blast.seedSedovBlast(seedOptions), before = JSON.stringify(seed.state)
  const options = {problem,timesS:[.05,.1],maxStepS:.01,maxRadiusM:.6,binCount:8,reference:seed,shock:{minContrast:.05}}
  const a = blast.runBlast(seed.state,options), b = blast.runBlast(seed.state,options)
  expect(JSON.stringify(seed.state)).toBe(before)
  expect(a.ok).toBe(true)
  expect(b.state).toEqual(a.state)
  expect(b.samples.map(s => s.profile)).toEqual(a.samples.map(s => s.profile))
})

test('run reports a spent step budget and rejects bad schedules',() => {
  const seed = blast.seedSedovBlast(seedOptions)
  const base = {problem,timesS:[.1,.2],maxStepS:.01,maxRadiusM:.6,binCount:6,reference:seed}
  const out = blast.runBlast(seed.state,{...base,maxSteps:2})
  expect(out.ok).toBe(false)
  expect(out.reason).toBe('step budget exhausted')
  expect(out.samples.length).toBe(0)
  expect(Number.isNaN(out.freeFit.exponent)).toBe(true)
  for (const bad of [{timesS:[]},{timesS:[.2,.1]},{timesS:[0]},{maxStepS:0},{maxRadiusM:-1}]) {
    expect(() => blast.runBlast(seed.state,{...base,...bad})).toThrow(RangeError)
  }
})

test('convergence report states an order only when the data support one',() => {
  const h = [.4,.2,.1,.05]
  const second = blast.convergenceReport(h.map(spacingM => ({spacingM,error:3*spacingM**2})))
  expect(second.reliable).toBe(true)
  expect(second.monotone).toBe(true)
  expect(second.orders[0]).toBeNull()
  for (const o of second.orders.slice(1)) expect(o).toBeCloseTo(2,12)
  expect(second.fittedOrder).toBeCloseTo(2,12)
  const two = blast.convergenceReport(h.slice(0,2).map(spacingM => ({spacingM,error:spacingM})))
  expect(two.reliable).toBe(false)
  expect(two.reasons).toContain('fewer than three levels')
  const zig = blast.convergenceReport([{spacingM:.4,error:.1},{spacingM:.2,error:.2},{spacingM:.1,error:.05}])
  expect(zig.reliable).toBe(false)
  expect(zig.monotone).toBe(false)
  expect(zig.reasons).toContain('error does not decrease monotonically')
  const zero = blast.convergenceReport([{spacingM:.4,error:.1},{spacingM:.2,error:0},{spacingM:.1,error:0}])
  expect(zero.reliable).toBe(false)
  expect(zero.orders[1]).toBeNull()
  expect(blast.convergenceReport([{spacingM:.2,error:1},{spacingM:.4,error:.5},{spacingM:.8,error:.2}]).reasons).toContain('spacing does not decrease')
  expect(() => blast.convergenceReport([{spacingM:0,error:1}])).toThrow(RangeError)
  expect(() => blast.convergenceReport([{spacingM:1,error:-1}])).toThrow(RangeError)
  // Richardson: f(h) = f0 + C h^p recovers p and f0 exactly.
  const f = (x: number) => 5 + 2*x**1.5
  const r = blast.richardsonEstimate(f(.4),f(.2),f(.1),2)
  expect(r.order).toBeCloseTo(1.5,12)
  expect(r.limit).toBeCloseTo(5,12)
  expect(r.converging).toBe(true)
  const bad = blast.richardsonEstimate(1,2,1.5,2)
  expect(bad.converging).toBe(false)
  expect(Number.isNaN(bad.order)).toBe(true)
  expect(() => blast.richardsonEstimate(1,2,3,1)).toThrow(RangeError)
})

test('convergence study runs three resolutions and reports without claiming an order it did not see',() => {
  const study = blast.blastConvergenceStudy({
    ...problem,domainRadiusM:1.2,depositionRadiusM:.3,spacingsM:[.2,.15,.12],timeS:.4,maxStepS:.01,maxRadiusM:1.2,shock:{minContrast:.1}
  })
  expect(study.rows.length).toBe(3)
  expect(study.rows.map(r => r.spacingM)).toEqual([.2,.15,.12])
  expect(study.rows[2].particles).toBeGreaterThan(study.rows[0].particles)
  for (const r of study.rows) {
    expect(r.ok).toBe(true)
    expect(Number.isFinite(r.radiusError)).toBe(true)
    expect(Number.isFinite(r.densityError)).toBe(true)
    expect(Math.abs(r.relativeEnergyDrift)).toBeLessThan(1e-10)
  }
  expect(study.radius.levels.length).toBe(3)
  // Whatever the measured errors are, `reliable` must agree with the data it reports.
  for (const rep of [study.radius,study.density]) {
    const decreasing = rep.levels.every((l,i) => i === 0 || l.error < rep.levels[i - 1].error)
    expect(rep.monotone).toBe(decreasing)
    expect(rep.reliable).toBe(decreasing && rep.reasons.length === 0)
  }
  const failed = blast.blastConvergenceStudy({
    ...problem,domainRadiusM:1.2,depositionRadiusM:.3,spacingsM:[.2,.15],timeS:.4,maxStepS:.01,maxRadiusM:1.2,maxSteps:1
  })
  expect(failed.rows.length).toBe(1)
  expect(failed.rows[0].ok).toBe(false)
  expect(failed.radius.reliable).toBe(false)
},300000)
