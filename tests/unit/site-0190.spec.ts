import {describe, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {runInNewContext} from 'node:vm'

// 0.19.0 lib-sitekit (docs/sitekit-0190.md): smoke waits for the first frame (#120), screenshots before interaction
// (#146) and a map interaction check (#128); check knows the build's inputs (#124), an unprecompressed build (#143),
// the names-only rule over the build (#138) and sites never deployed (#147); ./perf records a crashed page and goes
// on (#121) and reads page paths that Git Bash rewrote (#134); ./bundler starts each route's chunks and data (#132).
// Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const site: typeof import('../../src/site') = await import(pathToFileURL(join(root, pkg.exports['./site'].import)).href)
const bundler: typeof import('../../src/bundler') = await import(pathToFileURL(join(root, pkg.exports['./bundler'].import)).href)
const perf = await import(pathToFileURL(join(root, 'scripts', 'phone-perf.mjs')).href)

function scratch(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), body) }
}
const messages = (issues: import('../../src/site/vercel').SiteIssue[]) => issues.map(issue => `${issue.severity} ${issue.checker} ${issue.file ?? ''}: ${issue.message}`)

describe('check: an unprecompressed build (#143)', () => {
  const config = site.vercelSiteConfig({precompressed: ['/assets', {path: '/content', hashed: false}]})
  test('states per folder: plain, precompressed, partial, absent', () => {
    expect(site.brotliFolders(config)).toEqual(['/assets', '/content'])
    expect(site.precompressState(['/assets/a-12345678.js', '/content-br/x.json', '/content-identity/x.json'], ['/assets', '/content', '/data']))
      .toEqual({'/assets': 'plain', '/content': 'precompressed', '/data': 'absent'})
    expect(site.precompressState(['/assets/a.js', '/assets-br/b.js', '/assets-identity/b.js'], ['/assets'])).toEqual({'/assets': 'partial'})
  })
  test('a plain build is one warning per folder and no error; the rest is still linted', () => {
    const files = ['/index.html', ...[...Array(40).keys()].map(i => `/assets/c${i}-AbCdEf12.js`), '/content/outline.json', '/favicon.svg']
    const issues = site.lintVercelConfig(config, {files})
    expect(messages(issues)).toEqual([
      'warning vercel-json vercel.json: /assets is not precompressed: run orbcraft-site precompress (or precompressSite) after the build; until then its Brotli rules are not checked',
      'warning vercel-json vercel.json: /content is not precompressed: run orbcraft-site precompress (or precompressSite) after the build; until then its Brotli rules are not checked',
    ])
    // A cache mistake under a plain folder is still found.
    const bad = {...config, headers: [...config.headers!, {source: '/content/(.*)', headers: [{key: 'Cache-Control', value: site.IMMUTABLE}]}]}
    expect(messages(site.lintVercelConfig(bad, {files})).join('\n')).toContain('/content/outline.json: cached immutable without a hash in the name')
  })
  test('a partly precompressed folder is an error', () => {
    const issues = site.lintVercelConfig(config, {files: ['/index.html', '/assets/a-AbCdEf12.js', '/assets-br/b-AbCdEf12.js', '/assets-identity/b-AbCdEf12.js']})
    expect(messages(issues)).toContainEqual(expect.stringContaining('error vercel-json vercel.json: /assets is partly precompressed'))
  })
})

