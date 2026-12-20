import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import * as d3 from 'd3-geo'
import {build} from 'vite'
import {createProjection, fitZoom, projectionNames, registeredProjections} from '../../src/index.ts'
import {extendedProjections, projectionCatalog, registerExtendedProjections} from '../../src/projections/index.ts'
import {definition as azimuthalEqualAreaDefinition} from '../../src/projections/by-id/azimuthal-equal-area.ts'
import {definition as azimuthalEquidistantDefinition} from '../../src/projections/by-id/azimuthal-equidistant.ts'
import {definition as stereographicDefinition} from '../../src/projections/by-id/stereographic.ts'
import {definition as gnomonicDefinition} from '../../src/projections/by-id/gnomonic.ts'
const [azimuthalEqualArea, azimuthalEquidistant, stereographic, gnomonic] = [azimuthalEqualAreaDefinition, azimuthalEquidistantDefinition, stereographicDefinition, gnomonicDefinition].map(definition => definition.create)
import {extendedProjectionIds} from '../../src/core/projectionIds.ts'
import {buildPage, sizes, split, variants} from '../../tools/perf/lazy-projections.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
// Scratch files live inside the checkout (node_modules/.cache, ignored by git), so that a bare 'd3-geo' in them
// resolves to this package's node_modules whatever TEMP is: the system temporary directory has no node_modules above it.
const scratch = join(root, 'node_modules', '.cache', 'orbcraft-tests')
mkdirSync(scratch, {recursive: true})
const tmpdir = () => scratch
const gzip = (text: string) => gzipSync(text, {level: 9}).length

describe('projectionNames', () => {
  test('are the names, families and properties of the catalogue, in its order', () => {
    expect(projectionNames).toEqual(projectionCatalog.map(({id, name, family, properties}) => ({id, name, family, properties})))
    expect(projectionNames).toHaveLength(110)
  })
  // Peer dependencies stay out; d3 goes in, as it does in a site's bundle.
  const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies).filter(name => !name.startsWith('d3-'))]
  // The data as JSON, gzipped: what a page that wrote the names out itself would carry.
  const data = gzip(JSON.stringify(projectionNames))
  test('bundled alone with Bun, d3 in reach, are the data and nothing else', async () => {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-names-')), file = join(work, 'probe.mjs')
    try {
      writeFileSync(file, `export {projectionNames} from ${JSON.stringify(join(root, pkg.exports['.'].import))}\n`)
      const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: external.flatMap(name => [name, name + '/*'])})
      const code = (await Promise.all(result.outputs.map(output => output.text()))).join('')
      expect(code).not.toMatch(/preclip|postclip|Math\./)
      expect(code).toContain('McBryde')
      // Each object is a constant of its own (`equalEarthName`, …), so Bun writes a name for each and lists them: 0.2 kB,
      // and 0.1 kB more for the 29 names of 0.18.0. 0.25.0 (docs/nobudget-0250.md): printed, not bounded.
      console.log('projectionNames alone (Bun, gzip B)', gzip(code), 'the data as JSON', data)
    } finally {rmSync(work, {recursive: true, force: true})}
  })
  test('bundled alone with Vite, d3 in reach, are the data and nothing else', async () => {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-names-'))
    try {
      writeFileSync(join(work, 'main.js'), `import {projectionNames} from ${JSON.stringify(join(root, pkg.exports['.'].import).replaceAll('\\', '/'))}\nglobalThis.probe = projectionNames\n`)
      await build({root: work, logLevel: 'silent', configFile: false, build: {outDir: join(work, 'out'), minify: true, lib: {entry: join(work, 'main.js'), formats: ['es'], fileName: 'probe'},
        rollupOptions: {external: id => external.some(name => id === name || id.startsWith(name + '/'))}}})
      const code = readdirSync(join(work, 'out')).map(name => readFileSync(join(work, 'out', name), 'utf8')).join('')
      expect(code).not.toMatch(/preclip|postclip|Math\./)
      console.log('projectionNames alone (Vite, gzip B)', gzip(code), 'the data as JSON', data)
    } finally {rmSync(work, {recursive: true, force: true})}
  }, 30000)
})

