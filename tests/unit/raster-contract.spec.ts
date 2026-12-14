// Contracts between the backends of one concept (docs/raster-0230.md, audit groups 8, 9, 11, 12, 23, 25).
// Sources are imported directly: since 0.23 every synchronous kernel is a base64 module, so no
// Vite `?url&inline` plugin is needed under Bun.
import {test, expect} from 'bun:test'
import {readFileSync, readdirSync} from 'node:fs'
import {geoMollweideRaw} from 'd3-geo-projection'
import {sampleElevation, bilinearAt, type ElevationGrid} from '../../src/terrain/grid.ts'
import {shadeTerrainPoints, renderTerrain} from '../../src/terrain/render.ts'
import {elevationColor, elevationPalette, elevationPaletteNames, registerElevationPalette, reliefPalette, scalarPaletteTable, archipelagoPalette, basaltPalette, icePalette} from '../../src/terrain/palette.ts'
import {hillshadeFactor, hillshadeLight, RELIEF_HILLSHADE, DETAIL_HILLSHADE} from '../../src/terrain/hillshade.ts'
import {detailPixels, sampleTerrain} from '../../src/terrain/terrainDetail.ts'
import {surfacePainter} from '../../src/terrain/surface.ts'
import {terrainGenerator, terrainGeneratorIds, generateTerrain, registerTerrainGenerator} from '../../src/terrain/procedural.ts'
import {valueNoiseTerrain, valueNoiseGenerator} from '../../src/terrain/valueNoise.ts'
import {prepare} from '../../src/production/scene.ts'
import {hasWasm, nativeKernels} from '../../src/native/index.ts'
import {mollweideFrame} from '../../src/projections/by-id/mollweide.ts'
import {mollweideRaw} from '../../src/projections/raws.ts'

const random = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
type Bounds = [number, number, number, number]
const grid = (width: number, height: number, bounds: Bounds, value: (x: number, y: number) => number, noData?: number): ElevationGrid =>
  ({width, height, bounds, noData, values: Float32Array.from({length: width * height}, (_, i) => value(i % width, Math.floor(i / width)))})
/** Byte = elevation: a palette that turns the kernel's colour into its sample. */
const identity = [[0, [0, 0, 0]], [255, [255, 255, 255]]] as const

function points(n: number, bounds: Bounds, seed: number) {
  const r = random(seed), [w, s, e, nn] = bounds, out = new Float64Array(2 * n)
  for (let i = 0; i < n; i++) {
    // Inside, just outside, and whole turns away (the seam rule).
    out[2 * i] = w - 5 + r() * (e - w + 10) + 360 * Math.floor(r() * 3 - 1)
    out[2 * i + 1] = s - 2 + r() * (nn - s + 4)
  }
  return out
}

test('group 12: one bilinear sampler: Rust (sample.rs via shade) and TypeScript agree on wrap, coverage and no-data', () => {
  for (const [bounds, noData] of [[[-180, -90, 180, 90], undefined], [[150, -40, 230, 35], -9999], [[-20, 10, 40, 60], 7]] as [Bounds, number | undefined][]) {
    const g = grid(37, 19, bounds, (x, y) => (x * 7 + y * 13) % 250 + .25, noData)
    if (noData !== undefined) for (let i = 5; i < g.values.length; i += 23) g.values[i] = noData
    g.values[40] = NaN
    const p = points(4000, bounds, 7)
    const wasm = shadeTerrainPoints(g, p, {radiusM: 1e6, hillshade: false, palette: identity}, 'wasm')
    const ts = shadeTerrainPoints(g, p, {radiusM: 1e6, hillshade: false, palette: identity}, 'ts')
    let covered = 0
    for (let i = 0; i < p.length / 2; i++) {
      const value = sampleElevation(g, p[2 * i], p[2 * i + 1])
      expect(wasm[4 * i + 3]).toBe(value === null ? 0 : 255)
      if (value === null) continue
      covered++
      // Bytes round half to even in both; the sample itself is the same double.
      expect(Math.abs(wasm[4 * i] - value)).toBeLessThanOrEqual(.5 + 1e-9)
    }
    expect(covered).toBeGreaterThan(1000)
    expect([...ts]).toEqual([...wasm])
  }
})

