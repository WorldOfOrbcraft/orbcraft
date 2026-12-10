import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {rollup} from 'rollup'
import {build} from 'vite'
import * as names from '../../src/core/projectionNames.ts'
import {projectionNames} from '../../src/index.ts'
import * as projections from '../../src/projections/index.ts'

// Names by id: a page that names a few projections carries those names alone.
// The package as a site's bundler meets it: dist, with d3 bundled from node_modules.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = entry => join(root, pkg.exports[entry].import).replaceAll('\\', '/')
const {splitModules} = await import(pathToFileURL(entryFile('./bundler')).href)
const gzip = text => gzipSync(text, {level: 9}).length
const camel = id => id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase()) + 'Name'

// Rollup alone resolves no package; this resolves them as Bun does, with the `sideEffects: false` of d3's package.json.
const resolver = {name: 'resolve', resolveId(source, importer) {
  if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
  const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
  return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
}}
const external = id => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))

/**
 * A page of these files built as a site builds it (Vite 8, minified, or Rollup as Vite 7 uses it): what its first screen
 * loads (the entry and the chunks it imports statically), and for each import() of it the chunks it loads more.
 */
async function page(files, plugins, bundler = 'vite') {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'names-chunks-'))
  try {
    for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code)
    const input = join(dir, 'main.js')
    const output = bundler === 'rollup'
      ? (await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}})).generate({format: 'es'})).output
      : [await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {write: false, modulePreload: false, minify: true, rollupOptions: {input}}})].flat()[0].output
    const chunks = output.filter(chunk => chunk.type === 'chunk')
    const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
    const closure = (start, loaded = new Set()) => {
      const seen = new Set(), stack = [start]
      while (stack.length) { const name = stack.pop(); if (seen.has(name) || loaded.has(name) || !byName.has(name)) continue; seen.add(name); stack.push(...byName.get(name).imports) }
      return seen
    }
    const bytes = set => [...set].reduce((sum, name) => sum + gzip(byName.get(name).code), 0)
    const first = closure(chunks.find(chunk => chunk.isEntry).fileName)
    const lazy = {}
    for (const name of first) for (const target of byName.get(name).dynamicImports) {
      const loads = closure(target, first)
      lazy[byName.get(target).facadeModuleId.split(/[\\/]/).pop().replace(/\.js$/, '')] = {requests: loads.size, gzip: bytes(loads), chunks: [...loads].map(file => byName.get(file))}
    }
    return {first: {requests: first.size, gzip: bytes(first)}, lazy, chunks}
  } finally {rmSync(dir, {recursive: true, force: true})}
}
// A map's first screen: a core projection drawn with geoPath.
const map = `import {createProjection} from '${entryFile('.')}'\nimport {geoPath} from 'd3-geo'\n` +
  `globalThis.path = geoPath(createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400}))({type: 'Sphere'})\n`

describe('names by id', () => {
  test('one constant for each projection, named after its id, the very objects of projectionNames', () => {
    for (const name of projectionNames) {
      expect(names[camel(name.id)]).toBe(name)
      expect(projections[camel(name.id)]).toBe(name)
    }
    expect(Object.keys(names).filter(key => key.endsWith('Name'))).toHaveLength(projectionNames.length)
  })
  // Azeroth, Arda, Stellaris and Warhammer paid 1.2–1.5 kB for the table where they name a handful.
  test('six names in a site built with Vite and splitModules() cost the data of the six and no more', async () => {
    const six = ['equal-earth', 'mercator', 'orthographic', 'azimuthal-equal-area', 'mollweide', 'robinson']
    const data = gzip(JSON.stringify(projectionNames.filter(name => six.includes(name.id))))
    const menu = list => `globalThis.menu = ${list}.map(name => name.name.zh)\n`
    const [bare, named, table] = await Promise.all([
      page({'main.js': map}, [splitModules()]),
      page({'main.js': `import {${six.map(camel).join(', ')}} from '${entryFile('.')}'\n${map}${menu(`[${six.map(camel).join(', ')}]`)}`}, [splitModules()]),
      page({'main.js': `import {projectionNames} from '${entryFile('.')}'\n${map}${menu(`projectionNames.filter(name => ${JSON.stringify(six)}.includes(name.id))`)}`}, [splitModules()]),
    ])
    // 191 B gzip in this page against 319 B for the six as JSON alone (docs/names-chunks.md).
    expect(named.first.gzip - bare.first.gzip).toBeLessThanOrEqual(data)
    expect(table.first.gzip - bare.first.gzip).toBeGreaterThan(1200)
  }, 60000)
})
