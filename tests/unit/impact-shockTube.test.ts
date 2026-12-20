import {expect,test} from 'bun:test'
import {
  GHOST_CELLS,SHOCK_TUBE_BENCHMARKS,SI_REFERENCE_SCALE,assertGasState,benchmarkSolution,cellCentres,cflTimeStep,conservedTotals,
  convergenceStudy,createBenchmarkTube,createShockTube,createShockTubeFromFunction,eulerFlux,exactCellAverages,exactProfile,
  fillGhostCells,fitOrder,locateSteepestGradient,maxSignalSpeed,numericalFlux,profileErrors,runShockTube,sampleRiemann,scaleBenchmark,
  shockJump,shockTubeBenchmark,soundSpeed,solveRiemann,stateFields,stepShockTube,toConserved,toPrimitive,wavePositions
} from '../../src/physics/impact/shockTube'
import type {GasState,NumericalFluxScheme,ShockTubeBenchmark} from '../../src/physics/impact/shockTube'

const G = 1.4
const schemes: NumericalFluxScheme[] = ['rusanov','hll','hllc','godunov']
const close = (a: number, b: number, rel: number, abs = 0) => expect(Math.abs(a - b)).toBeLessThanOrEqual(abs + rel*Math.max(Math.abs(a),Math.abs(b)))
const velocityScale = Math.sqrt(SI_REFERENCE_SCALE.pressure/SI_REFERENCE_SCALE.density)
const sodSi = shockTubeBenchmark('sod')

// 1. benchmark catalogue

test('ten distinct benchmarks in SI with a stated wave pattern', () => {
  expect(SHOCK_TUBE_BENCHMARKS.length).toBe(10)
  expect(new Set(SHOCK_TUBE_BENCHMARKS.map(b => b.id)).size).toBe(10)
  expect(new Set(SHOCK_TUBE_BENCHMARKS.map(b => b.pattern)).size).toBe(10)
  const key = (b: ShockTubeBenchmark) => JSON.stringify([b.gamma,b.left,b.right,b.discontinuity])
  expect(new Set(SHOCK_TUBE_BENCHMARKS.map(key)).size).toBe(10)
  for (const b of SHOCK_TUBE_BENCHMARKS) {
    expect(() => assertGasState(b.left,b.gamma)).not.toThrow()
    expect(() => assertGasState(b.right,b.gamma)).not.toThrow()
    expect(b.length).toBe(SI_REFERENCE_SCALE.length)
    expect(b.endTime).toBeGreaterThan(0)
    expect(b.discontinuity).toBeGreaterThanOrEqual(0)
    expect(b.discontinuity).toBeLessThan(b.length)
    expect(Object.isFrozen(b)).toBe(true)
  }
  expect(sodSi.left.pressure).toBeCloseTo(101325,6)
  expect(sodSi.left.density).toBeCloseTo(1.2,12)
  expect(sodSi.right.pressure).toBeCloseTo(10132.5,6)
  expect(() => shockTubeBenchmark('nope' as never)).toThrow(RangeError)
})

test('scaling is an exact Euler similarity: waves and star state scale with density, pressure and length', () => {
  const scale = {density: 2.5, pressure: 7e5, length: 3}
  const a = benchmarkSolution(sodSi), b = scaleBenchmark(sodSi,scale)
  const sb = benchmarkSolution(b)
  const v = Math.sqrt(scale.pressure/scale.density)
  close(sb.pressure,a.pressure*scale.pressure,1e-12)
  close(sb.velocity,a.velocity*v,1e-12)
  close(sb.leftDensity,a.leftDensity*scale.density,1e-12)
  const wa = wavePositions(a,sodSi.discontinuity,sodSi.endTime), wb = wavePositions(sb,b.discontinuity,b.endTime)
  for (const k of ['leftHead','leftTail','contact','rightHead'] as const) close(wb[k],wa[k]*scale.length,1e-12)
  expect(() => scaleBenchmark(sodSi,{density: 0,pressure: 1,length: 1})).toThrow(RangeError)
})

test('shockJump gives the Rankine–Hugoniot state and a stationary shock is one exact stationary wave', () => {
  const pre: GasState = {density: 1.2,velocity: 600,pressure: 101325}
  const post = shockJump(pre,0,G)
  const f0 = eulerFlux(pre,G), f1 = eulerFlux(post,G)
  close(f0.mass,f1.mass,1e-12)
  close(f0.momentum,f1.momentum,1e-12)
  close(f0.energy,f1.energy,1e-12)
  expect(() => shockJump({density: 1,velocity: 100,pressure: 1e5},0,G)).toThrow(RangeError)
  const sol = benchmarkSolution(shockTubeBenchmark('stationary-shock'))
  expect(sol.leftWave.kind).toBe('shock')
  expect(Math.abs(sol.leftWave.head)).toBeLessThan(1e-6*velocityScale)
})

