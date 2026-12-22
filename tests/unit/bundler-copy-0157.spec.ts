import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {dirname, join, relative} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {rollup} from 'rollup'
import {parseAst} from 'rollup/parseAst'
import {build} from 'vite'

// 0.15.7 (#65, #63). copySharedChunks() changes chunks after the bundler hashed their names. A file name must still
// mean one content, with the plugin and without it, or a cache that keeps hashed files for good serves the old one:
// each changed chunk, and each chunk that names a renamed one, is renamed after its final code. The copied code is
// named and joined as a minifier would when the build minified it.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const {splitModules, copyChunks, copySharedChunks, renameChanged, hashIn}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)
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

describe('renameChanged: a chunk changed after hashing gets a hash of its final code', () => {
  const chunk = (fileName: string, preliminaryFileName: string, code: string) => ({type: 'chunk' as const, fileName, preliminaryFileName, code, map: null, imports: [...code.matchAll(/from"\.\/([^"]+)"/g)].map(m => 'assets/' + m[1]), dynamicImports: [...code.matchAll(/import\("\.\/([^"]+)"\)/g)].map(m => 'assets/' + m[1])})
  const make = () => ({
    'index.js': chunk('index.js', 'index.js', 'import("./a-0a1b2c3d.js")'),
    'assets/a-0a1b2c3d.js': chunk('assets/a-0a1b2c3d.js', 'assets/a-!~{001}~.js', 'import{x}from"./b-9f8e7d6c.js";export const a=x+1'),
    'assets/b-9f8e7d6c.js': chunk('assets/b-9f8e7d6c.js', 'assets/b-!~{002}~.js', 'export const x=2'),
    'assets/c-11112222.js': chunk('assets/c-11112222.js', 'assets/c-!~{003}~.js', 'export const c=3'),
    'sw.json': {type: 'asset' as const, fileName: 'sw.json', source: '["assets/a-0a1b2c3d.js"]'},
  })
  test('the changed chunk and those that name it are renamed; the others, an unhashed name and the keys as asked', () => {
    const bundle: ReturnType<typeof make> & Record<string, ReturnType<typeof make>[keyof ReturnType<typeof make>]> = make()
    bundle['assets/b-9f8e7d6c.js'].code = 'export const x=3'
    const {renamed, assets} = renameChanged(bundle, new Set(['assets/b-9f8e7d6c.js']), {hashCharacters: 'hex'})
    expect(renamed.map(r => r.from).sort()).toEqual(['assets/a-0a1b2c3d.js', 'assets/b-9f8e7d6c.js'])
    for (const {from, to} of renamed) {
      expect(to).toMatch(/^assets\/[ab]-[0-9a-f]{8}\.js$/)
      expect(to).not.toBe(from)
      expect(bundle[to].fileName).toBe(to)
      expect(bundle[from]).toBeUndefined()
    }
    const a = renamed.find(r => r.from.includes('/a-'))!.to, b = renamed.find(r => r.from.includes('/b-'))!.to
    expect((bundle[a] as ReturnType<typeof chunk>).code).toBe(`import{x}from"./${b.slice(7)}";export const a=x+1`)
    expect((bundle[a] as ReturnType<typeof chunk>).imports).toEqual([b])
    // An entry without a hash keeps its name; its code and dynamicImports follow.
    expect(bundle['index.js'].code).toBe(`import("./${a.slice(7)}")`)
    expect(bundle['index.js'].dynamicImports).toEqual([a])
    expect(bundle['assets/c-11112222.js'].code).toBe('export const c=3')
    expect(assets).toEqual(['sw.json'])
    expect(bundle['sw.json'].source).toBe(`["${a}"]`)
    // The same final code gives the same names; other code other names.
    const again = make()
    again['assets/b-9f8e7d6c.js'].code = 'export const x=3'
    expect(renameChanged(again, new Set(['assets/b-9f8e7d6c.js']), {hashCharacters: 'hex'}).renamed).toEqual(renamed)
    const other = make()
    other['assets/b-9f8e7d6c.js'].code = 'export const x=4'
    const otherNames = renameChanged(other, new Set(['assets/b-9f8e7d6c.js']), {hashCharacters: 'hex'}).renamed.map(r => r.to)
    for (const name of otherNames) expect(renamed.map(r => r.to)).not.toContain(name)
    // Rolldown reads fileName and ignores the keys.
    const kept = make()
    renameChanged(kept, new Set(['assets/b-9f8e7d6c.js']), {moveKeys: false})
    expect(Object.keys(kept)).toEqual(Object.keys(make()))
    expect(kept['assets/b-9f8e7d6c.js'].fileName).toMatch(/^assets\/b-[\w-]{8}\.js$/)
  })
  test('where the hash is, by the preliminary name', () => {
    expect(hashIn({fileName: 'assets/a-0a1b2c3d.js', preliminaryFileName: 'assets/a-!~{001}~.js'})).toEqual({parts: ['assets/a-', '.js'], hash: '0a1b2c3d'})
    expect(hashIn({fileName: 'x/Ab_-12/a-Ab_-12.js', preliminaryFileName: 'x/!~{00a}~/a-!~{00a}~.js'})).toEqual({parts: ['x/', '/a-', '.js'], hash: 'Ab_-12'})
    // Rollup and Rolldown count placeholders in base 64 with `$` (0.18.0: the 63rd chunk of a site went unrenamed).
    expect(hashIn({fileName: 'assets/satellite-ByAkkKLu.js', preliminaryFileName: 'assets/satellite-!~{00$}~.js'})).toEqual({parts: ['assets/satellite-', '.js'], hash: 'ByAkkKLu'})
    expect(hashIn({fileName: 'a.js', preliminaryFileName: 'a.js'})).toBeNull()
    expect(hashIn({fileName: 'a.js'})).toBeNull()
  })
})

