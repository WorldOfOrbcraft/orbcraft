#!/usr/bin/env node
// orbcraft-site: the site kit (`@dajiaohuang/orbcraft/site`) from the command line, configured by the site's
// site.config.mjs (or .js; .ts under Bun), `export default defineSite({...})`. Node or Bun.
//
//   orbcraft-site vercel [--check]          write vercel.json from the configuration (or fail when it differs; deploy: false writes none)
//   orbcraft-site precompress [--quality 11] [--dir dist/assets --extensions js,css --others error --gzip-fallback bin]   compress the build's precompressed folders, with the extensions vercel.json serves; --dir: one folder, no configuration needed
//   orbcraft-site check [name …] [--json]   run the checkers (vercel-json, vercelignore, licensing, the site's own)
//   orbcraft-site serve [--port 0] [--compress 3] [--static]   serve the build as vercel.json says (or as it is); --compress compresses on the fly at that Brotli quality
//   orbcraft-site smoke [--shots dir] [--origin url] [--compress 3] [--static] [--baseline dir] [--update-baseline]   open every route in headless Chromium, fail on errors; --baseline compares each route's fixed view with stored screenshots
//   orbcraft-site licensing-template record.json       print a docs/licensing.md from a record
//   orbcraft-site size [--json]             the first screen's files and sizes (over firstScreen's budget: a warning), its data apart, and the whole build (upload)
//   orbcraft-site perf [--runs 5] [--preset mobile] [--pages /,/map] [--origin url] [--json out.json] [--interact default|steps.json] [--stages stages.json] [--compress 3]   measure pages (./perf) with the site's stages; medians over perf.budgets are warnings
//   orbcraft-site lighthouse [--runs 3] [--preset mobile|desktop] [--pages /,/map] [--categories performance,seo] [--min-score 0.9] [--origin url] [--json out.json]   Lighthouse scores of pages (needs the lighthouse package); scores under --min-score are warnings
//   orbcraft-site upload [--json]           what the build uploads, in all and by top folder (after precompress)
//   common: --help (or -h, also after a command), --config path (default site.config.mjs, .js or .ts in the working directory); pages may be written
//   without their slash (--pages map,about), which Git Bash leaves alone (it rewrites /map into a Windows path; that is undone too)
import {readFileSync} from 'node:fs'

const site = await import(new URL('../dist/site.js', import.meta.url).href)

function parse(argv: string[]) {
  const args: {_: string[]; [key: string]: string[] | string | true | undefined} = {_: []}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') { args.help = true; continue }
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=', 2)
      if (inline !== undefined) args[key] = inline
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') && key !== 'check' && key !== 'write' && key !== 'static' && key !== 'update-baseline' && !(key === 'json' && argv[0] !== 'perf' && argv[0] !== 'lighthouse')) args[key] = argv[++i]
      else args[key] = true
    } else args._.push(arg)
  }
  return args
}

// The usage: the header's lines that show the commands; one command's lines for `orbcraft-site <command> --help`.
const HEADER = readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1)
const USAGE = HEADER.slice(0, HEADER.findIndex(line => !line.startsWith('//'))).slice(3).map(line => line.slice(3))
const COMMON = USAGE.findIndex(line => line.trim().startsWith('common:'))
const usage = (command?: string) => 'Usage: orbcraft-site <command> [options]\n' + (command ? [...USAGE.filter(line => line.trim().startsWith(`orbcraft-site ${command} `)), ...USAGE.slice(COMMON)] : USAGE).join('\n')

const print = (issues: readonly {severity: string; checker: string; file?: string; message: string}[]) => {
  for (const issue of issues) console[issue.severity === 'error' ? 'error' : 'warn'](`${issue.severity} ${issue.checker}${issue.file ? ` ${issue.file}` : ''}: ${issue.message}`)
}

const COMMANDS = ['vercel', 'precompress', 'check', 'serve', 'smoke', 'licensing-template', 'size', 'perf', 'lighthouse', 'upload']
const FLAGS = new Set(['help', 'config', 'check', 'write', 'json', 'quality', 'port', 'shots', 'origin', 'runs', 'preset', 'pages', 'interact', 'compress', 'static',
  'dir', 'extensions', 'others', 'gzip-fallback', 'baseline', 'update-baseline', 'stages', 'categories', 'min-score'])
