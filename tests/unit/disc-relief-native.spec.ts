// createDiscRelief through native/compute/disc_relief.rs against its TypeScript path (no
// WebAssembly in the realm): the same bytes for every sample type, band split, seam, pole,
// water plane, missing value and overflow, with the input untouched.
import {expect, test} from 'bun:test'
import {createDiscRelief, loadDiscReliefKernel, type DiscReliefInput} from '../../src/gpu/discs/relief'
import {resolveHillshadeGrid} from '../../src/terrain/hillshade'
import {DISC_RELIEF_NATIVE_COLD_CELLS, discReliefMemoryBytes, discReliefNative, useDiscReliefNative} from '../../src/native/discRelief'

// 0.44: the kernel is a chunk loaded on demand; until it is, createDiscRelief runs in TypeScript.
expect(await loadDiscReliefKernel()).toBe(true)

const withoutWasm = <T>(f: () => T): T => {
  const saved = globalThis.WebAssembly
  // @ts-expect-error a realm without WebAssembly
  globalThis.WebAssembly = undefined
  try {return f()} finally {globalThis.WebAssembly = saved}
}
/** The kernel whatever the grid size, as createDiscRelief calls it. */
const native = (input: DiscReliefInput) => {
  const {width, height, samples, radiusM, exaggeration = 1, waterLevelM} = input
  const {minCos} = resolveHillshadeGrid({width, height, bounds: [-180, -90, 180, 90]}, {registration: 'cell', radiusM, exaggeration})
  const noData = input.noData ?? (samples instanceof Int16Array ? -32768 : undefined)
  const out = new Uint8Array(width * height * 2)
  expect(discReliefNative({width, height, samples, radiusM, noData, waterLevelM, exaggeration, minCos}, out)).toBe(true)
  return out
}
const same = (input: DiscReliefInput) => {
  const copy = Array.from(input.samples as ArrayLike<number>)
  const reference = withoutWasm(() => createDiscRelief(input)).slopes
  const kernel = native(input)
  let first = -1
  for (let i = 0; i < reference.length && first < 0; i++) if (reference[i] !== kernel[i]) first = i
  expect(first).toBe(-1)
  expect(createDiscRelief(input).slopes).toEqual(reference)
  expect(Array.from(input.samples as ArrayLike<number>)).toEqual(copy)
  return reference
}
let seed = 1
const rand = () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed >>> 0) / 2 ** 32)
/** Rough relief: craters, negative basins, a seam cliff, polar extremes. */
const terrain = (w: number, h: number, scale = 1) => Array.from({length: w * h}, (_, i) => {
  const x = i % w, y = Math.floor(i / w)
  return Math.round(scale * (3000 * Math.sin(x * .7) * Math.cos(y * 1.3) - 1500 + 900 * rand() + (x === 0 ? 4000 : 0) + (y === 0 || y === h - 1 ? -7000 : 0)))
})
const holes = <T extends {length: number; [i: number]: number}>(g: T, value: number, rate = .04) => {
  for (let i = 0; i < g.length; i++) if (rand() < rate) g[i] = value
  return g
}

test('the cold-start rule compiles only for large grids; a compiled kernel serves every size', () => {
  if (discReliefMemoryBytes() === 0) {
    expect(useDiscReliefNative(16 * 8)).toBe(false)
    expect(useDiscReliefNative(DISC_RELIEF_NATIVE_COLD_CELLS)).toBe(true)
  }
  same({width: 8, height: 4, radiusM: 1737400, samples: Int16Array.from(terrain(8, 4))})
  expect(discReliefMemoryBytes()).toBeGreaterThan(0)
  expect(useDiscReliefNative(4 * 2)).toBe(true)
  expect(withoutWasm(() => useDiscReliefNative(1 << 24))).toBe(false)
})

