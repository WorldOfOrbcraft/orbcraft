import {expect, test} from 'bun:test'
import {batch} from '../../src/native/compute'
import {accumulateDInfinity, accumulateDInfinityInPlace, priorityFlood} from '../../src/native/grid'
import gridBinary from '../../src/native/gridBinary'
import {sphereGridGeometry} from '../../src/core/sphereGrid'
import {fillDepressions, flowAccumulationDInf, flowDirectionsDInf, OUTLET, type OutletKind} from '../../src/simulation/hydrology'

// 0.44: the hydrology passes made faster in this release against the crate (grid.rs through WebAssembly) and against
// the 0.43 code they replace, written out here: same bits on random grids with NaN, ±∞, noData, sinks and both seams.
let seed = 4402
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const sameBits = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}
const gridRun = batch(gridBinary)

test('the D-infinity accumulation in one pass is the crate\'s op 5, cycles and invalid receivers included', () => {
  const failures: string[] = []
  for (let round = 0; round < 300; round++) {
    const w = 3 + Math.floor(random() * 30), h = 2 + Math.floor(random() * 20), n = w * h, wrap = round % 3 !== 2
    const g = sphereGridGeometry({width: w, height: h, bounds: wrap ? [-180, -90, 180, 90] : [10, -40, 70, 20]}, 6e6)
    // Receivers mostly downhill on a random surface (a DAG); some rounds add a cycle, a seam or an off-grid receiver.
    const z = Float64Array.from({length: n}, () => random())
    const pick = (i: number) => {
      if (random() < .15) return -1
      const j = Math.floor(random() * n)
      return z[j] < z[i] ? j : -1
    }
    const a = Int32Array.from({length: n}, (_, i) => pick(i)), b = Int32Array.from({length: n}, (_, i) => pick(i))
    if (round % 10 === 7) {const i = Math.floor(random() * n), j = Math.floor(random() * n); if (i !== j) {a[i] = j; a[j] = i}}
    if (round % 10 === 8 && wrap) a[Math.floor(random() * n)] = w - 1 + w * Math.floor(random() * h)
    if (round % 10 === 9) b[Math.floor(random() * n)] = n + 3
    const f = Float32Array.from({length: n}, () => random() < .05 ? [0, 1, NaN][Math.floor(random() * 3)] : random())
    const weights = Float64Array.from({length: n}, () => random() * 1e6)
    let crate: Float64Array | undefined
    // The kernel's input keeps room for the row steps after the header whether or not the pass reads them.
    const o = 4 + h * 8
    try {crate = gridRun(5, o + 4 * n, d => {d.set([w, h, g.columns, +wrap]); d.set(a, o); d.set(b, o + n); d.set(f, o + 2 * n); d.set(weights, o + 3 * n)})}
    catch {crate = undefined}
    const ours = (call: () => Float64Array) => {try {return call()} catch {return undefined}}
    const inPlace = ours(() => accumulateDInfinityInPlace(g, a, b, f, weights.slice()))
    const general = ours(() => accumulateDInfinity(g, Float64Array.from(a), Float64Array.from(b), f, weights))
    const viaInt32 = ours(() => accumulateDInfinity(g, a, b, f, weights))
    const empty = !crate || !crate.length
    for (const [name, out] of [['in place', inPlace], ['general', general], ['Int32', viaInt32]] as const) {
      if (empty ? out !== undefined : !out || !sameBits(out, crate!)) failures.push(`${name} ${round}`)
    }
  }
  expect(failures).toEqual([])
})

test('accumulateDInfinity leaves its weights alone', () => {
  const g = sphereGridGeometry({width: 5, height: 4, bounds: [-180, -90, 180, 90]}, 6e6), n = 20
  const weights = Float64Array.from({length: n}, (_, i) => i + 1), copy = weights.slice()
  accumulateDInfinity(g, new Int32Array(n).fill(-1).map((_, i) => i % 5 < 3 && i + 1 < n ? i + 1 : -1), new Int32Array(n).fill(-1), new Float32Array(n).fill(1), weights)
  expect(sameBits(weights, copy)).toBe(true)
})