describe('fitZoom', () => {
  registerExtendedProjections()
  const log2 = Math.log2
  test('the core five, from their closed forms', () => {
    // Equirectangular: 2π by π at scale 1, unitWidth 2π, so 256 · 2^z by 128 · 2^z pixels.
    expect(fitZoom('equirectangular', {width: 1024, height: 512})).toBeCloseTo(2, 12)
    expect(fitZoom('equirectangular', {width: 1024, height: 300}, 10)).toBeCloseTo(log2(280 / 128), 12)
    // Mercator: the square band, 256 · 2^z on each side.
    expect(fitZoom('mercator', {width: 512, height: 512})).toBeCloseTo(1, 12)
    expect(fitZoom('mercator', {width: 512, height: 300}, 10)).toBeCloseTo(log2(280 / 256), 12)
    // Orthographic: a disc of radius 1 with unitWidth π, 512 · 2^z / π across.
    expect(fitZoom('orthographic', {width: 400, height: 500})).toBeCloseTo(log2(400 * Math.PI / 512), 12)
    // Equal Earth: half-width 2π / (√3 A1) at the equator, half-height l · (A1 + A2 l² + l⁶ (A3 + A4 l²)) at
    // l = asin(√3/2) = π/3; unitWidth 5.413259967393.
    const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796], l = Math.PI / 3
    const eeX = 2 * Math.PI / (Math.sqrt(3) * A1), eeY = l * (A1 + A2 * l * l + l ** 6 * (A3 + A4 * l * l)), eeWidth = 5.413259967393
    expect(fitZoom('equal-earth', {width: 1600, height: 600})).toBeCloseTo(log2(300 / eeY * eeWidth / 256), 9)
    expect(fitZoom('equal-earth', {width: 600, height: 1600})).toBeCloseTo(log2(300 / eeX * eeWidth / 256), 9)
    // Natural Earth: half-width π · 0.8707, half-height φ (1.007226 + φ² (0.015085 + φ⁴ (−0.044475 + 0.028874 φ² −
    // 0.005916 φ⁴))) at φ = π/2; unitWidth 5.471.
    const p = Math.PI / 2, p2 = p * p, p4 = p2 * p2
    const neX = Math.PI * .8707, neY = p * (1.007226 + p2 * (.015085 + p4 * (-.044475 + .028874 * p2 - .005916 * p4)))
    expect(fitZoom('natural-earth', {width: 1600, height: 600}, 4)).toBeCloseTo(log2(296 / neY * 5.471 / 256), 9)
    expect(fitZoom('natural-earth', {width: 600, height: 1600}, 4)).toBeCloseTo(log2(296 / neX * 5.471 / 256), 9)
  })
  test('the catalogue, from bounds', () => {
    // Mollweide: 4√2 by 2√2 at scale 1; bounds set the width, 256 · 2^z, so the height is 128 · 2^z.
    expect(fitZoom('mollweide', {width: 1000, height: 1000})).toBeCloseTo(log2(1000 / 256), 9)
    expect(fitZoom('mollweide', {width: 1000, height: 200})).toBeCloseTo(log2(200 / 128), 9)
    // The azimuthal equal-area disc: radius 2 (to the clip angle of 180° − 0.001°), as wide as it is high.
    expect(fitZoom('azimuthal-equal-area', {width: 800, height: 600}, 20)).toBeCloseTo(log2(560 / 256), 9)
    // Transverse Mercator: the square of a whole turn, as Mercator's.
    expect(fitZoom('transverse-mercator', {width: 700, height: 520}, 4)).toBeCloseTo(log2(512 / 256), 12)
  })
  test.each([...projectionCatalog.map(d => d.id)])('%s: d3 draws the whole world inside the viewport, touching it', id => {
    const viewport = {width: 1200, height: 700}, margin = 20
    const zoom = fitZoom(id, viewport, margin)
    expect(zoom).toBeGreaterThan(0)
    const [[x0, y0], [x1, y1]] = d3.geoPath(createProjection(id, {longitude: 0, latitude: 0, zoom}, viewport)).bounds({type: 'Sphere'})
    // How far the world reaches from the centre, as a share of the room each way: at most 1 everywhere, and 1 on the
    // farther side (to half a pixel: d3 samples the outline where bounds are measured whole degree by whole degree).
    const w = viewport.width / 2 - margin, h = viewport.height / 2 - margin, cx = viewport.width / 2, cy = viewport.height / 2
    const fill = Math.max((cx - x0) / w, (x1 - cx) / w, (cy - y0) / h, (y1 - cy) / h)
    expect(fill).toBeLessThanOrEqual(1 + 1e-9)
    expect(fill).toBeGreaterThan(1 - .5 / h)
  })
  test('refuses what it cannot fit', () => {
    expect(() => fitZoom('custom:nowhere', {width: 100, height: 100})).toThrow('Unknown projection custom:nowhere')
    expect(() => fitZoom('mercator', {width: 100, height: 100}, 50)).toThrow(RangeError)
    // In a process of its own: the registry is shared by every test file of this one.
    const source = `import {registerProjection, fitZoom} from ${JSON.stringify(join(root, 'src/core/projection.ts'))}
      import {geoEquirectangular} from 'd3-geo'
      registerProjection({id: 'custom:no-bounds', name: {en: 'x', zh: 'x'}, family: 'miscellaneous', properties: [], create: geoEquirectangular, camera: 'rotate', unitWidth: 2 * Math.PI})
      try {fitZoom('custom:no-bounds', {width: 100, height: 100})} catch (error) {console.log(error.message)}`
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-fit-')), file = join(work, 'case.mjs')
    try {
      writeFileSync(file, source)
      const run = Bun.spawnSync([process.execPath, file], {cwd: root})
      expect(run.stdout.toString().trim()).toBe('Projection custom:no-bounds gives no bounds to fit')
    } finally {rmSync(work, {recursive: true, force: true})}
  })
})

