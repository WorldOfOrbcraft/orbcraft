import {sha256Hex} from '../data/sha256'
import {serializeContentPack} from './pack'
import {serializeContentValue} from './canonical'
import {
  visitAssignment, visitClaim, visitDispersal, visitEntity, visitEphemeris, visitEvent, visitFrame, visitLayer, visitRelation, visitTree,
  type PackRefVisitor,
} from './packrefs'
import {CONTENT_PACK_FORMAT, type ContentPack, type LocalizedText, type TimeAxis} from './types'

export const PACK_MANIFEST_FORMAT = 'orbcraft.pack-manifest/v1'
/** Chunk of items for which `chunkOf` returns undefined. */
export const DEFAULT_CHUNK = 'default'

/** Item kinds passed to `chunkOf`, one per pack collection. */
export type PackItemKind = 'source' | 'claim' | 'event' | 'dispersal' | 'tree' | 'scale' | 'entity' | 'relation' | 'frame' | 'ephemeris' | 'regionLayer' | 'regionAssignment'
export interface SplitOptions {
  /**
   * Chunk of each item; undefined puts it in `DEFAULT_CHUNK`. Null gives the item no chunk of
   * its own: it travels with the items that reference it, and goes to `DEFAULT_CHUNK` only when
   * none does. That is the usual choice for sources and claims, which otherwise all gather in
   * one chunk besides following their items. `id` is the item id (entities: `ref` is also given).
   */
  chunkOf: (item: {kind: PackItemKind; ref?: string; id: string; value: unknown}) => string | null | undefined
}

type Collection = 'sources' | 'claims' | 'events' | 'dispersals' | 'trees' | 'scales' | 'entities' | 'relations' | 'frames' | 'ephemerides' | 'regionLayers' | 'regionAssignments'
const COLLECTIONS: readonly [Collection, PackItemKind][] = [
  ['sources', 'source'], ['claims', 'claim'], ['events', 'event'], ['dispersals', 'dispersal'], ['trees', 'tree'], ['scales', 'scale'],
  ['entities', 'entity'], ['relations', 'relation'], ['frames', 'frame'], ['ephemerides', 'ephemeris'], ['regionLayers', 'regionLayer'], ['regionAssignments', 'regionAssignment'],
]
const SOURCES = 0, CLAIMS = 1, EVENTS = 2, DISPERSALS = 3, TREES = 4, ENTITIES = 6, RELATIONS = 7, FRAMES = 8, EPHEMERIDES = 9, LAYERS = 10, ASSIGNMENTS = 11
const keyOf = (c: number, item: unknown): string => c === ENTITIES ? (item as {ref: string}).ref : (item as {id: string}).id

/**
 * Splits a pack into chunks a site can load on demand. Every item goes to the chunk `chunkOf`
 * names; each chunk also carries what its items reference (claims and their sources, frames,
 * ephemerides, and the region layer of each assignment), so every chunk passes
 * `validateContentPack` on its own when the whole pack does. Shared supporting items repeat in
 * each chunk that needs them. `mergeContentPacks` over all chunks gives back the same items
 * (see `comparePackContents`): no item is lost, whatever `chunkOf` answers. Chunks are keyed
 * and ordered by chunk id; items keep pack order;
 * chunk packs are named `<pack id>#<chunk id>`, and chunks of an outline are outlines. The pack
 * is not modified (items are shared).
 */
