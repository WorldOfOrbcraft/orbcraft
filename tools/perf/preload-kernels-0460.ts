// 0.46: `preloadKernels` in a real browser. A page bundled from src (Bun.build, split at every `import()`, so each kernel
// is a chunk of its own as in a site's build) is served from 127.0.0.1 and opened in headless Chromium through
// playwright-core, a fresh browser context (empty cache) for every run. Some time after the first paint the page makes
// its first large call, of `createDiscRelief` (2048 × 1024) or of `paintEpochCells` (1440 × 720), in one of three ways:
//
//   cold      the call as it stands: the kernel is not loaded, so it runs in TypeScript and starts the import
//   await     `await loadXKernel({compile: true})`, then the call: the first result that comes from the kernel
//   preload   `preloadKernels([loadXKernel])` right after loading, then the call when the time comes
//
// Each row reports the median (and range) of the time from the moment the page decides to compute until the result
// is there, whether the kernel ran, and a checksum of the result (it must be the same in every mode). `--throttle`
// adds a run over a slow link (Chrome DevTools Protocol: 150 ms latency, 1.6 Mbit/s down).
//
//   bun tools/perf/preload-kernels-0460.ts [--runs 7] [--delay 1500] [--throttle] [--json]
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {compressedSize} from '../../src/bundler/size'
import {median} from '../../src/perf/stats'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined
const runs = Number(option('runs') ?? 7), delay = Number(option('delay') ?? 1500)
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')

const work = mkdtempSync(join(tmpdir(), 'orbcraft-preload-'))
const entry = join(work, 'page.ts')
writeFileSync(entry, `
import {createDiscRelief, loadDiscReliefKernel, discReliefKernelLoaded} from '${root}src/gpu/discs/relief.ts'
import {paintEpochCells, loadEpochKernel, epochKernelLoaded} from '${root}src/terrain/epochs.ts'
import {preloadKernels, afterFirstPaint} from '${root}src/render/afterPaint.ts'

const kernels = {
  relief: {
    load: loadDiscReliefKernel, loaded: discReliefKernelLoaded,
    input() {
      const width = 2048, height = 1024, samples = new Float32Array(width * height)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const u = x / width * 2 * Math.PI, v = (y + .5) / height * Math.PI
        samples[y * width + x] = 4000 * Math.sin(3 * u) * Math.sin(2 * v) - 2500 + 1800 * Math.cos(17 * u + 5 * v)
      }
      return {width, height, samples, radiusM: 3389500}
    },
    run: (input: any) => createDiscRelief(input).slopes,
  },
  epoch: {
    load: loadEpochKernel, loaded: epochKernelLoaded,
    input() {
      const width = 1440, height = 720, elevations = new Float32Array(width * height)
      for (let i = 0; i < elevations.length; i++) elevations[i] = Math.sin(i * .013) * 3000 + Math.cos(i * .0007) * 1500
      return {width, height, elevations, ice: undefined}
    },
    run: (input: any) => {const out = paintEpochCells(input, {}); return out.pixels},
  },
}
const checksum = (bytes: ArrayLike<number>) => {let h = 2166136261; for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619); return (h >>> 0).toString(16)}

;(window as any).bench = async (kind: 'relief' | 'epoch', mode: 'cold' | 'await' | 'preload', delay: number) => {
  const k = kernels[kind], input = k.input()
  let preloaded: number | undefined
  if (mode === 'preload') preloadKernels([k.load]).then(() => {preloaded = performance.now()})
  await afterFirstPaint()
  await new Promise(resolve => setTimeout(resolve, delay))
  const loadedAtCall = k.loaded()
  const start = performance.now()
  if (mode === 'await') await k.load({compile: true})
  const result = k.run(input)
  const ms = performance.now() - start
  // The same call again after the kernel has had time to load: the steady cost, for comparison.
  await k.load({compile: true})
  const again = performance.now()
  k.run(input)
  return {ms, again: performance.now() - again, kernelAtCall: loadedAtCall || mode === 'await', preloadDoneAt: preloaded, sum: checksum(result)}
}
`)
writeFileSync(join(work, 'index.html'), '<!doctype html><meta charset="utf-8"><title>preload</title><body><p>preload bench</p><script type="module" src="./page.js"></script>')

