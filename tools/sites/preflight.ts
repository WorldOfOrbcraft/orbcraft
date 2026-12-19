/**
 * Pre-flight site typecheck (0.43): before a release is tagged, install the packed tarball into a scratch checkout of
 * every site tools/sites/upgrade.ts would upgrade and run that site's typecheck, so an entry that moved or a type that
 * changed is found while it can still be fixed (0.42 moved `fastInverse` and broke evo-neon after the tag).
 *
 *   bun tools/sites/preflight.ts --tarball <dajiaohuang-orbcraft-X.tgz>
 *     [--root D:/repo] [--config .local/sites.json] [--sites a,b] [--jobs N] [--scratch <dir>] [--keep]
 *     [--no-generated] [--allow-breaking] [--timeout-min 15] [--build]
 *
 * The site repositories are not modified: each site's HEAD is checked out with `git worktree add --detach` under the
 * scratch directory (default: the system temp folder, away from any node_modules a module lookup could fall back to),
 * its orbcraft dependency is pointed at the tarball, `bun install` runs there, then `bun run typecheck` when the site
 * has that script, else `tsc -b` for a tsconfig.json of project references and `tsc --noEmit -p tsconfig.json`
 * otherwise. Uncommitted changes in a site are not part of the check, but the ignored files a site generates for its
 * own typecheck (src/generated/*.json and the like) are copied from its working directory into the worktree first:
 * code and JSON only, outside node_modules, build output and public assets, at most 64 MB (`--no-generated` skips
 * this). The worktrees are removed at the end (`--keep` leaves them for inspection; remove them with
 * `git worktree remove --force <dir>` in the site).
 *
 * A failing site is checked again on its own dependency (its package.json and bun.lock as committed), and only the
 * diagnostics that the release adds count against it:
 *   ok        typecheck passes with the tarball
 *   breaks    the tarball adds diagnostics (or the site's own dependency could not be installed to compare)
 *   failing   it fails as much on its own dependency: not the release's doing, reported and not blocking
 *   error     the scratch checkout or the install with the tarball failed: nothing could be checked
 *   skipped   no typecheck script and no tsconfig.json, or the dependency is not a tarball
 * The command exits 1 when a site breaks or errs, unless --allow-breaking.
 *
 * `--build` (0.44, off by default, also in tools/release.ts) runs the site's `build` script as well, in the same
 * worktree after its typecheck, and judges it the same way: a build that fails with the tarball is run again on the
 * site's own dependency, so `build.status` is ok, breaks, failing (fails there too), error or skipped (no build
 * script). A build that breaks or errs blocks like a typecheck. Builds take longer than typechecks and some need data
 * outside git (public/packs and the like): those fail on both dependencies and are reported as failing.
 */
import {spawn, spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync} from 'node:fs'
import {availableParallelism, tmpdir} from 'node:os'
import {basename, dirname, extname, join, resolve} from 'node:path'
import {NAME_RE, argValue, discoverSites, loadSites, orbcraftSpec, type SitesConfig} from './sites'

export type PreflightStatus = 'ok' | 'breaks' | 'failing' | 'error' | 'skipped'
export interface PreflightResult {
  site: string
  status: PreflightStatus
  /** The site commit that was checked. */
  sha?: string
  /** The orbcraft version the site is on. */
  from?: string
  command?: string
  seconds: number
  detail: string
  /** Diagnostics present with the tarball and absent on the site's own dependency (at most 50). */
  added?: string[]
  /** With `build`: the site's build, judged as the typecheck is. */
  build?: PreflightBuild
  log: string
}
export interface PreflightBuild {
  status: PreflightStatus
  command?: string
  seconds: number
  detail: string
  /** The last lines of the failing build's output with the tarball. */
  tail?: string[]
}
export interface PreflightOptions {
  tarball: string
  root: string
  config: SitesConfig
  /** Exactly these sites (config exclusions are then ignored). */
  sites?: string[]
  jobs?: number
  /** Where the worktrees go; a new folder inside it per run. */
  scratch?: string
  keep?: boolean
  /** Copy the site's ignored generated code and JSON into the worktree (default true). */
  generated?: boolean
  timeoutMs?: number
  /** Also run each site's `build` script (default false). */
  build?: boolean
  print?: (line: string) => void
}

