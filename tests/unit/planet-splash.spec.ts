import {expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'

const width = 256, height = 128, radiusM = 127_000
const cell = (x: number, y: number) => y * width + x
const lon = (x: number) => -180 + (x + .5) * 360 / width
const lat = (y: number) => 90 - (y + .5) * 180 / height
const surface = (elevation: Float32Array) => createPlanetForces({
  width, height, radiusM, material: 'ocean', elevation, tuning: {gravity: 9.81},
})
const impact = (x: number, y: number) => ({
  kind: 'impact' as const, lon: lon(x), lat: lat(y), radiusDeg: 15_000 / radiusM * 180 / Math.PI, strength: 1,
})

test('excavation uses the water column before splashdown, including after reset', () => {
  // D = 30 km. Half the cutoff column gives half the excavation at this gravity.
  const strike = (depth: number) => {
    const f = surface(new Float32Array(width * height).fill(-depth))
    const volume = f.fluidVolume(), event = impact(128, 64)
    f.apply(event)
    const dug = -f.heightDelta[cell(128, 64)]
    if (depth > 0) {
      expect(Math.abs(f.fluidVolume() / volume - 1)).toBeLessThan(1e-12)
      expect(f.water[cell(128, 64)]).toBeLessThan(depth)
    }
    f.reset()
    f.apply(event)
    expect(f.heightDelta[cell(128, 64)]).toBe(-dug)
    return dug
  }
  const dry = strike(0)
  expect(dry).toBeGreaterThan(50)
  expect(strike(3750)).toBeCloseTo(.5 * dry, 3)
  expect(strike(8000)).toBeCloseTo(0, 6)
})

test('the initial splash cannot move water through a ridge, even across the date line', () => {
  const bed = new Float32Array(width * height).fill(-3000)
  // An isolated basin straddles 180°. Leave a dry barrier on each side.
  for (let y = 0; y < height; y++) {
    bed[cell(3, y)] = 4500
    bed[cell(245, y)] = 4500
  }
  const f = surface(bed), volume = f.fluidVolume()
  f.apply(impact(255, 64))
  expect(f.water[cell(0, 64)]).toBeLessThan(3000)
  expect(f.water[cell(0, 58)]).toBeGreaterThan(3000)
  let leaks = 0
  for (let y = 0; y < height; y++) for (let x = 3; x <= 245; x++) {
    const i = cell(x, y)
    if (f.water[i] !== Math.max(0, -bed[i])) leaks++
  }
  expect(leaks).toBe(0)
  expect(Math.abs(f.fluidVolume() / volume - 1)).toBeLessThan(1e-12)
})

test('an isolated wet cell with no outlet keeps its column and dry neighbours', () => {
  const bed = new Float32Array(width * height).fill(5000)
  bed[cell(40, 15)] = -2700
  const f = surface(bed)
  f.apply(impact(40, 15))
  expect(f.water[cell(40, 15)]).toBe(2700)
  expect(f.shoreline?.count).toBe(0)
})

test('splash displacement tapers outwards instead of emptying the entire cap', () => {
  const f = surface(new Float32Array(width * height).fill(-3000))
  f.apply(impact(128, 64))
  const h = Array.from({length: 5}, (_, x) => f.water[cell(128 + x, 64)])
  expect(h[0]).toBeCloseTo(0, 5)
  for (let i = 1; i < h.length; i++) expect(h[i]).toBeGreaterThan(h[i - 1])
  expect(h[4]).toBeGreaterThanOrEqual(3000)
})
