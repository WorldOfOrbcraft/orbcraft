#!/usr/bin/env bun
// Benchmarks of geometry-028 (docs/geometry-028.md): the display detail of zoom and drag previews, planar
// Douglas–Peucker in degrees (`douglasPeuckerWeights`, what `mapDisplayDetail` used until 0.28) against the
// great-circle measure (`sphericalDouglasPeuckerWeights`, what it uses now). For each data set: the time to weigh it
// once (the first preview frame of a zoom gesture: `first` is the first call of the process, before the JIT has
// compiled the kernel, `weigh` the median of later ones), the time to threshold it at zooms 0..8 (every later frame
// of a level), the points kept and the worst distance, in degrees of arc, of a dropped point from the great-circle
// edge d3 draws in its place. Medians of repeated runs, in milliseconds.
//
//   bun tools/perf/geometry-028.ts
import {lcg} from '../../src/core/random'
import {median} from '../../src/perf/stats'
import {douglasPeuckerWeights, maskOfWeights, sphericalDouglasPeuckerWeights} from '../../src/geometry/simplify'
import {mapDisplayDetail} from '../../src/geometry/mapDisplayDetail'
import {worstDeviation} from './geometry-028-arc'

type Line = number[][]
const random = lcg(28)
/** A coast-like random walk of `n` points from (lon, lat), steps of about `step` degrees, wrapped in longitude. */
function walk(n: number, lon: number, lat: number, step: number): Line {
  const out: Line = []
  let heading = random() * 2 * Math.PI
  for (let k = 0; k < n; k++) {
    out.push([((lon + 540) % 360) - 180, lat])
    heading += (random() - 0.5) * 0.8
    lon += step * Math.cos(heading) / Math.max(0.2, Math.cos(lat * Math.PI / 180)); lat = Math.max(-85, Math.min(85, lat + step * Math.sin(heading)))
  }
  return out
}
/** A parallel at `lat` from `west` eastward over `span` degrees, a point every `step` degrees, wrapped in longitude. */
const parallel = (lat: number, west: number, span: number, step: number): Line =>
  Array.from({length: Math.floor(span / step) + 1}, (_, k) => [((west + k * step + 540) % 360) - 180, lat])

const sets: {name: string; lines: Line[]}[] = [
  {name: 'coast walks, 250k points', lines: Array.from({length: 50}, () => walk(5000, random() * 360 - 180, random() * 140 - 70, 0.02))},
  {name: 'parallels every 5°, 1° apart points', lines: Array.from({length: 33}, (_, k) => parallel(-80 + k * 5, -180, 359, 1))},
  {name: 'long east-west routes, 0.25° points', lines: Array.from({length: 20}, (_, k) => walk(1600, -170 + k * 3, -50 + k * 5, 0.25).map(p => [p[0], -50 + k * 5 + Math.sin(p[0] * 0.05)]))},
]
const seam = (line: Line) => (i: number) => Math.abs(line[i][0]) >= 179.999
const time = (run: () => void, runs = 5) => median(Array.from({length: runs}, () => {const t = performance.now(); run(); return performance.now() - t}))!
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d

for (const {name, lines} of sets) {
  const points = lines.reduce((n, l) => n + l.length, 0)
  console.log(`\n${name} (${lines.length} lines, ${points} points)`)
  for (const [label, weigh] of [['planar (0.27)', douglasPeuckerWeights], ['spherical (0.28)', sphericalDouglasPeuckerWeights]] as const) {
    const t0 = performance.now()
    for (const l of lines) weigh(l, {keep: seam(l)})
    const first = performance.now() - t0
    const cold = time(() => {for (const l of lines) weigh(l, {keep: seam(l)})}, 9)
    const weights = lines.map(l => weigh(l, {keep: seam(l)}))
    const levels = time(() => {for (let z = 0; z <= 8; z++) {const t = 360 / (256 * 2 ** z); for (const w of weights) maskOfWeights(w, t)}})
    const rows: string[] = []
    for (const z of [0, 2, 4]) {
      const t = 360 / (256 * 2 ** z)
      let kept = 0, worst = 0
      lines.forEach((l, i) => {const m = maskOfWeights(weights[i], t); for (const v of m) kept += v; worst = Math.max(worst, worstDeviation(l, m))})
      rows.push(`z${z}: kept ${kept} worst ${round(worst, 3)}° (tolerance ${round(t, 3)}°)`)
    }
    console.log(`  ${label.padEnd(17)} first ${round(first)} ms, weigh ${round(cold)} ms, threshold z0..8 ${round(levels)} ms | ${rows.join(' | ')}`)
  }
}

// The whole display-detail sweep of a fresh source (what the first zoom gesture over a data set costs).
{
  const lines = sets[0].lines
  const sweep = () => {const source = {type: 'MultiLineString' as const, coordinates: lines.map(l => l.slice())}; for (let z = 0; z <= 8; z++) mapDisplayDetail(source, z)}
  console.log(`\nmapDisplayDetail, fresh 250k-point MultiLineString, zooms 0..8: ${round(time(sweep, 3))} ms`)
}

// drawVectors with and without `view` (viewGeometry): a dense world of coast walks (250k points) drawn as a site's
// PlanetCanvas draws it, at rest and in a drag preview, a frame after a frame of the same view (the caps of the view
// are made by the first). Path2D only counts the points d3 writes, so the times are d3's projection and the culling.
{
  const {createProjection} = await import('../../src/core/projection')
  const {drawVectors} = await import('../../src/render/vectors')
  const {viewGeometry} = await import('../../src/overlays/viewGeometry')
  class Counting {static n = 0; moveTo() {Counting.n++} lineTo() {Counting.n++} closePath() {} arc() {Counting.n++} rect() {}}
  Object.assign(globalThis, {Path2D: Counting})
  const context = {canvas: {width: 0, height: 0}, setTransform() {}, clearRect() {}, fill() {}, stroke() {}, fillText() {}, strokeText() {}} as unknown as CanvasRenderingContext2D
  const layers = [{id: 'coast', visible: true, features: sets[0].lines.map((l, i) => ({id: String(i), geometry: {type: 'LineString' as const, coordinates: l}, stroke: '#333'}))}]
  const viewport = {width: 1200, height: 800}, centre = sets[0].lines[0][2500]
  console.log('\ndrawVectors, 250k-point coast walks, 1200×800 (median ms; points written by d3)')
  for (const kind of ['orthographic', 'mercator'] as const) for (const zoom of [2, 5, 8]) for (const preview of [false, true]) {
    const projection = createProjection(kind, {longitude: centre[0], latitude: centre[1], zoom}, viewport)
    const row: string[] = []
    for (const [label, options] of [['plain', {}], ['view', {view: viewGeometry}]] as const) {
      const frame = () => drawVectors(context, projection, viewport, 1, layers, {}, preview ? zoom : null, null, 200, options)
      frame()
      Counting.n = 0; frame(); const written = Counting.n
      row.push(`${label} ${round(time(frame, 5))} ms (${written} pts)`)
    }
    console.log(`  ${kind.padEnd(12)} z${zoom} ${preview ? 'preview' : 'rest   '}  ${row.join(' | ')}`)
  }
}
