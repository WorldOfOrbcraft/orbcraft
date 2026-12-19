import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {splitSource} from './splitId'
import {fromImports} from './imports'

// 0.35.0 (evo-neon and homo `vite.config.ts`): a chunk group of a site that names the library's built files
// (`dist/adapters.js`, `dist/core/projection.js`, `core/(projection|projectionIds|angles|types)\.js`). A built file of
// the library is shared code between its entries; its name changes when the library moves a function, and the group
// quietly stops matching (the modules fall back into the generic chunk and the first screen splits again). The entries
// are the interface: `import {orbcraftModules} from '@dajiaohuang/orbcraft/bundler'` names them by their public subpath.
// It runs at build time in Node; nothing here reaches a browser bundle.
// 0.37.0: an entry's closure is 8 to 29 files where a site's route needed five (evo-neon's map route grouped the five
// by name: grouping the closures grew it from 73.5 to 78.6-81.4 KiB). A selection may also name what an entry exports,
// which stands for the built file that defines it, and `imports: false` takes the selected files alone.

/**
 * Which of the library's built files: public subpaths, each standing for its entry's file (`['.', './adapters']`), or
 * per subpath `true` for its entry's file or a list of names it exports, each standing for the built file that defines
 * that name (`{'./adapters': true, '.': ['normalizeCamera', 'wrapLongitude']}`). A name is followed through the
 * re-exports of the built files to its definition, so it keeps naming the right file when the library moves it.
 */
export type OrbcraftSelection = readonly string[] | {readonly [subpath: string]: true | readonly string[]}

export interface OrbcraftModulesOptions {
  /**
   * Files taken out of the group, with every built file they import statically (what another group or entry already
   * holds): `orbcraftModules(['.'], {except: ['./view']})` is what the root entry needs and `./view` does not.
   */
  except?: OrbcraftSelection
  /**
   * 0.37.0: false takes the selected files alone, not the files they import: the exact set a route names. Default true:
   * the selected files and every built file they import statically (with `import()` too when `dynamic` is set).
   */
  imports?: boolean
  /** The package's directory (the one with its package.json). Default: `node_modules/@dajiaohuang/orbcraft` found upwards from `cwd`, else the package this module is part of. */
  root?: string
  /** Where to look for the package. Default `process.cwd()`. */
  cwd?: string
  /** Also follow `import()`: the modules the entries load on demand. Default false: what the entries load with them. */
  dynamic?: boolean
}

/** The built files of some of the library's entries. */
export interface OrbcraftModules {
  /** Absolute paths (forward slashes, as the file system names them) of the selected files (and of every built file they import, unless `imports` is false), less `except`'s. */
  files: ReadonlySet<string>
  /** Whether a module id (a path, with a query or as a part `splitModules()` made) is one of `files`: for `manualChunks` and `codeSplitting` groups. */
  test(id: string): boolean
}

