import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.19.0 lib-sitekit (docs/sitekit-0190.md): the new parts of ./site and ./bundler come only with what uses them.
// The map interaction check is not in runSmoke; the names-only rule (and ./content/model's text policy) is not in
// routeVercel or runSmoke; routePreload is not in the other plugins of ./bundler. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'node', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const MARKS = {interact: 'did not change the map', names: 'no build to read: the names-only rule', provenance: 'which a names-only pack does not carry', preload: 'orbcraft-route-preload'}

test('each new part comes only with what uses it', async () => {
  const sizes: Record<string, number> = {}
  for (const [entry, symbols, keeps] of [
    ['./site', ['runSmoke'], []], ['./site', ['routeVercel', 'lintVercelConfig'], []], ['./site', ['measureFirstScreen'], []],
    ['./site', ['mapInteraction'], ['interact']], ['./site', ['checkNamesOnly'], ['names', 'provenance']], ['./site', ['forbiddenFields'], []],
    // The built-in names-only checker is loaded by runSiteChecks (import() at run time; a bundler without splitting inlines it).
    ['./site', ['runSiteChecks'], ['names', 'provenance']],
    ['./bundler', ['routePreload'], ['preload']], ['./bundler', ['firstScreenGuard', 'precompressAssets', 'splitModules', 'copySharedChunks'], []],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const [part, mark] of Object.entries(MARKS)) expect(code.includes(mark), `${entry} ${symbols} ${part}`).toBe((keeps as readonly string[]).includes(part))
    sizes[`${entry} ${symbols.join(', ')}`] = gzipSync(code, {level: 9}).length
  }
  console.log('0.19.0 probes (gzip B, Node)', JSON.stringify(sizes))
})
