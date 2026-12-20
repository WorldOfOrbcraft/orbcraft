import {createHash} from 'node:crypto'
import {describe, expect, test} from 'bun:test'
import {searchContent} from '../../src/content/search'
import {buildSearchIndex} from '../../src/content/searchIndex'
import {accumulateD8, accumulateDInfinity, chamferDistance, flowDirectionsDInfinity, flowReceiversD8, gridKernel, receiverOrder} from '../../src/native/grid'
import {batch} from '../../src/native/compute'
import gridBinary from '../../src/native/gridBinary'
import {sphereGridGeometry, stepM, type SphereGridGeometry} from '../../src/core/sphereGrid'
import {atan2, hypot} from '../../src/native/libm'
import {DEG} from '../../src/core/angles'
import {analyzeDrainage, drainageBasins, extractLakes, extractRivers, fillDepressions, flowAccumulationD8, flowDirectionsD8} from '../../src/simulation/hydrology'

let seed = 430
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const sameBits = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

// 0.43 search: labels found as a range of the sorted labels, ties broken by a precomputed rank of refs, postings decoded
// once per term. The hash is 0.42's results for these queries (duplicate refs, kinds, `within`, `where`, fractional
// limits, non-integer weights).
describe('search (0.43)', () => {
  test('results are 0.42\'s', () => {
    let s = 43
    const r = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
    const syll = ['ka', 'ra', 'mon', 'del', 'is', 'tor', 'an', 'vél', 'or', 'eth', 'Gal', 'u', '山', '河', '海', '𠀀', 'カ']
    const word = () => Array.from({length: 1 + Math.floor(r() * 3)}, () => syll[Math.floor(r() * syll.length)]).join('')
    const docs = Array.from({length: 400}, (_, i) => ({ref: `r${Math.floor(r() * 300)}`, kind: ['entity:person', 'entity', 'event', undefined][i % 4],
      fields: {name: [`${word()} ${word()}`], alias: i % 3 ? [word(), word()] : undefined, summary: [Array.from({length: 12}, word).join(' ')], body: [Array.from({length: 40}, word).join(' ')]}}))
    const out: unknown[] = []
    for (const weights of [undefined, {name: 0.1, alias: 0.7, summary: 1 / 3, body: 0.3}]) {
      const index = JSON.parse(JSON.stringify(buildSearchIndex(docs, weights ? {weights} : {})))
      for (let q = 0; q < 400; q++) {
        const query = q % 5 === 0 ? word().slice(0, 2) : q % 5 === 1 ? `${word()} ${word()}` : q % 5 === 2 ? `${word()} ` : q % 5 === 3 ? word().toUpperCase() : `${word()} ${word().slice(0, 1)}`
        for (const options of [{}, {limit: Infinity}, {within: true, limit: 7}, {kinds: ['entity']}, {limit: 2.5, where: (d: number) => d % 3 !== 0}]) out.push(searchContent(index, query, options))
      }
    }
    expect(createHash('sha256').update(JSON.stringify(out)).digest('hex')).toBe('af22fa0749424ceb1ad069811549004319b03aebdf934439f30737b3c15c7cd6')
  })

  test('an exact label outranks a prefix label, and equal scores keep ref then document order', () => {
    const index = buildSearchIndex([
      {ref: 'b', fields: {name: 'Torvald'}}, {ref: 'a', fields: {name: 'Tor'}}, {ref: 'a', fields: {alias: 'Torvik'}},
      {ref: 'd', fields: {body: 'tor'}}, {ref: 'c', fields: {body: 'tor', summary: 'x'}}, {ref: 'c', fields: {body: 'tor'}},
    ])
    const hits = searchContent(index, 'tor', {limit: Infinity})
    expect(hits.map(h => [h.ref, h.score, h.fields.join()])).toEqual([['a', 10008, 'name'], ['b', 1008, 'name'], ['a', 1006, 'alias'], ['c', 1, 'body'], ['c', 1, 'body'], ['d', 1, 'body']])
    expect(searchContent(index, 'tor', {limit: 2}).map(h => h.ref)).toEqual(['a', 'b'])
  })
})

