import {describe, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliDecompressSync, gunzipSync, gzipSync} from 'node:zlib'

// 0.20.0 lib-tooling (docs/tooling-0200.md): orbcraft-phone-perf serves the precompressed layout and builds by their
// site.config or vercel.json (#157); ./perf times interactions with the step descriptions mapInteraction also takes
// (#163); every command answers --help (#176); binary assets compressed at build time and inflated by one loader, and
// precompression without an uncompressed fallback copy, with the upload reported (#169, #177). Needs `bun run build:lib`.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entry = (name: string) => import(pathToFileURL(join(root, pkg.exports[name].import)).href)
const site: typeof import('../../src/site') = await entry('./site')
const bundler: typeof import('../../src/bundler') = await entry('./bundler')
const steps: typeof import('../../src/perf/steps') = await entry('./perf/steps')
const bytes: typeof import('../../src/data/bytes') = await entry('./data/bytes')
const perf = await import(pathToFileURL(join(root, 'scripts', 'phone-perf.mjs')).href)

function scratch(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), body) }
}
const BODY = 'export const x = ' + JSON.stringify('orbcraft '.repeat(400)) + '\n'
const DATA = Uint8Array.from({length: 6000}, (_, i) => (i * 7) % 13)

describe('orbcraft-phone-perf serves precompressed builds (#157)', () => {
  test('--dist alone: the -br/-identity layout of precompressAssets', async () => {
    const dir = scratch('perf-layout-')
    try {
      write(join(dir, 'dist'), {'index.html': '<!doctype html><script type="module" src="/assets/index-abcdefgh.js"></script>', 'assets/index-abcdefgh.js': BODY})
      await bundler.precompressAssets({dir: join(dir, 'dist', 'assets')})
      expect(existsSync(join(dir, 'dist', 'assets'))).toBe(false)
      const served = await perf.serveBuild({dist: join(dir, 'dist')})
      try {
        expect(served.how).toBe('static')
        const br = await fetch(served.origin + '/assets/index-abcdefgh.js', {headers: {'accept-encoding': 'br'}, decompress: false})
        expect(br.status).toBe(200)
        expect(br.headers.get('content-encoding')).toBe('br')
        expect(brotliDecompressSync(Buffer.from(await br.arrayBuffer())).toString()).toBe(BODY)
        const plain = await fetch(served.origin + '/assets/index-abcdefgh.js', {headers: {'accept-encoding': 'identity'}, decompress: false})
        expect(plain.headers.get('content-encoding')).toBe(null)
        expect(await plain.text()).toBe(BODY)
        expect((await fetch(served.origin + '/assets/missing.js')).status).toBe(404)
      } finally { await served.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('--dist beside a site.config serves as the configuration says; beside a vercel.json, as it says; --serve forces', async () => {
    const dir = scratch('perf-site-')
    try {
      write(dir, {'site.config.mjs': 'export default {deploy: false, vercel: {precompressed: ["/assets"], spa: true}}\n',
        'dist/index.html': '<!doctype html><p>page</p>', 'dist/assets/index-abcdefgh.js': BODY})
      await site.precompressSite({...(await site.loadSiteConfig(join(dir, 'site.config.mjs')))})
      const served = await perf.serveBuild({dist: join(dir, 'dist')})
      try {
        expect([served.how, served.config]).toEqual(['site', 'site.config.mjs'])
        // The configuration's single-page fallback: a route answers with the page (the static server would too, but
        // with no-store; vercel rules say no-cache).
        const page = await fetch(served.origin + '/some/route')
        expect(page.headers.get('cache-control')).toBe('no-cache')
        expect((await fetch(served.origin + '/assets/index-abcdefgh.js', {headers: {'accept-encoding': 'br'}, decompress: false})).headers.get('content-encoding')).toBe('br')
      } finally { await served.close() }
      const bySite = await perf.serveBuild({site: join(dir, 'site.config.mjs')})
      await bySite.close()
      expect(bySite.dir).toBe(join(dir, 'dist'))
      rmSync(join(dir, 'site.config.mjs'))
      writeFileSync(join(dir, 'vercel.json'), JSON.stringify(site.vercelSiteConfig({precompressed: ['/assets']})))
      const byVercel = await perf.serveBuild({dist: join(dir, 'dist')})
      await byVercel.close()
      expect(byVercel.how).toBe('vercel')
      const forced = await perf.serveBuild({dist: join(dir, 'dist'), serve: 'static'})
      await forced.close()
      expect(forced.how).toBe('static')
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('loadSiteConfig and siteOutputDir are the ones orbcraft-site uses', async () => {
    const dir = scratch('perf-config-')
    try {
      write(dir, {'site.config.mjs': 'export default {vercel: {outputDirectory: "out"}}\n'})
      const config = await site.loadSiteConfig(join(dir, 'site.config.mjs'))
      expect([config.root, config.configFile, site.siteOutputDir(config)]).toEqual([dir, 'site.config.mjs', join(dir, 'out')])
      expect(site.findSiteConfig(dir)).toBe(join(dir, 'site.config.mjs'))
      await expect(site.loadSiteConfig(join(dir, 'none.mjs'))).rejects.toThrow(/no .*none\.mjs/)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('--help on every command (#176)', () => {
  const run = (script: string, args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', script), ...args], {encoding: 'utf8', cwd: root})
  test('usage on stdout and exit 0; an unknown flag: usage on stderr and exit 2', () => {
    for (const [script, name] of [['phone-perf.mjs', 'orbcraft-phone-perf'], ['site.mjs', 'orbcraft-site'], ['assets.mjs', 'orbcraft-assets'], ['itowns-compat.mjs', 'orbcraft-compat']]) {
      for (const flag of ['--help', '-h']) {
        const help = run(script, [flag])
        expect(help.status, `${script} ${flag}`).toBe(0)
        expect(help.stdout).toStartWith(`Usage: ${name}`)
      }
      const wrong = run(script, ['--no-such-flag'])
      expect(wrong.status, script).toBe(2)
      expect(wrong.stderr).toContain(`Usage: ${name}`)
    }
    const perfHelp = run('site.mjs', ['perf', '--help'])
    expect(perfHelp.stdout).toContain('orbcraft-site perf [--runs 5]')
    expect(perfHelp.stdout).not.toContain('orbcraft-site smoke')
  })
  test('parseArgs', () => {
    expect(perf.parseArgs(['--site'])).toEqual({site: true})
    expect(perf.parseArgs(['--site', '--runs', '3'])).toEqual({site: true, runs: '3'})
    expect(perf.parseArgs(['--dist=dist', '--interact', 'default'])).toEqual({dist: 'dist', interact: 'default'})
    expect(perf.parseArgs(['-h'])).toEqual({help: true})
    expect(() => perf.parseArgs(['--url', 'x', '--dist', 'd'])).toThrow('pass one of')
    expect(() => perf.parseArgs(['--url'])).toThrow('--url needs a value')
  })
})

describe('interaction steps (#163)', () => {
  const fakePage = () => {
    const calls: unknown[] = []
    const page: import('../../src/perf/steps').InteractionPage = {
      mouse: {move: async (x: number, y: number, o) => void calls.push(['move', x, y, o?.steps]), down: async () => void calls.push(['down']), up: async () => void calls.push(['up']),
        click: async (x: number, y: number) => void calls.push(['click', x, y]), wheel: async (dx, dy) => void calls.push(['wheel', dx, dy])},
      keyboard: {press: async key => void calls.push(['press', key])},
      locator: selector => ({first: () => ({selectOption: async value => void calls.push(['select', selector, value]), click: async () => void calls.push(['clickOn', selector]), boundingBox: async () => null})}),
      evaluate: async () => {throw new Error("Unexpected evaluate")}, waitForTimeout: async (ms: number) => void calls.push(['wait', ms]),
    }
    return {page, calls}
  }
  const box = {x: 10, y: 20, width: 200, height: 100}
  test('each kind drives the page at fractions of the box', async () => {
    const {page, calls} = fakePage()
    for (const step of [{kind: 'tap' as const, at: [0.25, 0.5]}, {kind: 'drag' as const, by: {dx: 30, dy: -10}, moves: 3}, {kind: 'wheel' as const, deltaY: -120, ticks: 2},
      {kind: 'select' as const, select: 'select.p', value: 'mollweide'}, {kind: 'press' as const, key: 'ArrowLeft'}, {kind: 'click' as const, selector: '.zoom-in'}, {kind: 'wait' as const, ms: 5}]) {
      await steps.runInteractionStep(page, step, {box})
    }
    expect(calls).toEqual([['click', 60, 70], ['move', 110, 70, undefined], ['down'], ['move', 140, 60, 3], ['up'], ['move', 110, 70, undefined], ['wheel', 0, -120], ['wheel', 0, -120],
      ['select', 'select.p', 'mollweide'], ['press', 'ArrowLeft'], ['clickOn', '.zoom-in'], ['wait', 5]])
  })
  test('names, a function step, a registered kind, an unknown kind', async () => {
    expect(steps.DEFAULT_INTERACTIONS.map(steps.interactionStepName)).toEqual(['tap 0.5,0.5', 'drag 120,40', 'wheel -400'])
    expect(steps.interactionStepName({kind: 'wheel', deltaY: -120, ticks: 3})).toBe('wheel -120×3')
    const {page, calls} = fakePage()
    await steps.runInteractionStep(page, {name: 'own', run: async (p, context) => { calls.push(['own', context.box.width]) }}, {box})
    steps.registerInteractionStep('pinch', async (p, step) => { calls.push(['pinch', step.scale]) })
    await steps.runInteractionStep(page, {kind: 'pinch', scale: 2}, {box})
    expect(calls).toEqual([['own', 200], ['pinch', 2]])
    expect(steps.interactionStepKinds()).toContain('pinch')
    await expect(Reflect.apply(steps.runInteractionStep, undefined, [page, {kind: 'nope'}, {box}])).rejects.toThrow(/Unknown interaction step nope \(known: tap, drag/)
  })
  test('spread and the medians over runs', () => {
    expect(steps.spread([])).toBe(null)
    expect(steps.spread([5, 1, 3, 2, 4, 100, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])).toEqual({p50: 10, p95: 19, max: 100})
    const timing = (p95: number, error?: string) => ({name: 'drag 1,1', inputs: 9, latency: {p50: 1, p95, max: p95 + 1}, frameGap: {p50: 16, p95: 17, max: 30}, frames: 10, blockingMs: 0, ms: 300, ...(error ? {error} : {})})
    expect(perf.interactionMedians([{interactions: [timing(10)]}, {interactions: [timing(30)]}, {interactions: [timing(20)]}, {interactions: [timing(99, 'boom')]}, {error: 'crashed'}]))
      .toEqual([{name: 'drag 1,1', runs: 4, failed: 1, inputs: 9, latencyP95: 20, latencyMax: 21, frameGapP95: 17, blockingMs: 0, error: 'boom'}])
  })
  test('budgets on interactions', () => {
    const row = {page: '/', preset: 'mobile', runs: 3, fcp: 1, lcp: 1, mark: null, markName: null, marked: 0, failed: 0, tbt: 0, kb: 1, scriptKb: 1, requests: 1,
      interactions: [{name: 'drag 120,40', runs: 3, failed: 0, inputs: 9, latencyP95: 80, latencyMax: 90, frameGapP95: 40, blockingMs: 10}, {name: 'wheel -400', runs: 3, failed: 3, inputs: null, latencyP95: null, latencyMax: null, frameGapP95: null, blockingMs: null, error: 'no visible canvas'}]}
    // 0.25.0: a step over its budget is a warning (an error with overBudget: 'error'); a step that failed is an error.
    expect(site.checkPerfBudgets([row], {interaction: 50, frameGap: 50}).map(issue => `${issue.severity} ${issue.message}`)).toEqual([
      'warning drag 120,40: latency p95 80ms > budget 50ms (mobile, median of 3)',
      'error wheel -400: failed in 3 of 3 runs (no visible canvas)',
    ])
    expect(site.checkPerfBudgets([row], {interaction: 50}, {overBudget: 'error'}).map(issue => issue.severity)).toEqual(['error', 'error'])
  })
  test('measurePages times steps from the input to the next frame; mapInteraction takes the same descriptions', async () => {
    const dir = scratch('perf-interact-')
    try {
      // A canvas whose drag handler is slow (≥ 80 ms a move) and whose wheel redraws at once.
      write(join(dir, 'dist'), {'index.html': `<!doctype html><body style="margin:0"><canvas width="400" height="300" style="width:400px;height:300px"></canvas><script>
        const c = document.querySelector('canvas'), g = c.getContext('2d'); let x = 0, down = false
        const draw = () => { g.fillStyle = '#123'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#fc0'; g.fillRect(x % 360, 100, 40, 40) }
        draw(); performance.mark('map-drawn')
        c.addEventListener('pointerdown', () => { down = true }); addEventListener('pointerup', () => { down = false })
        c.addEventListener('pointermove', () => { if (!down) return; const until = performance.now() + 80; while (performance.now() < until); x += 5; draw() })
        c.addEventListener('wheel', () => { x += 50; draw() })
      </script>`})
      const served = await perf.serveBuild({dist: join(dir, 'dist'), serve: 'static'})
      const browser = await perf.launchBrowser()
      try {
        const [row] = await perf.measurePages({origin: served.origin, pages: ['/'], runs: 1, preset: 'none', settleMs: 50, browser,
          interactions: {steps: [{kind: 'drag' as const, by: {dx: 100, dy: 0}, moves: 5}, {kind: 'wheel' as const, deltaY: -100}, {kind: 'tap' as const, at: [0.5, 0.5]}], settleMs: 100}})
        const by = Object.fromEntries(row.interactions.map((step: {name: string}) => [step.name, step]))
        expect(Object.keys(by)).toEqual(['drag 100,0', 'wheel -100', 'tap 0.5,0.5'])
        expect(by['drag 100,0'].failed).toBe(0)
        expect(by['drag 100,0'].inputs).toBeGreaterThanOrEqual(5)
        expect(by['drag 100,0'].latencyP95).toBeGreaterThanOrEqual(80)
        // Headless Chromium paints the next frame at its own pace (tens of ms after an idle spell): only less than the drag.
        expect(by['wheel -100'].latencyP95).toBeLessThan(by['drag 100,0'].latencyP95)
        expect(by['tap 0.5,0.5'].inputs).toBeGreaterThanOrEqual(3)
        const missing = await perf.measurePages({origin: served.origin, pages: ['/'], runs: 1, preset: 'none', settleMs: 0, browser, interactions: {map: 'svg.none'}})
        expect(missing[0].interactions).toEqual([expect.objectContaining({name: 'map', failed: 1, error: 'no visible svg.none'})])
        const check = site.mapInteraction({drag: false, wheel: false, settleMs: 100, steps: [{kind: 'wheel', deltaY: -100}, {kind: 'press', key: 'Shift'}]})
        const report = await site.runSmoke({origin: served.origin, timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 800, height: 600}}, routes: [{path: '/', checks: [check]}]})
        expect(report.pages[0].problems).toEqual(['map-interaction: press Shift did not change the map'])
      } finally { await perf.closeBrowser(browser); await served.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
})

describe('binary assets compressed end to end (#169, #177)', () => {
  test('precompressAssets with a gzip fallback: no uncompressed copy, the upload reported, served and linted', async () => {
    const dir = scratch('bin-fallback-')
    try {
      write(join(dir, 'dist'), {'index.html': '<!doctype html>', 'assets/index-abcdefgh.js': BODY, 'assets/land-abcdefgh.bin': DATA})
      const extensions = [...bundler.PRECOMPRESS_EXTENSIONS, 'bin']
      const result = await bundler.precompressAssets({dir: join(dir, 'dist', 'assets'), extensions, gzipFallback: ['bin']})
      const bin = result.files.find(file => file.path.endsWith('.bin')), js = result.files.find(file => file.path.endsWith('.js'))
      expect([bin!.fallbackEncoding, js!.fallbackEncoding, js!.fallback]).toEqual(['gzip', null, Buffer.byteLength(BODY)])
      expect(bin!.fallback).toBeLessThan(DATA.length / 4)
      expect(result.upload).toBe(bin!.brotli + bin!.fallback + js!.brotli + js!.fallback)
      expect(gunzipSync(readFileSync(join(dir, 'dist', 'assets-identity', 'land-abcdefgh.bin'))).equals(Buffer.from(DATA))).toBe(true)
      const upload = site.uploadSize(join(dir, 'dist'))
      expect(upload.bytes).toBe(result.upload + '<!doctype html>'.length)
      expect(Object.keys(upload.byFolder).sort()).toEqual(['/', '/assets-br', '/assets-identity'])
      await expect(bundler.precompressAssets({dir: join(dir, 'dist', 'assets-br'), out: 'sibling', gzipFallback: ['bin']})).rejects.toThrow(/sibling/)

      const config = site.vercelSiteConfig({precompressed: ['/assets'], extensions, gzipFallback: ['bin']})
      const plain = {'accept-encoding': 'gzip, deflate'}, br = {'accept-encoding': 'gzip, br'}
      const exists = (path: string) => existsSync(join(dir, 'dist', path.slice(1)))
      expect(site.routeVercel(config, {path: '/assets/land-abcdefgh.bin', headers: plain}, exists)).toMatchObject({file: '/assets-identity/land-abcdefgh.bin', headers: {'content-encoding': 'gzip'}})
      expect(site.routeVercel(config, {path: '/assets/land-abcdefgh.bin', headers: br}, exists)).toMatchObject({file: '/assets-br/land-abcdefgh.bin', headers: {'content-encoding': 'br'}})
      expect(site.routeVercel(config, {path: '/assets/index-abcdefgh.js', headers: plain}, exists).headers['content-encoding']).toBe(undefined!)
      const built = ['/index.html', '/assets-br/index-abcdefgh.js', '/assets-identity/index-abcdefgh.js', '/assets-br/land-abcdefgh.bin', '/assets-identity/land-abcdefgh.bin']
      const head = (path: string) => readFileSync(join(dir, 'dist', path.slice(1))).subarray(0, 2)
      expect(site.lintVercelConfig(config, {files: built, head})).toEqual([])
      // The rules without the fallback, over the gzip copy; and the rules with it, over a plain copy.
      const without = site.vercelSiteConfig({precompressed: ['/assets'], extensions})
      expect(site.lintVercelConfig(without, {files: built, head}).map(issue => issue.message)).toEqual([expect.stringContaining('stored gzip-compressed in /assets-identity, but sent without Content-Encoding')])
      const plainHead = (path: string) => path.endsWith('.bin') ? Uint8Array.of(1, 2) : head(path)
      expect(site.lintVercelConfig(config, {files: built, head: plainHead}).map(issue => issue.message)).toEqual([expect.stringContaining('sent with Content-Encoding: gzip from /assets-identity, but not stored gzip-compressed')])

      // Served by serveVercel as the rules say: a client without Brotli gets gzip it can read.
      const served = await site.serveVercel({dir: join(dir, 'dist'), config})
      try {
        const answer = await fetch(served.origin + '/assets/land-abcdefgh.bin', {headers: plain})
        expect(new Uint8Array(await answer.arrayBuffer())).toEqual(DATA)
      } finally { await served.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('storeCompressed stores matching assets gzip; fetchBytes reads stored and plain alike', async () => {
    const plugin = bundler.storeCompressed()
    const noise = Uint8Array.from({length: 4000}, () => Math.random() * 256 | 0)
    const already = gzipSync(DATA)
    const bundle = {a: {type: 'asset' as const, fileName: 'assets/a.bin', source: DATA}, b: {type: 'asset' as const, fileName: 'assets/noise.bin', source: noise},
      c: {type: 'asset' as const, fileName: 'assets/z.bin', source: already}, d: {type: 'asset' as const, fileName: 'assets/x.json', source: '{}'}, e: {type: 'chunk' as const, fileName: 'a.js'}}
    plugin.generateBundle({}, bundle)
    expect(plugin.files.map(file => [file.fileName, file.compressed, file.reason ?? ''])).toEqual([
      ['assets/a.bin', true, ''], ['assets/noise.bin', false, 'saves less than 2%'], ['assets/z.bin', false, 'already gzip']])
    expect(bytes.isGzip(bundle.a.source)).toBe(true)
    expect(bundle.b.source).toBe(noise)
    expect(await bytes.decodeStoredBytes(bundle.a.source)).toEqual(DATA)
    expect(await bytes.decodeStoredBytes(DATA)).toBe(DATA)
    expect(await bytes.decodeStoredBytes(bundle.a.source, {encoding: 'none'})).toBe(bundle.a.source)
    await expect(bytes.decodeStoredBytes(DATA, {encoding: 'gzip'})).rejects.toThrow('not gzip')
    const respond = (body: BodyInit | null | undefined) => async () => new Response(body)
    expect(await bytes.fetchBytes('x', {fetch: respond(bundle.a.source)})).toEqual(DATA)
    expect(await bytes.fetchBytes('x', {fetch: respond(DATA)})).toEqual(DATA)
    await expect(bytes.fetchBytes('x', {fetch: async () => new Response('', {status: 404})})).rejects.toThrow('fetchBytes: x: 404')
    bytes.registerStoredDecoder({name: 'test', test: b => b[0] === 0xee, decode: async b => b.subarray(1)})
    expect([bytes.storedEncoding(Uint8Array.of(0xee, 5)), bytes.storedEncoding(DATA)]).toEqual(['test', null])
    expect(await bytes.decodeStoredBytes(Uint8Array.of(0xee, 5))).toEqual(Uint8Array.of(5))
    expect(bundler.compressStored(DATA).length).toBe(bundle.a.source.length)
  })
})
