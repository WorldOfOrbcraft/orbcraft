#!/usr/bin/env bun
// Benchmarks of lib-model-0190 (docs/model-0190.md): placing from descriptions against rune-world-atlas's own
// scripts/placing.ts, evidence chunks against one evidence file, outlines with locators, place groups, the section
// layout and the nested layout against HEAD, two-ended relative spans and the checks of the new fields.
//
//   bun tools/perf/model-0190.ts [--head <checkout of HEAD>]
//
// Medians of interleaved rounds, milliseconds. With --head, the nested layout and outlines of that checkout's src run
// in the same rounds as this branch's.
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {makePack} from '../../tests/unit/content-tooling-fixture.ts'
import {placeAll, syntheticWorld, toDescribed} from '../../tests/unit/rune-world-placing.ts'
import {outlineContentPack, serializeContentPack} from '../../src/content/index.ts'
import {nestedLayout, nestingTree, sectionLayout} from '../../src/content/frames.ts'
import {modelProblems, placeGroups, placeStacks, resolveRelativeTimes} from '../../src/content/model.ts'
import {placeDescribed} from '../../src/content/placing.ts'
import {createEvidenceLoader, splitEvidence} from '../../src/content/evidenceChunks.ts'
import {median as statsMedian} from '../../src/perf/stats'

const headAt = process.argv.indexOf('--head')
const head = headAt > 0 ? resolve(process.argv[headAt + 1]) : undefined
const headFrames = head ? await import(pathToFileURL(join(head, 'src/content/frames.ts')).href) : undefined
const headContent = head ? await import(pathToFileURL(join(head, 'src/content/index.ts')).href) : undefined

const median = (values: number[]) => statsMedian(values) ?? 0
/** Interleaved rounds of several functions after warm-up; medians. */
function race(fns: (() => unknown)[],  rounds = 15, warm = 3) {
  const times = fns.map((): number[] => [])
  for (let r = 0; r < warm + rounds; r++) fns.forEach((fn, i: number) => {const t = performance.now(); fn(); if (r >= warm) times[i].push(performance.now() - t)})
  return times.map(t => +median(t).toFixed(3))
}
const row = (name: string, ms: number | string, note = '') => console.log(`${name.padEnd(72)} ${String(ms).padStart(16)}  ${note}`)

// 1. Placing: 30 × 30 regions, 25 places each (22,500 places), rune-world's algorithm and placeDescribed (rounded as it rounds).
{
  const {regions, places, unitKm} = syntheticWorld(30, 25)
  const described = toDescribed(places)
  const theirs = placeAll(places, regions, unitKm)
  const ours = placeDescribed(described, {regions, frame: {shape: 'plane' as const, unitM: 1000}, round: 2})
  let same = 0, pulled = 0
  for (const [id, t] of theirs) {const o = ours.places.get(id); if (o!.position[0] === t.position[0] && o!.position[1] === t.position[1] && o!.pulledIn === t.pulledIn && o!.level === t.level) same++; if (t.pulledIn) pulled++}
  row('placing: identical points (rune-world / placeDescribed)', `${same} / ${theirs.size}`, `${pulled} pulled in, ${ours.problems.length} problems`)
  const [a, b, c] = race([
    () => placeAll(places, regions, unitKm),
    () => placeDescribed(described, {regions, frame: {shape: 'plane' as const, unitM: 1000}, round: 2}),
    () => placeDescribed(described, {regions, frame: {shape: 'plane' as const, unitM: 1000}, round: 2, minSeparationM: 3000}),
  ], 9, 2)
  row('placing 22,500 places: rune-world placing.ts / placeDescribed', `${a} / ${b}`, 'notes in en and zh, placements, problems instead of throws')
  // rune-world's spot check is all pairs: on its own 22,500 places that is 253 million distance tests.
  const pts = [...theirs.values()].slice(0, 4000)
  const [pairs] = race([() => {let n = 0; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (Math.hypot(pts[i].position[0] - pts[j].position[0], pts[i].position[1] - pts[j].position[1]) < 3) n++; return n}], 5, 1)
  row('one-spot check: rune-world all pairs on 4,000 places / grid, 22,500 places', `${pairs} / ${+(c - b).toFixed(3)}`)
  const sphere = placeDescribed(described.map(d => d.where.kind === 'beside' && d.where.distanceM !== undefined ? {...d, where: {...d.where, distanceM: d.where.distanceM * 10}} : d),
    {regions: regions.map(r => ({...r, geometry: {type: 'Polygon' as const, coordinates: r.geometry.coordinates.map(ring => ring.map(([x, y]) => [x / 20 - 75, y / 20 - 75]))}})), frame: {shape: 'sphere' as const, radiusM: 6371008.8}})
  const [s] = race([() => placeDescribed(described, {regions: regions.map(r => ({...r, geometry: {type: 'Polygon' as const, coordinates: r.geometry.coordinates.map(ring => ring.map(([x, y]) => [x / 20 - 75, y / 20 - 75]))}})), frame: {shape: 'sphere' as const, radiusM: 6371008.8}})], 5, 1)
  row('placing 22,500 places on a sphere (great circles, R explicit)', s, `${sphere.problems.length} problems`)
}

