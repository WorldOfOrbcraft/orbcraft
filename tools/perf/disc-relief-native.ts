// createDiscRelief: TypeScript visitor against the Rust/WASM band kernel on the same inputs.
//   rtk proxy bun .local/disc-relief-native/prepare.ts      (real Earth, Moon, Venus levels, once)
//   rtk proxy bun tools/perf/disc-relief-native.ts [runs] [--only=<body-level>]
// V8: rtk proxy bun build tools/perf/disc-relief-native.ts --target=node --outfile=<scratch>/bench.mjs,
//     then rtk proxy node --expose-gc <scratch>/bench.mjs [runs] from the checkout root.
// Every case checks byte equality before timing. Missing real data files are skipped and listed.
import {existsSync, readFileSync} from 'node:fs'
import {createDiscRelief, type DiscReliefInput} from '../../src/gpu/discs/relief'
import {discReliefMemoryBytes, discReliefNative} from '../../src/native/discRelief'
import {resolveHillshadeGrid} from '../../src/terrain/hillshade'

const runs = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 5)
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7)
const folder = '.local/disc-relief-native/'
const R = {earth: 6371008.8, moon: 1737400, venus: 6051800, synthetic: 3389500}

const hideWasm = <T>(f: () => T): T => {
  const saved = globalThis.WebAssembly
  // @ts-expect-error the TypeScript path of createDiscRelief, as in a realm without WebAssembly
  globalThis.WebAssembly = undefined
  try {return f()} finally {globalThis.WebAssembly = saved}
}
const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1]
const time = (f: () => unknown) => {const t = performance.now(); f(); return performance.now() - t}
/** The kernel itself, whatever size createDiscRelief would pick it for. */
const forced = (input: DiscReliefInput) => {
  const {width, height, samples, radiusM, exaggeration = 1, waterLevelM} = input
  const {minCos} = resolveHillshadeGrid({width, height, bounds: [-180, -90, 180, 90]}, {registration: 'cell', radiusM, exaggeration})
  const out = new Uint8Array(width * height * 2)
  const noData = input.noData ?? (samples instanceof Int16Array ? -32768 : undefined)
  if (!discReliefNative({width, height, samples, radiusM, noData, waterLevelM, exaggeration, minCos}, out)) throw Error('no WebAssembly')
  return out
}

/** Synthetic Mars-sized relief with negative basins, a seam ridge, polar spikes and 3 % missing cells in clusters. */
function synthetic(width: number): Float32Array {
  const height = width / 2, g = new Float32Array(width * height)
  let seed = 7
  const rand = () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed >>> 0) / 2 ** 32)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width * 2 * Math.PI, v = (y + .5) / height * Math.PI
    g[y * width + x] = 4000 * Math.sin(3 * u) * Math.sin(2 * v) - 2500 + 1800 * Math.cos(17 * u + 5 * v)
      + (x === 0 || x === width - 1 ? 3000 : 0) + (y === 0 || y === height - 1 ? 6000 * Math.sin(u) : 0)
  }
  for (let k = 0; k < width * height * .03 / 16; k++) {
    const cx = Math.floor(rand() * width), cy = Math.floor(rand() * height)
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) g[Math.min(height - 1, cy + j) * width + (cx + i) % width] = NaN
  }
  return g
}

