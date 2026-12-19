// rtk proxy bun tools/perf/regions-0380.ts [--rounds N]
// 0.38: the point significance of levels of detail, in TypeScript (`arcSignificance`, what the region painter and the
// region raster server now use) and in the regions kernel (`arcKernel`, what `rankRegionTopology` uses), and the
// whole ranking with each. Topologies: jittered n×n meshes of quads with 24 points per cell edge (n = 20, 60, 120).
// "first" is the first call in this process (the kernel's includes compiling its WebAssembly module, the cost a page
// pays on the first frame that ranks); "warm" the median over the rounds of the median of repeated calls. The values
// and the ranks must be equal. Milliseconds.
import {mulberry32} from '../../src/core/random'
import {median} from '../../src/perf/stats'
import {arcSignificance} from '../../src/content/significance'
import {rankTopologyWith} from '../../src/content/detailRank'
import {buildRegionTopology} from '../../src/content/topology'
import {batch} from '../../src/native/compute'
import regionsBinary from '../../src/native/regionsBinary'

// 0.41: rankRegionTopology ranks with arcSignificance; the kernel column is the crate itself, as the library ran it
// until 0.40.
const regionRun = batch(regionsBinary)
const arcKernel = (arcs: readonly Float64Array[]) => regionRun(0, 2 + arcs.reduce((n, a) => n + a.length, 0) + arcs.length, data => {
  let at = 2
  for (const arc of arcs) {data[at++] = arc.length >> 1; data.set(arc, at); at += arc.length}
})
import type {RegionLayer} from '../../src/content/types'

const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 5

function mesh(n: number, seed: number): RegionLayer {
  const random = mulberry32(seed), pts: [number, number][][] = []
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      pts[i].push([i * 10 + (edge ? 0 : (random() - 0.5) * 6), j * 10 + (edge ? 0 : (random() - 0.5) * 6)])
    }
  }
  // Each edge gets 23 wiggling points, the same seen from both cells.
  const edge = (a: [number, number], b: [number, number]) => {
    const out: [number, number][] = [], r = mulberry32(Math.round(a[0] * 7 + a[1] * 13 + b[0] * 17 + b[1] * 19))
    for (let t = 1; t < 24; t++) out.push([a[0] + (b[0] - a[0]) * t / 24 + (r() - 0.5) * 0.3, a[1] + (b[1] - a[1]) * t / 24 + (r() - 0.5) * 0.3])
    return out
  }
  const side = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? edge(a, b) : edge(b, a).reverse()
  const regions = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const c = [pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1]], ring: [number, number][] = []
    for (let k = 0; k < 4; k++) ring.push(c[k], ...side(c[k], c[(k + 1) % 4]))
    ring.push(c[0])
    regions.push({id: `c${i}_${j}`, name: {en: `C${i}.${j}`}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  return {id: 'mesh', title: {en: 'Mesh'}, frame: 'plane', claims: [], regions} as unknown as RegionLayer
}

function time(run: () => unknown, repeat: number) {
  const warm: number[] = []
  for (let round = 0; round < rounds; round++) {
    const times: number[] = []
    for (let k = 0; k < repeat; k++) {const t = performance.now(); run(); times.push(performance.now() - t)}
    warm.push(median(times)!)
  }
  return median(warm)!
}

let first = true
for (const n of [20, 60, 120]) {
  const topology = buildRegionTopology(mesh(n, n)), arcs = topology.arcs, points = arcs.reduce((s, a) => s + (a.length >> 1), 0)
  const tolerances = [0.05, 0.2, 1, 4]
  let t = performance.now()
  const ts = arcSignificance(arcs)
  const firstTs = performance.now() - t
  t = performance.now()
  const wasm = arcKernel(arcs)
  const firstWasm = performance.now() - t
  for (let k = 0; k < ts.length; k++) if (!Object.is(ts[k], wasm[k])) throw Error(`mesh ${n}: value ${k} differs`)
  const rankTs = rankTopologyWith(topology, tolerances, arcSignificance), rankWasm = rankTopologyWith(topology, tolerances, a => arcKernel(a))
  if (JSON.stringify(rankTs.ranks.map(r => [...r])) !== JSON.stringify(rankWasm.ranks.map(r => [...r]))) throw Error(`mesh ${n}: ranks differ`)
  const repeat = n > 100 ? 3 : 10
  console.log(JSON.stringify({mesh: n, arcs: arcs.length, points, significance: {firstTs: +firstTs.toFixed(3), firstWasm: +firstWasm.toFixed(3), coldWasmIncludesCompile: first,
    warmTs: +time(() => arcSignificance(arcs), repeat).toFixed(3), warmWasm: +time(() => arcKernel(arcs), repeat).toFixed(3)},
    ranking: {warmTs: +time(() => rankTopologyWith(topology, tolerances, arcSignificance), repeat).toFixed(2), warmWasm: +time(() => rankTopologyWith(topology, tolerances, a => arcKernel(a)), repeat).toFixed(2)}, identical: true}))
  first = false
}
console.log(`regions-0380: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds`)
