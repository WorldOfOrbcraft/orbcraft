import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {mulberry32} from '../../src/core/random'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {placeMapLabels} from '@dajiaohuang/orbcraft/overlays'
import {sampleElevation} from '@dajiaohuang/orbcraft/terrain'
import {diffuseTerrain} from '@dajiaohuang/orbcraft/simulation'
import {createGraphKernel} from '@dajiaohuang/orbcraft/graph/kernel'
import {renderTerrain, paintSurfaceLayers, RasterProjectionCache, unpackBitmask, decodeInt16Grid, countSetBits} from '@dajiaohuang/orbcraft/terrain'
import {mapDisplayDetail, panCamera, zoomCamera} from '@dajiaohuang/orbcraft'
import {extendedProjections, registerExtendedProjections} from '@dajiaohuang/orbcraft/projections'
import {reconstructPlateDrift} from '@dajiaohuang/orbcraft/simulation'
import {WorkerSceneEncoder, WorkerSceneDecoder} from '@dajiaohuang/orbcraft/render/worker'
import {ByteCache} from '@dajiaohuang/orbcraft/data/cache'
import {readBoundedStream} from '@dajiaohuang/orbcraft/data/stream'

const environment = {
  runtime: process.versions.bun ? 'bun' : 'node',
  version: process.versions.bun ?? process.versions.node,
  platform: process.platform,
  arch: process.arch,
}

// Usage: bun tools/perf/library.ts [--baseline artifacts/perf/baseline.jsonl] [--isolate[=rows|suites]]
// With a baseline, a result that differs from it fails the run (on the baseline's platform); a median slower than
// ORBCRAFT_PERF_TOLERANCE (default 4) times the baseline's is printed as a warning and fails nothing (0.25.0,
// docs/nobudget-0250.md: no time budgets). ORBCRAFT_PERF_ONLY=text keeps the rows whose name contains the text.
//
// 0.46: the rows are grouped into suites. Without --isolate every suite runs in this process, in order, as before, so a
// row's time depends on what ran ahead of it (JIT warmth of shared code paths, GC pressure). --isolate runs every row
// in a fresh process (--isolate=suites: every suite), each child repeating only its suite's setup; rows of a `linked`
// suite share state and always run together. Results and their hashes do not depend on the mode.
// Internal child modes: --list prints the rows of every suite without measuring them; --suite S [--row R] runs one.
// 0.47: with --isolate, `--profile <dir>` has every child write a CPU profile (Bun's --cpu-prof) to <dir>, named after
// its row or suite; `bun tools/perf/profile-rows.ts <dir>` sums the self time of each function over them. A profile
// covers the whole child: its suite's setup as well as the measured runs.
const args = process.argv.slice(2)
const option = (name: string) => args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined
const baselineFile = option('baseline') ?? null
const baseline = new Map(baselineFile ? readFileSync(baselineFile, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line)).map(row => [row.name, row]) : [])
const tolerance = Number(process.env.ORBCRAFT_PERF_TOLERANCE ?? 4)
const failures: string[] = [], slower: string[] = []
const isolateArg = args.find(arg => arg === '--isolate' || arg.startsWith('--isolate='))
const isolate = isolateArg ? (isolateArg.split('=')[1] ?? 'rows') : null
if (isolate && isolate !== 'rows' && isolate !== 'suites') throw RangeError('--isolate takes rows or suites')
const listing = args.includes('--list')
const onlySuite = option('suite'), onlyRow = option('row')
const profileDir = option('profile')
if (profileDir !== undefined && !isolate) throw RangeError('--profile needs --isolate')

const only = process.env.ORBCRAFT_PERF_ONLY

type Row = typeof environment & {name: string; medianMs: number; hash: string}
type Suite = {name: string; linked: boolean; body: () => unknown}
const suites: Suite[] = []
let running: Suite | undefined

/** Registers a group of rows and their setup. `linked`: the rows share state (one prepares what the next measures). */
function suite(name: string, body: () => unknown, options: {linked?: boolean} = {}) {
  suites.push({name, linked: !!options.linked, body})
}

const wanted = (name: string) => (!only || name.includes(only)) && (onlyRow === undefined || name === onlyRow || running!.linked)

function measure(name: string, run: () => unknown, repetitions = 1) {
  if (!wanted(name)) return
  if (listing) return list(name)
  run()
  const times = []
  let result
  for (let round = 0; round < 9; round++) {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) result = run()
    times.push((performance.now() - start) / repetitions)
  }
  times.sort((a,b) => a-b)
  report(name, times, result)
}

