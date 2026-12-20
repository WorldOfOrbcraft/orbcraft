import {describe, expect, test} from 'bun:test'
import {makePack, rng} from './content-tooling-fixture'
import {
  PACK_KEYS, applyDocOps, applyPackDiff, diffContentPacks, diffDocuments, formatMergeConflict, invertDocOps, itemOf, MERGE_REMOVE,
  mergeContentPacks3, mergeDocuments, PACK_ITEMS, sameDocValue,
} from '../../src/content/packDiff'
import {DocOpError, applyDocOp, getAt, insertOp, removeOp, setOp} from '../../src/content/docPath'
import {serializeContentPack, parseContentPack, validateContentPack} from '../../src/content/pack'
import type {ContentPack} from '../../src/content/types'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const pack = () => makePack({entities: 300, seed: 11}) as unknown as ContentPack

/** A random edit of a parsed copy: fields changed, items added, removed and moved. */
function mutate(input: ContentPack, seed: number, count = 40): ContentPack {
  const r = rng(seed), out = clone(input)
  const entities = out.entities!
  for (let k = 0; k < count; k++) {
    const roll = r()
    const i = Math.floor(r() * entities.length)
    if (roll < .3) entities[i].name = {...entities[i].name, en: entities[i].name.en + ' II'}
    else if (roll < .4) delete entities[i].summary
    else if (roll < .5) entities[i].places = [{kind: 'place', position: [r() * 10, r() * 10], frame: 'earth'}]
    else if (roll < .6) entities.splice(i, 1)
    else if (roll < .7) entities.splice(i, 0, {id: `new${seed}-${k}`, ref: `syn:entity:new${seed}-${k}`, type: 'place', name: {en: `New ${k}`}, claims: []})
    else if (roll < .8) {const [moved] = entities.splice(i, 1); entities.splice(Math.floor(r() * entities.length), 0, moved)}
    else if (roll < .9) out.relations![Math.floor(r() * out.relations!.length)].type = 'rival-of'
    else out.regionLayers![0].regions[Math.floor(r() * 16)].name.en += '*'
  }
  return out
}

describe('diffDocuments', () => {
  test('applying the difference gives the second document, its inverse the first', () => {
    const a = pack()
    for (let seed = 1; seed <= 12; seed++) {
      const b = mutate(a, seed)
      const ops = diffDocuments(a, b, {keys: PACK_KEYS})
      const made = applyDocOps(a, ops, {keys: PACK_KEYS})
      expect(serializeContentPack(made)).toBe(serializeContentPack(b))
      const back = applyDocOps(made, invertDocOps(ops), {keys: PACK_KEYS})
      expect(serializeContentPack(back)).toBe(serializeContentPack(a))
      // Through JSON (edits are data) too.
      expect(serializeContentPack(applyDocOps(a, JSON.parse(JSON.stringify(ops)), {keys: PACK_KEYS}))).toBe(serializeContentPack(b))
    }
  })
  test('no edits between equal documents, and the inputs are not changed', () => {
    const a = pack(), b = clone(a), text = JSON.stringify(a)
    expect(diffDocuments(a, b, {keys: PACK_KEYS})).toEqual([])
    const c = mutate(a, 3)
    applyDocOps(a, diffDocuments(a, c, {keys: PACK_KEYS}), {keys: PACK_KEYS})
    expect(JSON.stringify(a)).toBe(text)
  })
  test('field-level edits: one name change is one set of one string', () => {
    const a = pack(), b = clone(a)
    b.entities![5].name.en = 'Renamed'
    const ops = diffDocuments(a, b, {keys: PACK_KEYS})
    expect(ops).toEqual([{op: 'set', path: ['entities', a.entities![5].ref, 'name', 'en'], value: 'Renamed', prior: a.entities![5].name.en}])
  })
  test('a record moved to one end is one move', () => {
    const list = Array.from({length: 50}, (_, i) => ({id: `x${i}`, v: i}))
    const front = [list[49], ...list.slice(0, 49)], back = [...list.slice(1), list[0]]
    for (const target of [front, back]) {
      const ops = diffDocuments({list}, {list: target})
      expect(ops.length).toBe(1)
      expect(ops[0].op).toBe('move')
      expect(applyDocOps({list}, ops)).toEqual({list: target})
    }
    // A reversal moves all but one.
    const reversed = list.slice().reverse()
    const ops = diffDocuments({list}, {list: reversed})
    expect(ops.length).toBe(49)
    expect(applyDocOps({list}, ops)).toEqual({list: reversed})
  })
  test('arrays without distinct keys and typed arrays are replaced whole', () => {
    expect(diffDocuments({p: [1, 2, 3]}, {p: [1, 2, 4]})).toEqual([{op: 'set', path: ['p'], value: [1, 2, 4], prior: [1, 2, 3]}])
    const dup = [{id: 'a'}, {id: 'a'}]
    expect(diffDocuments({p: dup}, {p: [{id: 'a'}]})[0].path).toEqual(['p'])
    const t = new Float32Array([1, NaN, 3])
    expect(diffDocuments({t}, {t: new Float32Array([1, NaN, 3])})).toEqual([])
    expect(diffDocuments({t}, {t: new Float32Array([1, NaN, 4])}).length).toBe(1)
  })
  test('items: entity and field report', () => {
    const a = pack(), b = clone(a)
    b.entities![2].name.zh = '新名'
    b.regionLayers![0].regions[3].name.en = 'Zone X'
    b.entities!.push({id: 'zz', ref: 'syn:entity:zz', type: 'place', name: {en: 'Z'}, claims: []})
    b.title = {en: 'Retitled'}
    const diff = diffContentPacks(a, b)
    expect(diff.items).toContainEqual({collection: 'entities', key: a.entities![2].ref, change: 'changed', fields: ['name.zh']})
    expect(diff.items).toContainEqual({collection: 'regionLayers/L0/regions', key: 'g0-3', change: 'changed', fields: ['name.en']})
    expect(diff.items).toContainEqual({collection: 'entities', key: 'syn:entity:zz', change: 'added', fields: []})
    expect(diff.fields).toEqual(['title'])
    expect(itemOf(['regionLayers', 'L0', 'title', 'en'], PACK_ITEMS)).toEqual({collection: 'regionLayers', key: 'L0', field: 'title.en', depth: 2})
  })
})

