import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, resolve} from 'node:path'

// 0.39.0 (homo and evo-neon `vite.config.ts`): a chunk group that names what a route imports from the library
// (`orbcraftModules({'.': ['LatestRequest', 'resolveQuality', …]}, {imports: false})`) is a list kept by hand beside the
// imports it copies: a name the site starts to import later is outside the group until someone adds it, and its build
// file falls back into another chunk. `orbcraftImports()` reads the names from the site's own sources at build time, so
// the list follows the imports. It runs in Node; nothing here reaches a browser bundle.

const OWNER = '@dajiaohuang/orbcraft'
const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const SPECIFIER = String.raw`@dajiaohuang\/orbcraft(?:\/[\w.\/-]*)?`
// Statements as they start a line or follow `;` or `}` (code written on one line, minified site code included), so a
// comment or a JSDoc example (` * import …`) is not one. Clauses may span lines.
const IMPORT_FROM = new RegExp(String.raw`(?:^|[;}])[ \t]*import\s*(type\b\s*)?([\w$\s{},*]*?)\s*from\s*(['"])(${SPECIFIER})\3`, 'gm')
const IMPORT_BARE = new RegExp(String.raw`(?:^|[;}])[ \t]*import\s*(['"])(${SPECIFIER})\1`, 'gm')
const EXPORT_FROM = new RegExp(String.raw`(?:^|[;}])[ \t]*export\s*(type\b\s*)?(\{[\w$\s,'"]*\}|\*(?:\s*as\s+[\w$]+)?)\s*from\s*(['"])(${SPECIFIER})\3`, 'gm')

/** What a site imports from the library: per public subpath (`'.'`, `'./adapters'`), `true` for the whole entry (a
 * namespace import, `export *` or a bare import) or the names it imports, sorted. An `OrbcraftSelection`. */
export type OrbcraftImports = {readonly [subpath: string]: true | readonly string[]}

export interface OrbcraftImportsOptions {
  /** The directory the sources are relative to. Default `process.cwd()`. */
  cwd?: string
  /** Only these public subpaths (`['.']` for the root entry). Default: every subpath the sources import. */
  subpaths?: readonly string[]
  /** File extensions read in a directory or a glob. Default `.ts .tsx .mts .cts .js .jsx .mjs .cjs` (never `.d.ts`). */
  extensions?: readonly string[]
}

// Selections made here: names in them that the built entry does not export are skipped by orbcraftModules(), since a
// type imported without `type` (`import {LonLat} from …`) has no build file.
const derived = new WeakSet<object>()
/** Whether a selection came from orbcraftImports(). @internal */
export const fromImports = (selection: object) => derived.has(selection)

/**
 * The names a site's sources import from the library, read from the files themselves: `import {a, b as c}`,
 * `import d, {e}`, `export {f} from` (the re-exports of a site module) and their one-line forms. `import type`,
 * `export type` and `type` specifiers are left out; `import * as ns`, `export *` and `import '…'` take the whole entry
 * (`true`). `import()` is not read: what a route loads on demand stays out of its group.
 *
 * `sources` are files, directories (every file below them with one of `extensions`, without `node_modules` and dot
 * directories) and globs (`*` within a name, `**` across directories, `?`, `{a,b}`), relative to `cwd`. With
 * orbcraftModules() it makes a chunk group of the build files that define what the site imports, which a new import
 * joins at the next build:
 *
 * ```ts
 * import {orbcraftImports, orbcraftModules} from '@dajiaohuang/orbcraft/bundler'
 * // The build files of the root entry's names that src/ and shared/ import, without their own imports.
 * const core = orbcraftModules(orbcraftImports(['src', 'shared'], {subpaths: ['.']}), {imports: false})
 * // A route: the names one module imports from two entries.
 * const route = orbcraftModules(orbcraftImports('src/utils/mapProjection.ts', {subpaths: ['.', './adapters']}), {imports: false})
 * ```
 *
 * A name orbcraftModules() does not find in the built entry (a type imported without `type`) is skipped for a
 * selection made here, where a list written by hand throws. Statements are found by pattern, not parsed: an import
 * inside a string or a template is read as one.
 * @throws Error when a source does not exist
 */