test('sampleTerrain keeps its global, clamped semantics on the shared bilinear kernel', () => {
  // The 0.22 implementation, verbatim.
  const legacy = (field: Float32Array, width: number, height: number, lon: number, lat: number, offset = 0) => {
    const x = ((lon + 180) % 360 + 360) % 360 / 360 * (width - 1), y = Math.max(0, Math.min(height - 1, (90 - lat) / 180 * (height - 1))), x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), fx = x - x0, fy = y - y0
    const top = field[offset + y0 * width + x0] * (1 - fx) + field[offset + y0 * width + x1] * fx, bottom = field[offset + y1 * width + x0] * (1 - fx) + field[offset + y1 * width + x1] * fx
    return top * (1 - fy) + bottom * fy
  }
  const field = Float32Array.from({length: 3 + 73 * 37}, (_, i) => Math.sin(i * .37) * 3000), r = random(3)
  for (let i = 0; i < 5000; i++) {
    const lon = r() * 1080 - 540, lat = r() * 220 - 110
    expect(sampleTerrain(field, 73, 37, lon, lat, 3)).toBeCloseTo(legacy(field, 73, 37, lon, lat, 3), 9)
  }
  expect(bilinearAt(Float32Array.of(0, 10, 20, 30), 2, .5, .5)).toBe(15)
  expect(bilinearAt(Float32Array.of(0, NaN, 20, 30), 2, .5, .5)).toBeNaN()
})

test('group 8: elevation palettes: registry, TypeScript and Rust colours agree for every built-in', () => {
  expect(elevationPaletteNames()).toEqual(expect.arrayContaining(['relief', 'archipelago', 'basalt', 'ice', 'detail-land', 'detail-ocean', 'detail-ice']))
  const g = grid(201, 3, [-180, -1, 180, 1], x => -8000 + x * 80)
  const p = new Float64Array(2 * 801)
  for (let i = 0; i <= 800; i++) p[2 * i] = -180 + i * .45
  for (const name of elevationPaletteNames()) {
    const stops = elevationPalette(name)
    const wasm = shadeTerrainPoints(g, p, {radiusM: 1e6, hillshade: false, palette: name}, 'wasm')
    for (let i = 0; i <= 800; i++) {
      const rgb = elevationColor(stops, sampleElevation(g, p[2 * i], 0)!)
      for (let c = 0; c < 3; c++) expect(Math.abs(wasm[4 * i + c] - rgb[c])).toBeLessThanOrEqual(.5 + 1e-9)
    }
  }
  expect(() => registerElevationPalette('bad', [[0, [0, 0, 0]], [0, [1, 1, 1]]])).toThrow()
  registerElevationPalette('test-two', [[-1, [0, 0, 255]], [1, [255, 0, 0]]])
  expect(elevationColor(elevationPalette('test-two'), 0)).toEqual([127.5, 0, 127.5])
  expect(() => elevationPalette('missing')).toThrow('Unknown elevation palette')
})

test('group 8: the production palettes are the registry palettes', () => {
  // src/production/materials.ts keeps its own table until the production line switches to the registry.
  const source = readFileSync('src/production/materials.ts', 'utf8')
  const hex = (name: string) => [...source.match(new RegExp(name + ': \\[([^\\]]+)\\]'))![1].matchAll(/0x([0-9a-f]{6})/g)].map(m => parseInt(m[1], 16))
  const stops = JSON.parse(source.match(/const stops = (\[[^\]]+\])/)![1])
  for (const [name, palette] of [['archipelago', archipelagoPalette], ['basalt', basaltPalette], ['ice', icePalette]] as const) {
    expect(palette.map(s => s[0])).toEqual(stops)
    expect(palette.map(([, [r, g, b]]) => r << 16 | g << 8 | b)).toEqual(hex(name))
  }
})

test('group 25: GPU scalar palette table interpolates in sRGB like the CPU compositor', () => {
  const colors = ['#123', '#0bf', '#fad', '#000000', '#ffffff']
  const parsed = colors.map(c => {const s = c.slice(1), h = s.length === 3 ? [...s].map(d => d + d).join('') : s; return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]})
  const table = scalarPaletteTable(parsed)
  const g = grid(2, 2, [-1, -1, 1, 1], () => 0)
  for (let i = 0; i < 256; i++) {
    g.values.fill(i / 255)
    const out = new Uint8ClampedArray(4)
    surfacePainter([{id: 's', kind: 'scalar', grid: g, domain: [0, 1], palette: colors, opacity: 1}])(out, 0, [0, 0])
    for (let c = 0; c < 3; c++) expect(Math.abs(out[c] - table[4 * i + c])).toBeLessThanOrEqual(1)
  }
})

