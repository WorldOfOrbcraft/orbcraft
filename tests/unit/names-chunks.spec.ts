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
import {extendedProjections, measureUnitBounds} from '../../src/projections/index.ts'

// docs/names-chunks.md: names by id, one chunk for each /projections/<id>, and no chunk made of d3's small parts alone.
// The package as a site's bundler meets it: dist, with d3 bundled from node_modules.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry].import).replaceAll('\\', '/')
const byId = (id: string) => join(root, 'dist/projections/by-id', id + '.js').replaceAll('\\', '/')
const {splitModules, isSplitPart, splitSource} = await import(pathToFileURL(entryFile('./bundler')).href)
const gzip = (text: string) => gzipSync(text, {level: 9}).length
const camel = (id: string) => id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()) + 'Name'

// Rollup alone resolves no package; this resolves them as Bun does, with the `sideEffects: false` of d3's package.json.
const resolver = {name: 'resolve', resolveId(source: string, importer: string) {
  if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
  const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
  return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
}}
const external = (id: string) => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))

/**
 * A page of these files built as a site builds it (Vite 8, minified, or Rollup as Vite 7 uses it): what its first screen
 * loads (the entry and the chunks it imports statically), and for each import() of it the chunks it loads more.
 */
async function page(files: Record<string, string>, plugins: ReturnType<typeof splitModules>[], bundler = 'vite') {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'names-chunks-'))
  try {
    for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code)
    const input = join(dir, 'main.js')
    const output = bundler === 'rollup'
      ? (await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}})).generate({format: 'es'})).output
      : [await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {write: false, modulePreload: false, minify: true, rollupOptions: {input}}})].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output
    const chunks = output.filter(chunk => chunk.type === 'chunk')
    const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
    const closure = (start: string, loaded = new Set<string>()) => {
      const seen = new Set<string>(), stack = [start]
      while (stack.length) { const name = stack.pop()!; if (seen.has(name) || loaded.has(name) || !byName.has(name)) continue; seen.add(name); stack.push(...byName.get(name)!.imports) }
      return seen
    }
    const bytes = (set: Set<string>) => [...set].reduce((sum, name) => sum + gzip(byName.get(name)!.code), 0)
    const first = closure(chunks.find(chunk => chunk.isEntry)!.fileName)
    const lazy: Record<string, {requests: number; gzip: number; chunks: typeof chunks}> = {}
    for (const name of first) for (const target of byName.get(name)!.dynamicImports) {
      const loads = closure(target, first)
      lazy[byName.get(target)!.facadeModuleId!.split(/[\\/]/).pop()!.replace(/\.js$/, '')] = {requests: loads.size, gzip: bytes(loads), chunks: [...loads].map(file => byName.get(file)!)}
    }
    return {first: {requests: first.size, gzip: bytes(first), code: [...first].map(name => byName.get(name)!.code).join('\n')}, lazy, chunks}
  } finally {rmSync(dir, {recursive: true, force: true})}
}
// A map's first screen: a core projection drawn with geoPath.
const map = `import {createProjection} from '${entryFile('.')}'\nimport {geoPath} from 'd3-geo'\n` +
  `globalThis.path = geoPath(createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400}))({type: 'Sphere'})\n`