export function orbcraftImports(sources: string | readonly string[], options: OrbcraftImportsOptions = {}): OrbcraftImports {
  const cwd = resolve(options.cwd ?? process.cwd()), extensions = options.extensions ?? DEFAULT_EXTENSIONS
  const only = options.subpaths ? new Set(options.subpaths) : null
  const files = new Set<string>()
  for (const source of typeof sources === 'string' ? [sources] : sources) for (const file of sourceFiles(cwd, source, extensions)) files.add(file)
  const names = new Map<string, Set<string> | true>()
  const add = (specifier: string, name: string | true) => {
    const subpath = specifier === OWNER ? '.' : '.' + specifier.slice(OWNER.length)
    if (only && !only.has(subpath)) return
    const known = names.get(subpath)
    if (known === true) return
    if (name === true) {names.set(subpath, true); return}
    if (known) known.add(name); else names.set(subpath, new Set([name]))
  }
  for (const file of [...files].sort()) {
    const code = readFileSync(file, 'utf8')
    for (const [, type, clause, , specifier] of code.matchAll(IMPORT_FROM)) {
      if (type) continue
      for (const name of clauseNames(clause)) add(specifier, name)
    }
    for (const [, , specifier] of code.matchAll(IMPORT_BARE)) add(specifier, true)
    for (const [, type, clause, , specifier] of code.matchAll(EXPORT_FROM)) {
      if (type) continue
      if (clause.startsWith('*')) {add(specifier, true); continue}
      for (const name of listNames(clause.slice(1, -1))) add(specifier, name)
    }
  }
  const out: Record<string, true | readonly string[]> = {}
  for (const subpath of [...names.keys()].sort()) {
    const found = names.get(subpath)!
    out[subpath] = found === true ? true : [...found].sort()
  }
  derived.add(out)
  return out
}

/** The imported names of an import clause (`a`, `a, {b, type c}`, `{d as e}`, `* as f`); `true` for a namespace. */
function clauseNames(clause: string): (string | true)[] {
  const out: (string | true)[] = []
  const brace = clause.indexOf('{')
  const head = (brace < 0 ? clause : clause.slice(0, brace)).trim().replace(/,$/, '').trim()
  if (head.includes('*')) out.push(true)
  else if (head) out.push('default')
  if (brace >= 0) out.push(...listNames(clause.slice(brace + 1, clause.lastIndexOf('}'))))
  return out
}

/** The imported (or re-exported) names of a specifier list, without `type` specifiers. */
function listNames(list: string): string[] {
  const out: string[] = []
  for (const part of list.split(',')) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    if (!words.length) continue
    // `type a`, `type a as b` are types; `type`, `type as b` import a value named type.
    if (words[0] === 'type' && words.length > 1 && words[1] !== 'as') continue
    out.push(words[0].replace(/^["']|["']$/g, ''))
  }
  return out
}

function sourceFiles(cwd: string, source: string, extensions: readonly string[]): string[] {
  const readable = (name: string) => !name.endsWith('.d.ts') && extensions.some(extension => name.endsWith(extension))
  if (!/[*?{]/.test(source)) {
    const path = resolve(cwd, source)
    if (!existsSync(path)) throw new Error(`orbcraftImports: ${source} does not exist under ${cwd}`)
    return statSync(path).isDirectory() ? walk(path).filter(readable) : [path]
  }
  // The directory before the first segment with a pattern, walked and matched against the whole pattern.
  const segments = source.replace(/\\/g, '/').split('/')
  const fixed = segments.findIndex(segment => /[*?{]/.test(segment))
  const base = resolve(cwd, segments.slice(0, fixed).join('/') || '.')
  if (!existsSync(base)) return []
  const pattern = globPattern(relative(cwd, resolve(cwd, source.replace(/\\/g, '/'))).replace(/\\/g, '/'))
  return walk(base).filter(file => readable(file) && pattern.test(relative(cwd, file).replace(/\\/g, '/')))
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(path))
    else if (entry.isFile()) out.push(path)
  }
  return out
}

function globPattern(glob: string): RegExp {
  let out = '', depth = 0
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*' && glob[i + 1] === '*') {
      i++
      if (glob[i + 1] === '/') {i++; out += '(?:.*/)?'} else out += '.*'
    } else if (c === '*') out += '[^/]*'
    else if (c === '?') out += '[^/]'
    else if (c === '{') {depth++; out += '(?:'}
    else if (c === '}' && depth) {depth--; out += ')'}
    else if (c === ',' && depth) out += '|'
    else out += c.replace(/[.+^$()|[\]\\]/g, '\\$&')
  }
  return new RegExp('^' + out + '$')
}
