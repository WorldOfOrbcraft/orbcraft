import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {request} from 'node:http'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliCompressSync, brotliDecompressSync, constants, gunzipSync, gzipSync} from 'node:zlib'
import {median, quantile, requireMedian} from '../../src/perf/stats'
import {attachZoomGestures, doubleTapZoom, elementZoomController, keyboardNav} from '../../src/view/interact'
import {listFiles} from '../../src/bundler/files'

// 0.24.0 lib-site (docs/site-0240.md): honest Content-Encoding and on-the-fly Brotli in the local servers, medians
// with an even rule and a non-null form, smoke checks of a site's own (init scripts, canvas size, canvas texts) and a
// static server for smoke, route preloads of public/ data checked at build time, first-screen data apart, per-folder
// caches, a standalone ./data/bytes and wheel/pinch zoom on any element. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const site: typeof import('../../src/site') = await import(pathToFileURL(join(root, pkg.exports['./site'].import)).href)
const bundler: typeof import('../../src/bundler') = await import(pathToFileURL(join(root, pkg.exports['./bundler'].import)).href)

function scratch(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), body) }
}
/** A raw GET (node:http does not decode), with its status, headers and body bytes. */
function get(origin: string, path: string, encoding = 'gzip, deflate, br'): Promise<{status: number; headers: Record<string, string | string[] | undefined>; body: Buffer}> {
  return new Promise((done, failed) => {
    request(origin + path, {headers: {'accept-encoding': encoding}}, response => {
      const parts: Buffer[] = []
      response.on('data', part => parts.push(part))
      response.on('end', () => done({status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts)}))
    }).on('error', failed).end()
  })
}

describe('median: the even rule and a non-null form', () => {
  test('low (default), high, mean; odd counts are the middle; non-finite values are left out', () => {
    expect(median([4, 1, 3, 2])).toBe(2)
    expect(median([4, 1, 3, 2], {even: 'low'})).toBe(2)
    expect(median([4, 1, 3, 2], {even: 'high'})).toBe(3)
    expect(median([4, 1, 3, 2], {even: 'mean'})).toBe(2.5)
    expect(median([5, 1, 3], {even: 'high'})).toBe(3)
    expect(median([null, 7, NaN, 1, undefined])).toBe(1)
    expect(median([])).toBeNull()
    // The default is still the nearest-rank quantile.
    for (const list of [[1], [2, 1], [3, 1, 2], [9, 1, 5, 7, 2, 8]]) expect(median(list)).toBe(quantile(list, 0.5))
  })
  test('requireMedian returns a number and throws without one; the input is not reordered', () => {
    const list = [3, 1, 2, 4]
    expect(requireMedian(list, {even: 'high'})).toBe(3)
    expect(list).toEqual([3, 1, 2, 4])
    expect(() => requireMedian([null, NaN])).toThrow(RangeError)
  })
})