// 2. gas state

test('primitive and conserved variables round trip and the Euler flux matches a hand calculation', () => {
  const s: GasState = {density: 1.2,velocity: 100,pressure: 101325}
  const c = toConserved(s,G)
  close(c.energy,101325/.4 + .5*1.2*1e4,1e-14)
  const back = toPrimitive(c,G)
  close(back.density,s.density,1e-14)
  close(back.velocity,s.velocity,1e-14)
  close(back.pressure,s.pressure,1e-12)
  const f = eulerFlux(s,G)
  expect(f.mass).toBeCloseTo(120,10)
  expect(f.momentum).toBeCloseTo(113325,8)
  expect(f.energy).toBeCloseTo(36063750,4)
  close(soundSpeed(s,G),Math.sqrt(1.4*101325/1.2),1e-15)
  expect(toPrimitive({density: 0,momentum: 0,energy: 0},G)).toEqual({density: 0,velocity: 0,pressure: 0})
  expect(eulerFlux({density: 0,velocity: 0,pressure: 0},G)).toEqual({mass: 0,momentum: 0,energy: 0})
})

test('non-physical states and gas constants are rejected', () => {
  for (const bad of [{density: 0,velocity: 0,pressure: 1},{density: 1,velocity: 0,pressure: 0},{density: -1,velocity: 0,pressure: 1},
    {density: 1,velocity: NaN,pressure: 1},{density: Infinity,velocity: 0,pressure: 1}]) expect(() => assertGasState(bad,G)).toThrow(RangeError)
  for (const g of [1,.5,NaN,Infinity]) expect(() => assertGasState({density: 1,velocity: 0,pressure: 1},g)).toThrow(RangeError)
  const ok: GasState = {density: 1,velocity: 0,pressure: 1}
  expect(() => solveRiemann({...ok,pressure: 0},ok,G)).toThrow(RangeError)
  expect(() => createShockTube({gamma: G,left: ok,right: ok,length: 1,cells: 3,discontinuity: .5})).toThrow(RangeError)
  expect(() => createShockTube({gamma: G,left: ok,right: ok,length: 0,cells: 10,discontinuity: .5})).toThrow(RangeError)
})

// 3. exact Riemann solution

test('exact star states match the published dimensionless values', () => {
  const expected: [string,number,number][] = [
    ['sod',.30313,.92745],['two-rarefaction',.00189,0],['blast-left',460.894,19.5975],['blast-right',46.0950,-6.19633],
    ['shock-collision',1691.64,8.68975]
  ]
  for (const [id,p,u] of expected) {
    const sol = benchmarkSolution(shockTubeBenchmark(id as never))
    close(sol.pressure/SI_REFERENCE_SCALE.pressure,p,2e-4,2e-5)
    close(sol.velocity/velocityScale,u,2e-4,2e-5)
  }
  const sod = benchmarkSolution(sodSi)
  close(sod.leftDensity/SI_REFERENCE_SCALE.density,.42632,1e-4)
  close(sod.rightDensity/SI_REFERENCE_SCALE.density,.26557,1e-4)
  expect(sod.leftWave.kind).toBe('rarefaction')
  expect(sod.rightWave.kind).toBe('shock')
  expect(sod.iterations).toBeLessThan(20)
})

test('every non-vacuum solution satisfies Rankine–Hugoniot across shocks and isentropy across rarefactions', () => {
  for (const b of SHOCK_TUBE_BENCHMARKS) {
    const sol = benchmarkSolution(b)
    if (sol.vacuum) continue
    const g = b.gamma
    const sides = [
      {k: b.left,wave: sol.leftWave,rho: sol.leftDensity,sign: -1},
      {k: b.right,wave: sol.rightWave,rho: sol.rightDensity,sign: 1}
    ]
    for (const {k,wave,rho,sign} of sides) {
      const star: GasState = {density: rho,velocity: sol.velocity,pressure: sol.pressure}
      if (wave.kind === 'shock') {
        const uk = toConserved(k,g), us = toConserved(star,g), fk = eulerFlux(k,g), fs = eulerFlux(star,g)
        const s = wave.head
        const scale = Math.abs(fk.momentum) + Math.abs(fs.momentum)
        expect(Math.abs(fs.mass - fk.mass - s*(us.density - uk.density))).toBeLessThan(1e-9*scale/velocityScale*10 + 1e-9*Math.abs(fk.mass))
        close(fs.momentum - fk.momentum,s*(us.momentum - uk.momentum),1e-8,1e-9*scale)
        close(fs.energy - fk.energy,s*(us.energy - uk.energy),1e-8,1e-9*Math.abs(fk.energy) + 1e-9*Math.abs(fs.energy))
      } else {
        const entropyK = k.pressure/Math.pow(k.density,g), entropyS = star.pressure/Math.pow(star.density,g)
        close(entropyS,entropyK,1e-9)
        const invK = k.velocity - sign*2*soundSpeed(k,g)/(g - 1), invS = star.velocity - sign*2*soundSpeed(star,g)/(g - 1)
        close(invS,invK,1e-9,1e-9*velocityScale)
      }
    }
  }
})