describe('the azimuthal maps written on geoProjection', () => {
  test.each([['azimuthal-equal-area', azimuthalEqualArea, d3.geoAzimuthalEqualArea], ['azimuthal-equidistant', azimuthalEquidistant, d3.geoAzimuthalEquidistant],
    ['stereographic', stereographic, d3.geoStereographic], ['gnomonic', gnomonic, d3.geoGnomonic]])('%s is d3-geo 3.1.2 to the bit', (_, own, theirs) => {
    for (const set of [(p: import("d3-geo").GeoProjection) => p, (p: import("d3-geo").GeoProjection) => p.rotate([40, -30, 10]).scale(333).translate([12, 34])]) {
      const a = set(own()), b = set(theirs())
      expect([a.scale(), a.clipAngle(), a.precision()]).toEqual([b.scale(), b.clipAngle(), b.precision()])
      for (let lon = -180; lon <= 180; lon += 7.5) for (let lat = -90; lat <= 90; lat += 7.5) {
        const pa = a([lon, lat]), pb = b([lon, lat])
        expect(pa).toEqual(pb)
        if (pa && pa.every(Number.isFinite)) expect(a.invert!(pa)).toEqual(b.invert!(pb!))
      }
      expect(d3.geoPath(a)({type: 'Sphere'})).toBe(d3.geoPath(b)({type: 'Sphere'}))
    }
  })
})

describe('/projections/<id>', () => {
  test('each module holds the definition of the catalogue and registers it', async () => {
    for (const [i, id] of extendedProjectionIds.entries()) {
      const entry = await import(`../../src/projections/by-id/${id}.ts`)
      expect(entry.definition).toBe(extendedProjections[i])
      entry.register(); entry.register()
      expect(registeredProjections()).toContain(id)
    }
    // Registered one by one, then all at once: the same definitions, so nothing throws.
    expect(() => registerExtendedProjections()).not.toThrow()
  })
  // Arda: loading the two azimuthal maps from /projections later kept 779 B gzip in its map chunk.
  test('loaded later under Vite, the two azimuthal maps leave none of their code in the importer', async () => {
    const [none, catalogue, byId] = await Promise.all(Object.values(variants).slice(0, 3).map(buildPage))
    const importer = (chunks: {text: string}[]) => sizes(chunks[0].text).gzip
    const added = {catalogue: importer(catalogue) - importer(none), byId: importer(byId) - importer(none)}
    // d3's scales of the two (124.75, 79.4188) and its azimuthal raw functions stay out of the importer.
    expect(byId[0].text).not.toMatch(/124\.75|79\.4188/)
    // What remains is registerProjection, an export and the two import() calls of the page (printed; 0.25.0, docs/nobudget-0250.md).
    console.log('added to the importer (gzip B)', JSON.stringify(added))
    expect(added.catalogue).toBeGreaterThan(500)
    expect(added.byId).toBeLessThan(added.catalogue)
    // The lazy chunks of both together are a fraction of the catalogue's.
    const lazyOf = (chunks: {text: string; file: string}[]) => chunks.filter(chunk => !['main.js', 'a.js', 'b.js', 'c.js'].includes(chunk.file)).reduce((sum: number, chunk) => sum + sizes(chunk.text).gzip, 0)
    expect(lazyOf(byId)).toBeLessThan(lazyOf(catalogue) / 4)
  }, 60000)
  // docs/entry-sizes.md: d3-geo is one module, so a lazy chunk's d3 functions sit in the first screen; d3-geo in a
  // chunk of its own moves them but keeps them on the first screen, a copy of d3-geo for the lazy modules takes them out.
  test('what d3-geo functions of a lazy /editor cost the first screen, and the two ways docs/entry-sizes.md weighs', async () => {
    const first = async (name: string) => split(await buildPage(variants[name as keyof typeof variants])).firstScreen.gzip
    const [none, editor, chunked, chunkedNone, copied] = await Promise.all(['no lazy import', '/editor VectorEditor', '/editor, d3-geo in manualChunks',
      'no lazy import, d3-geo in manualChunks', '/editor, a copy of d3-geo for lazy modules'].map(first))
    expect(editor - none).toBeGreaterThan(500)
    expect(chunked - chunkedNone).toBeGreaterThan(500)
    // 0.25.0 (docs/nobudget-0250.md): the copy takes them out again, measured against the lazy import without it (no byte ceiling).
    expect(copied).toBeLessThan(editor)
    console.log('first screen (gzip B)', JSON.stringify({none, editor, chunked, chunkedNone, copied}))
  }, 60000)
})
