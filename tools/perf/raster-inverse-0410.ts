// rtk proxy bun tools/perf/raster-inverse-0410.ts
// 0.41: pan frames on the maps cut into lobes with the exact pixel inverse and `fastInverse`, one map, one mode and one
// call per process (so that the scan loop stays monomorphic, as on a page that shows one map). 960×540 in a 1920×1080
// viewport, 25 frames, each with a new camera; prints the first frame and the median and p95 of the other 24 (ms).
//
//   KIND=interrupted-homolosine INVERSE=fast CALL=scan bun tools/perf/raster-inverse-0410.ts
//
// CALL is scan (visitProjectedPixels with a visitor that keeps the points) or paint (paintSurfaceLayers, one scalar
// layer). Without KIND the script runs every map, mode and call in child processes, REPEAT times (default 3), and
// prints the median of the medians.
import {createProjection} from '../../src/core/projection'
import {paintSurfaceLayers, visitProjectedPixels} from '../../src/terrain/index'
import {fastInverse} from '../../src/terrain/pixelInverse'
import {register as registerInterruptedMollweide} from '../../src/projections/by-id/interrupted-mollweide'
import {register as registerHomolosine} from '../../src/projections/by-id/interrupted-homolosine'
import {register as registerBoggs} from '../../src/projections/by-id/interrupted-boggs'
import {register as registerSinusoidal} from '../../src/projections/by-id/interrupted-sinusoidal'
import type {ProjectionId} from '../../src/core/types'

const kinds = ['interrupted-mollweide', 'interrupted-homolosine', 'interrupted-boggs', 'interrupted-sinusoidal'] as ProjectionId[]
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }

if (process.env.KIND) {
  registerInterruptedMollweide(); registerHomolosine(); registerBoggs(); registerSinusoidal()
  const kind = process.env.KIND as ProjectionId, fast = process.env.INVERSE === 'fast', call = process.env.CALL ?? 'scan'
  const width = 960, height = 540, viewport = {width: 1920, height: 1080}
  const grid = {width: 1024, height: 512, bounds: [-180, -90, 180, 90] as [number, number, number, number],
    values: Float32Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)}
  const layers = [{id: 'scalar', kind: 'scalar' as const, grid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#f7fbff', '#7f2704'], opacity: .6}]
  const points = new Float64Array(2 * width * height)
  const planet = {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}
  const times: number[] = []
  for (let step = 0; step < 25; step++) {
    const camera = {longitude: 20 + step * .37, latitude: 15 - step * .11, zoom: Number(process.env.ZOOM ?? 3)}
    const frame = {camera, viewport, width, height, inverse: fast ? fastInverse : 'exact' as const}
    const s = performance.now()
    if (call === 'scan') visitProjectedPixels(createProjection(kind, camera, viewport), kind, frame, (offset, p) => { points[offset / 2] = p[0]; points[offset / 2 + 1] = p[1] })
    else paintSurfaceLayers(new Uint8ClampedArray(width * height * 4), layers, {...frame, id: step, projection: kind, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: false}})
    times.push(performance.now() - s)
  }
  console.log(JSON.stringify({kind, inverse: fast ? 'fast' : 'exact', call, first: +times[0].toFixed(1), ...stat(times.slice(1))}))
} else {
  const repeat = Number(process.env.REPEAT ?? 3)
  for (const kind of kinds) for (const call of ['scan', 'paint']) {
    const row: Record<string, unknown> = {kind, call}
    for (const inverse of ['exact', 'fast']) {
      const medians: number[] = [], firsts: number[] = []
      for (let r = 0; r < repeat; r++) {
        const child = Bun.spawnSync([process.execPath, import.meta.path], {env: {...process.env, KIND: kind, INVERSE: inverse, CALL: call}})
        const result = JSON.parse(child.stdout.toString().trim())
        medians.push(result.median); firsts.push(result.first)
      }
      row[inverse] = {first: stat(firsts).median, panning: stat(medians).median}
    }
    const e = row.exact as {panning: number}, f = row.fast as {panning: number}
    console.log(JSON.stringify({...row, ratio: +(e.panning / f.panning).toFixed(2)}))
  }
}
