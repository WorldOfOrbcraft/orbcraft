import {existsSync, readFileSync, realpathSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {splitSource} from './splitId'

// 0.35.0 (evo-neon and homo `vite.config.ts`): a chunk group of a site that names the library's built files
// (`dist/adapters.js`, `dist/core/projection.js`, `core/(projection|projectionIds|angles|types)\.js`). A built file of
// the library is shared code between its entries; its name changes when the library moves a function, and the group
// quietly stops matching (the modules fall back into the generic chunk and the first screen splits again). The entries
// are the interface: `import {orbcraftModules} from '@dajiaohuang/orbcraft/bundler'` names them by their public subpath.
// It runs at build time in Node; nothing here reaches a browser bundle.

export interface OrbcraftModulesOptions {
  /** Public subpaths whose files are taken out of the group: `orbcraftModules(['.'], {except: ['./view']})` is what the root entry needs and `./view` does not. */
  except?: readonly string[]
  /** The package's directory (the one with its package.json). Default: `node_modules/@dajiaohuang/orbcraft` found upwards from `cwd`, else the package this module is part of. */
  root?: string
  /** Where to look for the package. Default `process.cwd()`. */
  cwd?: string
  /** Also follow `import()`: the modules the entries load on demand. Default false: what the entries load with them. */
  dynamic?: boolean
}

/** The built files of some of the library's entries. */
export interface OrbcraftModules {
  /** Absolute paths (forward slashes, as the file system names them) of the entries' files and of every built file they import, less `except`'s. */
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
 * The files are those of the installed package, read when this is called (`dist` must be built: a repository checkout
 * is not enough); the imports are read from the built text, so a name of the library's own that moves is followed.
 * `import()` is not followed unless `dynamic` is set, so what an entry loads on demand stays out of the group. A part
 * `splitModules()` made of a library file counts as that file. A file the library imports from `node_modules` (d3) is
 * not in the set: name it in the group beside this one.
 * @throws RangeError for a subpath the package does not export; Error when the package or an entry's file is not found
 */
export function orbcraftModules(subpaths: readonly string[], options: OrbcraftModulesOptions = {}): OrbcraftModules {
  const root = options.root ?? findRoot(options.cwd ?? process.cwd())
  const exports = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports ?? {}) as Record<string, unknown>
  const closure = (entries: readonly string[]): Set<string> => {
    const seen = new Set<string>(), pending = entries.map(subpath => resolve(root, entryFile(exports, subpath)))
    for (let file; (file = pending.pop()) !== undefined;) {
      const real = slashed(realpathSync(file))
      if (seen.has(real)) continue
      seen.add(real)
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
  const files = closure(subpaths)
  if (options.except?.length) for (const file of closure(options.except)) files.delete(file)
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
