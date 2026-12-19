import {expect, test} from 'bun:test'
import {batch} from '../../src/native/compute'
import {exp} from '../../src/native/libm'
import {climateKernel, type ClimateInput} from '../../src/native/climate'
import climateBinary from '../../src/native/climateBinary'
import {geometryKernel} from '../../src/native/geometry'
import geometryBinary from '../../src/native/geometryBinary'
import {gridKernel, priorityFlood} from '../../src/native/grid'
import gridBinary from '../../src/native/gridBinary'
import {sphereGridGeometry} from '../../src/core/sphereGrid'
import {valueNoiseHeight, valueNoiseTerrain} from '../../src/terrain/valueNoise'

// 0.42: the faster kernel ports (snapping, priority flood, value noise) and the climate port, each against its crate
// on random inputs, signed zeros, NaN and ±∞ included. tests/unit/native-ports-0410 keeps comparing the 0.41 cases.
let seed = 4202
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const sameBits = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

test('exp is the climate kernel\'s: within an ulp of the engine\'s, and its special cases', () => {
  for (let k = 0; k < 50000; k++) {
    const x = (random() - .5) * [2, 60, 1500, 1e-6][k % 4]
    const e = Math.exp(x), mine = exp(x)
    expect(Object.is(mine, e) || Math.abs(mine - e) <= Math.abs(e) * 2 ** -52 + 5e-324).toBe(true)
  }
  for (const x of [0, -0, 1, -1, Infinity, -Infinity, 709.78, 709.79, -708.39, -745.1, -745.2, 2 ** -30, -(2 ** -30)])
    expect(Object.is(exp(x), Math.exp(x)) || Math.abs(exp(x) - Math.exp(x)) <= Math.abs(Math.exp(x)) * 2 ** -52 + 5e-324).toBe(true)
  expect(exp(NaN)).toBeNaN()
})

// --- climate.rs ---
const climateRun = batch(climateBinary)
function crateClimate(c: ClimateInput) {
  const fields: ArrayLike<number>[] = [[c.width, c.height, c.columns, c.periods, c.sea, c.edge, c.recharge, c.rainout, c.gain, c.loss, c.continental, c.ocean,
    c.landFactor, c.lapse], c.wind, c.east, c.zonal, c.mean, c.rain, c.land, c.elevation, c.coast]
  return climateRun(0, fields.reduce((l, a) => l + a.length, 0), data => {
    let offset = 0
    for (const a of fields) {data.set(a, offset); offset += a.length}
  })
}

test('the climate pass gives the climate kernel\'s output on random fields', () => {
  const failures: string[] = []
  let dry = 0, wet = 0
  for (let round = 0; round < 300; round++) {
    const w = 2 + Math.floor(random() * 30), h = 1 + Math.floor(random() * 12), n = w * h, wraps = round % 3 !== 2
    const c = wraps ? w - 1 : w, periods = 1 + Math.floor(random() * 13)
    const special = () => [0, -0, NaN, Infinity, -Infinity][Math.floor(random() * 5)]
    const pick = (scale: number, offset = 0) => random() < .03 ? special() : offset + (random() - .5) * scale
    const land = Float64Array.from({length: n}, () => random() < [.5, .95, .05][round % 3] ? 1 : 0)
    const input: ClimateInput = {width: w, height: h, columns: c, periods, sea: round % 7 ? pick(200) : -0, edge: random(), recharge: 1 + random() * 1000,
      rainout: 1 + random() * 8000, gain: random() * 3, loss: random(), continental: 1 + random() * 2000, ocean: random(), landFactor: random() * 1.5,
      lapse: random() * .01,
      wind: Float64Array.from({length: h}, () => random() < .5 ? 1 : -1), east: Float64Array.from({length: h}, () => random() < .05 ? special() : random() * 120000),
      zonal: Float64Array.from({length: h * periods}, () => pick(80)), mean: Float64Array.from({length: h}, () => pick(60)),
      rain: Float64Array.from({length: h * periods}, () => random() * 300), land,
      elevation: Float64Array.from({length: n}, () => pick(8000, 1000)), coast: Float64Array.from({length: n}, () => random() < .05 ? special() : random() * 3000)}
    for (const v of land) v ? dry++ : wet++
    const crate = crateClimate(input), m = n * periods
    const t = new Float64Array(m), r = new Float64Array(m), mt = new Float64Array(n), ap = new Float64Array(n)
    climateKernel(input, t, r, mt, ap)
    if (!sameBits(t, crate.subarray(0, m)) || !sameBits(r, crate.subarray(m, 2 * m)) || !sameBits(mt, crate.subarray(2 * m, 2 * m + n)) || !sameBits(ap, crate.subarray(2 * m + n)))
      failures.push(`round ${round}`)
    // Written into f32 fields as illustrativeClimate does: the crate's doubles rounded once.
    const t32 = new Float32Array(m), r32 = new Float32Array(m), mt32 = new Float32Array(n), ap32 = new Float32Array(n)
    climateKernel(input, t32, r32, mt32, ap32)
    if (!sameBits(t32, new Float32Array(crate.subarray(0, m))) || !sameBits(mt32, new Float32Array(crate.subarray(2 * m, 2 * m + n))) ||
        !sameBits(r32, new Float32Array(crate.subarray(m, 2 * m))) || !sameBits(ap32, new Float32Array(crate.subarray(2 * m + n)))) failures.push(`f32 round ${round}`)
  }
  expect(failures).toEqual([])
  expect(Math.min(dry, wet)).toBeGreaterThan(1000)
})

