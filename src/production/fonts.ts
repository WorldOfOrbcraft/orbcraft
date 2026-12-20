/**
 * Just enough OpenType to embed a host-supplied font in a PDF so labels in any script stay real text: table directory
 * (also one face of a .ttc collection), `cmap` formats 4 and 12, advance widths, metrics, the PostScript name, and a
 * glyph subset for TrueType outlines that keeps glyph ids stable (unused glyphs become empty). CFF-outline fonts embed
 * whole. Reference: the OpenType specification 1.9 (Microsoft / ISO/IEC 14496-22), tables cmap, head, hhea, hmtx,
 * loca, glyf, name.
 */
export interface SfntFont {
  /** Standalone sfnt bytes of the chosen face. */
  bytes: Uint8Array
  name: string
  unitsPerEm: number
  ascent: number
  descent: number
  bbox: [number, number, number, number]
  outlines: 'truetype' | 'cff'
  glyphOf(codePoint: number): number
  advance(glyph: number): number
}

interface Table {offset: number; length: number}
const tag = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3))

function directory(view: DataView, at: number) {
  const count = view.getUint16(at + 4)
  const tables = new Map<string, Table>()
  for (let i = 0; i < count; i++) {
    const r = at + 12 + 16*i
    tables.set(tag(view, r), {offset: view.getUint32(r + 8), length: view.getUint32(r + 12)})
  }
  return {flavor: view.getUint32(at), tables}
}

/** Rebuild an sfnt from tables (sorted tags, 4-byte aligned, checksums recomputed). */
export function buildSfnt(flavor: number, tables: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const tags = [...tables.keys()].sort()
  const n = tags.length
  let size = 12 + 16*n
  for (const t of tags) size += (tables.get(t)!.length + 3) & ~3
  const out = new Uint8Array(size), view = new DataView(out.buffer)
  const pow = 2 ** Math.floor(Math.log2(n))
  view.setUint32(0, flavor); view.setUint16(4, n); view.setUint16(6, pow*16); view.setUint16(8, Math.log2(pow)); view.setUint16(10, n*16 - pow*16)
  let offset = 12 + 16*n
  tags.forEach((t, i) => {
    const data = tables.get(t)!, r = 12 + 16*i
    for (let k = 0; k < 4; k++) view.setUint8(r + k, t.charCodeAt(k))
    out.set(data, offset)
    let sum = 0
    for (let k = 0; k < data.length; k += 4) sum = (sum + ((out[offset + k] << 24 | out[offset + k + 1] << 16 | out[offset + k + 2] << 8 | out[offset + k + 3]) >>> 0)) >>> 0
    view.setUint32(r + 4, sum); view.setUint32(r + 8, offset); view.setUint32(r + 12, data.length)
    offset += (data.length + 3) & ~3
  })
  return out
}

/** Parse a .ttf, .otf or one face (`index`) of a .ttc. */
export function parseFont(input: Uint8Array, index = 0): SfntFont {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  let at = 0
  if (tag(view, 0) === 'ttcf') {
    const faces = view.getUint32(8)
    if (!Number.isInteger(index) || index < 0 || index >= faces) throw RangeError('Font collection has ' + faces + ' faces')
    at = view.getUint32(12 + 4*index)
  }
  const {flavor, tables} = directory(view, at)
  if (flavor !== 0x00010000 && flavor !== 0x4f54544f && flavor !== 0x74727565) throw Error('Not an OpenType font')
  const need = (name: string) => {
    const t = tables.get(name)
    if (!t || t.offset + t.length > input.length) throw Error('Font lacks the ' + name + ' table')
    return t
  }
  const slice = (name: string) => { const t = need(name); return input.subarray(t.offset, t.offset + t.length) }
  const head = need('head'), hhea = need('hhea'), hmtx = need('hmtx'), maxp = need('maxp')
  const unitsPerEm = view.getUint16(head.offset + 18)
  const bbox: [number, number, number, number] = [view.getInt16(head.offset + 36), view.getInt16(head.offset + 38), view.getInt16(head.offset + 40), view.getInt16(head.offset + 42)]
  const ascent = view.getInt16(hhea.offset + 4), descent = view.getInt16(hhea.offset + 6)
  const metrics = view.getUint16(hhea.offset + 34), glyphs = view.getUint16(maxp.offset + 4)
  const advances = new Uint16Array(glyphs)
  for (let g = 0; g < glyphs; g++) advances[g] = view.getUint16(hmtx.offset + 4*Math.min(g, metrics - 1))
  const lookup = cmap(view, need('cmap').offset)
  // A standalone copy of the face; collections share tables, so copy each one out.
  const copies = new Map<string, Uint8Array>()
  for (const name of tables.keys()) copies.set(name, slice(name).slice())
  return {
    bytes: buildSfnt(flavor, copies), name: postscriptName(view, tables.get('name')) ?? 'EmbeddedFont', unitsPerEm, ascent, descent, bbox,
    outlines: tables.has('CFF ') || tables.has('CFF2') ? 'cff' : 'truetype',
    glyphOf: lookup, advance: g => advances[g] ?? advances[0] ?? 0,
  }
}