test('Int16, Float32, Float64, other typed arrays and plain arrays give the TypeScript bytes', () => {
  for (const [w, h] of [[4, 2], [6, 3], [64, 32], [1024, 512]] as const) {
    const base = terrain(w, h)
    // 1024 × 512 spans several row bands for every sample size (256 KiB of input per band).
    same({width: w, height: h, radiusM: 1737400, samples: holes(Int16Array.from(base), -32768)})
    same({width: w, height: h, radiusM: 6371008.8, samples: holes(Float32Array.from(base, v => v + .25), NaN), waterLevelM: 0})
    same({width: w, height: h, radiusM: 3389500, samples: holes(Float64Array.from(base, v => v * 1.1), -9999), noData: -9999, exaggeration: 3.7})
    same({width: w, height: h, radiusM: 2439400, samples: Uint16Array.from(base, v => v + 9000), noData: 9000})
    same({width: w, height: h, radiusM: 2439400, samples: Int32Array.from(base), waterLevelM: -800, exaggeration: .5})
  }
  // Anything but a number is missing in TypeScript (Number.isFinite), and so in the kernel.
  const plain: unknown[] = terrain(32, 16)
  plain[5] = null; plain[40] = '12'; plain[77] = undefined; plain[100] = Infinity
  same({width: 32, height: 16, radiusM: 1e6, samples: plain as number[]})
})

test('seam, poles, water, missing neighbours, zero and overflowing slopes', () => {
  const w = 16, h = 8
  // Missing on both sides of the seam, at the poles, and next to water.
  const g = Float32Array.from(terrain(w, h))
  for (const i of [0, w - 1, w, 2 * w - 1, 3, w * (h - 1) + 5, w * 4 + 7]) g[i] = NaN
  for (const water of [undefined, 0, -2000, 1e5]) for (const exaggeration of [0, 1, 2.5, 1e3])
    same({width: w, height: h, radiusM: 1737400, samples: g, waterLevelM: water, exaggeration})
  // Slopes beyond ±127 steps and quotients that overflow to ±Infinity stay finite-or-neutral as in TypeScript.
  const huge = new Float64Array(w * h).map((_, i) => i % 3 ? 1.7e308 : -1.7e308)
  same({width: w, height: h, radiusM: 1, samples: huge})
  same({width: w, height: h, radiusM: 1, samples: huge, exaggeration: 0})
  // Flat, -0 and a lone valid cell surrounded by missing values.
  same({width: w, height: h, radiusM: 1e6, samples: new Float64Array(w * h).fill(-0)})
  const lone = new Int16Array(w * h).fill(-32768); lone[3 * w + 4] = 500
  same({width: w, height: h, radiusM: 1e6, samples: lone})
  // An Int16 grid with an explicit sentinel other than -32768 keeps -32768 as a height.
  same({width: w, height: h, radiusM: 1e6, samples: Int16Array.from(terrain(w, h)).fill(-32768, 20, 30), noData: 0})
})

test('fuzz: random sizes, radii, exaggerations, holes and water against TypeScript', () => {
  for (let k = 0; k < 40; k++) {
    const h = 2 + Math.floor(rand() * 40), w = 2 * h, base = terrain(w, h, rand() * 3)
    const samples = k % 3 === 0 ? holes(Int16Array.from(base), -32768, rand() * .3)
      : k % 3 === 1 ? holes(Float32Array.from(base, v => v + rand()), NaN, rand() * .3) : holes(Float64Array.from(base, v => v / 7), NaN, rand() * .3)
    same({width: w, height: h, radiusM: 1e3 + rand() * 7e6, samples, exaggeration: rand() < .3 ? 1 : rand() * 5,
      ...(rand() < .5 ? {waterLevelM: Math.round(rand() * 2000 - 1000)} : {})})
  }
})

test('without WebAssembly createDiscRelief stays on the TypeScript path', () => {
  const input = {width: 1024, height: 512, radiusM: 1737400, samples: Int16Array.from(terrain(1024, 512))}
  const expected = native(input)
  expect(withoutWasm(() => createDiscRelief(input)).slopes).toEqual(expected)
})

test('a caller can opt out of a warm kernel or request it on a small grid', () => {
  const dem = {width: 8, height: 4, radiusM: 6371000, samples: Float32Array.from(terrain(8, 4))}
  const a = createDiscRelief({...dem, backend: 'wasm'})
  expect(useDiscReliefNative(32, 'wasm')).toBe(true)
  expect(useDiscReliefNative(32, 'ts')).toBe(false)
  expect(createDiscRelief({...dem, backend: 'ts'}).slopes).toEqual(a.slopes)
  expect(withoutWasm(() => createDiscRelief({...dem, backend: 'wasm'})).slopes).toEqual(a.slopes)
})
