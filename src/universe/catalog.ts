// Star catalogues supplied by the host (0.51, docs/guides/universe.md#星表). The library ships no catalogue: a site
// fetches its own Hipparcos or Gaia subset (and keeps its licence notice) and hands the bytes or a URL to
// `loadStarCatalog`. What comes back is a struct of arrays in heliocentric ICRS parsecs, sorted brightest first,
// with flags that say which values were measured and which were filled in.
import {inflateBytes, isGzip} from '../data/gzip'
import {equatorialDirection} from './frames'
import {absoluteMagnitude, gaiaGToV} from './photometry'
import {PARSEC_M} from './units'

/** What a catalogue's values are. `catalog`: measured, from a host file; `synthetic`: a test fixture; `procedural`: generated (illustrative). */
export type StarCatalogKind = 'catalog' | 'synthetic' | 'procedural'

export const STAR_DISTANCE_KNOWN = 1
export const STAR_COLOUR_KNOWN = 2
/** V was converted from Gaia G (`gaiaGToV`). */
export const STAR_V_FROM_G = 4

export interface StarCatalog {
  readonly kind: StarCatalogKind
  /** Where the values came from, e.g. "Hipparcos (host file)". */
  readonly source: string
  readonly count: number
  /** Catalogue identifiers (HIP number, Gaia source_id); 0 when absent. */
  readonly ids: BigUint64Array
  /** Heliocentric ICRS x, y, z in parsecs, interleaved. */
  readonly positionsPc: Float64Array
  /** Apparent V magnitude from the Sun. */
  readonly magnitude: Float32Array
  /** Absolute V magnitude (from the parallax distance, or the placeholder distance when unknown). */
  readonly absoluteMagnitude: Float32Array
  /** Johnson B−V; NaN when unknown. */
  readonly bv: Float32Array
  /** `STAR_DISTANCE_KNOWN | STAR_COLOUR_KNOWN | STAR_V_FROM_G` per star. */
  readonly flags: Uint8Array
}

export interface StarColumns {
  readonly id?: string
  readonly ra: string
  readonly dec: string
  readonly parallax?: string
  /** Johnson V, or Gaia G with `gaia: true`. */
  readonly magnitude: string
  readonly bv?: string
  readonly bpRp?: string
  /** `magnitude` is Gaia G: V comes from it and `bpRp` (`gaiaGToV`). */
  readonly gaia?: boolean
}

/** Column names of the common exports, matched without case. */
export const STAR_COLUMN_PRESETS = /* @__PURE__ */ Object.freeze({
  /** A Hipparcos (ESA 1997, I/239) table with a header row, as VizieR exports it. */
  hipparcos: {id: 'HIP', ra: 'RAdeg|RA_ICRS|ra', dec: 'DEdeg|DE_ICRS|dec', parallax: 'Plx|parallax', magnitude: 'Vmag', bv: 'B-V|BV|b_v'},
  /** A Gaia archive export (gaia_source columns). */
  gaia: {id: 'source_id', ra: 'ra', dec: 'dec', parallax: 'parallax', magnitude: 'phot_g_mean_mag', bpRp: 'bp_rp', gaia: true},
} satisfies Record<string, StarColumns>)

/**
 * Fields of the headerless `hip_main.dat` (pipe-separated) as its ReadMe numbers them: H1 HIP, H5 Vmag, H8 RAdeg,
 * H9 DEdeg, H11 Plx (mas), H37 B−V.
 */
export const HIP_MAIN_FIELDS = /* @__PURE__ */ Object.freeze({id: 1, magnitude: 5, ra: 8, dec: 9, parallax: 11, bv: 37})

export interface StarTableOptions {
  /** 'hipparcos', 'gaia', 'hip_main' (headerless pipe file) or explicit columns. Default: 'hipparcos' or 'gaia' by the header. */
  readonly format?: 'hipparcos' | 'gaia' | 'hip_main' | StarColumns
  /** Field separator; default the first of '|', tab, ',' found in the header line, else runs of spaces. */
  readonly delimiter?: string
  /** Keep stars no fainter than this apparent V (default all). */
  readonly magnitudeLimit?: number
  /** Keep at most this many stars, the brightest (default all). */
  readonly maxStars?: number
  /**
   * Parallaxes below this many milliarcseconds (or with relative error unknown and ≤ 0) are treated as unknown
   * (default 0.1 mas, 10 kpc).
   */
  readonly minParallaxMas?: number
  /** Distance given to stars without a usable parallax, parsecs (default 1 000); their flags say so. */
  readonly unknownDistancePc?: number
  /** Gaia G_BP − G_RP → B−V. No conversion ships with the library; without one the colour stays unknown. */
  readonly bpRpToBv?: (bpRp: number) => number
  /** What the values are (default 'catalog'). */
  readonly kind?: StarCatalogKind
  /** Source label (default from the format). */
  readonly source?: string
}

