// The names-only rule over a built site (0.19.0, #138): the map-only sites deliver names, places and pointers to
// sources, never reader text (summaries, bodies, quotations). ./content/model's text policy (`textPolicyProblems`)
// says what a names-only pack may not carry; this reads the built output — every JSON file, and the scripts when asked
// — and applies it to each content pack, and a list of forbidden fields to any other JSON (a search index, a chunk of
// an outline). dune, nirn, rune-world and snaiad each configured a contentGuard with it over their source folder; the
// built-in checker reads what is deployed. Node only.
//
// Extension points: `audit` replaces or extends the audit of one file (a site's own rule), `fields` the forbidden
// field names, `isPack` what counts as a content pack.

import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {textPolicyProblems} from '../content/provenance'
import type {ContentPack, PackTextPolicy} from '../content/types'
import type {SiteIssue} from './vercel'

/** What an audit returns: messages, issues, or objects with a message (and a severity or level). */
export type GuardFinding = string | {message: string; severity?: string; level?: string; path?: string}

/**
 * An audit for contentGuard(): reports every field of these names that holds text, at any depth (the map-only
 * sites' rule: no body, summary or narrative). For a content pack, `namesOnlyAudit` (the text policy of
 * ./content/model) knows which fields are prose and is preferred.
 */
export function forbiddenFields(fields: readonly string[], {allowEmpty = true}: {allowEmpty?: boolean} = {}): (pack: unknown) => GuardFinding[] {
  const names = new Set(fields)
  return pack => {
    const findings: GuardFinding[] = []
    const visit = (value: unknown, path: string) => {
      if (Array.isArray(value)) { value.forEach((item, index) => visit(item, `${path}[${index}]`)); return }
      if (!value || typeof value !== 'object') return
      for (const key in value as Record<string, unknown>) {
        const child = (value as Record<string, unknown>)[key]
        const at = path ? `${path}.${key}` : key
        if (names.has(key) && !(allowEmpty && (child === '' || child === null || child === undefined || (Array.isArray(child) && !child.length)))) {
          findings.push({message: `field ${key} is not allowed`, path: at})
        } else visit(child, at)
      }
    }
    visit(pack, '')
    return findings
  }
}

/** The fields no file of a names-only site may carry with text: `summary`, `body` (and a pack's own prose fields). */
export const NAMES_ONLY_FIELDS: readonly string[] = ['summary', 'body']

export interface NamesOnlyOptions {
  /** Folders of the built output to read, as URL paths (`/content`); default all of it. */
  dirs?: readonly string[]
  /** Files read; default JSON (`.json`, and `.js`/`.mjs` scripts with `scripts`). */
  match?: RegExp
  /** Field names forbidden in JSON that is not a content pack; default NAMES_ONLY_FIELDS. */
  fields?: readonly string[]
  /** The policy applied to packs; default the pack's own `textPolicy`, else `{mode: 'names-only'}`. */
  policy?: PackTextPolicy
  /**
   * Also read the built scripts for a forbidden field written with text (`summary:"…"`, `"body":"…"`), for content
   * bundled into chunks. Off by default: a script may use those names for other things (a request's body).
   */
  scripts?: boolean
  /** Files not read, by URL path (a licence page's data). */
  skip?: RegExp
  /** What a content pack is; default an object with an `entities`, `claims` or `events` list. */
  isPack?: (value: unknown) => boolean
  /** The audit of one parsed JSON file; default `namesOnlyAudit` with these options. */
  audit?: (value: unknown, path: string) => readonly GuardFinding[]
}

const looksLikePack = (value: unknown): boolean => !!value && typeof value === 'object' && !Array.isArray(value)
  && ['entities', 'claims', 'events'].some(key => Array.isArray((value as Record<string, unknown>)[key]))

/**
 * The audit of one JSON value under the names-only rule: a content pack by its text policy (./content/model's
 * `textPolicyProblems`, the pack's own policy or names-only), anything else by its forbidden fields. Pure.
 */
export function namesOnlyAudit(value: unknown, options: Pick<NamesOnlyOptions, 'fields' | 'policy' | 'isPack'> = {}): GuardFinding[] {
  if ((options.isPack ?? looksLikePack)(value)) {
    const pack = value as ContentPack
    return textPolicyProblems(pack, options.policy ?? pack.textPolicy ?? {mode: 'names-only'}).map(problem => ({message: problem.message, path: problem.path}))
  }
  return forbiddenFields(options.fields ?? NAMES_ONLY_FIELDS)(value)
}

/** In a script: a forbidden field written with a non-empty string (`summary:"…"`, `"body":'…'`). */
function scriptFindings(code: string, fields: readonly string[]): GuardFinding[] {
  const names = fields.map(field => field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const pattern = new RegExp(`(?:^|[{,\\s])["']?(${names})["']?\\s*:\\s*(["'\`])((?:\\\\.|(?!\\2)[^\\\\])+)\\2`, 'g')
  const out: GuardFinding[] = []
  for (const match of code.matchAll(pattern)) {
    out.push({message: `field ${match[1]} with text (${JSON.stringify(match[3].slice(0, 40))}${match[3].length > 40 ? '…' : ''}) at offset ${match.index}`})
    if (out.length >= 20) break
  }
  return out
}

/**
 * Reads the built output (`dist`, its URL paths `files`) under the names-only rule and returns the issues of checker
 * `name`: each file's findings are errors unless they say `warning`. Files moved by precompression are read from
 * their `-identity` copy (the `-br` copies hold the same). Without a build, one warning.
 */
export function checkNamesOnly(dist: string, files: readonly string[] | null, options: NamesOnlyOptions = {}, name = 'names-only'): SiteIssue[] {
  if (!files || !existsSync(dist)) return [{checker: name, severity: 'warning', message: 'no build to read: the names-only rule checks the built output (build first)'}]
  const dirs = (options.dirs ?? ['/']).map(dir => '/' + dir.replace(/^\/+|\/+$/g, ''))
  const match = options.match ?? (options.scripts ? /\.(?:json|m?js)$/i : /\.json$/i)
  const fields = options.fields ?? NAMES_ONLY_FIELDS
  const issues: SiteIssue[] = []
  for (const file of files) {
    if (!match.test(file) || options.skip?.test(file)) continue
    // The same file twice: `-br` copies are Brotli; `<dir>-identity` stands for `<dir>`.
    if (/^\/[^/]+-br\//.test(file) || file.startsWith('/.vite/')) continue
    const served = file.replace(/^(\/[^/]+)-identity\//, '$1/')
    if (!dirs.some(dir => dir === '/' || served === dir || served.startsWith(dir + '/'))) continue
    let text: string
    try { text = readFileSync(join(dist, file.slice(1)), 'utf8') } catch { continue }
    let findings: readonly GuardFinding[]
    if (/\.json$/i.test(file)) {
      let value: unknown
      try { value = JSON.parse(text) } catch (error) { issues.push({checker: name, severity: 'error', file: served, message: `not JSON: ${(error as Error).message}`}); continue }
      findings = options.audit ? options.audit(value, served) : namesOnlyAudit(value, options)
    } else findings = scriptFindings(text, fields)
    for (const finding of findings) {
      if (typeof finding === 'string') issues.push({checker: name, severity: 'error', file: served, message: finding})
      else issues.push({checker: name, severity: /warn/i.test(finding.severity ?? finding.level ?? '') ? 'warning' : 'error', file: served,
        message: finding.path ? `${finding.path}: ${finding.message}` : finding.message})
    }
  }
  return issues
}
