// A site's configuration (site.config.mjs), its checkers, and precompression from the same description as the
// vercel.json. Node only.
//
// Extension points:
// - a checker is `{name, run(context)}` returning issues; a site lists its own in `checks`, and a package of shared
//   checks calls `registerSiteChecker()` once, so that every site importing it runs them — the library is not changed;
// - a content guard is a checker built from an `audit(pack, file)` function (`contentGuard()`), so that the names-only
//   mode of ./content, or any site's own rule, is one line of configuration;
// - the smoke test takes checks of its own (./smoke `SmokeCheck`).

import {existsSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {listFiles} from '../bundler/files'
import {PRECOMPRESS_DATA_EXTENSIONS, PRECOMPRESS_EXTENSIONS, precompressAssets, type PrecompressResult} from '../bundler/precompress'
import {checkVercelIgnore, type VercelIgnoreOptions} from './ignore'
import {measureFirstScreen, type FirstScreenOptions} from './budget'
import {fileHead} from './serve'
import {checkLicensing, type LicensingCheckOptions} from './licensing'
import type {SitePerfOptions} from './perf'
import type {LighthouseOptions} from './lighthouse'
import type {GuardFinding, NamesOnlyOptions} from './names'
import type {SmokeOptions} from './smoke'
import {dataFolders, formatVercelJson, lintVercelConfig, precompressedFolders, vercelSiteConfig, type SiteIssue, type VercelConfig, type VercelSiteOptions} from './vercel'

export {forbiddenFields, type GuardFinding} from './names'

/** The extensions a site compresses by default: scripts, stylesheets, JSON … and binary data (`.bin`, #105). */
export const SITE_PRECOMPRESS_EXTENSIONS: readonly string[] = [...PRECOMPRESS_EXTENSIONS, ...PRECOMPRESS_DATA_EXTENSIONS]

export interface SiteConfig {
  /** The site's root; default the folder of the configuration file (or the working directory). */
  root?: string
  /** vercel.json, written by `orbcraft-site vercel` and compared by the `vercel-json` checker. False: none. */
  vercel?: VercelSiteOptions | false
  /**
   * 0.19.0 (#147): false for a site that is never deployed. Its hosting rules (`vercel`) stay in the configuration —
   * `serve`, `smoke` and `perf` use them and `check` lints them against the build — but no vercel.json is written or
   * required (one left in the repository is reported when it differs), and .vercelignore is checked only when
   * `vercelignore` is configured. Default true.
   */
  deploy?: boolean
  /**
   * 0.19.0 (#138): the built output keeps the names-only rule of ./content/model (no summary, body or quotation):
   * the `names-only` checker. True for every JSON file of the build, or options (folders, scripts, fields).
   */
  namesOnly?: boolean | NamesOnlyOptions
  /** The configuration's file, relative to the root; `orbcraft-site` sets it (the vercelignore checker needs it kept). */
  configFile?: string
  /** The routes of the app that must answer with the page (vercel-json checker) and that the smoke test opens. */
  routes?: readonly string[]
  /** The smoke test; routes default to `routes`. */
  smoke?: Omit<SmokeOptions, 'routes' | 'dir' | 'vercel'> & {routes?: SmokeOptions['routes']}
  /** .vercelignore; false to skip. */
  vercelignore?: Omit<VercelIgnoreOptions, 'root'> | false
  /** docs/licensing.md (path relative to the root, default `docs/licensing.md`); false to skip. */
  licensing?: (LicensingCheckOptions & {path?: string}) | false
  /** 0.18.0: the first-screen size budget (`first-screen` checker, `orbcraft-site size`); unset or false: not checked. */
  firstScreen?: FirstScreenOptions | false
  /** 0.18.0: pages measured by `orbcraft-site perf`, with their budgets; pages default to `routes`. */
  perf?: SitePerfOptions
  /** 0.26.0: Lighthouse scores of pages (`orbcraft-site lighthouse`); pages default to `perf.pages`, else `routes`. Needs the `lighthouse` package. */
  lighthouse?: Omit<LighthouseOptions, 'lighthouse' | 'perf' | 'onPage' | 'origin' | 'executablePath'>
  /** The site's own checkers, run after the built-in and registered ones. */
  checks?: readonly SiteChecker[]
}
/** Types a site.config.mjs: `export default defineSite({...})`. */
export function defineSite(config: SiteConfig): SiteConfig {
  return config
}

export interface SiteContext {
  root: string
  config: SiteConfig
  /** The output folder (`vercel.outputDirectory`, default `dist`), absolute. */
  dist: string
  /** Whether the output folder exists (checkers of the build skip without it). */
  built: boolean
  /** The output's files as URL paths (`/index.html`), listed once and shared by the checkers. */
  files(): readonly string[]
  /** A file of the site, relative to the root, or null. */
  read(path: string): string | null
}
export interface SiteChecker {
  name: string
  /** Default true; false runs it only when asked for by name. */
  default?: boolean
  /** 0.18.0: false when the configuration does not use it (no budget set): then it is not run, even by name, and not listed as run. */
  applies?(config: SiteConfig): boolean
  run(context: SiteContext): readonly SiteIssue[] | Promise<readonly SiteIssue[]>
}

const registered = new Map<string, SiteChecker>()
/** Adds a checker for every site that runs runSiteChecks() in this process; a later one of the same name replaces it. */
export function registerSiteChecker(checker: SiteChecker): void {
  registered.set(checker.name, checker)
}
export function unregisterSiteChecker(name: string): boolean {
  return registered.delete(name)
}

/** Every file under `dir`, as URL paths from it (`/assets/index-abc.js`), sorted (./bundler listFiles with a `/`). */
export function listOutput(dir: string): string[] {
  return listFiles(dir).map(path => '/' + path)
}

/**
 * What a build uploads (0.20.0, #177): its files' bytes, in all and by top folder (`/assets-br`, `/assets-identity`,
 * `/` for the files at the top). For host limits on upload size; precompression adds the Brotli copies.
 */
export function uploadSize(dir: string): {bytes: number; files: number; byFolder: Record<string, number>} {
  const byFolder: Record<string, number> = {}
  let bytes = 0, files = 0
  for (const path of listFiles(dir)) {
    const size = statSync(join(dir, path)).size, slash = path.indexOf('/'), folder = slash < 0 ? '/' : '/' + path.slice(0, slash)
    bytes += size; files++
    byFolder[folder] = (byFolder[folder] ?? 0) + size
  }
  return {bytes, files, byFolder}
}

/** The vercel.json a configuration writes, or null for `vercel: false`. */
export function siteVercelConfig(config: SiteConfig): VercelConfig | null {
  if (config.vercel === false) return null
  const options = config.vercel ?? {}
  return vercelSiteConfig({...options, extensions: options.extensions ?? SITE_PRECOMPRESS_EXTENSIONS})
}

/**
 * The rules a site is served by locally (serve, smoke, perf): the configuration's own when the site is not deployed
 * (`deploy: false`) or has no vercel.json, else the vercel.json at the root, as deployed. Null for `vercel: false`
 * without a file.
 */
export function siteServeConfig(config: SiteConfig): VercelConfig | null {
  if (config.deploy !== false) {
    try { return JSON.parse(readFileSync(join(config.root ?? process.cwd(), 'vercel.json'), 'utf8')) } catch {}
  }
  return siteVercelConfig(config)
}

/** The built-in checkers: vercel-json, vercelignore, licensing, first-screen (0.18.0), names-only (0.19.0). */
export const SITE_CHECKERS: readonly SiteChecker[] = [
  {name: 'vercel-json', run(context) {
    const expected = siteVercelConfig(context.config)
    if (!expected) return []
    const issues: SiteIssue[] = []
    const options = context.config.vercel || {}
    const lint = (config: VercelConfig) => lintVercelConfig(config, {routes: context.config.routes, data: dataFolders(options).map(folder => folder.path), files: context.built ? context.files() : undefined,
      precompressed: precompressedFolders(options).map(folder => folder.path), head: context.built ? path => fileHead(join(context.dist, path.slice(1)), 2) : undefined})
    const text = context.read('vercel.json')
    if (context.config.deploy === false) {
      // Never deployed: the rules live in the configuration; a file left beside it must not say otherwise (#147).
      if (text !== null && text.replace(/\r\n/g, '\n') !== formatVercelJson(expected)) {
        issues.push({checker: 'vercel-json', severity: 'warning', file: 'vercel.json', message: 'deploy: false, and vercel.json differs from the configuration (which serve, smoke and perf use): delete it or run orbcraft-site vercel --write'})
      }
      return [...issues, ...lint(expected)]
    }
    if (text === null) return [{checker: 'vercel-json', severity: 'error', file: 'vercel.json', message: 'vercel.json is missing: run orbcraft-site vercel (or set deploy: false for a site that is never deployed)'}]
    if (text.replace(/\r\n/g, '\n') !== formatVercelJson(expected)) issues.push({checker: 'vercel-json', severity: 'error', file: 'vercel.json', message: 'vercel.json differs from the configuration: run orbcraft-site vercel'})
    let actual: VercelConfig
    try { actual = JSON.parse(text) } catch (error) { return [...issues, {checker: 'vercel-json', severity: 'error', file: 'vercel.json', message: `not JSON: ${(error as Error).message}`}] }
    issues.push(...lint(actual))
    return issues
  }},
  {name: 'vercelignore', applies: config => config.vercelignore !== false && (config.deploy !== false || !!config.vercelignore), run(context) {
    const {config} = context
    if (config.vercelignore === false) return []
    const vercel = config.vercel || {}
    return checkVercelIgnore({buildCommand: vercel.buildCommand, installCommand: vercel.installCommand, configFile: config.configFile, ...config.vercelignore, root: context.root})
  }},
  {name: 'licensing', run(context) {
    if (context.config.licensing === false) return []
    const options = context.config.licensing ?? {}
    const path = options.path ?? 'docs/licensing.md'
    const text = context.read(path)
    if (text === null) return [{checker: 'licensing', severity: 'error', file: path, message: `${path} is missing`}]
    return checkLicensing(text, {...options, file: path})
  }},
  {name: 'first-screen', applies: config => !!config.firstScreen, run(context) {
    // A build checker: nothing to measure before a build.
    if (!context.config.firstScreen || !context.built) return []
    return measureFirstScreen(context.dist, {precompressed: context.config.vercel === false ? undefined : precompressedFolders(context.config.vercel ?? {}).map(f => f.path), ...context.config.firstScreen}).issues
  }},
  {name: 'names-only', applies: config => !!config.namesOnly, async run(context) {
    // Loaded only by sites that use it: the text policy of ./content/model comes with it.
    const {checkNamesOnly} = await import('./names')
    return checkNamesOnly(context.dist, context.built ? context.files() : null, context.config.namesOnly === true ? {} : context.config.namesOnly || {})
  }},
]

export interface SiteCheckReport {ok: boolean; issues: SiteIssue[]; ran: string[]}
/**
 * The context `runSiteChecks` hands its checkers (0.44, exported): the root (`root`, else the configuration's, else
 * the working directory), its output folder and whether it exists, the output's files listed on first use and a
 * reader of the site's files. A test of one checker runs it on a fixture folder with `checker.run(siteContext(config,
 * dir))` instead of a partial object cast to `SiteContext`.
 */
export function siteContext(config: SiteConfig = {}, root: string = config.root ?? process.cwd()): SiteContext {
  const dist = join(root, (config.vercel && config.vercel.outputDirectory) || 'dist')
  let files: string[] | null = null
  return {
    root, config, dist, built: existsSync(dist),
    files: () => files ??= listOutput(dist),
    read: path => { try { return readFileSync(join(root, path), 'utf8') } catch { return null } },
  }
}
/**
 * Runs the built-in checkers, the registered ones and the site's own (`only` picks some by name, including those
 * with `default: false`). `ok` is false when any issue is an error. A checker that throws is an error of its own.
 */
export async function runSiteChecks(config: SiteConfig, options: {only?: readonly string[]} = {}): Promise<SiteCheckReport> {
  const context = siteContext(config)
  const all = new Map<string, SiteChecker>()
  for (const checker of [...SITE_CHECKERS, ...registered.values(), ...(config.checks ?? [])]) all.set(checker.name, checker)
  const chosen = options.only ? options.only.map(name => {
    const checker = all.get(name)
    if (!checker) throw new RangeError(`runSiteChecks: no checker ${JSON.stringify(name)} (known: ${[...all.keys()].join(', ')})`)
    return checker
  }).filter(checker => checker.applies?.(config) !== false) : [...all.values()].filter(checker => checker.default !== false && checker.applies?.(config) !== false)
  const issues: SiteIssue[] = []
  for (const checker of chosen) {
    try { issues.push(...await checker.run(context)) } catch (error) {
      issues.push({checker: checker.name, severity: 'error', message: `failed: ${(error as Error)?.stack ?? error}`})
    }
  }
  return {ok: !issues.some(issue => issue.severity === 'error'), issues, ran: chosen.map(checker => checker.name)}
}

/** Writes (or with `check`, compares) vercel.json at the root; resolves to whether it was up to date. */
export function writeSiteVercelJson(config: SiteConfig, {check = false}: {check?: boolean} = {}): boolean {
  const vercel = siteVercelConfig(config)
  if (!vercel) throw new TypeError('writeSiteVercelJson: the configuration has vercel: false')
  const path = join(config.root ?? process.cwd(), 'vercel.json')
  const text = formatVercelJson(vercel)
  let current: string | null = null
  try { current = readFileSync(path, 'utf8').replace(/\r\n/g, '\n') } catch {}
  if (current === text) return true
  if (!check) writeFileSync(path, text)
  return false
}

/**
 * Compresses every precompressed folder of the configuration's vercel.json with the same extensions its rewrites
 * serve, so the two cannot differ (#105). Run once on a fresh build.
 */
export async function precompressSite(config: SiteConfig, options: {quality?: number; concurrency?: number} = {}): Promise<{path: string; result: PrecompressResult | null}[]> {
  if (config.vercel === false) return []
  const vercel = config.vercel ?? {}
  const root = config.root ?? process.cwd()
  const dist = join(root, vercel.outputDirectory ?? 'dist')
  const extensions = vercel.extensions ?? SITE_PRECOMPRESS_EXTENSIONS
  const out: {path: string; result: PrecompressResult | null}[] = []
  for (const folder of precompressedFolders(vercel)) {
    const dir = join(dist, folder.path.slice(1))
    // A folder with no file to compress (a site with no JSON content yet) is passed over, not an error.
    const has = existsSync(dir) && listOutput(dir).some(path => extensions.some(extension => path.toLowerCase().endsWith('.' + extension.toLowerCase())))
    out.push({path: folder.path, result: has ? await precompressAssets({dir, extensions, gzipFallback: vercel.gzipFallback, others: vercel.others, ...options}) : null})
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Content guards

export interface ContentGuardOptions {
  name?: string
  /** The files to audit, relative to the root: paths, or a folder and a pattern. */
  files: readonly string[] | {dir: string; match?: RegExp}
  /** Reads a file; default JSON.parse. */
  load?: (text: string, file: string) => unknown
  /**
   * Audits one pack: the names-only mode of ./content (when it lands: pass its audit), forbiddenFields() below, or
   * any function of the site's own.
   */
  audit: (pack: unknown, file: string) => readonly GuardFinding[] | Promise<readonly GuardFinding[]>
}

/** A checker that audits each content file with `audit`; findings are errors unless they say `warning`. */
export function contentGuard(options: ContentGuardOptions): SiteChecker {
  const name = options.name ?? 'content-guard'
  return {name, async run(context) {
    const files = Array.isArray(options.files) ? options.files as readonly string[]
      : (() => {
        const {dir, match = /\.json$/} = options.files as {dir: string; match?: RegExp}
        return listOutput(join(context.root, dir)).filter(path => match.test(path)).map(path => dir.replace(/\/+$/, '') + path)
      })()
    const issues: SiteIssue[] = []
    for (const file of files) {
      const text = context.read(file)
      if (text === null) { issues.push({checker: name, severity: 'error', file, message: 'missing'}); continue }
      let pack: unknown
      try { pack = (options.load ?? (body => JSON.parse(body)))(text, file) } catch (error) {
        issues.push({checker: name, severity: 'error', file, message: `cannot be read: ${(error as Error).message}`}); continue
      }
      for (const finding of await options.audit(pack, file)) {
        if (typeof finding === 'string') issues.push({checker: name, severity: 'error', file, message: finding})
        else issues.push({checker: name, severity: /warn/i.test(finding.severity ?? finding.level ?? '') ? 'warning' : 'error', file,
          message: finding.path ? `${finding.path}: ${finding.message}` : finding.message})
      }
    }
    return issues
  }}
}
