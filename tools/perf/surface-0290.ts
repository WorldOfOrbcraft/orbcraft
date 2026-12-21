import {rasterFixture} from './sharedFixtures'
// rtk proxy bun tools/perf/surface-0290.ts [path/to/previous/src]
// paintSurfaceLayers, renderTerrain with three surface layers and renderTerrain alone (the layers of raster-pan.ts), 960×540 on a 1920×1080
// viewport, zoom 1.2 and 3. "pan": a new camera every frame, so the projection lookup is rebuilt; "reuse": the
// same camera again, its lookup served from RasterProjectionCache. With a previous source tree both run in
// alternation and every RGBA byte must match.
import {join} from 'node:path'
type Terrain = typeof import('../../src/terrain/index')
const current: Terrain = await import('../../src/terrain/index')
const previous: Terrain | undefined = process.argv[2] ? await import(join(process.cwd(), process.argv[2], 'terrain/index.ts')) : undefined
const {grid, layers} = rasterFixture()
const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
const style = {seaLevelM: 0, exaggeration: 1, hillshade: true}
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const kinds = (process.env.KINDS?.split(',') ?? ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic']) as ('natural-earth' | 'equal-earth' | 'equirectangular' | 'mercator' | 'orthographic')[]
const runs = ([
  ['paintSurfaceLayers', (api: Terrain, f: any) => api.paintSurfaceLayers(new Uint8ClampedArray(f.width * f.height * 4), layers, f)],
  ['renderTerrain + 3 layers', (api: Terrain, f: any) => api.renderTerrain(grid, f, layers)],
  ['renderTerrain', (api: Terrain, f: any) => api.renderTerrain(grid, f)],
] as const).filter(([name]) => !process.env.RUNS || process.env.RUNS.split(',').includes(name))
for (const zoom of [1.2, 3]) for (const kind of kinds) for (const [name, run] of runs) {
  const t = {pan: [] as number[], reuse: [] as number[], panBefore: [] as number[], reuseBefore: [] as number[]}
  const frames = 15
  for (let step = 0; step < frames; step++) {
    const f = {id: 1, projection: kind, camera: {longitude: 20 + step * .37, latitude: 15 - step * .11, zoom}, viewport: {width: 1920, height: 1080}, width: 960, height: 540, planet, style}
    const out: Uint8ClampedArray[] = []
    for (const [api, pan, reuse] of [[current, t.pan, t.reuse], ...(previous ? [[previous, t.panBefore, t.reuseBefore]] : [])] as [Terrain, number[], number[]][]) {
      // The default lookup scans a new camera without retaining it, retains it on the second visit and serves it
      // from the third.
      let s = performance.now(); run(api, f); if (step) pan.push(performance.now() - s)
      run(api, f)
      s = performance.now(); const r = run(api, f); if (step) reuse.push(performance.now() - s)
      out.push(r)
    }
    if (out[1] && (out[0].length !== out[1].length || !out[0].every((v, i) => v === out[1][i]))) throw Error(`${kind} ${name}: RGBA differs at step ${step}`)
  }
  console.log(JSON.stringify({zoom, kind, name, pan: stat(t.pan), reuse: stat(t.reuse), ...(previous ? {panBefore: stat(t.panBefore), reuseBefore: stat(t.reuseBefore), bytesEqual: true} : {})}))
}
