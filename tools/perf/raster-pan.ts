// rtk proxy bun tools/perf/raster-pan.ts [path/to/previous/src]
// Raster frames while the camera pans (zoom 1.2: the whole world with empty margins; zoom 3: the map fills the view), so no projection lookup can be reused: renderTerrain with three surface layers
// and paintSurfaceLayers alone, on the five built-in maps, all with a row-wise inverse (0.28: Natural Earth, Equal
// Earth, equirectangular; 0.29: Mercator and orthographic, src/terrain/projectedRows.ts). With a previous source tree (e.g. `git archive <rev> src | tar -x -C .local/head`, then
// `.local/head/src`) both run the same frames in alternation and every RGBA byte must match.
import {join} from 'node:path'
type Terrain = typeof import('../../src/terrain/index')
const current: Terrain = await import('../../src/terrain/index')
const previous: Terrain | undefined = process.argv[2] ? await import(join(process.cwd(), process.argv[2], 'terrain/index.ts')) : undefined

const grid = {width: 1024, height: 512, bounds: [-180, -90, 180, 90] as [number, number, number, number],
  values: Float32Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)}
const layers = [
  {id: 'scalar', kind: 'scalar' as const, grid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#4292c6', '#f7fbff', '#fdae6b', '#7f2704'], opacity: .6},
  {id: 'classes', kind: 'classes' as const, grid: {...grid, values: grid.values.map(v => Math.abs(Math.round(v / 1000)) % 4)}, colors: {0: '#334455', 1: '#88aa66', 2: '#ccbb88', 3: '#ffffff'}, opacity: .3},
  {id: 'imagery', kind: 'imagery' as const, grid: {width: 512, height: 256, bounds: [-180, -90, 180, 90] as [number, number, number, number], rgba: Uint8Array.from({length: 512 * 256 * 4}, (_, i) => (i * 37) & 255)}, opacity: .5},
]
const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
const style = {seaLevelM: 0, exaggeration: 1, hillshade: true}
function frame(projection: 'natural-earth' | 'equal-earth' | 'equirectangular' | 'mercator' | 'orthographic', step: number, width: number, height: number, zoom: number) {
  return {id: 1, projection, camera: {longitude: 20 + step * .37, latitude: 15 - step * .11, zoom}, viewport: {width: 2 * width, height: 2 * height}, width, height, planet, style}
}
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const rows = []
for (const [width, height, zoom] of [[320, 180, 1.2], [960, 540, 1.2], [960, 540, 3]]) for (const kind of (process.env.KINDS?.split(',') ?? ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic']) as ('natural-earth' | 'equal-earth' | 'equirectangular' | 'mercator' | 'orthographic')[]) {
  for (const [name, run] of [
    ['renderTerrain + 3 layers', (api: Terrain, f: ReturnType<typeof frame>) => api.renderTerrain(grid, f, layers)],
    ['paintSurfaceLayers', (api: Terrain, f: ReturnType<typeof frame>) => api.paintSurfaceLayers(new Uint8ClampedArray(f.width * f.height * 4), layers, f)],
  ] as const) {
    const now: number[] = [], before: number[] = []
    let cold = 0, coldBefore = 0
    const frames = width > 320 ? 9 : 25
    for (let step = 0; step < frames; step++) {
      const f = frame(kind, step, width, height, zoom)
      let s = performance.now(); const a = run(current, f); const t = performance.now() - s
      if (step) now.push(t); else cold = t
      if (previous) {
        s = performance.now(); const b = run(previous, f); const u = performance.now() - s
        if (step) before.push(u); else coldBefore = u
        if (a.length !== b.length || !a.every((v, i) => v === b[i])) throw Error(`${kind} ${name}: RGBA differs at step ${step}`)
      }
    }
    rows.push({size: `${width}x${height}`, zoom, kind, name, first: +cold.toFixed(1), panning: stat(now),
      ...(previous ? {previousFirst: +coldBefore.toFixed(1), previousPanning: stat(before), bytesEqual: true} : {})})
  }
}
// The terrain shader has a TypeScript reference and a Rust/WASM kernel; the scan above feeds both the same points.
{
  const ts: number[] = [], wasm: number[] = []
  let maxDiff = 0, differing = 0
  for (let step = 0; step < 9; step++) {
    const f = frame('natural-earth', step, 960, 540, 3)
    let s = performance.now(); const a = current.renderTerrain(grid, f, [], undefined, false, 'ts'); ts.push(performance.now() - s)
    s = performance.now(); const b = current.renderTerrain(grid, f, [], undefined, false, 'wasm'); wasm.push(performance.now() - s)
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) differing++; maxDiff = Math.max(maxDiff, d) }
  }
  rows.push({size: '960x540', zoom: 3, kind: 'natural-earth', name: 'renderTerrain shader backends', typescript: stat(ts.slice(1)), wasm: stat(wasm.slice(1)),
    channelsDiffering: differing, maxChannelDiff: maxDiff})
}
for (const row of rows) console.log(JSON.stringify(row))
