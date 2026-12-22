import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {rollup} from 'rollup'
import {parseAst} from 'rollup/parseAst'
import {build} from 'vite'

// d3-geo and d3-array publish one file each, and a bundler puts a module in one chunk with every statement any chunk
// uses: a site that loads /projections or /editor on demand had their d3 in the chunk every page loads (docs/bundling.md).
// splitModules of /bundler splits those files into a module for each group of declarations. The package as a site's
// bundler meets it: dist, with d3 bundled from node_modules.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry].import).replaceAll('\\', '/')
const {splitModules, splitModule, DEFAULT_SPLIT_MODULES}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)
const external = (id: string) => !id.startsWith('d3-') && [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].some(name => id === name || id.startsWith(name + '/'))
const gzip = (text: string) => gzipSync(text, {level: 9}).length

function work(prefix: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  return mkdtempSync(join(root, '.local', prefix))
}
// Rollup alone resolves no package; this resolves them as Bun does, from the importer, with the `sideEffects: false`
// of d3's package.json, as Vite's resolver reads it.
const resolver = {name: 'resolve', resolveId(source: string, importer: string | undefined) {
  if (source.startsWith('\0') || source.includes('?') || /^[./]|^[a-z]:/i.test(source)) return null
  const id = Bun.resolveSync(source, importer ? dirname(importer) : root)
  return {id, moduleSideEffects: /[\\/]node_modules[\\/]d3-/.test(id) ? false : null}
}}

describe('splitModule', () => {
  const file = (name: string) => readFileSync(Bun.resolveSync(name, root), 'utf8')
  test('the default takes the three published D3 bundles, and nothing else', () => {
    expect(DEFAULT_SPLIT_MODULES.test('/a/node_modules/d3-geo-projection/dist/d3-geo-projection.mjs')).toBe(true)
    expect(['/a/node_modules/d3-geo/dist/d3-geo.mjs', 'C:\\a\\node_modules\\d3-array\\dist\\d3-array.mjs'].map(id => DEFAULT_SPLIT_MODULES.test(id))).toEqual([true, true])
    expect(['/a/node_modules/d3-geo/dist/d3-geo.js', '/a/node_modules/d3-geo-projection/src/index.js', '/a/node_modules/d3-geo/dist/d3-geo.mjs?x', '/a/d3-geo.mjs'].some(id => DEFAULT_SPLIT_MODULES.test(id))).toBe(false)
  })
  for (const name of ['d3-geo', 'd3-array', 'd3-geo-projection']) test(`${name} splits into parts, and its facade exports what it did`, () => {
    const code = file(name), split = splitModule(code, {...parseAst(code)}, (index: number) => `part${index}`)
    expect(split!.parts.size).toBeGreaterThan(100)
    const names = (text: string) => [...text.matchAll(/export \{([^}]*)\}/g)].flatMap(match => match[1].split(',').map(item => item.trim().split(/\s+as\s+/).pop()))
    expect(names(split!.facade).sort()).toEqual(names(code).sort())
    // Each statement once, in one part.
    expect([...split!.parts.values()].join('').length).toBeGreaterThan(code.length * .9)
  })
  test('assignments stay with their binding, property setters with their object, cycles in one part', () => {
    const code = [
      'import {sum} from "x"',
      'var count = 0, unused = 1',
      'function add() { count++ }',
      'function raw(x) { return x * 2 }',
      'raw.invert = function(y) { return half(y) }',
      'function half(y) { return y / 2 }',
      'function even(n) { return n ? odd(n - 1) : true }',
      'function odd(n) { return n ? even(n - 1) : false }',
      'function local(count) { count = 2; let half = 3; return half + count }',
      'globalThis.loaded = sum',
      'export {add, count, raw, even, local, sum as total}',
    ].join('\n')
    const {facade, parts} = splitModule(code, {...parseAst(code)}, (index: number) => `p${index}`)!
    const partOf = (name: string) => [...parts].find(([, text]) => new RegExp(`export \\{[^}]*\\b${name}\\b`).test(text))![0]
    expect(partOf('add')).toBe(partOf('count'))
    expect(partOf('even')).toBe(partOf('odd'))
    expect(partOf('raw')).not.toBe(partOf('half'))
    expect(parts.get(partOf('raw'))).toContain('raw.invert')
    // A local of the same name is not the top-level binding.
    expect(partOf('local')).not.toBe(partOf('count'))
    expect(partOf('local')).not.toBe(partOf('half'))
    // A statement that declares and sets nothing of the module runs from the facade.
    expect(facade).toMatch(/^import "p\d+";$/m)
    expect(facade).toContain('export {sum as total} from "x";')
  })
  test('a module it cannot split exactly is left whole', () => {
    for (const code of ['export default 1\nvar a = 1', 'var a = import.meta.url\nvar b = 1\nexport {a, b}', 'var a = await 1\nvar b = 1\nexport {a, b}', 'export * from "x"\nvar a = 1', 'import "x"\nvar a = 1\nvar b = 2\nexport {a, b}', 'var a = 1\nexport {a}']) {
      expect(splitModule(code, {...parseAst(code)}, (index: number) => `p${index}`)).toBeNull()
    }
  })
})

