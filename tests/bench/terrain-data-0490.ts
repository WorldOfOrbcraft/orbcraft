// Decode throughput of the 0.49 terrain formats and the per-frame cost of streaming.
//   bun tests/bench/terrain-data-0490.ts            (prints a JSON report; synthetic inputs, no network, no files)
// Inputs are generated here (smooth synthetic relief), so numbers compare runs on one machine, not datasets.
import {fromArrayBuffer} from 'geotiff'
import {openCogFile} from '../../src/data/cog'
import {decodeQuantizedMesh, encodeQuantizedMesh, rasterizeQuantizedMesh} from '../../src/data/quantizedMesh'
import {decodeDemTile} from '../../src/data/rgbDem'
import {quantile, requireMedian} from '../../src/perf/stats'
import {fillVoids} from '../../src/terrain/missing'
import {selectTiles, streamingViewAt, TerrainStreamer, webMercatorTiling} from '../../src/terrain/streaming'
import {rgbDemTileSource, streamedTileBytes} from '../../src/terrain/streamSources'
import {lcg} from '../fixtures/random'
import {png, terrarium, writeTiff} from '../fixtures/terrain-formats/generate'

const relief = (x: number, y: number, seed = 0) =>
  1200 + 800 * Math.sin(x * 0.013 + seed) * Math.cos(y * 0.017) + 150 * Math.sin(x * 0.11 + y * 0.07) + 25 * Math.sin(x * 0.9 - y * 0.6)

async function time(runs: number, task: () => unknown | Promise<unknown>): Promise<{medianMs: number; minMs: number}> {
  for (let i = 0; i < 5; i++) await task()
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    await task()
    samples.push(performance.now() - start)
  }
  return {medianMs: requireMedian(samples), minMs: Math.min(...samples)}
}
const round = (value: number, digits = 2) => Number(value.toFixed(digits))

async function decodeThroughput() {
  const rows: Record<string, unknown>[] = []
  for (const size of [256, 512]) {
    const bytes = png(size, size, 2, 8, Uint8Array.from(Array.from({length: size * size}, (_, i) => terrarium(relief(i % size, Math.floor(i / size)))).flat()))
    const {medianMs} = await time(20, () => decodeDemTile(bytes, 'terrarium'))
    rows.push({format: `terrarium png ${size}²`, encodedKiB: round(bytes.length / 1024, 1), medianMs: round(medianMs, 3),
      mpixPerS: round(size * size / medianMs / 1000), encodedMiBPerS: round(bytes.length / medianMs / 1024 / 1024 * 1000)})
  }
  {
    // A 65 × 65 vertex mesh (8192 triangles), the density of a typical quantized-mesh tile.
    const n = 65, u: number[] = [], v: number[] = [], h: number[] = [], indices: number[] = []
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {u.push(Math.round(i / (n - 1) * 32767)); v.push(Math.round(j / (n - 1) * 32767)); h.push(Math.round((relief(i * 8, j * 8) - 200) / 2000 * 32767))}
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {const a = j * n + i; indices.push(a, a + 1, a + n + 1, a, a + n + 1, a + n)}
    // Renumber by first use for high-water coding.
    const map = new Map<number, number>(), order: number[] = []
    for (const index of indices) if (!map.has(index)) {map.set(index, order.length); order.push(index)}
    const bytes = encodeQuantizedMesh({
      header: {center: [0, 0, 0], minimumHeight: 200, maximumHeight: 2200, boundingSphere: {center: [0, 0, 0], radius: 1}, horizonOcclusionPoint: [0, 0, 0]},
      u: order.map(i => u[i]), v: order.map(i => v[i]), height: order.map(i => h[i]), indices: indices.map(i => map.get(i)!),
    })
    const decode = await time(50, () => decodeQuantizedMesh(bytes))
    const mesh = decodeQuantizedMesh(bytes)
    const raster = await time(20, () => rasterizeQuantizedMesh(mesh, [0, 0, 1, 1], 65, 65))
    rows.push({format: 'quantized-mesh 65² vertices', encodedKiB: round(bytes.length / 1024, 1), medianMs: round(decode.medianMs, 3),
      tilesPerS: round(1000 / decode.medianMs, 0), encodedMiBPerS: round(bytes.length / decode.medianMs / 1024 / 1024 * 1000), rasterize65Ms: round(raster.medianMs, 3)})
  }
  for (const variant of [
    {name: 'cog int16 deflate+pred2', bits: 16, format: 2 as const, compression: 8, predictor: 2, value: (x: number, y: number) => Math.round(relief(x, y))},
    {name: 'cog float32 lzw+pred3', bits: 32, format: 3 as const, compression: 5, predictor: 3, value: (x: number, y: number) => Math.fround(relief(x, y))},
    {name: 'cog int16 uncompressed', bits: 16, format: 2 as const, compression: 1, predictor: 1, value: (x: number, y: number) => Math.round(relief(x, y))},
  ]) {
    const size = 1024
    const bytes = writeTiff([{width: size, height: size, tileWidth: 256, tileHeight: 256, bits: variant.bits, format: variant.format, samples: 1, planar: 1,
      compression: variant.compression, predictor: variant.predictor, value: (_, x, y) => variant.value(x, y), tags: []}], true, false)
    const ours = await time(8, async () => {const cog = await openCogFile(bytes); await cog.readWindow(cog.images[0], [0, 0, size, size])})
    const reference = await time(8, async () => {const tiff = await fromArrayBuffer(bytes.slice().buffer); await (await tiff.getImage()).readRasters({samples: [0], interleave: true})})
    rows.push({format: `${variant.name} 1024² (16 tiles)`, encodedKiB: round(bytes.length / 1024, 0), medianMs: round(ours.medianMs, 1),
      mpixPerS: round(size * size / ours.medianMs / 1000), geotiffJsMs: round(reference.medianMs, 1)})
  }
  {
    const size = 512, random = lcg(7)
    const values = Float32Array.from({length: size * size}, (_, i) => relief(i % size, Math.floor(i / size)))
    // About 10 % of cells in 60 random rectangular voids.
    for (let k = 0; k < 60; k++) {
      const w = 8 + Math.floor(random() * 40), h = 8 + Math.floor(random() * 30), x0 = Math.floor(random() * (size - w)), y0 = Math.floor(random() * (size - h))
      for (let y = y0; y < y0 + h; y++) values.fill(Number.NaN, y * size + x0, y * size + x0 + w)
    }
    const missing = values.reduce((n, v) => n + (Number.isNaN(v) ? 1 : 0), 0)
    for (const method of ['idw', 'laplacian'] as const) {
      const {medianMs} = await time(3, () => fillVoids(values, size, size, {method}))
      const result = fillVoids(values, size, size, {method})
      rows.push({format: `void fill ${method} 512² (${round(missing / size / size * 100, 1)} % missing)`, medianMs: round(medianMs, 1),
        filledCellsPerMs: round(missing / medianMs, 0), iterations: result.iterations})
    }
  }
  return rows
}