// --- geometry.rs op 0: neighbours skipped by the fractional position, exact matches, kept scratch arrays ---
const geometryRun = batch(geometryBinary)
test('snapping gives the kernel\'s output next to cell edges, on duplicates and across calls of every size', () => {
  const failures: string[] = []
  for (let round = 0; round < 240; round++) {
    const tol = [1e-3, .05, 1, 7.5, 2 ** -470, 1e150][round % 6], cell = 4 * tol, count = 1 + Math.floor(random() * [40, 400, 3000][round % 3])
    const points = new Float64Array(1 + 2 * count)
    points[0] = tol
    for (let k = 0; k < count; k++) {
      // Points at quarter cells and at a tolerance either side of them, so pairs straddle the 0.25 and 0.75 limits.
      const at = (axis: number) => {
        const base = (Math.floor(random() * 40) - 20 + Math.floor(random() * 4) / 4) * cell
        const nudge = [0, tol, -tol, tol * (1 + 1e-15), tol * (1 - 1e-15), (random() - .5) * 2 * tol][Math.floor(random() * 6)]
        return axis && random() < .2 ? points[2 * Math.floor(random() * k) + 2] ?? base : base + nudge
      }
      if (k && random() < .3) {const j = Math.floor(random() * k); points[1 + 2 * k] = points[1 + 2 * j]; points[2 + 2 * k] = points[2 + 2 * j]; continue}
      points[1 + 2 * k] = at(0); points[2 + 2 * k] = at(1)
    }
    const fill = (d: Float64Array) => d.set(points)
    if (!sameBits(geometryKernel(0, points.length, fill), geometryRun(0, points.length, fill))) failures.push(`round ${round}`)
  }
  expect(failures).toEqual([])
})

// --- grid.rs op 0 in place, with the scratch arrays kept between grids ---
const gridRun = batch(gridBinary)
test('priorityFlood in place gives the grid kernel\'s surfaces, the routing surface replacing its source', () => {
  const failures: string[] = []
  for (let round = 0; round < 200; round++) {
    const w = 3 + Math.floor(random() * 40), h = 3 + Math.floor(random() * 30), n = w * h, wrap = round % 3 !== 2
    const g = sphereGridGeometry({width: w, height: h, bounds: wrap ? [-180, -90, 180, 90] : [10, -40, 70, 20]}, 6e6)
    const levels = 1 + Math.floor(random() * 8)
    const z = Float64Array.from({length: n}, () => random() < .04 ? [0, -0, Infinity, -Infinity, NaN][Math.floor(random() * 5)] : Math.round(random() * levels) * [1, 1e-9, 1000, .5][round % 4] - levels / 3)
    const outlet = Float64Array.from({length: n}, () => random() < .08 ? 1 : 0)
    if (!outlet.some(v => v)) outlet[Math.floor(random() * n)] = 1
    const inc = [1e-5, 1, .25][round % 3]
    const crate = gridRun(0, 4 + h * 8 + 1 + 2 * n, d => {d.set([w, h, g.columns, +wrap]); let o = 4 + h * 8; d[o++] = inc; d.set(z, o); d.set(outlet, o + n)})
    const route = z.slice(), level = z.slice()
    priorityFlood(level, route, route, outlet, inc, w, g.columns, h, wrap)
    if (!sameBits(level, crate.subarray(0, n)) || !sameBits(route, crate.subarray(n))) failures.push(`in place ${round}`)
    if (!sameBits(gridKernel(0, g, [inc], z, outlet), crate)) failures.push(`kernel shape ${round}`)
  }
  expect(failures).toEqual([])
})

test('valueNoiseTerrain is valueNoiseHeight at every node for random seeds and sizes', () => {
  for (let round = 0; round < 12; round++) {
    const segments = 12 + 2 * Math.floor(random() * 120), s = round % 3 ? Math.floor(random() * 2 ** 32) : -1 - round
    const grid = valueNoiseTerrain({seed: s, segments}), rows = segments / 2 + 1, width = segments + 1, expected = new Float32Array(width * rows)
    for (let j = 0; j < rows; j++) {
      const a = (90 - j * 180 / (segments / 2)) * Math.PI / 180, y = Math.sin(a), r = Math.cos(a)
      for (let i = 0; i < segments; i++) {
        // A pole has one vertex, at longitude index 0.
        const lon = ((j === 0 || j === rows - 1 ? 0 : i) * 360 / segments - 180) * Math.PI / 180
        expected[j * width + i] = valueNoiseHeight(r * Math.sin(lon), y, r * Math.cos(lon), s | 0)
      }
      expected[j * width + segments] = expected[j * width]
    }
    expect(sameBits(grid.values, expected)).toBe(true)
  }
})
