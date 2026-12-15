import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.27.0 lib-themes (docs/themes-0270.md): the five presets and the CSS reader are bundled only where they are imported.
// Each probe bundles named imports of the built package (d3 external) and looks for text only the new code carries.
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
// Text of each new piece: a colour only a preset carries, the names of the CSS variables, the colour scheme's listeners.
const PRESETS = '#a9c4d8', VARIABLES = '--oc-map-ocean', SCHEME = 'prefers-color-scheme'

test('the presets come with themeFor, not with the painters (0.27.0)', async () => {
  for (const [entry, symbols] of [['./overlays', ['drawRegions']], ['./overlays', ['createRegionPainter']], ['./overlays', ['drawPointBubbles']], ['./overlays', ['drawDispersals']], ['./themes', ['regionColors']], ['./themes', ['shade']], ['./themes', ['mergeTheme']]] as const) {
    const code = await bundle(entry, symbols)
    expect(code).not.toContain(PRESETS)
    expect(code).not.toContain(VARIABLES)
  }
  const themes = await bundle('./themes', ['themeFor'])
  expect(themes).toContain(PRESETS)
  // Reading the scheme and the stylesheet is its own piece.
  expect(themes).not.toContain(VARIABLES)
  expect(await bundle('./themes', ['themeFromCss'])).toContain(VARIABLES)
  expect(await bundle('./themes', ['themeFromCss'])).not.toContain(PRESETS)
  expect(await bundle('./themes', ['watchColorScheme'])).toContain(SCHEME)
  expect(await bundle('./themes', ['themeFor'])).not.toContain(SCHEME)
})