describe('check: the build\'s own inputs in .vercelignore (#124)', () => {
  test('buildInputs follows the scripts and finds the configuration when a command runs orbcraft-site', () => {
    const dir = scratch('site-inputs-')
    try {
      write(dir, {'package.json': JSON.stringify({scripts: {build: 'bun scripts/build-content.ts && vite build && bun run post', post: 'NODE_ENV=production node scripts/post.mjs --out dist', content: 'x'}}),
        'scripts/build-content.ts': '', 'scripts/post.mjs': '', 'site.config.mjs': 'export default {}', 'data/raw.json': '{}'})
      const inputs = site.buildInputs(dir, ['bun run build && orbcraft-site precompress', 'bun install --frozen-lockfile'])
      expect(inputs.map(input => input.path).sort()).toEqual(['scripts/build-content.ts', 'scripts/post.mjs', 'site.config.mjs'])
      expect(inputs.find(input => input.path === 'site.config.mjs')!.reason).toBe('orbcraft-site precompress reads it')
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('a `*`-then-allow .vercelignore that leaves the configuration out fails (serina)', async () => {
    const dir = scratch('site-ignore-')
    try {
      write(dir, {'package.json': JSON.stringify({scripts: {build: 'vite build'}}), 'bun.lock': '', 'index.html': '', 'src/main.ts': '', 'site.config.mjs': 'export default {}',
        '.vercelignore': '*\n!package.json\n!bun.lock\n!index.html\n!src\n'})
      const vercel = {buildCommand: 'bun run build && orbcraft-site precompress'}
      expect(messages(site.checkVercelIgnore({root: dir, buildCommand: vercel.buildCommand}))).toEqual([
        'error vercelignore .vercelignore: site.config.mjs is needed by the build (orbcraft-site precompress reads it) but line 1 (*) leaves it out'])
      // Through the checker, with the configuration's buildCommand; and allowed back, nothing.
      const report = await site.runSiteChecks({root: dir, configFile: 'site.config.mjs', vercel, licensing: false}, {only: ['vercelignore']})
      expect(report.ok).toBe(false)
      writeFileSync(join(dir, '.vercelignore'), '*\n!package.json\n!bun.lock\n!index.html\n!src\n!site.config.mjs\n')
      expect(site.checkVercelIgnore({root: dir, buildCommand: vercel.buildCommand})).toEqual([])
      expect(site.checkVercelIgnore({root: dir, buildCommand: false})).toEqual([])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('check: a site never deployed (#147)', () => {
  test('no vercel.json needed; its rules are linted and served from the configuration; a stale file is a warning', async () => {
    const dir = scratch('site-local-')
    try {
      write(dir, {'docs/licensing.md': 'x', 'dist/index.html': '<!doctype html>', 'dist/assets-br/a-AbCdEf12.js': 'x', 'dist/assets-identity/a-AbCdEf12.js': 'x',
        '.vercelignore': 'src\n', 'src/main.ts': ''})
      const config = {root: dir, deploy: false as const, licensing: false as const, routes: ['/', '/about']}
      let report = await site.runSiteChecks(config)
      expect(report.ran).toEqual(['vercel-json', 'licensing'])
      expect(report.ok).toBe(true)
      expect(report.issues).toEqual([])
      expect(site.siteServeConfig(config)).toEqual(site.siteVercelConfig(config))
      // A vercel.json that says something else: a warning, and serving still follows the configuration.
      writeFileSync(join(dir, 'vercel.json'), '{"rewrites": []}\n')
      report = await site.runSiteChecks(config)
      expect(messages(report.issues)).toEqual([expect.stringMatching(/^warning vercel-json vercel\.json: deploy: false, and vercel\.json differs from the configuration/)])
      expect(site.siteServeConfig(config)).toEqual(site.siteVercelConfig(config))
      expect(site.siteServeConfig({...config, deploy: true})).toEqual({rewrites: []})
      // .vercelignore only when asked for.
      expect((await site.runSiteChecks({...config, vercelignore: {}})).ran).toEqual(['vercel-json', 'vercelignore', 'licensing'])
      // The command writes nothing.
      rmSync(join(dir, 'vercel.json'))
      write(dir, {'site.config.mjs': `export default {deploy: false, licensing: false}\n`})
      const run = spawnSync(process.execPath, [join(root, 'scripts', 'site.mjs'), 'vercel'], {cwd: dir, encoding: 'utf8'})
      expect(run.status).toBe(0)
      expect(run.stdout).toContain('deploy: false')
      expect(existsSync(join(dir, 'vercel.json'))).toBe(false)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('check: names-only over the build (#138)', () => {
  const pack = (entity: object) => JSON.stringify({id: 'p', entities: [{ref: 'place/a', name: {en: 'A'}, ...entity}]})
  test('packs by ./content/model\'s text policy, other JSON by fields, -identity read and -br skipped, scripts when asked', async () => {
    const dir = scratch('site-names-')
    try {
      write(dir, {'dist/index.html': '', 'dist/content-identity/outline.json': pack({summary: {en: 'A long story.'}}), 'dist/content-br/outline.json': 'binary',
        'dist/content/search.json': JSON.stringify([{id: 'a', name: 'A', body: 'text'}, {id: 'b', name: 'B', body: ''}]),
        'dist/content/ok.json': pack({}), 'dist/assets/x.js': 'const e={summary:"Once upon a time"};fetch(u,{body:b})'})
      const config = {root: dir, vercel: false as const, licensing: false as const, vercelignore: false as const, namesOnly: true as const}
      let report = await site.runSiteChecks(config)
      expect(report.ran).toEqual(['vercel-json', 'licensing', 'names-only'])
      expect(messages(report.issues)).toEqual([
        'error names-only /content/outline.json: entities/place/a/summary: summary is reader text, which a names-only pack does not carry',
        'error names-only /content/search.json: [0].body: field body is not allowed',
      ])
      report = await site.runSiteChecks({...config, namesOnly: {scripts: true, dirs: ['/assets']}})
      expect(messages(report.issues)).toEqual([expect.stringMatching(/^error names-only \/assets\/x\.js: field summary with text \("Once upon a time"\)/)])
      // Not built: one warning.
      rmSync(join(dir, 'dist'), {recursive: true})
      report = await site.runSiteChecks(config)
      expect(report.ok).toBe(true)
      expect(messages(report.issues)).toEqual([expect.stringMatching(/^warning names-only : no build to read/)])
      // Not asked for: not run, and listed as known.
      expect((await site.runSiteChecks({...config, namesOnly: undefined})).ran).toEqual(['vercel-json', 'licensing'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('namesOnlyAudit: the pack\'s own policy, quotations, and a custom isPack', () => {
    expect(site.namesOnlyAudit({entities: [{ref: 'a', name: {en: 'x'.repeat(30)}}], textPolicy: {mode: 'names-only' as const, maxLine: 20}}))
      .toEqual([{message: '30 characters, more than one line of 20', path: 'entities/a/name.en'}])
    expect(site.namesOnlyAudit({claims: [{id: 'c', verbatim: true, statement: {en: 'q'}}]})).toEqual([{message: 'a quotation is reader text, which a names-only pack does not carry', path: 'claims/c/verbatim'}])
    expect(site.namesOnlyAudit({rows: [{summary: 's'}]}, {fields: ['notes']})).toEqual([])
    expect(site.namesOnlyAudit({rows: [{summary: 's'}]})).toEqual([{message: 'field summary is not allowed', path: 'rows[0].summary'}])
  })
})

describe('./perf: crashed pages and page paths (#121, #134)', () => {
  test('pagePaths: slashes optional, Git Bash rewrites undone, other drive paths refused', () => {
    const env = {EXEPATH: 'C:\\Program Files\\Git\\bin'}
    expect(perf.pagePaths('C:/Program Files/Git/,/map', env)).toEqual(['/', '/map'])
    expect(perf.pagePaths('C:/Program Files/Git/about', env)).toEqual(['/about'])
    expect(perf.pagePaths('D:/msys64/x;D:/msys64/y', {})).toEqual(['/x', '/y'])
    expect(perf.pagePaths('map,,about/team', {})).toEqual(['/map', '/', '/about/team'])
    expect(perf.pagePaths('/', {})).toEqual(['/'])
    expect(() => perf.pagePaths('D:/repo/map', {})).toThrow(/Git Bash rewrites/)
  })
  test('a crashed page is a failed sample; the browser is started again when it went; the other runs go on', async () => {
    let visits = 0
    const makeBrowser = () => {
      const listeners: Record<string, (() => void)[]> = {}
      const browser = {
        connected: true, isConnected() { return this.connected },
        on(event: string, f: () => void) { (listeners[event] ??= []).push(f) }, off(event: string, f: () => void) { listeners[event] = (listeners[event] ?? []).filter(g => g !== f) },
        close: async () => {},
        async newContext() {
          if (!this.connected) throw new Error('browser has been closed')
          const visit = visits++
          const handlers: Record<string, () => void> = {}
          const page = {once(event: string, f: () => void) { handlers[event] = f }, goto: async () => {}, waitForFunction: async () => {}, evaluate: async () => ({fcp: 100 + visit, lcp: 200, longTasks: []}), waitForTimeout: async () => {}}
          return {
            addInitScript: async () => {}, close: async () => {}, newPage: async () => page,
            newCDPSession: () => {
              // Run 2 crashes (and hangs); run 3 takes the browser with it.
              if (visit === 1) { setTimeout(() => handlers.crash?.(), 20); return new Promise(() => {}) }
              if (visit === 2) { setTimeout(() => { browser.connected = false; for (const f of listeners.disconnected ?? []) f() }, 20); return new Promise(() => {}) }
              return Promise.resolve({send: async () => {}, on() {}})
            },
          }
        },
      }
      return browser
    }
    const browser = makeBrowser()
    const failures: string[] = []
    const started = Date.now()
    const rows = await perf.measurePages({origin: 'http://127.0.0.1:9', pages: ['/', '/b'], runs: 3, settleMs: 0, timeoutMs: 60000, browser,
      onFailure: (failure: {page: string; run: number; error: Error}) => failures.push(`${failure.page} ${failure.run}: ${failure.error.message}`)})
    expect(Date.now() - started).toBeLessThan(5000)
    expect(failures).toEqual(['/ 1: orbcraft-phone-perf: the page crashed (http://127.0.0.1:9/)', '/ 2: orbcraft-phone-perf: the browser went away',
      '/b 0: browser has been closed', '/b 1: browser has been closed', '/b 2: browser has been closed'])
    expect(rows[0]).toMatchObject({page: '/', runs: 3, failed: 2, fcp: 100})
    expect(rows[0].samples[1]).toEqual({error: 'orbcraft-phone-perf: the page crashed (http://127.0.0.1:9/)'})
    // A browser given by the caller is not started again (one launched here is): the next page's runs fail fast.
    expect(rows[1].failed).toBe(3)
    // checkPerfBudgets: some failed runs are a warning, all an error.
    expect(messages(site.checkPerfBudgets(rows.map(({samples, ...row}: import("../../src/site/perf").PerfMeasure & {samples?: unknown}) => row), undefined))).toEqual([
      'warning perf /: 2 of 3 runs failed (a crashed page or a time limit); the medians are of the others', 'error perf /b: 3 of 3 runs failed (a crashed page or a time limit)'])
  })
  test('a real renderer crash (chrome://crash) is recorded and the command goes on', async () => {
    const browser = await perf.launchBrowser()
    try {
      const started = Date.now()
      const rows = await perf.measurePages({origin: 'chrome://crash', pages: ['/'], runs: 2, settleMs: 0, timeoutMs: 20000, browser, mark: null})
      expect(rows[0].failed).toBe(2)
      expect(Date.now() - started).toBeLessThan(30000)
      expect(typeof perf.browserPid(browser)).toBe('number')
    } finally { await perf.closeBrowser(browser) }
  }, 60000)
})

describe('./bundler routePreload (#132)', () => {
  const chunk = (fileName: string, name: string, extra = {}) => ({type: 'chunk' as const, fileName, name, isEntry: false, isDynamicEntry: true, facadeModuleId: `/src/${name}.tsx`, imports: [], ...extra})
  const bundle = {
    'assets/index-a.js': chunk('assets/index-a.js', 'index', {isEntry: true, isDynamicEntry: false, imports: ['assets/shared-b.js']}),
    'assets/shared-b.js': chunk('assets/shared-b.js', 'shared', {isDynamicEntry: false}),
    'assets/MapPage-c.js': chunk('assets/MapPage-c.js', 'MapPage', {imports: ['assets/shared-b.js', 'assets/geo-d.js'], viteMetadata: {importedCss: new Set(['assets/MapPage-c.css'])}}),
    'assets/geo-d.js': chunk('assets/geo-d.js', 'geo', {isDynamicEntry: false}),
    'assets/NamesPage-e.js': chunk('assets/NamesPage-e.js', 'NamesPage'),
    'assets/world-f.bin': {type: 'asset' as const, fileName: 'assets/world-f.bin'},
  }
  const routes = [{path: '/', chunks: ['MapPage'], data: [/\.bin$/, '/content/outline.json']}, {path: '/names', chunks: [/NamesPage\.tsx$/]}, {path: /^\/x-\d+$/, chunks: [(c: {name: string}) => c.name === 'geo']}]
  test('the table: the route\'s chunks and their imports, not what the entry has; styles; data', () => {
    const rows = bundler.routePreloadTable(bundle, {routes, base: '/atlas/'})
    expect(rows).toEqual([
      {test: '^/$', route: '/', modules: ['/atlas/assets/MapPage-c.js', '/atlas/assets/geo-d.js'], styles: ['/atlas/assets/MapPage-c.css'], data: ['/atlas/assets/world-f.bin', '/content/outline.json']},
      {test: '^/names(?:/|$)', route: '/names', modules: ['/atlas/assets/NamesPage-e.js'], styles: [], data: []},
      {test: '^\\/x-\\d+$', route: '^\\/x-\\d+$', modules: ['/atlas/assets/geo-d.js'], styles: [], data: []},
    ])
    expect(() => bundler.routePreloadTable(bundle, {routes: [{path: '/a', chunks: ['Nope']}]})).toThrow(/no chunk Nope/)
    expect(bundler.routePreloadTable(bundle, {routes: [{path: '/a', chunks: ['Nope']}], strict: false})[0].modules).toEqual([])
  })
  test('the script adds the first matching route\'s links, and nothing elsewhere', () => {
    const script = bundler.routePreloadScript(bundler.routePreloadTable(bundle, {routes}))
    const run = (pathname: string) => {
      const links: {rel: string; as?: string; href: string; crossOrigin?: string}[] = []
      runInNewContext(script, {location: {pathname}, document: {createElement: () => ({}), head: {append: (link: typeof links[number]) => links.push(link)}}})
      return links.map(link => `${link.rel} ${link.as ?? ''} ${link.href}${link.crossOrigin ? ' ' + link.crossOrigin : ''}`.replace(/\s+/g, ' '))
    }
    expect(run('/')).toEqual(['modulepreload /assets/MapPage-c.js', 'modulepreload /assets/geo-d.js', 'preload style /assets/MapPage-c.css',
      'preload fetch /assets/world-f.bin anonymous', 'preload fetch /content/outline.json anonymous'])
    expect(run('/names/abc')).toEqual(['modulepreload /assets/NamesPage-e.js'])
    expect(run('/namesake')).toEqual([])
    expect(run('/x-12')).toEqual(['modulepreload /assets/geo-d.js'])
    console.log(`routePreloadScript: ${script.length} characters`)
  })
  test('in a Vite build: the inline script, the table file, and the first-screen budget of a route', async () => {
    const dir = scratch('site-preload-')
    try {
      write(dir, {
        'index.html': '<!doctype html><html><head><title>t</title></head><body><script type="module" src="/src/main.js"></script></body></html>',
        'src/main.js': `const pages = {map: () => import('./MapPage.js'), names: () => import('./NamesPage.js')};\n(location.pathname === '/' ? pages.map : pages.names)().then(m => m.show())\n`,
        'src/MapPage.js': `import {geo} from './geo.js'\nexport const show = () => document.body.append(geo('map ' + 'x'.repeat(4000)))\n`,
        'src/NamesPage.js': `export const show = () => document.body.append('names')\n`,
        'src/geo.js': `export const geo = text => text.split('').reverse().join('') + ${JSON.stringify('y'.repeat(3000))}\n`,
        'public/content/outline.json': '{}',
      })
      const {build} = await import('vite')
      await build({root: dir, logLevel: 'silent', configFile: false, build: {outDir: join(dir, 'dist'), modulePreload: {polyfill: false}},
        plugins: [bundler.routePreload({routes: [{path: '/', chunks: ['MapPage'], data: ['/content/outline.json']}, {path: '/names', chunks: ['NamesPage']}]})]})
      const html = readFileSync(join(dir, 'dist', 'index.html'), 'utf8')
      expect(html).toMatch(/<script>\{const p=location\.pathname,r=\[\["\^\/\$",\["\/assets\/MapPage-[^"]+\.js"/)
      const table = JSON.parse(readFileSync(join(dir, 'dist', '.vite', 'route-preload.json'), 'utf8'))
      expect(table.map((row: {route: string}) => row.route)).toEqual(['/', '/names'])
      const home = site.measureFirstScreen(join(dir, 'dist'), {from: 'html', route: '/', budget: 100000})
      const plain = site.measureFirstScreen(join(dir, 'dist'), {from: 'html', budget: 100000})
      expect(home.files.map(file => file.path).filter((path: string) => /MapPage/.test(path))).toHaveLength(1)
      expect(plain.files.some(file => /MapPage/.test(file.path))).toBe(false)
      expect(home.total).toBeGreaterThan(plain.total)
      expect(site.measureFirstScreen(join(dir, 'dist'), {from: 'html', route: '/nowhere'}).issues.map(issue => issue.message)).toContain('no preload row matches /nowhere')
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 60000)
})

describe('runSmoke: the first frame, screenshots before interaction, map interaction (#120, #146, #128)', () => {
  // An SVG map: shapes with titles, a tap selects into .info h2; drag translates, wheel scales, the select redraws.
  const svgPage = ({broken = false} = {}) => `<!doctype html><title>m</title><style>body{margin:0}</style>
    <div class="info"><h2></h2></div><select class="proj"><option>a</option><option>b</option><option>c</option></select>
    <svg class="map" width="400" height="300" style="background:#cde"><g id="g">
      <rect x="0" y="0" width="200" height="300" fill="#8a6"><title>West</title></rect>
      <rect x="200" y="0" width="200" height="150" fill="#a86"><title>North-east</title></rect></g></svg>
    <script>
      const svg = document.querySelector('svg'), g = document.getElementById('g'), h2 = document.querySelector('.info h2')
      let x = 0, y = 0, k = 1, drag = null, moved = false
      const draw = () => g.setAttribute('transform', 'translate(' + x + ',' + y + ') scale(' + k + ')')
      svg.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY, x, y]; moved = false })
      svg.addEventListener('pointermove', e => { if (!drag) return; if (${!broken}) { x = drag[2] + e.clientX - drag[0]; y = drag[3] + e.clientY - drag[1]; draw() } moved = moved || Math.abs(e.clientX - drag[0]) > 3 })
      svg.addEventListener('pointerup', e => { if (!moved) { const t = e.target.closest('rect')?.querySelector('title')?.textContent; h2.textContent = t ?? '' } drag = null })
      svg.addEventListener('wheel', e => { e.preventDefault(); k *= e.deltaY < 0 ? 1.2 : 0.8; draw() }, {passive: false})
      document.querySelector('select').addEventListener('change', e => { svg.style.background = ['#cde', '#edc', '#dce'][e.target.selectedIndex] })
    </script>`
  // A canvas drawn 1.2 s after load, without a mark; and one whose frame sets a mark.
  const lateCanvas = (mark?: string) => `<!doctype html><canvas width="200" height="100"></canvas><script>setTimeout(() => {
    const c = document.querySelector('canvas').getContext('2d')
    for (let i = 0; i < 40; i++) { c.fillStyle = 'hsl(' + i * 9 + ',70%,50%)'; c.fillRect(i * 5, 0, 5, 100) }
    ${mark ? `performance.mark('${mark}')` : ''}
    document.body.style.background = location.search.includes('act') ? 'red' : 'white'
  }, 1200)</script>`
  test('canvas waits for its frame; screenshots ready and end; checks that interact run after the ready shot', async () => {
    const dir = scratch('site-smoke19-')
    try {
      write(join(dir, 'dist'), {'index.html': lateCanvas(), 'marked.html': lateCanvas('map-drawn'), 'svg.html': svgPage(), 'broken.html': svgPage({broken: true}), 'blank.html': '<canvas width=50 height=50></canvas>'})
      const order: string[] = []
      const shots = join(dir, 'shots')
      const interacting = {name: 'paint', interacts: true, async run(page: import('playwright').Page) { order.push('interacting'); await page.evaluate(() => { document.body.style.background = 'rgb(255, 0, 0)' }) }}
      const reading = {name: 'read', run() { order.push('reading') }}
      const map = site.mapInteraction({map: 'svg.map', selection: '.info h2', taps: [[0.25, 0.5], [0.75, 0.25], [0.75, 0.9]], projection: {select: 'select.proj', values: ['b', 'c']}, settleMs: 150})
      const report = await site.runSmoke({dir: join(dir, 'dist'), vercel: {cleanUrls: true}, screenshots: shots, timeoutMs: 8000, settleMs: 50, viewports: {desktop: {width: 800, height: 600}},
        mark: 'map-drawn', routes: [
          {path: '/', canvas: {mark: null}, screenshot: 'both', checks: [reading, interacting]},
          {path: '/marked', canvas: true, screenshot: 'ready'},
          {path: '/svg', checks: [map], screenshot: false},
          {path: '/broken', checks: [map], screenshot: false},
          {path: '/blank', canvas: {mark: null, minColours: 4}, screenshot: false},
        ]})
      const by = Object.fromEntries(report.pages.map(page => [page.path, page]))
      expect(by['/'].problems).toEqual([])
      expect(by['/marked'].problems).toEqual([])
      expect(order).toEqual(['reading', 'interacting'])
      expect(by['/'].screenshots!.map(path => path.slice(shots.length + 1))).toEqual(['desktop-home.png', 'desktop-home-end.png'])
      expect(by['/marked'].screenshots!.map(path => path.slice(shots.length + 1))).toEqual(['desktop-marked.png'])
      // The ready shot was taken before the interacting check painted the page red: the two files differ.
      expect(readFileSync(by['/'].screenshots![0]).equals(readFileSync(by['/'].screenshots![1]))).toBe(false)
      expect(by['/svg'].problems).toEqual([])
      expect(by['/broken'].problems).toEqual(['map-interaction: a drag did not change the map'])
      expect(by['/blank'].problems).toEqual([expect.stringMatching(/^canvas: canvas looks blank \(\d+ colours after 8000 ms\)$/)])
      expect(by['/blank'].ms).toBeGreaterThan(7500)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
  test('mapInteraction: a tap that picks other than the browser hits, a projection that does not redraw', async () => {
    const dir = scratch('site-interact-')
    try {
      // Picks the wrong name for the north-east shape.
      write(join(dir, 'dist'), {'index.html': svgPage().replace("h2.textContent = t ?? ''", "h2.textContent = t === 'North-east' ? 'West' : t ?? ''")})
      const map = site.mapInteraction({map: 'svg.map', selection: '.info h2', taps: [[0.25, 0.5], [0.75, 0.25]], projection: {select: 'select.proj', values: ['a']}, settleMs: 100, drag: false, wheel: false,
        steps: [async (page, context) => { const before = await context.fingerprint(); return before.startsWith('h') ? [] : ['not markup'] }]})
      const report = await site.runSmoke({dir: join(dir, 'dist'), timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 800, height: 600}}, routes: [{path: '/', checks: [map]}]})
      expect(report.pages[0].problems).toEqual([
        'map-interaction: tap at 0.75,0.25 selected "West", the browser hits "North-east"',
        'map-interaction: projection a did not redraw the map',
      ])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 60000)
})
