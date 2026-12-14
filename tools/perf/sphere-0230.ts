// Benchmarks of the 0.23.0 sphere line: the hot paths that use core/angles, core/sphereMath, core/streamProbe and
// geodesy/sphereWinding. Usage: bun tools/perf/sphere-0230.ts [--baseline <checkout>] [--rounds 15] [--json]
// With --baseline another checkout (the release before) is loaded through its own src in the same process and each
// workload runs old and new in alternation (the order flipped every round), medians compared: runs in separate
// processes differed by up to 20% on an unchanged control (d3's geoDistance) on a machine shared with other agents.
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import * as d3 from 'd3-geo'

const args = process.argv.slice(2)
const option = (name: string, fallback: string) => {const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback}
const rounds = Number(option('--rounds', '15'))
const baseline = args.includes('--baseline') ? resolve(option('--baseline', '')) : null

async function modules(root: string) {
  const load = async (path: string) => import(pathToFileURL(join(root, 'src', path)).href)
  return {
    brush: await load('editor/brush.ts'), projection: await load('core/projection.ts'), labels: await load('labels/graticule.ts'),
    guides: await load('guides/graticule.ts'), regions: await load('overlays/regions.ts'), editorSphere: await load('editor/sphere.ts'),
    editorValidate: await load('editor/validate.ts'), geodesy: await load('geodesy/sphere.ts'),
  }
}
type Modules = Awaited<ReturnType<typeof modules>>
const sets: Modules[] = [await modules(resolve(join(import.meta.dir, '../..')))]
if (baseline) sets.push(await modules(baseline))

let seed = 7
const random = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const N = 200_000
const pairs = Float64Array.from({length: 4 * N}, (_, i) => i % 2 ? random() * 180 - 90 : random() * 360 - 180)
const median = (values: number[]) => {const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]}
const results: {name: string; size: string; ms: number; baselineMs?: number; speedup?: number; same?: boolean}[] = []
function measure(name: string, size: string, run: (m: Modules) => unknown) {
  const times = sets.map(() => [] as number[]), sinks = sets.map(m => run(m)) // warm, and the answers to compare
  for (let r = 0; r < rounds; r++) {
    const order = r % 2 ? [...sets.keys()].reverse() : [...sets.keys()]
    for (const k of order) {const t = performance.now(); run(sets[k]); times[k].push(performance.now() - t)}
  }
  const ms = +median(times[0]).toFixed(2)
  if (sets.length === 1) {results.push({name, size, ms}); return}
  const baselineMs = +median(times[1]).toFixed(2)
  results.push({name, size, ms, baselineMs, speedup: +(baselineMs / ms).toFixed(2), same: JSON.stringify(sinks[0]) === JSON.stringify(sinks[1])})
}

const a: [number, number] = [0, 0], b: [number, number] = [0, 0]
const at = (i: number) => {a[0] = pairs[4 * i]; a[1] = pairs[4 * i + 1]; b[0] = pairs[4 * i + 2]; b[1] = pairs[4 * i + 3]}
// 1. Distances: geodesy's centralAngle (the one sphereMath now holds) against d3's geoDistance.
measure('centralAngle', `${N} pairs`, m => {let s = 0; for (let i = 0; i < N; i++) {at(i); s += m.geodesy.centralAngle(a, b)} return s})
measure('d3 geoDistance', `${N} pairs`, () => {let s = 0; for (let i = 0; i < N; i++) {at(i); s += d3.geoDistance(a, b)} return s})
// 2. Interpolation: the editor's slerp (acos before 0.23.0, sphereMath's atan2 since).
measure('editor slerp', `${N} pairs`, m => {let s = 0; for (let i = 0; i < N; i++) {at(i); s += m.editorSphere.slerp(a, b, 0.3)[0]} return s})
measure('geodesy sphereDestination', `${N} starts`, m => {let s = 0; for (let i = 0; i < N; i++) {at(i); s += m.geodesy.sphereDestination(a, b[0] + 180, 1e5, 6.371e6)[0]} return s})
// 3. The terrain brush: a 2 000 km dab on a 2048 × 1024 global grid (about 290 000 cells tested).
const width = 2048, height = 1024
const grid = {width, height, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: new Float32Array(width * height), noData: -9999}
measure('paintTerrain', '2048×1024 grid, r = 2000 km', m => m.brush.paintTerrain(grid, {radiusM: 6.371e6}, [30, 40], {radiusM: 2e6, strengthM: 10, mode: 'raise'}).values[0])
// 4. Raster inversion: invertPoint through the stream probe over a 512 × 512 orthographic canvas.
const globe = d3.geoOrthographic().translate([256, 256]).scale(250).rotate([-20, -30])
measure('invertPoint', '512×512 orthographic', m => {
  const probe = m.projection.visiblePointProjector(globe), pixel: [number, number] = [0, 0]
  let hits = 0
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {pixel[0] = x + 0.5; pixel[1] = y + 0.5; if (m.projection.invertPoint(globe, 'orthographic', pixel, probe)) hits++}
  return hits
})
// 5. Graticule labels on a globe and on a world map (5° lines).
const lines = sets[0].guides.graticule({step: [5, 5]})
const measureText = (text: string) => [text.length * 7, 12] as const
measure('graticuleLabelRequests', `${lines.length} lines, globe 800×800`, m => m.labels.graticuleLabelRequests(lines, d3.geoOrthographic().translate([400, 400]).scale(380).rotate([-10, -40]).clipExtent([[0, 0], [800, 800]]), {measure: measureText, extent: [[0, 0], [800, 800]]}).length)
measure('graticuleLabels', `${lines.length} lines, minSpacingPx 30`, m => m.guides.graticuleLabels(lines, {projection: d3.geoEquirectangular().translate([480, 240]).scale(150), minSpacingPx: 30, seamLabels: 'both'}).length)
// 6. Winding: rings round the pole (one cap and one band per polygon) of 3 600 points, as regions and the editor wind them.
const ring = (lat: number, east: boolean, n = 3600) => Array.from({length: n + 1}, (_, k) => [east ? -180 + 360 * k / n : 180 - 360 * k / n, lat + Math.sin(k / 30)])
const polar = Array.from({length: 64}, (_, k) => ({type: 'Polygon' as const, coordinates: k % 2 ? [ring(60, k % 4 === 1)] : [ring(30, true), ring(-30, true)]}))
measure('woundForSphere', '64 polar polygons × 3600 pts', m => polar.reduce((n, g) => n + m.regions.woundForSphere(g).coordinates.length, 0))
measure('editor fixWinding', '64 polar polygons × 3600 pts', m => polar.reduce((n, g) => n + (m.editorValidate.fixWinding(g) as {coordinates: unknown[]}).coordinates.length, 0))

if (args.includes('--json')) console.log(JSON.stringify({baseline, rounds, results}))
else for (const r of results) console.log(`${r.name.padEnd(28)} ${r.size.padEnd(36)} ${String(r.ms).padStart(9)} ms` + (r.baselineMs === undefined ? '' : `  baseline ${r.baselineMs} ms  ${r.speedup}×  ${r.same ? 'same result' : 'RESULT DIFFERS'}`))
