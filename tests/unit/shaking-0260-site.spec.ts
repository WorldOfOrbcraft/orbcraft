import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.26.0 lib-site (docs/site-0260.md): what the new code adds comes only with the imports that use it. The labels of
// facetOptions and the field facets stay out of a bundle that builds or filters facets; the obliquity series stay out of
// the rest of ./geodesy; a year in a calendar without a template pays nothing but the default. Reads the built package
// (`bun run build:lib`).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': '"production"'}})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}

test('facetOptions brings its labels; searchFacetsOf, facetFilter and fieldFacet do not', async () => {
  const LABELS = 'Illustrative'
  for (const symbols of [['searchFacetsOf'], ['facetFilter', 'facetCounts'], ['fieldFacet'], ['searchFacetsOfItems', 'parseSearchFacets']]) {
    expect(await bundle('./content/search-facets', symbols)).not.toContain(LABELS)
  }
  expect(await bundle('./content/search-facets', ['facetOptions'])).toContain(LABELS)
}, 60000)

test('the obliquity series is its own entry, and the rest of ./geodesy does not carry it', async () => {
  expect(await bundle('./geodesy', ['polarCap'])).not.toContain('84381.406')
  expect(await bundle('./geodesy/obliquity', ['meanObliquity'])).toContain('84381.406')
  expect(await bundle('./geodesy/obliquity', ['ARCSECOND', 'equatorialToEcliptic'])).not.toContain('46.836769')
}, 60000)

test('source labels and year templates add nothing to a bundle that does not format them', async () => {
  expect(await bundle('./content/model', ['textPolicyProblems'])).not.toContain('Archive')
  const plain = await bundle('./content', ['formatInCalendar'])
  expect(plain).toContain('{year} {era}')
}, 60000)