async function measureAsync(name: string, run: () => Promise<number>, repetitions = 1) {
  if (!wanted(name)) return
  if (listing) return list(name)
  await run()
  const times = []
  let result
  for (let round = 0; round < 9; round++) {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) result = await run()
    times.push((performance.now() - start) / repetitions)
  }
  times.sort((a,b) => a-b)
  report(name, times, result)
}

function list(name: string) {
  console.log(JSON.stringify({row: name, suite: running!.name, linked: running!.linked}))
}

function report(name: string, times: number[], result: unknown) {
  const hash = createHash('sha256').update(JSON.stringify(result)).digest('hex')
  const row: Row = {...environment,name,medianMs:times[4],hash}
  console.log(JSON.stringify(row))
  judge(row)
}

function judge(row: Row) {
  const expected = baseline.get(row.name)
  if (!expected) return
  // Timings are compared loosely: runners differ, and sub-millisecond cases need an absolute margin.
  if (row.medianMs > expected.medianMs * tolerance && row.medianMs - expected.medianMs > 1) slower.push(`${row.name}: ${row.medianMs.toFixed(3)} ms exceeds ${tolerance}x the ${expected.medianMs.toFixed(3)} ms baseline`)
  if (row.hash !== expected.hash && row.platform === expected.platform) failures.push(`${row.name}: result differs from the baseline`)
}

/** Data several suites share, built on first use so that a child process builds only what its suite needs. */
function once<T>(make: () => T) { let value: T | undefined; return () => value ??= make() }

// Raster projection: one inverse projection per output pixel dominates terrain frames.
const frameOf = (projection: import('../../src/core/types').ProjectionId, camera = {longitude: 20, latitude: 15, zoom: 1.2}) => ({id: 1, camera, projection,
  viewport: {width: 640, height: 360}, width: 320, height: 180, planet: {id: 'earth', name: 'Earth', coordinates: 'body-fixed-east-north-degrees' as const, radiusM: 6371008.8}, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}})
const terrainGridOf = once(() => ({width: 1024, height: 512, bounds: [-180, -90, 180, 90] as [number, number, number, number],
  values: Float32Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)}))
const rasterChecksum = (rgba: Uint8ClampedArray<ArrayBufferLike>) => { let sum = 0; for (let i = 0; i < rgba.length; i += 7) sum = (sum + rgba[i] * (i % 251 + 1)) % 1e9; return sum }
// Display simplification: a fresh 200k-vertex coastline every run (the cache keys by identity).
const ring = (n: number) => { const points = []; for (let i = 0; i < n; i++) { const a = i / n * 2 * Math.PI; const r = 30 + 4 * Math.sin(a * 37) + 2 * Math.sin(a * 211); points.push([r * Math.cos(a), r * Math.sin(a) * .8]) } points.push(points[0]); return points }
const coastRingsOf = once(() => Array.from({length: 20}, (_, k) => ring(10000).map(([x, y]) => [x + (k % 5) * 25 - 50, Math.max(-85, Math.min(85, y + Math.floor(k / 5) * 20 - 30))])))

suite('labels', () => {
  const labels = Array.from({length:8000}, (_,id) => ({
    id:String(id), x:(id*107)%2048, y:(id*311)%1200, width:18+id%95
  }))
  measure('place 8000 variable-width labels', () => placeMapLabels(labels,2048,1200))
})

suite('terrain grid', () => {
  const grid = {width:512,height:256,bounds:[-180,-90,180,90] as [number, number, number, number],
    values:Float32Array.from({length:512*256}, (_,i) => Math.sin(i/71)*100)}
  measure('65536 bilinear terrain samples', () => {
    let sum = 0
    for (let i=0;i<65536;i++) sum+=sampleElevation(grid,(i*17)%360-180,(i*31)%180-90)!
    assert.ok(Number.isFinite(sum))
    return sum
  })
  measure('512x256 terrain diffusion, four steps', () => {
    const result=diffuseTerrain(grid,4,0.15)
    return [result.values[1024],result.values[60000]]
  })
})

// Drawing measures the camera that the focus row leaves behind.
suite('graph kernel', async () => {
  let visible = 0
  const kernel = await createGraphKernel({node(){visible++},edge(){},label(){}})
  kernel.setScene({tree:true,nodes:Array.from({length:40000}, (_,id) => ({
    id, label:'Node '+id, parent:id ? Math.floor((id-1)/4) : null
  }))})
  measure('focus 100 nodes in a 40000-node tree', () => {
    for(let i=0;i<100;i++)kernel.focus(i*199,1000,700)
    return kernel.pick(500,350)
  })
  measure('draw visible region of 40000-node tree', () => {
    visible=0
    kernel.draw(1000,700)
    return visible
  },100)
}, {linked: true})

