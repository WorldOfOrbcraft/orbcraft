import {expect, test} from 'bun:test'
import {clearPlanetCanvasCaches, rasterPlanetDisc, type DiscRaster} from '../../src/gpu/discs/canvas'
import {naturalFragment} from '../../src/gpu/discs/natural'
import {discFragment, discNoise, discNoiseFor} from '../../src/gpu/discs/shaders'
import {discUnits} from '../../src/gpu/discs/textureUnits'
import {checkDiscWaterMask, createDiscWaterMask, waterMaskFits, type DiscWaterMask} from '../../src/gpu/discs/waterMask'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const colourRule = 'uBiome == 0 && srgb.b > max(srgb.r*1.3,srgb.g*.92) ? 1.0 : 0.0'

test('discs without a mask compile exactly the previous sources; mask variants replace only the colour rule', () => {
  expect(discNoiseFor(false)).toBe(discNoise)
  for (const strokes of [false, true]) {
    expect(discFragment(strokes, false)).toBe(discFragment(strokes))
    const masked = discFragment(strokes, true)
    expect(masked).not.toContain(colourRule)
    expect(masked).toContain('float ocean = surfaceWaterSample(n);')
    expect(masked).toContain('uniform sampler2D surfaceWater;')
    // Alpha, specular, slope and glow still follow the observed colour exactly as before.
    for (const line of ['albedo = mix(albedo,srgb,a);', 'water = mix(water,ocean,a);', 'spec = mix(spec,.035+.57*ocean,a);'])
      expect(masked).toContain(line)
    // Only the classification differs.
    expect(masked.replace(/\nuniform sampler2D surfaceWater;[\s\S]*?\n}/, '').replace('surfaceWaterSample(n)', colourRule))
      .toBe(discFragment(strokes))
  }
  for (const field of [false, true]) for (const mapped of [false, true]) for (const strokes of [false, true]) {
    const plain = naturalFragment(strokes, field, mapped), masked = naturalFragment(strokes, field, mapped, true)
    expect(naturalFragment(strokes, field, mapped, false)).toBe(plain)
    expect(plain).toContain(colourRule)
    expect(masked).not.toContain(colourRule)
    expect(masked).toContain('surfaceWaterSample(n)')
  }
})

test('all disc layers fit separate units, including coverage and the dynamic water plane', () => {
  const units = Object.values(discUnits)
  expect(new Set(units).size).toBe(units.length)
  expect(Math.min(...units)).toBe(0)
  expect(Math.max(...units)).toBeLessThan(16)
  expect([discUnits.bakeLayer, discUnits.bakeMaterial, discUnits.bakeSlope]).toEqual([0, 1, 2])
  expect(discUnits.motion - discUnits.field).toBe(1)
})

test('a mask is built from a classification without touching it, and ice cover is never open water', () => {
  const water = Uint8Array.from([1, 1, 0, 1, 0, 0, 1, 1]), ice = Float32Array.from([0, 0.5, 2, 1, 0, 0, 3000, 0.99])
  const [w0, i0] = [water.slice(), ice.slice()]
  const {mask, open, covered} = createDiscWaterMask({width: 4, height: 2, water, ice})
  expect(Array.from(mask.data)).toEqual([255, 255, 0, 0, 0, 0, 0, 255])
  expect({open, covered}).toEqual({open: 3, covered: 2})
  expect(water).toEqual(w0)
  expect(ice).toEqual(i0)
  expect(Array.from(createDiscWaterMask({width: 4, height: 2, water}).mask.data)).toEqual([255, 255, 0, 255, 0, 0, 255, 255])
  expect(() => createDiscWaterMask({width: 4, height: 3, water: new Uint8Array(12)})).toThrow(RangeError)
  expect(() => createDiscWaterMask({width: 4, height: 2, water: new Uint8Array(7)})).toThrow(RangeError)
  expect(() => createDiscWaterMask({width: 4, height: 2, water, ice: new Float32Array(3)})).toThrow(RangeError)
  expect(() => checkDiscWaterMask({width: 4, height: 2, data: new Uint8Array(9)})).toThrow(RangeError)
  expect(() => checkDiscWaterMask({width: 6, height: 2, data: new Uint8Array(12)})).toThrow(RangeError)
  const image = {width: 4, height: 2} as HTMLCanvasElement
  expect(waterMaskFits(mask, image)).toBe(true)
  expect(waterMaskFits(mask, {width: 8, height: 4} as HTMLCanvasElement)).toBe(false)
})

