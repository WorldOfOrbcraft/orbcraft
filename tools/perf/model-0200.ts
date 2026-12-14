#!/usr/bin/env bun
// Benchmarks of lib-model-0200 (docs/model-0200.md): open far ends of relative times, placement precision in the
// checks and the audit, placing in a relative frame, pointer/source/precision facets, shared evidence sources against
// inline ones (0.19.0), TimeText of two-ended spans, and the slots of a year against toril-atlas's adapter.
//
//   bun tools/perf/model-0200.ts [--head <checkout of HEAD>]
//
// Medians of interleaved rounds, milliseconds. With --head, the checks, resolver and facets of that checkout's src run
// in the same rounds as this branch's, on the same packs (without the new fields, which HEAD does not know).
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {makePack} from '../../tests/unit/content-tooling-fixture.ts'
import {serializeContentPack} from '../../src/content/index.ts'
import {fictionalTimeSystem} from '../../src/content/calendar.ts'
import {createDayCalendar, yearSlots} from '../../src/content/days.ts'
import {modelProblems, modelRules, resolveRelativeTimes} from '../../src/content/model.ts'
import {placeDescribed} from '../../src/content/placing.ts'
import {PROVENANCE_FACETS, citesFacet, precisionFacet, searchFacetsOf, sourceFacet} from '../../src/content/searchFacets.ts'
import {createEvidenceLoader, splitEvidence} from '../../src/content/evidenceChunks.ts'
import {TimeText} from '../../src/react/model/index.ts'
import {median as statsMedian} from '../../src/perf/stats'

const headAt = process.argv.indexOf('--head')
const head = headAt > 0 ? resolve(process.argv[headAt + 1]) : undefined
const headModel = head ? await import(pathToFileURL(join(head, 'src/content/model.ts')).href) : undefined
const headFacets = head ? await import(pathToFileURL(join(head, 'src/content/searchFacets.ts')).href) : undefined

const median = (values: number[]) => statsMedian(values) ?? 0
function race(fns: (() => unknown)[],  rounds = 15, warm = 3) {
  const times = fns.map((): number[] => [])
  for (let r = 0; r < warm + rounds; r++) fns.forEach((fn, i: number) => {const t = performance.now(); fn(); if (r >= warm) times[i].push(performance.now() - t)})
  return times.map(t => +median(t).toFixed(3))
}
const row = (name: string, ms: number | string, note = '') => console.log(`${name.padEnd(78)} ${String(ms).padStart(18)}  ${note}`)
const base = (extra: Partial<import('../../src/content/types').ContentPack>): import('../../src/content/types').ContentPack => ({format: 'orbcraft.content/v1', id: 'b', version: '1' as const, producer: 'b', generatedAt: '2026-12-11T00:00:00Z', sources: [], claims: [], entities: [], ...extra});

// 1. Relative times: 5,000 events chained, each about N years before the previous one, with or without an open far end.
{
  const chain = (openFar: boolean) => base({events: Array.from({length: 5000}, (_, i) => ({id: `e${i}`, ref: `b:event:${i}`, kind: 'founding' as const, title: {en: `E${i}`}, claims: [],
    time: i ? {older: 0, younger: 0, basis: 'fictional' as const, relative: {anchor: `b:event:${i - 1}`, direction: 'before' as const, amount: 100, approx: 'about' as const, tolerance: 5, ...(openFar ? {openFar: true} : {})}} : {older: 0, younger: 0, basis: 'fictional' as const}}))})
  const plain = chain(false), open = chain(true)
  const fns = [() => resolveRelativeTimes(plain), () => resolveRelativeTimes(open)]
  if (headModel) fns.push(() => headModel.resolveRelativeTimes(plain))
  const [a, b, c] = race(fns)
  row('resolveRelativeTimes 5,000 chained: plain / openFar' + (head ? ' / HEAD plain' : ''), [a, b, c].filter(x => x !== undefined).join(' / '))
}