suite('terrain frames', () => {
  const terrainGrid = terrainGridOf()
  for (const projection of ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'] as const) {
    measure(`320x180 ${projection} terrain frame`, () => rasterChecksum(renderTerrain(terrainGrid, frameOf(projection))))
  }
  const projectionCache = new RasterProjectionCache()
  measure('320x180 orthographic terrain frame, cached projection', () => rasterChecksum(renderTerrain(terrainGrid, frameOf('orthographic'), [], projectionCache)))
})

suite('surface layers', () => {
  const terrainGrid = terrainGridOf()
  const surface = [
    {id: 'scalar', kind: 'scalar' as const, grid: terrainGrid, domain: [-5000, 5000] as [number, number], palette: ['#08306b', '#4292c6', '#f7fbff', '#fdae6b', '#7f2704'], opacity: .6},
    {id: 'classes', kind: 'classes' as const, grid: {...terrainGrid, values: terrainGrid.values.map(v => Math.abs(Math.round(v / 1000)) % 4)}, colors: {0: '#334455', 1: '#88aa66', 2: '#ccbb88', 3: '#ffffff'}, opacity: .3},
    {id: 'imagery', kind: 'imagery' as const, grid: {width: 512, height: 256, bounds: [-180, -90, 180, 90] as [number, number, number, number], rgba: Uint8Array.from({length: 512 * 256 * 4}, (_, i) => (i * 37) & 255)}, opacity: .5},
  ]
  measure('320x180 equal-earth terrain frame with three surface layers', () => rasterChecksum(renderTerrain(terrainGrid, frameOf('equal-earth'), surface)))
  measure('320x180 surface layers without terrain', () => rasterChecksum(paintSurfaceLayers(new Uint8ClampedArray(320 * 180 * 4), surface, frameOf('natural-earth'))))
  // A changing camera must invalidate the lookup on every frame.
  let panStep = 0
  measure('320x180 surface layers while panning', () => {
    const frame = frameOf('natural-earth', {longitude: 20 + panStep++ * .02, latitude: 15, zoom: 1.2})
    return rasterChecksum(paintSurfaceLayers(new Uint8ClampedArray(320 * 180 * 4), surface, frame))
  })
})

suite('camera', () => {
  measure('pan and zoom a camera in five projections', () => {
    const viewport = {width: 1200, height: 800}
    const out = []
    for (const kind of ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'] as const) {
      let camera = {longitude: 10, latitude: 20, zoom: 2}
      camera = panCamera(camera, kind, viewport, 180, -90)
      camera = zoomCamera(camera, kind, viewport, 3.5, [300, 200])
      out.push(camera.longitude.toFixed(9), camera.latitude.toFixed(9), camera.zoom)
    }
    return out
  })
})

// The catalogue of /projections: run once to show that every projection draws a terrain frame and pans and zooms
// (no baseline is kept for them). It has no rows; with --isolate it runs in the listing process.
suite('projection catalogue', () => {
  if (onlyRow !== undefined || only) return
  const terrainGrid = terrainGridOf()
  registerExtendedProjections()
  for (const {id} of extendedProjections) {
    const rgba = renderTerrain(terrainGrid, frameOf(id))
    assert.ok(rgba.some((value, i) => i % 4 === 3 && value), `${id} paints no pixel`)
    const camera = zoomCamera(panCamera({longitude: 10, latitude: 20, zoom: 2}, id, {width: 1200, height: 800}, 180, -90), id, {width: 1200, height: 800}, 3.5, [600, 400])
    assert.ok(Number.isFinite(camera.longitude) && Number.isFinite(camera.latitude), `${id} loses the camera`)
  }
  console.log(`checked ${extendedProjections.length} projections of /projections once`)
})

suite('display simplification', () => {
  const coastRings = coastRingsOf()
  measure('simplify a 200000-vertex multipolygon for display', () => {
    const source = {type: 'MultiPolygon' as const, coordinates: coastRings.map(r => [r.slice()])}
    const simplified = mapDisplayDetail(source, 3)
    return (simplified as import('../../src/core/geojson').MultiPolygon).coordinates.reduce((sum, polygon) => sum + polygon[0].length, 0)
  })

  measure('simplify the same 200000 vertices at another zoom level', () => {
    const simplified = mapDisplayDetail({type: 'MultiPolygon' as const, coordinates: coastRings.map(r => [r])}, 4)
    return (simplified as import('../../src/core/geojson').MultiPolygon).coordinates.reduce((sum, polygon) => sum + polygon[0].length, 0)
  })
})