const built = await Bun.build({entrypoints: [entry], outdir: work, target: 'browser', format: 'esm', splitting: true, minify: true, naming: {entry: 'page.js', chunk: '[name]-[hash].js'}})
if (!built.success) throw Error(built.logs.join('\n'))
const chunks = built.outputs.filter(output => output.kind === 'chunk').map(output => ({file: output.path.split(/[\\/]/).pop()!, bytes: readFileSync(output.path).length, gzip: compressedSize(readFileSync(output.path), {encoding: 'gzip'})}))
const entryBytes = readFileSync(join(work, 'page.js')).length

const served: Record<string, number> = {}
const server = Bun.serve({hostname: '127.0.0.1', port: 0, fetch(request) {
  const path = new URL(request.url).pathname.slice(1) || 'index.html'
  if (path.includes('..')) return new Response('no', {status: 400})
  try {
    const body = readFileSync(join(work, path))
    served[path] = (served[path] ?? 0) + 1
    return new Response(body, {headers: {'content-type': path.endsWith('.html') ? 'text/html' : 'text/javascript', 'cache-control': 'no-store'}})
  } catch {return new Response('missing', {status: 404})}
}})

type Sample = {ms: number; again: number; kernelAtCall: boolean; preloadDoneAt?: number; sum: string}
const browser = await chromium.launch({headless: true, timeout: 60000})
const rows: Record<string, unknown>[] = []
try {
  const version = browser.version()
  for (const network of args.includes('--throttle') ? ['local', 'throttled'] : ['local']) {
    for (const kind of ['relief', 'epoch'] as const) {
      const sums = new Set<string>()
      for (const mode of ['cold', 'await', 'preload'] as const) {
        const samples: Sample[] = []
        for (let run = 0; run < runs; run++) {
          const context = await browser.newContext()
          try {
            const page = await context.newPage()
            page.setDefaultTimeout(120000)
            if (network === 'throttled') {
              const cdp = await context.newCDPSession(page)
              await cdp.send('Network.enable')
              await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8})
            }
            await page.goto(`http://127.0.0.1:${server.port}/index.html`, {waitUntil: 'load'})
            await page.waitForFunction(() => typeof (window as any).bench === 'function')
            samples.push(await page.evaluate(([k, m, d]) => (window as any).bench(k, m, d), [kind, mode, delay] as const) as Sample)
          } finally {await context.close()}
        }
        for (const s of samples) sums.add(s.sum)
        const ms = samples.map(s => s.ms), again = median(samples.map(s => s.again))!
        rows.push({network, kind, mode, medianMs: +median(ms)!.toFixed(1), minMs: +Math.min(...ms).toFixed(1), maxMs: +Math.max(...ms).toFixed(1), againMs: +again.toFixed(1),
          kernelRuns: samples.filter(s => s.kernelAtCall).length, runs, preloadDone: mode === 'preload' ? samples.filter(s => s.preloadDoneAt !== undefined).length : undefined})
      }
      if (sums.size !== 1) throw Error(`${kind}: results differ between modes (${[...sums].join(', ')})`)
    }
  }
  if (args.includes('--json')) console.log(JSON.stringify({chromium: version, delay, runs, entryBytes, chunks, rows}))
  else {
    console.log(`Chromium ${version}, first call ${delay} ms after the first paint, ${runs} fresh contexts per row; entry ${entryBytes} B, chunks ${chunks.map(c => `${c.file} ${c.bytes} B (${c.gzip} B gzip)`).join(', ')}`)
    console.log('| network | kernel | mode | first call, median ms | range ms | kernel at call | loaded call, median ms |\n|---|---|---|---:|---:|---:|---:|')
    for (const row of rows) console.log(`| ${row.network} | ${row.kind} | ${row.mode} | ${row.medianMs} | ${row.minMs}–${row.maxMs} | ${row.kernelRuns}/${row.runs} | ${row.againMs} |`)
  }
} finally {
  await browser.close()
  server.stop(true)
  rmSync(work, {recursive: true, force: true})
}
