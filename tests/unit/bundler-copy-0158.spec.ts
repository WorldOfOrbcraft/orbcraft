import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {rollup} from 'rollup'
import {parseAst} from 'rollup/parseAst'
import {build} from 'vite'

// 0.15.8 (#70). copySharedChunks() takes a limit per chunk: `maxBytes` may be a function of the chunk's name, module ids
// and length, so that a site copies a shared chunk over the default 1,024 characters without a second plugin. A number,
// and the default, copy as 0.15.7 did. And a name without a hash (an entry `main.js`) keeps its name while its code
// follows the renamed chunks: one name, two contents, which docs/bundling.md answers (a hashed entry or no-cache).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const {splitModules, copyChunks, copySharedChunks, DEFAULT_COPY_MAX_BYTES, DEFAULT_LIBRARY_COPY_MAX_BYTES, defaultCopyMaxBytes}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)
const external = (id: string) => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))
const resolver = {name: 'resolve', resolveId(source: string, importer: string | undefined) {
  if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
  const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
  return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
}}
const parse = (code: string) => parseAst(code)
function work(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
const files = (dir: string) => readdirSync(dir, {recursive: true, encoding: 'utf8'}).map(name => name.replaceAll('\\', '/')).filter(name => statSync(join(dir, name)).isFile())
const isFixture = (id: string) => id.endsWith('shared-fixture.js')
const fixtureOnly = ({moduleIds}: import('../../src/bundler/copy').CopyCandidate) => moduleIds.length > 0 && moduleIds.every(isFixture) ? 4096 : DEFAULT_COPY_MAX_BYTES

describe('maxBytes per chunk (#70)', () => {
  // Two chunks shared by two maps: a small one and one over the default, of other modules.
  const make = () => {
    const b: Record<string, import('../../src/bundler/copy').Chunk> = {}
    const add = (fileName: string, code: string, kind: {entry?: boolean; dynamic?: boolean} = {}, ids = [`/src/${fileName}`]) => { b[fileName] = {type: 'chunk', fileName, code, map: null, isEntry: !!kind.entry, isDynamicEntry: !!kind.dynamic, imports: [...code.matchAll(/from"\.\/([^"]+)"/g)].map(m => m[1]), dynamicImports: [...code.matchAll(/import\("\.\/([^"]+)"\)/g)].map(m => m[1]), modules: Object.fromEntries(ids.map(id => [id, {}]))} }
    add('main.js', 'export const load=()=>Promise.all([import("./a.js"),import("./b.js")]);', {entry: true})
    add('a.js', 'import{f as e}from"./small.js";import{g as t}from"./large.js";export const a=n=>e(n)+t(n);', {dynamic: true})
    add('b.js', 'import{f as e}from"./small.js";import{g as t}from"./large.js";export const b=n=>e(n)*t(n);', {dynamic: true})
    add('small.js', 'function e(e){return e+1}export{e as f};')
    add('large.js', `var n=${'1+'.repeat(600)}1;function e(e){return e*n}export{e as g};`, {}, ['/node_modules/d3-geo/src/large.js'])
    return b
  }
  test('a second alias survives shadowing of the first in a nested scope', async () => {
    const bundle = make()
    bundle['a.js'].code = 'import{f as c$1,f as other}from"./small.js";export const a=n=>c$1(n)+((c$1)=>other(c$1))(n);'
    bundle['a.js'].imports = ['small.js']
    const copies = copyChunks(bundle, parse, {maxBytes: DEFAULT_COPY_MAX_BYTES})
    expect(copies.map(c => c.fileName)).toContain('small.js')
    const module = await import('data:text/javascript,' + encodeURIComponent(bundle['a.js'].code))
    expect(module.a(2)).toBe(6)
  })
  const copiedNames = (options?: import('../../src/bundler/copy').CopyChunksOptions) => { const b = make(); return copyChunks(b, parse, options).map(c => c.fileName).sort() }
  test('a number applies to every chunk; a function gives each its own, told its name, modules and length', () => {
    expect(make()['large.js'].code.length).toBeGreaterThan(DEFAULT_COPY_MAX_BYTES)
    // Since 0.15.9 the default gives a chunk of d3 alone DEFAULT_LIBRARY_COPY_MAX_BYTES: large.js is copied.
    expect(copiedNames()).toEqual(['large.js', 'small.js'])
    expect(copiedNames({maxBytes: DEFAULT_COPY_MAX_BYTES})).toEqual(['small.js'])
    expect(copiedNames({maxBytes: 4096})).toEqual(['large.js', 'small.js'])
    expect(copiedNames({maxBytes: 10})).toEqual([])
    const told: import('../../src/bundler/copy').CopyCandidate[] = []
    expect(copiedNames({maxBytes: chunk => { told.push(chunk); return chunk.moduleIds.every(id => id.includes('/node_modules/d3-')) ? 4096 : 10 }})).toEqual(['large.js'])
    const large = told.find(chunk => chunk.fileName === 'large.js')
    expect(large).toEqual({fileName: 'large.js', moduleIds: ['/node_modules/d3-geo/src/large.js'], bytes: make()['large.js'].code.length})
    // Only chunks that could be copied are asked about: not the entry, not the maps loaded with import().
    expect(told.map(chunk => chunk.fileName).sort()).toEqual(['large.js', 'small.js'])
    // A limit that is not a number copies nothing.
    expect(copiedNames({maxBytes: () => NaN})).toEqual([])
  })
  test('the default and the function it is write the same code; a number and a function giving it too', () => {
    expect(DEFAULT_LIBRARY_COPY_MAX_BYTES).toBe(4096)
    const write = (options?: import('../../src/bundler/copy').CopyChunksOptions) => {
      const b = make()
      copyChunks(b, parse, options)
      return Object.fromEntries(Object.entries(b).map(([name, chunk]) => [name, chunk.code]))
    }
    expect(write({maxBytes: defaultCopyMaxBytes})).toEqual(write(undefined))
    expect(write({maxBytes: () => DEFAULT_COPY_MAX_BYTES})).toEqual(write({maxBytes: DEFAULT_COPY_MAX_BYTES}))
    expect(write({maxBytes: DEFAULT_COPY_MAX_BYTES})).not.toEqual(write(undefined))
  })
})