suite('worker scenes', () => {
  const geometries = Array.from({length: 6000}, (_, i) => ({type: 'Point' as const, coordinates: [i % 360 - 180, i % 170 - 85]}))
  measure('encode and decode 6000 worker scene shapes over four scenes', () => {
    const encoder = new WorkerSceneEncoder(), decoder = new WorkerSceneDecoder()
    let reused = 0
    for (let round = 0; round < 4; round++) {
      const shapes = geometries.map((geometry, i) => ({geometry: geometries[(i + round * 1500) % geometries.length], fill: '#fff', width: round}))
      const update = encoder.encode(shapes)
      for (const shape of update!.shapes) if (!('value' in shape.geometry)) reused++
      decoder.decode(update)
    }
    return reused
  })
})

suite('plate drift', () => {
  const terrainGrid = terrainGridOf(), coastRings = coastRingsOf()
  const driftModel = [
    {id: 'a', center: [0, 0] as [number, number], pole: [40, 60] as [number, number], degreesPerMyr: 1.1},
    {id: 'b', center: [120, 20] as [number, number], pole: [-30, 10] as [number, number], degreesPerMyr: .7},
    {id: 'c', center: [-110, -30] as [number, number], pole: [80, -50] as [number, number], degreesPerMyr: .4},
  ]
  const driftLayer = [{id: 'coast', visible: true, features: coastRings.slice(0, 6).map((r, i) => ({id: String(i), geometry: {type: 'Polygon' as const, coordinates: [r]}}))}]
  measure('reconstruct plate drift for terrain and 60000 vertices', () => {
    const result = reconstructPlateDrift(terrainGrid, driftLayer, driftModel, 25)
    return [result.terrain.values[12345], (result.layers[0].features[3].geometry as import('../../src/core/geojson').Polygon).coordinates[0][500]]
  })
})

suite('bit grids', () => {
  const mask = Uint8Array.from({length: 4096 * 2048 / 8}, (_, i) => (i * 131) & 255)
  measure('unpack a 4096x2048 bitmask with flip', () => { const cells = unpackBitmask(mask, 4096, 2048, {flipY: true}); return cells[123457] + cells[8000000] })
  measure('count bits in a 1 MiB bitmask', () => countSetBits(mask), 10)
  const int16 = new Uint8Array(2048 * 1024 * 2).map((_, i) => (i * 29) & 255).buffer
  measure('decode a 2048x1024 little-endian int16 grid', () => { const values = decodeInt16Grid(int16, 2048, 1024); return values[1000] + values[2000000] })
})

suite('data', async () => {
  measure('ByteCache: 200000 lookups over 20000 keys in a 5000-entry LRU', () => {
    const cache = new ByteCache(5000, () => 1)
    let hits = 0
    for (let i = 0; i < 200000; i++) {
      const key = 'k' + ((i * 7919) % 20000)
      if (cache.peek(key, {touch: true}) !== undefined) hits++
      else cache.set(key, i)
    }
    return hits
  })

  const chunk = new Uint8Array(64 * 1024).fill(7)
  await measureAsync('read a 32 MiB stream of 64 KiB chunks', async () => {
    let sent = 0
    const stream = new ReadableStream({pull(controller) { if (sent++ < 512) controller.enqueue(chunk); else controller.close() }})
    return (await readBoundedStream(stream, 64 * 1024 * 1024)).byteLength
  })
})

// --- spatial: region index, label points ---
suite('spatial', async () => {
  const content = await import('@dajiaohuang/orbcraft/content')
  const spatial = content
  const cell = (x: number, y: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]})
  const cells = []
  for (let i = 0; i < 40; i++) for (let j = 0; j < 25; j++) cells.push({id: `r${i}_${j}`, name: {en: `R${i}_${j}`}, geometry: cell(i, j)})
  const spatialLayer = content.refineRegionLayer({id: 'perf', title: {en: 'Perf'}, claims: [], regions: cells}, {maxSegment: 0.03, roughness: 0.3, seed: 'perf'}).layer
  const queries: [number, number][] = Array.from({length: 10000}, (_, k) => [((k * 7919) % 10007) / 10007 * 40, ((k * 104729) % 10009) / 10009 * 25])
  const pick = (index: ReturnType<typeof spatial.createRegionIndex>) => { let sum = 0; for (const p of queries) { const region = index.at(p); if (region) sum += region.id.length } return sum }
  measure('index a 1000-region layer of 256000 ring vertices', () => spatial.createRegionIndex(spatialLayer).inBox([10, 10, 12, 12]))
  measure('10000 point queries on a fresh 1000-region index', () => pick(spatial.createRegionIndex(spatialLayer)))
  const warm = spatial.createRegionIndex(spatialLayer)
  pick(warm)
  measure('10000 point queries on a warm 1000-region index', () => pick(warm))
  measure('label points of 100 regions of 256 vertices', () => {
    const out = []
    for (let g = 0; g < 100; g++) { const label = spatial.regionLabelPoint(spatialLayer.regions[g * 10]); out.push(label!.point[0], label!.point[1], label!.distance) }
    return out
  })
})
// --- spatial ---

