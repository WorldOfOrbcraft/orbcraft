import {expect, test} from 'bun:test'
import {naturalFragment} from '../../src/gpu/discs/natural'
import {atmosphereScatteringGLSL} from '../../src/gpu/atmosphereScattering'
import {oceanGLSL} from '../../src/gpu/realism/ocean'
import {nightGLSL} from '../../src/gpu/realism/night'
import {cloudLayerGLSL} from '../../src/gpu/realism/clouds'
import {realismFeatures, realismHalo, realismHaloFor, realismHeader, realismHeaderFor, realismLighting, realismLightingFor, REALISM_ALL,
  REALISM_FEATURES} from '../../src/gpu/discs/realism'
import {programFor, REALISM_FULL, REALISM_SHIFT, REALISM_VARIANT, type DiscProgram, type DiscPrograms} from '../../src/gpu/discs/programs'
import {clearPlanetCanvasCaches, drawPlanetCanvas, drawPlanetsCanvas, planetCanvasStats, planetFallbackSamples, planPlanetRaster, rasterPlanetDisc} from '../../src/gpu/planetDiscs'
import * as discEntry from '../../src/gpu/planetDiscs'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const fnv = (s: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0}
  return h.toString(16).padStart(8, '0')
}

// FNV-1a of the 0.49.0 physical sources, naturalFragment(strokes, field, mapped, water, true) for the 32 combinations
// (variant bits 0, 2, 3, 4), computed from the 0.49.0 tree.
const SOURCES_0490 = ['cbf450de', 'fe8df3d0', 'cbf450de', 'fe8df3d0', 'b539dfcd', 'b60952c3', 'b539dfcd', 'b60952c3', '14fcf2cc', '44f9f492', '14fcf2cc',
  '44f9f492', 'af59f629', '0817e123', 'af59f629', '0817e123', 'bb36dc5b', '76803669', 'bb36dc5b', '76803669', '9a631246', 'e63bb3c0', '9a631246', 'e63bb3c0',
  'bf4b669f', '3dfefcf1', 'bf4b669f', '3dfefcf1', 'fb9f06d4', 'a43566e2', 'fb9f06d4', 'a43566e2']
const fragment = (v: number, realism: boolean | number) => naturalFragment(!!(v & 1), !!(v & 4), !!(v & 8), !!(v & 16), realism)

test('the physical program with every feature is the 0.49 source to the byte', () => {
  for (let v = 0; v < 32; v++) {
    expect(fnv(fragment(v, true))).toBe(SOURCES_0490[v])
    expect(fragment(v, REALISM_ALL)).toBe(fragment(v, true))
  }
  expect(realismHeaderFor(REALISM_ALL)).toBe(realismHeader)
  expect(realismHaloFor(REALISM_ALL)).toBe(realismHalo)
  expect(realismLightingFor(true, 'X', REALISM_ALL)).toBe(realismLighting(true, 'X'))
  // Without realism nothing changes either (`false`), and mask 0 is still the physical program.
  expect(fragment(2, false)).not.toContain('ocRealism')
  expect(fragment(2, 0)).toContain('uniform vec4 ocRealism')
})

