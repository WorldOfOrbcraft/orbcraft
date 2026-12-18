import {expect, test} from 'bun:test'
import {RAD} from '../../src/core/angles'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {materialModel} from '../../src/simulation/planetForces/materials'
import {ventFootprint} from '../../src/simulation/planetForces/ventFootprint'
import {createVents} from '../../src/simulation/planetForces/vents'

const g = createForceGrid(128, 64, 6371000)
const material = materialModel('ocean')

test('angular quadrature preserves the feed volume and thermal budget even at cell corners and poles', () => {
  // Independent 1D radial integration. Each thin round band has area
  // 2 pi R^2 sin(d) dd, independent of the latitude of the source.
  for (const radius of [.75 * g.dLon, 4, 12]) {
    const r = radius * RAD
    const count = 4096, step = .9 * r / count
    let expected = 0, released = 0
    for (let k = 0; k < count; k++) {
      const d = (k + .5) * step, u = d / r
      const volume = 2 * Math.PI * Math.sin(d) * step * (1 - u / .9) ** 2
      expected += volume
      released += volume * Math.exp(-((u / .3) ** 2))
    }
    for (const [lat, lon] of [[0, 0], [g.dLat / 2, g.dLon / 2], [-15.2, 180], [88, -179], [90, 70], [-90, 0]]) {
      let material = 0, thermal = 0
      const feed = ventFootprint(g, lat, lon, r, () => {})
      feed((i, z, hot) => {
        const area = g.meanCos[Math.floor(i / g.W)] * g.dLatR * g.dLon * RAD
        material += z * area
        thermal += z * hot * area
      })
      expect(Math.abs(material / expected - 1)).toBeLessThan(.006)
      expect(Math.abs(thermal / released - 1)).toBeLessThan(.01)
    }
  }
})

function cone(ceiling = 1e4) {
  const delta = new Float32Array(g.N)
  const vents = createVents(g, material, 10000, delta, (i, dz) => {delta[i] = Math.min(ceiling, delta[i] + dz)}, () => {})
  vents.erupt(g.dLat / 2, g.dLon / 2, 24 * RAD, 1)
  const summit = g.W * (g.H / 2 - 1) + g.W / 2
  return {delta, vents, summit}
}

test('the integrated material dose is independent of frame partition including the final partial frame', () => {
  for (const dt of [.01, .125, .17, .25]) {
    const {delta, vents, summit} = cone()
    const before = delta[summit]
    let total = 0
    for (let t = 0; t < 8.3; t += dt) total += vents.deposit(dt)?.[summit] ?? 0
    expect(vents.active).toBe(false)
    expect(vents.deposit(dt)).toBeUndefined()
    expect(Math.abs(total - .15 * 2500)).toBeLessThan(.01)
    expect(delta[summit] - before).toBeCloseTo(total, 4)
  }
})

test('an overflowing cone does not acquire new heat from material that is not retained', () => {
  const {delta, vents, summit} = cone(100)
  expect(delta[summit]).toBe(100)
  expect(vents.deposit(.2)?.[summit]).toBe(0)
})

const eruption = {kind: 'volcano', lon: 0, lat: 0, radiusDeg: 4, strength: 1} as const
function erupt(width: number, depth: number) {
  const f = createPlanetForces({width, height: width / 2, elevation: new Float32Array(width * width / 2).fill(depth)})
  f.apply(eruption)
  return f
}

test('fresh deposits feed a hot summit until the source is exhausted, followed by radiative cooling', () => {
  const f = erupt(128, 300)
  const heat = () => f.sample(0, 0)!.heat
  const start = heat()
  for (let i = 0; i < 30; i++) f.step(1 / 30)
  expect(heat()).toBeGreaterThan(start)
  expect(heat()).toBeGreaterThan(.8)
  expect(heat()).toBeLessThan(1)
  const peak = heat()
  for (let i = 0; i < 240; i++) f.step(1 / 30)
  expect(heat()).toBeLessThan(peak)
  const expired = heat()
  for (let i = 0; i < 40; i++) f.step(1 / 30)
  expect(heat()).toBeLessThan(expired)
})

test('the liquid mixed layer absorbs underwater deposits without exceeding boiling', () => {
  const f = erupt(128, -7000)
  let peak = 0
  for (let i = 0; i < 30; i++) {
    f.step(1 / 30)
    const v = f.sample(0, 0)!
    expect(v.water).toBeGreaterThan(10)
    peak = Math.max(peak, v.heat * f.heatScaleK + material.surfaceTempK)
  }
  expect(peak).toBeGreaterThan(material.surfaceTempK)
  expect(peak).toBeLessThanOrEqual(373.1501)
})

test('a narrow vent stays active across the date line and its checkpoint restores the whole dose', () => {
  const f = createPlanetForces({width: 128, height: 64, material: 'rock'})
  f.apply({...eruption, radiusDeg: .01, lon: 180})
  const step = () => {for (let i = 0; i < 15; i++) f.step(1 / 30)}
  step()
  expect(f.sample(-180, 0)!.heat).toBeGreaterThan(.5)
  expect(f.sample(-180, 0)).toEqual(f.sample(180, 0))
  const restore = f.checkpoint()
  step()
  const height = f.heightDelta.slice(), heat = f.heat.slice()
  for (let i = 0; i < 2; i++) {
    f.reset()
    restore()
    step()
    expect(f.heightDelta).toEqual(height)
    expect(f.heat).toEqual(heat)
  }
})