const ANSI = /\x1b\[[0-9;]*m/g
/** TypeScript diagnostics of a log, one line each: `file(line,col): error TSxxxx: message` (also from pretty output). */
export function diagnostics(text: string): string[] {
  const out = new Set<string>()
  for (const raw of text.replace(ANSI, '').split(/\r?\n/)) {
    const line = raw.trim()
    let m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line)
    if (m) {out.add(`${m[1].replaceAll('\\', '/')}(${m[2]},${m[3]}): ${m[4]}: ${m[5]}`); continue}
    m = /^(.+?):(\d+):(\d+) - error (TS\d+): (.*)$/.exec(line)
    if (m) out.add(`${m[1].replaceAll('\\', '/')}(${m[2]},${m[3]}): ${m[4]}: ${m[5]}`)
  }
  return [...out]
}

/** Runs a shell command in `cwd`, appending its output to `log`; stops the process tree this call started on timeout. */
function run(cwd: string, cmd: string, log: string, timeoutMs: number): Promise<{ok: boolean; code: number; output: string}> {
  appendFileSync(log, `$ ${cmd}   (in ${cwd})\n`)
  return new Promise(done => {
    let output = '', timedOut = false
    const child = spawn(cmd, {cwd, shell: true, env: {...process.env, CI: '1', FORCE_COLOR: '0'}})
    const timer = setTimeout(() => {
      timedOut = true
      if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {stdio: 'ignore'})
      else child.kill('SIGKILL')
    }, timeoutMs)
    const take = (d: Buffer) => {const s = d.toString(); output += s; appendFileSync(log, s)}
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('close', code => {
      clearTimeout(timer)
      appendFileSync(log, `\nexit ${code}${timedOut ? ` (stopped after ${timeoutMs / 60000} min)` : ''}\n\n`)
      done({ok: code === 0 && !timedOut, code: code ?? -1, output})
    })
  })
}

function git(cwd: string, args: string[]): {ok: boolean; out: string; err: string} {
  const r = spawnSync('git', args, {cwd, encoding: 'utf8'})
  return {ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim()}
}

const GENERATED_EXTENSIONS = new Set(['.json', '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'])
const NOT_GENERATED = new Set(['node_modules', 'dist', 'build', 'out', 'public', 'coverage', '.vercel', '.next', '.turbo', '.cache', '.git', '.local', 'scratchpad', 'artifacts'])
const GENERATED_LIMIT = 64 << 20
/**
 * Copies the ignored code and JSON files of a site's working directory into its worktree (read only on the site's side):
 * what its data scripts generated for the typecheck, which a fresh checkout lacks. Returns the number of files.
 */
export function copyGenerated(site: string, worktree: string): {files: number; bytes: number; skipped: string[]} {
  const listed = git(site, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'])
  let files = 0, bytes = 0
  const skipped: string[] = []
  const copy = (rel: string) => {
    if (!GENERATED_EXTENSIONS.has(extname(rel)) || rel.endsWith('.tsbuildinfo') || basename(rel).startsWith('.env')) return
    const from = join(site, rel), size = statSync(from).size
    if (bytes + size > GENERATED_LIMIT) {skipped.push(rel); return}
    mkdirSync(dirname(join(worktree, rel)), {recursive: true})
    copyFileSync(from, join(worktree, rel))
    files++; bytes += size
  }
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(site, rel), {withFileTypes: true})) {
      const child = `${rel}${entry.name}`
      if (entry.isDirectory()) {if (!NOT_GENERATED.has(entry.name)) walk(`${child}/`)}
      else if (entry.isFile()) copy(child)
    }
  }
  if (listed.ok) for (const rel of listed.out.split('\0').filter(Boolean)) {
    if (NOT_GENERATED.has(rel.split('/')[0].replace(/\/$/, ''))) continue
    if (rel.endsWith('/')) walk(rel)
    else if (existsSync(join(site, rel))) copy(rel)
  }
  return {files, bytes, skipped}
}

