// rtk proxy bun tools/perf/scan-0290.ts [path/to/previous/src]
// The projection scan alone (visitProjectedPixels on a built-in view with the shared lookup), 960×540 raster on a
// 1920×1080 viewport. "pan": a new camera every frame, so the lookup is rebuilt (the cold path of a panning map);
// "reuse": the same camera again, served from RasterProjectionCache. With a previous source tree both run in
// alternation and every visited offset and double must match.
import {join} from 'node:path'
type Api = {core: typeof import('../../src/core/projection'), pixels: typeof import('../../src/terrain/projectedPixels')}
const load = async (root: string): Promise<Api> => ({core: await import(join(root, 'core/projection.ts')), pixels: await import(join(root, 'terrain/projectedPixels.ts'))})
const current = await load(join(import.meta.dir, '../../src'))
const previous = process.argv[2] ? await load(join(process.cwd(), process.argv[2])) : undefined
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const kinds = (process.env.KINDS?.split(',') ?? ['natural-earth', 'equal-earth', 'equirectangular', 'mercator', 'orthographic']) as ('natural-earth' | 'equal-earth' | 'equirectangular' | 'mercator' | 'orthographic')[]
const viewport = {width: 1920, height: 1080}, width = 960, height = 540, frames = 21
for (const zoom of [1.2, 3]) for (const kind of kinds) {
  const times = {pan: [] as number[], reuse: [] as number[], panBefore: [] as number[], reuseBefore: [] as number[]}
  let equal = true
  for (let step = 0; step < frames; step++) {
    const camera = {longitude: 20 + step * .37, latitude: 15 - step * .11, zoom}
    const sums: number[][] = []
    for (const [api, pan, reuse] of [[current, times.pan, times.reuse], ...(previous ? [[previous, times.panBefore, times.reuseBefore]] : [])] as [Api, number[], number[]][]) {
      const projection = api.core.createProjection(kind, camera, viewport), cache = api.pixels.defaultRasterCache(kind)!
      const frame = {camera, viewport, width, height}, key = `scan ${step}`
      const seen: number[] = []
      cache.clear()
      // The first visit of a key scans without retaining; the second scans and retains; the third reuses.
      api.pixels.visitProjectedPixels(projection, kind, frame, (o, p) => { seen.push(o, p[0], p[1]) }, cache, key)
      let s = performance.now()
      api.pixels.visitProjectedPixels(projection, kind, frame, () => {}, cache, key)
      if (step) pan.push(performance.now() - s)
      s = performance.now()
      api.pixels.visitProjectedPixels(projection, kind, frame, () => {}, cache, key)
      if (step) reuse.push(performance.now() - s)
      sums.push(seen)
    }
    if (previous && (sums[0].length !== sums[1].length || !sums[0].every((v, i) => Object.is(v, sums[1][i])))) equal = false
  }
  console.log(JSON.stringify({zoom, kind, pan: stat(times.pan), reuse: stat(times.reuse),
    ...(previous ? {panBefore: stat(times.panBefore), reuseBefore: stat(times.reuseBefore), equal} : {})}))
}