const splitLine = (line: string, delimiter: string | undefined) => delimiter ? line.split(delimiter) : line.trim().split(/\s+/)

function findColumn(header: string[], names: string | undefined): number {
  if (!names) return -1
  const wanted = names.split('|').map(n => n.toLowerCase())
  return header.findIndex(h => wanted.includes(h.trim().toLowerCase()))
}

interface Row {id: bigint; ra: number; dec: number; parallax: number; magnitude: number; bv: number; bpRp: number}

/** Parses a text table into a catalogue (no I/O). Rows without position or magnitude are skipped. */
export function parseStarTable(text: string, options: StarTableOptions = {}): StarCatalog {
  const lines = text.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'))
  const rows: Row[] = []
  const num = (s: string | undefined) => {const t = s?.trim(); return t ? Number(t) : Number.NaN}
  const big = (s: string | undefined) => {const t = s?.trim(); return t && /^\d+$/.test(t) ? BigInt(t) : 0n}
  let gaia = false, label = 'host file'
  if (options.format === 'hip_main') {
    label = 'Hipparcos hip_main (host file)'
    const f = HIP_MAIN_FIELDS
    for (const line of lines) {
      const c = line.split('|')
      rows.push({id: big(c[f.id]), ra: num(c[f.ra]), dec: num(c[f.dec]), parallax: num(c[f.parallax]), magnitude: num(c[f.magnitude]), bv: num(c[f.bv]), bpRp: Number.NaN})
    }
  } else {
    const head = lines.shift() ?? ''
    const delimiter = options.delimiter ?? (['|', '\t', ','].find(d => head.includes(d)))
    const header = splitLine(head, delimiter)
    let columns: StarColumns
    if (typeof options.format === 'object') {columns = options.format; gaia = !!columns.gaia}
    else {
      const preset = options.format ?? (findColumn(header, 'phot_g_mean_mag') >= 0 ? 'gaia' : 'hipparcos')
      columns = STAR_COLUMN_PRESETS[preset]
      gaia = preset === 'gaia'
      label = preset === 'gaia' ? 'Gaia (host file)' : 'Hipparcos (host file)'
    }
    const at = {
      id: findColumn(header, columns.id), ra: findColumn(header, columns.ra), dec: findColumn(header, columns.dec),
      parallax: findColumn(header, columns.parallax), magnitude: findColumn(header, columns.magnitude),
      bv: findColumn(header, columns.bv), bpRp: findColumn(header, columns.bpRp),
    }
    if (at.ra < 0 || at.dec < 0 || at.magnitude < 0) throw new Error(`Star table lacks ${['ra', 'dec', 'magnitude'].filter(k => at[k as 'ra'] < 0).join(', ')} columns`)
    for (const line of lines) {
      const c = splitLine(line, delimiter)
      const get = (i: number) => i >= 0 ? c[i] : undefined
      rows.push({id: big(get(at.id)), ra: num(get(at.ra)), dec: num(get(at.dec)), parallax: num(get(at.parallax)),
        magnitude: num(get(at.magnitude)), bv: num(get(at.bv)), bpRp: num(get(at.bpRp))})
    }
  }
  return buildCatalog(rows, gaia, {...options, source: options.source ?? label})
}

