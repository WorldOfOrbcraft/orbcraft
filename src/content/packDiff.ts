import {PACK_KEYS, applyDocOps, formatDocPath, isDocContainer, keyFieldOf, sameDocValue, type DocKey, type DocOp, type DocPath, type KeyRule} from './docPath'
import {provenanceOf, provenanceRank} from './fieldProvenance'
import type {ContentPack} from './types'

/**
 * Differences and three-way merges of documents (0.49), and of content packs in particular: what changed between two
 * versions, entity by entity and field by field, written as edits (`DocOp`) that turn the first into the second; and
 * the merge of two versions made from a common base, with each disagreement reported where it is (which item, which
 * field) and resolved by a stated rule. Arrays of records (`KeyRule`) are compared record by record by key, other
 * arrays and typed arrays as whole values. Inputs are never changed.
 */

export {
  PACK_KEYS, DocOpError, applyDocOp, applyDocOps, invertDocOp, invertDocOps, sameDocValue, getAt, hasAt, formatDocPath,
  type DocOp, type DocPath, type DocKey, type KeyRule, type ApplyOptions,
} from './docPath'


export interface DiffOptions {
  keys?: KeyRule
}

/**
 * The edits that turn `a` into `b` (`applyDocOps(a, diffDocuments(a, b)) ` equals `b`). Plain objects are compared
 * property by property; arrays whose elements are records with distinct string keys (by `keys`, else `id`) record by
 * record: removals (highest index first), then moves to the order of `b`, then changes inside kept records, then
 * insertions (lowest index first). Other arrays, typed arrays and values of different kinds are replaced whole.
 * Subtrees `a` and `b` share are skipped at once, so a version made by editing another costs in proportion to what
 * was edited.
 */
export function diffDocuments(a: unknown, b: unknown, options: DiffOptions = {}): DocOp[] {
  const out: DocOp[] = []
  diffValue(a, b, [], out, options.keys)
  return out
}

/** Distinct string keys of every element by `field`, or null when the array is not a keyed list. */
function keysOf(array: readonly unknown[], field: string): string[] | null {
  const out: string[] = new Array(array.length), seen = new Set<string>()
  for (let i = 0; i < array.length; i++) {
    const item = array[i]
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
    const key = (item as Record<string, unknown>)[field]
    if (typeof key !== 'string' || seen.has(key)) return null
    seen.add(key); out[i] = key
  }
  return out
}
/** The key field of a pair of arrays when both are keyed lists by it, else null. */
function keyedField(a: readonly unknown[], b: readonly unknown[], path: DocPath, keys: KeyRule | undefined): {field: string; ka: string[]; kb: string[]} | null {
  const rule = keys?.(path)
  if (rule === null) return null
  const field = rule ?? keyFieldOf(a.length ? a : b, path, undefined)
  if (field === null || (!a.length && !b.length)) return null
  const ka = keysOf(a, field), kb = ka && keysOf(b, field)
  return ka && kb ? {field, ka, kb} : null
}

function same(a: unknown, b: unknown) {return sameDocValue(a, b)}

function diffValue(a: unknown, b: unknown, path: DocKey[], out: DocOp[], keys: KeyRule | undefined): void {
  if (a === b) return
  const ca = isDocContainer(a), cb = isDocContainer(b)
  if (ca && cb && Array.isArray(a) === Array.isArray(b)) {
    if (!Array.isArray(a)) {
      const x = a as Record<string, unknown>, y = b as Record<string, unknown>
      for (const key of Object.keys(x)) {
        const v = x[key]
        if (v === undefined) continue
        const w = Object.prototype.hasOwnProperty.call(y, key) ? y[key] : undefined
        if (w === undefined) out.push({op: 'set', path: [...path, key], prior: v})
        else diffValue(v, w, [...path, key], out, keys)
      }
      for (const key of Object.keys(y)) {
        const w = y[key]
        if (w !== undefined && (!Object.prototype.hasOwnProperty.call(x, key) || x[key] === undefined)) out.push({op: 'set', path: [...path, key], value: w})
      }
      return
    }
    const keyed = keyedField(a, b as unknown[], path, keys)
    if (keyed) {diffKeyed(a, b as unknown[], keyed.ka, keyed.kb, path, out, keys); return}
  }
  if (same(a, b)) return
  out.push({op: 'set', path: [...path], ...(b !== undefined ? {value: b} : {}), ...(a !== undefined ? {prior: a} : {})})
}