async function streamingFrames() {
  // Eight distinct 256² Terrarium tiles reused round-robin: real PNG decode, synthetic latency of 5–40 ms.
  const tiles = Array.from({length: 8}, (_, k) => png(256, 256, 2, 8, Uint8Array.from(
    Array.from({length: 256 * 256}, (_, i) => terrarium(relief(i % 256, Math.floor(i / 256), k))).flat())))
  const random = lcg(42)
  let served = 0, decodeMs = 0, decoded = 0
  const source = rgbDemTileSource({url: 'https://bench/{z}/{x}/{y}.png', encoding: 'terrarium', maxLevel: 14, attempts: 1,
    fetch: async (_, init) => {
      await new Promise(resolve => setTimeout(resolve, 5 + random() * 35))
      init?.signal?.throwIfAborted()
      return new Response(tiles[served++ % tiles.length])
    }})
  const timedDecode = source.decode!
  const timedSource = {...source, decode: async (...args: Parameters<typeof timedDecode>) => {
    const start = performance.now()
    try {return await timedDecode(...args)} finally {decodeMs += performance.now() - start; decoded++}
  }}
  const radius = 6_371_000
  const streamer = new TerrainStreamer({source: timedSource, radiusM: radius, sizeOf: streamedTileBytes, memoryBudgetBytes: 64 * 1024 * 1024, lod: {maxLevel: 14, tileSamples: 256}})
  const frames = 360, updates: number[] = [], lags: number[] = [], selections: number[] = [], decodePerFrame: number[] = []
  let cancelled = 0, wanted = 0, complete = 0
  for (let f = 0; f < frames; f++) {
    const t = f / (frames - 1)
    const view = streamingViewAt(radius, 6 + 3 * t, 45 + 1.2 * t, 200_000 * Math.pow(3_000 / 200_000, t), 1080, 60)
    const before = decodeMs
    const frame = streamer.update(view)
    updates.push(frame.updateMs)
    cancelled += frame.cancelled
    wanted += frame.wanted
    if (frame.complete) complete++
    const s = performance.now()
    selectTiles(view, {tiling: webMercatorTiling(), radiusM: radius, maxLevel: 14, tileSamples: 256})
    selections.push(performance.now() - s)
    // One 16 ms frame interval; the timer's lateness is time the main thread was busy (decoding, callbacks).
    const scheduled = performance.now()
    await new Promise(resolve => setTimeout(resolve, 16))
    lags.push(Math.max(0, performance.now() - scheduled - 16))
    decodePerFrame.push(decodeMs - before)
  }
  const stats = (values: number[]) => ({p50: round(quantile(values, 0.5)!, 3), p95: round(quantile(values, 0.95)!, 3), max: round(Math.max(...values), 3)})
  const diagnostics = streamer.diagnostics
  streamer.dispose()
  return {
    frames, meanWantedTiles: round(wanted / frames, 1), framesComplete: complete,
    updateMs: stats(updates), selectionOnlyMs: stats(selections), decodeMsPerFrame: stats(decodePerFrame), timerLagMs: stats(lags),
    tilesDecoded: decoded, meanDecodeMs: round(decodeMs / Math.max(1, decoded), 3), cancelledLoads: cancelled,
    cacheMiB: round(diagnostics.cache.bytes / 1024 / 1024, 1), evictions: diagnostics.cache.evictions,
  }
}

const report = {
  runtime: `bun ${Bun.version} ${process.platform} ${process.arch}`,
  decode: await decodeThroughput(),
  streaming: await streamingFrames(),
}
console.log(JSON.stringify(report, null, 2))