test('symmetric collisions have a motionless contact and a stationary contact has no pressure or velocity jump', () => {
  const wall = benchmarkSolution(shockTubeBenchmark('wall-reflection'))
  expect(Math.abs(wall.velocity)).toBeLessThan(1e-9*velocityScale)
  expect(wall.leftWave.head).toBeCloseTo(-wall.rightWave.head,6)
  expect(wall.rightWave.kind).toBe('shock')
  const contact = shockTubeBenchmark('stationary-contact')
  const sol = benchmarkSolution(contact)
  close(sol.pressure,contact.left.pressure,1e-12)
  expect(Math.abs(sol.velocity)).toBeLessThan(1e-10*velocityScale)
  close(sol.leftDensity,contact.left.density,1e-9)
  close(sol.rightDensity,contact.right.density,1e-9)
  expect(sampleRiemann(sol,-1e-6).density).toBeCloseTo(contact.left.density,6)
  expect(sampleRiemann(sol,1e-6).density).toBeCloseTo(contact.right.density,6)
})

test('two receding rarefactions leave an exact vacuum; slower recession leaves none', () => {
  const b = shockTubeBenchmark('vacuum-generation')
  const sol = benchmarkSolution(b)
  expect(sol.vacuum).toBe(true)
  expect(sol.pressure).toBe(0)
  const a = soundSpeed(b.left,b.gamma)
  close(sol.leftWave.tail,b.left.velocity + 2*a/(b.gamma - 1),1e-14)
  close(sol.rightWave.tail,b.right.velocity - 2*a/(b.gamma - 1),1e-14)
  const mid = sampleRiemann(sol,.5*(sol.leftWave.tail + sol.rightWave.tail))
  expect(mid.region).toBe('vacuum')
  expect(mid.density).toBe(0)
  expect(sampleRiemann(sol,sol.leftWave.tail).density).toBeLessThan(1e-9*b.left.density)
  expect(sampleRiemann(sol,sol.leftWave.head - 1).region).toBe('left')
  expect(sampleRiemann(sol,sol.rightWave.head + 1).region).toBe('right')
  expect(benchmarkSolution(shockTubeBenchmark('two-rarefaction')).vacuum).toBe(false)
  expect(eulerFlux(mid,b.gamma)).toEqual({mass: 0,momentum: 0,energy: 0})
})

// 4. exact sampling

test('sampling walks the regions in order, is continuous across rarefaction edges and keeps p and u across the contact', () => {
  const sol = benchmarkSolution(sodSi)
  const order = [-1e4,-300,-100,0,300,800,1e4].map(xi => sampleRiemann(sol,xi).region)
  expect(order[0]).toBe('left')
  expect(order).toContain('left-fan')
  expect(order).toContain('left-star')
  expect(order).toContain('right-star')
  expect(order[order.length - 1]).toBe('right')
  const eps = 1e-7
  for (const edge of [sol.leftWave.head,sol.leftWave.tail]) {
    const a = sampleRiemann(sol,edge - eps), b = sampleRiemann(sol,edge + eps)
    close(a.density,b.density,1e-6)
    close(a.pressure,b.pressure,1e-6)
    close(a.velocity,b.velocity,1e-6,1e-6)
  }
  const l = sampleRiemann(sol,sol.velocity - eps), r = sampleRiemann(sol,sol.velocity + eps)
  close(l.pressure,r.pressure,1e-12)
  close(l.velocity,r.velocity,1e-12)
  expect(l.density).toBeGreaterThan(r.density)
  const shock = sol.rightWave.head
  expect(sampleRiemann(sol,shock - eps).region).toBe('right-star')
  expect(sampleRiemann(sol,shock + eps).region).toBe('right')
})

