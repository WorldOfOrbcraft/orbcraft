import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative, resolve} from 'node:path'

// 0.39.0 (homo and evo-neon `vite.config.ts`): a chunk group that names what a route imports from the library
// (`orbcraftModules({'.': ['LatestRequest', 'resolveQuality', …]}, {imports: false})`) is a list kept by hand beside the
// imports it copies: a name the site starts to import later is outside the group until someone adds it, and its build
// file falls back into another chunk. `orbcraftImports()` reads the names from the site's own sources at build time, so
// the list follows the imports. It runs in Node; nothing here reaches a browser bundle.

const OWNER = '@dajiaohuang/orbcraft'
const DEFAULT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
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
  /** 0.40: also read `import('…')`, so that what a route loads on demand joins its group. The names are those a
   * destructuring takes (`const {a, b: c} = await import('…')`, `import('…').then(({a}) => …)`); any other use takes
   * the whole entry (`true`). Default false. */
  dynamic?: boolean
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
 * (`true`). `import()` is read only with `dynamic: true`; without it what a route loads on demand stays out of its
 * group.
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
 * selection made here, where a list written by hand throws. 0.40: the sources are read by a small tokenizer (strings,
 * templates with their `${…}` code, comments and regular expressions), not by pattern, so text that only looks like
 * an import is left out wherever it stands. It is not a parser: JSX text holding a quote or a slash can hide the rest
 * of its line, and a statement it cannot follow is skipped.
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
    // Only a file that names the package can import from it (an escape in the specifier aside).
    const code = readFileSync(file, 'utf8')
    if (!code.includes(OWNER)) continue
    for (const [specifier, name] of moduleImports(code, options.dynamic ?? false)) if (specifier === OWNER || specifier.startsWith(OWNER + '/')) add(specifier, name)
  }
  const out: Record<string, true | readonly string[]> = {}
  for (const subpath of [...names.keys()].sort()) {
    const found = names.get(subpath)!
    out[subpath] = found === true ? true : [...found].sort()
  }
  derived.add(out)
  return out
}