/** The build of a checkout: its `build` script, or undefined. */
export function buildCommand(pkg: {scripts?: Record<string, string>}): string | undefined {
  return pkg.scripts?.build ? 'bun run build' : undefined
}

const tailOf = (output: string, lines = 12) => output.replace(ANSI, '').trimEnd().split(/\r?\n/).slice(-lines)

/** The typecheck of a checkout: its script, else tsc on its tsconfig.json; undefined when it has neither. */
export function typecheckCommand(dir: string, pkg: {scripts?: Record<string, string>}): string | undefined {
  if (pkg.scripts?.typecheck) return 'bun run typecheck'
  const tsconfig = join(dir, 'tsconfig.json')
  if (!existsSync(tsconfig)) return undefined
  // Comments and trailing commas are allowed in a tsconfig; only the presence of references matters here.
  return /"references"\s*:/.test(readFileSync(tsconfig, 'utf8')) ? 'bunx tsc -b' : 'bunx tsc --noEmit -p tsconfig.json'
}

async function checkSite(site: string, options: PreflightOptions, runDir: string, logDir: string): Promise<PreflightResult> {
  const started = performance.now(), dir = join(options.root, site), log = join(logDir, `${site}.log`)
  const timeout = options.timeoutMs ?? 15 * 60_000
  const done = (r: Omit<PreflightResult, 'site' | 'seconds' | 'log'>): PreflightResult => ({site, ...r, seconds: Math.round((performance.now() - started) / 100) / 10, log})
  writeFileSync(log, `pre-flight ${site} against ${options.tarball}\n\n`)
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const spec = orbcraftSpec(pkg)
  if (!spec || !NAME_RE.test(spec) || !(spec.startsWith('file:') || spec.startsWith('https://'))) return done({status: 'skipped', detail: `dependency is ${spec}`})
  const from = NAME_RE.exec(spec)![1]
  const head = git(dir, ['rev-parse', 'HEAD'])
  if (!head.ok) return done({status: 'error', from, detail: `git rev-parse HEAD: ${head.err}`})
  const sha = head.out.slice(0, 12)
  const command = typecheckCommand(dir, pkg)
  if (!command) return done({status: 'skipped', sha, from, detail: 'no typecheck script and no tsconfig.json'})
  const wt = join(runDir, site)
  const add = git(dir, ['worktree', 'add', '--detach', wt, 'HEAD'])
  if (!add.ok) return done({status: 'error', sha, from, command, detail: `git worktree add: ${add.err}`})
  try {
    // The tarball in place of the site's orbcraft, wherever the spec stands (dependencies, overrides).
    if (options.generated !== false) {
      const copied = copyGenerated(dir, wt)
      appendFileSync(log, `copied ${copied.files} ignored generated files (${(copied.bytes / 1048576).toFixed(1)} MB) from ${dir}${copied.skipped.length ? `; over the limit: ${copied.skipped.join(', ')}` : ''}\n\n`)
    }
    const tarball = resolve(options.tarball).replaceAll('\\', '/')
    const pkgPath = join(wt, 'package.json')
    writeFileSync(pkgPath, readFileSync(pkgPath, 'utf8').split(`"${spec}"`).join(`"file:${tarball}"`))
    const install = await run(wt, 'bun install', log, timeout)
    if (!install.ok) return done({status: 'error', sha, from, command, detail: `bun install with the tarball exited ${install.code}`})
    const next = await run(wt, command, log, timeout)
    const built = options.build ? buildCommand(pkg) : undefined
    const buildStarted = performance.now()
    const withTarball = built ? await run(wt, built, log, timeout) : undefined
    const buildSeconds = () => Math.round((performance.now() - buildStarted) / 100) / 10
    const skippedBuild: PreflightBuild | undefined = options.build && !built ? {status: 'skipped', seconds: 0, detail: 'no build script'} : undefined
    if (next.ok && (!withTarball || withTarball.ok)) {
      const build = withTarball ? {status: 'ok' as const, command: built, seconds: buildSeconds(), detail: 'build passes'} : skippedBuild
      return done({status: 'ok', sha, from, command, detail: 'typecheck passes', ...(build ? {build} : {})})
    }
    const after = next.ok ? [] : diagnostics(next.output)
    // The same checkout on the site's own dependency, to keep the release's diagnostics (and build failures) apart from earlier ones.
    appendFileSync(log, `--- the site's own dependency (${from}) ---\n`)
    git(wt, ['checkout', '--', 'package.json', ...(existsSync(join(wt, 'bun.lock')) ? ['bun.lock'] : [])])
    let own = await run(wt, 'bun install --frozen-lockfile', log, timeout)
    if (!own.ok) own = await run(wt, 'bun install', log, timeout)
    let build = skippedBuild
    if (withTarball?.ok) build = {status: 'ok', command: built, seconds: buildSeconds(), detail: 'build passes'}
    else if (withTarball) {
      const seconds = buildSeconds(), tail = tailOf(withTarball.output)
      if (!own.ok) build = {status: 'breaks', command: built, seconds, detail: `build exits ${withTarball.code} with the tarball; the site's own dependency could not be installed to compare`, tail}
      else {
        const before = await run(wt, built!, log, timeout)
        build = before.ok ? {status: 'breaks', command: built, seconds, detail: `build passes on ${from} and exits ${withTarball.code} with the tarball`, tail}
          : {status: 'failing', command: built, seconds, detail: `build fails on ${from} as well (exit ${before.code} there, ${withTarball.code} with the tarball)`, tail}
      }
    }
    const result = (r: Omit<PreflightResult, 'site' | 'seconds' | 'log' | 'build'>) => done({...r, ...(build ? {build} : {})})
    if (next.ok) return result({status: 'ok', sha, from, command, detail: 'typecheck passes'})
    if (!own.ok) return result({status: 'breaks', sha, from, command, detail: `typecheck fails with the tarball (${after.length} diagnostics); the site's own dependency could not be installed to compare`, added: after.slice(0, 50)})
    const before = await run(wt, command, log, timeout)
    if (before.ok) return result({status: 'breaks', sha, from, command, detail: `typecheck passes on ${from} and fails with the tarball (${after.length} diagnostics)`, added: after.slice(0, 50)})
    const earlier = new Set(diagnostics(before.output)), added = after.filter(d => !earlier.has(d))
    if (added.length) return result({status: 'breaks', sha, from, command, detail: `${added.length} diagnostics more than on ${from} (${earlier.size} there already)`, added: added.slice(0, 50)})
    if (!after.length && !earlier.size && next.code !== before.code) return result({status: 'breaks', sha, from, command, detail: `typecheck exits ${next.code} with the tarball and ${before.code} on ${from}, without diagnostics`})
    return result({status: 'failing', sha, from, command, detail: `fails on ${from} as well (${earlier.size} diagnostics, none added)`})
  } catch (error) {
    return done({status: 'error', sha, from, command, detail: (error as Error).message})
  } finally {
    if (!options.keep) {
      const removed = git(dir, ['worktree', 'remove', '--force', wt])
      if (!removed.ok) {
        rmSync(wt, {recursive: true, force: true, maxRetries: 3})
        git(dir, ['worktree', 'prune'])
      }
    }
  }
}

