// The site kit of this checkout against the one a site has installed, on the site's real build (0.19.0,
// docs/sitekit-0190.md): `orbcraft-site check` and `smoke` as the site runs them (its installed package, its
// site.config.mjs), then the same configuration through this checkout's ./site, and with the 0.19.0 options a
// map-only site never deployed would set (deploy: false, namesOnly: true). Also ./perf's measurePages (old: commit 13ca747's
// scripts/phone-perf.mjs, new: this one) on the home page served as vercel.json says. Read only: nothing is written
// into the site (no screenshots, no vercel.json); the scratch copy of the old ./perf goes to .local/.
//
//   bun run build:lib && bun tools/perf/sitekit-0190.ts D:/repo/dune-atlas D:/repo/nirn-atlas D:/repo/teyvat-atlas [--runs 3] [--perf-runs 3]
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {median as statsMedian} from '../../src/perf/stats'

const root = fileURLToPath(new URL('../../', import.meta.url))
const args = process.argv.slice(2)
const option = (name: string, fallback: number) => {const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : fallback}
const runs = option('--runs', 3), perfRuns = option('--perf-runs', 3)
const sites = args.filter((arg, i) => !arg.startsWith('--') && !args[i - 1]?.startsWith('--')).map(dir => resolve(dir))
const site: typeof import('../../src/site/index') = await import(pathToFileURL(join(root, 'dist', 'site.js')).href)
const perfNew = await import(pathToFileURL(join(root, 'scripts', 'phone-perf.mjs')).href)
mkdirSync(join(root, '.local'), {recursive: true})
const oldPerfFile = join(root, '.local', 'phone-perf-next.mjs')
// The last checked-in JS revision remains reproducible after the switch to TypeScript.
const baseline = spawnSync('git', ['show', '13ca747ef5345dec92ce8d10c825d5f5789254ba:scripts/phone-perf.mjs'], {cwd: root, encoding: 'utf8'})
if (baseline.status !== 0) throw baseline.error ?? new Error(baseline.stderr)
writeFileSync(oldPerfFile, baseline.stdout)
const perfOld = await import(pathToFileURL(oldPerfFile).href)

const median = (values: number[]) => statsMedian(values) ?? 0
const time = async <T>(n: number, f: () => Promise<T> | T) => {const out = []; let last!: T; for (let i = 0; i < n; i++) {const t = performance.now(); last = await f(); out.push(performance.now() - t)} return {ms: Math.round(median(out)), last}}
const installed = (dir: string) => join(dir, 'node_modules', '@dajiaohuang', 'orbcraft', 'scripts', 'site.mjs')
const cli = (dir: string, command: string[]) => {
  const t = performance.now()
  const run = spawnSync(process.execPath, [installed(dir), ...command], {cwd: dir, encoding: 'utf8', timeout: 600000})
  const text = `${run.stdout}\n${run.stderr}`
  return {ms: Math.round(performance.now() - t), status: run.status, errors: (text.match(/^error /gm) ?? []).length, warnings: (text.match(/^warning /gm) ?? []).length,
    last: text.trim().split('\n').filter(line => /^(checks|smoke)/.test(line)).pop() ?? text.trim().split('\n').pop()}
}
const summary = (report: {ok: boolean; issues: {severity: string}[]}) => `${report.ok ? 'ok' : 'failed'}, ${report.issues.filter(i => i.severity === 'error').length} errors, ${report.issues.filter(i => i.severity === 'warning').length} warnings`

for (const dir of sites) {
  const name = dir.split(/[\\/]/).pop()
  const module = await import(pathToFileURL(join(dir, 'site.config.mjs')).href)
  const config = {root: dir, configFile: 'site.config.mjs', ...module.default}
  const row: Record<string, unknown> = {site: name}
  // check
  const checkBefore = []
  for (let i = 0; i < runs; i++) checkBefore.push(cli(dir, ['check']))
  row.checkBefore = {ms: median(checkBefore.map(r => r.ms)), status: checkBefore[0].status, errors: checkBefore[0].errors, warnings: checkBefore[0].warnings}
  const after = await time(runs, () => site.runSiteChecks(config))
  row.checkAfter = {ms: after.ms, result: summary(after.last), ran: after.last.ran.join(','), issues: after.last.issues.map(i => `${i.severity} ${i.checker} ${i.file ?? ''}: ${i.message}`.slice(0, 160))}
  const local = await time(runs, () => site.runSiteChecks({...config, deploy: false, namesOnly: true}))
  row.checkLocalNamesOnly = {ms: local.ms, result: summary(local.last), ran: local.last.ran.join(','), issues: local.last.issues.map(i => `${i.severity} ${i.checker} ${i.file ?? ''}: ${i.message}`.slice(0, 160))}
  const names = await time(runs, () => site.checkNamesOnly(join(dir, 'dist'), site.listOutput(join(dir, 'dist')), {}))
  row.namesOnlyBuild = {ms: names.ms, files: site.listOutput(join(dir, 'dist')).filter((f: string) => /\.json$/.test(f) && !/-br\//.test(f)).length, issues: names.last.length}
  // smoke
  const smokeBefore = cli(dir, ['smoke'])
  row.smokeBefore = {ms: smokeBefore.ms, status: smokeBefore.status, result: smokeBefore.last}
  const smoke = config.smoke ?? {}
  const t = performance.now()
  const report = await site.runSmoke({...smoke, routes: smoke.routes ?? config.routes, dir: join(dir, 'dist'), vercel: site.siteServeConfig(config) ?? undefined, screenshots: undefined})
  row.smokeAfter = {ms: Math.round(performance.now() - t), ok: report.ok, pages: report.pages.length, problems: report.problems.slice(0, 5), closed: report.closed}
  // perf: the home page, served as deployed, old and new ./perf alternately.
  const served = await site.serveVercel({dir: join(dir, 'dist'), config: site.siteServeConfig(config) ?? undefined})
  try {
    const measures: Record<string, {ms: number; fcp: number | null; mark: number | null; tbt: number | null; failed: number}[]> = {old: [], new: []}
    for (const [label, perf] of [['old', perfOld], ['new', perfNew], ['old', perfOld], ['new', perfNew]]) {
      const t0 = performance.now()
      const [page] = await perf.measurePages({origin: served.origin, pages: ['/'], runs: perfRuns, preset: 'mobile'})
      measures[label].push({ms: Math.round(performance.now() - t0), fcp: page.fcp, mark: page.mark, tbt: page.tbt, failed: page.failed ?? 0})
    }
    row.perf = measures
  } finally { await served.close() }
  console.log(JSON.stringify(row))
}
if (existsSync(oldPerfFile)) (await import('node:fs')).rmSync(oldPerfFile)
process.exit(0)