test('priorityFlood with an open set past its first 1024 entries is the crate\'s', () => {
  for (const [w, h, wrap] of [[181, 91, true], [150, 120, false]] as const) {
    const g = sphereGridGeometry({width: w, height: h, bounds: wrap ? [-180, -90, 180, 90] : [10, -40, 70, 20]}, 6e6), n = w * h
    const z = Float64Array.from({length: n}, () => random() < .01 ? [NaN, Infinity, -0][Math.floor(random() * 3)] : Math.round(random() * 400) / 4)
    // Outlets round the border only: the open set grows to the whole frontier.
    const outlet = Float64Array.from({length: n}, (_, i) => i < w || i >= n - w || (!wrap && (i % w === 0 || i % w === w - 1)) ? 1 : 0)
    const crate = gridRun(0, 4 + h * 8 + 1 + 2 * n, d => {d.set([w, h, g.columns, +wrap]); let o = 4 + h * 8; d[o++] = 1e-5; d.set(z, o); d.set(outlet, o + n)})
    const route = z.slice(), level = z.slice()
    priorityFlood(level, route, route, outlet, 1e-5, w, g.columns, h, wrap)
    expect(sameBits(level, crate.subarray(0, n))).toBe(true)
    expect(sameBits(route, crate.subarray(n))).toBe(true)
  }
})

/** sphereGridGeometry's areas as 0.43 computed them, cell by cell. */
function areas0430(width: number, height: number, bounds: [number, number, number, number], radiusM: number) {
  const g = sphereGridGeometry({width, height, bounds}, radiusM), areaM2 = new Float64Array(width * height)
  const rowArea = (y: number) => {
    const [, south, , north] = bounds, dLat = (north - south) / (height - 1), rad = Math.PI / 180, lat = north - y * dLat
    const top = Math.min(north, lat + dLat / 2) * rad, bottom = Math.max(south, lat - dLat / 2) * rad
    return radiusM * radiusM * g.lonStepDeg * rad * (Math.sin(top) - Math.sin(bottom))
  }
  let totalAreaM2 = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < g.columns; x++) {
    const edge = !g.wrap && (x === 0 || x === width - 1) ? .5 : 1, area = rowArea(y) * edge
    areaM2[y * width + x] = area
    totalAreaM2 += area
  }
  return {g, areaM2, totalAreaM2}
}

test('sphereGridGeometry fills its areas per row with the bits and the total of 0.43', () => {
  for (let round = 0; round < 60; round++) {
    const width = 2 + Math.floor(random() * 80), height = 2 + Math.floor(random() * 50), wrap = round % 2 === 0
    const west = -180 + random() * 90, south = -90 + random() * 60
    const bounds: [number, number, number, number] = wrap ? [west, -90, west + 360, 90] : [west, south, west + 1 + random() * 200, south + 1 + random() * (89 - south)]
    const {g, areaM2, totalAreaM2} = areas0430(width, height, bounds, 1000 + random() * 7e6)
    expect(sameBits(g.areaM2, areaM2)).toBe(true)
    expect(Object.is(g.totalAreaM2, totalAreaM2)).toBe(true)
  }
})