const list = (value: unknown) => typeof value === 'string' ? value.split(',').map(each => each.trim().replace(/^\./, '')).filter(Boolean) : undefined
const pct = (ratio: number) => `${(ratio * 100).toFixed(ratio < 0.01 ? 2 : 1)}%`
const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`

async function main() {
  const args = parse(process.argv.slice(2))
  const [command, ...rest] = args._
  const unknown = Object.keys(args).filter(key => key !== '_' && !FLAGS.has(key))
  if (unknown.length) { console.error(`orbcraft-site: unknown flag --${unknown[0]}\n${usage(COMMANDS.includes(command) ? command : undefined)}`); return 2 }
  // --help prints to stdout and succeeds; no command or an unknown one prints to stderr (2 for an unknown one).
  if (args.help) { console.log(usage(COMMANDS.includes(command) ? command : undefined)); return 0 }
  if (!COMMANDS.includes(command)) {
    console.error(command ? `orbcraft-site: unknown command ${command}\n${usage()}` : usage())
    return command ? 2 : 0
  }
  if (command === 'licensing-template') {
    if (!rest[0]) throw new Error('orbcraft-site licensing-template: pass a record (JSON)')
    process.stdout.write(site.licensingTemplate(JSON.parse(readFileSync(rest[0], 'utf8'))))
    return 0
  }
  // 0.25.0 (solar): one folder precompressed without a configuration, for a site that writes its own vercel.json.
  if (command === 'precompress' && typeof args.dir === 'string') {
    const others = args.others === undefined ? undefined : String(args.others)
    if (others !== undefined && others !== 'keep' && others !== 'error') throw new Error(`orbcraft-site precompress: --others ${others} is not keep or error`)
    const result = await site.precompressAssets({dir: args.dir, quality: args.quality === undefined ? undefined : Number(args.quality), extensions: list(args.extensions),
      gzipFallback: list(args['gzip-fallback']), others: others as 'keep' | 'error' | undefined})
    console.log(`${args.dir}: ${result.files.length} files, ${result.bytes} → ${result.brotli} B; uploads ${kib(result.upload)} for ${kib(result.bytes)} as built (${result.br}, ${result.identity})`)
    return 0
  }
  const config = await site.loadSiteConfig(typeof args.config === 'string' ? args.config : undefined)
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
      const flat = result?.files.filter((file: {bytes: number; brotli: number}) => file.bytes >= 1024 && file.brotli >= file.bytes * 0.98) ?? []
      if (flat.length) console.warn(`${path}: ${flat.length} files do not shrink (already compressed?): ${flat.slice(0, 3).map((file: {path: string}) => file.path).join(', ')}${flat.length > 3 ? ', …' : ''}`)
      if (result) {
        const zipped = result.files.filter((file: {fallbackEncoding?: string}) => file.fallbackEncoding === 'gzip')
        console.log(`${path}: uploads ${kib(result.upload)} for ${kib(result.bytes)} as built${zipped.length ? ` (${zipped.length} fallbacks stored gzip)` : ''}`)
      }
    }
    const upload = site.uploadSize(site.siteOutputDir(config))
    console.log(`upload: ${upload.files} files, ${kib(upload.bytes)}`)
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
  const dir = site.siteOutputDir(config)
  // 0.24.0: --compress <quality> compresses on the fly (3 is Vercel's own Brotli); a Content-Encoding the rules give a
  // file not stored that way (a build not yet precompressed) is left off, said once.
  const compress = args.compress === undefined ? undefined : Number(args.compress === true ? 3 : args.compress)
  let told = false
  const serveOptions = {...(compress === undefined ? {} : {compress}), onUndeclared: (path: string, encoding: string) => {
    if (!told) { told = true; console.warn(`${path}: the rules say Content-Encoding: ${encoding}, but the build has no such copy (not precompressed?); sent as it is`) }
  }}
  if (command === 'upload') {
    const upload = site.uploadSize(dir)
    if (args.json) console.log(JSON.stringify(upload, null, 2))
    else {
      for (const [folder, bytes] of Object.entries<number>(upload.byFolder).sort((a, b) => b[1] - a[1])) console.log(`${kib(bytes).padStart(12)}  ${folder}`)
      console.log(`upload: ${upload.files} files, ${kib(upload.bytes)}`)
    }
    return 0
  }
  if (command === 'size') {
    const precompressed = config.vercel === false ? undefined : site.precompressedFolders(config.vercel ?? {}).map((folder: {path: string}) => folder.path)
    const report = site.measureFirstScreen(dir, {precompressed, ...(config.firstScreen || {})})
    const upload = site.uploadSize(dir)
    if (args.json) console.log(JSON.stringify({...report, upload}, null, 2))
    else {
      console.log('upload: ' + upload.files + ' files, ' + kib(upload.bytes) + ' (the whole build; orbcraft-site upload by folder)')
      for (const file of report.files) console.log(`${kib(file.size).padStart(10)}  ${kib(file.raw).padStart(10)} raw  ${file.path}`)
      for (const file of report.data) console.log(`${kib(file.size).padStart(10)}  ${kib(file.raw).padStart(10)} raw  ${file.path} (data, ${file.sent})`)
      if (report.data.length) console.log(`first-screen data: ${report.data.length} files, ${kib(report.dataTotal)}${report.budget.data === undefined ? '' : ` of ${kib(report.budget.data)}`} (not in the total)`)
      print(report.issues)
      const limit = report.budget.total === undefined ? '' : ` of ${kib(report.budget.total)}`
      const overBudget = report.issues.some((issue: {message: string}) => / > budget /.test(issue.message))
      console.log(`first screen (${report.from}, ${report.encoding}): ${report.files.length} files, ${kib(report.total)}${limit} — js ${kib(report.byKind.js)}, css ${kib(report.byKind.css)}${overBudget ? ' — over budget' : ''}${report.ok ? '' : ' — failed'}`)
    }
    return report.ok ? 0 : 1
  }
  if (command === 'perf') {
    const options = config.perf ?? {}
    const {pagePaths} = await import('./phone-perf.mjs')
    const pages = args.pages !== undefined ? pagePaths(args.pages === true ? '/' : String(args.pages)) : options.pages ?? config.routes
    const interactions = args.interact === undefined ? options.interactions
      : args.interact === true || args.interact === 'default' ? {...(options.interactions && !Array.isArray(options.interactions) && typeof options.interactions === 'object' ? options.interactions : {})}
      : JSON.parse(/^\s*[[{]/.test(String(args.interact)) ? String(args.interact) : readFileSync(String(args.interact), 'utf8'))
    const stages = args.stages === undefined ? options.stages : JSON.parse(/^\s*[[{]/.test(String(args.stages)) ? String(args.stages) : readFileSync(String(args.stages), 'utf8'))
    const report = await site.measureSite({...options, interactions, pages, ...(stages ? {stages: Array.isArray(stages) ? stages : [stages]} : {}), runs: args.runs === undefined ? options.runs : Number(args.runs), preset: args.preset ? String(args.preset) : options.preset,
      ...(args.origin ? {origin: String(args.origin)} : {dist: dir, vercel, serveOptions}),
      onPage: (row: import('../../scripts/phone-perf.mjs').PageMeasure) => console.log(`${row.page} (${row.preset}, ${row.runs} runs): FCP ${row.fcp} ms, LCP ${row.lcp} ms, ${row.markName ? `${row.markName} ${row.mark} ms (${row.marked}/${row.runs}), ` : ''}TBT ${row.tbt} ms, ${row.kb} kB (${row.scriptKb} kB script), ${row.requests} requests${
        row.stages ? Object.entries(row.stages).map(([name, stage]) => `\n  stage ${name}: ${stage.ms} ms (${stage.reached}/${row.runs})`).join('') : ''}${
        row.interactions ? row.interactions.map(step => `\n  ${step.name}: latency p95 ${step.latencyP95} ms (max ${step.latencyMax}), frame gap p95 ${step.frameGapP95} ms, blocking ${step.blockingMs} ms${step.untilMs !== undefined ? `, until ${step.untilMs} ms` : ''}${step.failed ? `, ${step.failed} failed: ${step.error}` : ''}`).join('') : ''}`)})
    print(report.issues)
    if (typeof args.json === 'string') (await import('node:fs')).writeFileSync(args.json, JSON.stringify(report.measures, null, 2) + '\n')
    console.log(`perf: ${report.measures.length} pages, ${report.issues.length} issues`)
    return report.ok ? 0 : 1
  }
  if (command === 'lighthouse') {
    const options = config.lighthouse ?? {}
    const {pagePaths} = await import('./phone-perf.mjs')
    const pages = args.pages !== undefined ? pagePaths(args.pages === true ? '/' : String(args.pages)) : options.pages ?? config.perf?.pages ?? config.routes
    const report = await site.measureLighthouse({...options, ...(pages ? {pages} : {}), ...(args.runs === undefined ? {} : {runs: Number(args.runs)}), ...(args.preset ? {preset: String(args.preset)} : {}),
      ...(args.categories ? {categories: list(args.categories)} : {}), ...(args['min-score'] ? {minScores: Number(args['min-score'])} : {}),
      ...(args.origin ? {origin: String(args.origin)} : {dist: dir, vercel, serveOptions}),
      onPage: (row: {page: string; preset: string; runs: number; failed: number; scores: Record<string, number | null>; metrics: Record<string, number | null>; version?: string}) => console.log(`${row.page} (${row.preset}, ${row.runs} runs${row.failed ? `, ${row.failed} failed` : ''}): ${
        Object.entries(row.scores).map(([name, score]) => `${name} ${score === null ? '–' : Math.round(score * 100)}`).join(', ')}; FCP ${row.metrics.fcp} ms, LCP ${row.metrics.lcp} ms, TBT ${row.metrics.tbt} ms, CLS ${row.metrics.cls === null ? '–' : row.metrics.cls.toFixed(3)}${row.version ? ` (Lighthouse ${row.version})` : ''}`)})
    print(report.issues)
    if (typeof args.json === 'string') (await import('node:fs')).writeFileSync(args.json, JSON.stringify(report.rows, null, 2) + '\n')
    console.log(`lighthouse: ${report.rows.length} pages, ${report.issues.length} issues`)
    return report.ok ? 0 : 1
  }
  if (command === 'serve') {
    const served = args.static ? await site.serveStatic(dir, {...serveOptions, port: Number(args.port ?? 0)})
      : await site.serveVercel({...serveOptions, dir, config: vercel, port: Number(args.port ?? 0)})
    console.log(`serving ${dir} ${args.static ? 'as it is' : 'as vercel.json says'}${compress === undefined ? '' : `, Brotli ${compress} on the fly`} on ${served.origin}`)
    await new Promise(() => {})
  }
  if (command === 'smoke') {
    const smoke = config.smoke ?? {}
    const routes = smoke.routes ?? config.routes
    if (!routes?.length) throw new Error('orbcraft-site smoke: no routes (smoke.routes or routes in site.config)')
    // 0.25.0: --baseline [dir] (default the configuration's smoke.baseline.dir, else .local/baseline), --update-baseline.
    const configured = smoke.baseline
    const baselineDir = typeof args.baseline === 'string' ? args.baseline : configured?.dir ?? (args.baseline || args['update-baseline'] ? '.local/baseline' : undefined)
    const baseline = baselineDir === undefined ? undefined : {...configured, dir: (await import('node:path')).resolve(config.root, baselineDir), ...(args['update-baseline'] ? {update: true} : {})}
    const report = await site.runSmoke({...smoke, routes, ...(baseline ? {baseline} : {}), ...(args.origin ? {origin: String(args.origin)} : {dir, vercel, ...(args.static ? {serve: 'static'} : {}), serveOptions: {...smoke.serveOptions, ...serveOptions}}),
      screenshots: args.shots ? String(args.shots) : smoke.screenshots,
      onPage: (page: {problems: string[]; viewport: string; path: string; ms: number; baseline?: {status: string; diff?: {ratio: number}}; steps?: unknown[]}) => console.log(`${page.problems.length ? 'FAIL' : 'ok  '} ${page.viewport} ${page.path} (${page.ms} ms)${page.steps ? `, ${page.steps.length} steps` : ''}${
        page.baseline ? `, baseline ${page.baseline.status}${page.baseline.diff ? ` (${pct(page.baseline.diff.ratio)} differ)` : ''}` : ''}`)})
    if (report.problems.length) console.error(report.problems.join('\n'))
    if (report.closed?.killed) console.warn('the browser did not close in time; its process tree was ended')
    if (report.baselines) console.log(`baseline ${baseline!.dir}: ${Object.entries<string[]>(report.baselines).filter(([, views]) => views.length).map(([status, views]) => `${views.length} ${status}`).join(', ') || 'no views'}`)
    if (report.skipped) console.log(`smoke skipped: ${report.skipped}`)
    console.log(`smoke: ${report.pages.length} page loads, ${report.problems.length} problems`)
    return report.ok ? 0 : 1
  }
  throw new Error(`orbcraft-site: unknown command ${command}`)
}

// The command ends once it has reported, whatever handles a browser or a socket left open.
main().then(code => process.exit(code), error => { console.error(error?.message ?? error); process.exit(1) })
