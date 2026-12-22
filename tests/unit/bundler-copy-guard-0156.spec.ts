import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {rollup} from 'rollup'
import {parseAst} from 'rollup/parseAst'
import {build} from 'vite'

// 0.15.6 (#53, #58, #60). copySharedChunks() copies a small chunk that only chunks loaded on demand import into
// each of them, so that choosing Mollweide or Robinson is one request instead of two (d3-geo-projection's math.js was
// the second); firstScreenGuard() fails the build when a first-screen chunk holds a module only import() reaches.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const {splitModules, copyChunks, copySharedChunks, firstScreenGuard, misplacedModules, DEFAULT_COPY_MAX_BYTES}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)
const external = (id: string) => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))
const gzip = (text: string) => gzipSync(text, {level: 9}).length
const resolver = {name: 'resolve', resolveId(source: string, importer: string | undefined) {
  if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
  const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
  return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
}}
function work(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}

// A bundle as Rollup and Rolldown give it to generateBundle, from files: name -> [code, {entry, dynamic}].
type Entries = Record<string, [string, {entry?: boolean; dynamic?: boolean; map?: unknown}?]>
type Bundle = Record<string, import('../../src/bundler/copy').Chunk>
type Main = {load(): Promise<Record<string, (...args: number[]) => unknown>[]>}
function fakeBundle(files: Entries) {
  const bundle: Bundle = {}
  for (const [fileName, [code, kind = {}]] of Object.entries(files)) {
    const imports = [...new Set([...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map(match => match[1]))]
    const dynamicImports = [...code.matchAll(/import\(["']\.\/([^"']+)["']\)/g)].map(match => match[1])
    bundle[fileName] = {type: 'chunk', fileName, code, map: null, isEntry: !!kind.entry, isDynamicEntry: !!kind.dynamic, imports, dynamicImports, modules: {[`/src/${fileName}`]: {}}}
  }
  return bundle
}
const parse = (code: string) => parseAst(code)
async function run<T>(bundle: Bundle, entry: string, call: (main: Main) => T) {
  const dir = work('bundler-copy-')
  try {
    for (const chunk of Object.values(bundle)) writeFileSync(join(dir, chunk.fileName), chunk.code)
    return await call(await import(pathToFileURL(join(dir, entry)).href))
  } finally {rmSync(dir, {recursive: true, force: true})}
}
const lazy = (shared: string, a = 'export function a(x) { return f(x) + 1 }', b = 'export function b(x) { return f(x) * 2 }'): Entries => ({
  'main.js': ['import {seed} from "./first.js"\nexport const load = () => Promise.all([import("./a.js"), import("./b.js")])\nexport {seed}', {entry: true}],
  'first.js': ['export const seed = 3'],
  'a.js': [`import {f} from "./shared.js"\n${a}`, {dynamic: true}],
  'b.js': [`import {f} from "./shared.js"\n${b}`, {dynamic: true}],
  'shared.js': [shared],
})

describe('copyChunks: a small chunk that only lazy chunks import goes into each of them', () => {
  test('copied, renamed apart, the chunk dropped, and the importers compute what they did', async () => {
    const shared = 'var abs = Math.abs, pi = Math.PI, half = pi / 2, unused = Math.cos\npi * 4;\nvar root2 = sqrt(2)\n' +
      'function sqrt(x) { return x > 0 ? Math.sqrt(x) : 0 }\nfunction f(x) { const a = abs(x); return a * root2 + half }\nfunction raw(x) { return x }\nraw.invert = function(y) { return y }\n' +
      'export {f, raw, unused}'
    const files = lazy(shared, 'var abs = 1, f2 = 5\nexport function a(x) { return f(x) + abs + f2 }')
    const before = await run(fakeBundle(files), 'main.js', async main => (await main.load()).map(m => [m.a?.(-2), m.b?.(-2)]))
    const bundle = fakeBundle(files)
    const copied = copyChunks(bundle, parse)
    expect(copied).toEqual([{fileName: 'shared.js', into: ['a.js', 'b.js'], dropped: true}])
    expect(bundle['shared.js']).toBeUndefined()
    expect(bundle['a.js'].imports).toEqual([])
    expect(Object.keys(bundle['a.js'].modules)).toEqual(['/src/a.js', '/src/shared.js'])
    // Only what the importer reads: not the unused cosine, not raw and its setter.
    expect(bundle['a.js'].code).not.toContain('Math.cos')
    expect(bundle['a.js'].code).not.toContain('invert')
    const after = await run(bundle, 'main.js', async main => (await main.load()).map(m => [m.a?.(-2), m.b?.(-2)]))
    expect(after).toEqual(before)
    // The first screen is not touched.
    expect(bundle['main.js'].code).toBe(fakeBundle(files)['main.js'].code)
    expect(bundle['first.js'].code).toBe(fakeBundle(files)['first.js'].code)
  })

  test('the setter goes with its function, and the chunk\'s own imports come along', async () => {
    const files = lazy('import {seed} from "./first.js"\nfunction raw(x) { return x * seed }\nraw.invert = function(y) { return y / seed }\nfunction f(x) { return raw.invert(raw(x)) }\nexport {f}')
    const bundle = fakeBundle(files)
    expect(copyChunks(bundle, parse).map(c => c.dropped)).toEqual([true])
    expect(bundle['a.js'].imports).toEqual(['first.js'])
    expect(bundle['a.js'].code).toContain('invert')
    expect(await run(bundle, 'main.js', async main => (await main.load()).map(m => m.a?.(5) ?? m.b?.(5)))).toEqual([6, 10])
  })

  test('code with state, identity or effects is not copied', () => {
    const refused = {
      'a binding assigned after it is declared': 'let n = 0\nfunction f() { return n++ }\nexport {f}',
      'an object literal': 'const cache = {}\nfunction f(x) { return cache[x] }\nexport {f}',
      'an array literal': 'const table = [1, 2]\nfunction f(x) { return table[x] }\nexport {f}',
      'new': 'const seen = new Map()\nfunction f(x) { return seen.get(x) }\nexport {f}',
      'a class': 'class A {}\nfunction f() { return new A() }\nexport {f}',
      'a property set by a function': 'function f() { f.calls = 1; return 1 }\nexport {f}',
      'a property of an import set': 'import {seed} from "./first.js"\nfunction f() { seed.x = 1 }\nexport {f}',
      'an import called as it runs': 'import {seed} from "./first.js"\nconst made = seed(1)\nfunction f() { return made }\nexport {f}',
      'a closure with state made as it runs': 'function counter() { let n = 0; return () => n++ }\nconst f = counter()\nexport {f}',
      'a RegExp': 'const word = /\\w+/g\nfunction f(x) { return word.test(x) }\nexport {f}',
      'a dynamic import': 'function f() { return import("./first.js") }\nexport {f}',
      'a statement with an effect': 'function f() { return 1 }\nglobalThis.x = f()\nexport {f}',
      'import.meta': 'const url = import.meta.url\nfunction f() { return url }\nexport {f}',
    }
    for (const [what, shared] of Object.entries(refused)) {
      const bundle = fakeBundle(lazy(shared))
      expect([what, copyChunks(bundle, parse)]).toEqual([what, []])
      expect(bundle['shared.js']).toBeDefined()
    }
  })

  test('the first screen\'s chunks, a chunk over maxBytes or not included, and a cycle are left as they are', () => {
    const shared = 'function f(x) { return x }\nexport {f}'
    // Imported statically by the entry too: on the first screen.
    const first = fakeBundle({...lazy(shared), 'main.js': ['import {f} from "./shared.js"\nexport const load = () => Promise.all([import("./a.js"), import("./b.js")])\nexport {f}', {entry: true}]})
    expect(copyChunks(first, parse)).toEqual([])
    expect(copyChunks(fakeBundle(lazy(shared)), parse, {maxBytes: 10})).toEqual([])
    expect(copyChunks(fakeBundle(lazy(shared)), parse, {include: ids => !ids.some(id => id.endsWith('shared.js'))})).toEqual([])
    // shared.js imports from a.js, which imports shared.js: a's copy would run before a's own imports are ready.
    const cycle = fakeBundle(lazy('import {k} from "./a.js"\nfunction f(x) { return x + k }\nexport {f}', 'export const k = 1\nexport function a(x) { return f(x) }'))
    expect(copyChunks(cycle, parse).flatMap(c => c.into)).not.toContain('a.js')
    expect(DEFAULT_COPY_MAX_BYTES).toBe(1024)
  })
})

// A site's first screen (a core projection and drawRegions) and three maps chosen later, each its own import().
const app = `import {createProjection} from '${entryFile('.')}'
import {drawRegions} from '${entryFile('./overlays')}'
export const first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
export const draw = drawRegions
export const maps = {
  'van-der-grinten': () => import('${entryFile('van-der-grinten')}'),
  'van-der-grinten-2': () => import('${entryFile('van-der-grinten-2')}'),
  'van-der-grinten-3': () => import('${entryFile('van-der-grinten-3')}'),
}
globalThis.orbcraftMaps = maps
`
const points: [number, number][] = []
for (let lon = -180; lon <= 180; lon += 30) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
const sample = (definition: import('../../src/core/projection').ProjectionDefinition) => { const projection = definition.create(); return points.map(point => { const pixel = projection(point); return [pixel, pixel && projection.invert?.(pixel)] }) }

async function site(bundler: string, plugins: import("rollup").Plugin[], {execute = false} = {}) {
  const dir = work('bundler-copy-site-')
  try {
    const input = join(dir, 'main.js')
    writeFileSync(input, app)
    let output
    if (bundler === 'rollup') {
      const bundle = await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}, preserveEntrySignatures: 'strict'})
      output = (await bundle.write({dir: join(dir, 'out'), format: 'es'})).output
    } else {
      output = [await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: join(dir, 'out'), emptyOutDir: true, minify: true, modulePreload: execute ? false : undefined,
        rollupOptions: {input, preserveEntrySignatures: 'strict'}}})].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output
    }
    const chunks = output.filter(file => file.type === 'chunk'), byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
    const closure = (names: string[]) => { const seen = new Set<string>(), stack = [...names]; for (let name; (name = stack.pop()) !== undefined;) if (!seen.has(name) && byName.has(name)) { seen.add(name); stack.push(...byName.get(name)!.imports) } return seen }
    const entry = chunks.find(chunk => chunk.isEntry), first = closure([entry!.fileName])
    // The requests that choosing each map costs: its chunk and what it imports that the first screen has not loaded.
    const requests: Record<string, number> = {}
    for (const name of [...first].flatMap(file => byName.get(file)!.dynamicImports)) {
      const chunk = byName.get(name), map = Object.keys(chunk!.modules).find(id => /by-id[\\/]/.test(id))!.match(/([\w-]+)\.js$/)![1]
      requests[map] = [...closure([name])].filter(file => !first.has(file)).length
    }
    const firstCode = [...first].sort().map(name => byName.get(name)!.code)
    let results: Record<string, ReturnType<typeof sample>> | undefined
    if (execute) {
      const main: {maps: Record<string, () => Promise<{definition: Parameters<typeof sample>[0]}> >} = await import(pathToFileURL(join(dir, 'out', entry!.fileName)).href)
      results = {}
      for (const [name, load] of Object.entries(main.maps)) results[name] = sample((await load()).definition)
    }
    return {requests, firstCode, firstGzip: gzip(firstCode.join('')), results}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