test('group 9: hillshade: Rust gradient and east-west modes match the TypeScript contract within a byte', () => {
  const bounds: Bounds = [-180, -80, 180, 80]
  const g = grid(181, 81, bounds, (x, y) => 2500 * Math.sin(x * .21) * Math.cos(y * .17) + 900)
  for (let i = 0; i < 300; i++) g.values[(i * 97) % g.values.length] = -9999
  g.noData = -9999
  const p = points(6000, bounds, 11)
  for (const style of [RELIEF_HILLSHADE, {...RELIEF_HILLSHADE, slope: 'east-west' as const}, DETAIL_HILLSHADE, {light: hillshadeLight(315, 45, 1.4), clamp: [.3, 1.4] as const}]) {
    for (const exaggeration of [1, 4]) {
      const options = {radiusM: 3389500, hillshade: true, hillshadeStyle: style, exaggeration, seaLevelM: 200}
      const wasm = shadeTerrainPoints(g, p, options, 'wasm'), ts = shadeTerrainPoints(g, p, options, 'ts')
      let worst = 0
      for (let i = 0; i < wasm.length; i++) worst = Math.max(worst, Math.abs(wasm[i] - ts[i]))
      expect(worst).toBeLessThanOrEqual(1)
    }
  }
  expect(hillshadeFactor(0, 0, RELIEF_HILLSHADE)).toBe(1)
  const [e, n, u] = hillshadeLight(90, 45, Math.SQRT2)
  expect(e).toBeCloseTo(1, 12); expect(n).toBeCloseTo(0, 12); expect(u).toBeCloseTo(1, 12)
})

test('renderTerrain: WASM and TypeScript backends agree; a flat grid keeps the relief colour', () => {
  const frame = {id: 1, width: 96, height: 48, viewport: {width: 96, height: 48}, camera: {longitude: 20, latitude: 10, zoom: 1.2}, projection: 'equal-earth' as const,
    planet: {id: 't', name: 'T', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}, style: {seaLevelM: 0, exaggeration: 2, hillshade: true}}
  const g = grid(91, 46, [-180, -90, 180, 90], (x, y) => 3000 * Math.sin(x * .3) * Math.cos(y * .2))
  const a = renderTerrain(g, frame, [], undefined, false, 'wasm'), b = renderTerrain(g, frame, [], undefined, false, 'ts')
  let worst = 0
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  expect(worst).toBeLessThanOrEqual(1)
  const flat = grid(3, 3, [-180, -90, 180, 90], () => 600)
  expect([...shadeTerrainPoints(flat, [0, 0], {radiusM: 1e6})]).toEqual([...reliefPalette[4][1], 255])
})

