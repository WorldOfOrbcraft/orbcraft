import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// The diagnosis and the warning come into a bundle only where they are used: a production build (NODE_ENV production,
// as Vite, webpack and Next set it) of an import that does not name cullingState carries none of it. The package as a
// site's bundler meets it: dist, minified, d3 external.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)]
const overlays = join(root, pkg.exports['./overlays'].import)
async function bundle(symbols: string[], production: boolean) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-culling-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(overlays)}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: external.flatMap(name => [name, name + '/*']), define: {'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development')}})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const message = /view culling is off/, reasons = /own-stream/

describe('the diagnosis is bundled only where it is used', () => {
  test('the package keeps the test of NODE_ENV for the site\'s bundler', () => {
    const source = readFileSync(join(root, 'dist', 'overlays', 'viewGeometry.js'), 'utf8')
    expect(source).toMatch(/process\.env\.NODE_ENV/)
  })
  test.each([[['viewGeometry']], [['drawRegions']], [['createRegionPainter']], [['viewGeometry', 'setViewIdle', 'sliceIdle', 'planeFrameProjection']]])('%p in production carries neither the warning nor the reasons', async symbols => {
    const code = await bundle(symbols, true)
    expect(code).not.toMatch(message)
    expect(code).not.toMatch(reasons)
  })
  test('a development build of viewGeometry warns; cullingState brings the reasons in production too', async () => {
    expect(await bundle(['viewGeometry'], false)).toMatch(message)
    const asked = await bundle(['viewGeometry', 'cullingState'], true)
    expect(asked).toMatch(reasons)
    expect(asked).not.toMatch(message)
  })
})
