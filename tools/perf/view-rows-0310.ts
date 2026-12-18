// rtk proxy bun tools/perf/view-rows-0310.ts <mola-0p5.bin> <path/to/previous/src>
// docs/view-0310.md. The relief path of ochre-atlas (read only: its MOLA grid and hillshade, renderElevationPalette with
// the page's own RasterProjectionCache and a key per view, no camera in the request), on three kinds of projection:
//   mollweide   — mapCameras('mollweide').project: the row-wise inverse is new in 0.31;
//   evo         — createProjection(kind, …).precision(0.7), as Evo's view sets it: 0.30 did not know it as built in;
//   direct      — createProjection(kind, …) passed straight to the painter (PlanetCanvas, agent/map): 0.30 recorded only
//                 what mapCameras made.
// "pan": a new camera each frame (a new key: the lookup is scanned). "sliced": renderElevationPaletteSliced at rest,
// every 5th frame. Both source trees run in alternation and every RGBA byte must match. Median / p95 in ms.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {isGzip} from '../../src/data/gzip'
type Terrain = typeof import('../../src/terrain/index')
type View = typeof import('../../src/view/mapCameras')
type Core = typeof import('../../src/core/projection')
type ProjectionId = import('../../src/core/types').ProjectionId
interface Api {terrain: Terrain; view: View; core: Core}
const load = async (root: string): Promise<Api> => {
  const mollweide = await import(join(root, 'projections/by-id/mollweide.ts'))
  mollweide.register()
  return {terrain: await import(join(root, 'terrain/index.ts')), view: await import(join(root, 'view/mapCameras.ts')), core: await import(join(root, 'core/projection.ts'))}
}
const [file, before] = process.argv.slice(2)
if (!file || !before) throw Error('usage: view-rows-0310.ts <mola-0p5.bin> <previous src>')
const current = await load(join(import.meta.dir, '../../src'))
const previous = await load(join(process.cwd(), before))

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
  return {api, palette, cache, brightness: (lon: number, lat: number) => 0.35 + 0.9 * (sample(shade, lon, lat) ?? 0.7)}
}
const sites = [site(previous), site(current)]
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return `${s[s.length >> 1].toFixed(2)} / ${s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)}` }
type Case = {name: string; kind: ProjectionId; make: (api: Api, camera: {longitude: number; latitude: number; zoom: number}, viewport: {width: number; height: number}) => unknown}
const cases: Case[] = [
  {name: 'mollweide', kind: 'mollweide', make: (api, c, v) => api.view.mapCameras('mollweide').project(c, v)},
  {name: 'evo natural-earth', kind: 'natural-earth', make: (api, c, v) => api.core.createProjection('natural-earth', c, v).precision(.7)},
  {name: 'evo equal-earth', kind: 'equal-earth', make: (api, c, v) => api.core.createProjection('equal-earth', c, v).precision(.7)},
  {name: 'direct orthographic', kind: 'orthographic', make: (api, c, v) => api.core.createProjection('orthographic', c, v)},
  {name: 'direct mercator', kind: 'mercator', make: (api, c, v) => api.core.createProjection('mercator', c, v)},
]
const only = process.env.CASES?.split(',')
const frames = Number(process.env.FRAMES ?? 30)
console.log('| case | raster (viewport), zoom | pan before | pan after | sliced before | sliced after |\n| --- | --- | ---: | ---: | ---: | ---: |')
for (const c of cases.filter(c => !only || only.includes(c.name))) for (const viewport of [{width: 1280, height: 800}, {width: 1920, height: 1080}]) for (const zoomOffset of [0, 1.5]) {
  const w = Math.round(viewport.width * .35), h = Math.round(viewport.height * .35)
  const zoom = current.core.fitZoom(c.kind, viewport, 24) + zoomOffset
  const t = sites.map(() => ({pan: [] as number[], sliced: [] as number[]}))
  for (let step = 0; step < frames; step++) {
    const camera = {longitude: -60 + step * .9, latitude: 10 - step * .23, zoom}
    const out: Uint8ClampedArray[] = [], fine: Uint8ClampedArray[] = []
    // Alternate which tree goes first.
    const order = step % 2 ? [1, 0] : [0, 1]
    for (const i of order) {
      const s = sites[i]
      const projection = c.make(s.api, camera, viewport) as Parameters<Terrain['renderElevationPalette']>[1]['projection']
      const key = `${c.name}|${step}|${zoom}|${viewport.width}`
      const request = {projection, projectionId: c.kind, viewport, width: w, height: h, shade: s.brightness}
      let start = performance.now()
      out[i] = s.api.terrain.renderElevationPalette(grid, request, s.palette, s.cache, key)
      if (step) t[i].pan.push(performance.now() - start)
      if (step % 5 === 0) {
        start = performance.now()
        fine[i] = await s.api.terrain.renderElevationPaletteSliced(grid, {...request, width: viewport.width, height: viewport.height}, s.palette, {budgetMs: 1e9})
        t[i].sliced.push(performance.now() - start)
      }
    }
    for (const pair of [out, fine]) if (pair[0] && (pair[0].length !== pair[1].length || !pair[0].every((v, i) => v === pair[1][i]))) throw Error(`${c.name}: RGBA differs at step ${step}`)
  }
  console.log(`| ${c.name} | ${w}×${h}（${viewport.width}×${viewport.height}），${zoom.toFixed(3)} | ${stat(t[0].pan)} | ${stat(t[1].pan)} | ${stat(t[0].sliced)} | ${stat(t[1].sliced)} |`)
}
console.log('RGBA: every frame byte-identical')
