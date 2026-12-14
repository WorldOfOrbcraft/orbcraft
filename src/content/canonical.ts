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
function canonical(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (isPlainArray(value)) {
    let out: unknown[] | undefined
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) continue
      const item = value[i], next = canonical(item)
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
  keys.sort()
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const item = value[key]
    if (item !== undefined) define(out, key, canonical(item))
  }
  return out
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
