// rtk proxy bun tools/perf/raster-inverse-0400.ts
// 0.40: raster frames while the camera pans at 960×540 (viewport 1920×1080) with the exact pixel inverse (the default)
// and the approximate one (`inverse: 'fast'`, terrain/projectedRows `run`). renderTerrain with three surface layers,
// paintSurfaceLayers alone, and the scan alone (visitProjectedPixels with an empty visitor). `first` is the first frame
// of a configuration, `panning` the median and p95 of the next eight, each frame a new camera so that no lookup is
// reused.
//
// INVERSE=exact|fast|both (default both: the two modes alternate frame by frame and every pair of frames is compared,
// RGBA bytes and the points the scan visits). KINDS=natural-earth,… picks maps; ZOOMS=1.2,3 picks zooms. For a cold
// first frame run one map and one mode per process: `INVERSE=fast KINDS=orthographic ZOOMS=3 bun tools/perf/…`.
// 0.41: 'fast' passes the method (`fastInverse`), so that the first frame does not wait for the lazy load of 'fast';
// the maps cut into lobes are registered (KINDS=interrupted-mollweide,interrupted-homolosine,…).
import {createProjection} from '../../src/core/projection'
import {paintSurfaceLayers, renderTerrain, visitProjectedPixels, type PixelInverse} from '../../src/terrain/index'
import {fastInverse} from '../../src/terrain/pixelInverse'
import {register as registerInterruptedMollweide} from '../../src/projections/by-id/interrupted-mollweide'
import {register as registerHomolosine} from '../../src/projections/by-id/interrupted-homolosine'
import {register as registerBoggs} from '../../src/projections/by-id/interrupted-boggs'
import {register as registerSinusoidal} from '../../src/projections/by-id/interrupted-sinusoidal'
import type {ProjectionId} from '../../src/core/types'

registerInterruptedMollweide(); registerHomolosine(); registerBoggs(); registerSinusoidal()

const grid = {width: 1024, height: 512, bounds: [-180, -90, 180, 90] as [number, number, number, number],
  values: Float32Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)}
const layers = [
  {id: 'scalar', kind: 'scalar' as const, grid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#4292c6', '#f7fbff', '#fdae6b', '#7f2704'], opacity: .6},
  {id: 'classes', kind: 'classes' as const, grid: {...grid, values: grid.values.map(v => Math.abs(Math.round(v / 1000)) % 4)}, colors: {0: '#334455', 1: '#88aa66', 2: '#ccbb88', 3: '#ffffff'}, opacity: .3},
  {id: 'imagery', kind: 'imagery' as const, grid: {width: 512, height: 256, bounds: [-180, -90, 180, 90] as [number, number, number, number], rgba: Uint8Array.from({length: 512 * 256 * 4}, (_, i) => (i * 37) & 255)}, opacity: .5},
]
const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
const style = {seaLevelM: 0, exaggeration: 1, hillshade: true}
const width = 960, height = 540
const frame = (projection: ProjectionId, step: number, zoom: number, mode: PixelInverse) =>
  ({id: 1, projection, camera: {longitude: 20 + step * .37, latitude: 15 - step * .11, zoom}, viewport: {width: 2 * width, height: 2 * height}, width, height, planet, style,
    inverse: mode === 'fast' ? fastInverse : mode})
type Frame = ReturnType<typeof frame>
const scanOnly = (f: Frame) => {
  const points = new Float64Array(2 * f.width * f.height).fill(NaN)
  visitProjectedPixels(createProjection(f.projection, f.camera, f.viewport), f.projection, f, (offset, p) => { points[offset / 2] = p[0]; points[offset / 2 + 1] = p[1] })
  return points
}
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const modes = (process.env.INVERSE ?? 'both') === 'both' ? ['exact', 'fast'] as const : [process.env.INVERSE as 'exact' | 'fast']
const kinds = (process.env.KINDS?.split(',') ?? ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic']) as ProjectionId[]
const zooms = (process.env.ZOOMS?.split(',') ?? ['1.2', '3']).map(Number)
const runs = [
  ['renderTerrain + 3 layers', (f: Frame) => renderTerrain(grid, f, layers)],
  ['paintSurfaceLayers', (f: Frame) => paintSurfaceLayers(new Uint8ClampedArray(f.width * f.height * 4), layers, f)],
  ['scan', scanOnly],
] as const
for (const zoom of zooms) for (const kind of kinds) for (const [name, run] of runs) {
  const times = new Map(modes.map(m => [m, [] as number[]])), first = new Map<string, number>()
  let differing = 0, maxDiff = 0, values = 0
  for (let step = 0; step < 9; step++) {
    const out: (Uint8ClampedArray | Float64Array)[] = []
    for (const mode of modes) {
      const f = frame(kind, step, zoom, mode)
      const s = performance.now(), result = run(f), t = performance.now() - s
      if (step) times.get(mode)!.push(t); else first.set(mode, t)
      out.push(result)
    }
    if (out.length === 2) {
      const [a, b] = out
      values += a.length
      for (let i = 0; i < a.length; i++) {
        const d = name === 'scan' && i % 2 === 0 ? Math.abs(((a[i] - b[i]) % 360 + 540) % 360 - 180) : Math.abs(a[i] - b[i])
        if (Number.isNaN(a[i]) !== Number.isNaN(b[i])) { differing++; maxDiff = Infinity } else if (d) { differing++; maxDiff = Math.max(maxDiff, d) }
      }
    }
  }
  console.log(JSON.stringify({size: `${width}x${height}`, zoom, kind, name,
    ...Object.fromEntries(modes.map(m => [m, {first: +first.get(m)!.toFixed(1), panning: stat(times.get(m)!)}])),
    ...(modes.length === 2 ? {[name === 'scan' ? 'coordinatesDiffering' : 'bytesDiffering']: differing, of: values, [name === 'scan' ? 'maxDegrees' : 'maxChannelDiff']: maxDiff} : {})}))
}
