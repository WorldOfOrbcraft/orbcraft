import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {syntheticPack, random} from '../../tools/perf/content-fixtures.ts'
import {contentPackDigest, mergeContentPacks, serializeContentPack, validateContentPack} from '../../src/content/pack.ts'
import {checkLineage, indexLineage, lineageDescendants, lineagePath} from '../../src/content/lineage.ts'
import {alongLine, densifyGreatCircle, dispersalFeatures, dispersalFrames, legControlPoints, legLine, planarMetric, sphericalMetric} from '../../src/content/dispersal.ts'
import {LEAP_SECONDS, convertInstant, taiMinusUtc, tdbMinusTt} from '../../src/content/timescales.ts'
import {formatAgeValue, formatInterval} from '../../src/content/time.ts'
import {formatInCalendar, formatTime, gregorianCalendar} from '../../src/content/calendar.ts'
import {earthWorld} from '../../src/content/world.ts'
import {indexChronoScale} from '../../src/content/scale.ts'
import {sha256Hex as verifiedSha256} from '../../src/data/verified.ts'
import {sha256Hex} from '../../src/data/sha256.ts'
import {debounce as concurrencyDebounce, throttle as concurrencyThrottle} from '../../src/data/concurrency.ts'
import {debounce, throttle} from '../../src/data/timing.ts'
import {routeDash as overlayRouteDash, routeOpacity as overlayRouteOpacity} from '../../src/overlays/dispersal.ts'
import {routeDash, routeOpacity} from '../../src/overlays/routeStyle.ts'
import {EventLedger} from '../../src/react/content/EventLedger.tsx'
import {TimeAxis} from '../../src/react/content/TimeAxis.tsx'