test('exactProfile is the initial step at t = 0 and a monotone shock-tube pattern later', () => {
  const sol = benchmarkSolution(sodSi)
  const x = Float64Array.from({length: 11},(_,i) => i/10)
  const p0 = exactProfile(sol,x,sodSi.discontinuity,0)
  expect(p0.pressure[4]).toBe(sodSi.left.pressure)
  expect(p0.pressure[5]).toBe(sodSi.right.pressure)
  const p = exactProfile(sol,x,sodSi.discontinuity,sodSi.endTime)
  for (let i = 1; i < x.length; i++) expect(p.density[i]).toBeLessThanOrEqual(p.density[i - 1] + 1e-12)
  expect(p.density[0]).toBe(sodSi.left.density)
  expect(p.density[10]).toBe(sodSi.right.density)
  expect(Array.from(x)).toEqual(Array.from({length: 11},(_,i) => i/10))
})

test('exactCellAverages conserves the integral of mass in the tube', () => {
  const sol = benchmarkSolution(sodSi)
  const n = 200
  const avg = exactCellAverages(sol,{cells: n,length: sodSi.length,discontinuity: sodSi.discontinuity,time: sodSi.endTime})
  const dx = sodSi.length/n
  let mass = 0
  for (let i = 0; i < n; i++) mass += avg.density[i]*dx
  const initial = sodSi.left.density*sodSi.discontinuity + sodSi.right.density*(sodSi.length - sodSi.discontinuity)
  close(mass,initial,2e-4)
  const step = exactCellAverages(sol,{cells: 10,length: 1,discontinuity: .55,time: 0})
  expect(step.density[5]).toBeCloseTo(.5*sodSi.left.density + .5*sodSi.right.density,12)
  expect(() => exactCellAverages(sol,{cells: 10,length: 1,discontinuity: .5,time: 1,subsamples: 0})).toThrow(RangeError)
})

// 5. wave positions

test('wave positions of Sod match the classic values and every wave stays inside the tube', () => {
  const w = wavePositions(benchmarkSolution(sodSi),sodSi.discontinuity,sodSi.endTime)
  close(w.leftHead,.26336,1e-4)
  close(w.leftTail,.48595,1e-4)
  close(w.contact,.68549,1e-4)
  close(w.rightHead,.85043,1e-4)
  expect(w.leftKind).toBe('rarefaction')
  expect(w.rightKind).toBe('shock')
  expect(w.rightHead).toBe(w.rightTail)
  for (const b of SHOCK_TUBE_BENCHMARKS) {
    const p = wavePositions(benchmarkSolution(b),b.discontinuity,b.endTime)
    const lo = b.leftBoundary === 'reflective' ? 0 : 0, hi = b.length
    for (const x of [p.rightHead,p.rightTail,p.contact]) { expect(x).toBeGreaterThanOrEqual(lo); expect(x).toBeLessThanOrEqual(hi) }
    if (b.leftBoundary !== 'reflective') for (const x of [p.leftHead,p.leftTail]) { expect(x).toBeGreaterThanOrEqual(lo); expect(x).toBeLessThanOrEqual(hi) }
  }
})

test('the numerical shock and contact sit at the exact positions within a few cells', () => {
  const sol = benchmarkSolution(sodSi)
  const w = wavePositions(sol,sodSi.discontinuity,sodSi.endTime)
  const run = runShockTube(createBenchmarkTube(sodSi,400),{endTime: sodSi.endTime})
  expect(run.ok).toBe(true)
  const dx = run.state.dx
  expect(Math.abs(locateSteepestGradient(run.state,'pressure',.6,1) - w.rightHead)).toBeLessThanOrEqual(2*dx)
  expect(Math.abs(locateSteepestGradient(run.state,'density',w.contact - .05,w.contact + .05) - w.contact)).toBeLessThanOrEqual(4*dx)
  expect(locateSteepestGradient(run.state,'density',5,6)).toBeNaN()
})

// 6. numerical flux

test('all fluxes are consistent: F(U, U) = F(U), and mirroring flips mass and energy flux only', () => {
  const states: GasState[] = [
    {density: 1.2,velocity: 0,pressure: 101325},{density: 1.2,velocity: 250,pressure: 101325},
    {density: 3,velocity: -900,pressure: 2e5},{density: .1,velocity: 40,pressure: 500}
  ]
  for (const scheme of schemes) for (const s of states) {
    const f = numericalFlux(scheme,s,s,G), e = eulerFlux(s,G)
    close(f.mass,e.mass,1e-12,1e-9)
    close(f.momentum,e.momentum,1e-12,1e-9)
    close(f.energy,e.energy,1e-12,1e-6)
  }
  const a = states[1], b = states[3]
  const mirror = (s: GasState): GasState => ({...s,velocity: -s.velocity})
  for (const scheme of schemes) {
    const f = numericalFlux(scheme,a,b,G), m = numericalFlux(scheme,mirror(b),mirror(a),G)
    close(m.mass,-f.mass,1e-9,1e-6)
    close(m.momentum,f.momentum,1e-9,1e-6)
    close(m.energy,-f.energy,1e-9,1e-3)
  }
})

