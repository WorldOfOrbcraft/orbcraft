import {expect, test} from 'bun:test'
import {AdaptiveKerrRadiation3D} from '../../src/physics/relativity/adaptiveRadiation'
import {cartesianKerrSchildMetric, minkowski3DMetric} from '../../src/physics/relativity/kerrFluidMetric'

const periodic = [true, true, true] as const
const unitBox = {lower: [0, 0, 0], upper: [1, 1, 1]} as const
const wave = (x: number) => 2 + 0.5 * Math.sin(2 * Math.PI * x)
const beam = (x: number) => ({E: wave(x), fx: wave(x), fy: 0, fz: 0})

test('leaf budget rejects explosive initial grids and rolls back partial refinement',()=>{
  const opts={...unitBox,metric:minkowski3DMetric(),initial:beam,maxCells:15}
  expect(()=>new AdaptiveKerrRadiation3D({...opts,minLevel:20})).toThrow('maxCells')
  expect(()=>new AdaptiveKerrRadiation3D({...opts,refineInitial:()=>true})).toThrow('maxCells')
  const sim=new AdaptiveKerrRadiation3D({...opts,minLevel:1})
  const before=sim.cells()
  expect(()=>sim.adapt(()=>'refine')).toThrow('maxCells')
  expect(sim.cells()).toEqual(before)
  sim.step()
  expect(Math.abs(sim.energyBudget().residual)).toBeLessThan(1e-12)
})

test('mixed-level periodic faces preserve a constant state, including across a periodic seam', () => {
  const initial = {E: 2, fx: 0.1, fy: 0.2, fz: -0.3}
  const sim = new AdaptiveKerrRadiation3D({...unitBox, metric: minkowski3DMetric(), periodic,
    minLevel: 1, maxLevel: 4, initial: () => initial,
    refineInitial: (center, level) => center.every(x => x < 2 ** -level)})
  expect(new Set(sim.cells().map(c => c.level)).size).toBe(4)
  sim.step()
  for (const {radiation} of sim.cells()) {
    expect(radiation.eK).toBeCloseTo(initial.E, 13)
    expect(radiation.fx).toBeCloseTo(initial.fx, 13)
    expect(radiation.fy).toBeCloseTo(initial.fy, 13)
    expect(radiation.fz).toBeCloseTo(initial.fz, 13)
  }
})

test('dynamic gradient refinement and sibling restriction conserve every flat-space moment', () => {
  const sim = new AdaptiveKerrRadiation3D({...unitBox, metric: minkowski3DMetric(), periodic,
    minLevel: 2, maxLevel: 4, initial: beam})
  const baseline = sim.integratedRadiation()
  expect(sim.adaptEnergy(0.2, 0.05).refined).toBeGreaterThan(0)
  for (let i = 0; i < 6; i++) sim.step()
  expect(sim.adapt(() => 'coarsen').coarsened).toBeGreaterThan(0)
  expect(sim.cellCount).toBe(64)
  for (const [name, value] of Object.entries(sim.integratedRadiation())) {
    expect(value).toBeCloseTo(baseline[name as keyof typeof baseline], 12)
  }
})

test('regridding updates the CFL bound and requires a complete marked sibling group', () => {
  const sim = new AdaptiveKerrRadiation3D({...unitBox, metric: minkowski3DMetric(), periodic,
    initial: beam, maxLevel: 1})
  const originalStep = sim.stableStep()
  expect(sim.adapt(() => 'refine').refined).toBe(1)
  expect(sim.stableStep()).toBeCloseTo(originalStep / 2, 14)
  expect(() => sim.step(originalStep)).toThrow('CFL')
  expect(sim.time).toBe(0)
  expect(sim.adapt(({index}) => index.some(i => i !== 0) ? 'coarsen' : 'keep').coarsened).toBe(0)
  expect(sim.cellCount).toBe(8)
  expect(sim.adapt(() => 'coarsen').coarsened).toBe(1)
  expect(sim.cellCount).toBe(1)
})

test('stationary Kerr Killing energy accounts for flux across open boundaries and regrids', () => {
  const sim = new AdaptiveKerrRadiation3D({
    lower: [6, 1, 1], upper: [9, 4, 4], metric: cartesianKerrSchildMetric(1, 0.3),
    minLevel: 1, maxLevel: 3, initial: x => ({E: x, fx: 0.8, fy: 0, fz: 0}),
  })
  expect(sim.adapt(cell => cell.center[0] < 8 ? 'refine' : 'keep').refined).toBe(4)
  for (let i = 0; i < 6; i++) sim.step()
  expect(sim.adapt(() => 'coarsen').coarsened).toBe(4)
  expect(Math.abs(sim.energyBudget().netOutward)).toBeGreaterThan(0.01)
  expect(sim.energyBudget().residual).toBeCloseTo(0, 11)
})

test('translated streaming wave converges on successively finer mixed-level meshes', () => {
  const error = (minLevel: number) => {
    const sim = new AdaptiveKerrRadiation3D({...unitBox, metric: minkowski3DMetric(), periodic,
      minLevel, maxLevel: minLevel + 1, initial: beam,
      refineInitial: ([x]) => x < 0.5})
    const end = 0.12
    while (sim.time < end) sim.step(Math.min(end - sim.time, sim.stableStep()))
    return sim.cells().reduce((sum, cell) => sum + cell.coordinateVolume *
      Math.abs(cell.radiation.eK - wave(cell.center[0] - end)), 0)
  }
  const coarse = error(2), fine = error(3)
  expect(fine).toBeLessThan(0.8 * coarse)
})
