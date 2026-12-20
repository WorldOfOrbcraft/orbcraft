// 0.50: Terrarium tiles decoded on the page against createTileDecoder's Workers: wall time for a burst, and the
// longest stretch the page could not run a timer (its frame budget). Same values checked for every tile.
//   rtk proxy bun tests/perf/decode-worker-0500.ts [--tiles 64 --size 256 --runs 3]
import {deflateSync, crc32} from 'node:zlib'
import {createTileDecoder} from '../../src/data/decodeWorker'

const arg = (name: string, fallback: number) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : fallback }
const tiles = arg('--tiles', 64), size = arg('--size', 256), runs = arg('--runs', 3)
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer)
  view.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8); view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out
}
function terrarium(seed: number) {
  const raw = new Uint8Array(size * (3 * size + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (3 * size + 1)] = 0
    for (let x = 0; x < size; x++) {
      const metres = 2500 * Math.sin((x + seed * 17) / 23) * Math.cos((y - seed * 5) / 31) + 300 * Math.sin(x * y / 977)
      const v = Math.round((metres + 32768) * 256), at = y * (3 * size + 1) + 1 + 3 * x
      raw[at] = v >> 16 & 255; raw[at + 1] = v >> 8 & 255; raw[at + 2] = v & 255
    }
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer)
  view.setUint32(0, size); view.setUint32(4, size); header[8] = 8; header[9] = 2
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const bytes = Array.from({length: tiles}, (_, i) => terrarium(i))
// The longest gap between timer callbacks while a burst decodes: how long the page was not free.
async function burst(decoder: ReturnType<typeof createTileDecoder>) {
  let last = performance.now(), longest = 0, running = true
  const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (running) setTimeout(tick, 0) }
  setTimeout(tick, 0)
  const t0 = performance.now()
  const results = await Promise.all(bytes.map(b => decoder.decodeDem(b, 'terrarium')))
  const ms = performance.now() - t0
  running = false
  return {ms, longest, results}
}
const page = createTileDecoder({workers: false}), workers = createTileDecoder({workers: 4})
await burst(workers) // start the Workers once
const pageMs: number[] = [], pageGap: number[] = [], workerMs: number[] = [], workerGap: number[] = []
let identical = true
for (let r = 0; r < runs; r++) {
  const a = await burst(page), b = await burst(workers)
  pageMs.push(a.ms); pageGap.push(a.longest); workerMs.push(b.ms); workerGap.push(b.longest)
  for (let i = 0; i < tiles; i++) { const x = a.results[i].values, y = b.results[i].values; for (let k = 0; k < x.length; k++) if (!Object.is(x[k], y[k])) { identical = false; break } }
}
const diagnostics = workers.diagnostics
page.dispose(); workers.dispose()
const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[xs.length >> 1], f = (x: number) => x.toFixed(1)
console.log(JSON.stringify({tiles, size, runs, identical, workerDecodes: diagnostics.worker,
  page: {burstMs: f(median(pageMs)), perTileMs: (median(pageMs) / tiles).toFixed(2), longestPageGapMs: f(median(pageGap))},
  workers: {burstMs: f(median(workerMs)), longestPageGapMs: f(median(workerGap))}}))