// Every export of d3-geo, d3-array and d3-geo-projection, called on fixed input; the bundle with the parts must give
// what the bundle without them gives.
const probe = `
import * as geo from 'd3-geo'
import * as array from 'd3-array'
import * as more from 'd3-geo-projection'
export function run() {
  const out = {}, round = value => JSON.parse(JSON.stringify(value, (key, v) => typeof v === 'number' ? +v.toPrecision(10) : v))
  const land = {type: 'Polygon', coordinates: [[[-10, 40], [30, 45], [40, 70], [-20, 60], [-10, 40]], [[0, 50], [10, 55], [5, 60], [0, 50]]]}
  const world = {type: 'FeatureCollection', features: [{type: 'Feature', geometry: land}, {type: 'Feature', geometry: geo.geoGraticule10()},
    {type: 'Feature', geometry: geo.geoCircle().center([120, -30]).radius(25)()}, {type: 'Feature', geometry: {type: 'MultiPoint', coordinates: [[0, 0], [179, 89], [-170, -45]]}},
    {type: 'Feature', geometry: {type: 'LineString', coordinates: [[-170, 10], [170, 20], [100, -60]]}}]}
  const points = []
  for (let lon = -180; lon <= 180; lon += 45) for (let lat = -90; lat <= 90; lat += 30) points.push([lon, lat])
  const drawn = projection => {
    const result = {path: geo.geoPath(projection)(world), area: geo.geoPath(projection).area(world), bounds: geo.geoPath(projection).bounds(world), centroid: geo.geoPath(projection).centroid(world)}
    result.points = points.map(point => { const pixel = projection(point); return pixel && [pixel, projection.invert ? projection.invert(pixel) : null] })
    return result
  }
  for (const [name, factory] of [...Object.entries(geo), ...Object.entries(more)].sort()) {
    if (!/^geo[A-Z]/.test(name) || name.endsWith('Raw') || typeof factory !== 'function') continue
    try {
      const made = factory()
      out[name] = typeof made === 'function' && typeof made.stream === 'function' && typeof made.scale === 'function' ? drawn(made) : String(made)
    } catch (error) { out[name] = 'throws ' + error.message }
  }
  out.measures = [geo.geoArea(land), geo.geoLength(world.features[4].geometry), geo.geoBounds(world), geo.geoCentroid(land), geo.geoDistance([0, 0], [120, 45]),
    geo.geoInterpolate([0, 0], [120, 45])(.3), points.map(point => geo.geoContains(land, point)), geo.geoRotation([30, 20, 10])([10, 10]),
    geo.geoPath(geo.geoIdentity().reflectY(true).fitSize([500, 300], world))(world), geo.geoPath().pointRadius(2)(world.features[3]),
    geo.geoClipRectangle(0, 0, 10, 10) && 'clip', geo.geoGraticule().extent([[-50, -40], [50, 40]]).step([5, 5]).lines().length]
  const values = Array.from({length: 200}, (_, i) => Math.sin(i * 12.9898) * 437.5453 % 50)
  out.array = [array.range(0, 10, .7), array.merge([[1], [2, 3]]), array.extent(values), array.sum(values), array.mean(values), array.median(values), array.quantile(values, .9),
    array.deviation(values), array.ticks(-3.2, 47.9, 10), array.bin().thresholds(12)(values).map(bin => [bin.x0, bin.x1, bin.length]), array.bisect([1, 3, 5, 7], 4),
    [...array.group(values, v => Math.round(v / 10))].map(([k, v]) => [k, v.length]), [...array.rollup(values, v => v.length, v => v > 0)], array.cumsum(values.slice(0, 9)),
    array.fsum(values), new array.Adder().add(.1).add(.2).valueOf(), array.shuffler(() => .5)([1, 2, 3, 4]), array.rank(values.slice(0, 9)), array.blur(values.slice(0, 9), 2),
    [...new array.InternSet([new Date(0), new Date(0)])].length, array.least(values), array.scan(values), array.pairs([1, 2, 3]), array.zip([1, 2], [3, 4])]
  return round(out)
}`