// --- content-tooling ---
suite('content tooling', async () => {
  const {auditContentPack, buildSearchIndex, searchContent, createTimeIndex, splitContentPack, mergeContentPacks, outlineContentPack, fillContentOutline} = await import('@dajiaohuang/orbcraft/content')
  const {makePack, rng, word, sentence, han} = await import('../../tests/unit/content-tooling-fixture.ts')

  const pack = makePack({entities: 10000, seed: 2, bodyWords: 20})
  measure('audit a content pack with 10000 entities and 36000 claims', () => {
    const audit = auditContentPack(pack)
    return [audit.issueCounts, audit.coverage.map(c => c.have)]
  })

  const r = rng(13)
  const documents = Array.from({length: 1300}, (_, i) => ({ref: `x:entity:e${i}`, kind: i % 3 ? 'entity:person' : 'event', fields: {
    name: [`${word(r)} ${word(r)}`, han(r, 3)], alias: [word(r)], summary: [sentence(r, 25), han(r, 60)], body: [sentence(r, 160), han(r, 800)]}}))
  measure('build a search index over 1300 bilingual 2000-character documents', () => {
    const index = buildSearchIndex(documents)
    return [index.terms.length, index.postings.length, index.postings[12345]]
  })
  const index = JSON.parse(JSON.stringify(buildSearchIndex(documents)))
  const q = rng(99)
  const queries = Array.from({length: 1000}, (_, i) => i % 4 === 0 ? word(q).slice(0, 2) : i % 4 === 1 ? `${word(q)} ${word(q).slice(0, 3)}` : i % 4 === 2 ? han(q, 2) : word(q))
  measure('1000 search queries over 1300 bilingual documents', () => {
    let hits = 0, first = ''
    for (const query of queries) {const found = searchContent(index, query); hits += found.length; if (found.length) first += found[0].ref.length}
    return [hits, first.length]
  })

  const t = rng(3)
  const spans = Array.from({length: 10000}, () => {const younger = t() * 1e6; return {older: younger + t() * t() * 5e4, younger}})
  const ages = Array.from({length: 10000}, () => t() * 1e6)
  measure('time index over 10000 intervals with 10000 age queries', () => {
    const timeIndex = createTimeIndex(spans, s => s)
    let hits = 0, sum = 0
    for (const bp of ages) {const live = timeIndex.overlappingIndices(bp, bp); hits += live.length; if (live.length) sum += live[0]}
    return [hits, sum]
  })

  const chunkOf = (item: {kind: string; value: unknown}) => item.kind === 'entity' ? (item.value as {type: string}).type : item.kind === 'event' ? 'events' : undefined
  measure('split a 10000-entity pack into chunks and merge them back', () => {
    const chunks = splitContentPack(pack, {chunkOf})
    const merged = mergeContentPacks('m', [...chunks.values()], 'fixed').pack
    return [chunks.size, merged.entities!.length, merged.claims.length, merged.sources.length]
  })

  measure('outline a content pack with 10000 entities and 36000 claims', () => {
    const outline = outlineContentPack(pack)
    return [outline.entities!.length, outline.claims.length, outline.relations!.length, outline.events!.length, outline.entities!.filter(e => e.body || e.claims.length).length, Object.keys(outline.entities![17]).join()]
  })
  const outline = outlineContentPack(pack)
  const chunks = [...splitContentPack(pack, {chunkOf: item => item.kind === 'entity' ? (item.value as {type: string}).type : item.kind}).values()]
  measure('fill an outline of 10000 entities from two chunks, then from all of them', () => {
    const some = fillContentOutline(outline, chunks.slice(0, 2)), all = fillContentOutline(outline, chunks)
    return [chunks.length, some.outlined, some.pack.claims.length, all.outlined, all.pack.claims.length, all.conflicts.length]
  })
})
// --- content-tooling ---

