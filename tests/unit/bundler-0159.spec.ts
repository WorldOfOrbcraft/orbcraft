import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {rollup} from 'rollup'
import {parseAst} from 'rollup/parseAst'
import {build, version as viteVersion} from 'vite'

// 0.15.9 (#53, #58, #26, #28, #29). copySharedChunks() moves a value with state of its own to the one importer that needs
// it (d3-geo-projection's mollweideRaw, made by a call; the conic frames with their caches), and its default limit is
// 4,096 characters for a chunk of d3's and this package's modules alone: every /projections/<id> chosen on a page whose
// first screen holds the registry is one request. Turning the plugin on or off still gives no name two contents (#65).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const {splitModules, copyChunks, copySharedChunks, DEFAULT_COPY_MAX_BYTES, DEFAULT_LIBRARY_COPY_MAX_BYTES, defaultCopyMaxBytes, isLibraryModule}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)
const parse = (code: string) => parseAst(code)
function work(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
const files = (dir: string) => readdirSync(dir, {recursive: true, encoding: 'utf8'}).map(name => name.replaceAll('\\', '/')).filter(name => statSync(join(dir, name)).isFile())

// A bundle as Rollup and Rolldown give it to generateBundle: name -> [code, {entry, dynamic, map}].
type Entries = Record<string, [string, {entry?: boolean; dynamic?: boolean; map?: unknown}?]>
type Bundle = Record<string, import('../../src/bundler/copy').Chunk>
type Main = {load(): Promise<Record<string, (...args: number[]) => unknown>[]>}
function fakeBundle(entries: Entries) {
  const bundle: Bundle = {}
  for (const [fileName, [code, kind = {}]] of Object.entries(entries)) {
    const imports = [...new Set([...code.matchAll(/from\s*["']\.\/([^"']+)["']/g)].map(match => match[1]))]
    const dynamicImports = [...code.matchAll(/import\(["']\.\/([^"']+)["']\)/g)].map(match => match[1])
    bundle[fileName] = {type: 'chunk', fileName, code, map: kind.map ?? null, isEntry: !!kind.entry, isDynamicEntry: !!kind.dynamic, imports, dynamicImports, modules: {[`/src/${fileName}`]: {}}}
  }
  return bundle
}
async function run<T>(bundle: Bundle, call: (main: Main) => T) {
  const dir = work('bundler-0159-')
  try {
    for (const chunk of Object.values(bundle)) writeFileSync(join(dir, chunk.fileName), chunk.code)
    return await call(await import(pathToFileURL(join(dir, 'main.js')).href))
  } finally {rmSync(dir, {recursive: true, force: true})}
}
const page = (shared: string, a: string, b: string): Entries => ({
  'main.js': ['export const load = () => Promise.all([import("./a.js"), import("./b.js")])', {entry: true}],
  'a.js': [a, {dynamic: true}],
  'b.js': [b, {dynamic: true}],
  'shared.js': [shared],
})

describe('a value with state is moved to the one importer that needs it', () => {
  test('a closure made by a call (mollweideRaw) goes to its importer; the functions are copied; the chunk is dropped', async () => {
    const shared = 'var k = Math.PI / 2\nfunction theta(x) { return x / k }\n' +
      'function make(cx, cy) {\n  function forward(x, y) { return [cx * x, cy * theta(y)] }\n  forward.invert = function(x, y) { return [x / cx, y * k / cy] }\n  return forward\n}\n' +
      'var raw = make(2, 3)\nfunction project(x, y) { return raw(x, y) }\nexport {project, theta, make}'
    const entries = page(shared, 'import {project} from "./shared.js"\nexport const a = (x, y) => project(x, y)',
      'import {theta, make} from "./shared.js"\nexport const b = (x, y) => [theta(y), make(1, 1)(x, y)]')
    const before = await run(fakeBundle(entries), async main => (await main.load()).map(m => (m.a ?? m.b)(1, 2)))
    const bundle = fakeBundle(entries)
    expect(copyChunks(bundle, parse)).toEqual([{fileName: 'shared.js', into: ['a.js', 'b.js'], dropped: true}])
    // The value is made once, in a.js: b.js has make and theta, not the call.
    expect(bundle['a.js'].code).toMatch(/\(2, 3\)/)
    expect(bundle['b.js'].code).not.toMatch(/\(2, 3\)/)
    expect(await run(bundle, async main => (await main.load()).map(m => (m.a ?? m.b)(1, 2)))).toEqual(before)
  })

  test('state that the importer changes stays one: a counter and a Map cache', async () => {
    const shared = 'function counter() { let n = 0; return () => ++n }\nconst tick = counter()\nconst cache = new Map()\n' +
      'function remember(key, value) { if (!cache.has(key)) cache.set(key, value); return cache.get(key) }\nfunction double(x) { return x * 2 }\nexport {tick, remember, double}'
    const entries = page(shared, 'import {tick, remember} from "./shared.js"\nexport const a = () => [tick(), tick(), remember("x", 1), remember("x", 2)]',
      'import {double} from "./shared.js"\nexport const b = () => double(4)')
    const bundle = fakeBundle(entries)
    expect(copyChunks(bundle, parse).map(c => c.dropped)).toEqual([true])
    expect(await run(bundle, async main => (await main.load()).map(m => (m.a ?? m.b)()))).toEqual([[1, 2, 1, 1], 8])
  })

  test('a value with state that two importers need, or that an importer cannot take, is not moved or copied', () => {
    const shared = 'function counter() { let n = 0; return () => ++n }\nconst tick = counter()\nfunction double(x) { return x * 2 }\nexport {tick, double}'
    const both = page(shared, 'import {tick} from "./shared.js"\nexport const a = () => tick()', 'import {tick} from "./shared.js"\nexport const b = () => tick()')
    const two = fakeBundle(both)
    expect(copyChunks(two, parse)).toEqual([])
    expect(two['shared.js']).toBeDefined()
    // b.js has a source map: it keeps its import of the chunk, so a.js must not make a second counter.
    const kept = page(shared, 'import {tick} from "./shared.js"\nexport const a = () => tick()', 'import {double} from "./shared.js"\nexport const b = () => double(1)')
    const mapped = fakeBundle(kept)
    mapped['b.js'].map = {mappings: ''}
    expect(copyChunks(mapped, parse)).toEqual([])
    // Without state the same chunk is copied into the importer that can take it, as before.
    const plain = fakeBundle(page('function double(x) { return x * 2 }\nexport {double}', 'import {double} from "./shared.js"\nexport const a = () => double(1)', 'import {double} from "./shared.js"\nexport const b = () => double(2)'))
    plain['b.js'].map = {mappings: ''}
    expect(copyChunks(plain, parse)).toEqual([{fileName: 'shared.js', into: ['a.js'], dropped: false}])
  })

  test('a call that does more than make things is not a value with state: the chunk is not copied', () => {
    const refused = {
      'calls an import': 'import {seed} from "./first.js"\nfunction make() { const f = () => 1; seed(f); return f }\nconst made = make()',
      'sets a property of a parameter': 'function make(o) { o.x = 1; return () => o }\nconst made = make(Math)',
      'sets a property of a local it did not make': 'function make() { const o = Math; o.x = 1; return () => o }\nconst made = make()',
      'assigns a global': 'function make() { g = 1; return () => 1 }\nconst made = make()',
      'constructs other than a collection': 'function make() { const u = new URL("https://a.b/"); return () => u }\nconst made = make()',
      'calls a method': 'function make() { const m = new Map(); m.set(1, 2); return () => m }\nconst made = make()',
      'calls a parameter bound to something else': 'function make(f) { return f() }\nconst made = make(Math.random)',
      'calls Object.freeze': 'function make() { const o = {}; Object.freeze(o); return () => o }\nconst made = make()',
      'spreads': 'const list = [1]\nfunction make() { return [...list] }\nconst made = make()',
      'awaits nothing but is async': 'async function make() { return 1 }\nconst made = make()',
    }
    for (const [what, head] of Object.entries(refused)) {
      const shared = head + '\nfunction use() { return made }\nexport {use}'
      const bundle = fakeBundle({...page(shared, 'import {use} from "./shared.js"\nexport const a = () => use()', 'export const b = () => 1'), 'first.js': ['export const seed = f => f']})
      bundle['main.js'].code = 'import "./first.js"\n' + bundle['main.js'].code
      bundle['main.js'].imports = ['first.js']
      expect([what, copyChunks(bundle, parse)]).toEqual([what, []])
    }
  })
})

describe('the default limit (0.15.9)', () => {
  test('4,096 for a chunk of d3 and this package alone, 1,024 for any other', () => {
    expect([DEFAULT_COPY_MAX_BYTES, DEFAULT_LIBRARY_COPY_MAX_BYTES]).toEqual([1024, 4096])
    const own = join(root, 'dist/overlays/frames/conic.js')
    for (const id of ['/app/node_modules/d3-geo/dist/d3-geo.mjs?orbcraft-split=78', 'C:\\app\\node_modules\\d3-geo-projection\\src\\math.js',
      '/app/node_modules/@dajiaohuang/orbcraft/dist/projections/by-id/mollweide.js', own, own.replaceAll('/', '\\')]) expect([id, isLibraryModule(id)]).toEqual([id, true])
    for (const id of ['/app/src/math.js', '/app/node_modules/d3geo/x.js', '/app/node_modules/other/dist/x.js', join(root, 'src/core/projection.ts')]) expect([id, isLibraryModule(id)]).toEqual([id, false])
    expect(defaultCopyMaxBytes({fileName: 'a.js', moduleIds: [own, '/app/node_modules/d3-geo/dist/d3-geo.mjs'], bytes: 3000})).toBe(4096)
    expect(defaultCopyMaxBytes({fileName: 'a.js', moduleIds: [own, '/app/src/a.js'], bytes: 3000})).toBe(1024)
    expect(defaultCopyMaxBytes({fileName: 'a.js', moduleIds: [], bytes: 3000})).toBe(1024)
  })
})

// A site's page: the first screen draws a core map with drawRegions (the registry is there), and each of the 45 maps of
// /projections/<id> is chosen later with its own import(), registered either way that docs/bundler-0157.md gives.
const ids = readdirSync(join(root, 'dist/projections/by-id')).filter(name => name.endsWith('.js')).map(name => name.replace(/\.js$/, ''))
const app = (how: string) => `import {createProjection, registerProjection} from '${entryFile('.')}'
import {drawRegions} from '${entryFile('./overlays')}'
export const first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
export const draw = [drawRegions, registerProjection]
export const maps = {${ids.map(id => `'${id}': () => import('${entryFile(id)}')${how === 'register' ? '.then(m => (m.register(), m))' : '.then(m => (registerProjection(m.definition), m))'}`).join(',\n')}}
`
async function site(bundler: string, how: string, plugins: import("rollup").Plugin[], dir: string) {
  const input = join(dir, 'main.js'), out = join(dir, 'out')
  rmSync(out, {recursive: true, force: true})
  writeFileSync(input, app(how))
  if (bundler === 'rollup') {
    const external = (id: string) => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))
    const resolver = {name: 'resolve', resolveId(source: string, importer: string | undefined) {
      if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
      const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
      return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
    }}
    await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}, preserveEntrySignatures: 'strict'})).write({dir: out, format: 'es', chunkFileNames: '[name]-[hash].js'})
  } else await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: out, emptyOutDir: true, minify: true, modulePreload: false, rollupOptions: {input, preserveEntrySignatures: 'strict', output: {entryFileNames: 'assets/[name]-[hash].js'}}}})
  return Object.fromEntries(files(out).map(name => [name, readFileSync(join(out, name), 'utf8')]))
}
// The chunks a map's import() loads that the first screen has not: static imports followed from the map's chunk.
function requests(out: Record<string, string>) {
  const imports = (name: string) => [...out[name].matchAll(/(?:from|import)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)].map(m => join(dirname(name), m[1]).replaceAll('\\', '/'))
  const closure = (start: string) => { const seen = new Set<string>(); const todo = [start]; for (let n; (n = todo.pop());) if (!seen.has(n) && out[n] !== undefined) { seen.add(n); todo.push(...imports(n)) } return seen }
  const entry = Object.keys(out).find(name => /(^|\/)main(-[\w-]+)?\.js$/.test(name))
  const first = closure(entry!)
  const dynamic = [...out[entry!].matchAll(/import\(["'`]\.\/([^"'`]+\.js)["'`]\)/g)].map(m => join(dirname(entry!), m[1]).replaceAll('\\', '/'))
  return dynamic.map((name): [string, number] => [name, [...closure(name)].filter(n => !first.has(n)).length])
}
/** The chunks of the maps cut into lobes, of 0.18.0. */
const LOBED = /(^|\/)(interrupted-[\w-]+|berghaus|peirce-quincuncial|gringorten-quincuncial)(-[\w-]+)?\.js$/
const points: [number, number][] = []
for (let lon = -180; lon <= 180; lon += 30) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
const boxes = [{left: -0.5, right: 0.5, bottom: -0.5, top: 0.5}, {left: 0.2, right: 3, bottom: -1, top: 2}, {left: -9, right: 9, bottom: -9, top: 9}]
// What a map computes: points and inverses, and, where its definition carries a frame that reads the map, the reading.
const sample = (definition: import('../../src/core/projection').ProjectionDefinition) => {
  const projection = definition.create(), reading = definition.frame?.read?.(projection)
  return [points.map(point => { const pixel = projection(point); return [pixel, pixel && projection.invert?.(pixel)] }),
    reading ? boxes.map(box => [reading.share(box), reading.beyond(box, -0.3, 0.4, -0.2, 0.5), reading.beyond(box, 2, 3, 0.8, 0.9), reading.raw(0.3, 0.4)]) : null]
}

describe('lazy projections load only their required chunks and match unbundled results', () => {
  test(`Vite ${viteVersion} (Rolldown), minified, both ways to register`, async () => {
    const dir = work('bundler-0159-site-')
    try {
      for (const how of ['register', 'definition']) {
        const off = await site('vite', how, [splitModules()], dir)
        const renamed: import('../../src/bundler/rename').RenamedFile[] = []
        const on = await site('vite', how, [splitModules(), copySharedChunks({onRename: (list: import('../../src/bundler/rename').RenamedFile[]) => renamed.push(...list)})], dir)
        // 0.15.8 left eight maps two requests (mollweide.js, the conic part with the frames, wagner.js); none now.
        const counts = requests(on)
        expect(counts.length).toBe(ids.length)
        // The maps cut into lobes (0.18.0) share `lobes` (13 kB, too large to copy into each): two requests, the second
        // cached for the next of them.
        // Guyou and Peirce also share the elliptic kernel, which exceeds the copy budget.
        const elliptic = /(^|\/)(guyou|peirce-quincuncial)(-[\w-]+)?\.js$/
        expect(counts.filter(([name, n]) => n > 1 + Number(LOBED.test(name)) + Number(elliptic.test(name)))).toEqual([])
        expect(requests(off).filter(([, n]) => n > 1).length).toBeGreaterThan(8)
        // #65: a name in both builds holds one content.
        const hashed = Object.keys(on).filter(name => /-[\w-]{8}\.js$/.test(name) && name in off)
        expect(hashed.length).toBeGreaterThan(0)
        for (const name of hashed) expect([name, on[name] === off[name]]).toEqual([name, true])
        expect(renamed.length).toBeGreaterThan(0)
        // Every map projects, inverts and reads its frame as the unbundled module does.
        const main = await import(pathToFileURL(join(dir, 'out', Object.keys(on).find(name => /main-[\w-]+\.js$/.test(name))!)).href + `?${how}`)
        for (const id of ids) expect([id, sample((await main.maps[id]()).definition)]).toEqual([id, sample((await import(pathToFileURL(entryFile(id)).href)).definition)])
      }
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 600000)

  test('Rollup, unminified: the moved frames and closures compute the same', async () => {
    const dir = work('bundler-0159-rollup-')
    try {
      const copied: import('../../src/bundler/copy').CopiedChunk[] = []
      const on = await site('rollup', 'register', [splitModules(), copySharedChunks({onCopy: (list: import('../../src/bundler/copy').CopiedChunk[]) => copied.push(...list)})], dir)
      expect(copied.length).toBeGreaterThan(0)
      expect(requests(on).filter(([name, n]) => !LOBED.test(name) && n !== 1).length).toBeLessThanOrEqual(8)
      // Unminified, Rollup leaves Peirce's quincuncial map a third: d3's Guyou modules, shared with 'guyou'.
      expect(requests(on).filter(([name, n]) => LOBED.test(name) && n > 3)).toEqual([])
      const main = await import(pathToFileURL(join(dir, 'out', 'main.js')).href)
      for (const id of ids) expect([id, sample((await main.maps[id]()).definition)]).toEqual([id, sample((await import(pathToFileURL(entryFile(id)).href)).definition)])
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 600000)
})
