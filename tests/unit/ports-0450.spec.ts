import {expect, test} from 'bun:test'
import {diffuseTerrain} from '../../src/simulation/erosion'
import {prepareKernel, copyGridResult} from '../../src/native/kernels'
import {hillshadeGrid} from '../../src/terrain/hillshadeGrid'
import {hillshadeGridF32} from '../../src/terrain/hillshadeGridF32'
import {runHillshadeGrid} from '../../src/native/hillshade'
import {packHillshade, hillshadeLight, RELIEF_HILLSHADE} from '../../src/terrain/hillshade'
import {cos} from '../../src/native/libm'
import {displace} from '../../src/content/kernel'
import type {ElevationGrid} from '../../src/core/types'
import {buildSearchIndex} from '../../src/content/searchIndex'
import {mulberry32} from '../../src/core/random'
import {createHash} from 'node:crypto'

// 0.45: diffuseTerrain and hillshadeGrid no longer bring a WebAssembly kernel; each port is compared with its kernel,
// which stays the reference, on random inputs (signed zeros, NaN, ±∞, missing values and extreme values included).
let seed = 4502
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const special = [0, -0, NaN, Infinity, -Infinity, 3.4e38, -3.4e38, 1e-45, -32768, 32767]
const sameBits = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}
const value = () => random() < .06 ? special[Math.floor(random() * special.length)] : (random() - .5) * 2 ** Math.floor(random() * 24)

/** The kernel's diffusion as 0.44 ran it (src/native/kernels.ts, `diffuse` of native/compute/kernels.rs). */
function kernelDiffusion(grid: ElevationGrid, iterations: number, rate: number) {
  const {wasm} = prepareKernel(grid, grid.values.length, 0) as unknown as {wasm: {grid_ptr(): number; diffuse(w: number, h: number, n: number, r: number, d: number): number; memory: WebAssembly.Memory}}
  let address = wasm.grid_ptr()
  if (iterations > 0) address = wasm.diffuse(grid.width, grid.height, iterations, rate, grid.noData ?? NaN)
  return copyGridResult(wasm.memory, address, grid.values.length)
}

test('diffuseTerrain gives the kernel\'s values on random grids', () => {
  for (let round = 0; round < 300; round++) {
    const width = 2 + Math.floor(random() * 30), height = 2 + Math.floor(random() * 20)
    const noData = [undefined, -32768, 0, NaN][round % 4]
    const values = Float32Array.from({length: width * height}, value)
    const grid: ElevationGrid = {width, height, bounds: [-180, -90, 180, 90], values, ...(noData === undefined ? {} : {noData})}
    const copy = values.slice(), iterations = [0, 1, 2, 7][round % 4], rate = [0, .25, .1, random() * .25][Math.floor(round / 4) % 4]
    const ported = diffuseTerrain(grid, iterations, rate)
    expect(sameBits(ported.values, kernelDiffusion(grid, iterations, rate))).toBe(true)
    expect(sameBits(values, copy)).toBe(true)
    expect(ported.values).not.toBe(values)
  }
})

test('hillshadeGrid gives the kernel\'s shades on random grids, bounds and styles', () => {
  let grids = 0
  for (let round = 0; round < 600; round++) {
    const w = 3 + Math.floor(random() * 25), h = 2 + Math.floor(random() * 18), n = w * h
    const kind = round % 3
    const values: ArrayLike<number> = kind === 0 ? Float32Array.from({length: n}, value) : kind === 1 ? Float64Array.from({length: n}, () => value() * (1 + random() * 1e-6)) : Array.from({length: n}, value)
    // Ordinary bounds, bounds far beyond ±90° (the cosine's argument reduction, its large path included) and tiny ones.
    const span = [[-180, -90, 180, 90], [-30, 10, 40, 70], [0, -1e6, 360, 1e6], [-1, -3e8, 1, 3e8], [-180, 1e300, 180, 1.0000001e300], [5, -1e-9, 5.000001, 1e-9]][round % 6]
    const noData = [NaN, -32768, 0][round % 3]
    const style = round % 5 === 0 ? {...RELIEF_HILLSHADE, slope: 'east-west' as const} : round % 7 === 0 ? {...RELIEF_HILLSHADE, light: hillshadeLight(random() * 360, random() * 90), clamp: [0, 1] as [number, number]} : RELIEF_HILLSHADE
    const radiusM = [6371008.8, 1737400, 1e-300, 1e300][round % 4]
    const exaggeration = [1, 2.5, 0, -1][Math.floor(round / 4) % 4], cell = round % 2 === 0, wrap = round % 4 < 2, minCos = [.02, 1e-9, 1][round % 3]
    const light = packHillshade(style, new Float64Array(6)) as Float64Array
    const kernel = runHillshadeGrid(values, args => {args.set(span); args.set(light, 4)}, w, h, noData, radiusM, exaggeration, cell, wrap, minCos)
    const ported = hillshadeGridF32(values, w, h, span, noData, radiusM, exaggeration, cell, wrap, minCos, light)
    if (!sameBits(ported, kernel)) throw Error(`round ${round}: the port differs from the kernel`)
    grids++
  }
  expect(grids).toBe(600)
})