export function splitContentPack(pack: ContentPack, options: SplitOptions): Map<string, ContentPack> {
  const lists = COLLECTIONS.map(([name]) => (pack[name] ?? []) as readonly unknown[])
  // First index of each id in the supporting collections.
  // 0.47.0: set from the last item to the first, so the first index stays, with one operation per item.
  const lookup = (c: number) => {
    const map = new Map<string, number>(), list = lists[c]
    for (let i = list.length - 1; i >= 0; i--) map.set(keyOf(c, list[i]), i)
    return map
  }
  const claimAt = lookup(CLAIMS), sourceAt = lookup(SOURCES), frameAt = lookup(FRAMES), ephemerisAt = lookup(EPHEMERIDES), layerAt = lookup(LAYERS)

  // Home chunk of every item; items without one are remembered.
  const chunkIds: string[] = [], chunkIndex = new Map<string, number>()
  const home: number[][][] = [] // chunk → collection → item indices
  const homeless: number[] = [] // collection, index pairs
  const chunkNamed = (chunk: string): number => {
    let k = chunkIndex.get(chunk)
    if (k === undefined) {k = chunkIds.length; chunkIndex.set(chunk, k); chunkIds.push(chunk); home.push(COLLECTIONS.map(() => []))}
    return k
  }
  for (let c = 0; c < COLLECTIONS.length; c++) {
    const kind = COLLECTIONS[c][1]
    for (let i = 0; i < lists[c].length; i++) {
      const value = lists[c][i]
      const id = (value as {id: string}).id
      const chunk = options.chunkOf(c === ENTITIES ? {kind, ref: (value as {ref: string}).ref, id, value} : {kind, id, value})
      if (chunk === null) homeless.push(c, i)
      else home[chunkNamed(chunk ?? DEFAULT_CHUNK)][c].push(i)
    }
  }

  const stamps = lists.map(list => new Int32Array(list.length))
  const carried = lists.map(list => new Uint8Array(list.length))
  // 0.47.0: what an item references, as collection, index pairs, found once (by id, through the lookups) and kept for
  // every other chunk that carries the item: shared claims and their sources were looked up again for each chunk.
  const refs: (number[] | undefined)[][] = lists.map(list => new Array(list.length))
  const found: number[] = []
  const add = (c: number, i: number | undefined) => {if (i !== undefined) found.push(c, i)}
  const visitor: PackRefVisitor = {
    claim: id => add(CLAIMS, claimAt.get(id)), source: id => add(SOURCES, sourceAt.get(id)),
    frame: id => add(FRAMES, frameAt.get(id)), ephemeris: id => add(EPHEMERIDES, ephemerisAt.get(id)), layer: id => add(LAYERS, layerAt.get(id)),
  }
  const refsOf = (c: number, index: number): readonly number[] => {
    const known = refs[c][index]
    if (known) return known
    found.length = 0
    switch (c) {
      case CLAIMS: visitClaim(pack.claims[index], visitor); break
      case EVENTS: visitEvent(pack.events![index], visitor); break
      case DISPERSALS: visitDispersal(pack.dispersals![index], visitor); break
      case TREES: visitTree(pack.trees![index], visitor); break
      case ENTITIES: visitEntity(pack.entities![index], visitor); break
      case RELATIONS: visitRelation(pack.relations![index], visitor); break
      case FRAMES: visitFrame(pack.frames![index], visitor); break
      case EPHEMERIDES: visitEphemeris(pack.ephemerides![index], visitor); break
      case LAYERS: visitLayer(pack.regionLayers![index], visitor); break
      case ASSIGNMENTS: visitAssignment(pack.regionAssignments![index], visitor); break
    }
    return refs[c][index] = found.slice()
  }
  let stamp = 0
  /** The items of a chunk and everything they reference, per collection. */
  const membersOf = (seeds: readonly (readonly number[])[]): number[][] => {
    stamp++
    const members: number[][] = COLLECTIONS.map(() => [])
    const queue: number[] = [] // collection, index pairs
    const mark = (c: number, i: number) => {
      if (stamps[c][i] === stamp) return
      stamps[c][i] = stamp; carried[c][i] = 1; members[c].push(i); queue.push(c, i)
    }
    for (let c = 0; c < COLLECTIONS.length; c++) for (const i of seeds[c]) mark(c, i)
    for (let q = 0; q < queue.length; q += 2) {
      const next = refsOf(queue[q], queue[q + 1])
      for (let k = 0; k < next.length; k += 2) mark(next[k], next[k + 1])
    }
    return members
  }
  const membership = home.map(seeds => membersOf(seeds))
  // Items without a chunk that no chunk carries go to the default chunk, so that none is lost.
  let stray = -1
  for (let q = 0; q < homeless.length; q += 2) if (!carried[homeless[q]][homeless[q + 1]]) {
    if (stray < 0) stray = chunkNamed(DEFAULT_CHUNK)
    home[stray][homeless[q]].push(homeless[q + 1])
  }
  if (stray >= 0) membership[stray] = membersOf(home[stray])

  const out = new Map<string, ContentPack>()
  const sorted = chunkIds.map((_, i) => i).sort((a, b) => chunkIds[a] < chunkIds[b] ? -1 : chunkIds[a] > chunkIds[b] ? 1 : 0)
  for (const k of sorted) {
    const members = membership[k]
    const chunk: ContentPack = {
      format: CONTENT_PACK_FORMAT, id: `${pack.id}#${chunkIds[k]}`, version: pack.version, producer: pack.producer, generatedAt: pack.generatedAt,
      ...(pack.license !== undefined ? {license: pack.license} : {}), ...(pack.title !== undefined ? {title: pack.title} : {}),
      ...(pack.timeAxis !== undefined ? {timeAxis: pack.timeAxis} : {}), ...(pack.world !== undefined ? {world: pack.world} : {}),
      ...(pack.outline !== undefined ? {outline: pack.outline} : {}), ...(pack.textPolicy !== undefined ? {textPolicy: pack.textPolicy} : {}),
      sources: [], claims: [],
    }
    for (let c = 0; c < COLLECTIONS.length; c++) {
      const indices = members[c]
      if (!indices.length && c !== SOURCES && c !== CLAIMS) continue
      indices.sort((a, b) => a - b)
      ;(chunk as unknown as Record<string, unknown[]>)[COLLECTIONS[c][0]] = indices.map(i => lists[c][i])
    }
    out.set(chunkIds[k], chunk)
  }
  return out
}