test('group 9: detailPixels: explicit radius, shared palettes and hillshade; interior unchanged from 0.22 at the old metres per degree', () => {
  // The 0.22 implementation (111 320 m per degree, homo's), verbatim apart from formatting.
  function legacy(elevations: Float32Array, ice: Float32Array, width: number, height: number, bounds: Bounds, boundary: Uint8Array) {
    const count = width * height, ocean = new Uint8Array(count), queue = new Int32Array(count); let head = 0, tail = 0
    const seed = (i: number) => {if (!ocean[i] && boundary[i] && elevations[i] < 0 && ice[i] < 1) {ocean[i] = 1; queue[tail++] = i}}
    for (let x = 0; x < width; x++) {seed(x); seed((height - 1) * width + x)} for (let y = 1; y < height - 1; y++) {seed(y * width); seed(y * width + width - 1)}
    const visit = (i: number) => {if (!ocean[i] && elevations[i] < 0 && ice[i] < 1) {ocean[i] = 1; queue[tail++] = i}}
    while (head < tail) {const i = queue[head++], x = i % width, y = Math.floor(i / width); if (x) visit(i - 1); if (x < width - 1) visit(i + 1); if (y) visit(i - width); if (y < height - 1) visit(i + width)}
    const pixels = new Uint8Array(count * 4), dy = (bounds[3] - bounds[1]) * 111320 / height
    for (let y = 0; y < height; y++) {
      const lat = bounds[3] - (y + .5) / height * (bounds[3] - bounds[1]), dx = (bounds[2] - bounds[0]) * 111320 * Math.max(.02, Math.cos(lat * Math.PI / 180)) / width
      for (let x = 0; x < width; x++) {
        const i = y * width + x, h = elevations[i], j = i * 4; if (!Number.isFinite(h)) continue
        let r: number, g: number, b: number
        if (ice[i] >= 1) {const v = Math.min(1, ice[i] / 3500); r = 202 + 25 * v; g = 218 + 19 * v; b = 227 + 17 * v}
        else if (ocean[i]) {const v = Math.min(1, -h / 5000); r = 40 - 26 * v; g = 104 - 65 * v; b = 125 - 64 * v}
        else if (h < 0) {r = 91; g = 105; b = 104}
        else {const v = Math.min(1, h / 3500), s = Math.min(1, Math.max(0, (h - 3500) / 4000)); r = 91 + 95 * v + 45 * s; g = 122 + 43 * v + 62 * s; b = 80 + 62 * v + 80 * s}
        const sx = (elevations[y * width + Math.min(width - 1, x + 1)] - elevations[y * width + Math.max(0, x - 1)]) / (2 * dx), sy = (elevations[Math.min(height - 1, y + 1) * width + x] - elevations[Math.max(0, y - 1) * width + x]) / (2 * dy)
        const shade = Math.max(.55, Math.min(1.2, (1 + (-sx + sy) * 1.5) / Math.sqrt(1 + sx * sx + sy * sy)))
        pixels[j] = Math.max(0, Math.min(255, r * shade)); pixels[j + 1] = Math.max(0, Math.min(255, g * shade)); pixels[j + 2] = Math.max(0, Math.min(255, b * shade)); pixels[j + 3] = 255
      }
    }
    return {pixels, width, height, oceanCells: tail}
  }
  const width = 160, height = 90, bounds: Bounds = [-30, 20, 50, 70], r = random(5)
  const elevations = Float32Array.from({length: width * height}, (_, i) => 4200 * Math.sin(i % width * .09) * Math.cos(Math.floor(i / width) * .13) - 600 + r() * 40)
  const ice = Float32Array.from({length: width * height}, (_, i) => i % 211 < 9 ? 800 + i % 3000 : 0)
  const boundary = Uint8Array.from({length: width * height}, (_, i) => i % width === 0 || i % width === width - 1 || i < width || i >= width * (height - 1) ? 1 : 0)
  const old = legacy(elevations, ice, width, height, bounds, boundary)
  const now = detailPixels(elevations, ice, width, height, bounds, boundary, {radiusM: 111320 * 180 / Math.PI})
  expect(now.oceanCells).toBe(old.oceanCells)
  let interior = 0, differing = 0
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) for (let c = 0; c < 4; c++) {
    const i = (y * width + x) * 4 + c, d = Math.abs(now.pixels[i] - old.pixels[i])
    expect(d).toBeLessThanOrEqual(1); interior++; if (d) differing++
  }
  expect(differing / interior).toBeLessThan(.002)
  // The radius is real now: a smaller planet has steeper slopes per pixel.
  const mars = detailPixels(elevations, ice, width, height, bounds, boundary, {radiusM: 3389500})
  expect(mars.pixels).not.toEqual(now.pixels)
  expect(() => detailPixels(elevations, ice, width, height, bounds, boundary, {radiusM: 0})).toThrow()
})

