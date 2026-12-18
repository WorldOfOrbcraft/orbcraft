// rtk proxy bun tools/perf/view-rows-0320.ts [path/to/previous/src]
// 0.32: the row-wise inverse of the azimuthal equidistant, equal-area, stereographic and gnomonic maps and of the
// interrupted Mollweide, against the per-pixel path they took before (`invertPoint` for every pixel). Both run in this
// tree: "general" is the same projection with a new `invert` function (the same arithmetic), which core/builtInViews
// does not know, as 0.31 did not know these maps' rows. A synthetic relief (value noise, no data files) is painted with
// renderElevationPalette and no cache (the lookup is scanned every frame) while the camera pans; every RGBA byte of the
// two paths must match. With a previous source tree (`git archive <rev> src`), the orthographic globe's fast path is
// also timed against it, since its inverse now takes the angle function of the azimuthal family. Median / p95 in ms.
// ONLY=<kind> times one map alone.
import {join} from 'node:path'
import type {GeoProjection} from 'd3-geo'
type Terrain = typeof import('../../src/terrain/index')
type Core = typeof import('../../src/core/projection')
type ProjectionId = import('../../src/core/types').ProjectionId
interface Api {terrain: Terrain; core: Core}
const kinds = ['azimuthal-equidistant', 'azimuthal-equal-area', 'stereographic', 'gnomonic', 'interrupted-mollweide'] as const
const load = async (root: string, extended: boolean): Promise<Api> => {
  if (extended) for (const kind of kinds) (await import(join(root, `projections/by-id/${kind}.ts`))).register()
  return {terrain: await import(join(root, 'terrain/index.ts')), core: await import(join(root, 'core/projection.ts'))}
}
const current = await load(join(import.meta.dir, '../../src'), true)
const before = process.argv[2]
const previous = before ? await load(join(process.cwd(), before), true) : undefined

// A 721 × 361 relief from value noise (deterministic), metres.
const W = 721, H = 361, bounds: [number, number, number, number] = [-180, -90, 180, 90]
const values = new Float32Array(W * H)
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) values[j * W + i] = 3000 * Math.sin(i * .07) * Math.cos(j * .05) + 1500 * Math.sin((i + 2 * j) * .013) - 500
const grid = {width: W, height: H, values, bounds}
const STOPS: [number, [number, number, number]][] = [[-4000, [20, 40, 120]], [0, [60, 140, 200]], [1, [80, 150, 80]], [2000, [180, 160, 100]], [5000, [250, 250, 250]]]
const palette = current.terrain.registerElevationPalette('perf-0320', STOPS)
const general = (projection: GeoProjection) => { projection.invert = projection.invert!.bind(projection); return projection }
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return `${s[s.length >> 1].toFixed(2)} / ${s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)}` }
const median = (t: number[]) => [...t].sort((a, b) => a - b)[t.length >> 1]
const frames = Number(process.env.FRAMES ?? 24)
type Run = {api: Api; slow: boolean}

function compare(kind: ProjectionId, runs: [Run, Run], viewport: {width: number; height: number}, zoom: number, label: string) {
  const w = Math.round(viewport.width * .35), h = Math.round(viewport.height * .35)
  const t: number[][] = [[], []]
  for (let step = 0; step < frames; step++) {
    const camera = {longitude: -60 + step * .9, latitude: 10 - step * .23, zoom}
    const out: Uint8ClampedArray[] = []
    for (const i of step % 2 ? [1, 0] : [0, 1]) {
      const {api, slow} = runs[i]
      const projection = api.core.createProjection(kind, camera, viewport)
      if (slow) general(projection)
      const start = performance.now()
      out[i] = api.terrain.renderElevationPalette(grid, {projection, projectionId: kind, viewport, width: w, height: h}, palette)
      if (step) t[i].push(performance.now() - start)
    }
    if (out[0].length !== out[1].length || !out[0].every((v, i) => v === out[1][i])) throw Error(`${kind}: RGBA differs at step ${step}`)
  }
  console.log(`| ${label} | ${w}×${h}（${viewport.width}×${viewport.height}），${zoom.toFixed(3)} | ${stat(t[0])} | ${stat(t[1])} | ${(median(t[0]) / median(t[1])).toFixed(2)}× |`)
}

console.log('| case | raster (viewport), zoom | before | after | speedup |\n| --- | --- | ---: | ---: | ---: |')
const only = process.env.ONLY
// WARM=<kind,…> first paints those maps on both trees (the previous tree by its per-pixel path where it had no rows),
// as a page with a projection picker does: what a tree's shared code has seen changes how fast it runs.
for (const kind of process.env.WARM?.split(',') ?? []) for (const [api, root] of [[current, join(import.meta.dir, '../../src')], ...previous ? [[previous, join(process.cwd(), before!)]] : []] as [Api, string][]) {
  if (!api.core.projectionDefinition(kind as ProjectionId)) (await import(join(root, `projections/by-id/${kind}.ts`))).register()
  for (let step = 0; step < 10; step++) {
    const viewport = {width: 1280, height: 800}, camera = {longitude: step * 7, latitude: step, zoom: api.core.fitZoom(kind as ProjectionId, viewport, 24)}
    api.terrain.renderElevationPalette(grid, {projection: api.core.createProjection(kind as ProjectionId, camera, viewport), projectionId: kind as ProjectionId, viewport, width: 448, height: 280}, palette)
  }
}
// The globe first, after the same warm-up on both trees: the timed per-pixel runs below would leave this tree's shared
// scan code tuned to them alone.
if (previous && (!only || only === 'orthographic')) for (const viewport of [{width: 1280, height: 800}, {width: 1920, height: 1080}]) for (const zoomOffset of [0, 1.5]) {
  const zoom = current.core.fitZoom('orthographic', viewport, 24) + zoomOffset
  compare('orthographic', [{api: previous, slow: false}, {api: current, slow: false}], viewport, zoom, 'orthographic (previous rows → rows)')
}
// ONLY=orthographic times the globe alone, in a process whose inverter has seen no other map (as a page that shows one).
for (const kind of kinds.filter(kind => !only || only === kind)) for (const viewport of [{width: 1280, height: 800}, {width: 1920, height: 1080}]) for (const zoomOffset of [0, 1.5]) {
  const zoom = current.core.fitZoom(kind, viewport, 24) + zoomOffset
  compare(kind, [{api: current, slow: true}, {api: current, slow: false}], viewport, zoom, `${kind} (per pixel → rows)`)
}
console.log('RGBA: every frame byte-identical')