// 2. Evidence: makePack 5,000 entities (about 18,000 claims).
{
  const pack = makePack({entities: 5000})
  const whole = serializeContentPack({...pack, entities: [], events: [], relations: [], regionLayers: [], regionAssignments: [], dispersals: [], trees: []})
  const {chunks, manifest} = await splitEvidence(pack, {subjects: true})
  const bytes = manifest.chunks.reduce((s, c) => s + c.bytes, 0)
  row('evidence: claims / chunks / largest chunk bytes', `${pack.claims.length} / ${manifest.chunks.length} / ${Math.max(...manifest.chunks.map(c => c.bytes))}`, `all chunks ${bytes} B, one evidence file ${whole.length} B, manifest ${JSON.stringify(manifest).length} B`)
  const ids = pack.claims.filter((_, i) => i % 997 === 0).map(c => c.id)
  let fetchedBytes = 0
  const loader = createEvidenceLoader(manifest, async entry => {fetchedBytes += entry.bytes; return chunks.get(entry.id)!})
  await loader.claims(ids.slice(0, 3))
  row('evidence: bytes fetched for 3 claims / one evidence file', `${fetchedBytes} / ${whole.length}`)
  const times = []
  for (let r = 0; r < 9; r++) {const t = performance.now(); await splitEvidence(pack); times.push(performance.now() - t)}
  row('splitEvidence, 18k claims (hash scheme, digests included)', +median(times).toFixed(3))
  const parse = race([() => JSON.parse(whole), () => {for (const c of chunks.values()) if (c.id.endsWith('-0')) JSON.parse(serializeContentPack(c))}], 9, 2)
  row('parse: one evidence file / one chunk (serialize + parse)', `${parse[0]} / ${parse[1]}`)
}

// 3. Outlines with locators; packs without the new fields against HEAD.
{
  const pack = makePack({entities: 5000})
  const located = {...pack, claims: pack.claims.map((c, i) => i % 2 ? c : {...c, links: c.links.map(l => ({...l, locator: {kind: 'book' as const, page: String(i % 300)}}))})}
  const fns = [() => outlineContentPack(pack), () => outlineContentPack(located, {locators: true})]
  if (headContent) fns.push(() => headContent.outlineContentPack(pack))
  const [plain, withLocators, headPlain] = race(fns, 15, 3)
  row('outlineContentPack 5,000 entities: branch / HEAD (no new fields)', `${plain} / ${headPlain ?? '-'}`)
  row('outlineContentPack {locators: true}, 9,000 located claims', withLocators)
  if (headContent) row('outline of a pack without new fields: identical to HEAD', String(JSON.stringify(outlineContentPack(pack)) === JSON.stringify(headContent.outlineContentPack(pack))))
  const cited = {...pack, entities: pack.entities.map((e, i) => ({...e, cites: [{source: `s${i % 100}`, locator: {kind: 'page' as const, title: e.id}}]}))}
  const [checks] = race([() => modelProblems(cited)], 15, 3)
  row('modelProblems, 5,000 entities with cites', checks)
}