test('supersonic flow is upwinded by HLL, HLLC and the exact flux, and only HLLC and Godunov keep a contact', () => {
  const left: GasState = {density: 2,velocity: 900,pressure: 2e5}, right: GasState = {density: .5,velocity: 800,pressure: 5e4}
  for (const scheme of ['hll','hllc','godunov'] as const) {
    const f = numericalFlux(scheme,left,right,G), e = eulerFlux(left,G)
    close(f.mass,e.mass,1e-9)
    close(f.momentum,e.momentum,1e-9)
    close(f.energy,e.energy,1e-9)
  }
  const a: GasState = {density: 1.4,velocity: 0,pressure: 1e5}, b: GasState = {density: 1,velocity: 0,pressure: 1e5}
  for (const scheme of ['hllc','godunov'] as const) {
    const f = numericalFlux(scheme,a,b,G)
    expect(Math.abs(f.mass)).toBeLessThan(1e-9)
    close(f.momentum,1e5,1e-12)
    expect(Math.abs(f.energy)).toBeLessThan(1e-3)
  }
  for (const scheme of ['rusanov','hll'] as const) expect(Math.abs(numericalFlux(scheme,a,b,G).mass)).toBeGreaterThan(1)
})

test('the exact Godunov flux is the Euler flux of the sampled state at x/t = 0, including a vacuum', () => {
  const a: GasState = {density: 1,velocity: -3000,pressure: 4e4}, b: GasState = {density: 1,velocity: 3000,pressure: 4e4}
  expect(solveRiemann(a,b,G).vacuum).toBe(true)
  expect(numericalFlux('godunov',a,b,G)).toEqual({mass: 0,momentum: 0,energy: 0})
  const l = sodSi.left, r = sodSi.right
  const direct = eulerFlux(sampleRiemann(solveRiemann(l,r,G),0),G)
  expect(numericalFlux('godunov',l,r,G)).toEqual(direct)
})

// 7. CFL

test('the CFL step is cfl·dx / max(|u| + a) and is shortened to the remaining time', () => {
  const tube = createBenchmarkTube(sodSi,100)
  const a = soundSpeed(sodSi.left,G)
  close(maxSignalSpeed(tube),a,1e-14)
  const full = cflTimeStep(tube,.5)
  close(full.dt,.5*tube.dx/a,1e-14)
  expect(full.limit).toBe('cfl')
  expect(cflTimeStep(tube,.5,full.dt/2)).toEqual({dt: full.dt/2,maxSpeed: full.maxSpeed,limit: 'remaining'})
  expect(cflTimeStep(tube).dt).toBe(full.dt)
  for (const bad of [0,-.1,1.01,NaN]) expect(() => cflTimeStep(tube,bad)).toThrow(RangeError)
  const moving = createShockTubeFromFunction(G,0,1,10,() => ({density: 1.2,velocity: 500,pressure: 101325}))
  close(maxSignalSpeed(moving),500 + soundSpeed({density: 1.2,velocity: 0,pressure: 101325},G),1e-14)
})

test('a step far above the CFL limit is rejected as non-physical, a step at the limit is not', () => {
  const tube = createBenchmarkTube(sodSi,100)
  const dt = cflTimeStep(tube,1).dt
  expect(() => stepShockTube(tube,dt,{order: 1,scheme: 'hllc'})).not.toThrow()
  expect(() => stepShockTube(tube,10*dt,{order: 1,scheme: 'rusanov'})).toThrow(RangeError)
  expect(() => stepShockTube(tube,0)).toThrow(RangeError)
  expect(() => stepShockTube(tube,NaN)).toThrow(RangeError)
})

// 8. boundaries

test('ghost cells implement transmissive, reflective and periodic ends without touching the input', () => {
  const state = {
    gamma: G,xMin: 0,dx: 1,time: 0,density: Float64Array.of(1,2,3,4),momentum: Float64Array.of(10,20,30,40),energy: Float64Array.of(5,6,7,8)
  }
  const before = JSON.stringify([state.density,state.momentum,state.energy])
  const t = fillGhostCells(state,'transmissive','transmissive')
  expect(Array.from(t.density)).toEqual([1,1,1,2,3,4,4,4])
  expect(Array.from(t.momentum)).toEqual([10,10,10,20,30,40,40,40])
  const r = fillGhostCells(state,'reflective','reflective')
  expect(Array.from(r.density)).toEqual([2,1,1,2,3,4,4,3])
  expect(Array.from(r.momentum)).toEqual([-20,-10,10,20,30,40,-40,-30])
  expect(Array.from(r.energy)).toEqual([6,5,5,6,7,8,8,7])
  const p = fillGhostCells(state,'periodic','periodic')
  expect(Array.from(p.density)).toEqual([3,4,1,2,3,4,1,2])
  expect(Array.from(p.momentum)).toEqual([30,40,10,20,30,40,10,20])
  const mixed = fillGhostCells(state,'reflective','transmissive',1)
  expect(Array.from(mixed.density)).toEqual([1,1,2,3,4,4])
  expect(Array.from(mixed.momentum)).toEqual([-10,10,20,30,40,40])
  expect(JSON.stringify([state.density,state.momentum,state.energy])).toBe(before)
  expect(GHOST_CELLS).toBe(2)
  expect(() => fillGhostCells(state,'periodic','transmissive')).toThrow(RangeError)
  expect(() => fillGhostCells(state,'transmissive','transmissive',5)).toThrow(RangeError)
  expect(() => fillGhostCells(state,'transmissive','transmissive',0)).toThrow(RangeError)
})

