#!/usr/bin/env bun
// lib-topology-0200 benchmarks and site comparisons, read-only on the sites' built region files.
//
//   bun tools/perf/topology-0200.ts [--repo D:/repo] [--runs 15]
//
// #161: each site's regions decoded, every ring turned to another start, then built with the default (arcs only at
// junctions) and with `ringStarts: true` (0.19 behaviour): arcs and exact-encoding bytes.
// #155: lovecraft's New England topology (towns, counties, states; four levels of detail) re-encoded at 5 digits
// with the guard per layer (0.19), across layers (0.20 default) and with a baseline.
// #165: topologyBounds against topologyToLayers + regionBounds (what megacity's map page does), median of runs.
// Sites that are not checked out are skipped. Nothing is written.
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {
  buildRegionTopology, decodeRegionTopology, encodeRegionLayers, encodeRegionTopology, isEncodingCheckError, regionBounds,
  topologyBounds, topologyStats, topologyToLayers,
} from '../../src/content/index.ts'
import {roundingGuardWith} from '../../src/content/repair.ts'
import {median as statsMedian} from '../../src/perf/stats'
import {isGzip} from '../../src/data/gzip'

const arg = (name: string, fallback: string | number) => {const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback}
const repo = String(arg('--repo', 'D:/repo')), runs = Number(arg('--runs', 15))
const median = (values: number[]) => statsMedian(values) ?? 0
const time = (f: () => unknown) => {const t = performance.now(); f(); return performance.now() - t}
const read = (path: string) => {const bytes = new Uint8Array(readFileSync(path)); return isGzip(bytes) ? new Uint8Array(gunzipSync(bytes)) : bytes}

/** Every ring turned to start `k` vertices later, k from the ring's place (deterministic). */
function turned(layers: import('../../src/content/types').RegionLayer[]) {
  let n = 0
  const ring = (points: number[][]) => {const open = points.slice(0, -1), s = (n++ * 7 + 3) % open.length, out = [...open.slice(s), ...open.slice(0, s)]; return [...out, out[0]]}
  return layers.map(layer => ({...layer, regions: layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon' as const, coordinates: region.geometry.coordinates.map(ring)}
    : {type: 'MultiPolygon' as const, coordinates: region.geometry.coordinates.map(polygon => polygon.map(ring))}}))}))
}

const sites: [string, string][] = [
  ['toril', 'toril-atlas/.local/dist-after/assets/faerun-CoTqp0vr.bin'],
  ['megacity', 'megacity-atlas/src/map/city.bin'],
  ['continent', 'continent-atlas/.local/dist-3/assets/continent-BHEBTRML.bin'],
  ['lands-between', 'lands-between-atlas/src/map/surface.bin'],
  ['lovecraft', 'lovecraft-atlas/.local/base-dist/assets/newengland-DCIBUWio.bin'],
]
const loaded = new Map()
for (const [site, file] of sites) {
  const path = join(repo, file)
  if (existsSync(path)) loaded.set(site, decodeRegionTopology(read(path)))
  else console.log(`${site}: ${file} not found, skipped`)
}

console.log('\n#161 arcs and bytes: as shipped / every ring turned')
for (const [site, {topology}] of loaded) {
  const layers = topologyToLayers(topology), other = turned(layers)
  const arcs = (l: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], ringStarts?: boolean) => topologyStats(buildRegionTopology(l, {tolerance: topology.tolerance, ringStarts})).arcs
  const bytes = (l: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], ringStarts?: boolean) => encodeRegionLayers(l, {tolerance: topology.tolerance, ringStarts}).length
  console.log(`${site}: ${layers.reduce((s, l) => s + l.regions.length, 0)} regions in ${layers.length} layers; default arcs ${arcs(layers)} / ${arcs(other)}, bytes ${bytes(layers)} / ${bytes(other)}; ringStarts:true arcs ${arcs(layers, true)} / ${arcs(other, true)}, bytes ${bytes(layers, true)} / ${bytes(other, true)}`)
}

const lovecraft = loaded.get('lovecraft')
if (lovecraft) {
  console.log('\n#155 lovecraft New England, 5 digits, no repair')
  const {topology, detail} = lovecraft
  for (const [label, options] of [['per layer (0.19)', {parents: 'layer'}], ['across layers (0.20 default)', {}], ['across layers + baseline', {baseline: true}]] as const) {
    let outcome = 'passes'
    const ms = time(() => {
      try {encodeRegionTopology(topology, {digits: 5, detail, verify: roundingGuardWith({repair: false, checkTolerance: 1e-7, ...options})})} catch (e) {
        if (!isEncodingCheckError(e)) throw e
        const kinds: Record<string, number> = {}
        for (const {problem} of e.found) kinds[problem.kind] = (kinds[problem.kind] ?? 0) + 1
        outcome = `throws: ${e.found.length} problems ${JSON.stringify(kinds)}`
      }
    })
    console.log(`${label}: ${outcome} in ${ms.toFixed(0)} ms`)
  }
}

console.log(`\n#165 bounds of every region, median of ${runs} runs`)
for (const [site, {topology}] of loaded) {
  const fast = [], slow = []
  for (let r = 0; r < runs; r++) {
    fast.push(time(() => topologyBounds(topology)))
    slow.push(time(() => {for (const layer of topologyToLayers(topology)) for (const region of layer.regions) regionBounds(region)}))
  }
  const same = JSON.stringify(topologyBounds(topology).layers) === JSON.stringify(topologyToLayers(topology).map(l => l.regions.map(regionBounds)))
  console.log(`${site}: topologyBounds ${median(fast).toFixed(2)} ms, topologyToLayers + regionBounds ${median(slow).toFixed(2)} ms (${(median(slow) / median(fast)).toFixed(1)}×), same boxes: ${same}`)
}