// 4. Place groups: 5,000 entities, 6,000 places, 1 in 10 stacked; rune-world merges placeStacks with the other places.
{
  const entities = Array.from({length: 5000}, (_, i) => ({id: `e${i}`, ref: `w:e:${i}`, type: 'city' as const, name: {en: `E${i}`}, claims: [],
    places: [{kind: 'place' as const, position: [i % 100, Math.floor(i / 100) % 50] as [number, number], ...(i % 10 === 0 ? {level: {index: 1}} : {})}, ...(i % 5 === 0 ? [{kind: 'place' as const, position: [i, i] as [number, number]}] : [])]}))
  const siteMerge = () => {
    const stacks = placeStacks(entities), inStack = new Set()
    for (const s of stacks) for (const p of s.places) inStack.add(p.place)
    const out = [...stacks]
    for (const entity of entities) entity.places.forEach((place, index) => {if (!inStack.has(place)) out.push({frame: 'frame' in place ? String(place.frame) : undefined, position: place.position, places: [{entity, place, index}]})})
    return out
  }
  const [a, b] = race([siteMerge, () => placeGroups(entities)], 21, 3)
  row('groups by position: placeStacks + site merge / placeGroups', `${a} / ${b}`, `${placeGroups(entities).length} groups`)
}

// 5. Layouts: 20,000 nodes.
{
  const items = Array.from({length: 20000}, (_, i) => ({id: `n${i}`, parent: i ? `n${Math.floor((i - 1) / 4)}` : undefined, relation: ['above', 'below', 'inside', undefined][i % 4]}))
  const roots = nestingTree(items, n => n.id, n => n.parent)
  const fns = [() => nestedLayout(roots, {size: [1000, 1000]}), () => sectionLayout(roots, {size: [1000, 1000], side: n => n.item.relation})]
  if (headFrames) fns.push(() => headFrames.nestedLayout(roots, {size: [1000, 1000]}))
  const [boxes, section, headBoxes] = race(fns, 15, 3)
  row('nestedLayout boxes 20,000 nodes: branch / HEAD', `${boxes} / ${headBoxes ?? '-'}`)
  row('sectionLayout 20,000 nodes (above, below, inside)', section)
}

// 6. Two-ended spans: a chain of 5,000 ages, each from the end of the previous to an anchor event.
{
  const events = [{id: 'zero', ref: 't:event:zero', kind: 'event' as const, title: {en: 'Zero'}, time: {older: 10000, younger: 10000, basis: 'fictional' as const}, claims: []}]
  const entities = Array.from({length: 5000}, (_, i) => ({id: `a${i}`, ref: `t:age:${i}`, type: 'age' as const, name: {en: `Age ${i}`}, claims: [], time: {older: 0, younger: 0, basis: 'fictional' as const,
    relativeOlder: {anchor: i ? `t:age:${i - 1}` : 't:event:zero', direction: 'after' as const, amount: 1, approx: 'exact' as const},
    relativeYounger: {anchor: 't:event:zero', direction: 'after' as const, amount: 2 + i, approx: 'about' as const, tolerance: 0.5}}}))
  const pack = {format: 'orbcraft.content/v1' as const, id: 't', version: '1' as const, producer: 't', generatedAt: '2026-12-11T00:00:00Z', sources: [], claims: [], events, entities}
  const resolved = resolveRelativeTimes(pack).pack
  const [a, b] = race([() => resolveRelativeTimes(pack), () => resolveRelativeTimes(resolved)], 15, 3)
  row('resolveRelativeTimes, 5,000 two-ended spans (chained) / already resolved', `${a} / ${b}`)
}