test('a closed box with two rigid walls conserves mass and energy exactly and pushes on the walls', () => {
  const tube = createBenchmarkTube(sodSi,100)
  const run = runShockTube(tube,{endTime: 2e-3,leftBoundary: 'reflective',rightBoundary: 'reflective'})
  expect(run.ok).toBe(true)
  close(run.finalTotals.mass,run.initialTotals.mass,1e-13)
  close(run.finalTotals.energy,run.initialTotals.energy,1e-13)
  expect(run.initialTotals.momentum).toBe(0)
  expect(Math.abs(run.finalTotals.momentum)).toBeGreaterThan(1)
  expect(Math.abs(run.conservationError.momentum)).toBeLessThan(1e-12*Math.abs(run.finalTotals.momentum) + 1e-10)
  expect(run.netInflow.mass).toBeCloseTo(0,10)
})

test('a periodic tube carries a smooth density wave once around and conserves everything', () => {
  const L = 1, u0 = 100, make = (n: number) => createShockTubeFromFunction(G,0,L,n,x => ({
    density: 1.2*(1 + .2*Math.sin(2*Math.PI*x/L)),velocity: u0,pressure: 101325
  }))
  const dx: number[] = [], second: number[] = [], first: number[] = []
  for (const n of [40,80,160]) {
    const start = make(n)
    for (const order of [1,2] as const) {
      const run = runShockTube(start,{order,limiter: 'vanleer',scheme: 'hllc',endTime: L/u0,leftBoundary: 'periodic',rightBoundary: 'periodic'})
      expect(run.ok).toBe(true)
      expect(run.netInflow).toEqual({mass: 0,momentum: 0,energy: 0})
      close(run.finalTotals.mass,run.initialTotals.mass,1e-14)
      close(run.finalTotals.energy,run.initialTotals.energy,1e-13)
      const e = profileErrors(run.state.density,start.density,start.dx).l1
      if (order === 2) second.push(e)
      else first.push(e)
    }
    dx.push(start.dx)
  }
  for (let i = 0; i < 3; i++) expect(second[i]).toBeLessThan(.5*first[i])
  expect(fitOrder(dx,first)).toBeGreaterThan(.8)
  expect(fitOrder(dx,second)).toBeGreaterThan(1.6)
  expect(second[2]).toBeLessThan(second[0])
})

test('boundary-flux accounting is exact for an inflowing stream: the net inflow is the supplied flux times time', () => {
  const state: GasState = {density: 1.2,velocity: 80,pressure: 101325}
  const tube = createShockTubeFromFunction(G,0,1,50,() => state)
  const run = runShockTube(tube,{endTime: 1e-3,order: 2})
  const f = eulerFlux(state,G)
  expect(run.ok).toBe(true)
  expect(Math.abs(run.netInflow.mass)).toBeLessThan(1e-12)
  expect(Math.abs(run.conservationError.energy)).toBeLessThan(1e-9)
  const step = stepShockTube(tube,1e-4,{order: 2})
  close(step.boundaryFlux.left.mass,f.mass*1e-4,1e-12)
  close(step.boundaryFlux.right.momentum,f.momentum*1e-4,1e-12)
  close(step.boundaryFlux.left.energy,f.energy*1e-4,1e-12)
})

// 9. finite-volume conservation and positivity across the catalogue