describe('names by id', () => {
  test('one constant for each projection, named after its id, the very objects of projectionNames', () => {
    for (const name of projectionNames) {
      expect(names[camel(name.id) as keyof typeof names]).toBe(name)
      expect(projections[camel(name.id) as keyof typeof projections]).toBe(name)
    }
    expect(Object.keys(names).filter(key => key.endsWith('Name'))).toHaveLength(projectionNames.length)
  })
  // Azeroth, Arda, Stellaris and Warhammer paid 1.2–1.5 kB for the table where they name a handful.
  test('six names in a site built with Vite and splitModules() cost the data of the six and no more', async () => {
    const six = ['equal-earth', 'mercator', 'orthographic', 'azimuthal-equal-area', 'mollweide', 'robinson']
    const data = gzip(JSON.stringify(projectionNames.filter(name => six.includes(name.id))))
    const menu = (list: string) => `globalThis.menu = ${list}.map(name => name.name.zh)\n`
    const [bare, named, table] = await Promise.all([
      page({'main.js': map}, [splitModules()]),
      page({'main.js': `import {${six.map(camel).join(', ')}} from '${entryFile('.')}'\n${map}${menu(`[${six.map(camel).join(', ')}]`)}`}, [splitModules()]),
      page({'main.js': `import {projectionNames} from '${entryFile('.')}'\n${map}${menu(`projectionNames.filter(name => ${JSON.stringify(six)}.includes(name.id))`)}`}, [splitModules()]),
    ])
    // 191 B gzip in this page against 319 B for the six as JSON alone (docs/names-chunks.md). 0.25.0
    // (docs/nobudget-0250.md): the cost is printed; the check is which names the first screen holds.
    console.log('six names in the first screen (gzip B): by id', named.first.gzip - bare.first.gzip, 'the table', table.first.gzip - bare.first.gzip, 'the data as JSON', data)
    const quoted = (text: string) => new RegExp(`["'\`]${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'\`]`)
    const others = projectionNames.filter(name => !six.includes(name.id) && !bare.first.code.match(quoted(name.name.en)))
    expect(others.length).toBeGreaterThan(60)
    for (const name of projectionNames.filter(name => six.includes(name.id))) expect([name.id, quoted(name.name.en).test(named.first.code)]).toEqual([name.id, true])
    for (const name of others) {
      expect([name.id, quoted(name.name.en).test(named.first.code)]).toEqual([name.id, false])
      expect([name.id, quoted(name.name.en).test(table.first.code)]).toEqual([name.id, true])
    }
  }, 60000)
})

describe('/projections/<id> loaded on demand', () => {
  test('the bounds a definition carries hold those measureUnitBounds measures, to 11 significant digits', () => {
    for (const definition of extendedProjections) {
      if (definition.id === 'transverse-mercator') continue // a square of 2π, by definition
      // Discs written as closed forms since 0.15.5 (zoom-names-0155.spec.ts holds them to the measure).
      if (['azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic'].includes(definition.id)) continue
      // The star maps of 0.18.0 carry d3's outline and every quarter degree: measureUnitBounds climbs along their straight
      // edges for minutes (proj-0180.spec.ts holds them).
      if (['berghaus', 'peirce-quincuncial', 'gringorten-quincuncial'].includes(definition.id)) continue
      const measured = measureUnitBounds(definition.create, definition.latitudeRange), carried = definition.bounds!()
      expect(definition.bounds!()).toBe(carried)
      for (const axis of [0, 1]) {
        expect(carried[0][axis]).toBeLessThanOrEqual(measured[0][axis])
        expect(carried[1][axis]).toBeGreaterThanOrEqual(measured[1][axis])
        for (const corner of [0, 1]) expect(Math.abs(carried[corner][axis] - measured[corner][axis])).toBeLessThanOrEqual(1e-9 * Math.abs(measured[corner][axis]))
      }
    }
  })
  // Solar: every first use of a map of the catalogue took 2 requests (535 B of definitions shared by all, 421 B by the
  // azimuthal ones).
  for (const bundler of ['vite', 'rollup']) test(`${bundler}: a map of d3-geo is one chunk; one of d3-geo-projection takes shared projection helpers beside it`, async () => {
    const ids = ['azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic', 'conic-conformal', 'transverse-mercator', 'mollweide', 'sinusoidal', 'eckert-4', 'august', 'robinson']
    const loads = ids.map(id => `  '${id}': () => import('${byId(id)}'),`).join('\n')
    const built = await page({'main.js': `${map}const loads = {\n${loads}\n}\nglobalThis.use = id => loads[id]().then(m => m.register())\n`}, [splitModules()], bundler)
    for (const id of ids.slice(0, 9)) expect([id, built.lazy[id].requests]).toEqual([id, 1])
    for (const id of ids.slice(9)) {
      expect([id, built.lazy[id].requests]).toEqual([id, 2])
      const other = built.lazy[id].chunks.find(chunk => !chunk.facadeModuleId?.endsWith(id + '.js'))
      const parts = Object.keys(other!.modules)
      expect(parts.length).toBeGreaterThan(0)
      for (const part of parts) expect(part.replaceAll('\\', '/')).toMatch(/node_modules\/d3-geo-projection\/dist\/d3-geo-projection\.mjs\?orbcraft-split=\d+$/)
    }
    // No definition code of /projections in the first screen: the scales of the azimuthal maps, the measuring of bounds.
    const first = built.chunks.filter(chunk => chunk.isEntry).map(chunk => chunk.code).join('')
    expect(first).not.toMatch(/124\.75|79\.4188|measurable world/)
  }, 60000)
})