// 0.40: a small tokenizer, enough to tell code from strings, templates, comments and regular expressions. Names (and
// numbers) and punctuation are kept one character at a time; string literals keep their value; a template without
// `${…}` is a string, one with it a `template` whose substitutions are tokenized as code. Strings and regular
// expressions end at a line break, so a quote or a slash it misreads (JSX text) costs at most the rest of its line.
type Token = {kind: 'name' | 'number' | 'string' | 'template' | 'punct'; value: string}
/** Names after which `/` starts a regular expression, not a division. */
const BEFORE_EXPRESSION = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'extends'])
const CONTROL = new Set(['if', 'while', 'for', 'with'])
const NAME = /[\p{ID_Continue}$\u200c\u200d]/u
const isName = (code: string, i: number) => {
  const c = code.charCodeAt(i)
  return c < 128 ? c >= 97 && c <= 122 || c >= 65 && c <= 90 || c >= 48 && c <= 57 || c === 95 || c === 36 : NAME.test(code[i])
}
function lex(code: string): Token[] {
  const out: Token[] = [], n = code.length
  // The brace depth at each open `${`: its `}` resumes the template.
  const substitutions: number[] = []
  // Per open `(`: whether it opens the head of `if`, `while`, `for` or `with`; and whether the last `)` closed one.
  const parens: boolean[] = []
  let controlHead = false
  // A hashbang line is a comment.
  let i = code.startsWith('#!') ? (code.indexOf('\n') + 1 || n) : 0, depth = 0
  const quoted = (quote: string) => {
    let value = ''
    for (i++; i < n; i++) {
      const c = code[i]
      if (c === quote) { i++; return value }
      if (c === '\n') return null
      if (c === '\\') { value += code[i + 1] ?? ''; i++; continue }
      value += c
    }
    return null
  }
  // From inside a template to its end (false) or to a `${` (true).
  const template = (start: number, plain: boolean) => {
    for (; i < n; i++) {
      const c = code[i]
      if (c === '\\') { i++; continue }
      if (c === '`') { i++; out.push({kind: plain ? 'string' : 'template', value: plain ? code.slice(start, i - 1) : ''}); return }
      if (c === '$' && code[i + 1] === '{') { i += 2; out.push({kind: 'template', value: ''}); substitutions.push(depth++); return }
    }
  }
  const regexAllowed = () => {
    const last = out[out.length - 1]
    if (!last) return true
    if (last.kind === 'name') return BEFORE_EXPRESSION.has(last.value)
    if (last.kind !== 'punct') return false
    // `)` ends an expression unless it closes the head of `if`, `while`, `for` or `with`.
    return last.value === ')' ? controlHead : last.value !== ']' && last.value !== '}'
  }
  while (i < n) {
    const c = code[i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\ufeff' || c === '\u00a0' || c === '\u2028' || c === '\u2029') { i++; continue }
    if (c === '/' && code[i + 1] === '/') { const end = code.indexOf('\n', i); i = end < 0 ? n : end; continue }
    if (c === '/' && code[i + 1] === '*') { const end = code.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue }
    if (c === "'" || c === '"') {
      const value = quoted(c)
      if (value !== null) out.push({kind: 'string', value})
      continue
    }
    if (c === '`') { i++; template(i, !code.slice(i, code.indexOf('`', i) < 0 ? n : code.indexOf('`', i)).includes('${')); continue }
    if (c === '/' && regexAllowed()) {
      let klass = false
      for (i++; i < n && code[i] !== '\n'; i++) {
        const r = code[i]
        if (r === '\\') i++
        else if (r === '[') klass = true
        else if (r === ']') klass = false
        else if (r === '/' && !klass) { i++; break }
      }
      while (i < n && isName(code, i)) i++
      out.push({kind: 'number', value: ''})
      continue
    }
    if (isName(code, i) || c === '\\' || c === '#') {
      const start = i
      for (i++; i < n && (isName(code, i) || code[i] === '\\'); i++);
      out.push({kind: /[0-9]/.test(c) ? 'number' : 'name', value: code.slice(start, i)})
      continue
    }
    if (c === '(') { const last = out[out.length - 1]; parens.push(last?.kind === 'name' && CONTROL.has(last.value)) }
    else if (c === ')') controlHead = parens.pop() ?? false
    if (c === '{') depth++
    else if (c === '}') {
      if (substitutions.length && substitutions[substitutions.length - 1] === depth - 1) {
        substitutions.pop(); depth--; i++; template(i, false); continue
      }
      depth = Math.max(0, depth - 1)
    }
    out.push({kind: 'punct', value: c}); i++
  }
  return out
}

/** What one module imports, as [specifier, name] pairs: `true` for a whole module. */
export function moduleImports(code: string, dynamic = false): [string, string | true][] {
  const tokens = lex(code), out: [string, string | true][] = []
  const at = (k: number) => tokens[k] as Token | undefined
  const is = (k: number, value: string, kind: Token['kind'] = 'punct') => tokens[k]?.kind === kind && tokens[k].value === value
  const name = (k: number, value: string) => is(k, value, 'name')
  // A `{…}` from k (the brace): the index after its `}`.
  const close = (k: number) => {
    for (let d = 0; k < tokens.length; k++) {
      if (is(k, '{') || is(k, '(') || is(k, '[')) d++
      else if ((is(k, '}') || is(k, ')') || is(k, ']')) && --d === 0) return k + 1
    }
    return -1
  }
  // The specifiers of a `{…}` list from `from` to `to` (exclusive of the braces): imported names, `type` ones left out.
  const specifiers = (from: number, to: number) => {
    const names: string[] = []
    let part: Token[] = []
    const flush = () => {
      const words = part.map(t => t.value)
      // `type a`, `type a as b` are types; `type`, `type as b` import a value named type.
      if (words.length && !(words[0] === 'type' && part[0].kind === 'name' && words.length > 1 && words[1] !== 'as')) names.push(words[0])
      part = []
    }
    for (let k = from; k < to; k++) if (is(k, ',')) flush(); else part.push(tokens[k])
    flush()
    return names
  }
  // The keys an object pattern from `from` to `to` (exclusive of the braces) takes: `true` for a rest element.
  const keys = (from: number, to: number) => {
    const found: (string | true)[] = []
    for (let k = from, first = true; k < to; k++) {
      if (first) {
        if (is(k, '.') && is(k + 1, '.') && is(k + 2, '.')) found.push(true)
        else if (tokens[k].kind === 'name' || tokens[k].kind === 'string') found.push(tokens[k].value)
        else if (is(k, '[')) found.push(true)
        first = false
      }
      if (is(k, '{') || is(k, '(') || is(k, '[')) { const end = close(k); if (end < 0) break; k = end - 1; continue }
      if (is(k, ',')) first = true
    }
    return found
  }
  const specifier = (k: number) => at(k)?.kind === 'string' ? at(k)!.value : undefined
  // The opener (`{`, `(` or `[`) left of k that k stands in, or -1.
  const opener = (k: number) => {
    for (let d = 0; --k >= 0;) {
      if (is(k, '}') || is(k, ')') || is(k, ']')) d++
      else if ((is(k, '{') || is(k, '(') || is(k, '[')) && d-- === 0) return k
    }
    return -1
  }
  // The object pattern (its `{` and the index after its `}`) a declaration `= await` gives the value at k:
  // `const {a} = await import('…')`, or the element of `const [{a}, {b}] = await Promise.all([import('…'), …])` at the
  // same place as the import.
  const destructured = (k: number): [number, number] | undefined => {
    let element = -1
    let start = k
    const list = opener(k)
    if (list > 0 && is(list, '[') && is(list - 1, '(') && name(list - 2, 'all') && is(list - 3, '.') && name(list - 4, 'Promise')) {
      element = 0
      for (let j = list + 1; j < k; j++) {
        if (is(j, '{') || is(j, '(') || is(j, '[')) { const end = close(j); if (end < 0) return; j = end - 1 }
        else if (is(j, ',')) element++
      }
      start = list - 4
    }
    if (!name(start - 1, 'await') || !is(start - 2, '=')) return
    const end = start - 2
    if (element < 0) {
      if (!is(end - 1, '}')) return
      const open = opener(end - 1)
      return open >= 0 && is(open, '{') && declared(open) ? [open, end] : undefined
    }
    if (!is(end - 1, ']')) return
    const open = opener(end - 1)
    if (open < 0 || !is(open, '[') || !declared(open)) return
    for (let j = open + 1, n = 0; j < end - 1; j++) {
      if (n === element && is(j, '{')) { const stop = close(j); return stop > 0 ? [j, stop] : undefined }
      if (is(j, '{') || is(j, '(') || is(j, '[')) { const stop = close(j); if (stop < 0) return; j = stop - 1 }
      else if (is(j, ',')) n++
      if (n > element) return
    }
  }
  const declared = (open: number) => name(open - 1, 'const') || name(open - 1, 'let') || name(open - 1, 'var')
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k]
    if (token.kind !== 'name' || (token.value !== 'import' && token.value !== 'export')) continue
    // A property (`a.import`, `a?.import`) or an object key (`{import: …}`) is not a statement.
    if (is(k - 1, '.') || is(k + 1, ':')) continue
    if (token.value === 'import') {
      if (is(k + 1, '(')) {
        const from = specifier(k + 2)
        if (!dynamic || from === undefined || !(is(k + 3, ')') || is(k + 3, ','))) continue
        // A type: `typeof import('…')`, `import('…').Name` (a promise has no such property in code).
        const after = close(k + 1)
        if (name(k - 1, 'typeof') || after > 0 && is(after, '.') && !name(after + 1, 'then')) continue
        // `const {a, b: c} = await import('…')`
        const pattern = destructured(k)
        if (pattern) { for (const key of keys(pattern[0] + 1, pattern[1] - 1)) out.push([from, key]); continue }
        // `import('…').then(({a}) => …)` or `.then(function ({a}) {…})`
        if (after > 0 && is(after, '.') && name(after + 1, 'then') && is(after + 2, '(')) {
          let open = after + 3
          if (name(open, 'function') || name(open, 'async')) while (open < tokens.length && !is(open, '(')) open++
          if (name(open, 'async')) open++
          if (is(open, '(') && is(open + 1, '{')) {
            const end = close(open + 1)
            if (end > 0) { for (const key of keys(open + 2, end - 1)) out.push([from, key]); continue }
          }
        }
        out.push([from, true])
        continue
      }
      if (is(k + 1, '.')) continue
      const bare = specifier(k + 1)
      if (bare !== undefined) { out.push([bare, true]); continue }
      // import [type] [default][, ]{…} | * as ns from '…'
      let j = k + 1
      if (name(j, 'type') && !(name(j + 1, 'from') && at(j + 2)?.kind === 'string') && !is(j + 1, ',')) continue
      const names: (string | true)[] = []
      if (at(j)?.kind === 'name' && !name(j, 'from')) { names.push('default'); j++; if (is(j, ',')) j++ }
      else if (name(j, 'from') && name(j + 1, 'from')) { names.push('default'); j++ }
      if (is(j, '*') && name(j + 1, 'as') && at(j + 2)?.kind === 'name') { names.push(true); j += 3 }
      else if (is(j, '{')) {
        const end = close(j)
        if (end < 0) continue
        names.push(...specifiers(j + 1, end - 1)); j = end
      }
      if (!name(j, 'from')) continue
      const from = specifier(j + 1)
      if (from !== undefined) for (const n of names) out.push([from, n])
      continue
    }
    // export [type] {…} from '…' | export * [as ns] from '…'
    let j = k + 1
    if (name(j, 'type')) continue
    if (is(j, '*')) {
      j++
      if (name(j, 'as')) j += 2
      if (name(j, 'from') && specifier(j + 1) !== undefined) out.push([specifier(j + 1)!, true])
      continue
    }
    if (!is(j, '{')) continue
    const end = close(j)
    if (end < 0 || !name(end, 'from')) continue
    const from = specifier(end + 1)
    if (from !== undefined) for (const n of specifiers(j + 1, end - 1)) out.push([from, n])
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
