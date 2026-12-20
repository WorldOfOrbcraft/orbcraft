/**
 * Canonical JSON for reproducibility hashes: object keys sorted by UTF-16 code unit, no whitespace, numbers in the
 * shortest round-trip form JSON.stringify gives, `undefined` members dropped. Non-finite numbers, functions, typed
 * arrays and cycles are rejected so a hash always names a replayable value.
 */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>()
  const write = (v: unknown): string => {
    if (v === null) return 'null'
    switch (typeof v) {
      case 'string': case 'boolean': return JSON.stringify(v)
      case 'number':
        if (!Number.isFinite(v)) throw TypeError('Canonical JSON needs finite numbers')
        return JSON.stringify(Object.is(v, -0) ? 0 : v)
      case 'object': break
      default: throw TypeError('Canonical JSON cannot encode ' + typeof v)
    }
    const o = v as object
    if (seen.has(o)) throw TypeError('Canonical JSON cannot encode cycles')
    if (ArrayBuffer.isView(o)) throw TypeError('Canonical JSON cannot encode typed arrays')
    seen.add(o)
    let out: string
    if (Array.isArray(o)) out = '[' + o.map(item => item === undefined ? 'null' : write(item)).join(',') + ']'
    else {
      const proto = Object.getPrototypeOf(o)
      if (proto !== Object.prototype && proto !== null) throw TypeError('Canonical JSON needs plain objects')
      const keys = Object.keys(o).filter(k => (o as Record<string, unknown>)[k] !== undefined).sort()
      out = '{' + keys.map(k => JSON.stringify(k) + ':' + write((o as Record<string, unknown>)[k])).join(',') + '}'
    }
    seen.delete(o)
    return out
  }
  return write(value)
}

/** Pick `keys` that are present, in sorted order, for dependency hashing. */
export function pick(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of [...keys].sort()) if (value[key] !== undefined) out[key] = value[key]
  return out
}
