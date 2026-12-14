#!/usr/bin/env bun
// Benchmarks of lib-interact-0190 (docs/interact-0190.md):
//
//   bun tools/perf/interact-0190.ts [--json out.json] [--rounds 5]
//
// 1. Mixed pickers (#114): pickFirst over pickers of one kind, of three kinds, and of three kinds each wrapped as
//    nirn-atlas's MapPage.tsx wraps them (an adaptor that maps every hit to {id, kind}) against `mapPicker`.
// 2. Picking without a canvas (#126): `shapePicker` (screen rings once per projection, then a planar even-odd test)
//    against the spherical test serina-atlas's library-needs.md proposes (geoContains of projection.invert(pixel)),
//    on 1 000 regions; and the cost of putting them on screen (`screenShape`), which a page pays per projection.
// 3. Fitting a turned map: `rotatingCameras(model).fit` with a bearing against the model's fit north up.
// Each figure is the median of `--rounds` rounds (other agents run on this machine: the rounds alternate).
import {writeFileSync} from 'node:fs'
import {geoContains, geoOrthographic} from 'd3-geo'
import {areaPicker, linePicker, mapPicker, pickFirst, pointPicker, screenShape, shapePicker} from '../../src/overlays/pick.ts'
import {mapCameras, planeCameras, rotatingCameras} from '../../src/view/interact.ts'
import {median as statsMedian} from '../../src/perf/stats'

const arg = (name: string) => {const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined}
const rounds = Number(arg('rounds') ?? 5)
type Run = (n: number) => void
declare global { var sink: number; var sink2: number; var sink3: number }
const cases: {label: string; n: number; run: Run; samples: number[]}[] = []
const bench = (label: string, n: number, run: Run) => cases.push({label, n, run, samples: []})
const median = (values: number[]) => statsMedian(values) ?? 0

// A seeded random.
let seed = 7
const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)

