#!/usr/bin/env node
// orbcraft-site: the site kit (`@dajiaohuang/orbcraft/site`) from the command line, configured by the site's
// site.config.mjs (or .js; .ts under Bun), `export default defineSite({...})`. Node or Bun.
//
//   orbcraft-site vercel [--check]          write vercel.json from the configuration (or fail when it differs; deploy: false writes none)
//   orbcraft-site precompress [--quality 11] compress the build's precompressed folders, with the extensions vercel.json serves
//   orbcraft-site check [name …] [--json]   run the checkers (vercel-json, vercelignore, licensing, the site's own)
//   orbcraft-site serve [--port 0]          serve the build as vercel.json says
//   orbcraft-site smoke [--shots dir] [--origin url]   open every route in headless Chromium, fail on errors
//   orbcraft-site licensing-template record.json       print a docs/licensing.md from a record
//   orbcraft-site size [--json]             the first screen's files and sizes against firstScreen's budget
//   orbcraft-site perf [--runs 5] [--preset mobile] [--pages /,/map] [--origin url] [--json out.json]   measure pages (./perf) against perf.budgets
//   common: --config path (default site.config.mjs, .js or .ts in the working directory); pages may be written
//   without their slash (--pages map,about), which Git Bash leaves alone (it rewrites /map into a Windows path; that is undone too)
import {existsSync, readFileSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const site = await import(new URL('../dist/site.js', import.meta.url).href)

function parse(argv) {
  const args = {_: []}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=', 2)
      if (inline !== undefined) args[key] = inline
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') && key !== 'check' && key !== 'write' && !(key === 'json' && argv[0] !== 'perf')) args[key] = argv[++i]
      else args[key] = true
    } else args._.push(arg)
  }
  return args
}

async function loadConfig(path) {
  const candidates = path ? [path] : ['site.config.mjs', 'site.config.js', ...(process.versions.bun ? ['site.config.ts'] : [])]
  const found = candidates.map(file => resolve(file)).find(file => existsSync(file))
  if (!found) throw new Error(`orbcraft-site: no ${candidates.join(', ')} here (pass --config)`)
  const module = await import(pathToFileURL(found).href)
  const config = module.default ?? module.config
  if (!config || typeof config !== 'object') throw new Error(`orbcraft-site: ${found} has no default export`)
  return {root: dirname(found), configFile: basename(found), ...config}
}

const print = issues => {
  for (const issue of issues) console[issue.severity === 'error' ? 'error' : 'warn'](`${issue.severity} ${issue.checker}${issue.file ? ` ${issue.file}` : ''}: ${issue.message}`)
}

const COMMANDS = ['vercel', 'precompress', 'check', 'serve', 'smoke', 'licensing-template', 'size', 'perf']

