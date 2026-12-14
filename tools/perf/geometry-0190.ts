#!/usr/bin/env bun
// Benchmarks of lib-geometry-0190 (docs/geometry-0190.md): the new geometry work against what the sites do now and
// against the library before this line.
//
//   bun tools/perf/geometry-0190.ts [baseRoot]
//
// baseRoot is a checkout of `next` before this line (its src/ is imported; default .local/base). Medians of repeated
// runs, in milliseconds. Path2D is a stand-in that only counts calls, so painter numbers are the library's own work
// (winding, culling, d3's projection), not a canvas's.
import {resolve, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {geoOrthographic} from 'd3-geo'

const baseRoot = resolve(process.argv[2] ?? '.local/base')
const load = (root: string, file: string) => import(pathToFileURL(join(root, 'src', file)).href)
const [oldUnion, newUnion, newSeeds, newContent, newDistance, newFrames, oldOverlays, newOverlays, newSplit] = await Promise.all([
  load(baseRoot, 'content/union.ts'), load('.', 'content/union.ts'), load('.', 'content/seeds.ts'), load('.', 'content/index.ts'), load('.', 'content/seedDistance.ts'),
  load('.', 'content/frames.ts'), load(baseRoot, 'overlays/index.ts'), load('.', 'overlays/index.ts'), load('.', 'content/antimeridian.ts'),
])
class Path {n = 0; moveTo() {this.n++} lineTo() {this.n++} closePath() {} rect() {} arc() {this.n++} addPath() {}}
Object.assign(globalThis, {Path2D: Path})
const context = (width = 1200, height = 800) => ({
  canvas: {width, height}, lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over', font: '',
  save() {}, restore() {}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}), transform() {}, beginPath() {}, rect() {}, clip() {}, setTransform() {},
  fill() {}, stroke() {}, fillText() {}, measureText: (text: string) => ({width: text.length * 6}),
})
const median = (xs: number[]) => {const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]}
function time(fn: () => void, runs = 9) {
  fn()
  const out = []
  for (let k = 0; k < runs; k++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}
/** Time of a first use: `make` builds fresh state each run (not timed), `fn` is timed once on it. */
function cold<T>(make: () => T, fn: (state: T) => void, runs = 7) {
  const out = []
  for (let k = 0; k < runs; k++) {const state = make(); const t = performance.now(); fn(state); out.push(performance.now() - t)}
  return median(out)
}
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
type Layer = import("../../src/content/types").RegionLayer
type Shape = Layer["regions"][number]["geometry"]
const rows: Record<string,string>[] = []
const row = (what: string, scale: string, before: number | null, after: number) => rows.push({what, scale, before: before === null ? '—' : before.toFixed(2), after: after.toFixed(2), ratio: before === null ? '—' : (after / before).toFixed(2)})
const fields = {id: 'bench', title: {en: 'Bench'}, frame: 'bench' as const, claims: []}
const circle = (cx: number, cy: number, r: number, n = 32) => {const ring = Array.from({length: n}, (_, k) => [cx + r * Math.cos(k / n * 2 * Math.PI), cy + r * Math.sin(k / n * 2 * Math.PI)]); ring.push([...ring[0]]); return ring}
const vertices = (layer: Layer) => layer.regions.reduce((s, r) => s + (r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates).flat().reduce((t, ring: number[][]) => t + ring.length, 0), 0)

// 1. #130: nations as unions of provinces, land with lakes and islands in the lakes. teyvat-atlas regroups the rings
// of unionRegionGroups with its own nestHoles; the fixed union needs no second pass.
{
  const random = generator(3), lakes = [], islands = []
  for (let k = 0; k < 40; k++) {const cx = 10 + random() * 180, cy = 10 + random() * 100, r = 2 + random() * 3; lakes.push(circle(cx, cy, r)); islands.push(circle(cx, cy, r / 3))}
  const land = [[0, 0], [200, 0], [200, 120], [0, 120], [0, 0]]
  const seeds = Array.from({length: 1500}, (_, k) => ({id: `p${k}`, point: [random() * 200, random() * 120]}))
  const {layer} = newSeeds.seedPartition({surface: 'plane' as const, layer: fields, seeds, masks: [{id: 'land', geometry: [
    {add: {type: 'Polygon' as const, coordinates: [land]}}, {subtract: {type: 'MultiPolygon' as const, coordinates: lakes.map(r => [r])}}, {add: {type: 'MultiPolygon' as const, coordinates: islands.map(r => [r])}},
  ]}]})
  const centres = Array.from({length: 25}, () => [random() * 200, random() * 120]), groups: Record<string,string[]> = {}
  for (const region of layer.regions) {
    const p = newContent.regionLabelPoint(region)
    let best = 0
    centres.forEach((c, k) => {if (Math.hypot(c[0] - p[0], c[1] - p[1]) < Math.hypot(centres[best][0] - p[0], centres[best][1] - p[1])) best = k})
    ;(groups[`n${best}`] ??= []).push(region.id)
  }
  // teyvat-atlas scripts/build-map.ts, nestHoles, as written there.
  function nestHoles(geometry: Shape) {
    const rings = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).flat()
    const signed = (ring: number[][]) => {let sum = 0; for (let i = 0; i < ring.length - 1; i++) sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]; return sum / 2}
    const inside = ([x, y]: number[], ring: number[][]) => {let odd = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > y) !== (ring[j][1] > y) && x < (ring[j][0] - ring[i][0]) * (y - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) odd = !odd; return odd}
    const outers = rings.filter((ring: number[][]) => signed(ring) > 0).map(ring => [ring])
    for (const hole of rings.filter((ring: number[][]) => signed(ring) < 0)) {
      const holders = outers.filter(([outer]) => inside(hole[0], outer) && Math.abs(signed(outer)) > Math.abs(signed(hole)))
      holders.sort((a, b) => signed(a[0]) - signed(b[0]))[0].push(hole)
    }
    return outers.length === 1 ? {type: 'Polygon' as const, coordinates: outers[0]} : {type: 'MultiPolygon' as const, coordinates: outers}
  }
  const site = time(() => {for (const g of oldUnion.unionRegionGroups(layer, groups).values()) nestHoles(g)}, 5)
  const fixed = time(() => newUnion.unionRegionGroups(layer, groups), 5)
  row('#130 unionRegionGroups: 0.18 + site nestHoles → fixed union', `${layer.regions.length} provinces, 25 nations, 40 lake islands`, site, fixed)
  const all = [...newUnion.unionRegionGroups(layer, groups).values()]
  row('#130 nestRings of the 25 unions (when rings come from elsewhere)', `${all.reduce((s, g) => s + (g.type === 'Polygon' ? 1 : g.coordinates.length), 0)} polygons`, time(() => {for (const g of all) nestHoles(g)}), time(() => {for (const g of all) newUnion.nestRings(g)}))
}

