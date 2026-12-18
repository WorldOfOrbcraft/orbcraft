// Palaeo-terrain epoch benchmark: TypeScript reference against the WASM epoch kernel (native/compute/epoch.rs) on the
// real PALEOMAP and PaleoMIST packs in public/packs/paleo/epochs, on the worker path of src/paleo/atlas.ts
// (`paintTerrainEpoch` with the atlas options) and on blends of adjacent ages (`terrainCells` + `paintEpochCells`).
//
//   bun tools/perf/epoch-native.ts [runs]                     JavaScriptCore (Safari's engine)
//   bun build tools/perf/epoch-native.ts --target=node --outfile .local/epoch-native/out/bench.mjs
//   node .local/epoch-native/out/bench.mjs [runs]             V8 (Chromium's engine)
//
// Every timed WASM result is compared byte for byte with the reference. Cold rows are the first call in the
// process (module compile, instantiation and memory growth included); warm rows are medians after one warm-up.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {decodeIceGrid, paintEpochCells, paintTerrainEpoch, terrainCells, type EpochPaintOptions, type TerrainEpochGrid} from '../../src/terrain/epochs'
import {decodeInt16Grid} from '../../src/terrain/grid'
import {createEarthPainter, paleoOceanSeeds, type EarthRaster} from '../../src/paleo/atlas'
import {epochKernelStats, setEpochKernelMemory} from '../../src/native/epoch'
import {EARTH_RADIUS_M} from '../../src/core/physicalConstants'
import type {AtlasLevel} from '../../src/data/atlasLevel'

const root = 'public/packs/paleo/epochs/', runs = Number(process.argv[2] ?? 7)
const manifest = JSON.parse(readFileSync(root + 'manifest.json', 'utf8')) as {frames: {id: string; series: string; encoding: 'i16' | 'f32-ice'; levels: AtlasLevel[]}[]}
function load(id: string, width: number): TerrainEpochGrid {
  const frame = manifest.frames.find(f => f.id === id)!, level = frame.levels.find(l => l.width === width)!
  const data = gunzipSync(readFileSync(root + level.file)), bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer
  return {frame: frame as never, level, nodes: frame.encoding === 'i16' ? decodeInt16Grid(bytes, level.width, level.height) : decodeIceGrid(bytes, level.width, level.height)}
}
// The atlas worker's options (src/paleo/atlas.ts): its own palettes are private, so the defaults stand in; the
// kernel reads palettes as data, and the cost does not depend on their colours.
const atlas = (series: string, waterOffset = 0): EpochPaintOptions => ({waterOffset, radiusM: EARTH_RADIUS_M, exaggeration: 8,
  oceanSeeds: series === 'paleomist' ? paleoOceanSeeds : undefined})

const engine = typeof Bun === 'object' ? 'JavaScriptCore (bun ' + Bun.version + ')' : 'V8 (node ' + process.versions.node + ')'
const median = (f: () => void) => {
  f()
  const t: number[] = []
  for (let r = 0; r < runs; ++r) {const s = performance.now(); f(); t.push(performance.now() - s)}
  return t.sort((a, b) => a - b)[t.length >> 1]
}
const once = (f: () => void) => {const s = performance.now(); f(); return performance.now() - s}
function differ(a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) {
  if (!a || !b) return a === b ? 0 : -1
  let n = a.length === b.length ? 0 : -1
  for (let i = 0; n >= 0 && i < a.length; ++i) if (!Object.is(a[i], b[i])) ++n
  return n
}
const rows: Record<string, string | number>[] = []
const mb = (bytes: number) => +(bytes / 1048576).toFixed(1)

// Cold: the first call of each backend on a preview level, before anything else compiles the module.
{
  const g = load('scotese-0', 361), o = atlas('scotese')
  const ts = once(() => paintTerrainEpoch(g, {...o, backend: 'ts'})), wasm = once(() => paintTerrainEpoch(g, {...o, backend: 'wasm'}))
  rows.push({case: 'cold first call, PALEOMAP 361×181 preview', ts: +ts.toFixed(2), wasm: +wasm.toFixed(2), speedup: +(ts / wasm).toFixed(2)})
}