test('every benchmark runs conservatively and positively with the four fluxes and both orders', () => {
  for (const b of SHOCK_TUBE_BENCHMARKS) for (const scheme of schemes) for (const order of [1,2] as const) {
    if (scheme === 'godunov' && order === 2 && b.id !== 'sod') continue
    const run = runShockTube(createBenchmarkTube(b,80),{
      scheme,order,endTime: b.endTime,leftBoundary: b.leftBoundary,rightBoundary: b.rightBoundary
    })
    expect(run.ok).toBe(true)
    expect(run.state.time).toBe(b.endTime)
    const f = stateFields(run.state)
    expect(Math.min(...f.density)).toBeGreaterThan(0)
    expect(Math.min(...f.pressure)).toBeGreaterThan(0)
    const t = run.finalTotals, e = run.conservationError
    expect(Math.abs(e.mass)).toBeLessThan(1e-12*(Math.abs(t.mass) + 1e-300))
    expect(Math.abs(e.energy)).toBeLessThan(1e-12*Math.abs(t.energy))
    expect(Math.abs(e.momentum)).toBeLessThan(1e-11*(Math.abs(t.momentum) + Math.abs(run.initialTotals.momentum)) + 1e-9*Math.abs(t.mass)*velocityScale*1e-3)
  }
})

test('second-order HLLC tracks the exact solution on every benchmark, better than at lower resolution and than first order', () => {
  for (const b of SHOCK_TUBE_BENCHMARKS) {
    const two = convergenceStudy({benchmark: b,cells: [100,400],scheme: 'hllc',order: 2})
    const one = convergenceStudy({benchmark: b,cells: [400],scheme: 'hllc',order: 1})
    expect(two.ok).toBe(true)
    expect(one.ok).toBe(true)
    expect(two.rows[1].error.relativeL1).toBeLessThanOrEqual(two.rows[0].error.relativeL1 + 1e-12)
    expect(two.rows[1].error.relativeL1).toBeLessThanOrEqual(one.rows[0].error.relativeL1 + 1e-12)
    expect(two.rows[1].error.relativeL1).toBeLessThan(.08)
  }
})

test('the stationary shock and the stationary contact are held to rounding by HLLC and move under Rusanov', () => {
  const contact = shockTubeBenchmark('stationary-contact')
  const hllc = convergenceStudy({benchmark: contact,cells: [100],scheme: 'hllc',order: 2})
  expect(hllc.rows[0].error.relativeL1).toBeLessThan(1e-12)
  expect(convergenceStudy({benchmark: contact,cells: [100],scheme: 'rusanov',order: 1}).rows[0].error.relativeL1).toBeGreaterThan(1e-3)
  const shock = shockTubeBenchmark('stationary-shock')
  const s = convergenceStudy({benchmark: shock,cells: [100],scheme: 'hllc',order: 2,field: 'pressure'})
  expect(s.rows[0].error.relativeL1).toBeLessThan(.01)
})

test('a tube mirrored in space gives the mirrored answer', () => {
  const mirror = (s: GasState): GasState => ({...s,velocity: -s.velocity})
  const m: ShockTubeBenchmark = {...sodSi,left: mirror(sodSi.right),right: mirror(sodSi.left)}
  const a = runShockTube(createBenchmarkTube(sodSi,100),{endTime: sodSi.endTime}), b = runShockTube(createBenchmarkTube(m,100),{endTime: sodSi.endTime})
  const fa = stateFields(a.state), fb = stateFields(b.state)
  for (let i = 0; i < 100; i++) {
    close(fa.density[i],fb.density[99 - i],1e-12)
    close(fa.pressure[i],fb.pressure[99 - i],1e-12)
    close(fa.velocity[i],-fb.velocity[99 - i],1e-9,1e-9*velocityScale)
  }
})

test('runs are deterministic, do not mutate the input and report an exhausted step budget', () => {
  const tube = createBenchmarkTube(sodSi,60)
  const snapshot = JSON.stringify([Array.from(tube.density),Array.from(tube.momentum),Array.from(tube.energy),tube.time])
  const a = runShockTube(tube,{endTime: sodSi.endTime}), b = runShockTube(tube,{endTime: sodSi.endTime})
  expect(Array.from(a.state.density)).toEqual(Array.from(b.state.density))
  expect(Array.from(a.state.energy)).toEqual(Array.from(b.state.energy))
  expect(JSON.stringify([Array.from(tube.density),Array.from(tube.momentum),Array.from(tube.energy),tube.time])).toBe(snapshot)
  const cut = runShockTube(tube,{endTime: sodSi.endTime,maxSteps: 3})
  expect(cut.ok).toBe(false)
  expect(cut.reason).toBe('step budget exhausted')
  expect(cut.steps).toBe(3)
  expect(cut.state.time).toBeLessThan(sodSi.endTime)
  expect(Math.min(...stateFields(cut.state).pressure)).toBeGreaterThan(0)
  expect(runShockTube(tube,{endTime: 0}).steps).toBe(0)
  expect(() => runShockTube(tube,{endTime: -1})).toThrow(RangeError)
})