function buildCatalog(rows: Row[], gaia: boolean, options: StarTableOptions): StarCatalog {
  const minPlx = options.minParallaxMas ?? .1, unknownPc = options.unknownDistancePc ?? 1000
  const limit = options.magnitudeLimit ?? Number.POSITIVE_INFINITY
  type Star = {id: bigint; x: number; y: number; z: number; v: number; M: number; bv: number; flags: number}
  const stars: Star[] = []
  const dir = new Float64Array(3)
  for (const r of rows) {
    if (!Number.isFinite(r.ra) || !Number.isFinite(r.dec) || !Number.isFinite(r.magnitude)) continue
    let flags = 0, v = r.magnitude, bv = r.bv
    if (gaia) {
      if (Number.isFinite(r.bpRp)) {v = gaiaGToV(r.magnitude, r.bpRp); flags |= STAR_V_FROM_G}
      bv = Number.isFinite(r.bpRp) && options.bpRpToBv ? options.bpRpToBv(r.bpRp) : Number.NaN
    }
    if (!(v <= limit)) continue
    if (Number.isFinite(bv)) flags |= STAR_COLOUR_KNOWN
    let distance = unknownPc
    if (r.parallax >= minPlx) {distance = 1000 / r.parallax; flags |= STAR_DISTANCE_KNOWN}
    equatorialDirection(r.ra, r.dec, dir)
    stars.push({id: r.id, x: dir[0] * distance, y: dir[1] * distance, z: dir[2] * distance, v,
      M: absoluteMagnitude(v, distance * PARSEC_M), bv, flags})
  }
  stars.sort((a, b) => a.v - b.v)
  if (options.maxStars !== undefined && stars.length > options.maxStars) stars.length = Math.max(0, options.maxStars)
  const n = stars.length
  const catalog = emptyCatalog(n, options.kind ?? 'catalog', options.source ?? 'host file')
  stars.forEach((s, i) => {
    catalog.ids[i] = s.id
    catalog.positionsPc[i * 3] = s.x; catalog.positionsPc[i * 3 + 1] = s.y; catalog.positionsPc[i * 3 + 2] = s.z
    catalog.magnitude[i] = s.v; catalog.absoluteMagnitude[i] = s.M; catalog.bv[i] = s.bv; catalog.flags[i] = s.flags
  })
  return catalog
}

/** A catalogue of `count` zeroed stars. */
export function emptyCatalog(count: number, kind: StarCatalogKind, source: string): StarCatalog {
  return {kind, source, count, ids: new BigUint64Array(count), positionsPc: new Float64Array(count * 3), magnitude: new Float32Array(count),
    absoluteMagnitude: new Float32Array(count), bv: new Float32Array(count), flags: new Uint8Array(count)}
}

const MAGIC = 'OCSTAR1\0'

/**
 * Compact binary form (little-endian): "OCSTAR1\0", uint32 count, uint32 kind (0 catalog, 1 synthetic, 2 procedural),
 * uint32 source length and its UTF-8 bytes padded to 8; then per star arrays: uint64 ids, float32 x/y/z parsecs
 * (relative error 6×10⁻⁸), float32 V, float32 absolute V, float32 B−V, uint8 flags: 33 bytes a star.
 */
export function encodeStarCatalog(catalog: StarCatalog): Uint8Array {
  const n = catalog.count, source = new TextEncoder().encode(catalog.source)
  const head = 20 + Math.ceil(source.length / 8) * 8
  const size = head + n * 8 + n * 12 + n * 12 + n
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer)
  for (let i = 0; i < 8; i++) bytes[i] = MAGIC.charCodeAt(i)
  view.setUint32(8, n, true)
  view.setUint32(12, ['catalog', 'synthetic', 'procedural'].indexOf(catalog.kind), true)
  view.setUint32(16, source.length, true)
  bytes.set(source, 20)
  let o = head
  for (let i = 0; i < n; i++, o += 8) view.setBigUint64(o, catalog.ids[i], true)
  for (let i = 0; i < n * 3; i++, o += 4) view.setFloat32(o, catalog.positionsPc[i], true)
  for (const array of [catalog.magnitude, catalog.absoluteMagnitude, catalog.bv]) for (let i = 0; i < n; i++, o += 4) view.setFloat32(o, array[i], true)
  bytes.set(catalog.flags.subarray(0, n), o)
  return bytes
}