interface Case {name: string; input: DiscReliefInput}
const cases: Case[] = [], skipped: string[] = []
for (const level of [1024, 4096, 8192]) {
  for (const body of ['earth', 'moon', 'venus'] as const) {
    const file = `${folder}${body}-${level}.i16`
    if (!existsSync(file)) {skipped.push(file); continue}
    const samples = new Int16Array(readFileSync(file).buffer.slice(0))
    const base = {width: level, height: level / 2, radiusM: R[body]}
    cases.push({name: `${body}-${level} i16`, input: {...base, samples, ...(body === 'earth' ? {waterLevelM: 0} : {})}})
    if (body === 'moon') cases.push({name: `moon-${level} i16 ×4`, input: {...base, samples, exaggeration: 4}})
    if (body !== 'earth') continue
    // The same Earth level as Float32 with NaN holes for the Int16 sentinel: native f32 bands.
    cases.push({name: `earth-${level} f32 dry`, input: {...base, samples: Float32Array.from(samples, v => v === -32768 ? NaN : v)}})
  }
  const s = synthetic(level)
  cases.push({name: `synthetic-${level} f32 holes`, input: {width: level, height: level / 2, radiusM: R.synthetic, samples: s, waterLevelM: -1000, exaggeration: 2}})
  cases.push({name: `synthetic-${level} f64 holes`, input: {width: level, height: level / 2, radiusM: R.synthetic, samples: Float64Array.from(s), noData: 0}})
}
for (const small of [16, 64, 128, 256, 512]) {
  const s = synthetic(small)
  cases.push({name: `synthetic-${small} f32 holes`, input: {width: small, height: small / 2, radiusM: R.synthetic, samples: s}})
}

// --memory=<case> --path=ts|native: one createDiscRelief in this fresh process; peak RSS over the loaded input.
const memoryCase = process.argv.find(a => a.startsWith('--memory='))?.slice(9)
if (memoryCase) {
  const found = cases.find(c => c.name === memoryCase)
  if (!found) throw Error('No case ' + memoryCase)
  const path = process.argv.find(a => a.startsWith('--path='))?.slice(7) ?? 'native'
  ;(globalThis as {gc?: () => void}).gc?.()
  const peak = () => process.resourceUsage().maxRSS / 1024, before = peak()
  const t = performance.now()
  const map = path === 'ts' ? hideWasm(() => createDiscRelief(found.input)) : createDiscRelief(found.input)
  const ms = performance.now() - t
  console.log(JSON.stringify({case: memoryCase, path, ms: +ms.toFixed(1), outputMiB: map.slopes.byteLength / 2 ** 20,
    peakRssGrowthMiB: +(peak() - before).toFixed(1),
    wasmMiB: +(discReliefMemoryBytes() / 2 ** 20).toFixed(2)}))
  process.exit(0)
}

const rows: Record<string, string | number>[] = []
for (const {name, input} of cases) {
  if (only && !name.startsWith(only)) continue
  const before = Buffer.from(new Uint8Array((input.samples as Int16Array).buffer).slice())
  const reference = hideWasm(() => createDiscRelief(input)).slopes
  const native = forced(input), chosen = createDiscRelief(input).slopes
  let diff = 0
  for (let i = 0; i < reference.length; i++) if (reference[i] !== native[i] || chosen[i] !== native[i]) diff++
  const after = Buffer.from(new Uint8Array((input.samples as Int16Array).buffer))
  const ts: number[] = [], wasm: number[] = []
  for (let r = 0; r < runs; r++) {
    ts.push(time(() => hideWasm(() => createDiscRelief(input))))
    wasm.push(time(() => forced(input)))
  }
  rows.push({case: name, cells: input.width * input.height, differentBytes: diff, inputUnchanged: String(before.equals(after)),
    tsMs: +median(ts).toFixed(2), nativeMs: +median(wasm).toFixed(2), speedup: +(median(ts) / median(wasm)).toFixed(2),
    wasmMiB: +(discReliefMemoryBytes() / 2 ** 20).toFixed(2)})
  ;(globalThis as {gc?: () => void}).gc?.()
}
console.table(rows)
const mem = process.memoryUsage()
console.log(JSON.stringify({runs, engine: process.versions.bun ? 'bun ' + process.versions.bun : 'node ' + process.versions.node, platform: process.platform, rssMiB: +(mem.rss / 2 ** 20).toFixed(1), skipped}))
if (rows.some(r => r.differentBytes !== 0 || r.inputUnchanged !== 'true')) process.exit(1)