// 2. #150: hyborian-atlas partitions a jittered grid itself (nearest weighted seed through a warped domain, refused
// across walls, then buildRegionTopology + dissolveTopologyLayer); seedPartition takes the same rule as a hook.
let hyborianLayer
{
  const random = generator(5)
  const W = 100, H = 60, D = 0.5, NI = W / D, NJ = H / D
  const seeds = Array.from({length: 40}, (_, k) => ({id: `r${k}`, point: [2 + random() * (W - 4), 2 + random() * (H - 4)], weight: 0.7 + random() * 0.8}))
  const walls = [[[20, 5], [28, 20], [26, 35]], [[60, 10], [70, 25]], [[80, 40], [90, 55], [95, 50]]]
  const warp = ([x, y]: number[]) => [x + 2.5 * Math.sin(y / 4.3) * Math.cos(x / 7.1), y + 2 * Math.cos(x / 5.7) * Math.sin(y / 3.9)]
  const crosses = (a: number[], b: number[], c: number[], d: number[]) => {
    const o = (p: number[], q: number[], r: number[]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return (o(a, b, c) > 0) !== (o(a, b, d) > 0) && (o(c, d, a) > 0) !== (o(c, d, b) > 0)
  }
  const wallSegments = walls.flatMap(l => l.slice(1).map((b, k) => [l[k], b]))
  const site = () => {
    const hash = (i: number, j: number, k: number) => {const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s)}
    const corner = (i: number, j: number) => {const edge = i === 0 || j === 0 || i === NI || j === NJ; return [i * D + (edge ? 0 : (hash(i, j, 1) - 0.5) * 0.55 * D), j * D + (edge ? 0 : (hash(i, j, 2) - 0.5) * 0.55 * D)]}
    const corners: number[][] = []
    for (let j = 0; j <= NJ; j++) for (let i = 0; i <= NI; i++) corners.push(corner(i, j))
    const at = (i: number, j: number) => corners[j * (NI + 1) + i]
    const cells = []
    for (let j = 0; j < NJ; j++) for (let i = 0; i < NI; i++) {
      const ring = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]
      const c = [(ring[0][0] + ring[2][0]) / 2, (ring[0][1] + ring[2][1]) / 2], q = warp(c as [number, number])
      let best = null, bestD = Infinity
      for (const s of seeds) {
        let d = Math.hypot(q[0] - s.point[0], q[1] - s.point[1]) / s.weight
        if (wallSegments.some(([a, b]) => crosses(c, s.point, a, b))) d += 1000
        if (d < bestD) {bestD = d; best = s.id}
      }
      cells.push({id: `c${i}_${j}`, name: {en: ''}, parent: best, geometry: {type: 'Polygon' as const, coordinates: [[...ring, ring[0]]]}})
    }
    const topology = newContent.buildRegionTopology({...fields, regions: cells}, {tolerance: 1e-7})
    topology.layers = [newContent.dissolveTopologyLayer(topology, 0, {group: (r: {parent: string}) => r.parent})]
    return newContent.topologyToLayers(topology)[0]
  }
  const domain = {id: 'land', geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [W, 0], [W, H], [0, H], [0, 0]]]}}
  const distance = newDistance.barrierDistance(walls, {penalty: 1000, base: newDistance.weightedDistance({base: newDistance.warpedDistance(warp)})})
  const hooked = () => newSeeds.seedPartition({surface: 'plane' as const, layer: fields, seeds, masks: [domain], cells: newDistance.distanceCells(distance, {resolution: NI})}).layer
  const a = site(), b = hooked()
  hyborianLayer = b
  row(`#150 weighted, warped, walled partition: site grid + dissolve → seedPartition hook (vertices ${vertices(a)} → ${vertices(b)})`, `40 seeds, ${NI}×${NJ} grid, 3 walls`, time(site, 3), time(hooked, 3))
  const voronoi = () => newSeeds.seedPartition({surface: 'plane' as const, layer: fields, seeds, masks: [domain]})
  row('#150 seedPartition: exact Voronoi → plain-distance hook (cost of the grid)', `40 seeds, ${NI}×${NJ} grid`, time(voronoi, 3), time(() => newSeeds.seedPartition({surface: 'plane' as const, layer: fields, seeds, masks: [domain], cells: newDistance.distanceCells((p: number[], s: number[], i: number, d: number) => d, {resolution: NI})}), 3))
  const globe = Array.from({length: 200}, (_, k) => ({id: `g${k}`, point: [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI]}))
  row('#150 sphere: Voronoi → plain-distance hook, resolution 360', '200 seeds', time(() => newSeeds.seedPartition({surface: 'sphere' as const, layer: fields, seeds: globe, masks: [{id: 'w'}]}), 3),
    time(() => newSeeds.seedPartition({surface: 'sphere' as const, layer: fields, seeds: globe, masks: [{id: 'w'}], cells: newDistance.distanceCells((p: number[], s: number[], i: number, d: number) => d, {resolution: 360})}), 3))
}

