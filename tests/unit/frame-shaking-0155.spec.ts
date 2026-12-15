import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// The conic and transverse Mercator frames (docs/frames-more-0155.md) read their own bounds, so that their code comes
// into a bundle with the frame and not with the culling: an import of the culling that registers none of them bundles
// none of it. The package as a site's bundler meets it: dist, minified, d3 external.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)]
const overlays = join(root, pkg.exports['./overlays'].import)

async function bundle(symbols: string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-frames-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(overlays)}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: external.flatMap(name => [name, name + '/*'])})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// What only the frames' modules hold: the shape of each, as a string. (The region painter names `parallels` among the
// settings of a projection it compares, so that word is no mark.)
const conicCode = /"conic"|'conic'/, transverseCode = /"transverse"|'transverse'/

describe('the conic and transverse Mercator frames are bundled only with an import of them', () => {
  test.each([[['viewGeometry']], [['drawRegions']], [['createRegionPainter']], [['viewGeometry', 'setViewIdle', 'sliceIdle']]])('%p carries neither', async symbols => {
    const code = await bundle(symbols)
    expect(code).not.toMatch(conicCode)
    expect(code).not.toMatch(transverseCode)
  })
  test('each frame brings its own code, and only its own', async () => {
    const alone = await bundle(['viewGeometry']), conic = await bundle(['viewGeometry', 'conicConformalFrame']), transverse = await bundle(['viewGeometry', 'transverseMercatorFrame'])
    expect(conic).toMatch(conicCode)
    expect(conic).not.toMatch(transverseCode)
    expect(transverse).toMatch(transverseCode)
    expect(transverse).not.toMatch(conicCode)
    // 0.25.0 (docs/nobudget-0250.md): what each adds is printed, not bounded.
    const gzip = (text: string) => gzipSync(text, {level: 9}).length
    console.log('frames added to viewGeometry (gzip B)', JSON.stringify({conic: gzip(conic) - gzip(alone), transverse: gzip(transverse) - gzip(alone)}))
  })
})