// 0.43 hydrology: the typed passes against grid.rs (through WebAssembly) on continuous surfaces, where the
// D-infinity shortcuts (rows' α and diagonal, facets skipped without atan2) are taken often. D-infinity is compared with
// the 0.42 port below: the crate as built now takes hypot from the correctly rounded CORE-MATH port in Rust's libm,
// while the TypeScript port keeps musl's (src/native/libm.ts), so on rare facets where hypot(s1, s2) lies within half
// an ulp of s1 the two choose different facets; 0.43 keeps the bits of 0.42.
function dInfinity042(g: SphereGridGeometry, z: ArrayLike<number>, outlet: ArrayLike<number>) {
  const {width: w, height: h, columns: c, wrap} = g, n = w * h, out = new Float64Array(4 * n), ANGLE = [90, 45, 0, 315, 270, 225, 180, 135]
  const next = (i: number, d: number) => {
    const y = (i / w | 0) + [0, -1, -1, -1, 0, 1, 1, 1][d]
    if (y < 0 || y >= h) return -1
    let x = i % w + [1, 1, 0, -1, -1, -1, 0, 1][d]
    if (wrap) x = (x % c + c) % c
    return x < 0 || x >= c ? -1 : y * w + x
  }
  const step = (i: number, d: number) => stepM(g, i / w | 0, d)
  for (let y = 0; y < h; y++) for (let x = 0; x < c; x++) {
    const i = y * w + x
    out[i] = -1; out[n + i] = -1; out[3 * n + i] = NaN
    if (outlet[i] !== 0) continue
    out[2 * n + i] = 1
    let best = 0
    for (let facet = 0; facet < 8; facet++) {
      const side = (facet + 1) % 8 & ~1, diag = facet | 1, a = next(i, side), b = next(i, diag)
      if (a < 0 || b < 0) continue
      const d1 = step(i, side), d2 = side % 4 === 0 ? g.northM : step(a, 0)
      const s1 = (z[i] - z[a]) / d1, s2 = (z[a] - z[b]) / d2, alpha = atan2(d2, d1)
      let r = atan2(s2, s1), slope: number
      if (r < 0) {r = 0; slope = s1}
      else if (r > alpha) {r = alpha; slope = (z[i] - z[b]) / hypot(d1, d2)}
      else slope = hypot(s1, s2)
      if (slope > best) {
        best = slope
        const f = (alpha - r) / alpha
        out[i] = f <= 0 ? b : a; out[n + i] = f <= 0 || f >= 1 ? -1 : b; out[2 * n + i] = f <= 0 ? 1 : f
        out[3 * n + i] = (ANGLE[side] + (facet % 2 === 0 ? -1 : 1) * (r * DEG) + 360) % 360
      }
    }
  }
  return out
}
const gridRun = batch(gridBinary)
function crate(op: number, g: SphereGridGeometry, ...arrays: ArrayLike<number>[]) {
  const {width: w, height: h, columns: c, wrap} = g
  return gridRun(op, 4 + h * 8 + arrays.reduce((s, a) => s + a.length, 0), data => {
    data.set([w, h, c, +wrap])
    if (op === 1 || op === 2 || op === 6) for (let y = 0; y < h; y++) for (let d = 0; d < 8; d++) data[4 + y * 8 + d] = stepM(g, y, d)
    let offset = 4 + h * 8
    for (const a of arrays) {data.set(a, offset); offset += a.length}
  })
}

function surfaceCase(round: number) {
  const w = 8 + Math.floor(random() * 60), h = 6 + Math.floor(random() * 40), n = w * h
  const wrap = round % 3 !== 2
  const bounds: [number, number, number, number] = wrap ? [-180, round % 2 ? -90 : -70, 180, 90] : [10, -40, 10 + 5 + random() * 100, 20]
  const g = sphereGridGeometry({width: w, height: h, bounds}, 1000 + random() * 6e6)
  // Smooth relief plus noise at a magnitude per round: metres, micrometres, near-subnormal and huge.
  const scale = [1000, 1e-6, 1e-300, 1e300, 1][round % 5]
  const fx = 1 + random() * 5, fy = 1 + random() * 5
  const z = Float64Array.from({length: n}, (_, i) => scale * (Math.sin(i % w / w * fx * 6.3) * Math.cos(Math.floor(i / w) / h * fy * 3.1) + random() * .3))
  const outlet = Float64Array.from({length: n}, () => random() < .03 ? 1 : 0)
  if (!outlet.some(v => v)) outlet[0] = 1
  return {g, z, outlet, n, bounds}
}

