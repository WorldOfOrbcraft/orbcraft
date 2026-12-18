// rtk proxy bun tools/perf/bitmask-unpack.ts [path/to/previous/src]
// unpackBitmask on the 4096 × 2048 mask of tools/perf/library.ts, flipped: the TypeScript word table (0.28), an
// optional previous source tree, and a Rust/WASM build of the same expansion (tools/perf/bitmask-unpack.rs, compiled
// with rustc into a temporary folder). Every output byte must match.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {unpackBitmask} from '../../src/terrain/grid'

const previous: typeof unpackBitmask | undefined = process.argv[2] ? (await import(join(process.cwd(), process.argv[2], 'terrain/grid.ts'))).unpackBitmask : undefined
const width = 4096, height = 2048
const mask = Uint8Array.from({length: width * height / 8}, (_, i) => (i * 131) & 255)
const temp = mkdtempSync(join(tmpdir(), 'orbcraft-bits-'))
let bytes: Uint8Array<ArrayBuffer>
try {
  const file = join(temp, 'bits.wasm')
  execFileSync('rustc', ['--edition=2021', '--crate-type', 'cdylib', '--target', 'wasm32-unknown-unknown', '-C', 'opt-level=3',
    '-C', 'panic=abort', '-C', 'strip=symbols', 'tools/perf/bitmask-unpack.rs', '-o', file], {stdio: 'inherit'})
  bytes = new Uint8Array(readFileSync(file))
} finally { rmSync(temp, {recursive: true, force: true}) }
type Kernel = {memory: WebAssembly.Memory, reserve(n: number): number, unpack(...a: number[]): void}
const timed = <T>(run: () => T) => { const s = performance.now(); const v = run(); return [performance.now() - s, v] as const }
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)].toFixed(2)} }
const expected = unpackBitmask(mask, width, height, {flipY: true})
// Cold: a fresh instance per run (compile, upload, unpack, copy out).
const wasmCold: number[] = []
let kernel!: Kernel
const wasmRun = () => {
  new Uint8Array(kernel.memory.buffer, 1 << 20, mask.length).set(mask)
  kernel.unpack(1 << 20, 2 << 20, width, height, 1, 255, 0)
  return new Uint8Array(kernel.memory.buffer, 2 << 20, width * height).slice()
}
for (let i = 0; i < 5; i++) {
  const [ms, out] = timed(() => {
    kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Kernel
    kernel.reserve((2 << 20) + width * height)
    return wasmRun()
  })
  if (!out.every((v, j) => v === expected[j])) throw Error('WASM bytes differ')
  wasmCold.push(ms)
}
const ts: number[] = [], old: number[] = [], wasm: number[] = []
for (let i = 0; i < 21; i++) {
  ts.push(timed(() => unpackBitmask(mask, width, height, {flipY: true}))[0])
  wasm.push(timed(wasmRun)[0])
  if (previous) {
    const [ms, out] = timed(() => previous(mask, width, height, {flipY: true}))
    if (!out.every((v, j) => v === expected[j])) throw Error('Previous bytes differ')
    old.push(ms)
  }
}
console.log(JSON.stringify({runtime: `bun ${process.versions.bun}`, cells: width * height, bytesEqual: true, typescript: stat(ts),
  ...(previous ? {previousTypescript: stat(old)} : {}), wasmWarm: stat(wasm), wasmCold: stat(wasmCold),
  wasmMemoryMiB: +(kernel.memory.buffer.byteLength / 2 ** 20).toFixed(1), tableBytes: 2048}))