describe('choosing a Van der Grinten map is one request, and the first screen is not larger', () => {
  for (const bundler of ['rollup', 'vite']) test(bundler === 'rollup' ? 'Rollup' : 'Vite 8 (Rolldown), minified', async () => {
    const copied: import('../../src/bundler/copy').CopiedChunk[] = []
    const renamed: import('../../src/bundler/rename').RenamedFile[] = []
    const before = await site(bundler, [splitModules()]), after = await site(bundler, [splitModules(), copySharedChunks({onCopy: (list: import('../../src/bundler/copy').CopiedChunk[]) => copied.push(...list), onRename: (list: import('../../src/bundler/rename').RenamedFile[]) => renamed.push(...list)})])
    expect(before.requests).toEqual({'van-der-grinten': 2, 'van-der-grinten-2': 2, 'van-der-grinten-3': 2})
    expect(after.requests).toEqual({'van-der-grinten': 1, 'van-der-grinten-2': 1, 'van-der-grinten-3': 1})
    expect(copied.map(c => [c.into.length, c.dropped])).toEqual([[3, true]])
    // Rollup: the first screen is the same, byte for byte. Vite: only its list of what to preload lost the math chunk.
    // Since 0.15.7 (#65) the changed maps are renamed, and so is every chunk that names them: the first screen is the
    // same but for those names.
    const base = (name: string) => name.replace(/.*\//, '')
    const back = (code: string) => renamed.reduce((text, {from, to}) => text.replaceAll(base(to), base(from)), code)
    if (bundler === 'rollup') expect(after.firstCode.map(back).sort()).toEqual([...before.firstCode].sort())
    else expect(after.firstGzip).toBeLessThanOrEqual(before.firstGzip)
    // The maps project and invert as the modules do, unbundled.
    const ran = await site(bundler, [splitModules(), copySharedChunks()], {execute: true})
    for (const name of ['van-der-grinten', 'van-der-grinten-2', 'van-der-grinten-3']) expect([name, ran.results![name]]).toEqual([name, sample((await import(pathToFileURL(entryFile(name)).href)).definition)])
  }, 180000)
})

describe('firstScreenGuard: a module that only import() reaches, in a first-screen chunk, fails the build', () => {
  // A chunk group that matches by name (`/projections/`) takes the lazy maps into the chunk the entry imports.
  const group = (id: string) => /[\\/]dist[\\/](core|projections)[\\/]/.test(id) ? 'map' : undefined
  test('Rollup', async () => {
    const dir = work('bundler-guard-')
    try {
      const input = join(dir, 'main.js')
      writeFileSync(input, app)
      const reports: import('../../src/bundler/guard').FirstScreenModule[][] = []
      const make = (options?: import('../../src/bundler/guard').FirstScreenGuardOptions) => rollup({input, plugins: [splitModules(), resolver, firstScreenGuard(options)], external, onwarn() {}})
      // As the bundler places them: nothing.
      await (await make({onReport: r => reports.push(r)})).generate({format: 'es'})
      expect(reports).toEqual([[]])
      // Grouped by name: the build fails, naming the modules.
      const error = await (await make()).generate({format: 'es', manualChunks: group}).then(() => null, e => e)
      expect(error?.message).toContain('modules that only import() reaches are in first-screen chunks')
      for (const map of ['van-der-grinten', 'van-der-grinten-2', 'van-der-grinten-3']) expect(error.message).toMatch(new RegExp(`map-[\\w-]+\\.js: .*by-id[\\\\/]${map}\\.js`))
      // 'warn' reports and lets it finish; `allow` takes modules out.
      const warned: string[] = []
      const bundle = await rollup({input, plugins: [splitModules(), resolver, firstScreenGuard({level: 'warn'})], external, onwarn: w => warned.push(w.message)})
      await bundle.generate({format: 'es', manualChunks: group})
      expect(warned.join('\n')).toContain('by-id')
      await (await make({allow: /[\\/]by-id[\\/]|[\\/]world[\\/]|[\\/]formulaMath\.js/})).generate({format: 'es', manualChunks: group})
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 120000)
  test('Vite 8 (Rolldown)', async () => {
    const dir = work('bundler-guard-')
    try {
      const input = join(dir, 'main.js')
      writeFileSync(input, app)
      const config = (output: import('rolldown').OutputOptions, guard?: import('../../src/bundler/guard').FirstScreenGuardOptions): import('vite').InlineConfig => ({root: dir, logLevel: 'silent', configFile: false, plugins: [splitModules(), firstScreenGuard(guard)], build: {write: false, rollupOptions: {input, output}}})
      const reports: import('../../src/bundler/guard').FirstScreenModule[][] = []
      await build(config({}, {onReport: r => reports.push(r)}))
      expect(reports).toEqual([[]])
      const error = await build(config({codeSplitting: {groups: [{name: 'map', test: /[\\/]dist[\\/](core|projections)[\\/]/}]}})).then(() => null, e => e)
      expect(error?.message).toContain('modules that only import() reaches are in first-screen chunks')
      expect(error.message).toMatch(/by-id[\\/]van-der-grinten\.js/)
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 120000)
  test('misplacedModules reads the chunks and the graph it is given', () => {
    const bundle = {
      'main.js': {type: 'chunk' as const, fileName: 'main.js', isEntry: true, facadeModuleId: '/main', imports: ['vendor.js'], modules: {'/main': {}}},
      'vendor.js': {type: 'chunk' as const, fileName: 'vendor.js', isEntry: false, facadeModuleId: null, imports: [], modules: {'/a': {}, '/lazy': {}}},
      'lazy.js': {type: 'chunk' as const, fileName: 'lazy.js', isEntry: false, facadeModuleId: '/lazy2', imports: ['vendor.js'], modules: {'/lazy2': {}}},
    }
    const graph = {'/main': ['/a'], '/a': []}
    expect(misplacedModules(bundle, (id: string) => graph[id as keyof typeof graph])).toEqual([{chunk: 'vendor.js', id: '/lazy'}])
    expect(misplacedModules(bundle, (id: string) => graph[id as keyof typeof graph], {allow: (id: string) => id === '/lazy'})).toEqual([])
    expect(misplacedModules(bundle, (id: string) => graph[id as keyof typeof graph], {entries: /other/})).toEqual([])
  })
})

describe('an import of /bundler carries only what it names', () => {
  // Bundled as the entry-size tool bundles (Bun.build, minified): splitModules alone carries neither the copy nor the
  // guard, and the guard carries neither the split nor the copy.
  const bundle = async (names: string) => {
    const dir = work('bundler-shaking-'), probe = join(dir, 'probe.mjs')
    try {
      writeFileSync(probe, `export {${names}} from '${entryFile('./bundler')}'`)
      const result = await Bun.build({entrypoints: [probe], minify: true, target: 'node', format: 'esm'})
      return await result.outputs[0].text()
    } finally {rmSync(dir, {recursive: true, force: true})}
  }
  test('splitModules, isSplitPart, splitSource', async () => {
    const code = await bundle('splitModules, isSplitPart, splitSource')
    expect(code).toContain('orbcraft-split-modules')
    expect(code).not.toContain('orbcraft-copy-shared-chunks')
    expect(code).not.toContain('orbcraft-first-screen-guard')
    expect(code).not.toContain('$oc')
  })
  test('firstScreenGuard', async () => {
    const code = await bundle('firstScreenGuard')
    expect(code).toContain('orbcraft-first-screen-guard')
    expect(code).not.toContain('orbcraft-split')
    expect(code).not.toContain('orbcraft-copy-shared-chunks')
  })
  test('copySharedChunks', async () => {
    const code = await bundle('copySharedChunks')
    expect(code).not.toContain('orbcraft-split-modules')
    expect(code).not.toContain('orbcraft-first-screen-guard')
  })
})