// 3. #149: westeros-atlas's chartToWorld against the cylindrical FrameLink, a million points.
{
  const K = Math.cos(35 * Math.PI / 180), round = (v: number) => Number(v.toFixed(6))
  const chartToWorld = ([x, y]: number[]) => [round(x / K), round(y)]
  const world = {id: 'w', label: {en: 'W'}, shape: 'sphere' as const, radiusStatus: 'unknown' as const, nature: 'editorial' as const}
  const chart = {id: 'c', label: {en: 'C'}, shape: 'plane' as const, unit: 'degree' as const, nature: 'editorial' as const, parent: {frame: 'w' as const, position: [0, 0] as [number, number], link: {kind: 'cylindrical' as const, projection: 'equirectangular' as const, standardParallel: 35}}}
  const convert = newFrames.frameConverter([world, chart], 'c', 'w'), random = generator(9)
  const points = Array.from({length: 1e6}, () => [random() * 100 - 30, random() * 88 - 10])
  row('#149 chart → world: site chartToWorld → frameConverter (cylindrical)', '1,000,000 points', time(() => {for (const p of points) chartToWorld(p as [number, number])}, 5), time(() => {for (const p of points) convert(p)}, 5))
}

// 4. #125: polar caps read for a chosen pole cost what `nearer` cost.
{
  const random = generator(11), wrap = (x: number) => ((x + 180) % 360 + 360) % 360 - 180, polar: { type: "Polygon"; coordinates: number[][][]; }[] = []
  for (let k = 0; k < 400; k++) {
    const lat = (k % 2 ? 1 : -1) * (10 + random() * 70), dir = k % 3 ? 1 : -1, start = random() * 360 - 180, ring = []
    for (let i = 0; i < 360; i++) ring.push([wrap(start + dir * i), lat + 3 * Math.sin(i * 0.1)])
    ring.push([...ring[0]])
    polar.push({type: 'Polygon', coordinates: [ring]})
  }
  row('#125 woundForSphere polar caps: 0.18 nearer → north', '400 × 361 points', time(() => {for (const g of polar) oldOverlays.woundForSphere(g)}), time(() => {for (const g of polar) newOverlays.woundForSphere(g, 'north')}))
  // Alternated rounds, medians: the two are the same code but for one typeof test per geometry.
  const olds = [], news = []
  for (let r = 0; r < 5; r++) {olds.push(time(() => {for (const g of polar) oldOverlays.woundForSphere(g)})); news.push(time(() => {for (const g of polar) newOverlays.woundForSphere(g)}))}
  row('#125 woundForSphere polar caps: 0.18 nearer → 0.19 nearer (5 alternated rounds)', '400 × 361 points', median(olds), median(news))
}