/** Checks every site (in parallel, `jobs` at a time) and prints one line per site and a summary. */
export async function preflight(options: PreflightOptions): Promise<{results: PreflightResult[]; blocking: PreflightResult[]; logDir: string}> {
  const print = options.print ?? console.log
  const tarball = resolve(options.tarball)
  if (!existsSync(tarball) || !NAME_RE.test(basename(tarball))) throw Error(`tarball not found or not named dajiaohuang-orbcraft-<version>.tgz: ${tarball}`)
  const version = NAME_RE.exec(basename(tarball))![1]
  const sites = discoverSites(options.root, options.config, options.sites)
  const stamp = `${version}-${Date.now()}`
  // The long form of the folder: Windows may give the temp folder as an 8.3 name (C:\Users\DAJIAO~1\…), and a build
  // that mixes it with the long name its tools resolve (vite's HTML entry) computes paths that leave its root (0.44).
  const scratch = resolve(options.scratch ?? tmpdir())
  mkdirSync(scratch, {recursive: true})
  const runDir = join(realpathSync.native(scratch), `orbcraft-preflight-${stamp}`)
  const logDir = join(runDir, 'logs')
  mkdirSync(logDir, {recursive: true})
  const jobs = Math.max(1, Math.min(options.jobs ?? Math.max(2, Math.min(6, availableParallelism() >> 1)), sites.length || 1))
  print(`pre-flight: orbcraft ${version} → typecheck${options.build ? ' and build' : ''} of ${sites.length} sites under ${options.root}, ${jobs} at a time; worktrees and logs in ${runDir}`)
  const results: PreflightResult[] = []
  let next = 0
  await Promise.all(Array.from({length: jobs}, async () => {
    while (next < sites.length) {
      const site = sites[next++]
      const r = await checkSite(site, {...options, tarball}, runDir, logDir)
      results.push(r)
      print(`${r.status.padEnd(8)} ${site}${r.from ? ` (${r.from}${r.sha ? ` @ ${r.sha}` : ''})` : ''}: ${r.detail} [${r.seconds} s]`)
      for (const d of r.added?.slice(0, 5) ?? []) print(`         + ${d}`)
      if ((r.added?.length ?? 0) > 5) print(`         … ${r.added!.length - 5} more in ${r.log}`)
      if (r.build) print(`  build ${r.build.status.padEnd(8)} ${r.build.detail}${r.build.seconds ? ` [${r.build.seconds} s]` : ''}`)
      if (r.build && r.build.status !== 'ok') for (const line of r.build.tail?.slice(-3) ?? []) print(`         | ${line}`)
    }
  }))
  results.sort((a, b) => a.site < b.site ? -1 : 1)
  writeFileSync(join(logDir, 'report.json'), JSON.stringify(results, null, 2))
  const count = (s: PreflightStatus) => results.filter(r => r.status === s).length
  const blocks = (s?: PreflightStatus) => s === 'breaks' || s === 'error'
  const blocking = results.filter(r => blocks(r.status) || blocks(r.build?.status))
  print(`\npre-flight: ${count('ok')} ok, ${count('breaks')} break, ${count('failing')} already failing, ${count('error')} errors, ${count('skipped')} skipped. Report: ${join(logDir, 'report.json')}`)
  if (options.build) {
    const builds = (s: PreflightStatus) => results.filter(r => r.build?.status === s).length
    print(`builds: ${builds('ok')} ok, ${builds('breaks')} break, ${builds('failing')} already failing, ${builds('error')} errors, ${builds('skipped')} skipped`)
  }
  if (blocking.length) print(`would break: ${blocking.map(r => `${r.site} (${blocks(r.status) ? `typecheck ${r.status}` : `build ${r.build!.status}`})`).join(', ')}`)
  if (!options.keep) {
    // Only the logs stay.
    for (const site of sites) rmSync(join(runDir, site), {recursive: true, force: true, maxRetries: 3})
  }
  return {results, blocking, logDir}
}

if (import.meta.main) {
  const tarball = argValue('tarball')
  if (!tarball) {
    console.error('usage: bun tools/sites/preflight.ts --tarball <tgz> [--sites a,b] [--root dir] [--config file] [--jobs N] [--scratch dir] [--keep] [--no-generated] [--allow-breaking] [--timeout-min M] [--build]')
    process.exit(2)
  }
  const {config, root} = loadSites()
  const {blocking} = await preflight({
    tarball, root, config,
    sites: argValue('sites')?.split(',').filter(Boolean),
    jobs: argValue('jobs') ? Number(argValue('jobs')) : undefined,
    scratch: argValue('scratch'),
    keep: process.argv.includes('--keep'),
    generated: !process.argv.includes('--no-generated'),
    timeoutMs: argValue('timeout-min') ? Number(argValue('timeout-min')) * 60_000 : undefined,
    build: process.argv.includes('--build'),
  })
  process.exit(blocking.length && !process.argv.includes('--allow-breaking') ? 1 : 0)
}