/**
 * Differences between the items of two packs, collection by collection: an item (keyed by id,
 * entities by ref) missing from either side or serializing differently. Pack metadata and item
 * order are ignored. Empty means equivalent, e.g. a pack and the merge of its chunks.
 */
export function comparePackContents(a: ContentPack, b: ContentPack): string[] {
  const out: string[] = []
  for (let c = 0; c < COLLECTIONS.length; c++) {
    const name = COLLECTIONS[c][0]
    const left = new Map<string, string>(), right = new Map<string, string>()
    for (const item of (a[name] ?? []) as readonly unknown[]) {const k = keyOf(c, item); if (!left.has(k)) left.set(k, serializeContentValue(item))}
    for (const item of (b[name] ?? []) as readonly unknown[]) {const k = keyOf(c, item); if (!right.has(k)) right.set(k, serializeContentValue(item))}
    for (const [k, v] of left) {
      const w = right.get(k)
      if (w === undefined) out.push(`${name}/${k}: missing from the second pack`)
      else if (w !== v) out.push(`${name}/${k}: differs`)
    }
    for (const k of right.keys()) if (!left.has(k)) out.push(`${name}/${k}: missing from the first pack`)
  }
  return out
}

export interface PackManifestChunk {
  id: string
  /** Items per collection (non-zero ones), e.g. `{entities: 120, claims: 340}`. */
  counts: Record<string, number>
  items: number
  /** UTF-8 bytes of `serializeContentPack(chunk)`. */
  bytes: number
  /** `contentPackDigest(chunk)`: SHA-256 of those bytes. */
  sha256: string
}
export interface PackManifest {
  format: typeof PACK_MANIFEST_FORMAT
  pack: {id: string; version: string; producer: string; generatedAt: string; world?: string; license?: string; title?: LocalizedText; timeAxis?: TimeAxis}
  chunks: PackManifestChunk[]
  /** Ref → chunk id for entities, events, dispersals, trees and regions (first chunk holding it). */
  index?: Record<string, string>
}

/**
 * Manifest of a split pack. A site ships the manifest with its first view, fetches only the
 * chunks it needs and the rest on demand, and caches each chunk forever under its SHA-256
 * (content-addressed). Pack identity comes from the first chunk (`#<chunk id>` removed).
 */
export async function contentPackManifest(chunks: ReadonlyMap<string, ContentPack>, options: {index?: boolean} = {}): Promise<PackManifest> {
  const encoder = new TextEncoder()
  const entries: PackManifestChunk[] = []
  let first: ContentPack | undefined
  const index = new Map<string, string>()
  for (const [id, chunk] of chunks) {
    first ??= chunk
    const bytes = encoder.encode(serializeContentPack(chunk))
    const counts: Record<string, number> = {}
    let items = 0
    for (const [name] of COLLECTIONS) {
      const n = (chunk[name] as readonly unknown[] | undefined)?.length ?? 0
      if (n) {counts[name] = n; items += n}
    }
    entries.push({id, counts, items, bytes: bytes.length, sha256: await sha256Hex(bytes)})
    if (options.index) {
      const put = (ref: string | undefined) => {if (ref !== undefined && !index.has(ref)) index.set(ref, id)}
      for (const e of chunk.entities ?? []) put(e.ref)
      for (const e of chunk.events ?? []) put(e.ref)
      for (const d of chunk.dispersals ?? []) put(d.ref)
      for (const t of chunk.trees ?? []) put(t.ref)
      for (const l of chunk.regionLayers ?? []) for (const r of l.regions) put(r.ref)
    }
  }
  const suffix = first ? first.id.lastIndexOf('#') : -1
  const pack: PackManifest['pack'] = first ? {
    id: suffix > 0 ? first.id.slice(0, suffix) : first.id, version: first.version, producer: first.producer, generatedAt: first.generatedAt,
    ...(first.world !== undefined ? {world: first.world} : {}), ...(first.license !== undefined ? {license: first.license} : {}),
    ...(first.title !== undefined ? {title: first.title} : {}), ...(first.timeAxis !== undefined ? {timeAxis: first.timeAxis} : {}),
  } : {id: '', version: '', producer: '', generatedAt: ''}
  const manifest: PackManifest = {format: PACK_MANIFEST_FORMAT, pack, chunks: entries}
  if (options.index) {
    const keys = [...index.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    const record: Record<string, string> = {}
    for (const key of keys) Object.defineProperty(record, key, {value: index.get(key)!, enumerable: true, writable: true, configurable: true})
    manifest.index = record
  }
  return manifest
}
