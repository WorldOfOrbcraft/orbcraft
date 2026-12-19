import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {rolldown} from 'rolldown'
import {orbcraftModules} from '../../src/bundler'
import {CONTENT_PACK_FORMAT, ContentPackError, parseContentPack, parseContentPackAsync, validateContentPack, validateContentPackAsync} from '../../src/content'
import type {ContentPack} from '../../src/content/types'
import * as names from '../../src/core/projectionNames'
import * as catalog from '../../src/projections/catalog'
import {reach, readGraph} from '../../tools/audit/module-graph'

// 0.37.0, modularity and bundle weight (docs/releases.md): the catalogue's choices and the names are modules of their
// own, orbcraftModules() takes names and exact sets, and a content pack is read without the geometry kernel.

describe('the catalogue, one module per choice', () => {
  test('every choice keeps its name, family, properties and order; the list is the names in order', () => {
    expect(catalog.projectionChoices.map(choice => choice.id)).toEqual(names.projectionNames.map(name => name.id))
    for (const [index, choice] of catalog.projectionChoices.entries()) {
      const {id, name, family, properties} = names.projectionNames[index]
      expect({id: choice.id, name: choice.name, family: choice.family, properties: choice.properties}).toEqual({id, name, family, properties})
      expect(choice.group).toBe(catalog.projectionGroupOf(names.projectionNames[index]))
    }
    expect(catalog.projectionChoices.filter(choice => choice.core).map(choice => choice.id)).toEqual(['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'])
  })
  test('the constants are the objects of the tables', () => {
    expect(names.projectionNames[19]).toBe(names.mollweideName)
    expect(names.projectionLabels.mollweide).toBe(names.mollweideLabel)
    expect(catalog.projectionChoices).toContain(catalog.mollweideChoice)
    for (const file of ['src/core/names/mollweide.ts', 'src/projections/choices/mollweide.ts', 'src/projections/choice.ts', 'src/projections/groups.ts']) expect(existsSync(resolve(import.meta.dir, '../..', file))).toBe(true)
  })
  test('the choices reach neither the tables nor the list', () => {
    const graph = readGraph()
    const seen = reach(graph, 'src/projections/choices/mollweide.ts').seen
    expect(seen.has('src/core/projectionNames.ts')).toBe(false)
    expect(seen.has('src/projections/choices.ts')).toBe(false)
    expect(seen.has('src/projections/groups.ts')).toBe(false)
  })

  // A page as Vite 8 builds it: four choices on the route, a menu of every name or every choice in a later chunk.
  const pkgRoot = resolve(import.meta.dir, '../..')
  const built = existsSync(join(pkgRoot, 'dist/projections/choices/mollweide.js'))
  test.skipIf(!built)('a later menu of every name or choice leaves the route with the four it names', async () => {
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
    const at = (entry: string) => JSON.stringify(join(pkgRoot, pkg.exports[entry].import).replaceAll('\\', '/'))
    for (const menu of [`import {projectionNames} from ${at('.')}\nexport const menu = projectionNames.map(name => name.name.en)`,
      `import {projectionChoices, groupProjectionChoices} from ${at('./projections/catalog')}\nexport const menu = groupProjectionChoices(projectionChoices)`]) {
      mkdirSync(join(pkgRoot, '.local'), {recursive: true})
      const dir = mkdtempSync(join(pkgRoot, '.local', 'catalog-0370-'))
      try {
        writeFileSync(join(dir, 'menu.js'), menu)
        writeFileSync(join(dir, 'main.js'), `import {mollweideChoice, interruptedMollweideChoice, azimuthalEqualAreaChoice, stereographicChoice, loadProjectionChoice} from ${at('./projections/catalog')}
const offered = [mollweideChoice, interruptedMollweideChoice, azimuthalEqualAreaChoice, stereographicChoice]
export const load = id => loadProjectionChoice(offered, id)
export const later = () => import('./menu.js')`)
        const bundle = await rolldown({input: join(dir, 'main.js'), external: id => /^d3-/.test(id), onLog() {}})
        const {output} = await bundle.generate({format: 'es', minify: true})
        const chunks = new Map(output.flatMap(chunk => chunk.type === 'chunk' ? [[chunk.fileName, chunk] as const] : []))
        const first = new Set<string>(), stack = [[...chunks.values()].find(chunk => chunk.isEntry)!.fileName]
        while (stack.length) {const name = stack.pop()!; if (first.has(name) || !chunks.has(name)) continue; first.add(name); stack.push(...chunks.get(name)!.imports)}
        const code = [...first].map(name => chunks.get(name)!.code).join('\n')
        expect(code).toContain('Mollweide (interrupted)')
        for (const absent of ['Robinson', 'Winkel tripel', 'Equal-area', 'Azimuthal and globe']) expect(code).not.toContain(absent)
      } finally {rmSync(dir, {recursive: true, force: true})}
    }
  })
})