test('hillshadeGrid keeps its backends: the kernel\'s values by default, the TypeScript reference with ts', () => {
  const width = 40, height = 20, values = Float32Array.from({length: width * height}, (_, i) => Math.sin(i / 7) * 3000 + (i % 13 === 0 ? NaN : 0))
  const grid = {width, height, bounds: [-180, -90, 180, 90] as [number, number, number, number], values}
  const options = {radiusM: 6371008.8, registration: 'cell' as const}
  const kernel = runHillshadeGrid(values, args => {args.set(grid.bounds); packHillshade(RELIEF_HILLSHADE, args.subarray(4, 10))}, width, height, NaN, options.radiusM, 1, true, true, .02)
  expect(sameBits(hillshadeGrid(grid, options), kernel)).toBe(true)
  expect(sameBits(hillshadeGrid(grid, options, 'wasm'), kernel)).toBe(true)
  const ts = hillshadeGrid(grid, options, 'ts')
  expect(ts.length).toBe(kernel.length)
  for (let i = 0; i < ts.length; i++) expect(Number.isNaN(ts[i]) ? NaN : Math.abs(ts[i] - kernel[i]) < 1e-6).toEqual(Number.isNaN(kernel[i]) ? NaN : true)
})

test('libm cos: exact values, symmetry, the quadrant boundaries and the special values', () => {
  expect(cos(0)).toBe(1)
  expect(cos(-0)).toBe(1)
  expect(Number.isNaN(cos(NaN))).toBe(true)
  expect(Number.isNaN(cos(Infinity))).toBe(true)
  expect(Number.isNaN(cos(-Infinity))).toBe(true)
  for (const x of [1e-300, 0.5, Math.PI / 4, 1, Math.PI / 2, 2, Math.PI, 4, 3 * Math.PI / 2, 6, 2 * Math.PI, 100, 1e6, 1.6e6, 1e9, 1e22, 1e300, 1.7976931348623157e308]) {
    expect(cos(-x)).toBe(cos(x))
    // Within an ulp or two of the correctly rounded cosine, which the engine's Math.cos is close to as well.
    expect(Math.abs(cos(x) - Math.cos(x))).toBeLessThanOrEqual(4e-16 * Math.max(1, Math.abs(Math.cos(x))))
  }
})

/** The recursion that displace ran until 0.44, kept here as the reference of the loop that replaced it. */
function recursiveDisplace(ax: number, ay: number, bx: number, by: number, max: number, rough: number, hash: number, limit: number, cap: number) {
  const out: number[] = []
  let state = hash >>> 0
  const value = (s: number) => {let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const round12 = (v: number) => Number(v.toPrecision(12))
  const split = (px: number, py: number, qx: number, qy: number, depth: number): void => {
    const dx = qx - px, dy = qy - py, length = Math.sqrt(dx * dx + dy * dy)
    if (length <= max || out.length / 2 >= limit || depth > 24) return
    state = (state + 0x6d2b79f5) >>> 0
    const offset = (value(state) * 2 - 1) * rough * Math.min(1, cap / length)
    const mx = round12(px + dx / 2 - dy * offset), my = round12(py + dy / 2 + dx * offset)
    split(px, py, mx, my, depth + 1)
    out.push(mx, my)
    split(mx, my, qx, qy, depth + 1)
  }
  split(ax, ay, bx, by, 0)
  return out
}

test('displace runs the recursion it replaced, point for point', () => {
  for (let round = 0; round < 3000; round++) {
    const scale = [1e-6, 1e-3, 1, 10, 1000, 1e7][round % 6]
    const a = [(random() - .5) * scale * 10, (random() - .5) * scale * 10], b = [(random() - .5) * scale * 10, (random() - .5) * scale * 10]
    const max = scale * [0.01, 0.1, 0.5, 2][round % 4], rough = random() * .45, hash = Math.floor(random() * 4294967296)
    const limit = [0, 1, 7, 100, 4096][round % 5], cap = [Infinity, scale, scale * .01, 0][Math.floor(round / 5) % 4]
    const ported = displace(a[0], a[1], b[0], b[1], max, rough, hash, limit, cap)
    if (!sameBits(ported, recursiveDisplace(a[0], a[1], b[0], b[1], max, rough, hash, limit, cap))) throw Error(`round ${round}`)
  }
})

// 0.45: buildSearchIndex finds ASCII words in the text by hash in place of a Map by text. The fingerprint is that of
// the 0.44 build on the same documents: mixed case, accents and combining marks, ligatures, Han, kana, Hangul, astral
// and lone surrogates, words of one and two code units.
test('buildSearchIndex gives the index of 0.44', () => {
  const r = mulberry32(450)
  const alphabet = ['a', 'B', 'c', 'D', 'e', 'Z', 'q', '0', '9', 'é', 'Ä', 'ß', 'ﬁ', 'İ', '中', '文', '𠀀', '𠀁', 'ア', '한', ' ', ' ', ' ', '-', '.', '\u0301', 'Σ', 'ς', '١', 'K', 'Å', '\ud800']
  const text = (n: number) => {let s = ''; for (let i = 0; i < n; i++) s += alphabet[Math.floor(r() * (r() < .7 ? 9 : alphabet.length))]; return s}
  const docs = Array.from({length: 600}, (_, i) => ({ref: `r${i}`, kind: i % 3 ? 'entity:place' : undefined, fields: {name: text(1 + i % 12), alias: [text(3), text(5)], body: text(i % 7 * 60), [`f${i % 3}`]: text(20)}}))
  const index = buildSearchIndex(docs)
  expect(index.terms.length).toBe(10670)
  expect(createHash('sha256').update(JSON.stringify(index)).digest('hex').slice(0, 16)).toBe('2264cdc386991a4b')
  const cafe = buildSearchIndex([{ref: 'a', fields: {name: 'CAFE Café cafe ÇA ça Ab ab x X'}}])
  expect(cafe.terms).toEqual(['ab', 'ca', 'cafe', 'x'])
  expect(cafe.counts).toEqual([1, 1, 1, 1])
})
