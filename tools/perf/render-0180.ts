#!/usr/bin/env bun
// Benchmarks of lib-render-0180 (docs/render-0180.md): the new drawing and label work against what was there before.
//
//   bun tools/perf/render-0180.ts [baseRoot]
//
// baseRoot is a checkout of `next` before this line with dist/ built (default .local/base); this checkout's dist/ is
// the new one. Medians of repeated runs, in milliseconds. Path2D is a stand-in that only counts calls, so the numbers
// are the library's own work (winding, culling, d3's projection and the layout), not a canvas's.
import {resolve, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {geoEqualEarth, geoEquirectangular, geoOrthographic} from 'd3-geo'

const baseRoot = resolve(process.argv[2] ?? '.local/base')
const load = async (root: string, file: string) => import(pathToFileURL(join(root, 'dist', file)).href)
const [oldOverlays, newOverlays, oldLabels, newLabels, oldGuides, newContent] = await Promise.all([
  load(baseRoot, 'overlays.js'), load('.', 'overlays.js'), load(baseRoot, 'labels.js'), load('.', 'labels.js'), load(baseRoot, 'guides.js'), load('.', 'content-antimeridian.js'),
])
class Path {n = 0; moveTo() {this.n++} lineTo() {this.n++} closePath() {} rect() {} arc() {this.n++} addPath() {}}
Object.assign(globalThis, {Path2D: Path})
const context = (width = 1200, height = 800) => ({
  canvas: {width, height}, lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over', font: '',
  save() {}, restore() {}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}), transform() {}, beginPath() {}, rect() {}, clip() {}, setTransform() {},
  fill() {}, stroke() {}, fillText() {}, measureText: (text: string) => ({width: text.length * 6}),
})
const median = (xs: number[]) => {const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]}
function time(fn: () => void, runs = 15) {
  fn()
  const out = []
  for (let k = 0; k < runs; k++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180
const rows: {what: string; scale: string; before: string; after: string; ratio: string}[] = []
const row = (what: string, scale: string, before: number | null, after: number) => rows.push({what, scale, before: before === null ? '—' : before.toFixed(2), after: after.toFixed(2), ratio: before === null ? '—' : (after / before).toFixed(2)})

// 1. Winding: a layer of 4,000 ordinary regions (64 points each) is wound as before; polar regions cost a second pass.
{
  const random = generator(1), regions: { type: "Polygon"; coordinates: number[][][]; }[] = []
  for (let k = 0; k < 4000; k++) {
    const cx = random() * 340 - 170, cy = random() * 160 - 80, r = 0.2 + random() * 0.6, ring = []
    for (let i = 0; i <= 64; i++) {const a = (i % 64) / 64 * 2 * Math.PI * (k % 2 ? 1 : -1); ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])}
    regions.push({type: 'Polygon', coordinates: [ring]})
  }
  row('woundForSphere, 4,000 plain regions × 65 points', '260k points', time(() => {for (const g of regions) oldOverlays.woundForSphere(g)}), time(() => {for (const g of regions) newOverlays.woundForSphere(g)}))
  const polar: { type: "Polygon"; coordinates: number[][][]; }[] = []
  for (let k = 0; k < 400; k++) {
    const lat = (k % 2 ? 1 : -1) * (40 + random() * 40), dir = k % 3 ? 1 : -1, start = random() * 360 - 180, ring = []
    for (let i = 0; i < 360; i++) ring.push([wrap(start + dir * i), lat + 3 * Math.sin(i * 0.1)])
    ring.push([...ring[0]])
    polar.push({type: 'Polygon', coordinates: [ring]})
  }
  row('woundForSphere, 400 caps × 361 points (old: wrong for ~half)', '144k points', time(() => {for (const g of polar) oldOverlays.woundForSphere(g)}), time(() => {for (const g of polar) newOverlays.woundForSphere(g)}))
  row('splitAtAntimeridian + woundForSphere (0.17.0 way to draw them right)', '144k points', null, time(() => {for (const g of polar) newOverlays.woundForSphere(newContent.splitAtAntimeridian(g))}))
  // Drawing a layer of polar and plain regions under Equal Earth, unculled, from cold caches.
  const layer = {id: 'l', title: {en: 'l'}, frame: 'earth' as const, claims: [], regions: [...regions.slice(0, 1000), ...polar.slice(0, 100)].map((geometry, i) => ({id: `r${i}`, name: {en: `r${i}`}, geometry}))}
  const projection = geoEqualEarth().translate([600, 400]).scale(190)
  const fresh = () => ({...layer, regions: layer.regions.map(r => ({...r, geometry: {...r.geometry}}))})
  row('drawRegions, 1,000 plain + 100 polar regions, Equal Earth, cold', '1,100 regions', time(() => oldOverlays.drawRegions(context(), projection, fresh(), {unculled: true}), 7), time(() => newOverlays.drawRegions(context(), projection, fresh(), {unculled: true}), 7))
}