function diffKeyed(a: readonly unknown[], b: readonly unknown[], ka: readonly string[], kb: readonly string[], path: DocKey[], out: DocOp[], keys: KeyRule | undefined) {
  const inB = new Map<string, number>(), inA = new Map<string, number>()
  for (let j = 0; j < kb.length; j++) inB.set(kb[j], j)
  for (let i = 0; i < ka.length; i++) inA.set(ka[i], i)
  // Removals, highest index first, so that the indices of the others hold.
  for (let i = ka.length - 1; i >= 0; i--) if (!inB.has(ka[i])) out.push({op: 'remove', path: [...path, ka[i]], index: i, prior: a[i]})
  // The kept keys in a's order; moves bring them into b's.
  const kept = ka.filter(k => inB.has(k))
  const target = kb.filter(k => inA.has(k))
  let ordered = true
  for (let i = 0; i < kept.length; i++) if (kept[i] !== target[i]) {ordered = false; break}
  if (!ordered) {
    // The longest run already in b's order (a longest increasing subsequence of positions in b) stays; every other
    // key moves, in b's order, to just after the key that precedes it in b. A key moved to one end is one move.
    const stay = new Set<string>()
    for (const i of longestIncreasing(kept.map(k => inB.get(k)!))) stay.add(kept[i])
    const current = kept.slice()
    for (let t = 0; t < target.length; t++) {
      const key = target[t]
      if (stay.has(key)) continue
      const from = current.indexOf(key)
      current.splice(from, 1)
      const to = t === 0 ? 0 : current.indexOf(target[t - 1]) + 1
      current.splice(to, 0, key)
      if (from !== to) out.push({op: 'move', path: [...path, key], from, to})
    }
  }
  for (let j = 0; j < kb.length; j++) {
    const i = inA.get(kb[j])
    if (i !== undefined && a[i] !== b[j]) diffValue(a[i], b[j], [...path, kb[j]], out, keys)
  }
  for (let j = 0; j < kb.length; j++) if (!inA.has(kb[j])) out.push({op: 'insert', path: [...path, kb[j]], index: j, value: b[j]})
}
/** Keys whose ranks form a longest increasing subsequence (patience sorting). */
function longestIncreasing(rank: readonly number[]): Set<number> {
  const tails: number[] = [], prev = new Int32Array(rank.length).fill(-1), tailIndex: number[] = []
  for (let i = 0; i < rank.length; i++) {
    let lo = 0, hi = tails.length
    while (lo < hi) {const mid = (lo + hi) >> 1; if (tails[mid] < rank[i]) lo = mid + 1; else hi = mid}
    tails[lo] = rank[i]; tailIndex[lo] = i
    if (lo > 0) prev[i] = tailIndex[lo - 1]
  }
  const out = new Set<number>()
  for (let i = tailIndex[tails.length - 1] ?? -1; i >= 0; i = prev[i]) out.add(i)
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// Items: the records a pack is made of, for reports by entity and field.

/**
 * Where the records of a document are: arrays whose elements are reported as items. Each pattern is a path to an
 * array, `*` standing for any key. A change is reported against the innermost item that holds it.
 */
export type ItemPatterns = readonly (readonly string[])[]
/** The items of a content pack: every top-level collection, the regions of a region layer, the legs of a dispersal and the nodes of a lineage tree. */
export const PACK_ITEMS: ItemPatterns = [
  ['sources'], ['claims'], ['events'], ['dispersals'], ['trees'], ['scales'], ['entities'], ['relations'], ['frames'], ['ephemerides'],
  ['regionLayers'], ['regionAssignments'], ['regionLayers', '*', 'regions'], ['dispersals', '*', 'legs'], ['trees', '*', 'nodes'],
]

/** Which item a path is in: the collection (the array's path as text), the item's key and the path within it. */
export interface ItemAddress {collection: string; key: DocKey; field: string; depth: number}
export function itemOf(path: DocPath, patterns: ItemPatterns): ItemAddress | undefined {
  let best: ItemAddress | undefined
  for (const pattern of patterns) {
    if (path.length <= pattern.length) continue
    let match = true
    for (let i = 0; i < pattern.length; i++) if (pattern[i] !== '*' && pattern[i] !== path[i]) {match = false; break}
    if (!match || (best && best.depth > pattern.length)) continue
    best = {collection: formatDocPath(path.slice(0, pattern.length)), key: path[pattern.length], field: path.slice(pattern.length + 1).map(String).join('.'), depth: pattern.length + 1}
  }
  return best
}

export type ItemChangeKind = 'added' | 'removed' | 'changed' | 'moved'
/** What happened to one item, and which of its fields changed (dotted paths within it, `name.en`, `places.0`). */
export interface ItemChange {collection: string; key: DocKey; change: ItemChangeKind; fields: string[]}
export interface DocumentDiff {
  ops: DocOp[]
  /** Per item, in the order the edits name them. */
  items: ItemChange[]
  /** Changes outside every item (the pack's own fields: `version`, `title`). */
  fields: string[]
}

/** Groups edits by the item they touch. */
export function summarizeDiff(ops: readonly DocOp[], patterns: ItemPatterns): Pick<DocumentDiff, 'items' | 'fields'> {
  const items = new Map<string, ItemChange>(), fields = new Set<string>()
  for (const op of ops) {
    const item = itemOf(op.path, patterns)
    if (!item) {fields.add(op.path.map(String).join('.')); continue}
    const id = item.collection + '\u0000' + String(item.key)
    let change = items.get(id)
    const whole = !item.field
    const kind: ItemChangeKind = whole && op.op === 'insert' ? 'added' : whole && op.op === 'remove' ? 'removed' : whole && op.op === 'move' ? 'moved' : 'changed'
    if (!change) items.set(id, change = {collection: item.collection, key: item.key, change: kind, fields: []})
    else if (change.change === 'moved' && kind === 'changed') change.change = 'changed'
    if (item.field && !change.fields.includes(item.field)) change.fields.push(item.field)
    if (whole && op.op === 'set') change.change = 'changed'
  }
  return {items: [...items.values()], fields: [...fields]}
}

/** The difference of two content packs, edits and report by item (`PACK_ITEMS`). */
export function diffContentPacks(a: ContentPack, b: ContentPack): DocumentDiff {
  const ops = diffDocuments(a, b, {keys: PACK_KEYS})
  return {ops, ...summarizeDiff(ops, PACK_ITEMS)}
}
/** Applies a pack difference (or any edits made with `PACK_KEYS`) to a pack; checks each edit's prior. */
export function applyPackDiff(pack: ContentPack, ops: readonly DocOp[], options: {verify?: boolean} = {}): ContentPack {
  return applyDocOps(pack, ops, {keys: PACK_KEYS, verify: options.verify})
}

// ---------------------------------------------------------------------------------------------------------------------
// Three-way merge.

/**
 * A disagreement of a merge. `both-changed`: both sides changed the base value differently; `delete-change`: one side
 * removed what the other changed; `add-add`: both added different values where the base had none; `order`: both
 * reordered a keyed list differently. `value` is what the merge kept and `resolvedBy` the rule that chose it.
 */
export interface MergeConflict {
  kind: 'both-changed' | 'delete-change' | 'add-add' | 'order'
  path: DocPath
  /** The item and field, when the conflict is inside an item (`ItemPatterns`). */
  collection?: string
  key?: DocKey
  field?: string
  base?: unknown
  ours?: unknown
  theirs?: unknown
  value?: unknown
  resolvedBy: 'ours' | 'theirs' | 'base' | 'provenance' | 'resolver'
}
export interface MergeOptions {
  keys?: KeyRule
  items?: ItemPatterns
  /**
   * Which side a conflict keeps: `ours` (default), `theirs`, `base`, or `provenance`: the side whose field (or item)
   * provenance (`provenanceOf`) is the more confident, then the more recently dated; ours when neither says more.
   */
  prefer?: 'ours' | 'theirs' | 'base' | 'provenance'
  /** Decides a conflict: return the value to keep, or undefined to leave it to `prefer`. Return `MERGE_REMOVE` to keep nothing. */
  resolve?: (conflict: Readonly<Omit<MergeConflict, 'value' | 'resolvedBy'>>) => unknown
  /** Paths (as `formatDocPath` writes them) merged without conflicts: the greater value wins (a later `generatedAt`). */
  volatile?: readonly string[]
}
/** What a resolver returns to keep nothing at a conflicting place. */
export const MERGE_REMOVE: unique symbol = Symbol('orbcraft.merge.remove')
export interface MergeResult<T> {value: T; conflicts: MergeConflict[]}

interface MergeContext {
  options: MergeOptions
  conflicts: MergeConflict[]
  volatile: ReadonlySet<string>
  /** Depth of the deepest volatile path: below it no path is looked up. */
  volatileDepth: number
  /** The ours and theirs versions of the item being merged, for provenance. */
  item?: {ours: unknown; theirs: unknown; address: ItemAddress}
}

/**
 * Merges `ours` and `theirs`, two versions made from `base`: what only one side changed is taken from it, what both
 * changed alike once, and what they changed differently is a conflict, kept by `options.prefer` (or `resolve`) and
 * reported. Objects merge property by property and keyed lists record by record, so two editors who change different
 * fields of one entity do not conflict; other arrays and values merge whole. Inputs are not changed; the result
 * shares what it takes unchanged with them.
 */
export function mergeDocuments<T>(base: T, ours: T, theirs: T, options: MergeOptions = {}): MergeResult<T> {
  const volatile = options.volatile ?? []
  const ctx: MergeContext = {options, conflicts: [], volatile: new Set(volatile), volatileDepth: Math.max(0, ...volatile.map(p => p.split('/').length))}
  const value = merge3(base, ours, theirs, [], ctx)
  return {value: value as T, conflicts: ctx.conflicts}
}

const isObject = (v: unknown): v is Record<string, unknown> => isDocContainer(v) && !Array.isArray(v)
const absent = Symbol('absent')

function merge3(b: unknown, o: unknown, t: unknown, path: DocKey[], ctx: MergeContext): unknown {
  if (o === t) return o
  if (path.length && path.length <= ctx.volatileDepth && ctx.volatile.has(formatDocPath(path))) return o === undefined ? t : t === undefined ? o : String(o) >= String(t) ? o : t
  if (isObject(o) && isObject(t) && (b === undefined || isObject(b))) return mergeObjects(b, o, t, path, ctx)
  if (Array.isArray(o) && Array.isArray(t) && (b === undefined || Array.isArray(b)) && isDocContainer(o) && isDocContainer(t)) {
    const keyed = keyedField(o, t, path, ctx.options.keys)
    const base = (b ?? []) as unknown[]
    if (keyed && (!base.length || keysOf(base, keyed.field))) return mergeKeyed(base, o, t, keyed.field, path, ctx)
  }
  if (same(o, t)) return o
  if (same(b, o)) return t
  if (same(b, t)) return o
  return conflict(b === undefined ? 'add-add' : o === undefined || t === undefined ? 'delete-change' : 'both-changed', b, o, t, path, ctx)
}

function mergeObjects(b: Record<string, unknown> | undefined, o: Record<string, unknown>, t: Record<string, unknown>, path: DocKey[], ctx: MergeContext) {
  const out: Record<string, unknown> = {}
  let sameAsOurs = true
  const keys = Object.keys(o)
  for (const key of Object.keys(t)) if (!Object.prototype.hasOwnProperty.call(o, key)) keys.push(key)
  if (b) for (const key of Object.keys(b)) if (!Object.prototype.hasOwnProperty.call(o, key) && !Object.prototype.hasOwnProperty.call(t, key)) keys.push(key)
  for (const key of keys) {
    const own = (r: Record<string, unknown> | undefined) => r && Object.prototype.hasOwnProperty.call(r, key) ? r[key] : undefined
    const ov = own(o), v = merge3(own(b), ov, own(t), [...path, key], ctx)
    if (v !== ov) sameAsOurs = false
    if (v === undefined) continue
    if (key === '__proto__') Object.defineProperty(out, key, {value: v, enumerable: true, writable: true, configurable: true})
    else out[key] = v
  }
  return sameAsOurs ? o : out
}

function mergeKeyed(b: readonly unknown[], o: readonly unknown[], t: readonly unknown[], field: string, path: DocKey[], ctx: MergeContext): unknown[] {
  const index = (list: readonly unknown[]) => {const m = new Map<string, unknown>(); for (const item of list) m.set((item as Record<string, string>)[field], item); return m}
  const mb = index(b), mo = index(o), mt = index(t)
  const order = (list: readonly unknown[]) => list.map(item => (item as Record<string, string>)[field])
  const kb = order(b), ko = order(o), kt = order(t)
  // Which side's order to follow: the one that reordered the records they share with the base; ours when both did
  // alike or neither did; a conflict when both did differently.
  const common = (keys: readonly string[], other: ReadonlyMap<string, unknown>) => keys.filter(k => other.has(k))
  const reordered = (keys: readonly string[]) => {
    const x = common(keys, mb), y = common(kb, new Map(keys.map(k => [k, 1])))
    return x.some((k, i) => k !== y[i])
  }
  const ro = reordered(ko), rt = reordered(kt)
  let primary = ko, secondary = kt
  if (rt && !ro) {primary = kt; secondary = ko}
  else if (ro && rt) {
    const x = common(ko, mt), y = common(kt, mo)
    if (x.some((k, i) => k !== y[i])) {
      const kept = conflict('order', kb, ko, kt, path, ctx)
      if (kept === kt) {primary = kt; secondary = ko}
    }
  }
  // The keys of the result: the primary order, with the other side's additions after their nearest predecessor.
  const keys = primary.slice(), placed = new Set(keys)
  for (let j = 0; j < secondary.length; j++) {
    const key = secondary[j]
    if (placed.has(key)) continue
    let at = 0
    for (let p = j - 1; p >= 0; p--) {const k = keys.indexOf(secondary[p]); if (k >= 0) {at = k + 1; break}}
    keys.splice(at, 0, key)
    placed.add(key)
  }
  const out: unknown[] = []
  let sameAsOurs = keys.length === o.length
  const patterns = ctx.options.items
  for (const key of keys) {
    const bi = mb.get(key), oi = mo.get(key), ti = mt.get(key)
    let v: unknown
    if (oi === ti) v = oi
    else {
      const itemPath = [...path, key]
      const address = patterns && itemOf([...itemPath, ''], patterns)
      const outer = ctx.item
      if (address && address.depth === itemPath.length) ctx.item = {ours: oi, theirs: ti, address}
      v = oi !== undefined && ti !== undefined && same(oi, ti) ? oi : merge3(bi, oi, ti, itemPath, ctx)
      ctx.item = outer
    }
    if (v === undefined) {sameAsOurs = false; continue}
    if (v !== o[out.length]) sameAsOurs = false
    out.push(v)
  }
  return sameAsOurs ? o as unknown[] : out
}

function conflict(kind: MergeConflict['kind'], b: unknown, o: unknown, t: unknown, path: DocKey[], ctx: MergeContext): unknown {
  const {options} = ctx
  const address = options.items ? itemOf(path, options.items) : undefined
  const report: Omit<MergeConflict, 'value' | 'resolvedBy'> = {
    kind, path: [...path],
    ...(address ? {collection: address.collection, key: address.key, field: address.field} : {}),
    ...(b !== undefined ? {base: b} : {}), ...(o !== undefined ? {ours: o} : {}), ...(t !== undefined ? {theirs: t} : {}),
  }
  let value: unknown = absent, resolvedBy: MergeConflict['resolvedBy'] = options.prefer ?? 'ours'
  if (options.resolve) {
    const chosen = options.resolve(report)
    if (chosen !== undefined) {value = chosen === MERGE_REMOVE ? undefined : chosen; resolvedBy = 'resolver'}
  }
  if (value === absent) {
    const prefer = options.prefer ?? 'ours'
    if (prefer === 'theirs') value = t
    else if (prefer === 'base') value = b
    else if (prefer === 'provenance') {
      const side = byProvenance(ctx, address)
      value = side === 'theirs' ? t : o
    } else value = o
  }
  ctx.conflicts.push({...report, ...(value !== undefined ? {value} : {}), resolvedBy})
  return value
}

/** Which side's provenance is the stronger for the field in conflict. */
function byProvenance(ctx: MergeContext, address: ItemAddress | undefined): 'ours' | 'theirs' {
  const item = ctx.item
  if (!item || !address) return 'ours'
  const field = address.field || undefined
  const po = provenanceOf(item.ours, field), pt = provenanceOf(item.theirs, field)
  const ro = provenanceRank(po?.confidence), rt = provenanceRank(pt?.confidence)
  if (rt !== ro) return rt > ro ? 'theirs' : 'ours'
  if (pt?.date && (!po?.date || pt.date > po.date)) return 'theirs'
  return 'ours'
}

export interface PackMergeResult {
  pack: ContentPack
  conflicts: MergeConflict[]
  /** What the merge changed relative to ours, by item. */
  changes: DocumentDiff
}
/**
 * The three-way merge of content packs (`mergeDocuments` with `PACK_KEYS` and `PACK_ITEMS`); `generatedAt` is
 * volatile (the later wins). The result is not validated: a side may have removed a claim the other cites, so run
 * `validateContentPack` on it before saving.
 */
export function mergeContentPacks3(base: ContentPack, ours: ContentPack, theirs: ContentPack, options: Omit<MergeOptions, 'keys' | 'items'> = {}): PackMergeResult {
  const {value, conflicts} = mergeDocuments(base, ours, theirs, {volatile: ['generatedAt'], ...options, keys: PACK_KEYS, items: PACK_ITEMS})
  return {pack: value, conflicts, changes: diffContentPacks(ours, value)}
}

/** One line per conflict for logs and terminals: `entities/x name.en: both-changed (kept ours)`. */
export function formatMergeConflict(conflict: MergeConflict): string {
  const where = conflict.collection !== undefined ? `${conflict.collection}/${String(conflict.key)}${conflict.field ? ' ' + conflict.field : ''}` : formatDocPath(conflict.path) || '(document)'
  return `${where}: ${conflict.kind} (kept ${conflict.resolvedBy})`
}
