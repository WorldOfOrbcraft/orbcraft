import {describe, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliDecompressSync} from 'node:zlib'

// 0.17.0 lib-sitekit (docs/sitekit-0170.md): ./site, the scripts twenty sites wrote each — vercel.json, .vercelignore,
// precompression with the extensions the routes serve (#105), a server that follows vercel.json, the smoke test,
// the licensing record, content guards — and orbcraft-site. Needs `bun run build:lib` (dist), as the other tests.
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
// A built site: hashed assets (a script, a stylesheet, a .bin region file), unhashed content, data, the page.
const script = readFileSync(join(root, pkg.exports['.'].import), 'utf8')
const BUILD = {
  'index.html': '<!doctype html><title>t</title><script type="module" src="/assets/index-AbCdEf12.js"></script>',
  'assets/index-AbCdEf12.js': script,
  'assets/index-XyZ12345.css': 'body{margin:0}'.repeat(80),
  'assets/territory-Dv3X1ga8.bin': Buffer.from(Array.from({length: 40000}, (_, i) => (i * 7) % 13)),
  'assets/logo-Qw3rTy12.png': '\x89PNG not text',
  'content/manifest.json': JSON.stringify({chunks: Array.from({length: 200}, (_, i) => `c${i}`)}),
  'data/points.json': '[1,2,3]',
  'favicon.svg': '<svg/>',
}
const brotli = {'accept-encoding': 'gzip, deflate, br, zstd'}, plain = {'accept-encoding': 'gzip'}

describe('vercel.json sources, read as Vercel reads them', () => {
  test('named, unnamed, repeated and lookahead groups', () => {
    expect(site.matchVercelSource('/assets/:file(.+\\.(?:js|css))', '/assets/a/b-1.js')).toEqual({file: 'a/b-1.js'})
    expect(site.matchVercelSource('/assets/:file(.+\\.(?:js|css))', '/assets/a.png')).toBe(null)
    expect(site.matchVercelSource('/entries/:id', '/entries/waterdeep')).toEqual({id: 'waterdeep'})
    expect(site.matchVercelSource('/entries/:id', '/entries/a/b')).toBe(null)
    expect(site.matchVercelSource('/(en|zh)/(.*)', '/zh/entries/x')).toEqual({0: 'zh', 1: 'entries/x'})
    expect(site.matchVercelSource('/docs/:path*', '/docs')).toEqual({path: ''})
    expect(site.matchVercelSource('/docs/:path*', '/docs/a/b')).toEqual({path: 'a/b'})
    expect(site.matchVercelSource('/((?!assets/|data/).*)', '/assets/x.js')).toBe(null)
    expect(site.matchVercelSource('/((?!assets/|data/).*)', '/entries/x')).toEqual({0: 'entries/x'})
    expect(site.matchVercelSource('/about', '/About/')).toEqual({})
    expect(() => site.compileVercelSource('/a/(b')).toThrow(/unbalanced/)
  })
  test('routeVercel: files first, then the first rewrite whose conditions hold; headers of every rule', () => {
    const config = site.vercelSiteConfig({extensions: ['js', 'css', 'bin']})
    const files = new Set(['/index.html', '/assets-br/index-AbCdEf12.js', '/assets-identity/index-AbCdEf12.js', '/assets/logo-Qw3rTy12.png'])
    const exists = (path: string) => files.has(path)
    const br = site.routeVercel(config, {path: '/assets/index-AbCdEf12.js', headers: brotli}, exists)
    expect(br).toMatchObject({status: 200, file: '/assets-br/index-AbCdEf12.js'})
    expect(br.headers).toMatchObject({'content-encoding': 'br', vary: 'Accept-Encoding', 'cache-control': site.IMMUTABLE})
    const identity = site.routeVercel(config, {path: '/assets/index-AbCdEf12.js', headers: {'accept-encoding': 'gzip, br;q=0'}}, exists)
    expect(identity).toMatchObject({status: 200, file: '/assets-identity/index-AbCdEf12.js'})
    expect(identity.headers['content-encoding']).toBeUndefined()
    expect(site.routeVercel(config, {path: '/assets/logo-Qw3rTy12.png', headers: brotli}, exists)).toMatchObject({status: 200, file: '/assets/logo-Qw3rTy12.png'})
    const page = site.routeVercel(config, {path: '/entries/x', headers: brotli}, exists)
    expect(page).toMatchObject({status: 200, file: '/index.html'})
    expect(page.headers['cache-control']).toBe('no-cache')
    // A missing data file is a 404, not the page.
    expect(site.routeVercel(config, {path: '/data/missing.json', headers: brotli}, exists)).toMatchObject({status: 404, file: null})
    const redirect = site.routeVercel({redirects: [{source: '/old/:id', destination: '/entries/:id'}]}, {path: '/old/7'}, exists)
    expect(redirect).toMatchObject({status: 308, location: '/entries/7'})
  })
})