describe('copied code is named and joined as a minifier would (#63)', () => {
  const bundle = (shared: string) => {
    const b: Record<string, import('../../src/bundler/copy').Chunk> = {}
    const add = (fileName: string, code: string, kind: {entry?: boolean; dynamic?: boolean} = {}) => { b[fileName] = {type: 'chunk', fileName, code, map: null, isEntry: !!kind.entry, isDynamicEntry: !!kind.dynamic, imports: [...code.matchAll(/from"\.\/([^"]+)"/g)].map(m => m[1]), dynamicImports: [...code.matchAll(/import\("\.\/([^"]+)"\)/g)].map(m => m[1]), modules: {[`/src/${fileName}`]: {}}} }
    add('main.js', 'export const load=()=>Promise.all([import("./a.js"),import("./b.js")]);', {entry: true})
    add('a.js', 'import{f as e,g as t}from"./shared.js";export const a=n=>e(n)+t(n);', {dynamic: true})
    add('b.js', 'import{f as e}from"./shared.js";export const b=n=>e(n)*2;', {dynamic: true})
    add('shared.js', shared)
    return b
  }
  const minified = 'var e=Math.abs,t=Math.PI,n=t/2;function r(e){return e*n}function i(n){return r(e(n))+t}function o(e){return e}o.invert=function(e){return e};export{i as f,o as g};'
  test('short names, one declaration, no empty statement, the same results', async () => {
    const b = bundle(minified)
    copyChunks(b, parse)
    expect(b['shared.js']).toBeUndefined()
    for (const name of ['a.js', 'b.js']) {
      expect(b[name].code).not.toContain('$oc')
      expect(b[name].code).not.toContain(';;')
    }
    // The importer's `e` is a word of the chunk: its references take the copy's fresh name, with no alias.
    expect(b['b.js'].code).toBe('var c=Math.abs,d=Math.PI,h=d/2;function j(e){return e*h}function a(n){return j(c(n))+d}export const b=n=>a(n)*2;')
    const dir = work('bundler-copy-short-')
    try {
      for (const chunk of Object.values(b)) writeFileSync(join(dir, chunk.fileName), chunk.code)
      const [a, bb] = await (await import(pathToFileURL(join(dir, 'main.js')).href)).load()
      const abs = Math.abs, half = Math.PI / 2, f = (x: number) => abs(x) * half + Math.PI
      expect([a.a(-3), bb.b(-3)]).toEqual([f(-3) + -3, f(-3) * 2])
    } finally {rmSync(dir, {recursive: true, force: true})}
  })
  test('readable names when the chunk is not minified, or when asked', () => {
    const b = bundle(minified)
    copyChunks(b, parse, {names: 'readable'})
    expect(b['b.js'].code).toContain('$oc0')
    const c = bundle(minified.replaceAll(';', ';\n'))
    copyChunks(c, parse)
    expect(c['b.js'].code).toContain('$oc')
  })
})