for (const [id, width, label] of [['scotese-0', 361, 'PALEOMAP 0 Ma preview'], ['paleomist-20000', 361, 'PaleoMIST 20 ka preview'],
  ['scotese-0', 1201, 'PALEOMAP 0 Ma'], ['paleomist-20000', 1441, 'PaleoMIST 20 ka'], ['scotese-0', 3601, 'PALEOMAP 0 Ma']] as const) {
  const g = load(id, width), {level} = g, series = id.split('-')[0], n = (level.width - 1) * (level.height - 1), ice = g.nodes.length > level.width * level.height
  for (const waterOffset of width === 361 ? [0] : [0, 60]) {
    const o = atlas(series, waterOffset)
    let ts!: ReturnType<typeof paintTerrainEpoch>, wasm!: ReturnType<typeof paintTerrainEpoch>
    const tTs = median(() => {ts = paintTerrainEpoch(g, {...o, backend: 'ts'})}), tWasm = median(() => {wasm = paintTerrainEpoch(g, {...o, backend: 'wasm'})})
    const diff = ['elevations', 'ice', 'pixels', 'ocean'].reduce((s, k) => s + Math.max(0, differ((ts as never)[k], (wasm as never)[k])), 0) + Math.abs(ts.oceanCells - wasm.oceanCells)
    rows.push({case: `paintTerrainEpoch ${label} ${level.width}×${level.height}${waterOffset ? ` +${waterOffset} m` : ''}`, ts: +tTs.toFixed(2), wasm: +tWasm.toFixed(2),
      speedup: +(tTs / tWasm).toFixed(2), differing: diff,
      // Transient per-call allocation of the reference: cells (4 B, ice 4 B), mask 1 B, flood queue 4 B, Float64 shades 8 B, RGBA 4 B.
      tsAllocMB: mb(n * (4 + (ice ? 4 : 0) + 1 + (o.oceanSeeds ? 4 : 0) + 8 + 4)),
      wasmCopiesMB: mb(n * (4 + (ice ? 4 : 0) + 1 + 4)), wasmResidentMB: mb(epochKernelStats().memoryBytes)})
  }
  if (width >= 1201) {
    // A blend of adjacent ages (the time slider between two frames).
    const next = manifest.frames.filter(f => f.series === series)[1].id, b = load(next, width).nodes, o = atlas(series)
    let ts!: ReturnType<typeof paintEpochCells>, wasm!: ReturnType<typeof paintEpochCells>
    const tTs = median(() => {ts = paintEpochCells(terrainCells(g.nodes, b, .4, level.width, level.height, 0, 'ts'), {...o, backend: 'ts'})})
    const tWasm = median(() => {wasm = paintEpochCells(terrainCells(g.nodes, b, .4, level.width, level.height, 0, 'wasm'), {...o, backend: 'wasm'})})
    rows.push({case: `blend ${id}→${next} 0.4 ${level.width}×${level.height}`, ts: +tTs.toFixed(2), wasm: +tWasm.toFixed(2), speedup: +(tTs / tWasm).toFixed(2),
      differing: differ(ts.pixels, wasm.pixels) + differ(ts.ocean, wasm.ocean)})
  }
}
// End to end on the atlas worker's own function (createEarthPainter: verified fetch, gunzip, decode, paint), local
// files served through a fetch stub; 'auto' as shipped against the same call in a realm without WebAssembly.
{
  const base = 'https://packs.local/'
  globalThis.fetch = (async (url: string | URL) => new Response(readFileSync(root + String(url).slice(base.length)))) as typeof fetch
  for (const [id, width] of [['scotese-0', 361], ['paleomist-20000', 1441], ['scotese-0', 3601]] as const) {
    const frame = manifest.frames.find(f => f.id === id)! as never
    const request = {kind: 'epoch' as const, base, frame, targetWidth: width, waterOffset: 25}
    const measure = async () => {
      const painter = createEarthPainter(), t: number[] = []
      let out!: EarthRaster
      for (let r = 0; r <= runs; ++r) {const s = performance.now(); out = await painter.paint(request); if (r) t.push(performance.now() - s)}
      painter.dispose()
      return {ms: t.sort((a, b) => a - b)[t.length >> 1], out}
    }
    const auto = await measure(), saved = globalThis.WebAssembly, retain = setEpochKernelMemory(0)
    // @ts-expect-error a realm without WebAssembly: 'auto' must take the TypeScript reference
    delete globalThis.WebAssembly
    let ts: Awaited<ReturnType<typeof measure>>
    try {ts = await measure()} finally {globalThis.WebAssembly = saved; setEpochKernelMemory(retain)}
    rows.push({case: `createEarthPainter ${id} ${width} +25 m (fetch+decode+paint, cached reader)`, ts: +ts.ms.toFixed(2), wasm: +auto.ms.toFixed(2),
      speedup: +(ts.ms / auto.ms).toFixed(2), differing: differ(ts.out.pixels, auto.out.pixels) + differ(ts.out.heights, auto.out.heights) + differ(ts.out.water, auto.out.water)})
  }
}
console.log(engine, `median of ${runs}, ms`)
console.table(rows)
console.log(epochKernelStats())
