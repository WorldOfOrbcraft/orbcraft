#!/usr/bin/env bun
// Benchmarks of lib-planar-0230 (docs/planar-0230.md): the unified planar ring tools, ring assembly and
// Douglas–Peucker against the implementations of `next` before this line.
//
//   bun tools/perf/planar-0230.ts [baseRoot] [--rounds N] [--only <part of a case name>]
//
// baseRoot holds `src/` and `native/` of `next` before this line (default .local/base; make it with
// `git archive <base> src native | tar -x -C .local/base`). Old and new run alternately, each a median of repeated
// runs, and the table shows the median over the rounds, in milliseconds.
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {Position} from 'geojson'

const args = process.argv.slice(2)
const baseRoot = resolve(args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? '.local/base')
const rounds = Number(args[args.indexOf('--rounds') + 1]) || 5
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : ''
const load = (root: string, file: string) => import(pathToFileURL(join(root, 'src', file)).href)
const pair = (file: string) => Promise.all([load(baseRoot, file), load('.', file)])
const [[oldValidate, newValidate], [oldContours, newContours], [oldShape, newShape], [oldDetail, newDetail], [oldSpatial, newSpatial], [oldVisible, newVisible], [oldPick, newPick], [oldCoast, newCoast]] = await Promise.all([
  pair('editor/validate.ts'), pair('data/contours.ts'), pair('data/shapefile.ts'), pair('geometry/mapDisplayDetail.ts'), pair('content/spatial.ts'),
  pair('labels/visible.ts'), pair('overlays/pickShape.ts'), pair('geometry/coast.ts'),
])