// Reference implementations: the code as it was at f779c0d, before the 0.14.0 fast paths.
function canonicalReference(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalReference)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(k => Reflect.get(value, k) !== undefined).map(k => [k, canonicalReference(Reflect.get(value, k))]))
  return value
}
const serializeReference = (pack: unknown, indent?: string | number) => JSON.stringify(canonicalReference(pack), null, indent)
function mergeConflictsReference(packs: import('../../src/content/types').ContentPack[]) {
  const conflicts: string[] = []
  const collect = <T extends {id: string}>(kind: string, pick: (pack: typeof packs[number]) => T[] | undefined, key = (item: T) => item.id) => {
    const out = new Map()
    for (const pack of packs) for (const item of pick(pack) ?? []) {
      const id = key(item)
      const prior = out.get(id)
      if (!prior) out.set(id, item)
      else if (serializeReference(prior) !== serializeReference(item)) conflicts.push(`${kind}/${id}: ${pack.id} differs from an earlier pack`)
    }
    return [...out.values()]
  }
  for (const kind of ['sources', 'claims', 'events', 'dispersals', 'trees', 'scales'] as const) collect<{id: string}>(kind, p => p[kind])
  collect('entities', p => p.entities, e => e.ref)
  for (const kind of ['relations', 'frames', 'ephemerides', 'regionLayers', 'regionAssignments'] as const) collect<{id: string}>(kind, p => p[kind])
  return conflicts
}
function checkLineageReference(tree: Parameters<typeof checkLineage>[0]) {
  const problems = []
  const ids = new Set()
  for (const node of tree.nodes) {
    if (ids.has(node.id)) problems.push(`${node.id}: duplicate id`)
    ids.add(node.id)
  }
  const byId = new Map(tree.nodes.map(node => [node.id, node]))
  for (const node of tree.nodes) {
    if (node.parent !== null && !byId.has(node.parent)) problems.push(`${node.id}: unknown parent ${node.parent}`)
    const seen = new Set()
    for (let at: typeof node | undefined = node; at; at = at.parent === null ? undefined : byId.get(at.parent)) {
      if (seen.has(at.id)) {problems.push(`${node.id}: parent cycle`); break}
      seen.add(at.id)
    }
    if (node.age && !(node.age.older >= node.age.younger)) problems.push(`${node.id}: inverted age`)
  }
  for (const alt of tree.alternatives ?? []) for (const [from, to] of alt.edges) {
    if (!byId.has(from) || !byId.has(to)) problems.push(`${alt.id}: edge ${from}→${to} names an unknown node`)
  }
  return problems
}
function lineagePathReference(index: ReturnType<typeof indexLineage>, id: string) {
  const path = [], seen = new Set()
  for (let node = index.byId.get(id); node && !seen.has(node.id); node = node.parent === null ? undefined : index.byId.get(node.parent)) {seen.add(node.id); path.unshift(node)}
  return path
}
function descendantsReference(index: ReturnType<typeof indexLineage>, id: string) {
  const out = [], stack = [...(index.children.get(id) ?? [])]
  while (stack.length) {const node = stack.pop()!; out.push(node); stack.push(...(index.children.get(node!.id) ?? []))}
  return out
}
function taiMinusUtcReference(utcMs: number, table = LEAP_SECONDS) {
  let offset
  for (const [start, seconds] of table) if (utcMs >= Date.parse(`${start}T00:00:00Z`)) offset = seconds
  if (offset === undefined) throw new RangeError('UTC before 1972 has no integer leap-second offset')
  return offset
}
function convertInstantReference(iso: string, from: string, to: string) {
  const tdbMinusTtReference = (ms: number) => {const days = (ms - Date.parse('2000-01-01T12:00:00Z')) / 86_400_000, g = (357.53 + 0.98560028 * days) * Math.PI / 180; return 0.001657 * Math.sin(g) + 0.000014 * Math.sin(2 * g)}
  const toTai = (ms: number, scale: string) => scale === 'TAI' ? ms : scale === 'UTC' ? ms + taiMinusUtcReference(ms) * 1000 : scale === 'TT' ? ms - 32.184 * 1000 : ms - tdbMinusTtReference(ms) * 1000 - 32.184 * 1000
  const fromTai = (tai: number, scale: string) => {
    if (scale === 'TAI') return tai
    if (scale === 'UTC') {let utc = tai - 37_000; for (let i = 0; i < 3; i++) utc = tai - taiMinusUtcReference(utc) * 1000; return utc}
    if (scale === 'TT') return tai + 32.184 * 1000
    const tt = tai + 32.184 * 1000
    return tt + tdbMinusTtReference(tt) * 1000
  }
  const ms = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`)
  return new Date(Math.round(from === to ? ms : fromTai(toTai(ms, from), to))).toISOString()
}
/** `dispersalFrames` as it was: densify and walk every leg from scratch on every call. */
function framesReference(dispersals: Parameters<typeof dispersalFrames>[0], bp: number, options: Parameters<typeof dispersalFrames>[2] = {}) {
  const metric = options.metric ?? sphericalMetric
  const frames = []
  for (const dispersal of dispersals) for (const leg of dispersal.legs) {
    const ownFrame = leg.from.frame ?? (typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : undefined)
    const otherFrame = leg.to.frame ?? (typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : undefined)
    if (leg.routeStatus === 'endpoints-only' || ownFrame !== otherFrame || ownFrame !== options.frame) continue
    const {older, younger} = leg.time
    const progress = bp >= older ? (older === younger && bp === older ? 1 : 0) : bp <= younger ? 1 : (older - bp) / (older - younger)
    if (progress === 0 || (progress === 1 && options.includeFinished === false)) continue
    const line = densifyGreatCircle(legControlPoints(leg), options.maxStepDegrees ?? 2, metric)
    const {position, travelled} = alongLine(line, progress, metric)
    frames.push({dispersal, leg, status: leg.routeStatus, progress, line, travelled, head: position})
  }
  return frames
}

const clone = <T>(value: T): T => structuredClone(value)
const hash = (text: string) => createHash('sha256').update(text).digest('hex')

/** Random JSON-ish values, including everything `JSON.stringify` treats specially. */
function oddValue(rnd: () => number, depth = 0): unknown {
  const r = rnd()
  if (depth > 3 || r < .35) {
    const leaves = [0, -0, 1.5, -7, NaN, Infinity, -Infinity, 1e21, 'text', '', ' "\\', true, false, null, undefined, () => 1, Symbol('s')]
    return leaves[Math.floor(rnd() * leaves.length)]
  }
  if (r < .5) {
    const list = Array.from({length: Math.floor(rnd() * 4)}, () => oddValue(rnd, depth + 1))
    if (rnd() < .2) list[list.length + 1] = 'after a hole'
    return list
  }
  if (r < .55) return new Date(Date.UTC(2000, 0, Math.floor(rnd() * 30)))
  if (r < .58) return new Map([[1, 2]])
  if (r < .61) return Object.assign(new String('ab'), {extra: 1})
  if (r < .64) return Uint8Array.from({length: 12}, (_, i) => i * 3)
  if (r < .67) return {toJSON: () => 'custom', b: 1}
  if (r < .7) return new (class Point {x: number; y: number; constructor() {this.y = 2; this.x = 1}})()
  const keys = ['b', 'a', '10', '9', '__proto__', 'z', 'id', 'Z', 'é', '1']
  const out = rnd() < .2 ? Object.create(null) : {}
  for (const key of keys) if (rnd() < .4) Object.defineProperty(out, key, {value: oddValue(rnd, depth + 1), enumerable: true, writable: true, configurable: true})
  return out
}
/** Same value rebuilt with keys in sorted order, so the canonical fast path is exercised too. */
function sortedCopy<T>(value: T): T
function sortedCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedCopy)
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out = {}
    for (const key of Object.keys(value).sort()) Object.defineProperty(out, key, {value: sortedCopy(Reflect.get(value, key)), enumerable: true, writable: true, configurable: true})
    return out
  }
  return value
}

describe('0.14.0 content packs: serialize, digest and merge are unchanged', () => {
  test('serializeContentPack matches the reference on odd values, sorted and unsorted, with every indent', () => {
    const rnd = random(14)
    for (let i = 0; i < 1200; i++) {
      const value = {format: "orbcraft.content/v1" as const, version: "1", producer: "test", generatedAt: "now", sources: [], claims: [], id: `p${i}`, items: [oddValue(rnd), oddValue(rnd)], nested: oddValue(rnd)}
      for (const candidate of [value, sortedCopy(value)]) for (const indent of [undefined, 0, 2, 2.7, -1, 12, NaN]) {
        expect(serializeContentPack(candidate, indent)).toBe(serializeReference(candidate, indent))
      }
    }
  })

  test('synthetic packs: serialization, digest and a canonical round trip', async () => {
    for (const seed of [1, 2, 3]) {
      const pack = syntheticPack({scale: .1, seed})
      const before = clone(pack)
      const text = serializeContentPack(pack)
      expect(text).toBe(serializeReference(pack))
      expect(serializeContentPack(JSON.parse(text))).toBe(text)
      expect(serializeContentPack(pack, 2)).toBe(serializeReference(pack, 2))
      expect(await contentPackDigest(pack)).toBe(await sha256Hex(serializeReference(pack)))
      expect(pack).toEqual(before)
      expect(serializeContentPack(pack)).toBe(text)
    }
  })

  test('mergeContentPacks reports exactly the reference conflicts', () => {
    const rnd = random(99)
    for (let round = 0; round < 15; round++) {
      const a = syntheticPack({scale: .02, seed: round + 1, id: 'a'})
      const b = JSON.parse(JSON.stringify(a))
      b.id = 'b'
      const c = sortedCopy(clone(a))
      c.id = 'c'
      // Edits that change the serialization, and some that do not.
      for (let k = 0; k < 6; k++) {
        const list = [b.claims, b.events, b.sources, c.relations, c.entities][Math.floor(rnd() * 5)]
        const item = list[Math.floor(rnd() * list.length)]
        const edit = Math.floor(rnd() * 8)
        if (edit === 0) item.extra = oddValue(rnd)
        else if (edit === 1) item.extra = undefined
        else if (edit === 2) item.note = NaN
        else if (edit === 3) item.note = null
        else if (edit === 4) item.order = [undefined, null]
        else if (edit === 5) {const copy = {...item}; for (const key of Object.keys(item)) delete item[key]; for (const key of Object.keys(copy).reverse()) item[key] = copy[key]}
        else if (edit === 6) item.when = new Date(0)
        else item.zero = rnd() < .5 ? 0 : -0
      }
      const packs = [a, b, c]
      const before = clone(packs.map(p => serializeReference(p)))
      const result = mergeContentPacks('merged', packs, 'now')
      expect(result.conflicts).toEqual(mergeConflictsReference(packs))
      expect(packs.map(p => serializeReference(p))).toEqual(before)
      expect(mergeContentPacks('merged', packs, 'now')).toEqual(result)
    }
  })

  test('merge keeps the first item and serialization errors of the text comparison', () => {
    const cyclic: {id: string; title: string; self?: typeof cyclic} = {id: 'x', title: 'a'}
    cyclic.self = cyclic
    const a = {format: 'orbcraft.content/v1' as const, id: 'a', version: '1' as const, producer: 'p', generatedAt: 'g', sources: [{id: 'x', title: 'a'}], claims: []}
    const b = {...a, id: 'b', sources: [cyclic]}
    const thrown = (f: () => unknown) => {try {f(); return null} catch (error) {return error instanceof Error ? error.constructor : error}}
    const big = {...a, id: 'c', sources: [{id: 'x', title: 'a', n: 10n}]}
    for (const packs of [[a, b], [b, a], [a, big], [big, a]]) {
      const expected = thrown(() => mergeConflictsReference(packs))
      expect(expected).not.toBeNull()
      expect(thrown(() => mergeContentPacks('m', packs))).toBe(expected)
    }
    const same = mergeContentPacks('m', [a, {...a, id: 'd', sources: [{title: 'a', id: 'x'}]}], 'g')
    expect(same.conflicts).toEqual([])
    expect(same.pack.sources[0]).toBe(a.sources[0])
  })

  test('validateContentPack output on a synthetic pack is unchanged by the lineage fast path', () => {
    const pack = syntheticPack({scale: .2, seed: 5})
    pack.trees[0].nodes.push({id: 't3', parent: 't5', label: 'dup', claims: []}, {id: 'loop', parent: 'loop', label: 'self', claims: []})
    const problems = validateContentPack(pack, {topology: false, world: earthWorld()})
    const expected = checkLineageReference(pack.trees[0]).map(message => ({path: 'trees/tree', message}))
    expect(problems.filter(p => p.path === 'trees/tree')).toEqual(expected)
    expect(validateContentPack(pack, {topology: false, world: earthWorld()})).toEqual(problems)
  })
})

describe('0.14.0 lineage', () => {
  function fixtureTree(nodes: {id: string; parent: string | null}[]): import('../../src/content/types').LineageTree {
    return {id: 't', ref: 'x:tree:t', kind: 'phylogeny', title: {en: 't'}, nodes: nodes.map(node => ({...node, label: node.id, claims: []}))}
  }
  function randomTree(rnd: () => number, size: number): import('../../src/content/types').LineageTree {
    const nodes = []
    for (let i = 0; i < size; i++) {
      const r = rnd()
      const parent = i === 0 || r < .05 ? null : r < .1 ? `n${Math.floor(rnd() * size * 1.2)}` : r < .15 ? `n${i}` : `n${Math.floor(rnd() * (r < .25 ? size : i))}`
      const id = rnd() < .05 ? `n${Math.floor(rnd() * size)}` : `n${i}`
      nodes.push({id, parent, label: id, claims: [], ...(rnd() < .3 ? {age: {older: rnd() * 10, younger: rnd() * 10, basis: 'molecular-clock' as const}} : {})})
    }
    return {id: 't', ref: 'x:tree:t', kind: 'phylogeny' as const, title: {en: 't'}, nodes, alternatives: [{id: 'alt', edges: [['n1', 'n2'], ['n1', 'missing']], claims: []}]}
  }
  test('checkLineage, lineagePath and lineageDescendants match the reference on random trees with cycles and duplicates', () => {
    const rnd = random(3)
    for (let round = 0; round < 400; round++) {
      const tree = randomTree(rnd, 1 + Math.floor(rnd() * 60))
      const before = clone(tree)
      const problems = checkLineage(tree)
      expect(problems).toEqual(checkLineageReference(tree))
      const index = indexLineage(tree)
      // The reference walk neither ends on a cycle nor lists a node once when ids repeat, so it
      // is the measure for well-formed trees; on the others the walk ends and lists each node once.
      const wellFormed = !problems.some(p => p.endsWith('parent cycle') || p.includes('duplicate'))
      for (const node of tree.nodes) {
        expect(lineagePath(index, node.id)).toEqual(lineagePathReference(index, node.id))
        const below = lineageDescendants(index, node.id)
        if (wellFormed) expect(below).toEqual(descendantsReference(index, node.id))
        expect(new Set(below).size).toBe(below.length)
        expect(below.every(found => tree.nodes.includes(found))).toBe(true)
      }
      expect(tree).toEqual(before)
    }
  })
  test('edge cases: empty tree, self parent, two-node cycle, a duplicate that loses its id', () => {
    for (const nodes of [
      [],
      [{id: 'a', parent: 'a'}],
      [{id: 'a', parent: 'b'}, {id: 'b', parent: 'a'}, {id: 'c', parent: 'a'}],
      [{id: 'a', parent: null}, {id: 'b', parent: 'a'}, {id: 'a', parent: 'b'}],
      [{id: 'a', parent: 'b'}, {id: 'b', parent: null}, {id: 'a', parent: null}],
    ]) expect(checkLineage(fixtureTree(nodes))).toEqual(checkLineageReference(fixtureTree(nodes)))
  })
  test('descendants of a cyclic tree end, each node once', () => {
    const cycle = indexLineage(fixtureTree([{id: 'a', parent: 'c'}, {id: 'b', parent: 'a'}, {id: 'c', parent: 'b'}, {id: 'd', parent: 'a'}]))
    expect(lineageDescendants(cycle, 'a').map(n => n.id).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(lineageDescendants(cycle, 'd')).toEqual([])
    const self = indexLineage(fixtureTree([{id: 'a', parent: 'a'}, {id: 'b', parent: 'a'}]))
    expect(lineageDescendants(self, 'a').map(n => n.id).sort()).toEqual(['a', 'b'])
    // Two nodes share an id: what hangs below that id is listed once.
    const twins = indexLineage(fixtureTree([{id: 'r', parent: null}, {id: 'x', parent: 'r'}, {id: 'x', parent: 'r'}, {id: 'y', parent: 'x'}]))
    expect(lineageDescendants(twins, 'r').map(n => n.id).sort()).toEqual(['x', 'x', 'y'])
  })
  test('a deep chain does not overflow', () => {
    const nodes = Array.from({length: 200000}, (_, i) => ({id: `n${i}`, parent: i ? `n${i - 1}` : null, label: '', claims: []}))
    const tree = {...fixtureTree([]), nodes}
    expect(checkLineage(tree)).toEqual([])
    const index = indexLineage(tree)
    expect(lineageDescendants(index, 'n0').length).toBe(199999)
    expect(lineagePath(index, 'n199999').length).toBe(200000)
  })
})

describe('0.14.0 dispersal frames', () => {
  const pack = syntheticPack({scale: .1, seed: 11})
  test('frames, lines and features match a from-scratch densification', () => {
    const before = clone(pack.dispersals)
    for (const metric of [sphericalMetric, planarMetric]) for (const maxStepDegrees of [undefined, .5, 7]) for (const bp of [1.3e6, 9e5, 6e5, 3e5, 1e5, -10]) {
      for (const includeFinished of [undefined, false]) {
        const options = {metric, maxStepDegrees, includeFinished}
        expect(dispersalFrames(pack.dispersals, bp, options)).toEqual(framesReference(pack.dispersals, bp, options))
      }
    }
    for (const leg of pack.dispersals.flatMap(d => d.legs)) expect(legLine(leg, 3).coordinates).toEqual(densifyGreatCircle(legControlPoints(leg), 3))
    expect(dispersalFeatures(pack.dispersals).map(f => f.geometry.coordinates)).toEqual(pack.dispersals.flatMap(d => d.legs.filter(l => l.routeStatus !== 'endpoints-only')).map(l => densifyGreatCircle(legControlPoints(l), 2)))
    expect(pack.dispersals).toEqual(before)
  })
  test('legs edited in place, custom metrics and caller-mutated results are recomputed', () => {
    const dispersals = clone(pack.dispersals)
    const first = dispersalFrames(dispersals, 6e5)
    // Mutating a returned line must not leak into the next call.
    for (const frame of first) {frame.line[0][0] = 999; frame.travelled.push([0, 0])}
    expect(dispersalFrames(dispersals, 6e5)).toEqual(framesReference(dispersals, 6e5))
    for (const d of dispersals) for (const leg of d.legs) {
      if (leg.to.kind !== 'place') throw new Error('Expected point destination')
      leg.to.position[0] += 1.25
      if (leg.via) leg.via[0].position[1] = -0
      if (leg.route) leg.route.coordinates[1] = [leg.route.coordinates[1][0] + 2, leg.route.coordinates[1][1]]
    }
    expect(dispersalFrames(dispersals, 6e5)).toEqual(framesReference(dispersals, 6e5))
    let calls = 0
    const counting = {...sphericalMetric, distance: (a: import('../../src/core/types').LonLat, b: import('../../src/core/types').LonLat) => {calls++; return sphericalMetric.distance(a, b)}}
    expect(dispersalFrames(dispersals, 6e5, {metric: counting})).toEqual(framesReference(dispersals, 6e5, {metric: sphericalMetric}))
    const afterFirst = calls
    dispersalFrames(dispersals, 6e5, {metric: counting})
    expect(calls).toBe(afterFirst * 2)
    const a = dispersalFrames(dispersals, 6e5), b = dispersalFrames(dispersals, 6e5)
    expect(a).toEqual(b)
    expect(a[0].line).not.toBe(b[0].line)
    expect(a[0].travelled[0]).toBe(a[0].line[0])
  })
  test('area anchors, non-numeric and degenerate legs follow the reference', () => {
    type Leg = import('../../src/content/types').DispersalLeg
    const leg = (extra: Pick<Leg, 'from' | 'to'> & Partial<Leg>): Leg => ({id: 'l', time: {older: 10, younger: 0, basis: 'modelled' as const}, routeStatus: 'inferred' as const, frame: 'present-day' as const, claims: ['c'], ...extra})
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]]}
    const dispersals: import('../../src/content/types').Dispersal[] = [{id: 'd', ref: 'x:dispersal:d', subject: 'x:entity:x', subjectKind: 'person', title: {en: 'D'}, claims: [], legs: [
      leg({from: {kind: 'area' as const, geometry: square}, to: {kind: 'place' as const, position: [20, 10] as [number, number]}}),
      leg({from: {kind: 'place' as const, position: [5, 5] as [number, number]}, to: {kind: 'place' as const, position: [5, 5] as [number, number]}}),
      leg({from: {kind: 'place' as const, position: JSON.parse('["5",5]')}, to: {kind: 'place' as const, position: [9, 5] as [number, number]}}),
      leg({from: {kind: 'place' as const, position: [179, 0] as [number, number]}, to: {kind: 'place' as const, position: [-179, 0] as [number, number]}, time: {older: 4, younger: 4, basis: 'modelled' as const}}),
    ]}]
    for (const bp of [11, 10, 5, 4, 0]) {
      expect(dispersalFrames(dispersals, bp)).toEqual(framesReference(dispersals, bp))
      expect(dispersalFrames(dispersals, bp)).toEqual(framesReference(dispersals, bp))
    }
    square.coordinates[0][1] = [8, 0]
    expect(dispersalFrames(dispersals, 5)).toEqual(framesReference(dispersals, 5))
  })
})

describe('0.14.0 time scales and formatting', () => {
  test('taiMinusUtc and convertInstant match the reference, with default, custom and edited tables', () => {
    const rnd = random(8)
    const table = LEAP_SECONDS.map(([day, seconds]): [string, number] => [day, seconds])
    for (let i = 0; i < 3000; i++) {
      const ms = Date.UTC(1965, 0, 1) + rnd() * 2.1e12
      for (const t of [undefined, table]) {
        let expected, actual
        try {expected = taiMinusUtcReference(ms, t ?? LEAP_SECONDS)} catch (error) {expected = (error as Error).message}
        try {actual = taiMinusUtc(ms, t ? {leapSeconds: t} : {})} catch (error) {actual = (error as Error).message}
        expect(actual).toBe(expected)
      }
      if (i === 1500) {table[10][1] = 99; table.push(['2030-01-01', 38])}
    }
    for (const tt of [0, 9.5e11, -3e12, 1.7e12]) {
      const g = (357.53 + 0.98560028 * ((tt - Date.parse('2000-01-01T12:00:00Z')) / 86_400_000)) * Math.PI / 180
      expect(tdbMinusTt(tt)).toBe(0.001657 * Math.sin(g) + 0.000014 * Math.sin(2 * g))
    }
    const scales = ['UTC', 'TAI', 'TT', 'TDB'] as const
    for (let i = 0; i < 1500; i++) {
      const iso = new Date(Date.UTC(1972, 0, 1) + rnd() * 1.6e12).toISOString()
      for (const from of scales) for (const to of scales) expect(convertInstant(iso, from, to)).toBe(convertInstantReference(iso, from, to))
    }
    expect(() => convertInstant('1960-01-01T00:00:00Z', 'UTC', 'TAI')).toThrow('UTC before 1972')
  })

  test('grouped years format exactly as toLocaleString', () => {
    const rnd = random(21)
    for (let i = 0; i < 4000; i++) {
      const bp = Math.round((rnd() - .3) * 20000 * 100) / 100
      for (const language of ['en', 'zh'] as const) {
        const year = 1950 - bp <= 0 ? 1950 - bp - 1 : 1950 - bp
        const label = Math.round(Math.abs(year)).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')
        expect(formatAgeValue(bp, 'BCE/CE', language!)).toBe(language === 'zh' ? (year < 0 ? `公元前 ${label} 年` : `公元 ${label} 年`) : (year < 0 ? `${label} BCE` : `${label} CE`))
        if (gregorianCalendar.kind !== 'year-count') throw new Error('Expected a year-count calendar')
        const y = gregorianCalendar.epochOffset - bp, calendarYear = y <= 0 ? y - 1 : y
        const n = Math.abs(Math.round(calendarYear * 100) / 100).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')
        expect(formatInCalendar(gregorianCalendar, bp, language!)).toBe(language === 'zh' ? `${calendarYear < 0 ? '公元前' : '公元'} ${n} 年` : `${n} ${calendarYear < 0 ? 'BCE' : 'CE'}`)
      }
    }
    expect(formatInterval(undefined, {older: 12000, younger: 11000, basis: 'historical' as const}, 'en')).toBe(formatTime({older: 12000, younger: 11000, basis: 'historical' as const}, undefined, {language: 'en'}))
  })
})

describe('0.14.0 module splits keep the public exports', () => {
  test('re-exports are the same functions and values', async () => {
    expect(verifiedSha256).toBe(sha256Hex)
    expect(concurrencyDebounce).toBe(debounce)
    expect(concurrencyThrottle).toBe(throttle)
    expect(overlayRouteDash).toBe(routeDash)
    expect(overlayRouteOpacity).toBe(routeOpacity)
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('0.14.0 React content components render the same markup', () => {
  // Hashes of the markup rendered by the f779c0d components for the same props. Re-pinned in 0.27.0 (docs/styles-0270.md):
  // the visual inline styles became classes (the ledger, the axis's classes and token fallbacks); the behaviour is unchanged.
  const pack = syntheticPack({scale: 0.02, seed: 7})
  const claim = (id: string) => h('sup', null, id)
  test('EventLedger in cards and table views', () => {
    const ledgers: import('../../src/react/content/EventLedger').EventLedgerProps[] = [
      {events: pack.events, renderClaim: claim},
      {events: pack.events, initialView: 'table', initialSort: 'severity', initialComparison: 'genus-loss|%|marine genera', selected: pack.events[3].id, onSelect() {}, language: 'zh'},
      {events: pack.events, initialSort: 'duration', kinds: ['extinction', 'war'], window: {older: 4e8, younger: 1e8}, renderActions: e => h('a', {href: '#' + e.id}, 'map'), renderClaim: claim},
    ]
    expect(ledgers.map(p => hash(renderToStaticMarkup(h(EventLedger, p))))).toEqual([
      'd03fe04857f6d8030a5b6a6d345dc45163034eca08400e0b6b1a046068956cdc',
      'adb8b68710caa36649ca98f95e7eafbd4ec5b850c43f9bb4551b668a19e3b285',
      '97865c65fd5edcadeee8021d2cf7d392b7417584dce2ea2e62466ae5fc868409',
    ])
    // A null window filters nothing, as before.
    expect(renderToStaticMarkup(h(EventLedger, {events: pack.events, window: null}))).toBe(renderToStaticMarkup(h(EventLedger, {events: pack.events})))
  })
  test('TimeAxis bands and marker lanes', () => {
    const markers = pack.events.map((e, i) => ({id: e.id, older: e.time.older * 8, younger: e.time.younger * 8, lane: ['a', 'b', undefined][i % 3], label: e.id}))
    const axes = [
      {window: {older: 4e9, younger: 0}, width: 1200, cursor: 2e9, markers, selectedMarker: markers[2].id},
      {window: {older: 2.5e9, younger: 1e9}, width: 640, mapping: {mode: 'log' as const, knee: 1e6}, markers},
    ]
    expect(axes.map(p => hash(renderToStaticMarkup(h(TimeAxis, {...p, scales: [indexChronoScale(pack.scales[0])]}))))).toEqual([
      'fb13b017f5e1e538e5126b902ae32a34ce5d98ab9cf1df987051662dd238d52f',
      '85747e52c96350211a2e39866c879ecd26e5b200c0e939fccd5d674227117eb8',
    ])
  })
})
