// rtk proxy bun tools/perf/surface-simd-0300.ts <previous src>
// The surface compositing kernel alone (native/compute/surface.rs): this tree's build (simd128 since 0.30) against
// another tree's (src/native/surfaceBinary.ts of e.g. 0.29.0, scalar), on the same input. Part 1 times one layer kind
// at a time over 960 × 540 points (25 runs, the first 3 dropped), part 2 compares 300 random small inputs with NaN,
// ±Infinity, the bounds, wrapped longitudes, no-data, odd counts and edge alpha. Every output double must match.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {decodeBase64} from '../../src/native/compute'
const binary = (root: string) => decodeBase64(readFileSync(join(root, 'native/surfaceBinary.ts'), 'utf8').split("'")[1])
if (!process.argv[2]) throw Error('usage: surface-simd-0300.ts <previous src>')
const load = (bytes: Uint8Array<ArrayBuffer>) => (new WebAssembly.Instance(new WebAssembly.Module(bytes), {}) as any).exports as {memory: WebAssembly.Memory, prepare(n: number): number, run(op: number): number, length(): number}
const now = load(binary(join(import.meta.dir, '../../src'))), before = load(binary(join(process.cwd(), process.argv[2])))
const W = 960, H = 540, n = W * H
// points: a natural-earth like spread
const points = new Float64Array(2 * n)
let s = 7
const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
for (let i = 0; i < n; i++) { points[2 * i] = -200 + 400 * ((i % W) / W) + rnd() * .01; points[2 * i + 1] = 85 - 170 * (Math.floor(i / W) / H) }
const grid = Float64Array.from({length: 1024 * 512}, (_, i) => Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000)
const classes = grid.map(v => Math.abs(Math.round(v / 1000)) % 4)
const imagery = Float64Array.from({length: 512 * 256}, (_, i) => (((i * 4 * 37) & 255) | (((i * 4 + 1) * 37 & 255) << 8) | (((i * 4 + 2) * 37 & 255) << 16) | (((i * 4 + 3) * 37 & 255) << 24)) >>> 0)
const pal = [8, 48, 107, 66, 146, 198, 247, 251, 255, 253, 174, 107, 127, 39, 4]
const g = (w: number, h: number) => [w, h, -180, -90, 180, 90, NaN]
const inputs = (only: string[]) => {
  const parts: (number[] | Float64Array)[] = []
  if (only.includes('scalar')) parts.push([0, .6, -5000, 5000, 0, pal.length], pal, g(1024, 512), grid)
  if (only.includes('blend')) parts.push([0, .6, -5000, 5000, .3, pal.length], pal, g(1024, 512), grid, g(1024, 512), classes.map(v => v * 1000))
  if (only.includes('classes')) parts.push([1, .3, 0, 0, 0, 16], [0, 51, 68, 85, 1, 136, 170, 102, 2, 204, 187, 136, 3, 255, 255, 255], g(1024, 512), classes)
  if (only.includes('imagery')) parts.push([2, .5, 0, 0, 0, 0], g(512, 256), imagery)
  return parts
}
const run = (k: ReturnType<typeof load>, parts: (number[] | Float64Array)[]) => {
  const length = 1 + 3 * n + parts.reduce((t, p) => t + p.length, 0)
  const ptr = k.prepare(length)
  const data = new Float64Array(k.memory.buffer, ptr, length)
  data[0] = n; data.set(points, 1)
  let at = 1 + 2 * n
  for (let i = 0; i < n; i++) data[at++] = 0xff000000 + ((i * 2654435761) & 0xffffff)
  for (const p of parts) { data.set(p, at); at += p.length }
  const t = performance.now()
  const out = k.run(0)
  const took = performance.now() - t
  return {took, out: new Float64Array(k.memory.buffer, out, k.length()).slice()}
}
for (const only of [['scalar'], ['blend'], ['classes'], ['imagery'], ['scalar', 'classes', 'imagery']]) {
  const parts = inputs(only)
  const ta: number[] = [], tb: number[] = []
  let ra, rb
  for (let r = 0; r < 25; r++) { ra = run(now, parts); rb = run(before, parts); if (r > 2) { ta.push(ra.took); tb.push(rb.took) } }
  let differ = 0
  for (let i = 0; i < ra!.out.length; i++) if (!Object.is(ra!.out[i], rb!.out[i])) differ++
  const med = (t: number[]) => [...t].sort((x, y) => x - y)[t.length >> 1].toFixed(2)
  const p95 = (t: number[]) => [...t].sort((x, y) => x - y)[Math.ceil(t.length * .95) - 1].toFixed(2)
  console.log(JSON.stringify({layers: only, before: med(tb) + ' / ' + p95(tb), now: med(ta) + ' / ' + p95(ta), pixels: ra!.out.length, differ}))
  if (differ) process.exitCode = 1
}

