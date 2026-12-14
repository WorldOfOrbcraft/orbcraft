export const byteCount = 32768

export function fields(row:Record<string,unknown>) {
  return [row.id, row.designation, row.name, row.naifId, ...(Array.isArray(row.aliases) ? row.aliases : [])]
    .filter(value => typeof value === 'string' || typeof value === 'number')
    .map(value => String(value).trim().toLowerCase())
}

// Double hashing selects four bits in the fixed-size filter for each shard.
export function bits(term:string) {
  let a = 5381, b = 2166136261
  for (let i = 0; i < term.length; i++) {
    a = Math.imul(a, 33) ^ term.charCodeAt(i)
    b = Math.imul(b ^ term.charCodeAt(i), 16777619)
  }
  return [0, 1, 2, 3].map(i => (a + i * (b | 1)) & (byteCount * 8 - 1))
}
