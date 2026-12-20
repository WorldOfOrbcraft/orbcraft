// 0.46: mergeContentPacks tells equal items by a shorter walk and takes the same object twice as one item. Its result
// must stay that of comparing every repeated item's canonical JSON, which this file does as the reference.
import {describe, expect, test} from 'bun:test'
import {comparePackContents, mergeContentPacks, splitContentPack, outlineContentPack, fillContentOutline} from '../../src/content'
import {serializeContentValue} from '../../src/content/canonical'
import type {ContentPack} from '../../src/content/types'
import {makePack} from './content-tooling-fixture'
import {lcg} from '../fixtures/random'

/** The conflicts of a merge by text alone: each repeated id's item against the first one, as canonical JSON. */
function textConflicts(packs: readonly ContentPack[]) {
  const conflicts: string[] = []
  const kinds = ['sources', 'claims', 'events', 'dispersals', 'trees', 'scales', 'entities', 'relations', 'frames', 'ephemerides', 'regionLayers', 'regionAssignments'] as const
  for (const kind of kinds) {
    const first = new Map<string, unknown>()
    for (const pack of packs) for (const item of (pack[kind] ?? []) as {id?: string; ref?: string}[]) {
      const id = kind === 'entities' ? item.ref! : item.id!
      if (!first.has(id)) {first.set(id, item); continue}
      if (serializeContentValue(first.get(id)) !== serializeContentValue(item)) conflicts.push(`${kind}/${id}: ${pack.id} differs from an earlier pack`)
    }
  }
  return conflicts
}

const header = (id: string, extra: Partial<ContentPack> = {}): ContentPack => ({format: 'orbcraft.content/v1', id, version: '1', producer: 'test', generatedAt: 'fixed', sources: [], claims: [], ...extra} as ContentPack)

/** A value of JSON-like shape with the corner cases sameJson tells: -0, NaN, holes, undefined, key order, dates. */
function value(r: () => number, depth: number): unknown {
  const k = Math.floor(r() * (depth > 2 ? 7 : 11))
  switch (k) {
    case 0: return 'w' + Math.floor(r() * 3)
    case 1: return Math.floor(r() * 3) - 1
    case 2: return r() < .5 ? 0 : -0
    case 3: return r() < .5
    case 4: return null
    case 5: return r() < .8 ? 1.5 : NaN
    case 6: return undefined
    case 7: {const out = Array.from({length: Math.floor(r() * 3)}, () => value(r, depth + 1)); if (r() < .1) delete out[0]; return out}
    case 8: case 9: {
      const keys = ['a', 'b', 'c'].filter(() => r() < .6)
      if (r() < .3) keys.reverse()
      return Object.fromEntries(keys.map(key => [key, value(r, depth + 1)]))
    }
    default: return r() < .5 ? new Date(Date.UTC(2000, 0, 1 + Math.floor(r() * 2))) : Object.create(null)
  }
}

describe('mergeContentPacks (0.46)', () => {
  test('conflicts are those of the text comparison on random items', () => {
    const r = lcg(46)
    for (let round = 0; round < 400; round++) {
      const shared = Array.from({length: 6}, (_, i) => ({id: `s${i}`, title: 't', extra: value(r, 0)}))
      const packs = Array.from({length: 3}, (_, p) => header(`p${p}`, {
        // Each pack repeats some ids: the same object, a parsed copy, or a new random value.
        sources: shared.map(item => {
          const pick = r()
          if (pick < .3) return item
          if (pick < .6) return {id: item.id, title: 't', extra: value(r, 0)}
          return JSON.parse(JSON.stringify(item))
        }).filter(() => r() < .8) as ContentPack['sources'],
      }))
      const merged = mergeContentPacks('m', packs, 'fixed')
      expect(merged.conflicts).toEqual(textConflicts(packs))
      expect(merged.pack.sources.map(item => item.id)).toEqual([...new Set(packs.flatMap(pack => pack.sources.map(item => item.id)))])
    }
  })

  test('chunks of a pack merge back to the pack, sharing their items', () => {
    const pack = makePack({entities: 600, seed: 3})
    const chunks = [...splitContentPack(pack, {chunkOf: item => item.kind === 'entity' ? (item.value as {type: string}).type : item.kind}).values()]
    const merged = mergeContentPacks('m', chunks, 'fixed')
    expect(merged.conflicts).toEqual(textConflicts(chunks))
    expect(merged.conflicts).toEqual([])
    const filled = fillContentOutline(outlineContentPack(pack), chunks)
    expect(filled.outlined).toBe(0)
    expect(comparePackContents(pack, filled.pack)).toEqual([])
  })

  test('a changed copy is a conflict; the first pack wins', () => {
    const pack = makePack({entities: 80, seed: 5})
    const copy = JSON.parse(JSON.stringify(pack)) as ContentPack
    copy.id = 'copy'
    copy.claims[7] = {...copy.claims[7], confidence: 'low'} as ContentPack['claims'][number]
    const merged = mergeContentPacks('m', [pack, copy], 'fixed')
    expect(merged.conflicts).toEqual(textConflicts([pack, copy]))
    expect(merged.conflicts.length).toBe(1)
    expect(merged.pack.claims[7]).toBe(pack.claims[7])
  })
})