describe('hydrology passes (0.43)', () => {
  test('D8, D-infinity, order and accumulation give the crate\'s bits', () => {
    const failures: string[] = []
    for (let round = 0; round < 200; round++) {
      const {g, z, outlet, n} = surfaceCase(round)
      const filled = crate(0, g, [1e-5], z, outlet).slice(n)
      const d8 = crate(1, g, filled, outlet)
      if (!sameBits(flowReceiversD8(g, filled, outlet), d8)) failures.push(`d8 ${round}`)
      if (!sameBits(flowDirectionsDInfinity(g, filled, outlet), dInfinity042(g, filled, outlet))) failures.push(`dinf filled ${round}`)
      if (!sameBits(flowDirectionsDInfinity(g, z, outlet), dInfinity042(g, z, outlet))) failures.push(`dinf raw ${round}`)
      if (!sameBits(gridKernel(6, g, z, outlet, [g.northM]), dInfinity042(g, z, outlet))) failures.push(`kernel dinf ${round}`)
      const receiver = Int32Array.from(d8), order = receiverOrder(g, receiver)
      if (!sameBits(order, crate(3, g, d8))) failures.push(`order ${round}`)
      if (!sameBits(gridKernel(3, g, receiver), crate(3, g, d8))) failures.push(`kernel order ${round}`)
      const weights = Float64Array.from({length: n}, () => random() * 1e6)
      if (!sameBits(accumulateD8(order, receiver, Float64Array.from(weights)), crate(4, g, d8, weights))) failures.push(`acc ${round}`)
      const dInf = crate(6, g, filled, outlet, [g.northM]), [ra, rb, fr] = [0, 1, 2].map(k => dInf.subarray(k * n, (k + 1) * n))
      if (!sameBits(accumulateDInfinity(g, ra, rb, fr, weights), crate(5, g, ra, rb, fr, weights))) failures.push(`acc dinf ${round}`)
      const sources = Float64Array.from({length: n}, () => random() < .05 ? 0 : Infinity)
      if (!sameBits(chamferDistance(g, sources), crate(2, g, sources))) failures.push(`distance ${round}`)
      // A receiver outside the grid, on the seam column, or a cycle: the crate gives nothing, the port throws.
      const broken = Int32Array.from(receiver)
      const at = Math.floor(random() * g.columns) + g.width * Math.floor(random() * g.height)
      broken[at] = round % 3 === 0 ? n + 3 : round % 3 === 1 && g.columns < g.width ? g.columns : at
      if (crate(3, g, broken).length !== 0) failures.push(`broken crate ${round}`)
      expect(() => receiverOrder(g, broken)).toThrow('cycle or invalid receiver')
    }
    expect(failures).toEqual([])
  })

  test('analyzeDrainage is the functions called one after another', () => {
    for (let round = 0; round < 30; round++) {
      const {g, z, bounds} = surfaceCase(round % 5 === 2 ? 4 : round)
      const grid = {width: g.width, height: g.height, bounds, values: Float32Array.from(z)}
      const options = {radiusM: g.radiusM, minRiverAreaM2: 1e9 * (1 + round % 4), minLakeDepthM: round % 3 ? 0 : 1e-3, runoff: round % 2 ? Float64Array.from(z, () => random()) : undefined}
      const all = analyzeDrainage(grid, options)
      const surface = fillDepressions(grid, options), receiver = flowDirectionsD8(surface)
      const accumulation = flowAccumulationD8(surface, receiver, options.runoff), basins = drainageBasins(surface, receiver)
      expect(sameBits(all.receiver, receiver)).toBe(true)
      expect(sameBits(all.accumulationM2, accumulation)).toBe(true)
      expect(sameBits(all.basinLabels, basins.labels)).toBe(true)
      expect(JSON.stringify(all.basins)).toBe(JSON.stringify(basins.basins))
      expect(JSON.stringify(all.rivers)).toBe(JSON.stringify(extractRivers(surface, receiver, accumulation, options.minRiverAreaM2)))
      expect(JSON.stringify(all.lakes)).toBe(JSON.stringify(extractLakes(surface, receiver, options.minLakeDepthM)))
    }
  })
})