// The Canvas fallback, with a fake 2D context serving a known observed image (as in disc-canvas.spec.ts).
const W = 64, H = 32
function withImage<T>(pixels: Uint8ClampedArray, run: (source: HTMLCanvasElement) => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas')
  class Canvas {getContext() {return {drawImage() {}, getImageData() {return {width: W, height: H, data: pixels}}}}}
  try {
    Object.defineProperty(globalThis, 'OffscreenCanvas', {value: Canvas, configurable: true})
    clearPlanetCanvasCaches()
    return run({width: W, height: H} as HTMLCanvasElement)
  } finally {
    clearPlanetCanvasCaches()
    if (original) Object.defineProperty(globalThis, 'OffscreenCanvas', original)
    else Reflect.deleteProperty(globalThis, 'OffscreenCanvas')
  }
}
const base: PlanetDisc = {x: 60, y: 60, radius: 50, seed: 3, angle: 0.4, pitch: 0.3, biome: 'ocean', color: '#2a5a8a',
  accent: '#a9e7f2', shadow: '#09131f', atmosphere: 0, natural: true, light: [0.2, 0.3, 0.93]}
function render(disc: PlanetDisc) {
  const raster: DiscRaster = {left: 5, top: 5, width: 110, height: 110, step: 1}
  const out = new Uint8ClampedArray(raster.width * raster.height * 4)
  // Procedural maps refine over calls; start each comparison from the same cache state.
  clearPlanetCanvasCaches()
  rasterPlanetDisc(disc, raster, out)
  return out
}
const filled = (rgba: number[]) => {
  const data = new Uint8ClampedArray(W * H * 4)
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i)
  return data
}
const maskOf = (value: number, width = W, height = H): DiscWaterMask => ({width, height, data: new Uint8Array(width * height).fill(value)})
const changed = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n}

test('Canvas: shallow sea painted (153,219,197) reads as land by colour and as water with the mask', () => {
  // The painter's 0 m ocean colour fails b > .92 g: the colour rule calls it land.
  for (const opaque of [false, true]) withImage(filled([153, 219, 197, 255]), source => {
    const disc = {...base, surfaceImage: source, opaqueSurface: opaque}
    const plain = render(disc)
    expect(Bun.hash(render({...disc, surfaceWater: maskOf(0)}))).toBe(Bun.hash(plain))
    const sea = render({...disc, surfaceWater: maskOf(255)})
    expect(changed(sea, plain)).toBeGreaterThan(500)
    // Mismatched size: not applied.
    expect(Bun.hash(render({...disc, surfaceWater: maskOf(255, 2 * W, 2 * H)}))).toBe(Bun.hash(plain))
  })
})

test('Canvas: where the mask agrees with the colour rule nothing changes; transparent texels ignore it', () => {
  withImage(filled([9, 37, 67, 255]), source => {
    const disc = {...base, surfaceImage: source}
    expect(Bun.hash(render({...disc, surfaceWater: maskOf(255)}))).toBe(Bun.hash(render(disc)))
  })
  // White ice: the colour rule says land, the mask (ice cover is never open water) says the same.
  withImage(filled([246, 249, 247, 255]), source => {
    const disc = {...base, surfaceImage: source}
    expect(Bun.hash(render({...disc, surfaceWater: maskOf(0)}))).toBe(Bun.hash(render(disc)))
  })
  // Alpha 0: the procedural ground shows and the mask has no say.
  withImage(filled([153, 219, 197, 0]), source => {
    const disc = {...base, surfaceImage: source}
    expect(Bun.hash(render({...disc, surfaceWater: maskOf(255)}))).toBe(Bun.hash(render(disc)))
  })
})

test('Canvas: the mask is sampled across the antimeridian without a seam', () => {
  // Water only in the first and last column: the band straddles 180°, symmetric about it.
  withImage(filled([153, 219, 197, 255]), source => {
    const mask = maskOf(0)
    for (let y = 0; y < H; y++) {mask.data[y * W] = 255; mask.data[y * W + W - 1] = 255}
    const disc = {...base, pitch: 0, angle: Math.PI, light: [0, 0, 1] as [number, number, number], surfaceImage: source, surfaceWater: mask}
    const out = render(disc), plain = render({...disc, surfaceWater: undefined})
    // Rows at the equator: differences are symmetric about the disc centre column (x = 60 → raster column 55).
    const row = 55, left: number[] = [], right: number[] = []
    for (let k = 1; k < 8; k++) for (const [list, x] of [[left, 55 - k], [right, 54 + k]] as const) {
      const o = (row * 110 + x) * 4
      list.push(Math.abs(out[o] - plain[o]) + Math.abs(out[o + 1] - plain[o + 1]) + Math.abs(out[o + 2] - plain[o + 2]))
    }
    expect(Math.max(...left)).toBeGreaterThan(0)
    for (let k = 0; k < left.length; k++) expect(Math.abs(left[k] - right[k])).toBeLessThanOrEqual(3)
  })
})
