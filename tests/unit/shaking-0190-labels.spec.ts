import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.19.0 lib-labels (docs/labels-0190.md): the cache, the fallbacks and the visible-region poles are bundled only where
// they are imported; the layout, the region anchors and the graticule requests take none of them. Needs
// `bun run build:lib` (dist), as the other shaking tests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports['./labels'].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Text only the new modules hold.
const CACHE = '"sticky"', FALLBACK = 'shrinkOrShift: scales', VISIBLE = 'visibleRegionLabelCandidates: canvas'
const gzip = (code: string) => gzipSync(code, {level: 9}).length

test('/labels: the 0.19.0 modules come only with their own imports', async () => {
  const sizes: Record<string, number> = {}
  for (const [name, symbols, absent] of [
    ['layout', ['layoutLabels', 'gridLabelIndex'], [CACHE, FALLBACK, VISIBLE]],
    ['regions', ['layoutLabels', 'regionLabelAnchors', 'regionLabelCandidates'], [CACHE, FALLBACK, VISIBLE]],
    ['graticule', ['graticuleLabelRequests', 'graticuleRuns'], [CACHE, FALLBACK, VISIBLE]],
    ['cache', ['createLabelLayoutCache'], [FALLBACK, VISIBLE, 'graticuleLabelRequests: steps']],
    ['fallback', ['withFallbacks', 'shrinkOrShift', 'labelVariant'], [CACHE, VISIBLE, 'gridLabelIndex: cell']],
    ['visible', ['visibleRegionLabelCandidates'], [CACHE, FALLBACK, 'gridLabelIndex: cell']],
  ] as const) {
    const code = await bundle(symbols)
    for (const mark of absent) expect(code, `${name} has ${mark}`).not.toContain(mark)
    sizes[name] = gzip(code)
  }
  expect((await bundle(['createLabelLayoutCache']))).toContain(CACHE)
  expect((await bundle(['shrinkOrShift']))).toContain(FALLBACK)
  expect((await bundle(['visibleRegionLabelCandidates']))).toContain(VISIBLE)
  console.log(JSON.stringify({gzip: sizes}))
  expect(sizes.cache).toBeLessThan(5400)
  expect(sizes.fallback).toBeLessThan(1200)
  // 0.23.0 (docs/planar-0230.md): rings wound on the sphere (windPolygonForD3, polar regions) and the shared pole search: +~520 B.
  // 0.24.0: +~100 B for `offsets` (offsetLabelCandidates, docs/content-0240.md): 2,692 B measured.
  expect(sizes.visible).toBeLessThan(2750)
}, 120000)