const OWNER = '@dajiaohuang/orbcraft'
const PACKAGE_JSON = /(?:^|[\\/])package\.json$/
// import "./x.js", import a from "./x.js", import {a} from "./x.js", export * from "./x.js", export {a} from "./x.js" (the minified forms too);
// import("./x.js") has a parenthesis after import and is not matched here.
const STATIC = /\b(?:import|export)\s*(?:[^'"()]*?[\s}*]from\s*)?["'](\.{1,2}\/[^"']+)["']/g
const DYNAMIC = /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g

const slashed = (path: string) => path.replace(/\\/g, '/')
function packageNamed(dir: string): string | null {
  try {
    const found = join(dir, 'package.json')
    return existsSync(found) && JSON.parse(readFileSync(found, 'utf8')).name === OWNER ? dir : null
  } catch { return null }
}
function findRoot(cwd: string): string {
  for (let dir = resolve(cwd), parent = dirname(dir); ; dir = parent, parent = dirname(dir)) {
    const found = packageNamed(join(dir, 'node_modules', OWNER)) ?? packageNamed(dir)
    if (found) return found
    if (parent === dir) break
  }
  // This module's own package (a link, a workspace, the repository's tests).
  for (let dir = dirname(fileURLToPath(import.meta.url)), parent = dirname(dir); ; dir = parent, parent = dirname(dir)) {
    const found = packageNamed(dir)
    if (found) return found
    if (parent === dir) break
  }
  throw new Error(`Cannot find ${OWNER}: pass root`)
}

function entryFile(exports: Record<string, unknown>, subpath: string): string {
  const entry = exports[subpath]
  const file = typeof entry === 'string' ? entry : entry && typeof entry === 'object' ? (entry as Record<string, unknown>).import ?? (entry as Record<string, unknown>).default : undefined
  if (typeof file !== 'string') throw new RangeError(`${OWNER} has no entry ${subpath}: its public subpaths are those of "exports" in its package.json`)
  return file
}

// The import and export statements of a built file, as Rolldown and Rollup write them (minified or not): enough to
// follow an exported name to the file that defines it.
const IMPORT_NAMED = /\bimport\s*\{([^}]*)\}\s*from\s*(["'])([^"']+)\2/g
const IMPORT_DEFAULT = /\bimport\s+([\w$]+)\s*(?:,\s*(?:\{([^}]*)\}|\*\s*as\s+([\w$]+))\s*)?from\s*(["'])([^"']+)\4/g
const IMPORT_NAMESPACE = /\bimport\s*\*\s*as\s+([\w$]+)\s*from\s*(["'])([^"']+)\2/g
const EXPORT_FROM = /\bexport\s*\{([^}]*)\}\s*from\s*(["'])([^"']+)\2/g
const EXPORT_NAMESPACE = /\bexport\s*\*\s*as\s+([\w$]+)\s*from\s*(["'])([^"']+)\2/g
const EXPORT_ALL = /\bexport\s*\*\s*from\s*(["'])([^"']+)\1/g
const EXPORT_LIST = /\bexport\s*\{([^}]*)\}(?!\s*from\b)/g
const EXPORT_DECLARATION = /\bexport\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s*([\w$]+)/g
const EXPORT_DEFAULT = /\bexport\s+default\b/

type Binding = {from: string; name: string}
interface ModuleShape {
  /** A local name and the module and name it is imported from (`*` for a namespace). */
  imports: Map<string, Binding>
  /** An exported name and the local it exports, or the module and name it re-exports. */
  exports: Map<string, string | Binding>
  /** `export * from` targets. */
  all: string[]
}

/** `a`, `a as b`: [imported or local, its other name]. */
function specifiers(list: string): [string, string][] {
  return list.split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const [first, second] = part.split(/\s+as\s+/).map(name => name.replace(/^["']|["']$/g, ''))
    return [first, second ?? first]
  })
}

function shapeOf(code: string): ModuleShape {
  const imports = new Map<string, Binding>(), exports = new Map<string, string | Binding>(), all: string[] = []
  for (const [, list, , from] of code.matchAll(IMPORT_NAMED)) for (const [name, local] of specifiers(list)) imports.set(local, {from, name})
  for (const [, local, list, namespace, , from] of code.matchAll(IMPORT_DEFAULT)) {
    if (local === 'type') continue
    imports.set(local, {from, name: 'default'})
    if (list) for (const [name, other] of specifiers(list)) imports.set(other, {from, name})
    if (namespace) imports.set(namespace, {from, name: '*'})
  }
  for (const [, local, , from] of code.matchAll(IMPORT_NAMESPACE)) imports.set(local, {from, name: '*'})
  for (const [, list, , from] of code.matchAll(EXPORT_FROM)) for (const [name, exported] of specifiers(list)) exports.set(exported, {from, name})
  for (const [, exported, , from] of code.matchAll(EXPORT_NAMESPACE)) exports.set(exported, {from, name: '*'})
  for (const [, , from] of code.matchAll(EXPORT_ALL)) all.push(from)
  for (const [, list] of code.matchAll(EXPORT_LIST)) for (const [local, exported] of specifiers(list)) exports.set(exported, local)
  for (const [, name] of code.matchAll(EXPORT_DECLARATION)) exports.set(name, name)
  if (EXPORT_DEFAULT.test(code)) exports.set('default', 'default')
  return {imports, exports, all}
}

/**
 * The built files of the library's entries, by their public subpaths (`'.'`, `'./view/interact'`), together with the
 * files they import statically: the modules those entries need to start. A site's chunk group tests them with `test(id)`
 * instead of a pattern on `dist/core/projection.js`:
 *
 * ```ts
 * import {orbcraftModules} from '@dajiaohuang/orbcraft/bundler'
 * const map = orbcraftModules(['.', './adapters'])
 * // codeSplitting: {groups: [{name: 'orbcraft-map', test: id => map.test(id)}]}
 * ```
 *
 * 0.37.0: a closure is the whole of what an entry loads; a route that needs a few of its files names what it imports
 * instead, and takes those files alone with `imports: false`:
 *
 * ```ts
 * // The files that define these names, and no file they import (evo-neon's map route: five files, not 8 to 29).
 * const route = orbcraftModules({'./adapters': true, '.': ['normalizeCamera', 'wrapLongitude', 'DEFAULT_ZOOM_LIMITS']}, {imports: false})
 * ```
 *
 * The files are those of the installed package, read when this is called (`dist` must be built: a repository checkout
 * is not enough); the imports are read from the built text, so a name of the library's own that moves is followed.
 * `import()` is not followed unless `dynamic` is set, so what an entry loads on demand stays out of the group. A part
 * `splitModules()` made of a library file counts as that file. A file the library imports from `node_modules` (d3) is
 * not in the set, nor is a name an entry re-exports from one: name it in the group beside this one.
 *
 * 0.39.0: `orbcraftImports()` reads the selection from the site's sources, so a name the site starts to import joins
 * the group at the next build (`orbcraftModules(orbcraftImports(['src'], {subpaths: ['.']}), {imports: false})`).
 * @throws RangeError for a subpath the package does not export, or a name its entry does not export (except in a
 * selection orbcraftImports() made, where such a name is a type and is skipped); Error when the package or an entry's
 * file is not found
 */
export function orbcraftModules(selection: OrbcraftSelection, options: OrbcraftModulesOptions = {}): OrbcraftModules {
  const root = options.root ?? findRoot(options.cwd ?? process.cwd())
  const exports = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports ?? {}) as Record<string, unknown>
  const shapes = new Map<string, ModuleShape>()
  const shape = (file: string) => {
    let found = shapes.get(file)
    if (!found) shapes.set(file, found = shapeOf(readFileSync(file, 'utf8')))
    return found
  }
  /** The file that defines what `file` exports as `name`: undefined when it does not export it, null when a package outside defines it. */
  const definition = (file: string, name: string, seen = new Set<string>()): string | null | undefined => {
    const key = file + '\0' + name
    if (seen.has(key)) return undefined
    seen.add(key)
    const {imports, exports, all} = shape(file)
    const follow = (binding: Binding) => {
      if (!/^\.{1,2}\//.test(binding.from)) return null
      const target = resolve(dirname(file), binding.from)
      return binding.name === '*' ? target : definition(target, binding.name, seen)
    }
    const exported = exports.get(name)
    if (exported !== undefined) {
      if (typeof exported !== 'string') return follow(exported)
      const imported = imports.get(exported)
      return imported ? follow(imported) : file
    }
    for (const from of all) {
      const found = follow({from, name})
      if (found !== undefined) return found
    }
    return undefined
  }
  const selected = (chosen: OrbcraftSelection): string[] => {
    if (Array.isArray(chosen)) return (chosen as readonly string[]).map(subpath => resolve(root, entryFile(exports, subpath)))
    return Object.entries(chosen as Record<string, true | readonly string[]>).flatMap(([subpath, names]) => {
      const entry = resolve(root, entryFile(exports, subpath))
      if (names === true) return [entry]
      // 0.39: a name of an orbcraftImports() selection that the built entry does not export is a type (imported
      // without `type`), which has no build file.
      const lenient = fromImports(chosen as object)
      return names.flatMap(name => {
        const found = definition(entry, name)
        if (found === undefined) {
          if (lenient) return []
          throw new RangeError(`${OWNER}${subpath.slice(1)} does not export ${name}`)
        }
        return found === null ? [] : [found]
      })
    })
  }
  const closure = (start: readonly string[], follow: boolean): Set<string> => {
    const seen = new Set<string>(), pending = [...start]
    for (let file; (file = pending.pop()) !== undefined;) {
      const real = slashed(realpathSync(file))
      if (seen.has(real)) continue
      seen.add(real)
      if (!follow) continue
      const code = readFileSync(file, 'utf8')
      for (const pattern of options.dynamic ? [STATIC, DYNAMIC] : [STATIC]) {
        for (const match of code.matchAll(pattern)) {
          const target = resolve(dirname(file), match[1])
          if (/\.m?js$/.test(target) && existsSync(target)) pending.push(target)
        }
      }
    }
    return seen
  }
  const files = closure(selected(selection), options.imports ?? true)
  if (options.except) for (const file of closure(selected(options.except), true)) files.delete(file)
  const cache = new Map<string, boolean>()
  return {
    files,
    test(id) {
      const path = splitSource(id) ?? id, clean = path.indexOf('?') < 0 ? path : path.slice(0, path.indexOf('?'))
      let known = cache.get(clean)
      if (known === undefined) {
        const plain = slashed(clean)
        let found = files.has(plain)
        if (!found && !PACKAGE_JSON.test(plain) && /\.m?js$/.test(plain)) {
          try { found = files.has(slashed(realpathSync(clean))) } catch { /* a virtual module */ }
        }
        cache.set(clean, known = found)
      }
      return known
    },
  }
}
