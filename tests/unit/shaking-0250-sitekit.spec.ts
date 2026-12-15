import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.25.0 lib-sitekit (docs/sitekit-0250.md): the stages of ./perf/steps come only with the imports that time things
// (measureStages, waitForStage, and the step timing whose `until` waits for one); medians and the step runners stay
// as they were. ./site and ./bundler are Node-only entries and are not bundled for browsers.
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
const STAGE = 'until names no condition'

test('stages come with measureStages, waitForStage and the step timing only', async () => {
  for (const symbols of [['median'], ['requireMedian'], ['DEFAULT_INTERACTIONS', 'runInteractionStep', 'interactionStepName']]) {
    expect(await bundle('./perf/steps', symbols)).not.toContain(STAGE)
  }
  for (const symbols of [['measureStages'], ['waitForStage'], ['measureInteractions'], ['timeInteraction']]) {
    expect(await bundle('./perf/steps', symbols)).toContain(STAGE)
  }
}, 60000)