// 5. #123: dune-atlas's first switch to a sphere: a polar azimuthal chart moved onto the sphere, cut at the
// antimeridian (caps: 'd3') and given to a painter, against the painter reading the uncut layer (polar: 'd3').
{
  const random = generator(13), R = 170
  const seeds = Array.from({length: 300}, (_, k) => {const r = Math.sqrt(random()) * R * 0.98, a = random() * 2 * Math.PI; return {id: `d${k}`, point: [r * Math.cos(a), r * Math.sin(a)]}})
  const {layer: chartLayer} = newSeeds.seedPartition({surface: 'plane' as const, layer: fields, seeds, masks: [{id: 'disc', geometry: {type: 'Polygon' as const, coordinates: [circle(0, 0, R, 720)]}}]})
  // dune: chart → lon/lat (longitude anticlockwise, latitude 90° at the centre), rings reversed for d3.
  const toSphere = ([x, y]: number[]) => [Math.atan2(y, x) * 180 / Math.PI, 90 - Math.hypot(x, y)]
  const onSphere = {...chartLayer, regions: chartLayer.regions.map((region: Layer["regions"][number]) => {
    const polygons = (region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates).map(p => p.map((ring: number[][]) => ring.map(toSphere).reverse()))
    return {...region, geometry: polygons.length === 1 ? {type: 'Polygon' as const, coordinates: polygons[0]} : {type: 'MultiPolygon' as const, coordinates: polygons}}
  })}
  const projection = geoOrthographic().rotate([-30, -50]).translate([600, 400]).scale(380)
  const split = cold(() => null, () => {
    const cut = newSplit.splitLayerAtAntimeridian(onSphere, {caps: 'd3'})
    newOverlays.createRegionPainter(cut, {seams: newSplit.isSeamStep, polar: 'd3'}).draw(context(), projection)
  })
  const uncut = cold(() => null, () => newOverlays.createRegionPainter(onSphere, {polar: 'd3'}).draw(context(), projection))
  row('#123 first sphere frame: cut + painter + draw → painter of the uncut layer (polar d3) + draw', `${onSphere.regions.length} regions, ${vertices(onSphere)} points`, split, uncut)
}

// 6. #154: what a drag frame of the region painter costs the page's thread, which the Worker now takes.
{
  const painter = newOverlays.createRegionPainter(hyborianLayer), ctx = context()
  let k = 0
  const frame = () => painter.draw(ctx, geoOrthographic().rotate([-(k++ % 60), -20]).translate([600, 400]).scale(2000))
  // Only the page's thread: the Worker spends this per frame and the page puts a bitmap on its canvas.
  row('#154 region painter frame (orthographic, turned each frame), taken off the page thread by serveRegionRaster', `${hyborianLayer.regions.length} regions, ${vertices(hyborianLayer)} points`, null, time(frame, 21))
}

console.table(rows)