// ---- part 2: random small inputs
s = 99
const rnd2 = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
const pick = <T>(xs: T[]) => xs[Math.floor(rnd2() * xs.length)]
let total = 0, differ = 0
for (let round = 0; round < 300; round++) {
  const n = 1 + Math.floor(rnd2() * 300)
  const pts: number[] = []
  for (let i = 0; i < n; i++) {
    const r = rnd2()
    pts.push(r < .03 ? NaN : r < .05 ? Infinity : r < .07 ? -Infinity : r < .1 ? 180 : r < .13 ? -180 : rnd2() * 1080 - 540)
    const q = rnd2()
    pts.push(q < .03 ? NaN : q < .06 ? 90 : q < .09 ? -90 : rnd2() * 200 - 100)
  }
  const base: number[] = []
  for (let i = 0; i < n; i++) base.push(pick([0, 0xff000000, Math.floor(rnd2() * 2 ** 32), Math.floor(rnd2() * 2 ** 32), -5, 2 ** 33, NaN]))
  const w = 2 + Math.floor(rnd2() * 9), h = 2 + Math.floor(rnd2() * 7)
  const bounds = pick([[-180, -90, 180, 90], [-30, -20, 60, 45], [100, -10, 260, 70]])
  const missing = pick([NaN, -9999, 0])
  const values = Array.from({length: w * h}, () => { const r = rnd2(); return r < .05 ? NaN : r < .08 ? -9999 : r < .1 ? Infinity : r < .12 ? 0 : rnd2() * 10000 - 5000 })
  const rgba = Array.from({length: w * h}, () => pick([0, 0xffffffff, Math.floor(rnd2() * 2 ** 32), Math.floor(rnd2() * 2 ** 32) & 0x00ffffff, Math.floor(rnd2() * 2 ** 32)]))
  const pal = Array.from({length: 3 * (1 + Math.floor(rnd2() * 6))}, () => Math.floor(rnd2() * 256))
  const parts: number[] = []
  const layers = 1 + Math.floor(rnd2() * 3)
  for (let l = 0; l < layers; l++) {
    const kind = pick([0, 0, 2, 1]), opacity = pick([1, .5, .3, 1.7, 1e-9])
    const g = [w, h, ...bounds, missing]
    if (kind === 0) {
      const mix = pick([0, 0, .3, 1])
      parts.push(0, opacity, ...pick([[-5000, 5000], [0, 1], [3000, -3000]]), mix, pal.length, ...pal, ...g, ...values)
      if (mix > 0) parts.push(...g, ...values.map(v => v * .5 + 7))
    } else if (kind === 1) parts.push(1, opacity, 0, 0, 0, 8, 0, 1, 2, 3, 1, 9, 8, 7, ...g, ...values.map(v => Math.abs(Math.round(v / 3000)) % 3))
    else parts.push(2, opacity, 0, 0, 0, 0, ...g, ...rgba)
  }
  const input = [n, ...pts, ...base, ...parts]
  const outs = [now, before].map(k => { const p = k.prepare(input.length); new Float64Array(k.memory.buffer, p, input.length).set(input); const o = k.run(0); return new Float64Array(k.memory.buffer, o, k.length()).slice() })
  total += n
  for (let i = 0; i < n; i++) if (!Object.is(outs[0][i], outs[1][i])) differ++
}
console.log(JSON.stringify({random: 'small inputs', pixels: total, differ}))
if (differ) process.exitCode = 1