// 2. Labels: the engine without the new options, the painter's own labels against a layout, curved text, seams.
{
  const random = generator(2)
  const requests = Array.from({length: 5000}, (_, k) => {const x = random() * 1200, y = random() * 800; return {kind: 'point', width: 40 + (k % 7) * 6, height: 12, candidates: newLabels.pointLabelCandidates(x, y, 40 + (k % 7) * 6, 12)}})
  row('layoutLabels, 5,000 point labels × 8 candidates', '40k candidates', time(() => oldLabels.layoutLabels(requests, {width: 1200, height: 800})), time(() => newLabels.layoutLabels(requests, {width: 1200, height: 800})))
  const gapped = requests.map(r => ({...r, gap: [8, 2]}))
  row('layoutLabels, the same with a gap on each request', '40k candidates', null, time(() => newLabels.layoutLabels(gapped, {width: 1200, height: 800})))

  const n = 40, grid = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x0 = i * 100 / n, y0 = j * 75 / n, x1 = (i + 1) * 100 / n, y1 = (j + 1) * 75 / n
    grid.push({id: `g${i}-${j}`, name: {en: 'x'.repeat(3 + (i * 7 + j) % 9)}, geometry: {type: 'Polygon' as const, coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}})
  }
  const layer = {id: 'grid', title: {en: 'g'}, frame: 'plane' as const, claims: [], regions: grid}
  const plane = newOverlays.planeFrameProjection({extent: [0, 0, 100, 75] as [number, number, number, number]}, [1200, 800])
  const oldPainter = oldOverlays.createRegionPainter(layer), newPainter = newOverlays.createRegionPainter(layer)
  const label = (r: {name: {en: string}}) => r.name.en
  row('region painter draw with labels, 1,600 regions (own placement)', '1,600 labels', time(() => oldPainter.draw(context(), plane, {label})), time(() => newPainter.draw(context(), plane, {label})))
  row('the same, labels through layoutLabels', '1,600 labels', null, time(() => newPainter.draw(context(), plane, {label, labelLayout: newLabels.layoutLabels})))
  row('the same, layoutLabels with 2,000 point labels in one set', '3,600 labels', null, time(() => newPainter.draw(context(), plane, {label, labelLayout: (r: typeof requests, o: Parameters<typeof import('../../src/labels/layout').layoutLabels>[1]) => newLabels.layoutLabels([...r, ...requests.slice(0, 2000)], o)})))

  const advances = (text: string) => newLabels.glyphAdvances(text, (g: string) => g === ' ' ? 4 : 7).advances
  const lines = Array.from({length: 500}, () => {
    const cx = random() * 1200, cy = random() * 800, r = 60 + random() * 200, a0 = random() * 6, out = []
    for (let k = 0; k <= 80; k++) {const a = a0 + 2 * k / 80; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))}
    return out
  })
  let curved
  row('curvedLabelCandidates, 500 arcs × 81 points, 12 glyphs', '500 labels', null, time(() => {curved = lines.map(line => newLabels.curvedLabelCandidates(line, advances('River Twelve'), 11))}))
  const curvedRequests = curved!.filter((c: {candidates: readonly object[]}) => c.candidates.length).map((c: {candidates: readonly object[]}) => ({kind: 'line' as const, width: 0, height: 11, ...c}))
  row('layoutLabels, 500 curved + 2,000 point labels', '2,500 labels', null, time(() => newLabels.layoutLabels([...curvedRequests, ...requests.slice(0, 2000)], {width: 1200, height: 800, order: ['line', 'point']})))
  const straight = lines.map(line => newLabels.lineLabelCandidates(line, 84, 11)).map((c: {candidates: readonly object[]}) => ({kind: 'line', width: 84, height: 11, candidates: c}))
  row('layoutLabels, 500 upright line labels + 2,000 point labels (0.17.0 way)', '2,500 labels', null, time(() => newLabels.layoutLabels([...straight, ...requests.slice(0, 2000)], {width: 1200, height: 800, order: ['line', 'point']})))

  const lines10 = oldGuides.graticule({step: [10, 10]}), measure = (text: string): [number, number] => [text.length * 7, 12]
  const world = geoEquirectangular().fitSize([1200, 600], {type: 'Sphere'})
  row('graticuleLabelRequests, 10° world map', '54 lines', time(() => oldLabels.graticuleLabelRequests(lines10, world, {measure, extent: [[0, 0], [1200, 600]]})), time(() => newLabels.graticuleLabelRequests(lines10, world, {measure, extent: [[0, 0], [1200, 600]]})))
  row('graticuleLabelRequests, the same with seamLabels: both', '54 lines', null, time(() => newLabels.graticuleLabelRequests(lines10, world, {measure, extent: [[0, 0], [1200, 600]], seamLabels: 'both' as const})))
  const globe = geoOrthographic().rotate([-20, -30]).translate([600, 300]).scale(290)
  row('graticuleLabelRequests, globe, seamLabels: both', '54 lines', time(() => oldLabels.graticuleLabelRequests(lines10, globe, {measure, extent: [[0, 0], [1200, 600]]})), time(() => newLabels.graticuleLabelRequests(lines10, globe, {measure, extent: [[0, 0], [1200, 600]], seamLabels: 'both' as const})))
}

console.log('| What | Scale | Before ms | After ms | After/before |\n|---|---|---:|---:|---:|')
for (const r of rows) console.log(`| ${r.what} | ${r.scale} | ${r.before} | ${r.after} | ${r.ratio} |`)