async function bundled(bundler: string, plugins: ReturnType<typeof splitModules>[]) {
  const dir = work('bundler-split-'), input = join(dir, 'probe.mjs'), output = join(dir, `out-${bundler}-${plugins.length}.mjs`)
  try {
    writeFileSync(input, probe)
    let code
    if (bundler === 'rollup') {
      const bundle = await rollup({input, plugins: [...plugins, resolver], onwarn() {}})
      code = (await bundle.generate({format: 'es'})).output[0].code
    } else {
      const result = await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {write: false, minify: false, lib: {entry: input, formats: ['es'], fileName: 'probe'}}})
      code = [result].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output[0].code
    }
    writeFileSync(output, code)
    return {code, run: (await import(pathToFileURL(output).href)).run()}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

describe('a bundle of the parts computes what d3 computes', () => {
  for (const bundler of ['rollup', 'vite']) test(bundler, async () => {
    const whole = await bundled(bundler, []), parts = await bundled(bundler, [splitModules()])
    expect(parts.code).not.toBe(whole.code)
    expect(Object.keys(whole.run).length).toBeGreaterThan(80)
    expect(parts.run).toEqual(whole.run)
  }, 120000)
})

// The first screen of an atlas map (a core projection and drawRegions), with and without /projections or /editor loaded
// on demand: what the first screen loads, the entry and the chunks it imports.
const app = {
  'shared.js': `import {createProjection} from '${entryFile('.')}'\nimport {drawRegions} from '${entryFile('./overlays')}'\nimport {geoPath} from 'd3-geo'\n` +
    `export function firstScreen(ctx) {\n  const projection = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})\n` +
    `  drawRegions(ctx, projection, {regions: []})\n  globalThis.path = geoPath(projection, ctx)\n}\n`,
  'other.js': `export const other = () => 'lazy, without map code'\n`,
  'core.js': `import {firstScreen} from './shared.js'\nfirstScreen(document.querySelector('canvas').getContext('2d'))\n` +
    `document.body.onclick = async () => { globalThis.other = (await import('./other.js')).other }\n`,
  'projections.js': `import {firstScreen} from './shared.js'\nfirstScreen(document.querySelector('canvas').getContext('2d'))\n` +
    `document.body.onclick = async () => { globalThis.other = (await import('./other.js')).other }\n` +
    `document.body.onkeydown = async () => { const {registerExtendedProjections, projectionCatalog} = await import('${entryFile('./projections')}'); registerExtendedProjections(); globalThis.catalog = projectionCatalog }\n`,
  'editor.js': `import {firstScreen} from './shared.js'\nfirstScreen(document.querySelector('canvas').getContext('2d'))\n` +
    `document.body.onclick = async () => { globalThis.other = (await import('./other.js')).other }\n` +
    `document.body.onkeydown = async () => { const {VectorEditor, pickFeature} = await import('${entryFile('./editor')}'); globalThis.editor = {VectorEditor, pickFeature} }\n`,
}
async function firstScreen(bundler: string, scenario: string, plugins: ReturnType<typeof splitModules>[]) {
  const dir = work('bundler-lazy-')
  try {
    for (const [name, code] of Object.entries(app)) writeFileSync(join(dir, name), code)
    const input = join(dir, scenario + '.js')
    let chunks
    if (bundler === 'rollup') chunks = (await (await rollup({input, plugins: [...plugins, resolver], external, onwarn() {}})).generate({format: 'es'})).output
    else chunks = [await build({root: dir, logLevel: 'silent', configFile: false, plugins, build: {write: false, modulePreload: false, minify: true, rollupOptions: {input}}})].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output
    chunks = chunks.filter(chunk => chunk.type === 'chunk')
    const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk])), first = new Set(), stack = [chunks.find(chunk => chunk.isEntry)!.fileName]
    while (stack.length) { const name = stack.pop(); if (!first.has(name)) { first.add(name); stack.push(...byName.get(name!)!.imports.filter(to => byName.has(to))) } }
    const loaded = chunks.filter(chunk => first.has(chunk.fileName))
    // The bytes of d3 in them, by module (Rollup's count; Rolldown's is not by module).
    const d3 = loaded.flatMap(chunk => Object.entries(chunk.modules)).filter(([id]) => /[\\/]node_modules[\\/]d3-/.test(id)).reduce((sum, [, module]) => sum + module.renderedLength, 0)
    return {gzip: gzip(loaded.map(chunk => chunk.code).join('')), d3}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