// --- library-hotspot-optimization (0.14.0) ---
// Content model paths the sites run at build time (validate, serialize, merge) and on every
// time-slider frame (dispersal frames, date formatting), on a synthetic pack shaped like the
// site packs: 20000 claims, 3000 events, 3000 entities, 6000 relations, 1200 legs, 5000 nodes.
suite('content model', async () => {
  const {syntheticPack} = await import('./content-fixtures.ts')
  const content = await import('@dajiaohuang/orbcraft/content')
  const pack = syntheticPack()
  const canonicalPack = JSON.parse(content.serializeContentPack(pack))
  const parsedCopy = JSON.parse(JSON.stringify(pack))
  const textHash = (text: string) => createHash('sha256').update(text).digest('hex')
  measure('validate a synthetic 20000-claim content pack', () => content.validateContentPack(pack, {topology: false, world: content.earthWorld()}).map(p => `${p.path}: ${p.message}`))
  measure('serialize a synthetic content pack with unsorted keys', () => textHash(content.serializeContentPack(pack)))
  measure('serialize an already canonical content pack', () => textHash(content.serializeContentPack(canonicalPack)))
  measure('merge a content pack with a parsed copy of itself', () => {
    const merged = content.mergeContentPacks('merged', [pack, parsedCopy], '2026-12-08T00:00:00Z')
    return [merged.conflicts, merged.pack.claims.length, merged.pack.events!.length]
  })
  measure('check a 5000-node lineage tree', () => content.checkLineage(pack.trees[0]))
  const ages = Array.from({length: 30}, (_, i) => 1.2e6 - i * 40000)
  measure('dispersal frames for 1200 legs at 30 ages', () => ages.map(age => {
    let points = 0, sum = 0
    const frames = content.dispersalFrames(pack.dispersals, age)
    for (const frame of frames) { points += frame.line.length + frame.travelled.length; sum += frame.head[0] * 3 + frame.head[1] }
    return [frames.length, points, sum]
  }))
  const intervals = Array.from({length: 3000}, (_, i) => ({older: 12000 - i * 3, younger: 11000 - i * 3.5, basis: 'historical' as const}))
  measure('format 3000 calendar-year intervals in two languages', () => intervals.map((interval, i) => content.formatInterval(undefined, interval, i % 2 ? 'zh' : 'en') + content.formatTime(interval, undefined, {language: i % 2 ? 'en' : 'zh'})))
  const instants = Array.from({length: 2000}, (_, i) => new Date(Date.UTC(1975 + i % 50, i % 12, 1 + i % 28, i % 24)).toISOString())
  measure('convert 2000 instants UTC to TDB and back', () => instants.map(iso => content.convertInstant(content.convertInstant(iso, 'UTC', 'TDB'), 'TDB', 'UTC')))
})
// --- end library-hotspot-optimization ---

// --- search without an index (0.14.1) ---
suite('search scan', async () => {
  const {buildSearchIndex, createScanSearch, searchContent} = await import('@dajiaohuang/orbcraft/content')
  // 3000 documents of made-up words with accents, in two scripts: about 0.5 MB of text.
  const random = mulberry32(31)
  const syllables = ['ka', 'ran', 'do', 'el', 'mir', 'tha', 'ost', 'un', 'gar', 'eny', 'lo', 'sse', 'bar', 'ad', 'ur', 'in', 'is', 'ael', 'gon', 'dol', 'ith', 'mor'], han = ['山', '河', '城', '王', '国', '北', '南', '海', '林', '关', '道', '州', '东', '西']
  const pick = (list: string[]) => list[Math.floor(random() * list.length)]
  const word = () => Array.from({length: 1 + Math.floor(random() * 3)}, () => pick(syllables)).join('')
  const cjk = () => Array.from({length: 2 + Math.floor(random() * 3)}, () => pick(han)).join('')
  const documents = Array.from({length: 3000}, (_, i) => ({ref: `d:${i}`, kind: i % 3 ? 'entity:place' : 'event', fields: {
    name: [`${word()} ${word()}`.replace(/^./, c => c.toUpperCase()), cjk()], alias: i % 4 ? undefined : [`${word()}-${word()}`],
    summary: Array.from({length: 12}, () => word()).join(' ') + '. ' + Array.from({length: 6}, () => cjk()).join('，') + '。'}}))
  const queries = ['ran', 'gondol', 'ith mor', 'ostun', '山河', 'ae', 'kaka do', 'zz']
  measure('search: fold 3000 documents and scan them for one word', () => createScanSearch(documents).search('mir', {limit: 5}).map(hit => [hit.ref, hit.score]))
  const scan = createScanSearch(documents)
  measure('search: scan 3000 documents for eight queries', () => queries.map(query => { const hits = scan.search(query, {limit: Infinity}); return [hits.length, hits[0]?.ref, hits[0]?.score] }))
  const index = buildSearchIndex(documents)
  measure('search: eight queries inside the words of an index', () => queries.map(query => { const hits = searchContent(index, query, {limit: Infinity, within: true}); return [hits.length, hits[0]?.ref, hits[0]?.score] }))
})
// --- search without an index ---

