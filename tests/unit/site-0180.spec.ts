import {describe, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {brotliCompressSync, constants} from 'node:zlib'

// 0.18.0 lib-ui (docs/ui-0180.md): ./site models cleanUrls and trailingSlash, measures the first screen against a
// budget (the five ways sites did it, as options), and checks page measurements (./perf) against budgets.
// Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const site: typeof import('../../src/site') = await import(pathToFileURL(join(root, pkg.exports['./site'].import)).href)

function scratch(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(dir, path, '..'), {recursive: true}); writeFileSync(join(dir, path), body) }
}

describe('routeVercel: cleanUrls, trailingSlash and folder indexes', () => {
  const files = new Set(['/index.html', '/about.html', '/docs/index.html', '/assets/a.js'])
  const exists = (path: string) => files.has(path)
  const at = (config: Parameters<typeof site.routeVercel>[0], path: string) => site.routeVercel(config, {path}, exists)
  test('cleanUrls: .html and index redirect, the clean path serves the file', () => {
    const config = {cleanUrls: true}
    expect(at(config, '/about.html')).toMatchObject({status: 308, location: '/about', implicit: 'cleanUrls'})
    expect(at(config, '/docs/index.html')).toMatchObject({status: 308, location: '/docs'})
    expect(at(config, '/docs/index')).toMatchObject({status: 308, location: '/docs'})
    expect(at(config, '/index.html')).toMatchObject({status: 308, location: '/'})
    expect(at(config, '/about')).toMatchObject({status: 200, file: '/about.html'})
    expect(at(config, '/docs')).toMatchObject({status: 200, file: '/docs/index.html'})
    expect(at(config, '/')).toMatchObject({status: 200, file: '/index.html'})
    expect(at(config, '/assets/a.js')).toMatchObject({status: 200, file: '/assets/a.js'})
    // Without cleanUrls the .html is served as it is and /about is not found.
    expect(at({}, '/about.html')).toMatchObject({status: 200, file: '/about.html'})
    expect(at({}, '/about')).toMatchObject({status: 404})
  })
  test('trailingSlash true and false', () => {
    expect(at({trailingSlash: true}, '/docs')).toMatchObject({status: 308, location: '/docs/', implicit: 'trailingSlash'})
    expect(at({trailingSlash: true}, '/docs/')).toMatchObject({status: 200, file: '/docs/index.html'})
    expect(at({trailingSlash: true}, '/assets/a.js')).toMatchObject({status: 200, file: '/assets/a.js'})
    expect(at({trailingSlash: true}, '/assets/a.js/')).toMatchObject({status: 308, location: '/assets/a.js'})
    expect(at({trailingSlash: false}, '/docs/')).toMatchObject({status: 308, location: '/docs'})
    expect(at({trailingSlash: false}, '/')).toMatchObject({status: 200, file: '/index.html'})
    expect(at({cleanUrls: true, trailingSlash: true}, '/about.html')).toMatchObject({status: 308, location: '/about/'})
    expect(at({cleanUrls: true, trailingSlash: true}, '/about/')).toMatchObject({status: 200, file: '/about.html'})
    // The implicit redirects come before the config's own.
    expect(at({cleanUrls: true, redirects: [{source: '/about.html', destination: '/elsewhere'}]}, '/about.html')).toMatchObject({location: '/about'})
    expect(site.implicitRedirect({}, '/a.html')).toBe(null)
  })
  test('serveVercel follows them', async () => {
    const dir = scratch('site-clean-')
    try {
      write(dir, {'index.html': 'home', 'about.html': 'about'})
      const served = await site.serveVercel({dir, config: {cleanUrls: true}})
      try {
        const redirect = await fetch(served.origin + '/about.html', {redirect: 'manual'})
        expect(redirect.status).toBe(308)
        expect(redirect.headers.get('location')).toBe('/about')
        expect(await (await fetch(served.origin + '/about')).text()).toBe('about')
      } finally { await served.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('measureFirstScreen', () => {
  const entry = 'import{a}from"./shared-Bb22Cc33.js";import"./vendor-Dd44Ee55.js";const m=()=>import("./map-Ff66Gg77.js");export{m};' + 'x'.repeat(4000)
  const BUILD = {
    'index.html': '<!doctype html><link rel="stylesheet" href="/assets/index-Aa11Bb22.css"><script type="module" crossorigin src="/assets/index-Aa11Bb22.js"></script><script src="https://cdn.example/x.js"></script>',
    'assets/index-Aa11Bb22.js': entry,
    'assets/index-Aa11Bb22.css': 'body{margin:0}'.repeat(50),
    'assets/shared-Bb22Cc33.js': 'export const a=1;export*from"./deep-Hh88Ii99.js";' + 'y'.repeat(3000),
    'assets/deep-Hh88Ii99.js': 'export const d=2;',
    'assets/vendor-Dd44Ee55.js': 'z'.repeat(2000),
    'assets/map-Ff66Gg77.js': 'import"./shared-Bb22Cc33.js";' + 'q'.repeat(9000),
    '.vite/manifest.json': JSON.stringify({
      'index.html': {file: 'assets/index-Aa11Bb22.js', isEntry: true, imports: ['_shared.js', '_vendor.js'], css: ['assets/index-Aa11Bb22.css'], dynamicImports: ['src/Map.tsx']},
      '_shared.js': {file: 'assets/shared-Bb22Cc33.js', imports: ['_deep.js']},
      '_deep.js': {file: 'assets/deep-Hh88Ii99.js'},
      '_vendor.js': {file: 'assets/vendor-Dd44Ee55.js'},
      'src/Map.tsx': {file: 'assets/map-Ff66Gg77.js', name: 'MapPage', src: 'src/Map.tsx', isDynamicEntry: true, imports: ['_shared.js']},
    }),
  }
  const first = ['/assets/deep-Hh88Ii99.js', '/assets/index-Aa11Bb22.css', '/assets/index-Aa11Bb22.js', '/assets/shared-Bb22Cc33.js', '/assets/vendor-Dd44Ee55.js']
  test('manifest and html find the same files; import() is not the first screen; include adds a route chunk', () => {
    const dir = scratch('site-budget-')
    try {
      write(dir, BUILD)
      const manifest = site.measureFirstScreen(dir)
      expect(manifest.from).toBe('manifest')
      expect(manifest.files.map(f => f.path)).toEqual(first)
      const html = site.measureFirstScreen(dir, {from: 'html'})
      expect(html.files.map(f => f.path)).toEqual(first)
      expect(html.total).toBe(manifest.total)
      const brotli = (buf: import('node:zlib').InputType) => brotliCompressSync(buf, {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length
      expect(manifest.files.find(f => f.path.endsWith('index-Aa11Bb22.js'))!.size).toBe(brotli(Buffer.from(entry)))
      expect(manifest.ok).toBe(true)
      // By chunk name, source or file in the manifest; by file name from the html.
      for (const include of [['MapPage'], ['src/Map.tsx'], [/map-/]]) expect(site.measureFirstScreen(dir, {include}).files.map(f => f.path)).toContain('/assets/map-Ff66Gg77.js')
      expect(site.measureFirstScreen(dir, {from: 'html', include: [/^map-/]}).files.map(f => f.path)).toContain('/assets/map-Ff66Gg77.js')
      expect(site.measureFirstScreen(dir, {from: 'html', include: ['MapPage']}).files.length).toBe(5)
      const extra = site.measureFirstScreen(dir, {from: 'html', extra: ({html}) => html!.includes('index') ? ['/assets/map-Ff66Gg77.js'] : []})
      expect(extra.files.length).toBe(6)
      expect(site.measureFirstScreen(dir, {kinds: ['js', 'css', 'html']}).byKind.html).toBeGreaterThan(0)
      expect(site.measureFirstScreen(dir, {encoding: 'raw'}).total).toBe(first.reduce((sum, path) => sum + Buffer.byteLength(BUILD[path.slice(1) as keyof typeof BUILD]), 0))
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('budgets in all, per kind and per file, reported (0.25.0: warnings unless overBudget: error); precompressed copies are the sizes sent', () => {
    const dir = scratch('site-budget-')
    try {
      write(dir, BUILD)
      const over = site.measureFirstScreen(dir, {budget: {total: 100, js: 50, file: 10}})
      expect(over.ok).toBe(true)
      expect(over.issues.every(i => i.severity === 'warning')).toBe(true)
      expect(over.issues.map(i => i.message).join('\n')).toMatch(/first screen .* > budget 0\.1 KiB[\s\S]*first-screen js[\s\S]*per file/)
      const strict = site.measureFirstScreen(dir, {budget: {total: 100, js: 50, file: 10}, overBudget: 'error'})
      expect(strict.ok).toBe(false)
      expect(strict.issues.map(i => i.message)).toEqual(over.issues.map(i => i.message))
      // No budget by default (0.25.0; before, FIRST_SCREEN_BUDGET): nothing is compared.
      expect(site.measureFirstScreen(dir).budget).toEqual({})
      expect(site.measureFirstScreen(dir, {budget: site.FIRST_SCREEN_BUDGET}).budget).toEqual({total: 160 * 1024})
      // Precompressed: the -br copies are measured as they are.
      const moved: Record<string, string> = {}
      for (const [path, body] of Object.entries(BUILD)) if (path.startsWith('assets/')) {
        moved[path.replace('assets/', 'assets-identity/')] = body
        moved[path.replace('assets/', 'assets-br/')] = 'b'.repeat(7)
      } else moved[path] = body
      rmSync(dir, {recursive: true, force: true}); write(dir, moved)
      const sent = site.measureFirstScreen(dir)
      expect(sent.files.map(f => f.path)).toEqual(first)
      expect(sent.files.every(f => f.size === 7)).toBe(true)
      expect(site.measureFirstScreen(dir, {from: 'html'}).total).toBe(35)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
  test('the first-screen checker and orbcraft-site size', () => {
    const dir = scratch('site-budget-')
    try {
      write(dir, {...Object.fromEntries(Object.entries(BUILD).map(([p, b]) => ['dist/' + p, b])), 'package.json': '{}',
        'site.config.mjs': 'export default {vercel: false, vercelignore: false, licensing: false, firstScreen: {budget: 100}}\n'})
      const run = (...args: string[]) => spawnSync(process.execPath, [join(root, 'scripts/site.mjs'), ...args], {cwd: dir, encoding: 'utf8'})
      // 0.25.0: over budget is reported and fails nothing.
      const size = run('size')
      expect(size.status).toBe(0)
      expect(size.stdout).toContain('/assets/shared-Bb22Cc33.js')
      expect(size.stdout).toMatch(/first screen \(manifest, br\): 5 files.* — over budget$/m)
      expect(size.stderr).toContain('warning first-screen')
      const json = JSON.parse(run('size', '--json').stdout)
      expect(json.files.length).toBe(5)
      const check = run('check', 'first-screen')
      expect(check.status).toBe(0)
      expect(check.stderr).toContain('warning first-screen')
      // overBudget: 'error' fails them as before 0.25.0.
      writeFileSync(join(dir, 'site.config.mjs'), "export default {vercel: false, vercelignore: false, licensing: false, firstScreen: {budget: 100, overBudget: 'error'}}\n")
      expect(run('size').status).toBe(1)
      const strict = run('check', 'first-screen')
      expect(strict.status).toBe(1)
      expect(strict.stderr).toContain('error first-screen')
      writeFileSync(join(dir, 'site.config.mjs'), 'export default {vercel: false, vercelignore: false, licensing: false, firstScreen: {budget: 160 * 1024}}\n')
      expect(run('check').status).toBe(0)
      const fits = run('size')
      expect(fits.status).toBe(0)
      expect(fits.stdout).not.toContain('over budget')
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

describe('perf budgets', () => {
  const row = (page: string, values = {}) => ({page, preset: 'mobile', runs: 3, fcp: 900, lcp: 1500, mark: 1200, markName: 'map-drawn', marked: 3, tbt: 40, kb: 300, scriptKb: 120, requests: 12, ...values})
  test('medians over budget (0.25.0: warnings unless overBudget: error), by page or for all; unset limits are not checked; a missing mark', () => {
    const rows = [row('/'), row('/map', {lcp: 3100, tbt: null, marked: 2})]
    expect(site.checkPerfBudgets(rows, {lcp: 2500})).toEqual([{checker: 'perf', severity: 'warning', file: '/map', message: 'lcp 3100ms > budget 2500ms (mobile, median of 3)'}])
    expect(site.checkPerfBudgets(rows, {lcp: 2500}, {overBudget: 'error'})).toEqual([{checker: 'perf', severity: 'error', file: '/map', message: 'lcp 3100ms > budget 2500ms (mobile, median of 3)'}])
    const byPage = site.checkPerfBudgets(rows, {'/': {kb: 250}, '*': {tbt: 200}}, {requireMark: true})
    expect(byPage.map(i => `${i.severity} ${i.file} ${i.message.split(' ')[0]}`)).toEqual(['warning / kb', 'error /map mark', 'warning /map tbt'])
    expect(site.checkPerfBudgets(rows, undefined)).toEqual([])
  })
  test('measureSite serves the build, measures each page with one browser, and closes both', async () => {
    const dir = scratch('site-perf-')
    try {
      write(dir, {'index.html': 'home', 'map.html': 'map'})
      type Options = {origin: string; browser?: {fake?: boolean}; runs: number; preset: string; pages: string[]}
      const calls: Options[] = []
      let launched = 0, closed = 0
      const perf = {
        async launchBrowser() {launched++; return {fake: true}},
        async closeBrowser() {closed++},
        async measurePages(options: Options) {
          calls.push(options)
          const text = await (await fetch(new URL(options.pages[0], options.origin))).text()
          return [{...row(options.pages[0], {kb: text.length}), samples: []}]
        },
      }
      const seen: unknown[] = []
      const report = await site.measureSite({dist: dir, vercel: {cleanUrls: true}, pages: ['/', '/map'], runs: 3, perf, budgets: {kb: 3}, onPage: r => seen.push(r.page)})
      expect(seen).toEqual(['/', '/map'])
      expect(report.measures.map(m => m.kb)).toEqual([4, 3])
      expect(report.measures[0]).not.toHaveProperty('samples')
      // 0.25.0: a page over its budget is a warning; overBudget: 'error' fails the report as before.
      expect(report.ok).toBe(true)
      expect(report.issues.map(issue => issue.severity)).toEqual(['warning'])
      const strict = await site.measureSite({dist: dir, vercel: {cleanUrls: true}, pages: ['/'], runs: 3, perf, budgets: {kb: 3}, overBudget: 'error'})
      expect(strict.ok).toBe(false)
      expect(calls.every(c => c.browser?.fake && c.runs === 3 && c.preset === 'mobile')).toBe(true)
      expect([launched, closed]).toEqual([2, 2])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})
