import {expect, test} from 'bun:test'
import {terrainCells} from '../../src/terrain/epochs'
import {runEpochKernel} from '../../src/native/epoch'

// 0.41: functions of light entries that ran a WebAssembly kernel now run TypeScript ports; each port is compared with
// its kernel, which stays the reference, on random inputs (signed zeros, NaN, ±∞ and extreme values included).
let seed = 4102
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const special = [0, -0, NaN, Infinity, -Infinity, 3.4e38, -3.4e38, 1e-45, -32768, 32767]
const sameBits = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) => {
  if (a === undefined || b === undefined) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

test('terrainCells gives the epoch kernel\'s cells on random grids', () => {
  let grids = 0
  for (let round = 0; round < 400; round++) {
    const w = 2 + Math.floor(random() * 40), h = 2 + Math.floor(random() * 30), n = w * h
    const float = round % 2 === 0, planes = float && round % 4 === 0 ? 2 : 1
    const make = () => float
      ? Float32Array.from({length: planes * n}, () => random() < .05 ? special[Math.floor(random() * special.length)] : (random() - .5) * 2 ** Math.floor(random() * 40))
      : Int16Array.from({length: n}, () => random() < .05 ? special[6 + Math.floor(random() * 4)] : Math.floor((random() - .5) * 65536))
    const a = make(), b = round % 3 === 0 ? a : make()
    const mix = [0, 1, random(), .5][round % 4], offset = [0, -0, 12.5, (random() - .5) * 1e4][round % 4]
    const ts = terrainCells(a, b, mix, w, h, offset)
    const kernel = runEpochKernel({nodes: {a, b, width: w, height: h, mix, waterOffset: offset}})
    expect(ts.width).toBe(w - 1); expect(ts.height).toBe(h - 1)
    expect(sameBits(ts.elevations, kernel.elevations)).toBe(true)
    expect(sameBits(ts.ice, kernel.ice)).toBe(true)
    grids++
  }
  expect(grids).toBe(400)
})

// --- grid.rs: hydrology passes ---
import {gridKernel} from '../../src/native/grid'
import {batch} from '../../src/native/compute'
import gridBinary from '../../src/native/gridBinary'
import {sphereGridGeometry, stepM, type SphereGridGeometry} from '../../src/core/sphereGrid'
import {atan2, hypot} from '../../src/native/libm'

const gridRun = batch(gridBinary)
/** The 0.40 wrapper: the crate on the same arrays. */
function crateGrid(op: number, g: SphereGridGeometry, ...arrays: ArrayLike<number>[]) {
  const {width: w, height: h, columns: c, wrap} = g
  return gridRun(op, 4 + h * 8 + arrays.reduce((s, a) => s + a.length, 0), data => {
    data.set([w, h, c, +wrap])
    if (op === 1 || op === 2 || op === 6) for (let y = 0; y < h; y++) for (let d = 0; d < 8; d++) data[4 + y * 8 + d] = stepM(g, y, d)
    let offset = 4 + h * 8
    for (const a of arrays) {data.set(a, offset); offset += a.length}
  })
}
const both = (op: number, g: SphereGridGeometry, ...arrays: ArrayLike<number>[]) => {
  const crate = crateGrid(op, g, ...arrays)
  let port: Float64Array
  try {port = gridKernel(op, g, ...arrays)} catch {port = new Float64Array(0)}
  return sameBits(port, crate)
}

test('the grid passes give the grid kernel\'s bits on random grids', () => {
  const failures: string[] = []
  for (let round = 0; round < 300; round++) {
    const w = 2 + Math.floor(random() * 24), h = 2 + Math.floor(random() * 18), n = w * h
    const wrap = round % 3 !== 2, south = wrap && round % 2 ? -90 : -60 + random() * 30
    const g = sphereGridGeometry({width: w, height: h, bounds: wrap ? [-180, south, 180, 90] : [10, south, 10 + 5 + random() * 100, south + 40]}, 1000 + random() * 6e6)
    // Quantized heights make ties and flats; specials bring signed zeros and infinities.
    const levels = 1 + Math.floor(random() * 6)
    const z = Float64Array.from({length: n}, () => random() < .05 ? [0, -0, Infinity, -Infinity, NaN][Math.floor(random() * 5)] : Math.round(random() * levels) * [1, 1e-9, 1000][round % 3] - (round % 5 === 0 ? 0 : levels / 2))
    const outlet = Float64Array.from({length: n}, () => random() < .1 ? 1 + Math.floor(random() * 3) : 0)
    if (!outlet.some(v => v)) outlet[Math.floor(random() * n)] = 1
    const ops: [number, ArrayLike<number>[]][] = [
      [0, [[[1e-5, 1, 0.25][round % 3]], z, outlet]],
      [1, [z, outlet]],
      [2, [Float64Array.from({length: n}, () => random() < .08 ? 0 : Infinity)]],
      [6, [z, outlet, [g.northM]]],
    ]
    for (const [op, arrays] of ops) if (!both(op, g, ...arrays)) failures.push(`op ${op} round ${round}`)
    // Receivers from the D8 and D-infinity passes of a drained surface, then broken ones.
    const filled = crateGrid(0, g, [1e-5], z.map(v => Number.isFinite(v) ? v : 0), outlet).slice(n)
    const d8 = gridKernel(1, g, filled, outlet), dInf = gridKernel(6, g, filled, outlet, [g.northM])
    const weights = Float64Array.from({length: n}, () => random() * 1e6)
    const a = dInf.subarray(0, n), b = dInf.subarray(n, 2 * n), f = dInf.subarray(2 * n, 3 * n)
    const broken = Float64Array.from(d8)
    if (round % 2) broken[Math.floor(random() * n)] = round % 4 === 1 ? n + 3 : Math.floor(random() * n)
    const receivers: [number, ArrayLike<number>[]][] = [[3, [d8]], [4, [d8, weights]], [5, [a, b, f, weights]], [3, [broken]], [4, [broken, weights]], [3, [a, b]]]
    for (const [op, arrays] of receivers) if (!both(op, g, ...arrays)) failures.push(`op ${op} receivers round ${round}`)
  }
  expect(failures).toEqual([])
})

test('libm atan2 and hypot are the kernels\' functions', () => {
  // Checked through D-infinity above; here against the engine's within an ulp and on the special cases.
  const ulp = (x: number) => Math.abs(x) * 2 ** -52 + 5e-324
  for (let k = 0; k < 20000; k++) {
    const y = (random() - .5) * 2 ** (Math.floor(random() * 80) - 40), x = (random() - .5) * 2 ** (Math.floor(random() * 80) - 40)
    expect(Math.abs(atan2(y, x) - Math.atan2(y, x))).toBeLessThanOrEqual(2 * ulp(Math.atan2(y, x)))
    expect(Math.abs(hypot(y, x) - Math.hypot(y, x))).toBeLessThanOrEqual(2 * ulp(Math.hypot(y, x)))
  }
  for (const y of [0, -0, 1, -1, Infinity, -Infinity, NaN]) for (const x of [0, -0, 1, -1, Infinity, -Infinity, NaN]) {
    expect(Object.is(atan2(y, x), Math.atan2(y, x))).toBe(true)
    expect(Object.is(hypot(y, x), Math.hypot(y, x))).toBe(true)
  }
})

// --- regions.rs: significance and arc encoding ---
import {encodeArcs} from '../../src/native/regions'
import {arcSignificance} from '../../src/content/significance'
import regionsBinary from '../../src/native/regionsBinary'

const regionRun = batch(regionsBinary)
function crateArcs(arcs: readonly Float64Array[], scale = 0, exact = false) {
  const count = arcs.reduce((n, a) => n + a.length, 0)
  return regionRun(scale ? 1 : 0, 2 + count + arcs.length, data => {
    data.set([scale, +exact])
    let at = 2
    for (const arc of arcs) {data[at++] = arc.length >> 1; data.set(arc, at); at += arc.length}
  })
}

test('arc significance and encoding give the regions kernel\'s output on random arcs', () => {
  const failures: string[] = []
  for (let round = 0; round < 400; round++) {
    const arcs = Array.from({length: 1 + Math.floor(random() * 6)}, () => {
      const n = Math.floor(random() * 30), arc = new Float64Array(2 * n)
      const grid = [0, 1, 1e-3, 1e-7][round % 4]
      let x = (random() - .5) * 360, y = (random() - .5) * 180
      for (let k = 0; k < n; k++) {
        x += (random() - .5) * 4; y += (random() - .5) * 4
        // Snapped steps repeat vertices; specials bring NaN, ±∞, signed zeros and values past 2⁵¹ and 2⁶³ once scaled.
        const special = random() < .03 ? [NaN, Infinity, -Infinity, -0, 1e17, -1e17, 1e20, -1e20][Math.floor(random() * 8)] : undefined
        arc[2 * k] = special ?? (grid ? Math.round(x / grid) * grid : x)
        arc[2 * k + 1] = grid ? Math.round(y / grid) * grid : y
      }
      if (n > 3 && random() < .4) {arc[2 * n - 2] = arc[0]; arc[2 * n - 1] = arc[1]}
      return arc
    })
    if (!sameBits(arcSignificance(arcs), crateArcs(arcs))) failures.push(`significance round ${round}`)
    for (const scale of [1, 1e3, 1e6, 1e12, 2 ** 40]) for (const exact of [false, true])
      if (!sameBits(encodeArcs(arcs, scale, exact), crateArcs(arcs, scale, exact))) failures.push(`encode ${scale} ${exact} round ${round}`)
  }
  expect(failures).toEqual([])
})

// --- geometry.rs: snapping and intersections ---
import {geometryKernel} from '../../src/native/geometry'
import geometryBinary from '../../src/native/geometryBinary'

const geometryRun = batch(geometryBinary)

test('snapping and intersections give the geometry kernel\'s output on random inputs', () => {
  const failures: string[] = []
  let merged = 0, crossings = 0, touches = 0
  const compare = (name: string, op: number, data: Float64Array) => {
    const fill = (d: Float64Array) => d.set(data)
    const port = geometryKernel(op, data.length, fill)
    if (!sameBits(port, geometryRun(op, data.length, fill))) failures.push(name)
    if (op === 0) merged += (data.length - 1) / 2 - (port.length - (data.length - 1) / 2) / 2
    else for (let i = 0; i < port.length; i += 3) port[i] ? touches++ : crossings++
  }
  for (let round = 0; round < 300; round++) {
    // Clustered points around a few centres, at scales that put cell indices past 2³¹, 2⁵³ and 2⁶³.
    const tol = [1e-9, 1e-3, .5, 0, 1e-300][round % 5], scale = [1, 1e6, 1e12, 1e300][round % 4]
    const count = Math.floor(random() * 300), centres = Array.from({length: 1 + Math.floor(random() * 8)}, () => [(random() - .5) * scale, (random() - .5) * scale])
    const points = new Float64Array(1 + 2 * count)
    points[0] = tol
    for (let k = 0; k < count; k++) {
      const [cx, cy] = centres[Math.floor(random() * centres.length)], spread = tol * [0, .3, 1, 3, 10][Math.floor(random() * 5)]
      points[1 + 2 * k] = random() < .02 ? [NaN, Infinity, -Infinity, -0][Math.floor(random() * 4)] : cx + (random() - .5) * spread
      points[2 + 2 * k] = cy + (random() - .5) * spread
    }
    compare(`snap round ${round}`, 0, points)
    // Edges on a small lattice (shared endpoints, collinear runs, crossings) in random cells; vertices on them.
    const edges = 1 + Math.floor(random() * 60), cells = 1 + Math.floor(random() * 6), vertexCount = 1 + Math.floor(random() * 30)
    const lattice = () => Math.floor(random() * 6) * [1, .5, 1e-9][round % 3]
    const coords = Float64Array.from({length: 4 * edges}, lattice)
    const lo = Float64Array.from({length: edges}, () => Math.floor(random() * vertexCount)), hi = lo.map(v => (v + 1 + Math.floor(random() * 3)) % vertexCount)
    const lists = Array.from({length: cells}, () => [] as number[])
    for (let e = 0; e < edges; e++) for (let c = 0; c < cells; c++) if (random() < .5) lists[c].push(e)
    const starts = [0]
    for (const list of lists) starts.push(starts[starts.length - 1] + list.length)
    const items = lists.flat(), vertices: number[] = []
    for (let v = 0; v < vertexCount; v++) vertices.push(lattice(), lattice(), random() < .2 ? -1 : Math.floor(random() * cells))
    const eps = [0, 1e-12, 1e-3][round % 3], vertexTol = [1e-9, 0, .1][round % 3]
    compare(`intersections round ${round}`, 1, Float64Array.from([edges, cells, eps, vertexTol, ...coords, ...lo, ...hi, ...starts, ...items, ...vertices]))
  }
  expect(failures).toEqual([])
  // The inputs exercise the paths: points merged into representatives, crossing pairs and vertices on edges.
  expect(Math.min(merged, crossings, touches)).toBeGreaterThan(100)
})