function cmap(view: DataView, at: number): (cp: number) => number {
  const count = view.getUint16(at + 2)
  let best: {offset: number; format: number; rank: number} | undefined
  for (let i = 0; i < count; i++) {
    const platform = view.getUint16(at + 4 + 8*i), encoding = view.getUint16(at + 6 + 8*i)
    const offset = at + view.getUint32(at + 8 + 8*i), format = view.getUint16(offset)
    const rank = format === 12 && (platform === 3 && encoding === 10 || platform === 0) ? 3 :
      format === 4 && (platform === 3 && encoding === 1 || platform === 0) ? 2 : 0
    if (rank && (!best || rank > best.rank)) best = {offset, format, rank}
  }
  if (!best) throw Error('Font has no Unicode cmap')
  const o = best.offset
  if (best.format === 12) {
    const groups = view.getUint32(o + 12)
    return cp => {
      let lo = 0, hi = groups - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, g = o + 16 + 12*mid
        const start = view.getUint32(g), end = view.getUint32(g + 4)
        if (cp < start) hi = mid - 1
        else if (cp > end) lo = mid + 1
        else return view.getUint32(g + 8) + cp - start
      }
      return 0
    }
  }
  const segs = view.getUint16(o + 6)/2
  const ends = o + 14, starts = ends + 2*segs + 2, deltas = starts + 2*segs, ranges = deltas + 2*segs
  return cp => {
    if (cp > 0xffff) return 0
    for (let i = 0; i < segs; i++) {
      if (view.getUint16(ends + 2*i) < cp) continue
      const start = view.getUint16(starts + 2*i)
      if (start > cp) return 0
      const delta = view.getInt16(deltas + 2*i), range = view.getUint16(ranges + 2*i)
      if (!range) return (cp + delta) & 0xffff
      const g = view.getUint16(ranges + 2*i + range + 2*(cp - start))
      return g ? (g + delta) & 0xffff : 0
    }
    return 0
  }
}

function postscriptName(view: DataView, table?: Table) {
  if (!table) return undefined
  const at = table.offset, count = view.getUint16(at + 2), strings = at + view.getUint16(at + 4)
  for (let i = 0; i < count; i++) {
    const r = at + 6 + 12*i
    if (view.getUint16(r + 6) !== 6) continue
    const platform = view.getUint16(r), length = view.getUint16(r + 8), offset = strings + view.getUint16(r + 10)
    let s = ''
    if (platform === 3 || platform === 0) for (let k = 0; k + 1 < length; k += 2) s += String.fromCharCode(view.getUint16(offset + k))
    else for (let k = 0; k < length; k++) s += String.fromCharCode(view.getUint8(offset + k))
    s = s.replace(/[^\x21-\x7e]|[()<>[\]{}/%#]/g, '')
    if (s) return s.slice(0, 63)
  }
  return undefined
}

/**
 * TrueType subset for PDF embedding (FontFile2 with CIDToGIDMap /Identity): only the tables a PDF reader uses, with
 * every glyph outside `used` (and their composite parts) emptied, so glyph ids stay valid. CFF fonts return unchanged.
 */
export function subsetTrueType(font: SfntFont, used: Iterable<number>): Uint8Array {
  if (font.outlines !== 'truetype') return font.bytes
  const view = new DataView(font.bytes.buffer, font.bytes.byteOffset, font.bytes.byteLength)
  const {tables} = directory(view, 0)
  const get = (name: string) => { const t = tables.get(name); return t && font.bytes.subarray(t.offset, t.offset + t.length) }
  const head = get('head')!.slice(), loca = get('loca'), glyf = get('glyf'), maxp = get('maxp')
  if (!loca || !glyf || !maxp) throw Error('TrueType font lacks loca, glyf or maxp')
  const hv = new DataView(head.buffer), long = hv.getInt16(50) === 1
  const lv = new DataView(loca.buffer, loca.byteOffset, loca.byteLength)
  const count = new DataView(maxp.buffer, maxp.byteOffset).getUint16(4)
  const at = (g: number) => long ? lv.getUint32(4*g) : 2*lv.getUint16(2*g)
  const gv = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength)
  const keep = new Set<number>([0])
  const stack = [...used]
  while (stack.length) {
    const g = stack.pop()!
    if (g < 0 || g >= count || keep.has(g) && g !== 0) continue
    keep.add(g)
    const start = at(g), end = at(g + 1)
    if (end - start < 10 || gv.getInt16(start) >= 0) continue
    // Composite glyph: walk its components.
    let p = start + 10
    for (;;) {
      const flags = gv.getUint16(p), part = gv.getUint16(p + 2)
      if (!keep.has(part)) stack.push(part)
      p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0)
      if (!(flags & 0x20)) break
    }
  }
  const parts: Uint8Array[] = []
  const offsets = new Uint32Array(count + 1)
  let size = 0
  for (let g = 0; g < count; g++) {
    offsets[g] = size
    if (!keep.has(g)) continue
    const data = glyf.subarray(at(g), at(g + 1))
    parts.push(data)
    size += data.length
    if (size & 3) { const pad = 4 - (size & 3); parts.push(new Uint8Array(pad)); size += pad }
  }
  offsets[count] = size
  const newGlyf = new Uint8Array(size)
  let o = 0
  for (const p of parts) { newGlyf.set(p, o); o += p.length }
  const newLoca = new Uint8Array(4*(count + 1)), nl = new DataView(newLoca.buffer)
  offsets.forEach((v, i) => nl.setUint32(4*i, v))
  hv.setInt16(50, 1)
  hv.setUint32(8, 0) // checkSumAdjustment: readers embedding in PDF do not check it
  const out = new Map<string, Uint8Array>([['head', head], ['loca', newLoca], ['glyf', newGlyf]])
  for (const name of ['hhea', 'hmtx', 'maxp', 'cvt ', 'fpgm', 'prep']) { const t = get(name); if (t) out.set(name, t) }
  return buildSfnt(0x00010000, out)
}