describe('local servers: honest Content-Encoding and on-the-fly Brotli', () => {
  const script = 'export const x = "' + 'orbcraft '.repeat(400) + '"\n'
  const precompressed = site.vercelSiteConfig({precompressed: ['/assets']})
  test('serveVercel on a plain build sends no br; declared keeps the old behaviour; a precompressed build sends its copy', async () => {
    const dir = scratch('site24-serve-')
    try {
      write(join(dir, 'plain'), {'index.html': '<!doctype html>', 'assets/a-AbCdEf12.js': script})
      const told: string[] = []
      const served = await site.serveVercel({dir: join(dir, 'plain'), config: precompressed, onUndeclared: (path, encoding) => told.push(`${path} ${encoding}`)})
      try {
        const answer = await get(served.origin, '/assets/a-AbCdEf12.js')
        expect(answer.status).toBe(200)
        expect(answer.headers['content-encoding']).toBeUndefined()
        expect(answer.body.toString()).toBe(script)
        await get(served.origin, '/assets/a-AbCdEf12.js')
        expect(told).toEqual(['/assets/a-AbCdEf12.js br'])
      } finally { await served.close() }
      const declared = await site.serveVercel({dir: join(dir, 'plain'), config: precompressed, encoding: 'declared'})
      try { expect((await get(declared.origin, '/assets/a-AbCdEf12.js')).headers['content-encoding']).toBe('br') } finally { await declared.close() }

      write(join(dir, 'packed'), {'index.html': '<!doctype html>', 'assets-br/a-AbCdEf12.js': brotliCompressSync(script), 'assets-identity/a-AbCdEf12.js': script})
      const packed = await site.serveVercel({dir: join(dir, 'packed'), config: precompressed})
      try {
        const answer = await get(packed.origin, '/assets/a-AbCdEf12.js')
        expect(answer.headers['content-encoding']).toBe('br')
        expect(brotliDecompressSync(answer.body).toString()).toBe(script)
        const plain = await get(packed.origin, '/assets/a-AbCdEf12.js', 'gzip')
        expect(plain.headers['content-encoding']).toBeUndefined()
        expect(plain.body.toString()).toBe(script)
      } finally { await packed.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a gzip fallback stored gzip keeps its Content-Encoding; a .gz sibling too', async () => {
    const dir = scratch('site24-gzip-')
    try {
      const config = site.vercelSiteConfig({precompressed: ['/assets'], extensions: ['js', 'bin'], gzipFallback: ['bin']})
      write(dir, {'assets-br/x.bin': brotliCompressSync('bin'.repeat(50)), 'assets-identity/x.bin': gzipSync('bin'.repeat(50))})
      const served = await site.serveVercel({dir, config})
      try {
        const answer = await get(served.origin, '/assets/x.bin', 'gzip')
        expect(answer.headers['content-encoding']).toBe('gzip')
        expect(gunzipSync(answer.body).toString()).toBe('bin'.repeat(50))
      } finally { await served.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('compress: Brotli at the quality asked (3 as Vercel, 11 as precompression), text types only, gzip when asked', async () => {
    const dir = scratch('site24-compress-')
    try {
      const png = new Uint8Array(400).fill(7)
      write(dir, {'index.html': '<!doctype html>' + script, 'app.js': script, 'img.png': png, 'data.bin': png})
      const size = (quality: number) => brotliCompressSync(Buffer.from(script), {params: {[constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: script.length}}).length
      const q3 = await site.serveStatic(dir, {compress: 3})
      const q11 = await site.serveStatic(dir, {compress: {br: 11, gzip: 9}})
      try {
        const three = await get(q3.origin, '/app.js'), eleven = await get(q11.origin, '/app.js')
        expect(three.headers['content-encoding']).toBe('br')
        expect(brotliDecompressSync(three.body).toString()).toBe(script)
        expect(three.body.length).toBe(size(3))
        expect(Number(three.headers['content-length'])).toBe(three.body.length)
        expect(eleven.body.length).toBe(size(11))
        expect(three.headers.vary).toBe('accept-encoding')
        // Images and binary data go as they are; a client without Brotli gets gzip only when a level is given.
        expect((await get(q3.origin, '/img.png')).headers['content-encoding']).toBeUndefined()
        expect((await get(q3.origin, '/data.bin')).headers['content-encoding']).toBeUndefined()
        expect((await get(q3.origin, '/app.js', 'gzip')).headers['content-encoding']).toBeUndefined()
        const zipped = await get(q11.origin, '/app.js', 'gzip')
        expect(zipped.headers['content-encoding']).toBe('gzip')
        expect(gunzipSync(zipped.body).toString()).toBe(script)
        // The single-page fallback is compressed too.
        expect((await get(q3.origin, '/some/route')).headers['content-encoding']).toBe('br')
      } finally { await q3.close(); await q11.close() }
      expect(() => site.serveStatic(dir, {compress: 12})).toThrow(RangeError)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('vercelSiteConfig: per-folder caches, a folder both precompressed and data', () => {
  test('the default output is unchanged', () => {
    const config = site.vercelSiteConfig()
    expect(config.headers!.map(rule => [rule.source, rule.headers.map(h => `${h.key}: ${h.value}`).join('; ')])).toEqual([
      ['/assets/(.*)', 'Cache-Control: public, max-age=31536000, immutable'],
      ['/assets/(.+\\.(?:js|mjs|cjs|css|json|map|svg|txt|xml|wat))', 'Vary: Accept-Encoding'],
      ['/assets/(.+\\.(?:js|mjs|cjs|css|json|map|svg|txt|xml|wat))', 'Content-Encoding: br'],
      ['/data/(.*)', 'Cache-Control: no-cache'],
      ['/((?!assets/).*)', 'Cache-Control: no-cache'],
    ])
  })
  test('a data folder with its own cache; a precompressed folder with its own cache', () => {
    const config = site.vercelSiteConfig({data: [{path: '/data', cacheControl: 'public, max-age=3600'}], precompressed: ['/assets', {path: '/content', cacheControl: 'public, max-age=0, must-revalidate'}]})
    const cache = (path: string) => site.routeVercel(config, {path, headers: {'accept-encoding': 'br'}}, () => true).headers['cache-control']
    expect(cache('/data/x.json')).toBe('public, max-age=3600')
    expect(cache('/content/x.json')).toBe('public, max-age=0, must-revalidate')
    expect(cache('/assets/a-AbCdEf12.js')).toBe('public, max-age=31536000, immutable')
    expect(cache('/index.html')).toBe('no-cache')
  })
  test('a folder named in both gets one set of rules with the data cache, and lint reports no repeat', () => {
    const config = site.vercelSiteConfig({precompressed: ['/assets', {path: '/data', hashed: false}], data: [{path: '/data', cacheControl: 'public, max-age=600'}]})
    expect(config.headers!.filter(rule => rule.source === '/data/(.*)')).toHaveLength(1)
    expect(site.routeVercel(config, {path: '/data/a.json', headers: {'accept-encoding': 'br'}}, () => true).headers['cache-control']).toBe('public, max-age=600')
    expect(site.lintVercelConfig(config).filter(issue => /repeats/.test(issue.message))).toEqual([])
    const plain = site.vercelSiteConfig({precompressed: ['/assets', {path: '/data', hashed: false}]})
    expect(plain.headers!.filter(rule => rule.source === '/data/(.*)')).toHaveLength(1)
    expect(site.dataFolders({})).toEqual([{path: '/data', cacheControl: 'no-cache'}])
  })
  test('lint: a route with a prerendered page of its own answers with it (cleanUrls)', () => {
    const config = {...site.vercelSiteConfig({spa: ['/entries/:id']}), cleanUrls: true}
    const files = ['/index.html', '/map.html', '/entry/x/index.html']
    expect(site.lintVercelConfig(config, {files, routes: ['/', '/map', '/entry/x', '/entries/y']}).filter(issue => issue.severity === 'error')).toEqual([])
    expect(site.lintVercelConfig(config, {files, routes: ['/missing']}).map(issue => issue.message)).toContain('/missing does not answer with /index.html or a page of its own (404 )')
  })
})

describe('precompressAssets: others', () => {
  test("others: 'error' names the files it would not compress and writes nothing", async () => {
    const dir = scratch('site24-others-')
    try {
      write(dir, {'assets/a.js': 'a'.repeat(100), 'assets/logo.png': 'png'})
      await expect(bundler.precompressAssets({dir: join(dir, 'assets'), others: 'error'})).rejects.toThrow(/1 files of .* are not compressed \(others: 'error'\): logo\.png/)
      expect(listFiles(dir)).toEqual(['assets/a.js', 'assets/logo.png'])
      const result = await bundler.precompressAssets({dir: join(dir, 'assets')})
      expect(result.files.map(file => file.path)).toEqual(['a.js'])
      expect(listFiles(dir)).toEqual(['assets-br/a.js', 'assets-identity/a.js', 'assets/logo.png'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('routePreload: public data, data checked at build time', () => {
  const bundle = {
    'assets/index-a.js': {type: 'chunk', fileName: 'assets/index-a.js', name: 'index', isEntry: true, isDynamicEntry: false, facadeModuleId: '/src/main.ts', imports: []},
    'assets/MapPage-b.js': {type: 'chunk', fileName: 'assets/MapPage-b.js', name: 'MapPage', isEntry: false, isDynamicEntry: true, facadeModuleId: '/src/MapPage.tsx', imports: []},
    'assets/surface-c.bin': {type: 'asset', fileName: 'assets/surface-c.bin'},
    'assets/lines-d.bin': {type: 'asset', fileName: 'assets/lines-d.bin'},
    'assets/under-e.bin': {type: 'asset', fileName: 'assets/under-e.bin'},
  }
  test('a route mixes emitted .bin assets, a path and a public pattern; a missing path and an unmatched pattern are reported', () => {
    const missing: string[] = []
    const rows = bundler.routePreloadTable(bundle, {routes: [
      {path: '/', chunks: ['MapPage'], data: [/^assets\/(surface|lines)-/, '/content/outline.json', {public: /^content\/search\.json$/}]},
      {path: '/about', data: ['/content/renamed.json', {public: /nothing/}, 'https://cdn.example/x.json']},
    ], publicFiles: ['content/outline.json', 'content/search.json'], onMissingData: message => missing.push(message)})
    expect(rows[0].data).toEqual(['/assets/surface-c.bin', '/assets/lines-d.bin', '/content/outline.json', '/content/search.json'])
    expect(missing).toEqual([
      'routePreload: route /about: data /content/renamed.json is neither an emitted asset nor a file of the public folder',
      'routePreload: route /about: no file of the public folder matches /nothing/',
    ])
  })
  test('the plugin reads Vite\'s public folder, warns by default and fails with checkData: error', () => {
    const dir = scratch('site24-preload-')
    try {
      write(dir, {'content/outline.json': '{}'})
      const run = (checkData?: 'warn' | 'error' | false) => {
        const plugin = bundler.routePreload({routes: [{path: '/', chunks: ['MapPage'], data: ['/content/outline.json', '/content/gone.json']}], checkData})
        plugin.configResolved({base: '/', publicDir: dir})
        const warned: string[] = [], emitted: string[] = []
        plugin.generateBundle.handler.call({emitFile: file => {emitted.push(file.source); return ''}, warn: message => warned.push(message),
          error: message => {throw new Error(message)}}, {}, bundle)
        return {warned, emitted}
      }
      const warned = run()
      expect(warned.warned).toEqual(['routePreload: route /: data /content/gone.json is neither an emitted asset nor a file of the public folder'])
      expect(JSON.parse(warned.emitted[0])[0].data).toEqual(['/content/outline.json', '/content/gone.json'])
      expect(() => run('error')).toThrow(/gone\.json/)
      expect(run(false).warned).toEqual([])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('measureFirstScreen: data apart', () => {
  test('data paths and patterns, the route\'s preloaded data; sized as sent; not in the total; a data budget', () => {
    const dir = scratch('site24-budget-')
    try {
      const stars = new Uint8Array(3000).map((_, i) => (i * 37) & 255)
      write(dir, {
        'index.html': '<!doctype html><script type="module" src="/assets/index-AbCdEf12.js"></script>',
        'assets/index-AbCdEf12.js': 'console.log(1)\n',
        'data/stars-AbCdEf12.bin': stars,
        'content/outline.json': JSON.stringify({names: Array.from({length: 200}, (_, i) => `place ${i}`)}),
        'assets-br/atlas-AbCdEf12.bin': brotliCompressSync(stars), 'assets-identity/atlas-AbCdEf12.bin': stars,
        '.vite/route-preload.json': JSON.stringify([{test: '^/$', route: '/', modules: [], styles: [], data: ['/assets/atlas-AbCdEf12.bin', 'https://cdn.example/x.bin']}]),
      })
      const report = site.measureFirstScreen(dir, {from: 'html', route: '/', data: [/^\/data\/stars-.*\.bin$/, '/content/outline.json'], budget: {total: 100_000, data: 1000}})
      const by = Object.fromEntries(report.data.map(file => [file.path, file]))
      expect(Object.keys(by)).toEqual(['/assets/atlas-AbCdEf12.bin', '/content/outline.json', '/data/stars-AbCdEf12.bin'])
      expect(by['/assets/atlas-AbCdEf12.bin'].sent).toBe('precompressed')
      expect(by['/data/stars-AbCdEf12.bin']).toEqual({path: '/data/stars-AbCdEf12.bin', raw: 3000, size: 3000, sent: 'raw'})
      expect(by['/content/outline.json'].sent).toBe('host')
      expect(by['/content/outline.json'].size).toBeLessThan(by['/content/outline.json'].raw)
      expect(report.total).toBe(report.files.reduce((sum, file) => sum + file.size, 0))
      expect(report.dataTotal).toBe(report.data.reduce((sum, file) => sum + file.size, 0))
      expect(report.issues.map(issue => issue.message)).toEqual([expect.stringMatching(/^first-screen data .* > budget 1\.0 KiB$/)])
      // 0.25.0: reported, not failed.
      expect(report.issues.map(issue => issue.severity)).toEqual(['warning'])
      expect(report.ok).toBe(true)
      expect(site.measureFirstScreen(dir, {from: 'html', data: [/nothing/]}).issues.map(issue => issue.message)).toEqual(['unmatched firstScreen.data: /nothing/'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('./data/bytes standalone', () => {
  test('one file without imports that decodes stored gzip like the entry', async () => {
    const file = join(root, pkg.exports['./data/bytes/standalone'].import)
    const code = readFileSync(file, 'utf8')
    expect(code).not.toMatch(/^\s*import[\s{*]|\bimport\s*\(/m)
    const standalone: typeof import('../../src/data/bytes') = await import(pathToFileURL(file).href)
    const text = 'standalone '.repeat(100)
    expect(new TextDecoder().decode(await standalone.decodeStoredBytes(gzipSync(text)))).toBe(text)
    expect(typeof standalone.fetchBytes).toBe('function')
    await expect(standalone.decodeStoredBytes(gzipSync(text), {maximumBytes: 10})).rejects.toThrow(/exceeds 10 bytes/)
  })
})

class Element extends EventTarget {
  clientWidth = 800; clientHeight = 600
  getBoundingClientRect() {return {left: 0, top: 0, width: 800, height: 600} as DOMRect}
  focus() {}
  setPointerCapture() {}
  hasPointerCapture() {return false}
}
const wheel = (target: EventTarget, deltaY: number, x: number, y: number, ctrlKey = false) => {
  const event = Object.assign(new Event('wheel', {cancelable: true}), {deltaY, deltaMode: 0, clientX: x, clientY: y, ctrlKey})
  target.dispatchEvent(event)
  return event.defaultPrevented
}
const pointer = (target: EventTarget, type: string, id: number, x: number, y: number) =>
  target.dispatchEvent(Object.assign(new Event(type), {pointerId: id, clientX: x, clientY: y, button: 0, isPrimary: id === 1, pointerType: 'touch'}))

describe('attachZoomGestures: wheel and pinch on any element', () => {
  test('the wheel zooms about the pointer through the page\'s callbacks; wheelWhen filters; settles once', async () => {
    let zoom = 2
    const calls: [number, number, number][] = [], active: boolean[] = []
    const element = new Element() as unknown as HTMLElement
    const detach = attachZoomGestures(element, {zoom: () => zoom, onZoom: (next, anchor) => {zoom = next; calls.push([next, anchor[0], anchor[1]])},
      onActive: on => active.push(on), wheelWhen: event => event.ctrlKey, wheel: {settleMs: 20}, limits: {min: 0, max: 2.5}})
    expect(wheel(element, -90, 100, 50)).toBe(false)
    expect(calls).toEqual([])
    expect(wheel(element, -90, 100, 50, true)).toBe(true)
    expect(calls).toEqual([[2.2, 100, 50]])
    wheel(element, -900, 10, 20, true)
    expect(zoom).toBe(2.5)
    expect(active).toEqual([true])
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(active).toEqual([true, false])
    detach()
    wheel(element, -90, 100, 50, true)
    expect(calls).toHaveLength(2)
  })
  test('two fingers pinch about their middle and pan as it moves', () => {
    let zoom = 1
    const pans: [number, number][] = [], anchors: number[][] = []
    const element = new Element() as unknown as HTMLElement
    const detach = attachZoomGestures(element, {zoom: () => zoom, onZoom: (next, anchor) => {zoom = next; anchors.push([...anchor])}, onPan: (dx, dy) => pans.push([dx, dy]), wheel: false})
    pointer(element, 'pointerdown', 1, 300, 300)
    pointer(element, 'pointerdown', 2, 500, 300)
    pointer(element, 'pointermove', 2, 700, 300)
    expect(zoom).toBeCloseTo(1 + Math.log2(400 / 200), 12)
    expect(anchors).toEqual([[400, 300]])
    expect(pans).toEqual([[100, 0]])
    pointer(element, 'pointerup', 2, 700, 300)
    pointer(element, 'pointerup', 1, 300, 300)
    detach()
  })
  test('keyboardNav and doubleTapZoom drive it too; what needs a projection throws', async () => {
    let zoom = 3
    const element = new Element() as unknown as HTMLElement
    const controller = elementZoomController(element, {zoom: () => zoom, onZoom: next => {zoom = next}, reducedMotion: () => true})
    controller.zoomBy(1)
    expect(zoom).toBe(4)
    expect(await controller.animateZoom(-2)).toBe(true)
    expect(zoom).toBe(2)
    expect(() => controller.model).toThrow(/camera model/)
    expect(() => controller.fit([0, 0, 1, 1])).toThrow(/camera model/)
    const detach = attachZoomGestures(element, {zoom: () => zoom, onZoom: next => {zoom = next}, wheel: false, pinch: false, reducedMotion: () => true,
      gestures: [keyboardNav({zoomStep: 0.5, settleMs: 0}), doubleTapZoom()]})
    element.dispatchEvent(Object.assign(new Event('keydown', {cancelable: true}), {key: '+'}))
    expect(zoom).toBe(2.5)
    detach()
  })
})

describe('listFiles', () => {
  test('relative paths with /, sorted; none for a missing folder', () => {
    const dir = scratch('site24-files-')
    try {
      write(dir, {'b.txt': '', 'a/c.txt': '', 'a/b/d.txt': ''})
      expect(listFiles(dir)).toEqual(['a/b/d.txt', 'a/c.txt', 'b.txt'])
      expect(listFiles(join(dir, 'missing'))).toEqual([])
      expect(site.listOutput(dir)).toEqual(['/a/b/d.txt', '/a/c.txt', '/b.txt'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('runSmoke: a static server, checks with init scripts, the canvas follows its host, texts keep clear', () => {
  const page = ({follows = true, labelAt = [300, 200], wide = false} = {}) => `<!doctype html><title>m</title><style>body{margin:0}
    #map{position:relative;width:100vw;height:80vh} canvas{width:100%;height:100%;display:block} .top{position:absolute;left:0;top:0;width:200px;height:60px}</style>
    <div id="map"><canvas></canvas><div class="top"></div></div>${wide ? '<div style="width:3000px;height:1px"></div>' : ''}
    <script>
      const host = document.getElementById('map'), canvas = host.querySelector('canvas'), context = canvas.getContext('2d')
      const draw = () => {
        const ratio = Math.min(2, devicePixelRatio), box = host.getBoundingClientRect()
        if (${follows} || !canvas.dataset.sized) { canvas.width = Math.round(box.width * ratio); canvas.height = Math.round(box.height * ratio); canvas.dataset.sized = '1' }
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.font = '14px sans-serif'; context.textBaseline = 'alphabetic'
        context.fillText('Altdorf', ${labelAt[0]}, ${labelAt[1]}); context.fillText('Nuln', ${labelAt[0]}, ${labelAt[1] + 40})
      }
      new ResizeObserver(draw).observe(host)
    </script>`
  test('good and bad pages, served by serveStatic with on-the-fly Brotli', async () => {
    const dir = scratch('site24-smoke-')
    try {
      write(dir, {'index.html': page(), 'good.html': page(), 'covered.html': page({labelAt: [20, 30]}), 'stuck.html': page({follows: false}), 'wide.html': page({wide: true})})
      const checks = [site.SMOKE_CHECKS.canvasText({within: '#map', keepOut: ['.top'], overlap: true}), site.SMOKE_CHECKS.noSideScroll()]
      const follows = site.SMOKE_CHECKS.canvasFollows({host: '#map', sizes: [[900, 700], [390, 844]]})
      const encodings: string[] = []
      const report = await site.runSmoke({dir, serve: 'static', serveOptions: {compress: 3}, timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 1000, height: 700}}, checks,
        routes: [{path: '/good', checks: [follows]}, {path: '/covered'}, {path: '/stuck', checks: [follows]}, {path: '/wide'}],
        onPage: () => {}})
      const by = Object.fromEntries(report.pages.map(each => [each.path, each.problems]))
      expect(by['/good']).toEqual([])
      expect(by['/covered']).toEqual([expect.stringMatching(/^canvas-text: \d+ of the last \d+ texts meet \.top \("Altdorf"/)])
      expect(by['/stuck']).toEqual([expect.stringMatching(/^canvas-follows: at 900x700: 1000x560 for 900x560 at 1x$/), expect.stringMatching(/^canvas-follows: at 390x844: /),
        expect.stringMatching(/^canvas-follows: shown again at 1000x760: /)])
      expect(by['/wide']).toEqual([expect.stringMatching(/^side-scroll: scrolls sideways by \d+px$/)])
      // The server compressed the page on the fly (the smoke run's server is closed by now: serve it again).
      const served = await site.serveStatic(dir, {compress: 3})
      try { encodings.push(String((await get(served.origin, '/good')).headers['content-encoding'])) } finally { await served.close() }
      expect(encodings).toEqual(['br'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
})
