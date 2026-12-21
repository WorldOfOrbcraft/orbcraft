import {shadeElevationGridAsync} from '../../src/terrain/shadeAsync'
import type {Bounds} from '../../src/core/types'
// Float64 offline hillshade (precision: 'f64' of src/terrain/hillshade*.ts, shade.ts) against the Float32 realtime
// path, and against an independent binary64 reference.
import {expect, test} from 'bun:test'
import {hillshadeGrid, shadeElevationGrid} from '../../src/terrain/hillshadeGrid'
import {hillshadeGridF32} from '../../src/terrain/hillshadeGridF32'
import {hillshadeGrid as hillshadeGridTs} from '../../src/terrain/shade'
import {hillshadeGridInto, packHillshade, resolveHillshadeGrid, RELIEF_HILLSHADE, type HillshadeGridOptions} from '../../src/terrain/hillshade'

const R = 1737400 // Moon: an explicit radius
const W = 48, H = 40
const bounds = [10, -20, 10.5, -19.6] as const // about 300 m per node: gentle relief high above the datum
const values = new Float64Array(W * H)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) values[y * W + x] = 8123.456789012 + .02 * Math.sin(x * .7) * Math.cos(y * .5) + 1e-3 * Math.sin(x * 3.1 + y)
const grid = {width: W, height: H, bounds: [...bounds] as Bounds, values}
const options: HillshadeGridOptions = {radiusM: R, exaggeration: 3000, style: RELIEF_HILLSHADE}
const notF32 = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i] !== Math.fround(a[i])) return true; return false }

// Interior nodes only: central differences, written out from the contract.
function reference(i: number, j: number) {
  const metres = R * Math.PI / 180, dy = (bounds[3] - bounds[1]) * metres / (H - 1), dxc = (bounds[2] - bounds[0]) * metres / (W - 1)
  const lat = bounds[3] - i / (H - 1) * (bounds[3] - bounds[1]), dx = dxc * Math.max(.02, Math.cos(lat * Math.PI / 180))
  const v = (y: number, x: number) => values[y * W + x]
  const se = (v(i, j + 1) - v(i, j - 1)) / (2 * dx) * 3000, sn = (v(i - 1, j) - v(i + 1, j)) / (2 * dy) * 3000
  const [e, n, u] = RELIEF_HILLSHADE.light
  return Math.min(1.25, Math.max(.5, (u - e * se - n * sn) / Math.sqrt(1 + se * se + sn * sn)))
}

test('precision f64 keeps binary64 shades and matches an independent reference; f32 carries a measurable error', () => {
  const lo = hillshadeGridF32(values, W, H, bounds, NaN, R, 3000, false, false, .02, packHillshade(RELIEF_HILLSHADE)), store = hillshadeGrid(grid, options, 'ts'), hi = hillshadeGrid(grid, {...options, precision: 'f64'})
  expect(hi).toBeInstanceOf(Float64Array)
  expect(lo).toBeInstanceOf(Float32Array)
  expect(notF32(hi)).toBe(true)
  let e64 = 0, e32 = 0, eStore = 0, interior = 0
  for (let i = 1; i < H - 1; i++) for (let j = 1; j < W - 1; j++) {
    const r = reference(i, j)
    e64 = Math.max(e64, Math.abs(hi[i * W + j] - r)); e32 = Math.max(e32, Math.abs(lo[i * W + j] - r)); eStore = Math.max(eStore, Math.abs(store[i * W + j] - r)); interior++
  }
  expect(interior).toBeGreaterThan(1000)
  expect(e64).toBeLessThan(1e-12)        // binary64 reproduces the reference to rounding of the operation order
  expect(e32).toBeGreaterThan(1e-6)      // float32 inputs (8123 m: ulp ≈ 1e-3 m) and a float32 store are visibly worse
  expect(e32).toBeLessThan(5e-2)         // yet still a usable shade
  expect(e32).toBeGreaterThan(1e4 * e64)
  expect(eStore).toBeLessThan(1e-7)      // the 'ts' backend with f32 output rounds only the store (≤ half a float32 ulp)
  console.log(`hillshade max |shade − reference|: f64 ${e64.toExponential(2)}, f32 kernel ${e32.toExponential(2)}, f32 store only ${eStore.toExponential(2)}`)
})