describe('edits as data', () => {
  test('verify refuses an edit made for another state; unverified it applies', () => {
    const a = {list: [{id: 'a', v: 1}]}
    const op = setOp(a, ['list', 'a', 'v'], 2)
    const moved = applyDocOp(a, setOp(a, ['list', 'a', 'v'], 5))
    expect(() => applyDocOp(moved, op)).toThrow(DocOpError)
    expect(applyDocOp(moved, op, {verify: false}).list[0].v).toBe(2)
    expect(() => applyDocOp(a, {op: 'set', path: ['nope', 'x'], value: 1})).toThrow(/no such property/)
    expect(() => applyDocOp(a, insertOp(a, ['list'], {id: 'a', v: 9}))).toThrow(/already/)
  })
  test('structural sharing: what is not on the path is the same object', () => {
    const a = pack()
    const next = applyDocOp(a, setOp(a, ['entities', a.entities![0].ref, 'name', 'en'], 'X', PACK_KEYS), {keys: PACK_KEYS})
    expect(next.entities![1]).toBe(a.entities![1])
    expect(next.claims).toBe(a.claims)
    expect(next.entities![0]).not.toBe(a.entities![0])
    expect(next.entities![0].summary).toBe(a.entities![0].summary)
  })
  test('the key index stays right through inserts, removals, moves and key changes in one batch', () => {
    // Against a plain model of the array: random edit sequences on a keyed list of 40 records.
    for (let seed = 1; seed <= 30; seed++) {
      const r = rng(seed)
      let doc = {list: Array.from({length: 40}, (_, i) => ({id: `k${i}`, v: i}))}
      const ops = []
      let model = doc
      let next = 1000
      for (let k = 0; k < 60; k++) {
        const roll = r(), list = model.list
        let op
        if (roll < .25 && list.length) op = removeOp(model, ['list', list[Math.floor(r() * list.length)].id])
        else if (roll < .5) op = insertOp(model, ['list'], {id: `k${next++}`, v: k}, Math.floor(r() * (list.length + 1)))
        else if (roll < .7 && list.length > 1) {const i = Math.floor(r() * list.length); op = {op: 'move' as const, path: ['list', list[i].id], from: i, to: Math.floor(r() * list.length)}}
        else if (roll < .85 && list.length) op = setOp(model, ['list', list[Math.floor(r() * list.length)].id, 'id'], `k${next++}`)
        else if (list.length) op = setOp(model, ['list', list[Math.floor(r() * list.length)].id, 'v'], k)
        if (!op) continue
        model = applyDocOp(model, op)
        ops.push(op)
      }
      expect(applyDocOps(doc, ops)).toEqual(model)
      doc = model
    }
  })
  test('a set of a missing collection, and its inverse, leave no empty array', () => {
    const a = {id: 'x'} as {id: string; relations?: unknown[]}
    const op = insertOp(a, ['relations'], {id: 'r'})
    const b = applyDocOp(a, op)
    expect(b.relations).toEqual([{id: 'r'}])
    expect(applyDocOps(b, invertDocOps([op]))).toEqual({id: 'x'})
  })
})

