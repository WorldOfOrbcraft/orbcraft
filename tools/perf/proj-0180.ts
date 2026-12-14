#!/usr/bin/env bun
// The cost of the 0.18.0 projections (docs/proj-0180.md) against d3-geo-projection on the same work, from dist/.
//
//   bun tools/perf/proj-0180.ts [--json]
//
// Rows: forward and inverse per point (interrupted raws, the star maps), the path of a 10° graticule and of 2000 random
// rings through the lobe clip, and the culling of a lobed map against its plain map (capState per cap, no allocation:
// heap growth over 200 000 calls is printed; run with bun --expose-gc... or plain bun, whose gc() is Bun.gc). Each row is the median of 7 runs.
import {performance} from 'node:perf_hooks'
import {geoAzimuthalEquidistantRaw, geoGraticule10, geoPath} from 'd3-geo'
import * as d3p from 'd3-geo-projection'
import {createProjection, registerProjection} from '@dajiaohuang/orbcraft'
import {quincuncialStar, berghausStar} from '@dajiaohuang/orbcraft/projections'
import {definition as homolosine} from '@dajiaohuang/orbcraft/projections/interrupted-homolosine'
import {definition as mollweide} from '@dajiaohuang/orbcraft/projections/interrupted-mollweide'
import {definition as peirce} from '@dajiaohuang/orbcraft/projections/peirce-quincuncial'
import {definition as berghaus} from '@dajiaohuang/orbcraft/projections/berghaus'
import {median as statsMedian} from '../../src/perf/stats'

const json = process.argv.includes('--json')
const rows = []
const median = (values: number[]) => statsMedian(values) ?? 0
const time = (name: string, unit: string, count: number, run: () => void) => {
  run()
  const runs = []
  for (let i = 0; i < 7; i++) { const t = performance.now(); run(); runs.push((performance.now() - t) * 1e6 / count) }
  rows.push({name, unit, ns: Math.round(median(runs))})
}
let seed = 1
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const points: [number, number][] = Array.from({length: 20000}, () => [random() * 360 - 180, Math.asin(random() * 2 - 1) * 180 / Math.PI])
const rings = Array.from({length: 2000}, () => {
  const [x, y] = points[Math.floor(random() * points.length)], r = 2 + random() * 20
  const ring = Array.from({length: 33}, (_, i) => [x + r * Math.cos(i / 16 * Math.PI), Math.max(-89, Math.min(89, y + r * Math.sin(i / 16 * Math.PI)))])
  ring[32] = ring[0]
  ring.reverse() // clockwise: d3's small side
  return {type: 'Polygon' as const, coordinates: [ring]}
})
const pairs = [
  ['interrupted-homolosine', homolosine, d3p.geoInterruptedHomolosine()],
  ['interrupted-mollweide', mollweide, d3p.geoInterruptedMollweide()],
  ['peirce-quincuncial', peirce, d3p.geoPeirceQuincuncial()],
  ['berghaus', berghaus, d3p.geoBerghaus()],
] as const
let sink = 0
for (const [id, definition, d3] of pairs) {
  registerProjection(definition)
  const ours = definition.create()
  for (const [who, projection] of [['orbcraft', ours], ['d3-geo-projection', d3]] as const) {
    time(`${id} forward (${who})`, 'ns/point', points.length, () => { for (const p of points) sink += projection(p)?.[0] ?? 0 })
    const xy = points.map(p => projection(p)).filter(Boolean)
    time(`${id} invert (${who})`, 'ns/point', xy.length, () => { for (const p of xy) sink += projection.invert!(p!)?.[0] ?? 0 })
    const path = geoPath(projection)
    time(`${id} graticule path (${who})`, 'µs/path', 1000, () => { sink += path(geoGraticule10())!.length })
    time(`${id} 2000 rings path (${who})`, 'ns/ring', rings.length, () => { for (const ring of rings) sink += path(ring)?.length ?? 0 })
  }
}
const radians = points.map(([x, y]) => [x * Math.PI / 180, y * Math.PI / 180])
for (const [name, raw] of [['quincuncialStar(geoGuyouRaw)', quincuncialStar(d3p.geoGuyouRaw)], ['berghausStar', berghausStar(geoAzimuthalEquidistantRaw, d3p.geoBerghausRaw(5))]] as const)
  time(`${name} raw`, 'ns/point', radians.length, () => { for (const [l, p] of radians) sink += raw(l, p)[0] })
// The hot path of culling (src/overlays/caps.ts, not an entry, read from source by bun): capState of each ring's cap.
// The registries of the source are not dist's: the maps are registered there too.
const {sphereView, capState, capOfPolygons} = await import('../../src/overlays/caps.ts')
const source = await import('../../src/index.ts')
const caps = rings.map(ring => capOfPolygons([ring.coordinates])).filter(Boolean)
for (const id of ['interrupted-homolosine', 'homolosine'] as const) {
  ;(await import(`../../src/projections/by-id/${id}.ts`)).register()
  const view = sphereView(source.createProjection(id, {longitude: 30, latitude: 0, zoom: 1}, {width: 960, height: 480}))
  time(`${id} capState (${view!.lobed ? 'lobed frame' : 'frame'})`, 'ns/cap', caps.length, () => { for (const cap of caps) sink += capState(view!, cap!) })
  globalThis.gc?.(true)
  const before = process.memoryUsage().heapUsed
  for (let i = 0; i < 100; i++) for (const cap of caps) sink += capState(view!, cap!)
  rows.push({name: `${id} capState heap growth over ${caps.length * 100} calls`, unit: 'kB' as const, ns: Math.round((process.memoryUsage().heapUsed - before) / 1024)})
}
if (json) console.log(JSON.stringify({rows, sink: Number.isFinite(sink)}))
else for (const {name, unit, ns} of rows) console.log(`${String(ns).padStart(9)} ${unit.padEnd(9)} ${name}`)