test('precision f64 is deterministic, identical across backends auto and ts, and refuses WASM', () => {
  const a = hillshadeGrid(grid, {...options, precision: 'f64'}, 'auto'), b = hillshadeGrid(grid, {...options, precision: 'f64'}, 'ts')
  expect(Array.from(a)).toEqual(Array.from(b))
  expect(Array.from(hillshadeGridTs(grid, {...options, precision: 'f64'}))).toEqual(Array.from(a))
  expect(() => hillshadeGrid(grid, {...options, precision: 'f64'}, 'wasm')).toThrow(RangeError)
  expect(() => hillshadeGrid(grid, {...options, precision: 'f16' as 'f64'})).toThrow(RangeError)
})

test('realtime default is unchanged by the option: no precision equals f32, Float32Array, WASM/TS path as before', () => {
  const plain = hillshadeGrid(grid, options), explicit = hillshadeGrid(grid, {...options, precision: 'f32'})
  expect(plain).toBeInstanceOf(Float32Array)
  expect(Array.from(explicit)).toEqual(Array.from(plain))
  const f32grid = {...grid, values: Float32Array.from(values)}
  const ts = hillshadeGrid(f32grid, options, 'ts'), auto = hillshadeGrid(f32grid, options, 'auto')
  for (let i = 0; i < ts.length; i++) expect(Math.abs(ts[i] - auto[i])).toBeLessThan(1e-6)
})

test('f64 keeps the lossless structure: bands concatenate bit for bit, missing values and wrap behave as in f32', () => {
  const wrapped = {width: 36, height: 18, bounds: [-180, -90, 180, 90] as Bounds, values: new Float64Array(36 * 18), noData: -32768}
  for (let i = 0; i < wrapped.values.length; i++) wrapped.values[i] = 1000 * Math.sin(i * .37) + 1 / 3
  wrapped.values[40] = -32768; wrapped.values[41] = NaN
  const opt = {radiusM: 6371008.8, precision: 'f64' as const}
  const whole = hillshadeGrid(wrapped, opt), f32 = hillshadeGrid(wrapped, {radiusM: 6371008.8}, 'ts')
  expect(Number.isNaN(whole[40]) && Number.isNaN(whole[41])).toBe(true)
  for (let i = 0; i < whole.length; i++) {
    expect(Number.isNaN(whole[i])).toBe(Number.isNaN(f32[i]))
    if (!Number.isNaN(whole[i])) expect(Math.abs(whole[i] - f32[i])).toBeLessThan(1e-3)
  }
  const resolved = resolveHillshadeGrid(wrapped, opt), {width, height} = wrapped, parts = new Float64Array(width * height)
  for (const [start, end] of [[0, 5], [5, 11], [11, 18]]) {
    const first = Math.max(0, start - 1), last = Math.min(height, end + 1), band = new Float64Array((end - start) * width)
    hillshadeGridInto(wrapped.values.subarray(first * width, last * width), width, height, wrapped.bounds, wrapped.noData, opt.radiusM, resolved, band, {start, end})
    parts.set(band, start * width)
  }
  expect(Array.from(parts)).toEqual(Array.from(whole))
})

test('shadeElevationGrid with precision f64 colours with the unrounded shade and stays within a byte of f32', async () => {
  const pal = {radiusM: R, exaggeration: 3000, palette: 'relief'}
  const lo = shadeElevationGrid(grid, pal, 'ts'), hi = shadeElevationGrid(grid, {...pal, precision: 'f64'})
  expect(await shadeElevationGridAsync(grid, {...pal, precision:'f64'}, {workers:false,bandRows:7})).toEqual(hi)
  expect(hi.length).toBe(lo.length)
  let worst = 0
  for (let i = 0; i < hi.length; i++) worst = Math.max(worst, Math.abs(hi[i] - lo[i]))
  expect(worst).toBeLessThanOrEqual(2)
  console.log(`shadeElevationGrid max byte difference f64 vs f32: ${worst}`)
})