const median = (xs: number[]) => {const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]}
function time(fn: () => unknown, runs = 7) {
  fn()
  const out: number[] = []
  for (let k = 0; k < runs; k++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return median(out)
}
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
function star(n: number, cx = 0, cy = 0, r = 10, seed = 1): Position[] {
  const rand = generator(seed), ring: Position[] = []
  for (let k = 0; k < n; k++) {const a = 2 * Math.PI * k / n, d = r * (0.7 + 0.3 * rand()); ring.push([cx + d * Math.cos(a), cy + d * Math.sin(a)])}
  ring.push([ring[0][0], ring[0][1]])
  return ring
}
type Case = {name: string; old: () => unknown; next: () => unknown; runs?: number}
const cases: Case[] = []

// Editor self-intersection: a valid star (the common case) of n vertices.
for (const n of [200, 1000, 4000]) for (const surface of ['plane', 'sphere'] as const) {
  const rings = [star(n, 0, 0, 20)]
  cases.push({name: `selfIntersection ${surface} ${n} vertices`, old: () => oldValidate.selfIntersection(rings, surface), next: () => newValidate.selfIntersection(rings, surface), runs: n > 1000 ? 3 : 7})
}

// Contour areas of a rough terrain: many rings, holes and islands.
{
  const w = 512, values = new Float32Array(w * w), rand = generator(7)
  const waves = Array.from({length: 24}, () => [rand() * 0.2, rand() * 0.2, rand() * 6, rand()])
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {let v = 0; for (const [a, b, c, d] of waves) v += d * Math.sin(a * i + b * j + c); values[j * w + i] = v}
  const grid = {width: w, height: w, values, bounds: [0, 0, w - 1, w - 1] as [number, number, number, number]}
  cases.push({name: 'contourAreas 512² rough, 3 thresholds', old: () => oldContours.contourAreas(grid, [-1, 0, 1]), next: () => newContours.contourAreas(grid, [-1, 0, 1]), runs: 3})
  cases.push({name: 'contourLines 512² rough, 3 levels', old: () => oldContours.contourLines(grid, [-1, 0, 1]), next: () => newContours.contourLines(grid, [-1, 0, 1]), runs: 3})
  cases.push({name: 'contourBands 512² rough, 4 thresholds', old: () => oldContours.contourBands(grid, [-2, -1, 0, 1]), next: () => newContours.contourBands(grid, [-2, -1, 0, 1]), runs: 3})
}

// A shapefile record of 3000 exteriors with one hole each (a district map with a lake per district).
{
  const rings: number[][][] = []
  for (let k = 0; k < 3000; k++) {
    const cx = (k % 60) * 10, cy = Math.floor(k / 60) * 10
    rings.push([[cx, cy], [cx, cy + 8], [cx + 8, cy + 8], [cx + 8, cy], [cx, cy]], [[cx + 2, cy + 2], [cx + 4, cy + 2], [cx + 4, cy + 4], [cx + 2, cy + 4], [cx + 2, cy + 2]])
  }
  const points = rings.flat(), parts: number[] = []
  let at = 0
  for (const r of rings) {parts.push(at); at += r.length}
  const body = new DataView(new ArrayBuffer(44 + 4 * parts.length + 16 * points.length))
  body.setInt32(0, 5, true); body.setInt32(36, parts.length, true); body.setInt32(40, points.length, true)
  parts.forEach((p, k) => body.setInt32(44 + 4 * k, p, true))
  points.forEach(([x, y], k) => {body.setFloat64(44 + 4 * parts.length + 16 * k, x, true); body.setFloat64(52 + 4 * parts.length + 16 * k, y, true)})
  const length = 108 + body.byteLength, shp = new DataView(new ArrayBuffer(length))
  shp.setInt32(0, 9994, false); shp.setInt32(24, length / 2, false); shp.setInt32(28, 1000, true); shp.setInt32(32, 5, true)
  shp.setInt32(100, 1, false); shp.setInt32(104, body.byteLength / 2, false)
  new Uint8Array(shp.buffer).set(new Uint8Array(body.buffer), 108)
  cases.push({name: 'readShapefile 3000 exteriors + 3000 holes', old: () => oldShape.readShapefile({shp: shp.buffer}), next: () => newShape.readShapefile({shp: shp.buffer}), runs: 3})
}

// Display detail of a large coastline at every zoom 0..8 (a fresh source each run: no cache across runs).
{
  const ring = star(200_000, 0, 0, 60, 3), rings = [ring, star(50_000, 0, 0, 20, 4).reverse()]
  const sweep = (api: {mapDisplayDetail: (s: unknown, z: number) => unknown}) => () => {
    const source = {type: 'Polygon', coordinates: rings.map(r => r.slice())}
    for (let z = 0; z <= 8; z++) api.mapDisplayDetail(source, z)
  }
  cases.push({name: 'mapDisplayDetail 250k vertices, zooms 0..8', old: sweep(oldDetail), next: sweep(newDetail), runs: 3})
  const line = {type: 'MultiLineString' as const, coordinates: [star(200_000, 0, 0, 60, 5)]}
  cases.push({name: 'simplifyCoast 200k vertices, 5 tolerances', old: () => {for (const t of [0.01, 0.03, 0.1, 0.3, 1]) oldCoast.simplifyCoast(line, t)}, next: () => {for (const t of [0.01, 0.03, 0.1, 0.3, 1]) newCoast.simplifyCoast(line, t)}, runs: 3})
}

// Label points: a detailed region (pole search on the simplified copy, checked on the original).
{
  const region = {id: 'r', name: {en: 'r'}, geometry: {type: 'Polygon', coordinates: [star(20_000, 0, 0, 10, 9), star(2_000, 2, 1, 2, 10).reverse()]}}
  cases.push({name: 'regionLabelPoint 22k vertices', old: () => oldSpatial.regionLabelPoint(region), next: () => newSpatial.regionLabelPoint(region)})
  const piece = [Float64Array.from(star(3000, 400, 300, 280, 11).flat())]
  cases.push({name: 'piecePole 3000 px vertices', old: () => oldVisible.piecePole(piece, 1), next: () => newVisible.piecePole(piece, 1)})
}

// Hover over 2000 screen areas.
{
  const areas = Array.from({length: 2000}, (_, k) => ({rings: [Float64Array.from(star(64, (k % 50) * 24, Math.floor(k / 50) * 24, 11, k).flat())]}))
  const rand = generator(12), pixels = Array.from({length: 2000}, () => [rand() * 1200, rand() * 960] as [number, number])
  cases.push({name: 'pickArea 2000 areas × 2000 pixels', old: () => {for (const p of pixels) oldPick.pickArea(areas, p)}, next: () => {for (const p of pixels) newPick.pickArea(areas, p)}})
}

// Each case runs in a process of its own (`--only`), so that one case's garbage and type feedback do not weigh on the next.
const rows: [string, number, number][] = []
const child = args.includes('--child')
for (const c of cases.filter(c => only ? (child ? c.name === only : c.name.includes(only)) : true)) {
  if (!child) {
    const out = Bun.spawnSync([process.execPath, import.meta.path, baseRoot, '--rounds', String(rounds), '--only', c.name, '--child'], {stderr: 'inherit'})
    rows.push(JSON.parse(out.stdout.toString().trim().split('\n').at(-1)!))
    continue
  }
  const olds: number[] = [], news: number[] = []
  for (let r = 0; r < rounds; r++) {
    if (r % 2) {news.push(time(c.next, c.runs)); olds.push(time(c.old, c.runs))}
    else {olds.push(time(c.old, c.runs)); news.push(time(c.next, c.runs))}
  }
  console.log(JSON.stringify([c.name, median(olds), median(news)]))
}
if (!child) {
  const pad = Math.max(...rows.map(r => r[0].length))
  console.log(`${'case'.padEnd(pad)}  ${'before ms'.padStart(10)}  ${'after ms'.padStart(10)}  ratio`)
  for (const [name, a, b] of rows) console.log(`${name.padEnd(pad)}  ${a.toFixed(2).padStart(10)}  ${b.toFixed(2).padStart(10)}  ${(a / b).toFixed(2)}×`)
}
