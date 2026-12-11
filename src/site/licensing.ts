// docs/licensing.md: a template with the fields every site's record needs, and a check that a record (written from
// the template or by hand) has them. Node only (pure text functions; no file is read here).
//
// The fields, as the sites' records came to state them: for each source, its link, the date it was accessed, a
// short quotation of the terms relied on (never a long one), and what its robots.txt said about AI agents — or that
// it could not be read, and that the source was then not fetched. The check reads prose as well as the template's
// table, so the twenty records written by hand are checked as they are.

import type {SiteIssue} from './vercel'

/** What robots.txt said: allowed (no rule against AI agents), disallowed, unreadable (a challenge, 403), none (404). */
export type RobotsResult = 'allowed' | 'disallowed' | 'unreadable' | 'none'
export interface LicensingSource {
  /** What it is: a policy page, a book, a wiki. */
  title: string
  url: string
  /** YYYY-MM-DD. */
  accessed: string
  /** The words relied on, quoted exactly and briefly. */
  quote?: string
  robots: RobotsResult
  /** The robots.txt read, when it is not `<origin>/robots.txt`. */
  robotsUrl?: string
  /** How the site uses it: `cited by title`, `fetched once`, `not fetched`. */
  use: string
}
export interface LicensingRecord {
  site: string
  /** YYYY-MM-DD of the check as a whole. */
  checked: string
  /** One paragraph: permitted or not, and on what basis. */
  conclusion: string
  sources: readonly LicensingSource[]
  /** Bullets on how the site complies (notices, no ads, original map …). */
  compliance?: readonly string[]
  /** The notice the policy requires, quoted in full, if any. */
  notice?: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const ROBOTS_TEXT: Record<RobotsResult, string> = {
  allowed: 'read; no rule against AI agents',
  disallowed: 'refuses AI agents; not fetched',
  unreadable: 'could not be read (challenge or error); not fetched',
  none: 'none (404); no rule against AI agents',
}
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
function robotsOf(source: LicensingSource): string {
  try { return source.robotsUrl ?? new URL('/robots.txt', source.url).href } catch { return source.robotsUrl ?? '' }
}

/** A docs/licensing.md from a record, with every required field; throws when a field is missing or malformed. */
export function licensingTemplate(record: LicensingRecord): string {
  if (!DATE.test(record.checked)) throw new RangeError(`licensingTemplate: checked ${JSON.stringify(record.checked)} is not YYYY-MM-DD`)
  if (!record.sources.length) throw new RangeError('licensingTemplate: no source')
  for (const source of record.sources) {
    if (!/^https?:\/\//.test(source.url)) throw new RangeError(`licensingTemplate: ${source.title}: url ${JSON.stringify(source.url)} is not http(s)`)
    if (!DATE.test(source.accessed)) throw new RangeError(`licensingTemplate: ${source.title}: accessed ${JSON.stringify(source.accessed)} is not YYYY-MM-DD`)
    if (!(source.robots in ROBOTS_TEXT)) throw new RangeError(`licensingTemplate: ${source.title}: robots ${JSON.stringify(source.robots)} is not one of ${Object.keys(ROBOTS_TEXT).join(', ')}`)
  }
  const lines = [
    '# Licensing', '',
    `Checked ${record.checked} for ${record.site}.`, '',
    '## Conclusion', '', record.conclusion.trim(), '',
    '## Sources', '',
    '| Source | Link | Accessed | robots.txt | Use |', '|---|---|---|---|---|',
    ...record.sources.map(source => `| ${cell(source.title)} | ${source.url} | ${source.accessed} | ${cell(robotsOf(source))}: ${ROBOTS_TEXT[source.robots]} | ${cell(source.use)} |`),
    '', '## Terms relied on (short quotations)', '',
    ...record.sources.filter(source => source.quote).map(source => `- ${source.title} (${source.url}, accessed ${source.accessed}): “${source.quote!.trim()}”`),
  ]
  if (record.notice) lines.push('', '## Required notice', '', `“${record.notice.trim()}”`)
  if (record.compliance?.length) lines.push('', '## How the site complies', '', ...record.compliance.map(item => `- ${item}`))
  return lines.join('\n') + '\n'
}

export interface LicensingCheckOptions {
  /** A quotation longer than this many words is reported (a short quote, not a copy); default 80. */
  maxQuoteWords?: number
  /** Whether a statement on robots.txt is required; default true. */
  robots?: boolean
  /** The file name used in the issues; default docs/licensing.md. */
  file?: string
}

/**
 * Checks a licensing record for the required fields: at least one http(s) link, an access date (YYYY-MM-DD near
 * `accessed`, `checked`, `retrieved`, `read`, `访问` or `核对`), at least one quotation (“…”, "…" or a `>` block),
 * and a statement on robots.txt; quotations longer than `maxQuoteWords` are reported. In the template's table, each
 * row with a link needs an access date and a robots.txt result.
 */
export function checkLicensing(text: string, options: LicensingCheckOptions = {}): SiteIssue[] {
  const file = options.file ?? 'docs/licensing.md'
  const issues: SiteIssue[] = []
  const add = (severity: SiteIssue['severity'], message: string) => issues.push({checker: 'licensing', severity, file, message})
  if (!/https?:\/\/[^\s)>\]|]+/.test(text)) add('error', 'no link to a source or policy (http(s) URL)')
  const dated = /(?:accessed|checked|retrieved|read|fetched|consulted|访问|核对|查阅)[^\n]{0,80}?\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}[^\n]{0,40}?(?:accessed|checked|retrieved|访问|核对)/i
  if (!dated.test(text) && !/\|\s*Accessed\s*\|/i.test(text)) add('error', 'no access date (YYYY-MM-DD beside "accessed" or "checked")')
  const quotes = [...text.matchAll(/“([^”]{3,})”|"([^"\n]{3,})"|^>\s?(.+)$/gm)].map(match => (match[1] ?? match[2] ?? match[3]).trim())
  const wordy = quotes.filter(quote => quote.split(/\s+/).length >= 2 || /[㐀-鿿]{4,}/.test(quote))
  if (!wordy.length) add('error', 'no quotation of the terms relied on (“…”, "…" or a > block)')
  const max = options.maxQuoteWords ?? 80
  for (const quote of wordy) {
    const words = quote.split(/\s+/).length + (quote.match(/[㐀-鿿]/g)?.length ?? 0) / 2
    if (words > max) add('warning', `a quotation of about ${Math.round(words)} words is not short (limit ${max}): “${quote.slice(0, 60)}…”`)
  }
  if ((options.robots ?? true) && !/robots\.txt/i.test(text)) add('error', 'no statement on robots.txt (what each source\'s robots.txt said about AI agents, or that it could not be read)')
  // The template's table: every row with a link has a date and a robots result.
  const table = /^\|\s*Source\s*\|\s*Link\s*\|\s*Accessed\s*\|\s*robots\.txt\s*\|/im.exec(text)
  if (table) {
    const rows = text.slice(table.index).split('\n').slice(2)
    for (const row of rows) {
      if (!row.startsWith('|')) break
      const cells = row.split(/(?<!\\)\|/).slice(1, -1).map(part => part.trim())
      if (!/^https?:\/\//.test(cells[1] ?? '')) add('error', `sources table: ${cells[0] || 'a row'} has no link`)
      if (!DATE.test(cells[2] ?? '')) add('error', `sources table: ${cells[0] || 'a row'} has no access date`)
      if (!(cells[3] ?? '').length) add('error', `sources table: ${cells[0] || 'a row'} has no robots.txt result`)
    }
  }
  return issues
}