describe('vercelSiteConfig and lintVercelConfig', () => {
  test('the generated config passes its own lint on a precompressed build, .bin included (#105)', async () => {
    const dir = scratch('site-lint-')
    try {
      write(join(dir, 'dist'), BUILD)
      const config = {root: dir, vercel: {buildCommand: 'bun run build && orbcraft-site precompress', precompressed: ['/assets', {path: '/content', hashed: false}]}, routes: ['/', '/entries/x?lang=en']}
      const results = await site.precompressSite(config)
      expect(results.map(r => [r.path, r.result!.files.map(f => f.path)])).toEqual([
        ['/assets', ['index-AbCdEf12.js', 'index-XyZ12345.css', 'territory-Dv3X1ga8.bin']],
        ['/content', ['manifest.json']],
      ])
      const bin = results[0].result!.files.find(file => file.path.endsWith('.bin'))
      expect(bin!.brotli).toBeLessThan(bin!.bytes / 10)
      const vercel = site.siteVercelConfig(config)!
      const files = site.listOutput(join(dir, 'dist'))
      expect(site.lintVercelConfig(vercel, {files, routes: config.routes})).toEqual([])
      // Content is not hashed: no-cache, not immutable.
      expect(site.routeVercel(vercel, {path: '/content/manifest.json', headers: brotli}, (path: string) => files.includes(path)).headers)
        .toMatchObject({'cache-control': 'no-cache', 'content-encoding': 'br'})
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('each mistake the sites made is reported', async () => {
    const dir = scratch('site-lint-bad-')
    try {
      write(join(dir, 'dist'), BUILD)
      // Compressed with .bin, routed without: the moved .bin answers 404.
      await bundler.precompressAssets({dir: join(dir, 'dist/assets'), extensions: ['js', 'css', 'bin']})
      const files = site.listOutput(join(dir, 'dist'))
      const narrow = site.vercelSiteConfig({extensions: ['js', 'css']})
      const issues = site.lintVercelConfig(narrow, {files}).map(issue => issue.message)
      expect(issues).toEqual([expect.stringMatching(/^\/assets\/territory-Dv3X1ga8\.bin: answer 404: moved by precompressAssets, but no rewrite serves the extension/)])
      // A rule given twice (hyborian), immutable on an unhashed file, a fallback that swallows /data and the folders.
      const routes = bundler.vercelBrotliRoutes({path: '/assets', extensions: ['js', 'css', 'bin']})
      const bad = {rewrites: [...routes.rewrites, {source: '/(.*)', destination: '/index.html'}],
        headers: [...routes.headers, routes.headers[0], {source: '/favicon.svg', headers: [{key: 'Cache-Control', value: site.IMMUTABLE}]}]}
      const messages = site.lintVercelConfig(bad, {files}).map(issue => `${issue.severity} ${issue.message}`)
      expect(messages).toContainEqual(expect.stringMatching(/^warning headers\[3\] repeats headers\[0\]/))
      expect(messages).toContainEqual(expect.stringMatching(/missing file under \/data\/ is answered with the page/))
      expect(messages).toContainEqual('error /favicon.svg: cached immutable without a hash in the name')
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a build not yet precompressed is one issue per folder, not one per file', () => {
    const files = [...Array(50).keys()].map(i => `/assets/chunk${i}-AbCdEf12.js`).concat('/index.html')
    const issues = site.lintVercelConfig(site.vercelSiteConfig(), {files})
    expect(issues).toHaveLength(1)
    // 0.19.0 (#143): a folder not yet precompressed is one warning that says what to run, not an error.
    expect(issues[0]).toMatchObject({severity: 'warning' as const})
    expect(issues[0].message).toMatch(/^\/assets is not precompressed: run orbcraft-site precompress/)
  })
  test('options: spa routes, hashed and data folders, extra keys', () => {
    const config = site.vercelSiteConfig({spa: ['/entries/:id'], hashed: ['/fonts'], data: ['/data', '/tiles'], framework: null, extra: {cleanUrls: false}})
    expect(config.framework).toBeUndefined()
    expect(config.cleanUrls).toBe(false)
    expect(config.rewrites!.at(-1)).toEqual({source: '/entries/:id', destination: '/index.html'})
    const exists = (path: string) => path === '/index.html'
    expect(site.routeVercel(config, {path: '/fonts/a-12345678.woff2'}, () => true).headers['cache-control']).toBe(site.IMMUTABLE)
    expect(site.routeVercel(config, {path: '/tiles/1/2/3.pbf'}, () => true).headers['cache-control']).toBe('no-cache')
    expect(site.routeVercel(config, {path: '/other'}, exists).status).toBe(404)
    expect(site.formatVercelJson(config).endsWith('}\n')).toBe(true)
  })
})

describe('precompressAssets with extensions (#105)', () => {
  test('one list for the files and the routes; include and extensions together are refused', async () => {
    expect(bundler.extensionPattern(['bin', '.pbf']).test('a/b.PBF')).toBe(true)
    expect(bundler.PRECOMPRESS_EXTENSIONS.every(extension => bundler.PRECOMPRESS_FILES.test('x.' + extension))).toBe(true)
    expect(bundler.PRECOMPRESS_FILES.test('x.bin')).toBe(false)
    expect(bundler.PRECOMPRESS_DATA_EXTENSIONS).toContain('bin')
    // The default rules are unchanged by the shared list.
    expect(bundler.vercelBrotliRoutes({path: '/assets'}).rewrites[1].source).toBe('/assets/:file(.+\\.(?:js|mjs|cjs|css|json|map|svg|txt|xml|wat))')
    await expect(bundler.precompressAssets({dir: '.', include: /x/, extensions: ['js']})).rejects.toThrow(/not both/)
    const dir = scratch('site-bin-')
    try {
      write(dir, {'assets/a-12345678.bin': BUILD['assets/territory-Dv3X1ga8.bin'], 'assets/b-12345678.js': 'export{}'})
      const result = await bundler.precompressAssets({dir: join(dir, 'assets'), extensions: [...bundler.PRECOMPRESS_EXTENSIONS, ...bundler.PRECOMPRESS_DATA_EXTENSIONS]})
      expect(result.files.map(file => file.path)).toEqual(['a-12345678.bin', 'b-12345678.js'])
      expect(brotliDecompressSync(readFileSync(join(dir, 'assets-br/a-12345678.bin'))).equals(Buffer.from(BUILD['assets/territory-Dv3X1ga8.bin']))).toBe(true)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('.vercelignore', () => {
  test('gitignore rules: unanchored names match at every depth, negations, directories', () => {
    const rules = site.parseIgnore('# c\ndata\n/content\nscripts/*\n!scripts/precompress.ts\nlogs/\n*.log\n')
    expect(site.ignoredBy(rules, 'data', true)?.text).toBe('data')
    expect(site.ignoredBy(rules, 'public/data', true)?.text).toBe('data')
    expect(site.ignoredBy(rules, 'public/data/a.json')?.text).toBe('data')
    expect(site.ignoredBy(rules, 'content', true)?.text).toBe('/content')
    expect(site.ignoredBy(rules, 'src/content', true)).toBe(null)
    expect(site.ignoredBy(rules, 'scripts/smoke.ts')?.text).toBe('scripts/*')
    expect(site.ignoredBy(rules, 'scripts/precompress.ts')).toBe(null)
    expect(site.ignoredBy(rules, 'logs')).toBe(null)
    expect(site.ignoredBy(rules, 'a/logs', true)?.text).toBe('logs/')
    expect(site.ignoredBy(rules, 'a/b.log')?.text).toBe('*.log')
  })
  test('checkVercelIgnore: the bare `data` that hid public/data (hyborian, lovecraft), and needed files', () => {
    const dir = scratch('site-ignore-')
    try {
      write(dir, {'package.json': '{}', 'public/data/a.json': '[]', 'data/raw.csv': '', 'scripts/perf/x.ts': '', 'src/main.ts': '', '.vercelignore': 'data\nperf/\nsrc\n'})
      const issues = site.checkVercelIgnore({root: dir}).map(issue => `${issue.severity} ${issue.message}`)
      expect(issues).toEqual([
        'error src is needed by the build but line 3 (src) leaves it out',
        'error line 1 (data) has no slash, so it also leaves out public/data; write /data for the top-level folder only',
        'warning line 2 (perf/) has no slash, so it also leaves out scripts/perf; write /perf/ for the top-level folder only',
      ])
      writeFileSync(join(dir, '.vercelignore'), '/data\nperf/\n')
      expect(site.checkVercelIgnore({root: dir, allow: ['scripts/perf']})).toEqual([])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('serveVercel', () => {
  test('answers as the site\'s vercel.json says, on a free port', async () => {
    const dir = scratch('site-serve-')
    const served = []
    try {
      write(join(dir, 'dist'), BUILD)
      const config = {root: dir}
      await site.precompressSite(config)
      const server = await site.serveVercel({dir: join(dir, 'dist'), config: site.siteVercelConfig(config)!})
      served.push(server)
      expect(server.port).toBeGreaterThan(0)
      const get = (path: string, headers: { 'accept-encoding': string; }) => fetch(server.origin + path, {headers, decompress: false})
      const br = await get('/assets/index-AbCdEf12.js', brotli)
      expect(br.headers.get('content-encoding')).toBe('br')
      expect(br.headers.get('cache-control')).toBe(site.IMMUTABLE)
      expect(br.headers.get('content-type')).toMatch(/javascript/)
      const body = Buffer.from(await br.arrayBuffer())
      expect(brotliDecompressSync(body).toString()).toBe(script)
      const raw = await get('/assets/index-AbCdEf12.js', plain)
      expect(raw.headers.get('content-encoding')).toBe(null)
      expect(await raw.text()).toBe(script)
      const page = await get('/entries/anything', plain)
      expect(page.status).toBe(200)
      expect(page.headers.get('cache-control')).toBe('no-cache')
      expect(await page.text()).toContain('<!doctype html>')
      expect((await get('/data/missing.json', plain)).status).toBe(404)
      // An encoded `..` does not leave the folder: the path has no file, and the fallback answers with the page.
      const outside = await get('/..%2f..%2fpackage.json', plain)
      expect(await outside.text()).toContain('<!doctype html>')
    } finally {
      for (const server of served) await server.close()
      rmSync(dir, {recursive: true, force: true})
    }
  })
})

describe('licensing record', () => {
  const record: import('../../src/site').LicensingRecord = {site: 'Atlas of Somewhere', checked: '2026-12-11', conclusion: 'Permitted under the fan content policy.',
    sources: [
      {title: 'Fan content policy', url: 'https://example.org/policy', accessed: '2026-12-11', quote: 'You can use our IP to make Fan Content', robots: 'allowed', use: 'terms relied on'},
      {title: 'A wiki', url: 'https://wiki.example.org/', accessed: '2026-12-11', robots: 'unreadable', use: 'not fetched'},
    ], notice: 'Unofficial fan content.', compliance: ['No ads.']}
  test('the template has every field and passes the check', () => {
    const text = site.licensingTemplate(record)
    expect(text).toContain('| A wiki | https://wiki.example.org/ | 2026-12-11 | https://wiki.example.org/robots.txt: could not be read (challenge or error); not fetched | not fetched |')
    expect(text).toContain('“You can use our IP to make Fan Content”')
    expect(site.checkLicensing(text)).toEqual([])
    expect(() => site.licensingTemplate({...record, checked: '11 Dec'})).toThrow(/YYYY-MM-DD/)
    expect(() => site.licensingTemplate({...record, sources: [{...record.sources[0], robots: 'maybe' as import('../../src/site').RobotsResult}]})).toThrow(/robots/)
  })
  test('missing fields and long quotations are reported, in prose as in the table', () => {
    const messages = (text: string) => site.checkLicensing(text).map(issue => `${issue.severity} ${issue.message}`)
    expect(messages('# Licensing\n\nAll fine.\n')).toEqual([
      'error no link to a source or policy (http(s) URL)',
      'error no access date (YYYY-MM-DD beside "accessed" or "checked")',
      'error no quotation of the terms relied on (“…”, "…" or a > block)',
      'error no statement on robots.txt (what each source\'s robots.txt said about AI agents, or that it could not be read)',
    ])
    const long = 'word '.repeat(120).trim()
    expect(messages(`Policy https://x.org accessed 2026-12-11: “${long}”. robots.txt allows.`)).toEqual([expect.stringMatching(/^warning a quotation of about 120 words is not short/)])
    const table = site.licensingTemplate(record).replace('| 2026-12-11 | https://wiki', '| | https://wiki')
    expect(messages(table)).toEqual(['error sources table: A wiki has no access date'])
  })
})

describe('checkers and content guards', () => {
  test('built-in, registered and the site\'s own checkers; a guard with forbiddenFields', async () => {
    const dir = scratch('site-checks-')
    try {
      write(dir, {
        'package.json': '{}', 'docs/licensing.md': site.licensingTemplate({site: 'S', checked: '2026-12-11', conclusion: 'ok', sources: [{title: 'P', url: 'https://p.org', accessed: '2026-12-11', quote: 'use it freely', robots: 'none', use: 'terms'}]}),
        'content/pack.json': JSON.stringify({entities: [{id: 'a', name: 'A'}, {id: 'b', name: 'B', body: 'A long narrative.'}, {id: 'c', name: 'C', summary: ''}]}),
      })
      const config = {root: dir, checks: [site.contentGuard({name: 'names-only', files: {dir: 'content'}, audit: site.forbiddenFields(['body', 'summary'])})]}
      let report = await site.runSiteChecks(config)
      expect(report.ran).toEqual(['vercel-json', 'vercelignore', 'licensing', 'names-only'])
      expect(report.issues.map(issue => `${issue.checker} ${issue.file} ${issue.message}`)).toEqual([
        'vercel-json vercel.json vercel.json is missing: run orbcraft-site vercel (or set deploy: false for a site that is never deployed)',
        'names-only content/pack.json entities[1].body: field body is not allowed',
      ])
      expect(site.writeSiteVercelJson(config)).toBe(false)
      expect(site.writeSiteVercelJson(config, {check: true})).toBe(true)
      site.registerSiteChecker({name: 'shared', run: () => [{checker: 'shared', severity: 'warning', message: 'from a package of checks'}]})
      try {
        report = await site.runSiteChecks(config, {only: ['vercel-json', 'shared']})
        expect(report).toMatchObject({ok: true, ran: ['vercel-json', 'shared'], issues: [{checker: 'shared', severity: 'warning' as const}]})
      } finally { site.unregisterSiteChecker('shared') }
      await expect(site.runSiteChecks(config, {only: ['nope']})).rejects.toThrow(/no checker "nope"/)
      // A checker that throws is reported, not fatal.
      report = await site.runSiteChecks({...config, checks: [{name: 'boom', run() { throw new Error('bad') }}]}, {only: ['boom']})
      expect(report.ok).toBe(false)
      expect(report.issues[0].message).toMatch(/^failed: Error: bad/)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('orbcraft-site', () => {
  test('vercel, check and precompress from a site.config.mjs', () => {
    const dir = scratch('site-cli-')
    try {
      write(dir, {'site.config.mjs': `export default {routes: ['/', '/about'], licensing: false, vercel: {buildCommand: 'bun run build && orbcraft-site precompress'}}\n`, 'package.json': '{}'})
      write(join(dir, 'dist'), BUILD)
      const run = (...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts/site.mjs'), ...args], {cwd: dir, encoding: 'utf8'})
      expect(run('vercel', '--check').status).toBe(1)
      expect(run('vercel').stdout).toContain('vercel.json written')
      expect(run('vercel', '--check').status).toBe(0)
      const before = run('check')
      // 0.19.0 (#143): before precompression, one warning that says to run it; the check passes.
      expect(before.status).toBe(0)
      expect(before.stderr).toMatch(/\/assets is not precompressed: run orbcraft-site precompress/)
      expect(run('precompress').stdout).toContain('/assets: 3 files')
      const after = run('check')
      expect(after.stdout).toContain('checks vercel-json, vercelignore, licensing: ok')
      expect(after.status).toBe(0)
      expect(run('nonsense').status).toBe(2)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('runSmoke', () => {
  test('serves the build, opens each route at each viewport, reports errors, closes the browser', async () => {
    const dir = scratch('site-smoke-')
    try {
      write(join(dir, 'dist'), {
        'index.html': `<!doctype html><title>t</title><h1>Atlas</h1><canvas width="200" height="100"></canvas><script>
          const c = document.querySelector('canvas').getContext('2d')
          for (let i = 0; i < 40; i++) { c.fillStyle = 'hsl(' + i * 9 + ',70%,50%)'; c.fillRect(i * 5, 0, 5, 100) }
          if (location.pathname === '/broken') console.error('boom')
          if (location.pathname === '/missing-data') fetch('/data/none.json')
          performance.mark('map-drawn')</script>`,
      })
      const shots = join(dir, 'shots')
      const report = await site.runSmoke({dir: join(dir, 'dist'), vercel: site.vercelSiteConfig(), screenshots: shots, timeoutMs: 15000, settleMs: 100,
        routes: [{path: '/', mark: 'map-drawn', canvas: true, text: 'Atlas'}, {path: '/broken', viewports: ['phone']}, {path: '/missing-data', viewports: ['desktop']},
          {path: '/blank', text: 'Nowhere', viewports: ['desktop'], checks: [{name: 'custom', run: () => ['custom problem']}]}]})
      expect(report.pages.map(page => `${page.viewport} ${page.path}`)).toEqual(['desktop /', 'desktop /missing-data', 'desktop /blank', 'phone /', 'phone /broken'])
      expect(report.ok).toBe(false)
      const problems = report.problems.join('\n')
      expect(problems).toContain('phone /broken: console: boom')
      expect(problems).toMatch(/desktop \/missing-data: HTTP 404 http:\/\/127\.0\.0\.1:\d+\/data\/none\.json/)
      expect(problems).toContain('desktop /blank: text: text "Nowhere" not visible')
      expect(problems).toContain('desktop /blank: custom: custom problem')
      expect(report.pages.filter(page => page.path === '/').every(page => page.problems.length === 0)).toBe(true)
      expect(existsSync(join(shots, 'desktop-home.png')) && existsSync(join(shots, 'phone-broken.png'))).toBe(true)
      expect(report.closed).toEqual({closed: true, killed: false})
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
  test('a browser that does not close is ended through ./perf (closeBrowser)', async () => {
    const calls: unknown[] = []
    const unexpected = (): never => {throw new Error('Unexpected action during shutdown test')}
    const page: import('../../src/site/smoke').SmokePage = {
      on() {}, goto: async () => ({status: () => 200}), waitForTimeout: async () => {}, close: async () => {},
      mouse: {move: unexpected, click: unexpected, down: unexpected, up: unexpected, wheel: unexpected},
      keyboard: {press: unexpected}, locator: unexpected, evaluate: unexpected, getByText: unexpected,
      waitForSelector: unexpected, waitForFunction: unexpected, screenshot: unexpected,
    }
    const browser = {
      newContext: async () => ({newPage: async () => page, close: async () => {}}),
      close: async () => { throw new Error('Expected closeBrowser to manage shutdown') },
    }
    const perf = {launchBrowser: async () => browser, closeBrowser: async (b: unknown, options: unknown) => { calls.push([b === browser, options]); return {closed: false, killed: true} }}
    const report = await site.runSmoke({origin: 'http://127.0.0.1:9', routes: ['/'], perf, closeTimeoutMs: 50, settleMs: 0})
    expect(report).toMatchObject({ok: true, closed: {closed: false, killed: true}})
    expect(calls).toEqual([[true, {timeoutMs: 50}]])
  })
})