describe('orbcraftModules by name and as an exact set', () => {
  // A package as the build leaves it: an entry that imports and re-exports, a chain of re-exports, a star export.
  const root = mkdtempSync(join(tmpdir(), 'orbcraft-names-'))
  const write = (file: string, code: string) => {mkdirSync(join(root, file, '..'), {recursive: true}); writeFileSync(join(root, file), code)}
  write('package.json', JSON.stringify({name: '@dajiaohuang/orbcraft', exports: {'.': {import: './dist/index.js'}, './view': {import: './dist/view.js'}, './min': './dist/min.js'}}))
  write('dist/index.js', [
    'import { a as e } from "./core/a.js";',
    'import { geoPath as t } from "d3-geo";',
    'import n from "./core/default.js";',
    'export { b as bee } from "./core/re.js";',
    'export * from "./core/star.js";',
    'function local() { return e }',
    'export { e as alpha, local, t as geoPath, n as fallback };',
  ].join('\n'))
  write('dist/view.js', 'import { a as e } from "./core/a.js";\nexport { e as viewAlpha };\nexport const viewOwn = 1;')
  write('dist/min.js', 'import{c as x}from"./core/c.js";export{x as see};export*from"./core/star.js"')
  write('dist/core/a.js', 'import { b } from "./b.js";\nconst a = b;\nexport { a };')
  write('dist/core/b.js', 'export const b = 1;')
  write('dist/core/c.js', 'export const c = 2;')
  write('dist/core/re.js', 'export { b } from "./b.js";')
  write('dist/core/star.js', 'export function starred() {}\nexport class Shape {}')
  write('dist/core/default.js', 'export default 3;')
  const at = (file: string) => resolve(root, file).replace(/\\/g, '/')
  const names = (set: ReadonlySet<string>) => [...set].map(file => file.slice(at('dist').length + 1)).sort()

  test('a name stands for the file that defines it, through imports, re-exports and star exports', () => {
    expect(names(orbcraftModules({'.': ['alpha']}, {root, imports: false}).files)).toEqual(['core/a.js'])
    expect(names(orbcraftModules({'.': ['bee']}, {root, imports: false}).files)).toEqual(['core/b.js'])
    expect(names(orbcraftModules({'.': ['starred', 'Shape']}, {root, imports: false}).files)).toEqual(['core/star.js'])
    expect(names(orbcraftModules({'.': ['local', 'fallback']}, {root, imports: false}).files)).toEqual(['core/default.js', 'index.js'])
    expect(names(orbcraftModules({'./view': ['viewOwn', 'viewAlpha']}, {root, imports: false}).files)).toEqual(['core/a.js', 'view.js'])
    expect(names(orbcraftModules({'./min': ['see', 'starred']}, {root, imports: false}).files)).toEqual(['core/c.js', 'core/star.js'])
  })
  test('a name defined in another package adds no file; an unknown name or subpath is refused', () => {
    expect(names(orbcraftModules({'.': ['geoPath']}, {root}).files)).toEqual([])
    expect(() => orbcraftModules({'.': ['nope']}, {root})).toThrow(RangeError)
    expect(() => orbcraftModules({'./nope': true}, {root})).toThrow(RangeError)
  })
  test('true is the entry file; imports follow unless false; except takes closures out', () => {
    expect(names(orbcraftModules({'./view': true}, {root, imports: false}).files)).toEqual(['view.js'])
    expect(names(orbcraftModules({'./view': true}, {root}).files)).toEqual(['core/a.js', 'core/b.js', 'view.js'])
    expect(names(orbcraftModules({'.': ['alpha']}, {root}).files)).toEqual(['core/a.js', 'core/b.js'])
    expect(names(orbcraftModules(['./view'], {root, except: {'.': ['alpha']}}).files)).toEqual(['view.js'])
    expect(names(orbcraftModules(['./view'], {root, imports: false}).files)).toEqual(['view.js'])
  })

  // evo-neon's map route grouped five built files by a pattern; the names it imports select the same five or fewer.
  const built = resolve(import.meta.dir, '../../dist/adapters.js')
  test.skipIf(!existsSync(built))('the built library: evo-neon\'s map route by names, without the closures', () => {
    const route = orbcraftModules({'./adapters': true, '.': ['normalizeCamera', 'wrapLongitude', 'DEFAULT_ZOOM_LIMITS']}, {imports: false})
    expect([...route.files].map(file => file.replace(/^.*\/dist\//, '')).sort()).toEqual(['adapters.js', 'core/angles.js', 'core/projection.js', 'core/types.js'])
    expect(orbcraftModules(['./adapters', '.']).files.size).toBeGreaterThan(20)
    expect(route.test(resolve(import.meta.dir, '../../dist/core/projection.js'))).toBe(true)
    expect(route.test(resolve(import.meta.dir, '../../dist/core/frames.js'))).toBe(false)
  })
})

describe('a content pack read without the geometry kernel', () => {
  const square = (x: number, y: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]})
  const pack = (regions: {id: string; geometry: ReturnType<typeof square>}[]): ContentPack => ({
    format: CONTENT_PACK_FORMAT, id: 'p', version: '1', producer: 'test', generatedAt: '2026-12-19',
    sources: [{id: 's', title: 'Source'}],
    claims: [{id: 'c', subject: 'x', statement: {en: 'x'}, nature: 'editorial', confidence: 'medium', links: [{sourceId: 's', relation: 'supports'}]}],
    regionLayers: [{id: 'grid', title: {en: 'Grid'}, claims: ['c'], regions: regions.map(region => ({...region, name: {en: region.id}}))}],
  } as ContentPack)
  const overlapping = pack([{id: 'a', geometry: square(0, 0)}, {id: 'b', geometry: square(0.5, 0.5)}])
  const clean = pack([{id: 'a', geometry: square(0, 0)}, {id: 'b', geometry: square(1, 0)}])

  test('the same problems as validateContentPack, in the same order', async () => {
    const sync = validateContentPack(overlapping)
    expect(sync.some(problem => problem.message.startsWith('overlap'))).toBe(true)
    expect(await validateContentPackAsync(overlapping)).toEqual(sync)
    expect(await validateContentPackAsync(clean)).toEqual(validateContentPack(clean))
    expect(await validateContentPackAsync(overlapping, {topology: false})).toEqual(validateContentPack(overlapping, {topology: false}))
    expect(await validateContentPackAsync({...clean, regionLayers: undefined, claims: []})).toEqual(validateContentPack({...clean, regionLayers: undefined, claims: []}))
  })
  test('parseContentPackAsync resolves a valid pack and rejects as parseContentPack throws', async () => {
    expect(await parseContentPackAsync(JSON.stringify(clean))).toEqual(parseContentPack(JSON.stringify(clean)))
    expect(await parseContentPackAsync(clean)).toBe(clean)
    await expect(parseContentPackAsync(overlapping)).rejects.toBeInstanceOf(ContentPackError)
    await expect(parseContentPackAsync(null)).rejects.toBeInstanceOf(ContentPackError)
    await expect(parseContentPackAsync('{')).rejects.toBeInstanceOf(SyntaxError)
  })
  test('the async checks reach no native kernel by static imports; the sync ones reach its TypeScript port (0.41)', () => {
    const graph = readGraph()
    const native = (start: string) => [...reach(graph, start).seen].filter(path => path.startsWith('src/native/'))
    expect(native('src/content/packAsync.ts')).toEqual([])
    expect(native('src/content/pack.ts')).toContain('src/native/geometry.ts')
    expect(native('src/content/pack.ts').filter(path => path.endsWith('Binary.ts'))).toEqual([])
    expect(graph.get('src/content/packAsync.ts')!.lazy).toContain('src/content/regions.ts')
  })
})