/** fillDepressions as 0.43 wrote it (seeding through closures), on the crate's flood. */
function fill0430(values: Float64Array, width: number, height: number, bounds: [number, number, number, number], options: {seaLevelM?: number; sinks?: ArrayLike<number>; openEdges?: boolean; noData?: number}) {
  const g = sphereGridGeometry({width, height, bounds}, 6371008.8), {columns} = g, n = width * height
  const seaLevel = options.seaLevelM ?? 0, openEdges = options.openEdges ?? true, noData = options.noData
  const seeded = Float64Array.from(values), outlet = new Uint8Array(n)
  let count = 0
  const isOcean = (i: number) => {const v = values[i]; return !Number.isFinite(v) || v === noData || v <= seaLevel}
  const seed = (i: number, kind: OutletKind) => {count++; outlet[i] = kind; seeded[i] = Number.isFinite(values[i]) && values[i] !== noData ? values[i] : seaLevel}
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {
    const i = y * width + x
    if (isOcean(i)) seed(i, OUTLET.ocean)
    else if (options.sinks?.[i]) seed(i, OUTLET.sink)
    else if (openEdges && !g.wrap && (x === 0 || x === width - 1)) seed(i, OUTLET.edge)
    else if (openEdges && g.latitude[y] !== 90 && g.latitude[y] !== -90 && (y === 0 || y === height - 1)) seed(i, OUTLET.edge)
  }
  if (!count) {
    let lowest = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {const i = y * width + x; if (values[i] < values[lowest]) lowest = i}
    seed(lowest, OUTLET.lowest)
  }
  const crate = gridRun(0, 4 + height * 8 + 1 + 2 * n, d => {d.set([width, height, columns, +g.wrap]); let o = 4 + height * 8; d[o++] = 1e-5; d.set(seeded, o); d.set(outlet, o + n)})
  return {outlet, level: crate.subarray(0, n), routing: crate.subarray(n)}
}

test('fillDepressions seeds and fills as 0.43 did', () => {
  const failures: string[] = []
  for (let round = 0; round < 150; round++) {
    const width = 3 + Math.floor(random() * 40), height = 3 + Math.floor(random() * 30), n = width * height
    const bounds: [number, number, number, number] = [[-180, -90, 180, 90], [10, -40, 70, 20], [-180, -60, 180, 60]][round % 3] as [number, number, number, number]
    const noData = round % 4 === 1 ? -9999 : undefined, seaLevelM = [0, -Infinity, 50, undefined][round % 4]
    const values = Float64Array.from({length: n}, () => random() < .03 ? [NaN, Infinity, -Infinity, -0, -9999][Math.floor(random() * 5)] : (random() - .2) * 300)
    const sinks = round % 5 === 0 ? Uint8Array.from({length: n}, () => random() < .05 ? 1 : 0) : undefined
    const openEdges = round % 7 !== 3
    const reference = fill0430(values, width, height, bounds, {seaLevelM, sinks, openEdges, noData})
    const surface = fillDepressions({width, height, bounds, values, noData}, {radiusM: 6371008.8, seaLevelM, sinks, openEdges})
    const g = surface.geometry
    // The alias column of a wrapping grid repeats column 0 in the result; compare the distinct columns.
    const distinct = (a: ArrayLike<number>) => Array.from({length: n}, (_, i) => g.wrap && i % width === width - 1 ? a[i - width + 1] : a[i])
    if (!sameBits(surface.outlet, distinct(reference.outlet))) failures.push(`outlet ${round}`)
    if (!sameBits(surface.routing, distinct(reference.routing))) failures.push(`routing ${round}`)
  }
  expect(failures).toEqual([])
})

test('flowAccumulationDInf is unchanged on a filled noise surface', () => {
  const width = 121, height = 61, n = width * height
  const values = Float32Array.from({length: n}, (_, i) => Math.sin(i * .37) * 400 + Math.cos(i / width * .9) * 300 + 50)
  const surface = fillDepressions({width, height, bounds: [-180, -90, 180, 90], values}, {radiusM: 6371008.8})
  const d = flowDirectionsDInf(surface), g = surface.geometry
  const expected = accumulateDInfinity(g, Float64Array.from(d.receiverA), Float64Array.from(d.receiverB), d.fraction, g.areaM2)
  for (let y = 0; y < height; y++) expected[y * width + width - 1] = expected[y * width]
  expect(sameBits(flowAccumulationDInf(surface, d), expected)).toBe(true)
})
