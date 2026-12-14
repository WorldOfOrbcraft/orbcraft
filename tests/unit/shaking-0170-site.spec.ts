import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.17.0 lib-sitekit (docs/sitekit-0170.md): ./site is an entry of its own, for Node. /bundler takes nothing of it,
// and a site that imports one function of ./site (routeVercel) takes neither the server, the smoke test nor the
// licensing record. Needs `bun run build:lib` (dist), as the other shaking tests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    const from = JSON.stringify(join(root, pkg.exports[entry].import))
    writeFileSync(file, symbols ? `export {${symbols.join(', ')}} from ${from}\n` : `export * from ${from}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'node', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Text that only each module of ./site holds.
const MARKS = {vercel: 'unbalanced parenthesis', serve: 'application/geo+json', smoke: 'phone-perf.mjs', licensing: 'licensingTemplate:', checks: 'runSiteChecks: no checker', ignore: 'is needed by the build but line'}

test('/bundler takes nothing of ./site', async () => {
  const code = await bundle('./bundler', null!)
  for (const mark of Object.values(MARKS)) expect(code, mark).not.toContain(mark)
})

test('one function of ./site brings only its module', async () => {
  const sizes: Record<string, number> = {}
  for (const [symbols, keeps] of [[['routeVercel', 'lintVercelConfig'], ['vercel']], [['parseIgnore', 'checkVercelIgnore'], ['ignore']], [['checkLicensing', 'licensingTemplate'], ['licensing']],
    [['serveVercel'], ['serve', 'vercel']], [['runSmoke'], ['smoke', 'serve', 'vercel']], [null, Object.keys(MARKS)]] as const) {
    const code = await bundle('./site', symbols!)
    for (const [module, mark] of Object.entries(MARKS)) expect(code.includes(mark), `${symbols} ${module}`).toBe((keeps as readonly string[]).includes(module))
    sizes[symbols?.join(', ') ?? '*'] = gzipSync(code, {level: 9}).length
  }
  console.log('./site probes (gzip B, Node)', JSON.stringify(sizes))
})
