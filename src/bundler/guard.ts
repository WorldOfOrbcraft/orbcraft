// A build plugin for Vite, Rollup and Rolldown that fails the build when a chunk the first screen loads holds a module
// that the entries reach only through import(). It runs at build time in Node; nothing here reaches a browser bundle.
//
// A chunk group (`manualChunks`, Rolldown's `advancedChunks`, `experimentalMinChunkSize`) that takes a module the site
// loads on demand into a chunk the entry imports makes that module load with the first screen. The build succeeds and
// nothing warns; only the first screen grows (docs/bundling.md, "Chunk groups that match a file name": a bare /data/
// pattern took 3.0 kB brotli of point writers into Homo's first screen). Homo checked it in its own vite.config.ts.

/** The parts of an output chunk this reads, as Rollup and Rolldown give them. */
interface Chunk {type: 'chunk'; fileName: string; isEntry: boolean; facadeModuleId: string | null; imports: string[]; modules: Record<string, unknown>; moduleIds?: string[]}
interface Context {
  getModuleInfo(id: string): {importedIds: readonly string[]} | null
  error(message: string): never
  warn(message: string): void
}

export interface FirstScreenGuardOptions {
  /**
   * The entries whose static imports are the first screen, by the id of the entry's module (the facade, an absolute
   * path; Vite's HTML entry is the .html file). The default is every entry chunk of the output.
   */
  entries?: RegExp | ((id: string) => boolean)
  /** Modules allowed in the first screen although only import() reaches them, by id. */
  allow?: RegExp | ((id: string) => boolean)
  /** 'error' (the default) fails the build; 'warn' reports the modules and lets it finish. */
  level?: 'error' | 'warn'
  /** Told of every module found, by chunk file and module id; for tests and reports. */
  onReport?: (misplaced: FirstScreenModule[]) => void
}
/** A module in a first-screen chunk that the entries reach only through import(). */
export interface FirstScreenModule {chunk: string; id: string}

export interface FirstScreenGuardPlugin {
  name: string
  apply: 'build'
  generateBundle: {order: 'post'; handler: (this: Context, options: unknown, bundle: Record<string, {type: string}>) => void}
}

const test = (filter: RegExp | ((id: string) => boolean) | undefined, id: string, fallback: boolean) =>
  filter === undefined ? fallback : typeof filter === 'function' ? filter(id) : filter.test(id)

/**
 * The modules of the first-screen chunks (an entry's chunk and every chunk it imports statically) that no entry
 * reaches through static imports.
 */
export function misplacedModules(bundle: Record<string, {type: string}>, importedIds: (id: string) => readonly string[] | undefined, options: Pick<FirstScreenGuardOptions, 'entries' | 'allow'> = {}): FirstScreenModule[] {
  const chunks = new Map<string, Chunk>()
  for (const file of Object.values(bundle)) if (file.type === 'chunk') chunks.set((file as Chunk).fileName, file as Chunk)
  const entries = [...chunks.values()].filter(chunk => chunk.isEntry && chunk.facadeModuleId && test(options.entries, chunk.facadeModuleId, true))
  const reached = new Set<string>(), modules = entries.map(chunk => chunk.facadeModuleId!)
  for (let id; (id = modules.pop()) !== undefined;) if (!reached.has(id)) { reached.add(id); modules.push(...importedIds(id) ?? []) }
  const first = new Set<string>(), files = entries.map(chunk => chunk.fileName)
  for (let file; (file = files.pop()) !== undefined;) if (!first.has(file)) { first.add(file); files.push(...chunks.get(file)?.imports ?? []) }
  const misplaced: FirstScreenModule[] = []
  for (const file of [...first].sort()) {
    const chunk = chunks.get(file)
    if (!chunk) continue
    for (const id of chunk.moduleIds ?? Object.keys(chunk.modules)) if (!reached.has(id) && !test(options.allow, id, false)) misplaced.push({chunk: file, id})
  }
  return misplaced
}

/**
 * Fails the build when a chunk the first screen loads holds a module that the entries reach only through import().
 * Builds only; the module graph is the bundler's (`getModuleInfo(id).importedIds`).
 *
 * ```ts
 * import {firstScreenGuard, splitModules} from '@dajiaohuang/orbcraft/bundler'
 * export default defineConfig({plugins: [splitModules(), firstScreenGuard()]})
 * ```
 */
export function firstScreenGuard(options: FirstScreenGuardOptions = {}): FirstScreenGuardPlugin {
  return {
    name: 'orbcraft-first-screen-guard',
    apply: 'build',
    generateBundle: {order: 'post', handler(_, bundle) {
      const misplaced = misplacedModules(bundle, id => this.getModuleInfo(id)?.importedIds, options)
      options.onReport?.(misplaced)
      if (!misplaced.length) return
      const message = `modules that only import() reaches are in first-screen chunks:\n${misplaced.map(({chunk, id}) => `  ${chunk}: ${id}`).join('\n')}`
      if (options.level === 'warn') this.warn(message)
      else this.error(message)
    }},
  }
}
