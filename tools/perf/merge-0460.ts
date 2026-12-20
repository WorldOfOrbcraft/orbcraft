// 0.46: mergeContentPacks, the hottest library function of the library suite's profile (its item loop and `sameJson`),
// against a baseline copy of src/content/pack.ts, on the three uses the suite times: a pack merged with a parsed copy of
// itself, a 10000-entity pack split into chunks and merged back, and an outline filled from its chunks. Both versions
// see the same inputs in alternating rounds; every result is compared with the baseline's (JSON text and conflicts).
//
//   bun tools/perf/merge-0460.ts [--baseline path/to/pack.ts] [--rounds 7]
//
// Without --baseline the current source is timed alone.
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {performance} from 'node:perf_hooks'
import {median} from '../../src/perf/stats'
import {mergeContentPacks} from '../../src/content/pack'
import {splitContentPack} from '../../src/content/split'
import {outlineContentPack} from '../../src/content/outline'
import {syntheticPack} from './content-fixtures'
import {makePack} from '../../tests/unit/content-tooling-fixture'
import type {ContentPack} from '../../src/content/types'

const args = process.argv.slice(2)
const option = (name: string) => args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined
const rounds = Number(option('rounds') ?? 7)
const baselinePath = option('baseline')
type Merge = typeof mergeContentPacks
const versions: [string, Merge][] = [['now', mergeContentPacks]]
if (baselinePath) versions.unshift(['baseline', (await import(pathToFileURL(resolve(baselinePath)).href)).mergeContentPacks])

const synthetic = syntheticPack(), copy = JSON.parse(JSON.stringify(synthetic)) as ContentPack
const tooling = makePack({entities: 10000, seed: 2, bodyWords: 20})
const chunkOf = (item: {kind: string; value: unknown}) => item.kind === 'entity' ? (item.value as {type: string}).type : item.kind === 'event' ? 'events' : undefined
const chunks = [...splitContentPack(tooling, {chunkOf}).values()]
const outline = outlineContentPack(tooling)
const allChunks = [...splitContentPack(tooling, {chunkOf: item => item.kind === 'entity' ? (item.value as {type: string}).type : item.kind}).values()]
const cases: [string, (merge: Merge) => unknown][] = [
  ['merge with a parsed copy (20000 claims)', merge => merge('merged', [synthetic, copy], '2026-12-08T00:00:00Z')],
  ['merge the chunks of a 10000-entity pack', merge => merge('m', chunks, 'fixed')],
  // What fillContentOutline merges: a header without items, then every chunk.
  ['merge every chunk behind an outline header', merge => merge(outline.id, [{format: outline.format, id: outline.id, version: outline.version, producer: outline.producer, generatedAt: outline.generatedAt, sources: [], claims: []}, ...allChunks], 'fixed')],
]
const text = (value: unknown) => JSON.stringify(value)
for (const [name, run] of cases) {
  const times = new Map<string, number[]>(versions.map(([v]) => [v, []]))
  let expected: string | undefined
  for (let round = 0; round < rounds + 1; round++) for (const [version, merge] of round % 2 ? versions : [...versions].reverse()) {
    const start = performance.now()
    const result = run(merge)
    const ms = performance.now() - start
    if (round) times.get(version)!.push(ms)
    const out = text(result)
    if (expected === undefined) expected = out
    else if (out !== expected) throw Error(`${name}: ${version} differs`)
  }
  console.log(`| ${name} (${(JSON.parse(expected!) as {conflicts: string[]}).conflicts.length} conflicts) | ${versions.map(([v]) => median(times.get(v)!)!.toFixed(2)).join(' | ')} |`)
}