// 2. Checks and audit totals: 5,000 entities placed with a precision.
{
  const placed = (precision: boolean) => base({
    frames: [{id: 'earth', label: {en: 'Earth'}, shape: 'sphere' as const, radiusM: 6371008.8, nature: 'measured' as const}],
    entities: Array.from({length: 5000}, (_, i) => ({id: `p${i}`, ref: `b:place:${i}`, type: 'place' as const, name: {en: `P${i}`}, claims: [],
      places: [{kind: 'place' as const, position: [i % 360 - 180, (i % 170) - 85] as [number, number], frame: 'earth' as const, placement: {basis: 'inferred' as const, ...(precision ? {precision: ['site', 'city', 'country'][i % 3]} : {})}}]})),
  })
  const without = placed(false), withP = placed(true)
  const totals = modelRules.find(r => r.code === 'unverified-placement')!.totals
  const fns = [() => modelProblems(without), () => modelProblems(withP), () => totals!(withP, {})]
  if (headModel) fns.push(() => headModel.modelProblems(without))
  const [a, b, c, d] = race(fns)
  row('modelProblems 5,000 placed: no precision / with precision' + (head ? ' / HEAD' : ''), [a, b, d].filter(x => x !== undefined).join(' / '), `audit totals with precision ${c} ms`)
}

// 3. Placing in a relative frame: 150 × 150 places, each toward a compass point of the one before.
{
  const n = 22_500
  const items: {id: string; where: {kind: 'at'; position: [number, number]} | {kind: 'toward'; of: string; bearing: string}}[] = [{id: 'p0', where: {kind: 'at' as const, position: [0, 0] as [number, number]}}]
  for (let i = 1; i < n; i++) items.push({id: `p${i}`, where: i % 150 ? {kind: 'toward' as const, of: `p${i - 1}`, bearing: 'e'} : {kind: 'toward' as const, of: `p${i - 150}`, bearing: 'n'}})
  const beside = items.map(it => it.where.kind === 'toward' ? {...it, where: {kind: 'beside' as const, of: it.where.of, bearing: it.where.bearing, distanceM: 1000}} : it)
  const [a, b] = race([
    () => placeDescribed(items, {regions: [], frame: {shape: 'relative' as const}}),
    () => placeDescribed(beside, {regions: [], frame: {shape: 'plane' as const, unitM: 1000}}),
  ], 9, 2)
  const out = placeDescribed(items, {regions: [], frame: {shape: 'relative' as const}})
  row('placing 22,500: toward in a relative frame / beside in a plane frame', `${a} / ${b}`, `${out.problems.length} problems, last ${out.places.get(`p${n - 1}`)!.position}`)
}

// 4. Facets on makePack 5,000 with pointers and precisions.
{
  const pack = makePack({entities: 5000})
  const sources = pack.sources.map(s => s.id)
  pack.entities.forEach((e, i) => {
    if (i % 2) e.cites = [{source: sources[i % sources.length]}]
    for (const p of e.places ?? []) if (i % 3 === 0) p.placement = {basis: 'inferred' as const, precision: 'city' as const}
  })
  const fns = [() => searchFacetsOf(pack), () => searchFacetsOf(pack, [citesFacet]), () => searchFacetsOf(pack, [sourceFacet]), () => searchFacetsOf(pack, [precisionFacet]), () => searchFacetsOf(pack, [...PROVENANCE_FACETS, citesFacet, sourceFacet, precisionFacet])]
  if (headFacets) fns.push(() => headFacets.searchFacetsOf(pack))
  const t = race(fns, 9, 2)
  const all = searchFacetsOf(pack, [...PROVENANCE_FACETS, citesFacet, sourceFacet, precisionFacet])
  row('facets 5,000 entities: provenance / cites / source / precision / all' + (head ? ' / HEAD provenance' : ''), t.join(' / '), `${JSON.stringify(all).length} B JSON with all`)
}