// --- regions: refinement, topology, levels of detail, encoding (0.14.0) ---
suite('regions', async () => {
  const {
    buildRegionTopology, checkRegionTopology, createEdgeRefiner, decodeRegionLayers, decodeRegionTopology, dissolveRegions, encodeRegionLayers, encodeRegionTopology, rankRegionTopology,
    refineRegionLayer, regionAdjacency, regionBorders, snapRegionLayer, topologyAtLevel, topologyStats, topologyToLayers,
  } = await import('@dajiaohuang/orbcraft/content')
  // A jittered 21x21 quad mesh in 3x3 parent blocks: 441 cells and 49 blocks that share their vertices exactly.
  const random = mulberry32(7)
  const n = 21, pts: number[][][] = []
  for (let i = 0; i <= n; i++) { pts.push([]); for (let j = 0; j <= n; j++) { const edge = i === 0 || j === 0 || i === n || j === n; pts[i].push([Number((i * 10 + (edge ? 0 : (random() - .5) * 6)).toFixed(6)), Number((j * 10 + (edge ? 0 : (random() - .5) * 6)).toFixed(6))]) } }
  const regions = []
  for (let bi = 0; bi < n; bi += 3) for (let bj = 0; bj < n; bj += 3) {
    const ring: number[][] = []
    for (let i = bi; i < bi + 3; i++) ring.push(pts[i][bj])
    for (let j = bj; j < bj + 3; j++) ring.push(pts[bi + 3][j])
    for (let i = bi + 3; i > bi; i--) ring.push(pts[i][bj + 3])
    for (let j = bj + 3; j > bj; j--) ring.push(pts[bi][j])
    ring.push(ring[0])
    regions.push({id: `b${bi}_${bj}`, name: {en: 'B'}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regions.push({id: `c${i}_${j}`, parent: `b${i - i % 3}_${j - j % 3}`, name: {en: 'C'}, kind: (i + j) % 7 === 0 ? 'water' : 'land',
    geometry: {type: 'Polygon' as const, coordinates: [[pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1], pts[i][j]]]}})
  const source = {id: 'perf-mesh', title: {en: 'Mesh'}, claims: [], regions}
  const options = {maxSegment: 0.4, roughness: 0.25, seed: 'perf'}
  const sample = (layer: import('../../src/content/types').RegionLayer) => [layer.regions.length, layer.regions[100].geometry.coordinates[0].length, layer.regions[100].geometry.coordinates[0][7]]

  measure('regions: refine 490 regions to 96240 ring vertices', () => { const {layer, stats} = refineRegionLayer(source, options); return [stats.verticesAfter, stats.softened, sample(layer)] })
  const {layer: refined, recipe} = refineRegionLayer(source, options)
  measure('regions: replay the refinement from its recipe', () => sample(createEdgeRefiner(recipe).layer(source)))
  measure('regions: check the topology of the refined partition', () => checkRegionTopology(refined).length)
  measure('regions: check topology on a fresh layer', () => checkRegionTopology({...refined}).length)
  measure('regions: adjacency of the refined partition', () => { const pairs = regionAdjacency(refined); return [pairs.size, pairs.get('c10_10')] })
  measure('regions: snap the refined partition', () => sample(snapRegionLayer(refined, 1e-7)))
  measure('regions: build the arc topology', () => topologyStats(buildRegionTopology(refined, {ringStarts: false})))
  const topology = buildRegionTopology(refined, {ringStarts: false})
  const tolerances = [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2]
  measure('regions: rank eight levels of detail', () => rankRegionTopology(topology, tolerances).stats.map(level => [level.points, level.repairs]))
  const detail = rankRegionTopology(topology, tolerances)
  // Straight-edged cells and tolerances several cells wide: nothing can be thinned, and finding that out must stay cheap.
  const plain = buildRegionTopology({...source, regions: source.regions.filter(region => region.parent)}, {ringStarts: false})
  measure('regions: rank coarse levels of 441 straight-edged cells', () => rankRegionTopology(plain, [20, 60, 180]).stats.map(level => [level.points, level.repairs]))
  measure('regions: one level of detail as a layer', () => sample(topologyToLayers(topologyAtLevel(topology, detail, 4))[0]))
  measure('regions: encode the topology with its levels', () => { const bytes = encodeRegionTopology(topology, {detail}); return [bytes.length, bytes[1000], bytes[bytes.length - 1]] })
  const bytes = encodeRegionTopology(topology, {detail})
  measure('regions: decode the topology with its levels', () => { const out = decodeRegionTopology(bytes); return [out.topology.arcs.length, out.topology.arcs[5][3], out.detail!.ranks[5][2]] })
  measure('regions: borders of the cells, each once', () => { const lines = regionBorders(refined); return [lines.length, lines[3].length] })
  // Forty time slices of the refined cells: every slice keeps the shapes, and a twentieth of the cells change hands in each.
  const holders = Array.from({length: n * n}, (_, k) => `h${k % 9}`)
  const slices = Array.from({length: 40}, (_, t) => {
    for (let k = t; k < holders.length; k += 20) holders[k] = `h${(k + t) % 9}`
    return {id: `slice-${t}`, title: {en: `Slice ${t}`}, claims: [], time: {basis: 'fictional' as const, older: 4000 - t * 100, younger: 3900 - t * 100}, regions: refined.regions.filter(region => region.parent).map((region, k) => ({...region, properties: {holder: holders[k]}}))}
  })
  measure('regions: encode 40 time slices of 441 cells', () => { const out = encodeRegionLayers(slices); return [out[4], out.length, out[5000], out[out.length - 1]] })
  const sliced = encodeRegionLayers(slices)
  measure('regions: decode 40 time slices of 441 cells', () => { const out = decodeRegionLayers(sliced); return [out.length, out[39].regions.length, (out[39].regions[200] as typeof slices[number]["regions"][number]).properties.holder, out[39].regions[200].geometry.coordinates[0][7], out[0].regions[200].geometry === out[39].regions[200].geometry] })
  const cells = {...refined, regions: refined.regions.filter(region => region.parent)}
  measure('regions: dissolve the cells into their blocks', () => { const merged = dissolveRegions(cells, {group: region => region.parent}); return [merged.regions.length, merged.regions[10].geometry.coordinates[0].length, merged.regions[10].geometry.coordinates[0][5]] })
})
// --- regions ---

const parseLines = <T>(text: string) => text.split(/\r?\n/).filter(line => line.startsWith('{')).map(line => JSON.parse(line) as T)

/** Runs this script again with `extra` arguments in a fresh process; its stdout, or null after a failure. */
function child(extra: string[], label: string) {
  const self = fileURLToPath(import.meta.url)
  // A hung child is stopped after ORBCRAFT_PERF_CHILD_TIMEOUT ms (default 300000); only that child is killed.
  const profile = profileDir === undefined || extra[0] === '--list' ? [] :
    ['--cpu-prof', `--cpu-prof-dir=${profileDir}`, `--cpu-prof-name=${label.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80)}.cpuprofile`]
  const out = spawnSync(process.execPath, [...profile, self, ...extra], {encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'], timeout: Number(process.env.ORBCRAFT_PERF_CHILD_TIMEOUT ?? 300000)})
  if (out.status === 0) return out.stdout
  failures.push(`${label}: child process ${out.error ? out.error.message : `exited with ${out.status ?? out.signal}`}`)
  return null
}

if (isolate) {
  const listed = child(['--list'], 'listing')
  if (listed !== null) {
    for (const line of listed.split(/\r?\n/)) if (line && !line.startsWith('{')) console.log(line)
    // Units in listing order: one per row, or one per suite for --isolate=suites and linked suites.
    const units: {suite: string; row?: string}[] = []
    for (const {row, suite: name, linked} of parseLines<{row: string; suite: string; linked: boolean}>(listed)) {
      if (isolate === 'rows' && !linked) units.push({suite: name, row})
      else if (!units.some(unit => unit.suite === name)) units.push({suite: name})
    }
    for (const unit of units) {
      const out = child(['--suite', unit.suite, ...(unit.row === undefined ? [] : ['--row', unit.row])], unit.row ?? unit.suite)
      if (out !== null) for (const row of parseLines<Row>(out)) { console.log(JSON.stringify(row)); judge(row) }
    }
  }
} else {
  if (onlySuite !== undefined && !suites.some(s => s.name === onlySuite)) throw RangeError(`no suite "${onlySuite}"`)
  for (const entry of suites) {
    if (onlySuite !== undefined && entry.name !== onlySuite) continue
    running = entry
    await entry.body()
  }
}

if (slower.length) console.warn(`slower than the baseline (reported, not failed): ${slower.join('; ')}`)
if (failures.length) throw Error(failures.join('; '))
