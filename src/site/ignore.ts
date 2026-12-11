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
  /**
   * 0.19.0 (#124): the build's own inputs are needed too: the files its commands name (`bun scripts/build-content.ts`),
   * found by following `buildCommand` (default the package's `vercel-build` or `build` script), `installCommand` and
   * the package scripts they run; and the site configuration when a command runs `orbcraft-site` (the build's
   * `orbcraft-site precompress` reads it). False: only `keep`.
   */
  buildCommand?: string | false
  /** Vercel's install command, followed as `buildCommand`. */
  installCommand?: string
  /** The site configuration file, relative to the root; default the site.config.mjs, .js or .ts that exists. */
  configFile?: string
}

export interface BuildInput {
  /** Relative to the root, with `/`. */
  path: string
  /** Why it is needed: the command that names it. */
  reason: string
}

const RUNNERS = /^(?:bun|bunx|node|npx|tsx|ts-node|deno|python3?|sh|bash|pnpm|yarn|npm)$/
/**
 * The files a build reads because its commands name them (0.19.0, #124): each `&&`/`;`/`||` part of the commands, the
 * package scripts they run (`bun run x`, `npm run x`, `pnpm x`, `yarn x`; followed, at most 8 deep), every argument
 * that is a file or folder of the root, the package's scripts folder file of a `bun x.ts`, and the site configuration
 * when one of them runs `orbcraft-site`. Read only; the commands are not run.
 */
export function buildInputs(root: string, commands: readonly string[], options: {configFile?: string} = {}): BuildInput[] {
  let scripts: Record<string, string> = {}
  try { scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {} } catch {}
  const found = new Map<string, string>()
  const seen = new Set<string>()
  const follow = (command: string, depth: number) => {
    if (depth > 8 || seen.has(command)) return
    seen.add(command)
    for (const part of command.split(/&&|\|\||;/)) {
      const words = part.trim().split(/\s+/).filter(Boolean).filter(word => !/^[A-Z_][A-Z0-9_]*=/.test(word))
      if (!words.length) continue
      // `npm run x`, `bun run x`, `pnpm x`, `yarn x`: the package script x.
      const run = words[1] === 'run' ? words[2] : /^(?:pnpm|yarn)$/.test(words[0]) ? words[1] : words[0] === 'bun' && scripts[words[1]] !== undefined ? words[1] : undefined
      if (run && /^(?:bun|npm|pnpm|yarn)$/.test(words[0]) && scripts[run] !== undefined) follow(scripts[run], depth + 1)
      if (words.includes('orbcraft-site')) {
        const config = options.configFile ?? ['site.config.mjs', 'site.config.js', 'site.config.ts'].find(file => existsSync(join(root, file)))
        if (config && !found.has(config)) found.set(config, `${part.trim()} reads it`)
      }
      for (const word of words.slice(RUNNERS.test(words[0]) ? 1 : 0)) {
        const path = word.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '').replace(/\\/g, '/').replace(/\/+$/, '')
        if (!path || path.startsWith('-') || path.startsWith('/') || path.includes('..') || /[*?$`]/.test(path) || !/[/.]/.test(path)) continue
        if (existsSync(join(root, path)) && !found.has(path)) found.set(path, `${part.trim()} names it`)
      }
    }
  }
  for (const command of commands) if (command) follow(command, 0)
  return [...found].map(([path, reason]) => ({path, reason}))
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
  if (options.buildCommand !== false) {
    let command = options.buildCommand
    if (command === undefined) {
      try { const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}; command = scripts['vercel-build'] ?? scripts.build } catch {}
    }
    for (const input of buildInputs(root, [command ?? '', options.installCommand ?? ''], {configFile: options.configFile})) {
      if (keep.includes(input.path)) continue
      const rule = ignoredBy(rules, input.path, safeIsDirectory(join(root, input.path)))
      if (rule) issues.push({checker: 'vercelignore', severity: 'error', file, message: `${input.path} is needed by the build (${input.reason}) but line ${rule.line} (${rule.text}) leaves it out`})
    }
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