// 5. Evidence: inline sources (0.19.0) against shared ones, on makePack 5,000.
{
  const pack = makePack({entities: 5000})
  const whole = new TextEncoder().encode(serializeContentPack({...pack, entities: [], events: [], relations: [], dispersals: [], regionLayers: [], trees: []}))
  const inline = await splitEvidence(pack)
  const shared = await splitEvidence(pack, {sources: 'shared'})
  const total = (m: import('../../src/content/evidenceChunks').EvidenceManifest) => m.chunks.reduce((n: number, c) => n + c.bytes, 0) + (m.sources?.bytes ?? 0)
  row('evidence bytes: inline chunks / shared chunks + sources / one file', `${total(inline.manifest)} / ${total(shared.manifest)} / ${whole.length}`,
    `+${(100 * (total(inline.manifest) / whole.length - 1)).toFixed(1)} % / +${(100 * (total(shared.manifest) / whole.length - 1)).toFixed(1)} %; sources chunk ${shared.manifest.sources!.bytes} B`)
  for (const [name, split] of [['inline', inline], ['shared', shared]] as const) {
    let bytes = 0
    const loader = createEvidenceLoader(split.manifest, async entry => {bytes += entry.bytes; return split.chunks.get(entry.id)!})
    await loader.claims(['c1', 'c2', 'c3'])
    const first = bytes
    await loader.claims(['c4000', 'c9000'])
    row(`evidence fetched (${name}): 3 claims, then 2 more`, `${first} / ${bytes}`)
  }
  const times: [string, number][] = []
  for (let r = 0; r < 5; r++) for (const mode of ['inline', 'shared'] as const) {const t = performance.now(); await splitEvidence(pack, {sources: mode}); times.push([mode, performance.now() - t])}
  row('splitEvidence (with SHA-256): inline / shared', `${median(times.filter(t => t[0] === 'inline').map(t => t[1])).toFixed(2)} / ${median(times.filter(t => t[0] === 'shared').map(t => t[1])).toFixed(2)}`)
}

// 6. TimeText: 1,000 two-ended spans rendered to static markup.
{
  const system = fictionalTimeSystem('d', {en: 'Years'}, {id: 'y', label: {en: 'Y'}, era: {en: 'Y'}, epochOffset: 0})
  const times = Array.from({length: 1000}, (_, i) => ({older: 500 + i, younger: 100, basis: 'fictional' as const,
    relativeOlder: {anchor: 'b:event:fall', direction: 'after' as const, amount: 500 + i, approx: 'exact' as const}, relativeYounger: {anchor: {value: 0}, direction: 'before' as const, amount: 100, approx: 'about' as const}}))
  const plain = times.map(t => ({older: t.older, younger: t.younger, basis: 'fictional' as const}))
  const [a, b] = race([
    () => renderToStaticMarkup(h('div', null, plain.map((time, i) => h(TimeText, {key: i, time, system})))),
    () => renderToStaticMarkup(h('div', null, times.map((time, i) => h(TimeText, {key: i, time, system, anchorName: () => 'the Fall'})))),
  ], 9, 2)
  row('TimeText 1,000: plain intervals / two-ended spans', `${a} / ${b}`)
}

// 7. The slots of a year: toril-atlas's adapter (slotDays + dayNumber per slot) against yearSlots, 10,000 years.
{
  const harptos = createDayCalendar({id: 'harptos', leap: [{every: 4, leap: true}], week: {length: 10, reset: 'slot'},
    slots: ['hammer', 'midwinter', 'alturiak', 'ches', 'tarsakh', 'greengrass', 'mirtul', 'kythorn', 'flamerule', 'midsummer', 'shieldmeet', 'eleasis', 'eleint', 'highharvestide', 'marpenoth', 'uktar', 'moonfest', 'nightal']
      .map(id => ['midwinter', 'greengrass', 'midsummer', 'highharvestide', 'moonfest'].includes(id) ? {id, days: 1, intercalary: true} : id === 'shieldmeet' ? {id, days: 0, leapDays: 1, intercalary: true} : {id, days: 30})})
  const theirs = (year: number) => {
    const start = harptos.yearStart(year)
    return harptos.definition.slots.flatMap((slot, i) => harptos.slotDays(year, i) ? [{id: slot.id, day: harptos.dayNumber({year, slot: i, day: 1}) - start + 1, days: harptos.slotDays(year, i)}] : [])
  }
  let same = 0
  for (let y = 1300; y < 1500; y++) {const a = theirs(y), b = yearSlots(harptos, y); if (a.length === b.length && a.every((s, i) => s.id === b[i].id && s.day === b[i].dayOfYear && s.days === b[i].days)) same++}
  const [a, b] = race([() => {for (let y = 0; y < 10_000; y++) theirs(y)}, () => {for (let y = 0; y < 10_000; y++) yearSlots(harptos, y)}], 9, 2)
  row('slots of 10,000 years: toril adapter / yearSlots', `${a} / ${b}`, `${same} / 200 years identical`)
}