// 0.43 size round: ./content/hex and ./terrain/martini run TypeScript ports of hex.rs and mesh.rs; the crates stay the
// reference.
import {hexLattice, hexPartition} from '../../src/content/hex'
import {adaptiveTerrainMesh} from '../../src/terrain/martini'
import hexBinary from '../../src/native/hexBinary'
import meshBinary from '../../src/native/meshBinary'

describe('hex and mesh ports (0.43)', () => {
  const hexRun = batch(hexBinary), meshRun = batch(meshBinary)
  test('hexPartition floods as hex.rs does', () => {
    for (let round = 0; round < 60; round++) {
      const offset = (['odd-q', 'even-q', 'odd-r', 'even-r'] as const)[round % 4], grid = hexLattice({offset, size: 1})
      const range = 8 + Math.floor(random() * (round % 5 === 0 ? 200 : 30))
      const far = round % 3 === 0 ? 2 ** 40 : round % 3 === 1 ? -(2 ** 33) : 0
      const seeds = Array.from({length: 1 + Math.floor(random() * 6)}, (_, i) => ({hex: {gx: far + Math.floor((random() - .5) * 60), gy: i === 0 && round % 2 ? -0 : Math.floor((random() - .5) * 60)}, value: i}))
      seeds.push({hex: {...seeds[0].hex}, value: 99})
      const claims = hexPartition(grid, seeds, range)
      const sources = seeds.slice(0, -1).filter((s, i, all) => all.findIndex(t => `${t.hex.gx},${t.hex.gy}` === `${s.hex.gx},${s.hex.gy}`) === i)
      const layout = {flat: offset.endsWith('q'), parity: offset.startsWith('odd') ? 1 : 0}
      const cells = hexRun(0, 3 + 2 * sources.length, data => {
        data.set([range, +layout.flat, layout.parity])
        sources.forEach(({hex}, i) => data.set([hex.gx, hex.gy], 3 + 2 * i))
      })
      const expected: [number, number, number, number][] = sources.map(s => [s.hex.gx, s.hex.gy, s.value, 0])
      for (let k = 4 * sources.length; k < cells.length; k += 4) expected.push([cells[k], cells[k + 1], sources[cells[k + 2]].value, cells[k + 3]])
      const got = [...claims.values()].map(c => [c.hex.gx, c.hex.gy, c.value, c.distance])
      expect(got.length).toBe(expected.length)
      expect(got.every((c, i) => c.every((v, j) => Object.is(v, expected[i][j])))).toBe(true)
    }
  })

  test('adaptiveTerrainMesh is mesh.rs on random and special heights', () => {
    for (let round = 0; round < 60; round++) {
      const size = [3, 5, 9, 17, 33, 65, 129][round % 7], n = size * size
      const values = Float32Array.from({length: n}, (_, i) => random() < .02 ? [NaN, Infinity, -Infinity, -0][Math.floor(random() * 4)] : Math.sin(i / 7 + round) * 300 + random() * [1, 50, 1e-3][round % 3])
      for (const maxError of [0, 0.5, 5, 50, NaN]) {
        const result = meshRun(0, 2 + n, data => {data.set([size, maxError]); data.set(values, 2)})
        const end = 1 + result[0]
        const mesh = adaptiveTerrainMesh(values, size, maxError)
        expect(sameBits(mesh.vertices, new Uint16Array(result.subarray(1, end)))).toBe(true)
        expect(sameBits(mesh.triangles, new Uint32Array(result.subarray(end)))).toBe(true)
      }
    }
  })
})
