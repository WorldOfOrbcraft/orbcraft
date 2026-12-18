// rtk proxy bun tools/perf/image-window-native.ts [path/to/previous/imageWindowRows.ts]
// TypeScript against a Rust/WASM build of the same resampler, on the fixture of tools/perf/image-window.ts:
// 16 random 512 × 512 RGBA tiles, a 1024 × 1024 window across the antimeridian. Every output byte and the coverage
// must match. The WASM kernel (tools/perf/image-window-wasm.rs) is compiled with rustc into a temporary folder.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {planImageWindow, imageWindowTileKey, resampleImageWindow} from '../../src/data/imageWindow'
import {imageWindowRows} from '../../src/data/imageWindowRows'
import {runToEnd} from '../../src/data/slices'
import {lcg} from '../../src/core/random'

const previous = process.argv[2] ? (await import(join(process.cwd(), process.argv[2]))).imageWindowRows as typeof imageWindowRows : undefined
const pyramid = {tilePixels: 512, level0Degrees: 288, maxLevel: 11}
const bounds = [172, -30, 188, -14] as const, width = 1024, height = 1024
const plan = planImageWindow(pyramid, bounds, width, height)
const next = lcg(9800)
const tiles = new Map<number, Uint8ClampedArray | null>()
for (const tile of plan.tiles) {
  const pixels = new Uint8ClampedArray(512 * 512 * 4)
  for (let j = 0; j < pixels.length; j++) pixels[j] = Math.floor(next() * 256)
  tiles.set(imageWindowTileKey(tile.row, tile.column), pixels)
}
const tileDegrees = pyramid.level0Degrees / 2 ** plan.level
const grid = {tilePixels: 512, pixelDegrees: plan.pixelDegrees, columns: Math.round(360 / tileDegrees), rows: Math.ceil(180 / tileDegrees - 1e-9)}

const temp = mkdtempSync(join(tmpdir(), 'orbcraft-iw-'))
let bytes: Uint8Array<ArrayBuffer>
try {
  const file = join(temp, 'iw.wasm')
  execFileSync('rustc', ['--edition=2021', '--crate-type', 'cdylib', '--target', 'wasm32-unknown-unknown', '-C', 'opt-level=3',
    '-C', 'panic=abort', '-C', 'strip=symbols', 'tools/perf/image-window-wasm.rs', '-o', file], {stdio: 'inherit'})
  bytes = new Uint8Array(readFileSync(file))
} finally { rmSync(temp, {recursive: true, force: true}) }

type Kernel = {memory: WebAssembly.Memory, alloc(n: number): number, sample(...args: number[]): number}
function upload(kernel: Kernel) {
  const rows = plan.tiles.map(t => t.row), row0 = Math.min(...rows), tableRows = Math.max(...rows) - row0 + 1
  const tileBytes = 512 * 512 * 4
  const atlas = kernel.alloc(tileBytes * plan.tiles.length), table = kernel.alloc(4 * tableRows * grid.columns)
  new Uint32Array(kernel.memory.buffer, table, tableRows * grid.columns).fill(0xffffffff)
  plan.tiles.forEach((t, i) => {
    new Uint8Array(kernel.memory.buffer, atlas + i * tileBytes, tileBytes).set(tiles.get(imageWindowTileKey(t.row, t.column))!)
    new Uint32Array(kernel.memory.buffer, table, tableRows * grid.columns)[(t.row - row0) * grid.columns + t.column] = i * tileBytes
  })
  const out = kernel.alloc(width * height * 4)
  return {atlas, table, row0, tableRows, out}
}
function wasmRun(kernel: Kernel, at: ReturnType<typeof upload>) {
  new Uint8Array(kernel.memory.buffer, at.out, width * height * 4).fill(0)
  const covered = kernel.sample(at.out, at.atlas, at.table, at.row0, at.tableRows, grid.tilePixels, grid.pixelDegrees, grid.columns, grid.rows,
    ...bounds, width, height)
  return {pixels: new Uint8ClampedArray(kernel.memory.buffer.slice(at.out, at.out + width * height * 4)), coverage: covered / (width * height)}
}
function stat(times: number[]) {
  const s = [...times].sort((a, b) => a - b)
  return {median: +s[s.length >> 1].toFixed(1), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)].toFixed(1)}
}
const timed = <T>(run: () => T) => { const start = performance.now(); const value = run(); return [performance.now() - start, value] as const }

// First calls in this process (JIT tiers included), then cold WASM: instantiate, upload and run, a fresh instance each.
const [firstTypescript, reference] = timed(() => resampleImageWindow(pyramid, plan.level, bounds, width, height, tiles))
const firstPrevious = previous ? timed(() => runToEnd(previous(grid, bounds, width, height, tiles)))[0] : undefined
const cold: number[] = []
let kernel!: Kernel, at!: ReturnType<typeof upload>
for (let i = 0; i < 5; i++) {
  const [ms, result] = timed(() => {
    kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Kernel
    at = upload(kernel)
    return wasmRun(kernel, at)
  })
  if (result.coverage !== reference.coverage || !result.pixels.every((v, j) => v === reference.pixels[j])) throw Error('WASM bytes differ')
  cold.push(ms)
}
// Reuse: three untimed rounds, then 21 timed ones in alternation.
const ts: number[] = [], wasm: number[] = [], old: number[] = []
for (let i = -3; i < 21; i++) {
  if (i < 0) {
    resampleImageWindow(pyramid, plan.level, bounds, width, height, tiles); wasmRun(kernel, at)
    if (previous) runToEnd(previous(grid, bounds, width, height, tiles))
    continue
  }
  ts.push(timed(() => resampleImageWindow(pyramid, plan.level, bounds, width, height, tiles))[0])
  wasm.push(timed(() => wasmRun(kernel, at))[0])
  if (previous) {
    const [ms, result] = timed(() => runToEnd(previous(grid, bounds, width, height, tiles)))
    if (result.coverage !== reference.coverage || !result.pixels.every((v, j) => v === reference.pixels[j])) throw Error('Previous bytes differ')
    old.push(ms)
  }
}
console.log(JSON.stringify({
  runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`, level: plan.level, tiles: plan.tiles.length,
  bytesEqual: true, coverage: reference.coverage,
  firstTypescript: +firstTypescript.toFixed(1), ...(previous ? {firstPrevious: +firstPrevious!.toFixed(1)} : {}),
  typescript: stat(ts), ...(previous ? {previousTypescript: stat(old)} : {}),
  wasmWarm: stat(wasm), wasmCold: stat(cold),
  wasmMemoryMiB: +(kernel.memory.buffer.byteLength / 2 ** 20).toFixed(1), wasmBytes: bytes.length,
}))
