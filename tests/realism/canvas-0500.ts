import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.50 Canvas and program-gate audit (docs/guides/gpu.md#planet-canvas-cpu). Each part runs in a fresh Chromium, with
// either this tree's src or a copy of 0.49.0's (`--base <dir>`, e.g. .local/base-0490/src from `git archive b94375b src`):
//   thumbs    a 136 px thumbnail encoded with `convertToBlob` while a 768 px WebGL stage draws a disc every frame:
//             'auto' (0.49's scratch), 'cpu' (`scratch: 'cpu'` into a `willReadFrequently` canvas), and 'raster'
//             (`rasterPlanetDisc` into the canvas's own ImageData, no scratch); median ms per thumbnail and long tasks;
//   fallback  three discs of different sizes drawn by Canvas each frame, as while programs compile: `drawPlanetCanvas`
//             at its default count (0.49) against `drawPlanetsCanvas` (one frame budget); median ms per frame and
//             `createImageData` calls per frame;
//   gate      `createPlanetDiscs({deferCompile: true, spreadCompile: true})` (0.49 ignores the second) with a natural and a physical disc from the first frame until
//             nothing is pending: longest frame, frames, and (0.50) the gate's synchronous waits.
//
//   bun tests/realism/canvas-0500.ts [--software] [--base .local/base-0490/src] [--only thumbs]
//
// Results go to .local/canvas-0500/<hardware|swiftshader>-<current|base>.json.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const base = arg('--base', '')
const only = arg('--only', '')
const src = base ? resolve(base).replaceAll('\\', '/') + '/' : `${root}src/`
const out = resolve(root, '.local/canvas-0500')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-canvas-0500-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `import * as Discs from '${src}gpu/planetDiscs.ts'\n;(window as any).OC = {Discs}\n`)
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'iife', minify: false})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** Runs in the page. */
function harness() {
  const {Discs} = (window as any).OC
  const unit = (v: number[]) => {const l = Math.hypot(...v); return v.map(c => c / l)}
  const light = unit([.8, .3, .5])
  const disc = (x: number, y: number, radius: number, seed: number, extra: object = {}) => ({x, y, radius, light, natural: true, seed, angle: .7,
    pitch: .2, biome: seed % 2 ? 'ocean' : 'desert', color: seed % 2 ? '#2776b5' : '#a0703c', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .4, ...extra})
  const median = (v: number[]) => {const s = [...v].sort((a, b) => a - b); return +s[s.length >> 1].toFixed(2)}
  const frame = () => new Promise(r => requestAnimationFrame(r))
  const fnv = (bytes: ArrayLike<number>) => {
    let h = 0x811c9dc5
    for (let i = 0; i < bytes.length; i++) {h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0}
    return h.toString(16).padStart(8, '0')
  }
  // Count ImageData buffers made by 2D contexts, in the page and on OffscreenCanvas.
  let images = 0
  for (const proto of [CanvasRenderingContext2D.prototype, (globalThis as any).OffscreenCanvasRenderingContext2D?.prototype].filter(Boolean)) {
    const make = proto.createImageData
    proto.createImageData = function (this: unknown, ...args: unknown[]) {images++; return make.apply(this, args)}
  }
  let longTasks = 0
  new PerformanceObserver(list => {longTasks += list.getEntries().length}).observe({type: 'longtask'})
  /** A WebGL stage drawing one disc per frame until stopped. */
  function stage() {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 768
    document.body.append(canvas)
    const discs = Discs.createPlanetDiscs(canvas)
    let running = true, frames = 0
    const body = disc(384, 384, 300, 5)
    const loop = (t: number) => {if (!running) return; discs.render([{...body, angle: t / 1000}], t / 1000); frames++; requestAnimationFrame(loop)}
    requestAnimationFrame(loop)
    return {stop() {running = false; discs.dispose(); canvas.remove(); return frames}}
  }
  ;(window as any).audit = {
    info() {
      const gl = document.createElement('canvas').getContext('webgl2')!
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      return {renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        parallel: !!gl.getExtension('KHR_parallel_shader_compile'), drawPlanetsCanvas: typeof Discs.drawPlanetsCanvas === 'function'}
    },
    async thumbs(mode: string, count: number) {
      const s = stage()
      for (let i = 0; i < 30; i++) await frame()
      const size = 136, times: number[] = [], hashes = new Set<string>()
      longTasks = 0
      for (let i = 0; i < count; i++) {
        const body = disc(size / 2, size / 2, size * .42, 3 + i % 4)
        const canvas = new OffscreenCanvas(size, size)
        const start = performance.now()
        if (mode === 'raster') {
          const ctx = canvas.getContext('2d', {willReadFrequently: true})!
          const raster = Discs.planPlanetRaster(body, ctx, 32000)
          const image = ctx.createImageData(raster.width, raster.height)
          Discs.rasterPlanetDisc(body, raster, image.data)
          ctx.putImageData(image, raster.left, raster.top)
        } else {
          // 'auto-cpu': 0.49's scratch drawn into a CPU canvas, to tell the scratch from the destination.
          const ctx = canvas.getContext('2d', mode === 'auto' ? undefined : {willReadFrequently: true})!
          Discs.drawPlanetCanvas(ctx, body, mode === 'cpu' ? {scratch: 'cpu'} : {})
        }
        await canvas.convertToBlob({type: 'image/png'})
        times.push(performance.now() - start)
        if (i < 4) hashes.add(fnv(canvas.getContext('2d')!.getImageData(0, 0, size, size).data))
        await frame()
      }
      const frames = s.stop()
      return {medianMs: median(times), maxMs: +Math.max(...times).toFixed(1), longTasks, stageFrames: frames, pixels: [...hashes]}
    },
    async fallback(mode: string, count: number) {
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720
      document.body.append(canvas)
      const ctx = canvas.getContext('2d')!
      const bodies = [disc(320, 360, 260, 1), disc(820, 300, 140, 2), disc(1100, 560, 60, 4)]
      const times: number[] = []
      const before = images
      for (let i = 0; i < count; i++) {
        const frameBodies = bodies.map(b => ({...b, angle: b.angle + i * .02}))
        const start = performance.now()
        ctx.clearRect(0, 0, 1280, 720)
        if (mode === 'budget') Discs.drawPlanetsCanvas(ctx, frameBodies)
        else for (const b of frameBodies) Discs.drawPlanetCanvas(ctx, b)
        ctx.getImageData(0, 0, 1, 1)
        times.push(performance.now() - start)
        await frame()
      }
      canvas.remove()
      return {medianMs: median(times), imagesPerFrame: +((images - before) / count).toFixed(2)}
    },
    async gate() {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 512
      document.body.append(canvas)
      const discs = Discs.createPlanetDiscs(canvas, {deferCompile: true, spreadCompile: true})
      const bodies = [disc(150, 256, 120, 1), disc(380, 256, 110, 2, {realism: {radiusM: 6371e3}})]
      // The main thread is blocked for as long as one `render` call takes; a frame can also stall on the GPU process
      // (SwiftShader compiles at the first draw). Run at least 4 s so both show, whatever the gate does.
      const start = performance.now()
      let last = start, longest = 0, frames = 0, longestCall = 0, readyMs = 0
      const call = () => {const t = performance.now(); discs.render(bodies, 0); longestCall = Math.max(longestCall, performance.now() - t)}
      call()
      while (performance.now() - start < 180000) {
        if (!discs.pending() && !readyMs) readyMs = performance.now() - start
        if (readyMs && performance.now() - start > 4000) break
        await frame()
        const t = performance.now(); longest = Math.max(longest, t - last); last = t
        call(); frames++
      }
      const stats = typeof discs.compileStats === 'function' ? discs.compileStats() : null
      discs.dispose()
      return {readyMs: +readyMs.toFixed(1), frames, longestRenderCallMs: +longestCall.toFixed(1), longestFrameMs: +longest.toFixed(1), stats}
    },
  }
}