const ids = readdirSync(join(root, 'dist/projections/by-id')).map(name => name.replace(/\.js$/, ''))
const points: [number, number][] = []
for (let lon = -180; lon <= 180; lon += 30) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
const sample = (definition: import('../../src/core/projection').ProjectionDefinition) => { const projection = definition.create(); return points.map(point => { const pixel = projection(point); return [pixel, pixel && projection.invert?.(pixel)] }) }

async function allMaps(bundler: string, options: import('../../src/bundler/copy').CopySharedChunksOptions, dir: string) {
  const input = join(dir, 'main.js'), out = join(dir, 'out')
  rmSync(out, {recursive: true, force: true})
  // Keep the size boundary deterministic even when a dependency no longer ships shared code.
  writeFileSync(join(dir, 'shared-fixture.js'), `export function label(x) {return x + "${'x'.repeat(1500)}"}`)
  for (const key of ['a', 'b']) {
    writeFileSync(join(dir, key + '.js'), `import {label} from './shared-fixture.js'; export const read = () => label('${key}')`)
  }
  writeFileSync(input, `export const fixtures = [() => import('./a.js'), () => import('./b.js')]; export const maps = {${ids.map(id => `'${id}': () => import('${entryFile(id)}')`).join(',\n')}}\n`)
  const copied: import('../../src/bundler/copy').CopiedChunk[] = []
  const plugins = [splitModules(), copySharedChunks({...options, onCopy: (list: import('../../src/bundler/copy').CopiedChunk[]) => copied.push(...list)})]
  if (bundler === 'rollup') await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}, preserveEntrySignatures: 'strict'})).write({dir: out, format: 'es', chunkFileNames: '[name]-[hash].js'})
  else await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: out, emptyOutDir: true, minify: true, modulePreload: false, rollupOptions: {input, preserveEntrySignatures: 'strict', output: {entryFileNames: 'main.js'}}}})
  return {copied, out: Object.fromEntries(files(out).map(name => [name, readFileSync(join(out, name), 'utf8')]))}
}

