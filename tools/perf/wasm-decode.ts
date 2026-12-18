// rtk proxy bun tools/perf/wasm-decode.ts
// Cold main-thread cost of turning the built-in kernels (src/native/*Binary.ts) into bytes, in fresh Chromium pages:
// the previous `Uint8Array.from(atob(s), mapper)`, `decodeBase64` with `Uint8Array.fromBase64`, and `decodeBase64`'s
// fallback loop (fromBase64 removed). Every page decodes the same ten kernels once and checks the bytes against Bun's
// decoder; compile time of the same bytes is reported for scale.
import {chromium} from 'playwright'
import {readFileSync} from 'node:fs'

const names = ['physics', 'shallow_water', 'impact_rock', 'grid', 'sky', 'kernels', 'epoch', 'disc_relief', 'ocean', 'seismic']
const binaries = names.map(name => readFileSync(`src/native/${name}Binary.ts`, 'utf8').split("'")[1])
const lengths = binaries.map(text => Buffer.from(text, 'base64').length)
const build = await Bun.build({entrypoints: ['src/native/compute.ts'], target: 'browser', format: 'esm', minify: true})
if (!build.success) throw new AggregateError(build.logs, 'Bundle failed')
const module = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(await build.outputs[0].text())
const browser = await chromium.launch({headless: true})
const runs: Record<string, number[]> = {previous: [], fromBase64: [], fallbackLoop: [], compile: []}
try {
  for (let round = 0; round < 9; round++) for (const mode of ['previous', 'fromBase64', 'fallbackLoop'] as const) {
    const page = await browser.newPage()
    const [decode, compile] = await page.evaluate(async ({module, binaries, lengths, mode}) => {
      const {decodeBase64}: typeof import('../../src/native/compute') = await import(module)
      if (mode === 'fallbackLoop') delete (Uint8Array as {fromBase64?: unknown}).fromBase64
      else if (mode === 'fromBase64' && typeof (Uint8Array as {fromBase64?: unknown}).fromBase64 !== 'function') throw Error('No fromBase64')
      const decodeOne = mode === 'previous' ? (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0)) : decodeBase64
      const start = performance.now()
      const bytes = binaries.map(decodeOne)
      const decode = performance.now() - start
      if (bytes.some((b, i) => b.length !== lengths[i])) throw Error('Length mismatch')
      const t = performance.now()
      for (const b of bytes) new WebAssembly.Module(b)
      return [decode, performance.now() - t]
    }, {module, binaries, lengths, mode})
    runs[mode].push(decode)
    if (mode === 'fromBase64') runs.compile.push(compile)
    await page.close()
  }
} finally { await browser.close() }
const stat = (t: number[]) => { const s = [...t].sort((a, b) => a - b); return {median: +s[s.length >> 1].toFixed(2), p95: +s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)].toFixed(2)} }
// Bytes are compared with Bun's decoder in the same process.
const {decodeBase64} = await import('../../src/native/compute')
for (const [i, text] of binaries.entries()) if (!Buffer.from(text, 'base64').equals(decodeBase64(text))) throw Error(`${names[i]} bytes differ`)
console.log(JSON.stringify({chromium: browser.version(), kernels: names.length, bytes: lengths.reduce((a, b) => a + b, 0),
  ...Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, stat(v)]))}))