describe('loading /projections or /editor on demand leaves the first screen as it was', () => {
  test('Rollup (Vite 7): no byte of d3 more in the first screen, but the small parts that are one part', async () => {
    // Every part as it was split: not a byte.
    const exact = [splitModules({minPartSize: 0})], core = await firstScreen('rollup', 'core', exact)
    for (const scenario of ['projections', 'editor']) expect([scenario, (await firstScreen('rollup', scenario, exact)).d3]).toEqual([scenario, core.d3])
    // With the small parts as one (docs/names-chunks.md), what the lazy chunk uses of them is written where the rest of
    // them is: a few constants and one-line helpers (73 and 266 bytes as Rollup renders them, unminified). 0.25.0
    // (docs/nobudget-0250.md): printed, not bounded; it stays far below what the bare build leaves (below).
    const merged = (await firstScreen('rollup', 'core', [splitModules()])).d3
    const more: Record<string, number> = {}
    for (const scenario of ['projections', 'editor']) more[scenario] = (await firstScreen('rollup', scenario, [splitModules()])).d3 - merged
    console.log('d3 bytes the merged small parts add to the first screen (Rollup)', JSON.stringify(more))
    // Without the parts, d3's projections and containment are written into the first screen. Since the azimuthal
    // projections are written on geoProjection (0.15.3), /projections leaves about 4.2 kB of d3 there (the conics and
    // transverse Mercator), /editor about 6.1 kB; since 0.23.0 about 4.2 kB, its winding no longer d3's geoArea.
    const bare = (await firstScreen('rollup', 'core', [])).d3
    for (const scenario of ['projections', 'editor']) {
      const left = (await firstScreen('rollup', scenario, [])).d3 - bare
      expect(left).toBeGreaterThan(3000)
      expect(more[scenario]).toBeLessThan(left)
    }
  }, 120000)
  test('Vite 8 (Rolldown), minified: /projections adds less to the first screen with the plugin than without', async () => {
    const growth = async (plugins: ReturnType<typeof splitModules>[]) => (await firstScreen('vite', 'projections', plugins)).gzip - (await firstScreen('vite', 'core', plugins)).gzip
    const split = await growth([splitModules()]), whole = await growth([])
    // 0.25.0 (docs/nobudget-0250.md): no ceiling on what the import itself adds (about 470 B gzip); printed.
    console.log('first-screen growth of a lazy /projections (Vite, gzip B)', JSON.stringify({split, whole}))
    // Without the plugin, /projections leaves d3's conics and transverse Mercator in the first screen.
    expect(whole).toBeGreaterThan(700)
    expect(split).toBeLessThan(whole)
  }, 120000)
})
