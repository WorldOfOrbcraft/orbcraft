import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.20.0 lib-tooling (docs/tooling-0200.md): the new parts come only with what uses them. The step runner is in
// mapInteraction, not in runSmoke or the perf budgets; the in-page timing only with measureInteractions; the stored
// binary plugin not in the other plugins of ./bundler; the configuration loader and the upload size not in the rules
// of ./site. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[], target: 'node' | 'browser') {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target, format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const MARKS = {steps: 'Unknown interaction step', timing: '__orbcraftTiming', stored: 'orbcraft-store-compressed', config: 'has no default export', upload: 'byFolder', fallback: 'gzipFallback needs'}

test('each new part comes only with what uses it', async () => {
  const sizes: Record<string, number> = {}
  for (const [entry, symbols, keeps, target = 'node'] of [
    ['./site', ['runSmoke'], []], ['./site', ['routeVercel', 'lintVercelConfig'], []], ['./site', ['checkPerfBudgets'], []], ['./site', ['measureSite'], []],
    ['./site', ['mapInteraction'], ['steps']], ['./site', ['loadSiteConfig'], ['config']], ['./site', ['uploadSize'], ['upload']],
    ['./bundler', ['storeCompressed'], ['stored']], ['./bundler', ['firstScreenGuard', 'splitModules', 'copySharedChunks', 'routePreload'], []],
    ['./bundler', ['vercelBrotliRoutes'], []], ['./bundler', ['precompressAssets'], ['fallback']],
    ['./perf/steps', ['runInteractionStep'], ['steps'], 'browser'], ['./perf/steps', ['measureInteractions'], ['steps', 'timing'], 'browser'],
    ['./data/bytes', ['fetchBytes'], [], 'browser'],
  ] as const) {
    const code = await bundle(entry, symbols, target)
    for (const [part, mark] of Object.entries(MARKS)) expect(code.includes(mark), `${entry} ${symbols} ${part}`).toBe((keeps as readonly string[]).includes(part))
    sizes[`${entry} ${symbols.join(', ')}`] = gzipSync(code, {level: 9}).length
  }
  console.log('0.20.0 probes (gzip B)', JSON.stringify(sizes))
})
