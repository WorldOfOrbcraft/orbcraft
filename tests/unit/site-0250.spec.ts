import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliDecompressSync, crc32, deflateSync} from 'node:zlib'
import {checkPerfBudgets} from '../../src/site/perf'

// 0.25.0 lib-sitekit (docs/sitekit-0250.md): screenshot baselines in runSmoke (a PNG reader, a pixel comparison under
// a tolerance), stages of the site's own in the phone measurement and in interaction steps, on-the-fly compression in
// orbcraft-phone-perf, and a precompress command that needs no configuration. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const site: typeof import('../../src/site') = await import(pathToFileURL(join(root, pkg.exports['./site'].import)).href)
const steps: typeof import('../../src/perf/steps') = await import(pathToFileURL(join(root, pkg.exports['./perf/steps'].import)).href)
const perf = await import(pathToFileURL(join(root, 'scripts', 'phone-perf.mjs')).href)

function scratch(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), body) }
}
/** A PNG of the test's own, with a chosen colour type, bit depth and row filter (the library writes RGBA with Sub only). */
function pngOf(width: number, height: number, type: number, depth: number, filter: number, samples: (x: number, y: number) => number[], extra: [string, Uint8Array][] = []) {
  const chunk = (tag: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length); out.write(tag, 4, 'ascii'); Buffer.from(data).copy(out, 8)
    out.writeUInt32BE(crc32(out.subarray(4, out.length - 4)), out.length - 4)
    return out
  }
  const channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[type]!, step = channels * depth / 8, stride = width * step
  const plain = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) samples(x, y).forEach((value, c) => {
    if (depth === 16) { plain[y * stride + x * step + c * 2] = value; plain[y * stride + x * step + c * 2 + 1] = 0x5a } else plain[y * stride + x * step + c] = value
  })
  const rows = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    rows[y * (stride + 1)] = filter
    for (let i = 0; i < stride; i++) {
      const value = plain[y * stride + i], left = i >= step ? plain[y * stride + i - step] : 0, up = y ? plain[(y - 1) * stride + i] : 0
      const corner = i >= step && y ? plain[(y - 1) * stride + i - step] : 0
      const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner)
      const predicted = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
      rows[y * (stride + 1) + 1 + i] = (value - predicted) & 255
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = depth; head[9] = type
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra.map(([tag, data]) => chunk(tag, data)), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())])
}
const gradient = (width: number, height: number) => {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([x * 9 & 255, y * 13 & 255, (x * y) & 255, 255], (y * width + x) * 4)
  return {width, height, data}
}

describe('decodePng: what browsers and the library write', () => {
  test('RGBA from the library writer round-trips', () => {
    const image = gradient(23, 17)
    const back = site.decodePng(site.encodePng(image))
    expect(back.width).toBe(23); expect(back.height).toBe(17)
    expect(Buffer.from(back.data).equals(Buffer.from(image.data))).toBe(true)
  })
  test('every row filter, grey, grey-alpha, RGB, palette with tRNS, 16 bits', () => {
    const colour = (x: number, y: number) => [(x * 37 + y * 11) & 255, (x * 5 + y * 91) & 255, (x ^ y) * 17 & 255]
    for (const filter of [0, 1, 2, 3, 4]) {
      const rgb = site.decodePng(pngOf(9, 7, 2, 8, filter, colour))
      for (const [x, y] of [[0, 0], [8, 6], [3, 4]]) expect([...rgb.data.subarray((y * 9 + x) * 4, (y * 9 + x) * 4 + 4)]).toEqual([...colour(x, y), 255])
    }
    const grey = site.decodePng(pngOf(4, 3, 0, 8, 4, (x, y) => [x * 60 + y]))
    expect([...grey.data.subarray(4 * 5, 4 * 6)]).toEqual([61, 61, 61, 255])
    const greyAlpha = site.decodePng(pngOf(4, 3, 4, 8, 3, (x, y) => [x * 60, y * 100]))
    expect([...greyAlpha.data.subarray(4 * 6, 4 * 7)]).toEqual([120, 120, 120, 100])
    const palette = site.decodePng(pngOf(3, 2, 3, 8, 2, x => [x], [['PLTE', new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90])], ['tRNS', new Uint8Array([0, 128])]]))
    expect([...palette.data]).toEqual([10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 255, 10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 255])
    const wide = site.decodePng(pngOf(5, 4, 6, 16, 4, (x, y) => [x * 40, y * 50, 7, 200]))
    expect([...wide.data.subarray((2 * 5 + 3) * 4, (2 * 5 + 3) * 4 + 4)]).toEqual([120, 100, 7, 200])
  })
  test('refuses what it does not read', () => {
    expect(() => site.decodePng(new Uint8Array([1, 2, 3]))).toThrow('not a PNG')
    const interlaced = pngOf(2, 2, 2, 8, 0, () => [1, 2, 3])
    interlaced[8 + 8 + 12] = 1
    interlaced.writeUInt32BE(crc32(interlaced.subarray(12, 29)), 29)
    expect(() => site.decodePng(interlaced)).toThrow('interlaced')
  })
})