test('createShockTube averages a cut cell exactly and cell centres are uniform', () => {
  const tube = createShockTube({gamma: G,left: sodSi.left,right: sodSi.right,length: 1,cells: 10,discontinuity: .55})
  const l = toConserved(sodSi.left,G), r = toConserved(sodSi.right,G)
  expect(tube.density[4]).toBe(l.density)
  expect(tube.density[6]).toBe(r.density)
  close(tube.density[5],.5*l.density + .5*r.density,1e-14)
  close(tube.energy[5],.5*l.energy + .5*r.energy,1e-14)
  const x = cellCentres(tube)
  expect(x[0]).toBeCloseTo(.05,14)
  expect(x[9]).toBeCloseTo(.95,14)
  const t = conservedTotals(tube)
  close(t.mass,l.density*.55 + r.density*.45,1e-14)
  const offset = createShockTube({gamma: G,left: sodSi.left,right: sodSi.right,length: 1,cells: 10,discontinuity: .5,xMin: -3})
  expect(cellCentres(offset)[0]).toBeCloseTo(-2.95,12)
  expect(offset.density[4]).toBe(l.density)
})

// 10. error norms and convergence

test('profile error norms and the order fit are exact on constructed data', () => {
  const e = profileErrors([1,2,3,4],[1,1,1,1],.5)
  expect(e.l1).toBeCloseTo(3,14)
  expect(e.l2).toBeCloseTo(Math.sqrt(.5*(0 + 1 + 4 + 9)),14)
  expect(e.linf).toBe(3)
  expect(e.relativeL1).toBeCloseTo(6/4,14)
  expect(() => profileErrors([1],[1,2],1)).toThrow(RangeError)
  expect(fitOrder([.1,.05,.025],[1e-2,2.5e-3,6.25e-4])).toBeCloseTo(2,12)
  expect(fitOrder([.1],[1])).toBeNaN()
  expect(fitOrder([.1,.05],[0,0])).toBeNaN()
})

test('Sod error falls with resolution at the observed order of a discontinuous problem, faster for second order', () => {
  const cells = [100,200,400,800]
  const first = convergenceStudy({benchmark: sodSi,cells,scheme: 'hllc',order: 1})
  const second = convergenceStudy({benchmark: sodSi,cells,scheme: 'hllc',order: 2})
  expect(first.ok && second.ok).toBe(true)
  for (const s of [first,second]) {
    for (let i = 1; i < cells.length; i++) {
      expect(s.rows[i].error.l1).toBeLessThan(s.rows[i - 1].error.l1)
      expect(s.rows[i].order).not.toBeNull()
    }
    expect(s.rows[0].order).toBeNull()
  }
  expect(first.fittedOrder).toBeGreaterThan(.5)
  expect(first.fittedOrder).toBeLessThan(.8)
  expect(second.fittedOrder).toBeGreaterThan(.75)
  expect(second.fittedOrder).toBeLessThan(1.05)
  for (let i = 0; i < cells.length; i++) expect(second.rows[i].error.l1).toBeLessThan(first.rows[i].error.l1)
  const l = second.rows[3].error
  expect(l.linf).toBeGreaterThanOrEqual(l.l1/sodSi.length)
  expect(l.relativeL1).toBeLessThan(.006)
})

test('the limiters, the Godunov flux and other fields converge as well, and a failing run is reported', () => {
  const vl = convergenceStudy({benchmark: sodSi,cells: [100,200,400],limiter: 'vanleer'})
  const mm = convergenceStudy({benchmark: sodSi,cells: [100,200,400],limiter: 'minmod'})
  expect(vl.rows[2].error.l1).toBeLessThan(vl.rows[0].error.l1)
  expect(vl.rows[2].error.relativeL1).toBeLessThan(mm.rows[2].error.relativeL1*1.5)
  const god = convergenceStudy({benchmark: sodSi,cells: [50,100,200],scheme: 'godunov'})
  expect(god.ok).toBe(true)
  expect(god.fittedOrder).toBeGreaterThan(.6)
  for (const field of ['pressure','velocity'] as const) {
    const s = convergenceStudy({benchmark: sodSi,cells: [100,200,400],field})
    expect(s.field).toBe(field)
    expect(s.rows[2].error.l1).toBeLessThan(s.rows[0].error.l1)
  }
  expect(() => convergenceStudy({benchmark: sodSi,cells: [100,3,200]})).toThrow(RangeError)
  const cut = convergenceStudy({benchmark: sodSi,cells: [100],maxSteps: 3})
  expect(cut.ok).toBe(false)
  expect(cut.rows.length).toBe(0)
  expect(cut.reason).toContain('step budget exhausted')
  expect(() => convergenceStudy({benchmark: sodSi,cells: [100],cfl: 2})).toThrow(RangeError)
})