test('group 11: terrain generators: registry, value noise equals the production surface heights', () => {
  expect(terrainGeneratorIds()).toContain('sine-product')
  registerTerrainGenerator(valueNoiseGenerator)
  expect(terrainGeneratorIds()).toContain('value-noise')
  const recipe = {seed: 42, width: 33, height: 17, amplitudeM: 3000, oceanBiasM: 500, frequency: 2}
  expect(terrainGenerator<typeof recipe>('sine-product').generate(recipe)).toEqual(generateTerrain(recipe))
  for (const n of [12, 48]) {
    const field = valueNoiseTerrain({seed: 7, segments: n})
    const production = prepare({seed: 7, segments: n})
    expect(production.source).toBe('illustrative')
    const rows = n / 2
    let vertex = 0
    for (let j = 0; j <= rows; j++) for (let i = 0; i < (j === 0 || j === rows ? 1 : n); i++) {
      expect(field.values[j * (n + 1) + i]).toBe(Math.fround(production.elevations![vertex++]))
    }
    for (let j = 0; j <= rows; j++) expect(field.values[j * (n + 1) + n]).toBe(field.values[j * (n + 1)])
    expect(terrainGenerator('value-noise').illustrative).toBe(true)
  }
  expect(() => valueNoiseTerrain({seed: 1, segments: 13})).toThrow()
  registerTerrainGenerator({id: 'flat', illustrative: true, generate: () => grid(2, 2, [-180, -90, 180, 90], () => 0)})
  expect(terrainGenerator('flat').generate(undefined as never).values.length).toBe(4)
})

test('group 25: Mollweide raw formulas: the culling frame, the interrupted raw and d3-geo-projection agree', () => {
  const lobes = mollweideRaw(), d3 = geoMollweideRaw, r = random(9)
  for (let i = 0; i < 2000; i++) {
    const lambda = (r() * 2 - 1) * Math.PI, phi = (r() * 2 - 1) * Math.PI / 2
    const [a, b, c] = [mollweideFrame.raw(lambda, phi), lobes(lambda, phi), d3(lambda, phi)]
    expect(a).toEqual(c as [number, number])
    expect(Math.abs(b[0] - c[0]) + Math.abs(b[1] - c[1])).toBeLessThan(1e-6)
  }
})

test('capabilities: every Rust crate is declared as needing WebAssembly', () => {
  expect(hasWasm()).toBe(true)
  const crates = readdirSync('native/compute').filter(f => f.endsWith('.rs') && !['buffer.rs', 'sample.rs'].includes(f)).map(f => 'native/compute/' + f)
  expect(nativeKernels.map(k => k.crate).sort()).toEqual([...crates, 'native/graph'].sort())
  for (const kernel of nativeKernels) expect(kernel.requires).toBe('WebAssembly')
})

test('guard: one WASM compiler, one Rust grid sampler, no Earth-only metres per degree', () => {
  const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name])
  const sources = [...walk('src'), ...walk('native/compute')].filter(f => /\.(ts|tsx|rs)$/.test(f) && !f.endsWith('Binary.ts'))
  const offenders = (pattern: RegExp, allowed: string[]) => sources.filter(f => !allowed.includes(f) && pattern.test(readFileSync(f, 'utf8')))
  // Synchronous kernels: compiler(); the graph kernel: compileWasmUrl() (both src/native/compute.ts).
  expect(offenders(/new WebAssembly\.Module\(|WebAssembly\.compile(Streaming)?\(/, ['src/native/compute.ts'])).toEqual([])
  expect(offenders(/\?url&inline/, [])).toEqual([])
  // Grid sampling: sampleElevation/bilinearAt (src/terrain/grid.ts) and sample.rs.
  expect(offenders(/struct (Grid|Raster)<|fn bilinear\(/, ['native/compute/sample.rs'])).toEqual([])
  expect(offenders(/\b111320\b|\b111319\.49\b/, [])).toEqual([])
})

test('without WebAssembly: terrain shading falls back to TypeScript; WASM-only kernels throw a clear error', async () => {
  const g = grid(19, 10, [-180, -90, 180, 90], (x, y) => 1500 * Math.sin(x) + 300 * y)
  const p = points(500, [-180, -90, 180, 90], 4)
  const expected = shadeTerrainPoints(g, p, {radiusM: 1e6}, 'wasm')
  const saved = globalThis.WebAssembly
  try {
    // @ts-expect-error simulate a realm without WebAssembly
    globalThis.WebAssembly = undefined
    expect(hasWasm()).toBe(false)
    const fallback = shadeTerrainPoints(g, p, {radiusM: 1e6})
    let worst = 0
    for (let i = 0; i < fallback.length; i++) worst = Math.max(worst, Math.abs(fallback[i] - expected[i]))
    expect(worst).toBeLessThanOrEqual(1)
    const {compiler} = await import('../../src/native/compute.ts')
    expect(() => compiler('AGFzbQEAAAA=')()).toThrow('WebAssembly unavailable')
  } finally {globalThis.WebAssembly = saved}
})