// A site: an HTML page whose script draws a core projection and loads three maps on demand.
const app = `import {createProjection} from '${entryFile('.')}'
export const first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
globalThis.orbcraftMaps = {
  'van-der-grinten': () => import('${entryFile('van-der-grinten')}'),
  'van-der-grinten-2': () => import('${entryFile('van-der-grinten-2')}'),
  'van-der-grinten-3': () => import('${entryFile('van-der-grinten-3')}'),
}
`
// All builds of one test share a directory: from Vite 8.4 (Rolldown 1.4) a chunk's hash also follows the project's
// root, so the same code built in two directories has two names, and a comparison of names across them would be empty.
async function site(bundler: string, plugins: import("rollup").Plugin[], dir: string) {
  const input = join(dir, 'main.js'), out = join(dir, 'out')
  rmSync(out, {recursive: true, force: true})
  writeFileSync(input, app)
  writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="./main.js"></script>')
  if (bundler === 'rollup') {
    const bundle = await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}})
    await bundle.write({dir: out, format: 'es', entryFileNames: '[name]-[hash].js', chunkFileNames: '[name]-[hash].js'})
  } else {
    await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: out, emptyOutDir: true, minify: true, manifest: true}})
  }
  return {out: Object.fromEntries(files(out).map(name => [name, readFileSync(join(out, name), 'utf8')])), dir}
}
const hashed = (name: string) => /-[\w-]{8}\.js$/.test(name)