async function main() {
  const args = parse(process.argv.slice(2))
  const [command, ...rest] = args._
  if (!COMMANDS.includes(command)) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter(line => line.startsWith('//')).slice(1, 15).map(line => line.slice(3)).join('\n'))
    return command ? 2 : 0
  }
  if (command === 'licensing-template') {
    if (!rest[0]) throw new Error('orbcraft-site licensing-template: pass a record (JSON)')
    process.stdout.write(site.licensingTemplate(JSON.parse(readFileSync(rest[0], 'utf8'))))
    return 0
  }
  const config = await loadConfig(args.config)
  if (command === 'vercel') {
    if (config.deploy === false && !args.write) {
      console.log('deploy: false — no vercel.json is written; serve, smoke, perf and check use the rules in the configuration (--write writes it anyway)')
      return 0
    }
    const fresh = site.writeSiteVercelJson(config, {check: Boolean(args.check)})
    if (args.check && !fresh) { console.error('vercel.json differs from site.config: run orbcraft-site vercel'); return 1 }
    console.log(fresh ? 'vercel.json: up to date' : 'vercel.json written')
    return 0
  }
  if (command === 'precompress') {
    const results = await site.precompressSite(config, {quality: args.quality === undefined ? undefined : Number(args.quality)})
    for (const {path, result} of results) {
      console.log(result ? `${path}: ${result.files.length} files, ${result.bytes} → ${result.brotli} B` : `${path}: nothing to compress`)
      // Already compressed (a packed .bin): Brotli gains nothing; another extension or folder keeps such files out.
      const flat = result?.files.filter(file => file.bytes >= 1024 && file.brotli >= file.bytes * 0.98) ?? []
      if (flat.length) console.warn(`${path}: ${flat.length} files do not shrink (already compressed?): ${flat.slice(0, 3).map(file => file.path).join(', ')}${flat.length > 3 ? ', …' : ''}`)
    }
    return 0
  }
  if (command === 'check') {
    const report = await site.runSiteChecks(config, rest.length ? {only: rest} : {})
    if (args.json) console.log(JSON.stringify(report, null, 2))
    else { print(report.issues); console.log(`checks ${report.ran.join(', ')}: ${report.ok ? 'ok' : 'failed'} (${report.issues.length} issues)`) }
    return report.ok ? 0 : 1
  }
  // As deployed: the committed vercel.json; a site never deployed (deploy: false) or without one: the configuration's rules.
  const vercel = site.siteServeConfig(config) ?? undefined
  const dir = join(config.root, (config.vercel && config.vercel.outputDirectory) || 'dist')
  if (command === 'size') {
    const precompressed = config.vercel === false ? undefined : site.precompressedFolders(config.vercel ?? {}).map(folder => folder.path)
    const report = site.measureFirstScreen(dir, {precompressed, ...(config.firstScreen || {})})
    if (args.json) console.log(JSON.stringify(report, null, 2))
    else {
      const kib = bytes => `${(bytes / 1024).toFixed(1)} KiB`
      for (const file of report.files) console.log(`${kib(file.size).padStart(10)}  ${kib(file.raw).padStart(10)} raw  ${file.path}`)
      print(report.issues)
      const limit = report.budget.total === undefined ? '' : ` of ${kib(report.budget.total)}`
      console.log(`first screen (${report.from}, ${report.encoding}): ${report.files.length} files, ${kib(report.total)}${limit} — js ${kib(report.byKind.js)}, css ${kib(report.byKind.css)}${report.ok ? '' : ' — over budget'}`)
    }
    return report.ok ? 0 : 1
  }
  if (command === 'perf') {
    const options = config.perf ?? {}
    const {pagePaths} = await import('./phone-perf.mjs')
    const pages = args.pages !== undefined ? pagePaths(args.pages === true ? '/' : String(args.pages)) : options.pages ?? config.routes
    const report = await site.measureSite({...options, pages, runs: args.runs === undefined ? options.runs : Number(args.runs), preset: args.preset ? String(args.preset) : options.preset,
      ...(args.origin ? {origin: String(args.origin)} : {dist: dir, vercel}),
      onPage: row => console.log(`${row.page} (${row.preset}, ${row.runs} runs): FCP ${row.fcp} ms, LCP ${row.lcp} ms, ${row.markName ? `${row.markName} ${row.mark} ms (${row.marked}/${row.runs}), ` : ''}TBT ${row.tbt} ms, ${row.kb} kB (${row.scriptKb} kB script), ${row.requests} requests`)})
    print(report.issues)
    if (typeof args.json === 'string') (await import('node:fs')).writeFileSync(args.json, JSON.stringify(report.measures, null, 2) + '\n')
    console.log(`perf: ${report.measures.length} pages, ${report.issues.length} issues`)
    return report.ok ? 0 : 1
  }
  if (command === 'serve') {
    const served = await site.serveVercel({dir, config: vercel, port: Number(args.port ?? 0)})
    console.log(`serving ${dir} as vercel.json says on ${served.origin}`)
    await new Promise(() => {})
  }
  if (command === 'smoke') {
    const smoke = config.smoke ?? {}
    const routes = smoke.routes ?? config.routes
    if (!routes?.length) throw new Error('orbcraft-site smoke: no routes (smoke.routes or routes in site.config)')
    const report = await site.runSmoke({...smoke, routes, ...(args.origin ? {origin: String(args.origin)} : {dir, vercel}),
      screenshots: args.shots ? String(args.shots) : smoke.screenshots,
      onPage: page => console.log(`${page.problems.length ? 'FAIL' : 'ok  '} ${page.viewport} ${page.path} (${page.ms} ms)`)})
    if (report.problems.length) console.error(report.problems.join('\n'))
    if (report.closed?.killed) console.warn('the browser did not close in time; its process tree was ended')
    console.log(`smoke: ${report.pages.length} page loads, ${report.problems.length} problems`)
    return report.ok ? 0 : 1
  }
  throw new Error(`orbcraft-site: unknown command ${command}`)
}

// The command ends once it has reported, whatever handles a browser or a socket left open.
main().then(code => process.exit(code), error => { console.error(error?.message ?? error); process.exit(1) })
