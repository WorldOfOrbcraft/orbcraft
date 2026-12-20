// Benchmark of pack differences and three-way merges on a synthetic pack of 10,000 entities (0.49).
//
//   bun tools/packs/bench-diff.ts [--entities 10000] [--runs 7] [--json]
//
// The pack is the deterministic fixture of the content-tooling tests (entities, ~5 claims each, relations, events,
// dispersals, a lineage tree, region layers). Each case is timed `runs` times after one warm-up; the median and the
// fastest are reported with what the case returned, so a faster run that does less shows. Nothing is written.
import {makePack, rng} from '../../tests/unit/content-tooling-fixture'
import {applyPackDiff, diffContentPacks, mergeContentPacks3} from '../../src/content/packDiff'
import {serializeContentPack, validateContentPack} from '../../src/content/pack'
import {createPackSession, setLabel, setTime} from '../../src/editor/model'
import type {ContentPack} from '../../src/content/types'

const args = process.argv.slice(2)
const option = (name: string, fallback: number) => {const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : fallback}
const entities = option('--entities', 10_000), runs = option('--runs', 7), asJson = args.includes('--json')

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
function mutate(input: ContentPack, seed: number, count: number): ContentPack {
  const r = rng(seed), out = clone(input), list = out.entities!
  for (let k = 0; k < count; k++) {
    const roll = r(), i = Math.floor(r() * list.length)
    if (roll < .4) list[i].name = {...list[i].name, en: list[i].name.en + ' II'}
    else if (roll < .55) delete list[i].summary
    else if (roll < .65) list.splice(i, 1)
    else if (roll < .8) list.splice(i, 0, {id: `n${seed}-${k}`, ref: `syn:entity:n${seed}-${k}`, type: 'place', name: {en: `New ${k}`}, claims: []})
    else if (roll < .9) out.relations![Math.floor(r() * out.relations!.length)].type = 'rival-of'
    else {const [moved] = list.splice(i, 1); list.splice(Math.floor(r() * list.length), 0, moved)}
  }
  return out
}

const base = makePack({entities, seed: 3}) as unknown as ContentPack
const text = serializeContentPack(base)
const parsed = (): ContentPack => JSON.parse(text)
const ours = mutate(base, 21, 200), theirs = mutate(base, 22, 200)
// Versions made by editing (sharing what they did not change), as an editor's session makes them.
const session = createPackSession(base), r = rng(4)
for (let k = 0; k < 200; k++) {
  const e = base.entities![Math.floor(r() * base.entities!.length)]
  session.apply(k % 4 ? setLabel(session.doc, {entity: e.ref}, `Edited ${k}`) : setTime(session.doc, {entity: e.ref}, {older: 10 + k, younger: k, basis: 'fictional'}))
}
const edited = session.doc
const other = createPackSession(base)
for (let k = 0; k < 200; k++) {const e = base.entities![(k * 37) % base.entities!.length]; other.apply(setLabel(other.doc, {entity: e.ref}, `Other ${k}`, 'zh'))}

interface Row {case: string; medianMs: number; minMs: number; result: string}
const rows: Row[] = []
function time(name: string, body: () => string) {
  body()
  const samples: number[] = []
  let result = ''
  for (let i = 0; i < runs; i++) {const t0 = performance.now(); result = body(); samples.push(performance.now() - t0)}
  samples.sort((a, b) => a - b)
  rows.push({case: name, medianMs: +samples[samples.length >> 1].toFixed(2), minMs: +samples[0].toFixed(2), result})
}

const copy = parsed(), oursDiff = diffContentPacks(base, ours)
time('parse (JSON.parse of the pack text)', () => `${parsed().entities!.length} entities`)
time('serializeContentPack', () => `${serializeContentPack(base).length} chars`)
time('validateContentPack (topology off)', () => `${validateContentPack(base, {topology: false}).length} problems`)
time('diff: equal, separately parsed', () => `${diffContentPacks(base, copy).ops.length} edits`)
time('diff: 200 random edits, separately parsed', () => {const d = diffContentPacks(base, ours); return `${d.ops.length} edits, ${d.items.length} items`})
time('diff: 200 session edits (shared structure)', () => {const d = diffContentPacks(base, edited); return `${d.ops.length} edits, ${d.items.length} items`})
time('apply the diff (verified)', () => `${applyPackDiff(base, oursDiff.ops).entities!.length} entities`)
time('merge3: 200 + 200 random edits, separately parsed', () => {const m = mergeContentPacks3(base, ours, theirs); return `${m.conflicts.length} conflicts`})
time('merge3: 200 + 200 session edits (shared structure)', () => {const m = mergeContentPacks3(base, edited, other.doc); return `${m.conflicts.length} conflicts`})
time('merge3: equal sides, separately parsed', () => {const m = mergeContentPacks3(base, copy, parsed()); return `${m.conflicts.length} conflicts`})

const info = {entities: base.entities!.length, claims: base.claims.length, relations: base.relations!.length, events: base.events!.length, bytes: text.length, runs, bun: Bun.version, platform: `${process.platform}-${process.arch}`}
if (asJson) console.log(JSON.stringify({info, rows}))
else {
  console.log(`pack: ${info.entities} entities, ${info.claims} claims, ${info.relations} relations, ${info.events} events, ${(info.bytes / 1e6).toFixed(1)} MB canonical JSON; ${runs} runs, Bun ${info.bun}, ${info.platform}`)
  console.log('| case | median ms | min ms | result |\n| --- | ---: | ---: | --- |')
  for (const row of rows) console.log(`| ${row.case} | ${row.medianMs} | ${row.minMs} | ${row.result} |`)
}