describe('splitModules(): no chunk of small parts alone', () => {
  // Solar's 34 B chunk of `Math.abs`, Stellaris's 139 B of halfPi, asin and epsilon²: parts that chunks share in
  // different ways. Here the first screen uses no d3 and three features loaded on demand use different parts of it.
  const files = {
    // Each feature behind an import() of its own.
    'main.js': `document.body.onclick = async event => { globalThis.loaded = await ({a: () => import('./a.js'), b: () => import('./b.js'), c: () => import('./c.js')})[event.target.id]() }\n`,
    'a.js': `import {geoArea} from 'd3-geo'\nexport const a = g => geoArea(g)\n`,
    'b.js': `import {geoPath, geoMercator} from 'd3-geo'\nexport const b = g => geoPath(geoMercator())(g)\n`,
    'c.js': `import {geoDistance, geoInterpolate} from 'd3-geo'\nexport const c = (p, q) => [geoDistance(p, q), geoInterpolate(p, q)(.5)]\n`,
  }
  const partsAlone = (built: Awaited<ReturnType<typeof page>>) => built.chunks.filter(chunk => Object.keys(chunk.modules).length && Object.keys(chunk.modules).every(isSplitPart))
  for (const bundler of ['vite', 'rollup']) test(bundler, async () => {
    const [exact, merged] = await Promise.all([page(files, [splitModules({minPartSize: 0})], bundler), page(files, [splitModules()], bundler)])
    // Every part as split: two chunks of a few constants and helpers (79 and 168 B gzip under Vite 8), 3–4 requests.
    expect(partsAlone(exact).filter(chunk => gzip(chunk.code) < 300).length).toBeGreaterThan(0)
    // The small parts as one: none, and each feature loads its chunk and d3's shared part.
    expect(partsAlone(merged).filter(chunk => gzip(chunk.code) < 300)).toEqual([])
    for (const name of ['a', 'b', 'c']) expect([name, merged.lazy[name].requests]).toEqual([name, 2])
    expect(merged.chunks.length).toBeLessThan(exact.chunks.length)
  }, 60000)
  test('the id of a part is an interface: isSplitPart and splitSource', () => {
    const id = '/site/node_modules/d3-geo/dist/d3-geo.mjs'
    expect(isSplitPart(id + '?orbcraft-split=12')).toBe(true)
    expect(splitSource(id + '?orbcraft-split=12')).toBe(id)
    expect(splitSource('C:\\site\\node_modules\\d3-geo\\dist\\d3-geo.mjs?orbcraft-split=0')).toBe('C:\\site\\node_modules\\d3-geo\\dist\\d3-geo.mjs')
    for (const other of [id, id + '?orbcraft-split=', id + '?orbcraft-split=1&x', '/a.js?other=1']) {
      expect(isSplitPart(other)).toBe(false)
      expect(splitSource(other)).toBeNull()
    }
    // Evo's codeSplitting group matches the parts of d3-geo by this pattern; it must keep matching them.
    expect(/[\\/]d3-geo[\\/]dist[\\/]d3-geo\.mjs(\?orbcraft-split=\d+)?$/.test(id + '?orbcraft-split=12')).toBe(true)
  })
})
