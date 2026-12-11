// .vercelignore, read with the rules of .gitignore that Vercel applies to it, and checked against the files a
// build needs. Node only.
//
// The trap (hyborian, lovecraft, #110 notes): a pattern without a slash matches at every depth, so `data`, meant
// for the top-level folder of sources, also leaves out `public/data`, and the deployed site has no data. Written
// `/data` it means the top-level folder only. `checkVercelIgnore()` names each such pattern and what it hides.

import {readdirSync, readFileSync, existsSync} from 'node:fs'
import {join} from 'node:path'
import type {SiteIssue} from './vercel'

export interface IgnoreRule {
  /** The line as written. */
  text: string
  line: number
  negated: boolean
  /** Matches directories only (a trailing `/`). */
  directory: boolean
  /** Has a slash at the start or in the middle: matched from the root only. */
  anchored: boolean
  regex: RegExp
}

function globToRegExp(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*') {
      if (glob[i + 1] === '*') {
        // `**/` any directories, `/**` everything inside, `**` alone anything.
        if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 2 } else { out += '.*'; i++ }
      } else out += '[^/]*'
    } else if (char === '?') out += '[^/]'
    else if (char === '[') {
      const end = glob.indexOf(']', i + 1)
      if (end < 0) out += '\\['
      else { out += '[' + glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = end }
    } else if (char === '\\' && i + 1 < glob.length) out += '\\' + glob[++i]
    else out += char.replace(/[.+^${}()|\]\\]/g, '\\$&')
  }
  return out
}

/** The rules of an ignore file (.vercelignore, .gitignore), in order. */
export function parseIgnore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    let body = raw.replace(/(?<!\\)\s+$/, '')
    if (!body || body.startsWith('#')) return
    const negated = body.startsWith('!')
    if (negated) body = body.slice(1)
    const directory = body.endsWith('/')
    if (directory) body = body.slice(0, -1)
    const anchored = body.includes('/')
    body = body.replace(/^\//, '')
    const core = globToRegExp(body)
    // Anchored: from the root; otherwise the last part of any path. A match also covers everything inside it.
    const regex = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${core}$`)
    rules.push({text: raw.trim(), line: index + 1, negated, directory, anchored, regex})
  })
  return rules
}

/**
 * The rule that decides whether `path` (relative to the root, with `/`) is ignored, or null when none does or the
 * last that matches is a negation. A path inside an ignored directory is ignored (as git does, a negation cannot
 * bring it back).
 */
export function ignoredBy(rules: readonly IgnoreRule[], path: string, isDirectory = false): IgnoreRule | null {
  const parts = path.replace(/^\/+|\/+$/g, '').split('/')
  for (let depth = 1; depth <= parts.length; depth++) {
    const prefix = parts.slice(0, depth).join('/')
    const directory = depth < parts.length || isDirectory
    let decided: IgnoreRule | null = null
    for (const rule of rules) {
      if (rule.directory && !directory) continue
      if (rule.regex.test(prefix)) decided = rule.negated ? null : rule
    }
    if (decided) return decided
  }
  return null
}

export interface VercelIgnoreOptions {
  /** The site's root; default the working directory. */
  root?: string
  /** The ignore file, relative to the root; default `.vercelignore`. */
  file?: string
  /**
   * Paths the build on Vercel needs, relative to the root. Default: package.json, the lockfile, index.html,
   * src, public, and vite.config.* that exist.
   */
  keep?: readonly string[]
  /** Folders not walked when looking for nested matches; default node_modules, .git and the output folder. */
  skip?: readonly string[]
  /** How deep to walk; default 6. */
  depth?: number
  /**
   * Nested folders meant to be left out by a pattern without a slash (a folder the build generates again), relative
   * to the root: not reported.
   */
  allow?: readonly string[]
}

/**
 * Checks .vercelignore: every path of `keep` is uploaded, and no pattern without a slash hides a folder below the
 * top (`data` also hides `public/data`): such a pattern is reported with what it hides and the anchored form.
 */
export function checkVercelIgnore(options: VercelIgnoreOptions = {}): SiteIssue[] {
  const root = options.root ?? process.cwd()
  const file = options.file ?? '.vercelignore'
  const issues: SiteIssue[] = []
  if (!existsSync(join(root, file))) return issues
  const rules = parseIgnore(readFileSync(join(root, file), 'utf8'))
  const keep = options.keep ?? ['package.json', 'bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'index.html', 'src', 'public',
    'vite.config.ts', 'vite.config.mjs', 'vite.config.js'].filter(path => existsSync(join(root, path)))
  for (const path of keep) {
    const rule = ignoredBy(rules, path, safeIsDirectory(join(root, path)))
    if (rule) issues.push({checker: 'vercelignore', severity: 'error', file, message: `${path} is needed by the build but line ${rule.line} (${rule.text}) leaves it out`})
  }
  const skip = new Set(options.skip ?? ['node_modules', '.git', 'dist', '.vercel'])
  const reported = new Set<IgnoreRule>()
  const walk = (dir: string, relative: string, depth: number) => {
    if (depth > (options.depth ?? 6)) return
    let entries
    try { entries = readdirSync(dir, {withFileTypes: true}) } catch { return }
    for (const entry of entries) {
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (!entry.isDirectory()) continue
      if (!relative && skip.has(entry.name)) continue
      const rule = ignoredBy(rules, path, true)
      if (rule) {
        if (relative && !rule.anchored && !rule.negated && !reported.has(rule) && !ignoredBy(rules, relative, true) && !options.allow?.includes(path)) {
          reported.add(rule)
          const fix = '/' + rule.text.replace(/^\//, '')
          // Hidden inside what the build needs (public/data, src/data): an error; elsewhere it may be meant.
          const needed = keep.some(kept => path === kept || path.startsWith(kept + '/'))
          issues.push({checker: 'vercelignore', severity: needed ? 'error' : 'warning', file, message: `line ${rule.line} (${rule.text}) has no slash, so it also leaves out ${path}; write ${fix} for the top-level folder only`})
        }
        continue
      }
      walk(join(dir, entry.name), path, depth + 1)
    }
  }
  walk(root, '', 0)
  return issues
}
function safeIsDirectory(path: string): boolean {
  try { return readdirSync(path) !== undefined } catch { return false }
}
