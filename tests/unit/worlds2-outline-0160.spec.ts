import {expect, test} from 'bun:test'
import {fillContentOutline, outlineContentPack} from '../../src/content/outline.ts'
import {serializeContentPack, validateContentPack} from '../../src/content/index.ts'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md, #81): an outline may keep the datings of events and entities (disputed
// years side by side) without their claims, so that a chronicle's first view needs no chunk. Proof: with the option
// the datings are there, claims emptied, the outline valid and stable; without it, and for a pack without datings
// with it, the outline is byte for byte what it was; filling with the chunks brings the claims back.
const time = (older: number, younger: number) => ({older, younger, basis: 'fictional' as const})
function pack(datings = true) {
  return {
    format: 'orbcraft.content/v1' as const, id: 'chronicle', version: '2' as const, producer: 'w', generatedAt: '2026-12-12T00:00:00Z',
    timeAxis: {kind: 'fictional' as const, id: 'w', label: {en: 'W'}, era: {en: 'DR'}}, world: 'w',
    sources: [{id: 's1', title: 'First edition'}, {id: 's2', title: 'Second edition'}],
    claims: ['c1', 'c2', 'c3'].map(id => ({id, subject: 'w:event:e1', statement: {en: id}, nature: 'editorial' as const, confidence: 'medium' as const, links: [{sourceId: 's1', relation: 'supports' as const}]})),
    events: [
      {id: 'e1', ref: 'w:event:e1', kind: 'war' as const, title: {en: 'War of the Crown'}, time: time(1100, 1094), claims: ['c1'],
        ...(datings ? {datings: [{id: 'first', label: {en: 'First edition'}, time: time(1102, 1096), version: '1e' as const, claims: ['c2']}, {id: 'second', label: {en: 'Second edition'}, time: time(1100, 1094), version: '2e' as const, preferred: true, claims: ['c3']}]} : {})},
      {id: 'e2', ref: 'w:event:e2', kind: 'founding' as const, title: {en: 'Founding'}, time: time(1500, 1499), claims: []},
    ],
    entities: [{id: 'k', ref: 'w:entity:k', type: 'person' as const, name: {en: 'King'}, time: time(1120, 1060), claims: ['c1'],
      ...(datings ? {datings: [{id: 'alt', label: {en: 'Other reign'}, time: time(1118, 1061), claims: ['c2']}]} : {})}],
  }
}

test('datings stay, without claims, with the option', () => {
  const full = pack(), before = serializeContentPack(full)
  const outline = outlineContentPack(full, {datings: true})
  expect(serializeContentPack(full)).toBe(before)
  expect(outline.events![0].datings).toEqual([
    {id: 'first', label: {en: 'First edition'}, time: time(1102, 1096), version: '1e' as const, claims: []},
    {id: 'second', label: {en: 'Second edition'}, time: time(1100, 1094), version: '2e' as const, preferred: true, claims: []},
  ])
  expect(outline.entities![0].datings).toEqual([{id: 'alt', label: {en: 'Other reign'}, time: time(1118, 1061), claims: []}])
  expect('datings' in outline.events![1]).toBe(false)
  // Field order follows the item; the times are the pack's own objects.
  expect(Object.keys(outline.events![0])).toEqual(Object.keys(full.events[0]))
  expect(outline.events![0].datings![0].time).toBe((full.events[0] as NonNullable<import('../../src/content/types').ContentPack['events']>[number]).datings![0].time)
  expect(validateContentPack(JSON.parse(serializeContentPack(outline)))).toEqual([])
  expect(serializeContentPack(outlineContentPack(outline, {datings: true}))).toBe(serializeContentPack(outline))
  // The chunks bring the full items, claims and all.
  const filled = fillContentOutline(outline, [full])
  expect(filled.outlined).toBe(0)
  expect(filled.pack.events![0].datings![0].claims).toEqual(['c2'])
})

test('without the option, and for a pack without datings, the outline is what it was', () => {
  const full = pack()
  expect(serializeContentPack(outlineContentPack(full, {datings: false}))).toBe(serializeContentPack(outlineContentPack(full)))
  expect('datings' in outlineContentPack(full).events![0]).toBe(false)
  const plain = pack(false)
  expect(serializeContentPack(outlineContentPack(plain, {datings: true}))).toBe(serializeContentPack(outlineContentPack(plain)))
})