export function isEncodedStarCatalog(bytes: Uint8Array): boolean {
  if (bytes.length < 20) return false
  for (let i = 0; i < 8; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return false
  return true
}

export function decodeStarCatalog(bytes: Uint8Array): StarCatalog {
  if (!isEncodedStarCatalog(bytes)) throw new Error('Not an OCSTAR1 star catalogue')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const n = view.getUint32(8, true), kind = (['catalog', 'synthetic', 'procedural'] as const)[view.getUint32(12, true)] ?? 'catalog'
  const sourceLength = view.getUint32(16, true)
  const head = 20 + Math.ceil(sourceLength / 8) * 8
  if (bytes.length < head + n * 33) throw new Error('Truncated OCSTAR1 star catalogue')
  const catalog = emptyCatalog(n, kind, new TextDecoder().decode(bytes.subarray(20, 20 + sourceLength)))
  let o = head
  for (let i = 0; i < n; i++, o += 8) catalog.ids[i] = view.getBigUint64(o, true)
  for (let i = 0; i < n * 3; i++, o += 4) catalog.positionsPc[i] = view.getFloat32(o, true)
  for (const array of [catalog.magnitude, catalog.absoluteMagnitude, catalog.bv]) for (let i = 0; i < n; i++, o += 4) array[i] = view.getFloat32(o, true)
  catalog.flags.set(bytes.subarray(o, o + n))
  return catalog
}

export interface LoadStarCatalogOptions extends StarTableOptions {
  readonly signal?: AbortSignal
  /** Refuse inputs larger than this many bytes after inflation (default 256 MiB). */
  readonly maxBytes?: number
  /** fetch to use for URLs (default globalThis.fetch). */
  readonly fetch?: typeof fetch
}

/**
 * Loads a host-supplied catalogue: a URL, a Response, a Blob or bytes, gzip or not, as an OCSTAR1 binary or a text
 * table (`parseStarTable`). Nothing is cached or bundled by the library.
 */
export async function loadStarCatalog(input: string | URL | Response | Blob | ArrayBuffer | Uint8Array, options: LoadStarCatalogOptions = {}): Promise<StarCatalog> {
  let bytes: Uint8Array
  if (typeof input === 'string' || input instanceof URL) {
    const response = await (options.fetch ?? fetch)(input, {signal: options.signal})
    if (!response.ok) throw new Error(`Star catalogue request failed: ${response.status}`)
    bytes = new Uint8Array(await response.arrayBuffer())
  } else if (input instanceof Uint8Array) bytes = input
  else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input)
  else bytes = new Uint8Array(await input.arrayBuffer())
  options.signal?.throwIfAborted()
  if (isGzip(bytes)) bytes = await inflateBytes(bytes)
  const max = options.maxBytes ?? 256 * 1024 * 1024
  if (bytes.length > max) throw new RangeError(`Star catalogue is ${bytes.length} bytes, over the ${max} byte limit`)
  if (isEncodedStarCatalog(bytes)) {
    const catalog = decodeStarCatalog(bytes)
    return options.magnitudeLimit !== undefined || options.maxStars !== undefined ? selectStars(catalog, options) : catalog
  }
  return parseStarTable(new TextDecoder().decode(bytes), options)
}

/** The stars of `catalog` no fainter than `magnitudeLimit`, at most `maxStars` (brightest first), as a new catalogue. */
export function selectStars(catalog: StarCatalog, options: {magnitudeLimit?: number; maxStars?: number}): StarCatalog {
  const order = Array.from({length: catalog.count}, (_, i) => i)
    .filter(i => catalog.magnitude[i] <= (options.magnitudeLimit ?? Number.POSITIVE_INFINITY))
    .sort((a, b) => catalog.magnitude[a] - catalog.magnitude[b])
  if (options.maxStars !== undefined) order.length = Math.min(order.length, options.maxStars)
  const out = emptyCatalog(order.length, catalog.kind, catalog.source)
  order.forEach((j, i) => {
    out.ids[i] = catalog.ids[j]
    out.positionsPc.set(catalog.positionsPc.subarray(j * 3, j * 3 + 3), i * 3)
    out.magnitude[i] = catalog.magnitude[j]; out.absoluteMagnitude[i] = catalog.absoluteMagnitude[j]
    out.bv[i] = catalog.bv[j]; out.flags[i] = catalog.flags[j]
  })
  return out
}

/** Bytes a catalogue holds in memory (its typed arrays). */
export function catalogBytes(catalog: StarCatalog): number {
  return catalog.ids.byteLength + catalog.positionsPc.byteLength + catalog.magnitude.byteLength + catalog.absoluteMagnitude.byteLength
    + catalog.bv.byteLength + catalog.flags.byteLength
}
