// rtk proxy bun tools/perf/image-window.ts [path/to/previous/imageWindow.ts]
// The baseline runs twice: uninterrupted (`reference`) and with the default 4 ms slices (`baselineSliced`), which is
// the like-for-like comparison with `sliced`.
// An in-memory EPSG:4326 seam crossing. No server, imagery downloads or persistent browser profile.
import {chromium} from 'playwright'
import type {ImageWindowLoader, ImageWindowLoaderOptions} from '../../src/data/imageWindow'

async function browserModule(path: string) {
  const build = await Bun.build({entrypoints: [path], target: 'browser', format: 'esm', minify: true})
  if (!build.success || build.outputs.length !== 1) throw new AggregateError(build.logs, 'Image window bundle failed')
  return 'data:text/javascript;charset=utf-8,' + encodeURIComponent(await build.outputs[0].text())
}

const current = await browserModule('src/data/imageWindow.ts')
const random = await browserModule('src/core/random.ts')
const previous = process.argv[2] ? await browserModule(process.argv[2]) : current
const browser = await chromium.launch({headless: true})
try {
  const page = await browser.newPage()
  const result = await page.evaluate(async ({current, previous, random}) => {
    type Api = typeof import('../../src/data/imageWindow')
    const ref: Api = await import(previous), api: Api = await import(current)
    const pyramid = {tilePixels: 512, level0Degrees: 288, maxLevel: 11}
    const request = {bounds: [172, -30, 188, -14] as const, width: 1024, height: 1024}
    const source = {id: 'fixture', pyramid, time: '2000-01-01',
      tileUrl: (z: number, y: number, x: number) => `https://fixture.invalid/${z}/${y}/${x}`}
    const tiles = api.planImageWindow(pyramid, request.bounds, request.width, request.height).tiles
    const data = new Map<string, Uint8ClampedArray>()
    const {lcg}: typeof import('../../src/core/random') = await import(random)
    const next = lcg(9800)
    let reads = 0
    for (const tile of tiles) {
      const pixels = new Uint8ClampedArray(512 * 512 * 4)
      for (let j = 0; j < pixels.length; j++) pixels[j] = Math.floor(next() * 256)
      data.set(source.tileUrl(tile.level, tile.row, tile.column), pixels)
    }
    const options: ImageWindowLoaderOptions = {
      fetch: (async input => {
        reads++
        return new Response(String(input), {headers: {'Content-Type': 'image/png'}})
      }) as typeof fetch,
      decode: async blob => ({data: data.get(await blob.text())!, width: 512, height: 512}),
    }
    const a = ref.createImageWindowLoader(source, {...options, budgetMs: Infinity})
    const b = api.createImageWindowLoader(source, options)
    const c = ref.createImageWindowLoader(source, options)
    const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
    const expected = await a.load(request)
    await b.load(request)
    await c.load(request)
    if (!expected.coverage || !expected.pixels.length) throw Error('Empty reference')
    async function timed(loader: ImageWindowLoader) {
      await frame()
      const start = performance.now()
      let last = start, gap = 0, count = 0
      const tick = () => {
        const now = performance.now()
        gap = Math.max(gap, now - last)
        last = now
        count++
        id = requestAnimationFrame(tick)
      }
      let id = requestAnimationFrame(tick)
      const result = await loader.load(request)
      const ms = performance.now() - start
      await frame()
      cancelAnimationFrame(id)
      if (expected.coverage !== result.coverage || expected.pixels.length !== result.pixels.length ||
        !expected.pixels.every((v, i) => v === result.pixels[i])) throw Error('Coverage or RGBA mismatch')
      return {ms: +ms.toFixed(1), framesDuringWork: count - 1, maxGapMs: +gap.toFixed(1)}
    }
    const reference = [], sliced = [], baselineSliced = []
    for (let i = 0; i < 9; i++) {
      if (i % 2) sliced.push(await timed(b))
      reference.push(await timed(a))
      baselineSliced.push(await timed(c))
      if (!(i % 2)) sliced.push(await timed(b))
    }
    await frame()
    const start = performance.now(), controller = new AbortController(), reason = new Error('View moved')
    const task = b.load({...request, signal: controller.signal}).catch(error => error)
    await frame()
    controller.abort(reason)
    if (await task !== reason) throw Error('Cancellation lost')
    const cancelledMs = +(performance.now() - start).toFixed(1)
    const resumed = await timed(b)
    if (reads !== 3 * tiles.length) throw Error('Unexpected read after warm-up')
    a.dispose()
    b.dispose()
    c.dispose()
    const stat = (runs: {ms: number}[]) => {
      const s = runs.map(r => r.ms).sort((p, q) => p - q)
      return {median: s[s.length >> 1], p95: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]}
    }
    return {tiles: tiles.length, reads, summary: {reference: stat(reference), baselineSliced: stat(baselineSliced), sliced: stat(sliced)},
      reference, baselineSliced, sliced, cancelledMs, resumed}
  }, {current, previous, random})
  console.log(JSON.stringify({chromium: browser.version(), baseline: process.argv[2] ?? 'uninterrupted', ...result}))
} finally {
  await browser.close()
}