async function page(code: string) {
  const args = software
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
  const browser = await chromium.launch({headless: true, args})
  const p = await browser.newPage()
  await p.route('http://audit.local/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#000"></body>'}))
  p.on('pageerror', error => console.error('page error:', error.message))
  await p.goto('http://audit.local/')
  await p.addScriptTag({content: code})
  await p.addScriptTag({content: `(${harness.toString()})()`})
  return {page: p, close: () => browser.close()}
}

async function main() {
  mkdirSync(out, {recursive: true})
  const file = join(out, `${software ? 'swiftshader' : 'hardware'}-${base ? 'base' : 'current'}.json`)
  const report: Record<string, any> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const code = await bundle()
  const run = async (fn: string, ...params: unknown[]) => {
    const {page: p, close} = await page(code)
    try {return await p.evaluate(([f, a]) => (window as any).audit[f as string](...(a as unknown[])), [fn, params] as const)} finally {await close()}
  }
  report.info = await run('info')
  console.log(software ? 'swiftshader' : 'hardware', base ? 'base' : 'current', JSON.stringify(report.info))
  const modern = report.info.drawPlanetsCanvas
  if (!only || only === 'thumbs') {
    report.thumbs = {}
    for (const mode of modern ? ['auto', 'auto-cpu', 'cpu', 'raster'] : ['auto', 'auto-cpu']) {
      report.thumbs[mode] = await run('thumbs', mode, 40)
      console.log('thumbs', mode, JSON.stringify(report.thumbs[mode]))
    }
  }
  if (!only || only === 'fallback') {
    report.fallback = {}
    for (const mode of modern ? ['default', 'budget'] : ['default']) {
      report.fallback[mode] = await run('fallback', mode, 30)
      console.log('fallback', mode, JSON.stringify(report.fallback[mode]))
    }
  }
  if (!only || only === 'gate') {
    report.gate = await run('gate')
    console.log('gate', JSON.stringify(report.gate))
  }
  writeFileSync(file, JSON.stringify(report, null, 2))
}
await main()