test('each feature mask compiles only its own code, balanced and complete', () => {
  const marker = (glsl: string) => glsl.match(/\b(oc\w+)\s*\(/)![1]
  const chunks = {air: [atmosphereScatteringGLSL, 'ocAirObserver'], ocean: [oceanGLSL, 'ocOceanGlint'], night: [nightGLSL, 'ocNightMaskSample'],
    clouds: [cloudLayerGLSL, 'ocCloudDeck']} as const
  const sizes: number[] = []
  for (let mask = 0; mask <= REALISM_ALL; mask++) for (const v of [2, 3, 6, 26, 23]) {
    const src = fragment(v, mask)
    let depth = 0
    for (const ch of src) {if (ch === '{') depth++; else if (ch === '}') {depth--; expect(depth).toBeGreaterThanOrEqual(0)}}
    expect(depth).toBe(0)
    for (const [name, [glsl, use]] of Object.entries(chunks)) {
      const on = Boolean(mask & REALISM_FEATURES[name as keyof typeof REALISM_FEATURES])
      expect(src.includes(glsl)).toBe(on)
      // No call into a feature that is not compiled in.
      expect(new RegExp(`\\b${marker(glsl)}\\s*\\(`).test(src)).toBe(on)
      expect(new RegExp(`\\b${use}\\s*\\(`).test(src)).toBe(on)
    }
    if (v === 26) sizes[mask] = src.length
  }
  // A single feature is smaller than all four; physical photometry alone is the smallest.
  for (let mask = 1; mask < REALISM_ALL; mask++) expect(sizes[mask]).toBeLessThan(sizes[REALISM_ALL])
  expect(Math.min(...sizes)).toBe(sizes[0])
})

test('realismFeatures reads the options; program keys keep the 0.49 bits below bit 10', () => {
  expect(realismFeatures({radiusM: 1})).toBe(0)
  expect(realismFeatures({radiusM: 1, air: {} as never, clouds: {}})).toBe(REALISM_FEATURES.air | REALISM_FEATURES.clouds)
  expect(REALISM_FULL).toBe(REALISM_VARIANT | 15 << 10)
  expect(REALISM_SHIFT).toBe(10)
})

test('programFor: a linked program with more features stands in for a smaller one, then the natural material', () => {
  const compiled = new Map<number, DiscProgram | false | undefined>()
  const requested: number[] = []
  const fake = (key: number) => ({program: {key} as unknown as WebGLProgram, uniforms: {} as DiscProgram['uniforms']})
  const programs = {
    preview: 0, deferred: true,
    get(v: number) {requested.push(v); return compiled.get(v)},
    peek(v: number) {return compiled.get(v) || undefined},
  } as unknown as DiscPrograms
  const natural = 2 | 8 | 16, air = natural | REALISM_VARIANT | REALISM_FEATURES.air << REALISM_SHIFT
  // Nothing linked yet: falls back to the natural material (and asks for it), never to a key with feature bits.
  compiled.set(natural, fake(natural))
  let choice = programFor(programs, air, 0, false)
  expect(choice.variant).toBe(natural)
  expect(requested).toContain(air)
  expect(requested.every(k => k === air || !(k & (15 << REALISM_SHIFT)))).toBe(true)
  // The full program has linked (another disc used it): it draws the air-only disc with the same picture.
  const full = natural | REALISM_FULL
  compiled.set(full, fake(full))
  choice = programFor(programs, air, 0, false)
  expect(choice.variant).toBe(full)
  expect(choice.compiled).toBe(compiled.get(full))
  // The air program itself is preferred once it links.
  compiled.set(air, fake(air))
  expect(programFor(programs, air, 0, false).variant).toBe(air)
  // A program that lacks a wanted feature never stands in.
  const ocean = natural | REALISM_VARIANT | (REALISM_FEATURES.air | REALISM_FEATURES.ocean) << REALISM_SHIFT
  compiled.delete(full)
  expect(programFor(programs, ocean, 0, false).variant).toBe(natural)
})

const disc = (x: number, radius: number, extra: Partial<PlanetDisc> = {}): PlanetDisc =>
  ({x, y: 100, radius, seed: 3, angle: 0, biome: 'desert', color: '#806040', accent: '#c0a070', shadow: '#201810', atmosphere: 0, ...extra})

test('planetFallbackSamples shares a frame budget by area within the floor and ceiling', () => {
  const discs = [disc(100, 80), disc(300, 40), disc(400, 5), disc(0, Number.NaN), disc(50, 10, {opacity: 0})]
  const samples = planetFallbackSamples(discs)
  expect(samples[3]).toBe(0)
  expect(samples[4]).toBe(0)
  // Area 6400 : 1600 : 25 of 24 000, the small one lifted to the 3 000 floor.
  expect(samples[0]).toBe(Math.round(24000 * 6400 / 8025))
  expect(samples[1]).toBe(Math.round(24000 * 1600 / 8025))
  expect(samples[2]).toBe(3000)
  // A single disc gets the whole budget, capped by the steady-state count; options are honoured.
  expect(planetFallbackSamples([disc(100, 80)])).toEqual([24000])
  expect(planetFallbackSamples([disc(100, 80)], {frameSamples: 1e5})).toEqual([32000])
  expect(planetFallbackSamples([disc(100, 80), disc(300, 1)], {frameSamples: 8000, minSamples: 2000, maxSamples: 5000})).toEqual([5000, 2000])
  // The halo counts: an atmosphere widens the share.
  const [thin, thick] = planetFallbackSamples([disc(100, 50), disc(300, 50, {atmosphere: 1})])
  expect(thick).toBeGreaterThan(thin)
})

test('the CPU raster is public on ./gpu/planet-discs and plans from a bare canvas size', () => {
  expect(discEntry.rasterPlanetDisc).toBe(rasterPlanetDisc)
  expect(discEntry.planPlanetRaster).toBe(planPlanetRaster)
  const body = disc(68, 60)
  const raster = planPlanetRaster(body, {canvas: {width: 136, height: 136}}, 136 * 136)!
  expect(raster.step).toBe(1)
  const out = new Uint8ClampedArray(raster.width * raster.height * 4)
  // The return value counts covered pixels: about the disc's area, never the corners of the box.
  const covered = rasterPlanetDisc(body, raster, out)
  expect(covered).toBeGreaterThan(Math.PI * 60 * 60 * 0.9)
  expect(covered).toBeLessThan(raster.width * raster.height)
  expect(out[3]).toBe(0)
  const centre = ((Math.floor(100 - raster.top) * raster.width) + Math.floor(68 - raster.left)) * 4
  expect(out[centre + 3]).toBe(255)
})

test('scratch surfaces: one ImageData per raster size, reused; cpu asks for willReadFrequently and gets the same raster', () => {
  const contexts: unknown[] = []
  const puts: Uint8ClampedArray[] = []
  class FakeOffscreen {
    constructor(public width: number, public height: number) {}
    getContext(_kind: string, options?: unknown) {
      contexts.push(options)
      return {createImageData: (w: number, h: number) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
        putImageData: (image: {data: Uint8ClampedArray}) => puts.push(image.data.slice()), clearRect() {}}
    }
  }
  const previous = (globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas
  ;(globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas = FakeOffscreen
  const ctx = {
    canvas: {width: 600, height: 300}, globalAlpha: 1, imageSmoothingEnabled: true,
    getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    save() {}, restore() {}, beginPath() {}, arc() {}, fill() {}, drawImage() {}, createRadialGradient: () => ({addColorStop() {}}), fillStyle: '',
  }
  try {
    // Scratch surfaces are module state: start from none, made with this fake.
    clearPlanetCanvasCaches()
    const discs = [disc(100, 80), disc(300, 40), disc(450, 20)]
    drawPlanetsCanvas(ctx as never, discs)
    const after = planetCanvasStats().imageAllocations
    // Three frames more allocate nothing: each size keeps its buffer.
    for (let frame = 0; frame < 3; frame++) drawPlanetsCanvas(ctx as never, discs)
    expect(planetCanvasStats().imageAllocations).toBe(after)
    puts.length = 0
    drawPlanetCanvas(ctx as never, discs[1], {samples: 5000})
    drawPlanetCanvas(ctx as never, discs[1], {samples: 5000, scratch: 'cpu'})
    expect(contexts).toContainEqual({willReadFrequently: true})
    expect(puts).toHaveLength(2)
    expect(puts[1]).toEqual(puts[0])
  } finally {
    ;(globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas = previous
    clearPlanetCanvasCaches()
  }
})