describe('a file name means one content, with copySharedChunks() and without (#65)', () => {
  for (const bundler of ['rollup', 'vite']) test(bundler === 'rollup' ? 'Rollup' : 'Vite 8 (Rolldown), minified, with its HTML, manifest and preload lists', async () => {
    const copied: import('../../src/bundler/copy').CopiedChunk[] = [], renamed: import('../../src/bundler/rename').RenamedFile[] = [], dir = work('bundler-copy-names-')
    try {
      const off = await site(bundler, [splitModules()], dir)
      const again = await site(bundler, [splitModules(), copySharedChunks()], dir)
      const on = await site(bundler, [splitModules(), copySharedChunks({onCopy: (list: import('../../src/bundler/copy').CopiedChunk[]) => copied.push(...list), onRename: (list: import('../../src/bundler/rename').RenamedFile[]) => renamed.push(...list)})], dir)
      expect(copied.flatMap(c => c.into).length).toBe(3)
      // Every changed chunk has a name the build without the plugin does not have.
      for (const name of copied.flatMap(c => c.into)) {
        expect(name in on.out || `assets/${name.replace(/^assets\//, '')}` in on.out).toBe(true)
        expect(Object.keys(off.out).map(n => n.replace(/^assets\//, ''))).not.toContain(name.replace(/^assets\//, ''))
      }
      expect(renamed.length).toBeGreaterThanOrEqual(3)
      // Any name in both builds holds the same content. The entry names the changed maps, and under Vite its lists of
      // what each import() preloads lose the dropped chunk: it is renamed too.
      for (const name of Object.keys(on.out).filter(name => hashed(name) && name in off.out)) expect([name, on.out[name] === off.out[name]]).toEqual([name, true])
      const entry = (run: {out: Record<string,string>}) => bundler === 'vite' ? run.out['index.html'].match(/src="\/([^"]+)"/)![1] : Object.keys(run.out).find(name => /^main-/.test(name))!
      expect(entry(on)).not.toBe(entry(off))
      expect(Object.keys(off.out)).not.toContain(entry(on))
      if (bundler === 'vite') {
        const shared = copied[0].fileName.split('/').pop()!
        expect(off.out[entry(off)]).toContain(shared)
        expect(on.out[entry(on)]).not.toContain(shared)
      }
      // Two builds with the plugin are the same, file for file.
      expect(again.out).toEqual(on.out)
      // Everything named is there: imports and import() of each chunk, the preload lists, the HTML and the manifest.
      const js = Object.keys(on.out).filter(name => name.endsWith('.js'))
      for (const name of js) {
        for (const [, ref] of on.out[name].matchAll(/["'`](\.{1,2}\/[^"'`]+\.js)["'`]/g)) expect([name, ref, existsSync(join(on.dir, 'out', dirname(name), ref))]).toEqual([name, ref, true])
        for (const [, list] of on.out[name].matchAll(/m\.f=\[([^\]]*)\]/g)) for (const [, ref] of list.matchAll(/"([^"]+)"/g)) expect([ref, ref in on.out]).toEqual([ref, true])
      }
      if (bundler === 'vite') {
        const manifest: Record<string, {file: string; isEntry?: boolean; isDynamicEntry?: boolean; dynamicImports?: string[]}> = JSON.parse(on.out['.vite/manifest.json'])
        for (const entry of Object.values(manifest)) expect([entry.file, entry.file in on.out]).toEqual([entry.file, true])
        const script = on.out['index.html'].match(/src="\/([^"]+)"/)![1]
        expect(script in on.out).toBe(true)
        expect(Object.values(manifest).filter(entry => entry.isDynamicEntry).length).toBe(3)
        expect(manifest['main.js']?.dynamicImports ?? Object.values(manifest).find(e => e.isEntry)!.dynamicImports).toHaveLength(3)
      }
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
  }, 180000)
})

describe('every /projections/<id> loaded on demand projects and inverts as the unbundled module, copies short-named', () => {
  const ids = readdirSync(join(root, 'dist/projections/by-id')).map(name => name.replace(/\.js$/, ''))
  const points: [number, number][] = []
  for (let lon = -180; lon <= 180; lon += 30) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
  const sample = (definition: import('../../src/core/projection').ProjectionDefinition) => { const projection = definition.create(); return points.map(point => { const pixel = projection(point); return [pixel, pixel && projection.invert?.(pixel)] }) }
  for (const bundler of ['rollup', 'vite']) test(bundler === 'rollup' ? 'Rollup' : 'Vite 8 (Rolldown), minified', async () => {
    const dir = work('bundler-copy-all-')
    try {
      const input = join(dir, 'main.js'), out = join(dir, 'out')
      writeFileSync(input, `export const maps = {${ids.map(id => `'${id}': () => import('${entryFile(id)}')`).join(',\n')}}\n`)
      const copied: import('../../src/bundler/copy').CopiedChunk[] = []
      const plugins = [splitModules(), copySharedChunks({onCopy: (list: import('../../src/bundler/copy').CopiedChunk[]) => copied.push(...list)})]
      if (bundler === 'rollup') await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}, preserveEntrySignatures: 'strict'})).write({dir: out, format: 'es', chunkFileNames: '[name]-[hash].js'})
      else await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {outDir: out, emptyOutDir: true, minify: true, modulePreload: false, rollupOptions: {input, preserveEntrySignatures: 'strict', output: {entryFileNames: 'main.js'}}}})
      expect(copied.length).toBeGreaterThan(0)
      const written = files(out).filter(name => name.endsWith('.js')).map(name => readFileSync(join(out, name), 'utf8'))
      if (bundler === 'vite') for (const code of written) expect(code).not.toContain('$oc')
      const main = await import(pathToFileURL(join(out, 'main.js')).href)
      for (const id of ids) expect([id, sample((await main.maps[id]()).definition)]).toEqual([id, sample((await import(pathToFileURL(entryFile(id)).href)).definition)])
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 180000)
})