describe('mergeDocuments and mergeContentPacks3', () => {
  test('disjoint edits of the same entity merge field by field without conflicts', () => {
    const base = pack(), ours = clone(base), theirs = clone(base)
    ours.entities![4].name.en = 'Ours'
    theirs.entities![4].summary = {en: 'Theirs'}
    theirs.entities!.push({id: 'tn', ref: 'syn:entity:tn', type: 'place', name: {en: 'Theirs new'}, claims: []})
    ours.relations!.splice(0, 1)
    const {pack: merged, conflicts} = mergeContentPacks3(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(merged.entities![4].name.en).toBe('Ours')
    expect(merged.entities![4].summary).toEqual({en: 'Theirs'})
    expect(merged.entities!.at(-1)!.ref).toBe('syn:entity:tn')
    expect(merged.relations!.length).toBe(base.relations!.length - 1)
    expect(validateContentPack(merged, {topology: false})).toEqual(validateContentPack(base, {topology: false}))
  })
  test('the same edit on both sides is no conflict', () => {
    const base = pack(), ours = clone(base), theirs = clone(base)
    ours.entities![1].name.en = theirs.entities![1].name.en = 'Same'
    expect(mergeContentPacks3(base, ours, theirs).conflicts).toEqual([])
  })
  test('conflicts are reported by item and field and kept by `prefer`', () => {
    const base = pack(), ours = clone(base), theirs = clone(base)
    const ref = base.entities![7].ref, gone = base.entities![8].ref
    ours.entities![7].name.en = 'A'; theirs.entities![7].name.en = 'B'
    ours.entities!.splice(8, 1); theirs.entities![8].name.en = 'Changed'
    ours.entities!.push({id: 'dup', ref: 'syn:entity:dup', type: 'place', name: {en: 'one'}, claims: []})
    theirs.entities!.push({id: 'dup', ref: 'syn:entity:dup', type: 'person', name: {en: 'one'}, claims: []})
    const result = mergeContentPacks3(base, ours, theirs)
    const by = (kind: string) => result.conflicts.filter(c => c.kind === kind)
    expect(by('both-changed')).toEqual([{kind: 'both-changed', path: ['entities', ref, 'name', 'en'], collection: 'entities', key: ref, field: 'name.en', base: base.entities![7].name.en, ours: 'A', theirs: 'B', value: 'A', resolvedBy: 'ours'}])
    expect(by('delete-change')).toHaveLength(1)
    expect(by('delete-change')[0]).toMatchObject({collection: 'entities', key: gone, field: '', resolvedBy: 'ours'})
    expect(by('add-add')).toHaveLength(1)
    expect(by('add-add')[0]).toMatchObject({collection: 'entities', key: 'syn:entity:dup', field: 'type', ours: 'place', theirs: 'person'})
    expect(result.pack.entities!.some(e => e.ref === gone)).toBe(false)
    const theirsWin = mergeContentPacks3(base, ours, theirs, {prefer: 'theirs'})
    expect(theirsWin.pack.entities!.find(e => e.ref === ref)!.name.en).toBe('B')
    expect(theirsWin.pack.entities!.find(e => e.ref === gone)!.name.en).toBe('Changed')
    expect(formatMergeConflict(result.conflicts[0])).toMatch(/^entities\/syn:entity:e\d+ /)
  })
  test('a resolver decides, and may remove', () => {
    const base = {list: [{id: 'a', v: 1}]}
    const result = mergeDocuments(base, {list: [{id: 'a', v: 2}]}, {list: [{id: 'a', v: 3}]}, {resolve: c => (c.ours as number) + (c.theirs as number)})
    expect(result.value.list[0].v).toBe(5)
    expect(result.conflicts[0].resolvedBy).toBe('resolver')
    const removed = mergeDocuments(base, {list: [{id: 'a', v: 2}]}, {list: [{id: 'a', v: 3}]}, {resolve: () => MERGE_REMOVE})
    expect(removed.value.list[0] as unknown).toEqual({id: 'a'})
  })
  test('prefer provenance keeps the more confident, then the more recent side', () => {
    const base = pack(), ours = clone(base), theirs = clone(base)
    const e = 9
    ours.entities![e].name.en = 'Low'; ours.entities![e].provenance = {fields: {name: {confidence: 'low', date: '2026-01-01'}}}
    theirs.entities![e].name.en = 'High'; theirs.entities![e].provenance = {fields: {name: {confidence: 'high', date: '2025-01-01'}}}
    const {pack: merged, conflicts} = mergeContentPacks3(base, ours, theirs, {prefer: 'provenance'})
    expect(merged.entities![e].name.en).toBe('High')
    expect(conflicts.find(c => c.field === 'name.en')!.resolvedBy).toBe('provenance')
    theirs.entities![e].provenance = {fields: {name: {confidence: 'low', date: '2026-06-01'}}}
    expect(mergeContentPacks3(base, ours, theirs, {prefer: 'provenance'}).pack.entities![e].name.en).toBe('High')
    theirs.entities![e].provenance = {fields: {name: {confidence: 'low', date: '2025-06-01'}}}
    expect(mergeContentPacks3(base, ours, theirs, {prefer: 'provenance'}).pack.entities![e].name.en).toBe('Low')
  })
  test('order: one side reordering is followed; additions go after their predecessor; differing reorders conflict', () => {
    const base = {list: ['a', 'b', 'c', 'd'].map(id => ({id}))}
    const ours = {list: ['a', 'b', 'x', 'c', 'd'].map(id => ({id}))}
    const theirs = {list: ['d', 'c', 'b', 'a'].map(id => ({id}))}
    const merged = mergeDocuments(base, ours, theirs)
    expect(merged.conflicts).toEqual([])
    expect(merged.value.list.map(i => i.id)).toEqual(['d', 'c', 'b', 'x', 'a'])
    const other = {list: ['b', 'a', 'c', 'd'].map(id => ({id}))}
    const both = mergeDocuments(base, other, theirs)
    expect(both.conflicts.map(c => c.kind)).toEqual(['order'])
    expect(both.value.list.map(i => i.id)).toEqual(['b', 'a', 'c', 'd'])
  })
  test('generatedAt is volatile: the later wins without a conflict; unchanged sides are shared', () => {
    const base = pack(), ours = clone(base), theirs = clone(base)
    ours.generatedAt = '2026-12-19T00:00:00Z'; theirs.generatedAt = '2026-12-20T00:00:00Z'
    const {pack: merged, conflicts} = mergeContentPacks3(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(merged.generatedAt).toBe('2026-12-20T00:00:00Z')
    expect(merged.claims).toBe(ours.claims)
  })
  test('the merge of ours with an unchanged base is theirs, as text', () => {
    const base = pack(), theirs = mutate(base, 5)
    expect(serializeContentPack(mergeContentPacks3(base, clone(base), theirs).pack)).toBe(serializeContentPack(theirs))
    expect(serializeContentPack(mergeContentPacks3(base, theirs, clone(base)).pack)).toBe(serializeContentPack(theirs))
  })
  test('applyPackDiff and sameDocValue', () => {
    const a = pack(), b = mutate(a, 9)
    expect(sameDocValue(applyPackDiff(a, diffContentPacks(a, b).ops), b)).toBe(true)
    expect(sameDocValue({a: 1, b: undefined}, {a: 1})).toBe(true)
    expect(sameDocValue(0, -0)).toBe(true)
    expect(sameDocValue([1], {0: 1})).toBe(false)
    expect(getAt(a, ['entities', a.entities![3].ref, 'name'], PACK_KEYS)).toBe(a.entities![3].name)
  })
})

describe('backward compatibility', () => {
  test('a pack without provenance reads, validates and serializes exactly as before', () => {
    const a = pack()
    const text = serializeContentPack(a)
    const read = parseContentPack(text, {topology: false})
    expect(serializeContentPack(read)).toBe(text)
    expect(validateContentPack(read, {topology: false}).some(p => p.path.includes('provenance'))).toBe(false)
  })
})

describe('10k entities', () => {
  test('diff, apply and three-way merge of a pack with 10,000 entities', () => {
    const base = makePack({entities: 10_000, seed: 3}) as unknown as ContentPack
    const ours = mutate(base, 21, 200), theirs = mutate(base, 22, 200)
    const diff = diffContentPacks(base, ours)
    expect(serializeContentPack(applyPackDiff(base, diff.ops))).toBe(serializeContentPack(ours))
    const merged = mergeContentPacks3(base, ours, theirs)
    // Every change of theirs that did not conflict is in the merge.
    const conflictKeys = new Set(merged.conflicts.map(c => String(c.key)))
    for (const item of diffContentPacks(base, theirs).items) {
      if (conflictKeys.has(String(item.key)) || item.change !== 'added') continue
      expect(merged.pack.entities!.some(e => e.ref === item.key)).toBe(true)
    }
  }, 60_000)
})