describe('a shared chunk over the default is copied by one plugin with a limit per chunk (#70)', () => {
  for (const bundler of ['rollup', 'vite']) test(bundler === 'rollup' ? 'Rollup' : 'Vite 8 (Rolldown), minified', async () => {
    const dir = work('bundler-copy-limit-')
    try {
      const told: import('../../src/bundler/copy').CopyCandidate[] = []
      // 0.15.8's default, as a number or a function, writes the same files (0.15.9's default is wider: bundler-0159).
      const base = await allMaps(bundler, {maxBytes: DEFAULT_COPY_MAX_BYTES}, dir)
      const same = await allMaps(bundler, {maxBytes: () => DEFAULT_COPY_MAX_BYTES}, dir)
      expect(same.out).toEqual(base.out)
      const wide = await allMaps(bundler, {maxBytes: chunk => { told.push(chunk); return fixtureOnly(chunk) }}, dir)
      // Fixture chunks over 1,024 characters are copied now, and only those besides what the default copied.
      const extra = told.filter(chunk => chunk.bytes > DEFAULT_COPY_MAX_BYTES && chunk.moduleIds.every(isFixture) && chunk.bytes <= 4096)
      expect(extra.length).toBeGreaterThan(0)
      const largeFixture = new Set(extra.map(chunk => chunk.fileName))
      const added = wide.copied.filter(c => largeFixture.has(c.fileName))
      expect(added.length).toBeGreaterThan(0)
      for (const chunk of told.filter(chunk => chunk.bytes > DEFAULT_COPY_MAX_BYTES && !chunk.moduleIds.every(isFixture))) expect(wide.copied.map(c => c.fileName)).not.toContain(chunk.fileName)
      expect(Object.keys(wide.out).filter(name => name.endsWith('.js')).length).toBeLessThan(Object.keys(base.out).filter(name => name.endsWith('.js')).length)
      // Every map still projects and inverts as the unbundled module.
      const main = await import(pathToFileURL(join(dir, 'out', 'main.js')).href + `?wide`)
      for (const [i, key] of ['a', 'b'].entries()) expect((await main.fixtures[i]()).read()).toBe(key + 'x'.repeat(1500))
      for (const id of ids) expect([id, sample((await main.maps[id]()).definition)]).toEqual([id, sample((await import(pathToFileURL(entryFile(id)).href)).definition)])
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 300000)
})

// A site whose entry has no hash in its name: Rollup's `entryFileNames: '[name].js'`, Vite's `output.entryFileNames`.
const app = `import {createProjection} from '${entryFile('.')}'
export const first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
export const maps = {
  'van-der-grinten': () => import('${entryFile('van-der-grinten')}'),
  'van-der-grinten-2': () => import('${entryFile('van-der-grinten-2')}'),
  'van-der-grinten-3': () => import('${entryFile('van-der-grinten-3')}'),
}
`
async function site(bundler: string, plugins: import("rollup").Plugin[], dir: string) {
  const input = join(dir, 'main.js'), out = join(dir, 'out')
  rmSync(out, {recursive: true, force: true})
  writeFileSync(input, app)
  if (bundler === 'rollup') {
    const bundle = await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}})
    await bundle.write({dir: out, format: 'es', entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js'})
  } else {
    await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: out, emptyOutDir: true, minify: true, modulePreload: false, rollupOptions: {input, preserveEntrySignatures: 'strict', output: {entryFileNames: 'main.js'}}}})
  }
  return Object.fromEntries(files(out).map(name => [name, readFileSync(join(out, name), 'utf8')]))
}
const hashed = (name: string) => /-[\w-]{8}\.js$/.test(name)

describe('an entry without a hash keeps its name, its code follows the renames', () => {
  for (const bundler of ['rollup', 'vite']) test(bundler === 'rollup' ? 'Rollup, [name].js' : 'Vite 8 (Rolldown), main.js', async () => {
    const dir = work('bundler-copy-unhashed-')
    try {
      const off = await site(bundler, [splitModules()], dir)
      const renamed: import('../../src/bundler/rename').RenamedFile[] = []
      const on = await site(bundler, [splitModules(), copySharedChunks({onRename: (list: import('../../src/bundler/rename').RenamedFile[]) => renamed.push(...list)})], dir)
      expect(renamed.length).toBeGreaterThan(0)
      // The entry's name is not renamed; its content differs with the plugin: the case docs/bundling.md answers.
      expect(renamed.map(r => r.from)).not.toContain('main.js')
      expect('main.js' in on && 'main.js' in off).toBe(true)
      expect(on['main.js']).not.toBe(off['main.js'])
      // What the new entry names exists; what the old entry named and the new build lacks is a renamed name.
      const refs = (code: string) => [...code.matchAll(/["'`]\.\/([^"'`]+\.js)["'`]/g)].map(m => m[1])
      for (const ref of refs(on['main.js'])) expect([ref, existsSync(join(dir, 'out', ref))]).toEqual([ref, true])
      const missing = refs(off['main.js']).filter(ref => !(ref in on))
      expect(missing.length).toBeGreaterThan(0)
      for (const ref of missing) expect(renamed.map(r => r.from.replace(/^.*\//, ''))).toContain(ref.replace(/^.*\//, ''))
      // Every hashed name in both builds holds one content.
      for (const name of Object.keys(on).filter(name => hashed(name) && name in off)) expect([name, on[name] === off[name]]).toEqual([name, true])
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 180000)
})
