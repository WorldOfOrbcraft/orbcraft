import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {build} from 'vite'

// 0.15.0 registered the core five at the top of core/projection, the module of wrapSigned: an application importing
// only wrapSigned bundled d3-geo's projections (Solar's workers: 147 B brotli in 0.14.4, 8,219 B in 0.15.0). The
// package as an application's bundler meets it: dist, with d3-geo and d3-geo-projection bundled, not external.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry].import)
// Peer dependencies stay out; d3 goes in, as it does in a site's bundle.
const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies).filter(name => !name.startsWith('d3-'))]
// Methods every d3 projection object defines, whose names survive minification; no probe below calls them.
const projectionCode = /preclip|postclip/

async function bunBundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(entryFile(entry))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: external.flatMap(name => [name, name + '/*'])})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Vite, as Solar builds: Rollup, minified by Vite's default.
async function viteBundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-'))
  try {
    writeFileSync(join(work, 'main.js'), `import {${symbols.join(', ')}} from ${JSON.stringify(entryFile(entry).replaceAll('\\', '/'))}\nglobalThis.probe = [${symbols.join(', ')}]\n`)
    await build({root: work, logLevel: 'silent', configFile: false, build: {outDir: join(work, 'out'), minify: true, lib: {entry: join(work, 'main.js'), formats: ['es'], fileName: 'probe'},
      rollupOptions: {external: id => external.some(name => id === name || id.startsWith(name + '/'))}}})
    return readdirSync(join(work, 'out')).map(name => readFileSync(join(work, 'out', name), 'utf8')).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const gzip = (text: string) => gzipSync(text, {level: 9}).length

// [entry, symbols, the most gzip bytes a Bun bundle may take]; the 0.14.4 sizes are in docs/entry-sizes.md.
const probes: [string, string[], number][] = [
  ['.', ['wrapSigned'], 300],
  ['.', ['wrapAngle', 'wrapLongitude', 'nearestLongitude', 'antimeridianOffset'], 400],
  ['.', ['MERCATOR_LATITUDE_LIMIT', 'projections'], 300],
  ['.', ['normalizeCamera'], 600],
  ['.', ['invertPoint', 'visiblePointProjector'], 800],
  ['.', ['registeredProjections'], 400],
  // 0.23.0: +168 for destinationByAngle and the stream probe of core in place of local copies (docs/sphere-0230.md).
  ['./projections', ['measureUnitBounds'], 1070],
  ['./editor', ['encodeProject', 'isProjectionId'], 1000],
]

describe('an import that names no projection bundles none', () => {
  test.each(probes)('%s %p', async (entry, symbols, most) => {
    const code = await bunBundle(entry, symbols)
    expect(code).not.toMatch(projectionCode)
    expect(gzip(code)).toBeLessThanOrEqual(most)
  })
  test('wrapSigned alone, under Vite', async () => {
    const code = await viteBundle('.', ['wrapSigned'])
    expect(code).not.toMatch(projectionCode)
    expect(gzip(code)).toBeLessThanOrEqual(300)
  }, 30000)
  test('normalizeCamera and invertPoint, under Vite', async () => {
    const code = await viteBundle('.', ['normalizeCamera', 'invertPoint'])
    expect(code).not.toMatch(projectionCode)
    expect(gzip(code)).toBeLessThanOrEqual(1000)
  }, 30000)
  test('createProjection still brings the core five, and registerExtendedProjections the catalogue', async () => {
    expect(await bunBundle('.', ['createProjection'])).toMatch(projectionCode)
    const catalogue = await bunBundle('./projections', ['registerExtendedProjections'])
    expect(catalogue).toMatch(projectionCode)
    expect(catalogue).toContain('polyconic')
  })
})

// Each case in a fresh process: the registry fills on first use, so what comes first must be tried alone.
function fresh(code: string) {
  const source = `import * as core from ${JSON.stringify(pathToFileURL(join(root, 'src/core/projection.ts')).href)}\n` +
    `import * as catalogue from ${JSON.stringify(pathToFileURL(join(root, 'src/projections/index.ts')).href)}\n` +
    `const out = []; const attempt = f => {try {f(); return 'ok'} catch (error) {return String(error.message)}}\n${code}\nconsole.log(JSON.stringify(out))\n`
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-registry-')), file = join(work, 'case.mjs')
  try {
    writeFileSync(file, source)
    const run = Bun.spawnSync([process.execPath, file], {cwd: root})
    if (run.exitCode !== 0) throw Error(run.stderr.toString())
    return JSON.parse(run.stdout.toString())
  } finally {rmSync(work, {recursive: true, force: true})}
}
const core: import('../../src/core/types').ProjectionId[] = ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth']

describe('the registry, filled on first use, behaves as 0.15.1 did', () => {
  test('a custom projection registered first comes after the core five', () => {
    expect(fresh(`
      const base = core.coreProjectionDefinitions[0]
      core.registerProjection({...base, id: 'custom:first'})
      out.push(core.registeredProjections())`)).toEqual([[...core, 'custom:first']])
  })
  test('the catalogue registered first comes after the core five, in the order asked for', () => {
    expect(fresh(`
      catalogue.registerExtendedProjections(['polyconic', 'bonne'])
      out.push(core.registeredProjections())
      catalogue.registerExtendedProjections()
      out.push(core.registeredProjections().length, core.registeredProjections().slice(0, 7))`))
      .toEqual([[...core, 'bonne', 'polyconic'], 79, [...core, 'bonne', 'polyconic']])
  })
  test('a core id cannot be taken by another definition, before or after first use, and its own definition registers again', () => {
    expect(fresh(`
      const mercator = core.coreProjectionDefinitions[1]
      out.push(attempt(() => core.registerProjection({...mercator})))
      out.push(attempt(() => core.registerProjection(mercator)))
      out.push(attempt(() => core.registerProjection({...core.coreProjectionDefinitions[0], id: 'custom:x'})))
      out.push(attempt(() => core.registerProjection({...core.coreProjectionDefinitions[0], id: 'custom:x'})))
      out.push(core.registeredProjections(), core.projectionDefinition('mercator') === mercator)`))
      .toEqual(['Projection mercator is already registered', 'ok', 'ok', 'Projection custom:x is already registered', [...core, 'custom:x'], true])
  })
  test('an unknown id is the same error', () => {
    expect(fresh(`
      out.push(attempt(() => core.createProjection('bonne', {longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 256})))
      out.push(core.projectionDefinition('bonne') ?? null)`))
      .toEqual(['Unknown projection bonne: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections', null])
  })
  test('the camera keeps the latitude range of each kind, before and after it is registered', () => {
    expect(fresh(`
      const clamp = kind => core.normalizeCamera({longitude: 0, latitude: 89, zoom: 0}, kind).latitude
      out.push(clamp('mercator'), clamp('custom:band'), clamp('conic-conformal'))
      core.registerProjection({...core.coreProjectionDefinitions[0], id: 'custom:band', latitudeRange: [-10, 10]})
      catalogue.registerExtendedProjections(['conic-conformal'])
      out.push(clamp('custom:band'), clamp('conic-conformal'))`))
      .toEqual([85.0511287798066, 89, 89, 10, 85])
  })
})

describe('the core ranges written out', () => {
  test('are those of coreProjectionDefinitions', async () => {
    const {coreProjectionDefinitions, normalizeCamera} = await import('../../src/core/projection.ts')
    for (const definition of coreProjectionDefinitions) {
      const [south, north] = definition.latitudeRange ?? [-90, 90]
      expect(normalizeCamera({longitude: 0, latitude: 95, zoom: 0}, definition.id).latitude).toBe(north)
      expect(normalizeCamera({longitude: 0, latitude: -95, zoom: 0}, definition.id).latitude).toBe(south)
    }
    expect(coreProjectionDefinitions.map(definition => definition.id)).toEqual(core)
  })
})
