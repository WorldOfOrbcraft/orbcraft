/**
 * Values that `JSON.stringify` writes exactly as they are once their keys are sorted: arrays and
 * objects with the ordinary prototype and no `toJSON`. Others (dates, class instances, boxed
 * primitives) go through the generic copy.
 */
export function isPlainArray(value: object): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && typeof (value as {toJSON?: unknown}).toJSON !== 'function'
}
export function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) && typeof (value as {toJSON?: unknown}).toJSON !== 'function'
}
function sortedKeys(keys: string[]): boolean {
  for (let i = 1; i < keys.length; i++) if (!(keys[i - 1] < keys[i])) return false
  return true
}
/** The generic copy: sorted keys, undefined values dropped, arrays mapped. */
function canonicalCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalCopy)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, canonicalCopy((value as Record<string, unknown>)[k])]))
  return value
}
/**
 * Same JSON text as `canonicalCopy`, but copy-on-write: a plain array or object whose keys are
 * already sorted and whose children need no change is returned as is, because `JSON.stringify`
 * writes it identically (undefined values are skipped either way). Packs written by
 * `serializeContentPack` are already canonical, so most of them are not copied at all.
 */
// 0.48: the loops test for a leaf (string, number, boolean, null, undefined) before calling, since most values of a pack
// are leaves and come back unchanged; an array's holes read undefined and are kept the same way (no `in` test).
function canonical(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (isPlainArray(value)) {
    let out: unknown[] | undefined
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      if (typeof item !== 'object' || item === null) continue
      const next = canonical(item)
      if (next !== item) (out ??= value.slice())[i] = next
    }
    return out ?? value
  }
  if (!isPlainObject(value)) return canonicalCopy(value)
  const keys = Object.keys(value)
  if (sortedKeys(keys)) {
    let changed = -1, next: unknown
    for (let i = 0; i < keys.length; i++) {
      const item = value[keys[i]]
      if (typeof item !== 'object' || item === null) continue
      next = canonical(item)
      if (next !== item) {changed = i; break}
    }
    if (changed < 0) return value
    const out: Record<string, unknown> = {}
    for (let i = 0; i < keys.length; i++) {
      const item = value[keys[i]]
      if (item !== undefined) define(out, keys[i], i < changed ? item : i === changed ? next : canonical(item))
    }
    return out
  }
  const sorted = sortedOrder(keys)
  const out: Record<string, unknown> = {}
  for (const key of sorted) {
    const item = value[key]
    if (item !== undefined) define(out, key, canonical(item))
  }
  return out
}
/**
 * `keys.sort()` for the keys of one object (0.47.0): an insertion sort up to 24 keys, which an object of a pack has,
 * the default sort above. Both order by UTF-16 code units (`<` on strings is the default sort's comparison), and the
 * keys of an object are distinct, so the order is the same; the default sort cost a quarter of serializing a pack
 * with unsorted keys.
 */
function sortKeys(keys: string[]) {
  if (keys.length > 24) {keys.sort(); return}
  for (let i = 1; i < keys.length; i++) {
    const key = keys[i]
    let j = i - 1
    while (j >= 0 && keys[j] > key) {keys[j + 1] = keys[j]; j--}
    keys[j + 1] = key
  }
}
/**
 * 0.48: the sorted order of the key lists met before, up to eight per first key and 256 lists in all. The objects of a
 * pack share a few key lists (the objects of one kind are written alike), and a list is told by comparing its keys,
 * which is quick for the same strings; sorting each object's keys was a quarter of making canonical a pack with
 * unsorted keys. The output is that of sorting every list.
 */
const sortedOrders = new Map<string, {keys: string[]; sorted: string[]}[]>()
let orderCount = 0
function sortedOrder(keys: string[]): string[] {
  const first = keys[0], n = keys.length
  let known = sortedOrders.get(first)
  if (known) for (let k = 0; k < known.length; k++) {
    const entry = known[k], other = entry.keys
    if (other.length !== n) continue
    let i = 1
    while (i < n && other[i] === keys[i]) i++
    if (i === n) return entry.sorted
  }
  const sorted = keys.slice()
  sortKeys(sorted)
  if (orderCount === 256) {sortedOrders.clear(); orderCount = 0; known = undefined}
  if (!known) sortedOrders.set(first, known = [])
  if (known.length === 8) known.pop(); else orderCount++
  known.unshift({keys, sorted})
  return sorted
}
/** Own data property, as `Object.fromEntries` creates it (also for a `__proto__` key). */
function define(target: Record<string, unknown>, key: string, value: unknown) {
  if (key === '__proto__') Object.defineProperty(target, key, {value, enumerable: true, writable: true, configurable: true})
  else target[key] = value
}
/** Canonical comparison for records and policies within packs. */
export function serializeContentValue(value: unknown, indent?: number): string {
  return JSON.stringify(canonical(value), null, indent)
}
