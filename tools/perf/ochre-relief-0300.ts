// rtk proxy bun tools/perf/ochre-relief-0300.ts <mola-0p5.bin> [path/to/previous/src]
// The relief path of a site that paints its own palette (ochre-atlas, read only): a 721 × 361 MOLA grid, its hillshade
// as a per-pixel shade function (0.35 + 0.9 · shade), renderElevationPalette with the page's own RasterProjectionCache
// and a key per view, on the projection the camera view hands it (mapCameras(kind).project, i.e. createProjection),
// with no camera in the request. "pan": a new camera each frame (a new key: the lookup is scanned); "reuse": the
// same key a third time (the lookup served from the page's cache); "sliced": renderElevationPaletteSliced at rest.
// With a previous source tree both run in alternation and every RGBA byte must match.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {isGzip} from '../../src/data/gzip'
type Terrain = typeof import('../../src/terrain/index')
type View = typeof import('../../src/view/mapCameras')
type Core = typeof import('../../src/core/projection')
interface Api {terrain: Terrain; view: View; core: Core}
const load = async (root: string): Promise<Api> => ({
  terrain: await import(join(root, 'terrain/index.ts')), view: await import(join(root, 'view/mapCameras.ts')), core: await import(join(root, 'core/projection.ts')),
})
const file = process.argv[2]
if (!file) throw Error('usage: ochre-relief-0300.ts <mola-0p5.bin> [previous src]')
const current = await load(join(import.meta.dir, '../../src'))
const previous = process.argv[3] ? await load(join(process.cwd(), process.argv[3])) : undefined

// The site's decoder: row-differenced little-endian int16 steps of 20 m.
const W = 721, H = 361, bounds: [number, number, number, number] = [-180, -90, 180, 90]
const raw = readFileSync(file), bytes = isGzip(raw) ? gunzipSync(raw) : raw, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const values = new Float32Array(W * H)
for (let j = 0; j < H; j++) { let step = 0; for (let i = 0; i < W; i++) { const k = j * W + i; step = i === 0 ? view.getInt16(k * 2, true) : step + view.getInt16(k * 2, true); values[k] = step * 20 } }
const grid = {width: W, height: H, values, bounds}
const shadeValues = current.terrain.hillshadeGrid(grid, {radiusM: 3_389_500, style: {light: current.terrain.hillshadeLight(315, 45), clamp: [0, Infinity]}, exaggeration: 12, minCosLatitude: .05})
const shade = {width: W, height: H, values: shadeValues, bounds}
const STOPS: [number, [number, number, number]][] = [
  [-8000, [62, 24, 16]], [-4000, [112, 44, 24]], [-2000, [156, 70, 36]], [0, [190, 104, 54]], [2000, [210, 134, 76]],
  [4000, [222, 158, 98]], [8000, [232, 186, 134]], [14000, [242, 212, 176]], [21000, [252, 238, 222]],
]
const site = (api: Api) => {
  const palette = api.terrain.registerElevationPalette('ochre-mars', STOPS)
  const cache = new api.terrain.RasterProjectionCache(8 * 1024 * 1024)
  const sample = api.terrain.sampleElevation
  const brightness = (lon: number, lat: number) => 0.35 + 0.9 * (sample(shade, lon, lat) ?? 0.7)
  return {api, palette, cache, brightness}
}
const sites = [site(current), ...(previous ? [site(previous)] : [])]

const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const kinds = (process.env.KINDS?.split(',') ?? ['orthographic', 'equal-earth', 'equirectangular']) as ('orthographic' | 'equal-earth' | 'equirectangular')[]
const viewports = [{width: 1280, height: 800}, {width: 1920, height: 1080}]
const frames = Number(process.env.FRAMES ?? 30)
const sliced = process.env.SLICED !== '0'
for (const viewport of viewports) for (const zoomOffset of [0, 1.5]) for (const kind of kinds) {
  const w = Math.round(viewport.width * .35), h = Math.round(viewport.height * .35)
  const t = sites.map(() => ({cold: 0, pan: [] as number[], reuse: [] as number[], sliced: [] as number[]}))
  const zoom = current.core.fitZoom(kind, viewport, 24) + zoomOffset
  for (let step = 0; step < frames; step++) {
    const camera = {longitude: -60 + step * .9, latitude: 10 - step * .23, zoom}
    const out: Uint8ClampedArray[] = [], fine: Uint8ClampedArray[] = []
    for (const [i, s] of sites.entries()) {
      const projection = s.api.view.mapCameras(kind).project(camera, viewport)
      const key = `${kind}|${camera.longitude.toFixed(5)}|${camera.latitude.toFixed(5)}|${zoom.toFixed(5)}|${viewport.width}x${viewport.height}|coarse`
      const request = {projection, projectionId: kind, viewport, width: w, height: h, shade: s.brightness}
      let start = performance.now()
      const rgba = s.api.terrain.renderElevationPalette(grid, request, s.palette, s.cache, key)
      const took = performance.now() - start
      if (step) t[i].pan.push(took); else t[i].cold = took
      s.api.terrain.renderElevationPalette(grid, request, s.palette, s.cache, key)
      start = performance.now(); s.api.terrain.renderElevationPalette(grid, request, s.palette, s.cache, key); t[i].reuse.push(performance.now() - start)
      out.push(rgba)
      if (sliced && step % 5 === 0) {
        start = performance.now()
        fine.push(await s.api.terrain.renderElevationPaletteSliced(grid, {...request, width: viewport.width, height: viewport.height}, s.palette, {budgetMs: 1e9}))
        t[i].sliced.push(performance.now() - start)
      }
    }
    for (const pair of [out, fine]) if (pair[1] && (pair[0].length !== pair[1].length || !pair[0].every((v, i) => v === pair[1][i]))) throw Error(`${kind}: RGBA differs at step ${step}`)
  }
  const row = (x: typeof t[number]) => ({cold: +x.cold.toFixed(2), pan: stat(x.pan), reuse: stat(x.reuse), ...(sliced ? {sliced: stat(x.sliced)} : {})})
  console.log(JSON.stringify({viewport: `${viewport.width}x${viewport.height}`, raster: `${w}x${h}`, zoom: +zoom.toFixed(3), kind, now: row(t[0]), ...(t[1] ? {before: row(t[1]), bytesEqual: true} : {})}))
}