// 1. Mixed pickers. 2 000 points, 500 lines of 20 segments, 1 000 areas (squares) over an 800 × 600 view.
const points = Array.from({length: 2000}, (_, i) => ({x: random() * 800, y: random() * 600, radius: 3, id: 'p' + i}))
const lines = Array.from({length: 500}, (_, i) => {
  const run = new Float64Array(42); let x = random() * 800, y = random() * 600
  for (let k = 0; k < 42; k += 2) {run[k] = x; run[k + 1] = y; x += random() * 20 - 10; y += random() * 20 - 10}
  return {lines: [run], width: 2, id: 'l' + i}
})
const areas = Array.from({length: 1000}, (_, i) => {
  const x = (i % 40) * 20, y = Math.floor(i / 40) * 24
  return {rings: [Float64Array.of(x, y, x + 20, y, x + 20, y + 24, x, y + 24)], id: 'a' + i}
})
const pixels: [number, number][] = Array.from({length: 1024}, () => [random() * 800, random() * 600])
{
  const one = [pointPicker(points)]
  const mixed = [pointPicker(points), linePicker(lines), areaPicker(areas)]
  // nirn-atlas MapPage.tsx: each picker wrapped by hand to answer {id, kind}.
  const wrap = <T extends {id: string | number}>(picker: import('../../src/overlays/pick').Picker<T>, kind: string) => (pixel: [number, number], tolerance: number) => {const hit = picker(pixel, tolerance); return hit ? {...hit, item: {id: hit.item.id, kind}} : null}
  const wrapped = [wrap(pointPicker(points), 'place'), wrap(linePicker(lines), 'road'), wrap(areaPicker(areas), 'region')]
  const mapped = [mapPicker(pointPicker(points), p => ({id: p.id, kind: 'place'})), mapPicker(linePicker(lines), l => ({id: l.id, kind: 'road'})), mapPicker(areaPicker(areas), a => ({id: a.id, kind: 'region'}))]
  let sink = 0
  bench('pick: pickFirst of one picker (2 000 points)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += pickFirst(one, pixels[i & 1023], 6) ? 1 : 0})
  bench('pick: pickFirst of three kinds (points, lines, areas)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += pickFirst(mixed, pixels[i & 1023], 6) ? 1 : 0})
  bench('pick: three kinds, each wrapped by hand (nirn)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += pickFirst(wrapped, pixels[i & 1023], 6) ? 1 : 0})
  bench('pick: three kinds, each through mapPicker', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += pickFirst(mapped, pixels[i & 1023], 6) ? 1 : 0})
  globalThis.sink = sink
}

// 2. Picking without a canvas: 1 000 regions (a 40 × 25 grid of the world) under an orthographic globe.
{
  const regions: { id: string; geometry: { type: "Polygon"; coordinates: number[][][]; }; }[] = []
  for (let i = 0; i < 40; i++) for (let j = 0; j < 25; j++) {
    const w = -180 + i * 9, s = -75 + j * 6
    regions.push({id: `${i}.${j}`, geometry: {type: 'Polygon', coordinates: [[[w, s], [w, s + 6], [w + 9, s + 6], [w + 9, s], [w, s]]]}})
  }
  const projection = geoOrthographic().rotate([-20, -30]).scale(280).translate([400, 300]).clipAngle(90)
  const shapes = regions.map(r => ({...screenShape(projection, r.geometry), r}))
  const picker = shapePicker(regions, projection, {geometry: r => r.geometry})
  let sink = 0
  bench('pick 1 000 regions: shapePicker (planar, screen rings kept)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += picker(pixels[i & 1023] as [number, number], 6) ? 1 : 0})
  bench('pick 1 000 regions: geoContains of projection.invert (serina)', 200, (n: number) => {
    for (let i = 0; i < n; i++) {
      const point = projection.invert!(pixels[i & 1023] as [number, number])
      if (point) for (const region of regions) if (geoContains(region.geometry, point)) {sink++; break}
    }
  })
  bench('screenShape of 1 000 regions (once per projection)', 5, (n: number) => {for (let i = 0; i < n; i++) for (const r of regions) sink += screenShape(projection, r.geometry).rings.length})
  globalThis.sink2 = sink + shapes.length
}

// 3. Fitting a turned map.
{
  const viewport = {width: 800, height: 600}, sphere = rotatingCameras(mapCameras('orthographic')), plane = rotatingCameras(planeCameras({extent: [0, 0, 1000, 500] as [number, number, number, number]}))
  let sink = 0
  bench('fit, orthographic: north up (the model\'s fit)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += sphere.fit!([-10, 35, 30, 55], viewport, 20).zoom})
  bench('fit, orthographic: turned 30° (two passes of 64 samples)', 2000, (n: number) => {for (let i = 0; i < n; i++) sink += sphere.fit!([-10, 35, 30, 55], viewport, 20, undefined, 30).zoom})
  bench('fit, plane: north up', 20000, (n: number) => {for (let i = 0; i < n; i++) sink += plane.fit!([100, 100, 500, 200], viewport, 20).zoom})
  bench('fit, plane: turned 30°', 20000, (n: number) => {for (let i = 0; i < n; i++) sink += plane.fit!([100, 100, 500, 200], viewport, 20, undefined, 30).zoom})
  globalThis.sink3 = sink
}

for (let round = 0; round < rounds; round++) for (const c of cases) {
  c.run(Math.min(c.n, 50))
  const t0 = performance.now()
  c.run(c.n)
  c.samples.push((performance.now() - t0) * 1000 / c.n)
}
const results: Record<string, number> = {}
for (const c of cases) {
  results[c.label] = median(c.samples)
  console.log(`${c.label.padEnd(66)} ${median(c.samples).toFixed(3).padStart(10)} µs  (median of ${rounds})`)
}
const out = arg('json')
if (out) writeFileSync(out, JSON.stringify(results, null, 2))