describe('compareImages and compareWithBaseline', () => {
  test('a tolerance per channel, a share of pixels, sizes; inputs unchanged', () => {
    const a = gradient(20, 10), b = {...a, data: a.data.slice()}
    // 1 pixel far off, 3 pixels slightly off.
    b.data[0] = 255 - b.data[0]
    for (const i of [5, 6, 7]) b.data[i * 4 + 1] = Math.min(255, b.data[i * 4 + 1] + 10)
    const copy = a.data.slice()
    const loose = site.compareImages(b, a, {threshold: 24, maxRatio: 0.01})
    expect(loose).toMatchObject({ok: true, sameSize: true, pixels: 1, ratio: 1 / 200})
    expect(loose.maxDelta).toBe(255)
    expect(site.compareImages(b, a, {threshold: 5, maxRatio: 0.01})).toMatchObject({ok: false, pixels: 4})
    expect(site.compareImages(b, a, {threshold: 24, maxRatio: 0})).toMatchObject({ok: false, pixels: 1})
    expect(site.compareImages(gradient(20, 11), a)).toMatchObject({ok: false, sameSize: false, ratio: 1})
    expect(Buffer.from(a.data).equals(Buffer.from(copy))).toBe(true)
    expect(() => site.compareImages(a, a, {threshold: 300})).toThrow(RangeError)
  })
  test('created, match, differs (with a picture), updated, size, missing', () => {
    const dir = scratch('site25-baseline-')
    try {
      const a = site.encodePng(gradient(30, 20)), changed = gradient(30, 20)
      for (let i = 0; i < 60; i++) changed.data[i * 4] = 255 - changed.data[i * 4]
      const b = site.encodePng(changed), path = join(dir, 'base', 'desktop-home.png'), diffPath = join(dir, 'diff', 'desktop-home.png')
      expect(site.compareWithBaseline(a, path).status).toBe('created')
      expect(existsSync(path)).toBe(true)
      expect(site.compareWithBaseline(a, path)).toMatchObject({status: 'match', diff: {pixels: 0}})
      const differs = site.compareWithBaseline(b, path, {diffPath})
      expect(differs).toMatchObject({status: 'differs', diffPath, diff: {ok: false, sameSize: true}})
      expect(site.baselineProblem(differs)).toMatch(/^\d+\.\d% of the pixels differ from .*desktop-home\.png \(more than 0\.20% by over 24 levels; at most \d+\), see /)
      const picture = site.decodePng(readFileSync(diffPath))
      expect([...picture.data.subarray(0, 4)]).toEqual([230, 30, 40, 255])
      expect(site.compareWithBaseline(b, path, {update: true}).status).toBe('updated')
      expect(site.compareWithBaseline(b, path).status).toBe('match')
      const size = site.compareWithBaseline(site.encodePng(gradient(31, 20)), path)
      expect(site.baselineProblem(size)).toMatch(/^the screenshot is 31x20, not the size of /)
      expect(site.baselineProblem(site.compareWithBaseline(a, join(dir, 'none.png'), {update: false}))).toMatch(/^no baseline /)
      expect(existsSync(join(dir, 'none.png'))).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('perf stages and step stages', () => {
  test('a stage reached in some runs warns, never reached is an error; no limit is checked', () => {
    const row = {page: '/', preset: 'mobile', runs: 3, failed: 0, fcp: 1, lcp: 1, mark: 1, markName: 'map-drawn', marked: 3, tbt: 0, kb: 1, scriptKb: 1, requests: 1,
      stages: {'close-up': {ms: 900, reached: 2}, 'never': {ms: null, reached: 0}, 'fine': {ms: 10, reached: 3}}}
    expect(checkPerfBudgets([row], undefined).map(issue => `${issue.severity} ${issue.message}`)).toEqual(['warning stage close-up reached in 2 of 3 runs', 'error stage never reached in 0 of 3 runs'])
  })
  test('stageMedians and interactionMedians (untilMs)', () => {
    const samples = [{stages: {a: 10, b: null}, interactions: [{name: 'zoom', untilMs: 300}]}, {stages: {a: 30, b: null}, interactions: [{name: 'zoom', untilMs: 100}]}, {error: 'crashed'}]
    expect(perf.stageMedians(samples, [{name: 'a'}, {name: 'b'}])).toEqual({a: {ms: 10, reached: 2}, b: {ms: null, reached: 0}})
    expect(perf.interactionMedians(samples)[0]).toMatchObject({name: 'zoom', untilMs: 100})
  })
  test('--stages and --compress arguments', async () => {
    expect(perf.parseArgs(['--dist', 'dist', '--compress'])).toMatchObject({compress: true})
    expect(perf.parseArgs(['--dist', 'dist', '--compress', '11', '--stages', '[]'])).toMatchObject({compress: '11', stages: '[]'})
    expect(perf.compressArg(true)).toBe(3)
    expect(perf.compressArg('11')).toBe(11)
    expect(() => perf.compressArg('12')).toThrow('a Brotli quality')
    expect(await perf.stagesArg('[{"name":"close","until":{"selector":".x"}}]')).toEqual([{name: 'close', until: {selector: '.x'}}])
    await expect(perf.stagesArg('[{"name":"close"}]')).rejects.toThrow('needs a name and until')
    expect(steps.stageUntilName('map-drawn')).toBe('mark map-drawn')
    expect(steps.stageUntilName({resource: '/detail/'})).toBe('resource /detail/')
    // Git Bash's rewrite of `/,/names` (teyvat #6) is undone.
    expect(perf.pagePaths('C:/Program Files/Git/,/names', {EXEPATH: 'C:\\Program Files\\Git\\bin'})).toEqual(['/', '/names'])
  })
  test('in a browser: page stages from the navigation and from a mark, a step whose timing runs to its stage', async () => {
    const dir = scratch('site25-stages-')
    const browser = await perf.launchBrowser()
    try {
      write(dir, {'index.html': `<!doctype html><title>s</title><canvas width="300" height="200" style="width:300px;height:200px"></canvas><div id="detail" hidden>close</div>
        <script>
          setTimeout(() => performance.mark('map-drawn'), 50)
          setTimeout(() => performance.mark('labels-drawn'), 250)
          setTimeout(() => fetch('/data/detail.json').then(response => response.json()), 120)
          document.querySelector('canvas').addEventListener('wheel', () => setTimeout(() => { document.getElementById('detail').hidden = false }, 200))
        </script>`, 'data/detail.json': '{"ok":true}'})
      const served = await site.serveStatic(dir)
      try {
        const rows = await perf.measurePages({origin: served.origin, pages: ['/'], runs: 2, settleMs: 0, timeoutMs: 20000, preset: 'none', browser,
          stages: [{name: 'labels', until: 'labels-drawn'}, {name: 'labels-after-map', from: 'map-drawn', until: {mark: 'labels-drawn'}},
            {name: 'detail-data', until: [{selector: '#missing'}, {resource: '/data/detail.json'}]}, {name: 'never', until: 'not-set', timeoutMs: 300}],
          interactions: {map: 'canvas', settleMs: 0, steps: [{kind: 'wheel', deltaY: -100, until: {selector: '#detail'}}, {kind: 'tap', until: 'not-set', untilTimeoutMs: 200}]}})
        const row = rows[0]
        expect(row.stages.labels.reached).toBe(2)
        expect(row.stages.labels.ms).toBeGreaterThanOrEqual(240)
        expect(row.stages['labels-after-map'].ms).toBeGreaterThanOrEqual(150)
        expect(row.stages['labels-after-map'].ms).toBeLessThan(row.stages.labels.ms)
        expect(row.stages['detail-data'].reached).toBe(2)
        expect(row.stages.never).toEqual({ms: null, reached: 0})
        expect(row.samples[0].stages.never).toBeNull()
        const [wheel, tap] = row.interactions
        expect(wheel.untilMs).toBeGreaterThanOrEqual(150)
        expect(wheel.failed).toBe(0)
        expect(tap.failed).toBe(2)
        expect(tap.error).toMatch(/until not reached within 200 ms/)
      } finally { await served.close() }
    } finally {
      await perf.closeBrowser(browser)
      rmSync(dir, {recursive: true, force: true})
    }
  }, 120000)
})

describe('runSmoke baselines', () => {
  const page = (colour: string, extra = '') => `<!doctype html><title>b</title><style>body{margin:0;background:#fff}</style>
    <canvas width="400" height="300" style="display:block;width:400px;height:300px"></canvas><div class="clock">${extra}</div><script>
      const c = document.querySelector('canvas').getContext('2d')
      for (let i = 0; i < 20; i++) { c.fillStyle = 'hsl(' + i * 18 + ',70%,50%)'; c.fillRect(i * 20, 0, 20, 300) }
      c.fillStyle = '${colour}'; c.fillRect(100, 100, 120, 80)
      performance.mark('map-drawn')
    </script>`
  test('created, then match, differs with a picture, masks and per-route opt-out; update replaces', async () => {
    const dir = scratch('site25-smoke-')
    try {
      write(join(dir, 'dist'), {'index.html': page('#000'), 'other.html': page('#000', 'first')})
      const baseline = {dir: join(dir, 'baseline'), mask: ['.clock']}
      const run = (extra: Record<string, unknown> = {}) => site.runSmoke({dir: join(dir, 'dist'), serve: 'static', timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 500, height: 400}},
        routes: [{path: '/', mark: 'map-drawn'}, {path: '/other', mark: 'map-drawn'}], baseline, ...extra})
      const first = await run()
      expect(first.ok).toBe(true)
      expect(first.baselines).toEqual({match: [], differs: [], size: [], created: ['desktop /', 'desktop /other'], updated: []})
      expect(readdirSync(baseline.dir).sort()).toEqual(['desktop-home.png', 'desktop-other.png'])
      // The clock is masked: a new text there is not a difference; the drawn rectangle is.
      write(join(dir, 'dist'), {'index.html': page('#0a0'), 'other.html': page('#000', 'second, longer text')})
      const second = await run()
      expect(second.baselines!.match).toEqual(['desktop /other'])
      expect(second.baselines!.differs).toEqual(['desktop /'])
      expect(second.problems).toEqual([expect.stringMatching(/^desktop \/: baseline: \d+\.\d+% of the pixels differ from .*desktop-home\.png .*, see .*diff[\\/]desktop-home\.png$/)])
      expect(existsSync(join(baseline.dir, 'diff', 'desktop-home.png'))).toBe(true)
      // Screenshots at the ready point share the baseline's shot.
      const shots = join(dir, 'shots')
      const optOut = await site.runSmoke({dir: join(dir, 'dist'), serve: 'static', timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 500, height: 400}}, baseline,
        screenshots: shots, screenshotAt: 'ready', routes: [{path: '/', mark: 'map-drawn', baseline: false}, {path: '/other', mark: 'map-drawn', baseline: {threshold: 0, maxRatio: 0}}]})
      expect(optOut.ok).toBe(true)
      expect(optOut.pages.map(each => each.baseline?.status ?? 'none')).toEqual(['none', 'match'])
      expect(readdirSync(shots).sort()).toEqual(['desktop-home.png', 'desktop-other.png'])
      const updated = await run({baseline: {...baseline, update: true}})
      expect(updated.ok).toBe(true)
      expect(updated.baselines!.updated).toEqual(['desktop /', 'desktop /other'])
      expect((await run()).baselines!.match.length).toBe(2)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
})

describe('orbcraft-site precompress --dir (no configuration)', () => {
  test('one folder, the extensions given, others refused', () => {
    const dir = scratch('site25-precompress-')
    try {
      const script = 'export const x = "' + 'solar '.repeat(500) + '"\n'
      write(dir, {'dist/assets/a-AbCdEf12.js': script, 'dist/assets/b-AbCdEf12.css': 'body{}'.repeat(200), 'dist/index.html': '<!doctype html>'})
      const cli = (...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts', 'site.mjs'), ...args], {cwd: dir, encoding: 'utf8'})
      const done = cli('precompress', '--dir', 'dist/assets', '--extensions', 'js,css', '--others', 'error')
      expect(done.status).toBe(0)
      expect(done.stdout).toMatch(/^dist\/assets: 2 files, /)
      expect(brotliDecompressSync(readFileSync(join(dir, 'dist', 'assets-br', 'a-AbCdEf12.js'))).toString()).toBe(script)
      expect(readFileSync(join(dir, 'dist', 'assets-identity', 'a-AbCdEf12.js'), 'utf8')).toBe(script)
      expect(existsSync(join(dir, 'dist', 'assets'))).toBe(false)
      write(dir, {'dist/more/a.js': script, 'dist/more/logo.png': 'png'})
      const refused = cli('precompress', '--dir', 'dist/more', '--extensions', 'js', '--others', 'error')
      expect(refused.status).toBe(1)
      expect(refused.stderr).toMatch(/1 files of .* are not compressed \(others: 'error'\): logo\.png/)
      expect(cli('precompress', '--dir', 'dist/more', '--others', 'maybe').stderr).toMatch(/--others maybe is not keep or error/)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})
