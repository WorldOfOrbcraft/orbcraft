import {encodeArcs} from '../native/regions'
import type {MultiPolygon, Polygon} from '../core/geojson'
import type {RegionLayer} from './types'
import type {DetailLevels} from './simplify'
import type {TopologyProblem} from './regions'
import {buildRegionTopology, REGION_TOPOLOGY_FORMAT, topologyGeometry, topologyToLayers, type BuildTopologyOptions, type RegionInfo, type RegionTopology, type TopologyLayer, type TopologyRegion} from './topology'

/**
 * Compact binary form of region partitions. Arcs are stored once, as integer steps between
 * points written in a variable number of bytes; regions keep their properties as JSON and
 * their rings as arc references. By default every coordinate is reproduced exactly.
 *
 * Layout: `ORBT`, a version byte, a flags byte, the JSON header (length first), the regions,
 * the arcs, and optionally the detail rank of every point. Version 1 writes every region of
 * every layer in full: its record in the header and its arc references after it. Version 2
 * writes each distinct record and each distinct list of arc references (a shape) once and
 * gives every region of every layer two numbers, its record and its shape, which is what the
 * time slices of one map need: most regions of a slice are the regions of the slice before it.
 */

/** The form that every version of the library reads. */
export const REGION_ENCODING_FORMAT = 'orbcraft.regions/v1'
/** The form with records and shapes stored once (read from 0.14.1 on). */
export const SHARED_REGION_ENCODING_FORMAT = 'orbcraft.regions/v2'
export interface EncodeOptions {
  /**
   * Decimal places to keep. Default: as many as it takes to reproduce every coordinate exactly
   * (plain 64-bit numbers when no number of places does). Fewer places make the result smaller
   * and inexact: check the decoded layers with `checkRegionTopology` when you choose that.
   */
  digits?: number
  /** Levels of detail to store with the arcs (`rankRegionTopology`). */
  detail?: DetailLevels
  /**
   * 1 writes every region in full (what 0.14.0 reads); 2 stores equal records and equal shapes
   * once. Default: 2 when a record or a shape belongs to more than one region, as it does in
   * time slices, and 1 otherwise, so layers that repeat nothing are written as before.
   */
  version?: 1 | 2
  /**
   * What rounding to `digits` may not break (#110): called with the bytes when `digits` is given, it returns the
   * bytes to keep (the same, or a re-encoding from `context.encode`) or throws. `roundingGuard` from
   * `/content/repair` decodes the bytes, checks them with `checkRegionTopology` and, when that finds anything,
   * repairs every layer of the source with `repairRegionLayer` and encodes again; `roundingGuardWith` makes others
   * (another check, no repair). With `detail` every level is checked and the repaired topology is ranked again at
   * the same tolerances. Exact encodings (no `digits`) are not checked.
   */
  verify?: EncodingCheck
}
/** One problem an encoding check found, with where (#175): the layer's index in the topology and the level of detail (0 = full). */
export interface EncodingProblem<P = TopologyProblem> {problem: P; layer: number; level: number}
/**
 * What an encoding check (`roundingGuard`, `roundingGuardWith` of `/content/repair`, or a third party's) throws when
 * rounding leaves problems (0.20.0, #175). It is a `RangeError` as before; `problems` lists what the check returned
 * (the old untyped property, kept), `found` the same with the layer and the level each was found at.
 */
export class EncodingCheckError<P = TopologyProblem> extends RangeError {
  override readonly name = 'EncodingCheckError'
  constructor(message: string, readonly found: readonly EncodingProblem<P>[], readonly digits: number, readonly repaired: boolean) {
    super(message)
  }
  get problems(): P[] {return this.found.map(entry => entry.problem)}
}
/** True for an `EncodingCheckError`, also one made by another copy of the library (checked by name and shape). */
export function isEncodingCheckError<P = TopologyProblem>(error: unknown): error is EncodingCheckError<P> {
  return error instanceof EncodingCheckError || (error instanceof Error && error.name === 'EncodingCheckError' && Array.isArray((error as {found?: unknown}).found))
}
/** The hook of `EncodeOptions.verify`. */
export type EncodingCheck = (bytes: Uint8Array, context: {topology: RegionTopology; digits: number; detail?: DetailLevels; encode(topology: RegionTopology, detail?: DetailLevels): Uint8Array}) => Uint8Array
export interface DecodedRegions {
  topology: RegionTopology
  detail?: DetailLevels
}

const MAGIC = [0x4f, 0x52, 0x42, 0x54]
const RAW = 1, RANKS = 2
/** Largest integer whose doubled value and differences stay exact. */
export const LIMIT = 2 ** 50

/** The byte writer of the binary forms, shared with `encodeRecords`. Internal: `/content` does not export it. */
export class Writer {
  bytes = new Uint8Array(1 << 16)
  at = 0
  reserve(more: number) {
    if (this.at + more <= this.bytes.length) return
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + more))
    next.set(this.bytes.subarray(0, this.at))
    this.bytes = next
  }
  byte(v: number) {this.reserve(1); this.bytes[this.at++] = v}
  /** A non-negative integer below 2^53, seven bits per byte, low bits first. */
  unsigned(v: number) {
    this.reserve(8)
    const bytes = this.bytes
    while (v >= 0x80) {
      if (v < 0x80000000) {bytes[this.at++] = (v & 0x7f) | 0x80; v >>>= 7}
      else {bytes[this.at++] = (v % 128) | 0x80; v = Math.floor(v / 128)}
    }
    bytes[this.at++] = v
  }
  signed(v: number) {this.unsigned(v < 0 ? -2 * v - 1 : 2 * v)}
  raw(part: Uint8Array) {this.reserve(part.length); this.bytes.set(part, this.at); this.at += part.length}
  done(): Uint8Array {return this.bytes.slice(0, this.at)}
}
/** The byte reader, shared with `decodeRecords` (which rewords its errors). Internal. */
export class Reader {
  at = 0
  constructor(readonly bytes: Uint8Array) {}
  byte(): number {
    if (this.at >= this.bytes.length) throw new RangeError('encoded regions are truncated')
    return this.bytes[this.at++]
  }
  unsigned(): number {
    const bytes = this.bytes
    let b = bytes[this.at++]
    if (b < 0x80) return b
    let v = b & 0x7f
    for (let shift = 7; shift < 28; shift += 7) {
      b = bytes[this.at++]
      v |= (b & 0x7f) << shift
      if (b < 0x80) return v
    }
    for (let scale = 268435456; ; scale *= 128) {
      b = bytes[this.at++]
      if (b === undefined) throw new RangeError('encoded regions are truncated')
      v += (b & 0x7f) * scale
      if (b < 0x80) return v
    }
  }
  signed(): number {
    const v = this.unsigned()
    return v % 2 ? -(v + 1) / 2 : v / 2
  }
  /** A number of items that each take at least one byte. */
  count(): number {
    const v = this.unsigned()
    if (v > this.bytes.length - this.at) throw new RangeError('encoded regions are truncated')
    return v
  }
  take(length: number): Uint8Array {
    if (this.at + length > this.bytes.length) throw new RangeError('encoded regions are truncated')
    const part = this.bytes.subarray(this.at, this.at + length)
    this.at += length
    return part
  }
}

/** Decimal places that reproduce every coordinate exactly, or -1 when there are none within reach. */
export function exactDigits(arcs: readonly ArrayLike<number>[]): number {
  let digits = 0, scale = 1
  for (const xy of arcs) for (let k = 0; k < xy.length; k++) {
    const c = xy[k]
    if (c !== c || c === Infinity || c === -Infinity) return -1
    while (Math.round(c * scale) / scale !== c) {
      if (digits === 15) return -1
      digits++; scale *= 10
    }
    if (Math.abs(c) * scale >= LIMIT) return -1
  }
  // A scale found late must also fit the coordinates seen before it.
  for (const xy of arcs) for (let k = 0; k < xy.length; k++) {
    if (Math.abs(xy[k]) * scale >= LIMIT || Math.round(xy[k] * scale) / scale !== xy[k]) return -1
  }
  return digits
}

/**
 * Encodes a topology. With `detail` the ranks of `rankRegionTopology` are stored too, so one
 * file serves every level of detail (`topologyAtLevel` after decoding).
 */
export function encodeRegionTopology(topology: RegionTopology, options: EncodeOptions = {}): Uint8Array {
  const bytes = encodeOnce(topology, options), verify = options.verify, digits = options.digits
  if (!verify || digits === undefined) return bytes
  return verify(bytes, {topology, digits, detail: options.detail, encode: (next, detail) => encodeOnce(next, {...options, detail})})
}
function encodeOnce(topology: RegionTopology, options: EncodeOptions): Uint8Array {
  const {arcs} = topology, detail = options.detail
  if (detail && detail.ranks.length !== arcs.length) throw new RangeError('detail levels belong to a different topology')
  let digits = options.digits
  if (digits !== undefined && (!Number.isInteger(digits) || digits < 0 || digits > 15)) throw new RangeError('digits must be an integer from 0 to 15')
  const exact = digits === undefined
  if (digits === undefined) digits = exactDigits(arcs)
  const scale = digits < 0 ? 0 : 10 ** digits
  if (scale) for (const xy of arcs) for (let k = 0; k < xy.length; k++) if (!(Math.abs(xy[k]) * scale < LIMIT)) throw new RangeError('coordinates are too large for this many digits')

  const version = options.version
  if (version !== undefined && version !== 1 && version !== 2) throw new RangeError('version must be 1 or 2')
  const flags = (scale ? 0 : RAW) | (detail ? RANKS : 0)
  const common = {tolerance: topology.tolerance, digits, exact, arcs: arcs.length}
  const tail = detail ? {detail: {tolerances: detail.tolerances, stats: detail.stats}} : {}
  const out = new Writer()
  for (const byte of MAGIC) out.byte(byte)
  const plain = () => {
    out.byte(1)
    out.byte(flags)
    const text = new TextEncoder().encode(JSON.stringify({
      format: REGION_ENCODING_FORMAT, ...common,
      layers: topology.layers.map(layer => ({...layer, regions: layer.regions.map(({arcs: _arcs, ...region}) => region)})),
      ...tail,
    }))
    out.unsigned(text.length)
    out.raw(text)
    for (const layer of topology.layers) for (const region of layer.regions) writeShape(out, region.arcs, 0)
  }
  if (version === 1) plain()
  else {
    // Records and shapes in the order they are first used; every region is a pair of indices.
    const records: string[] = [], recordOf = new Map<string, number>()
    const shapes = new Writer(), shapeOf = new Map<string, number>(), members = new Writer()
    let regions = 0
    for (const layer of topology.layers) for (const region of layer.regions) {
      const {type, arcs: polygons, ...info} = region
      const record = JSON.stringify(info)
      let r = recordOf.get(record)
      if (r === undefined) {r = records.length; recordOf.set(record, r); records.push(record)}
      const multi = type === 'MultiPolygon'
      let key = multi ? 'M' : 'P'
      for (const polygon of polygons) {key += '|'; for (const refs of polygon) key += refs.join(',') + ';'}
      let s = shapeOf.get(key)
      if (s === undefined) {s = shapeOf.size; shapeOf.set(key, s); writeShape(shapes, polygons, multi ? 2 : 1)}
      members.unsigned(r); members.unsigned(s)
      regions++
    }
    if (version === undefined && records.length === regions && shapeOf.size === regions) plain()
    else {
      out.byte(2)
      out.byte(flags)
      // The number of regions stands where the regions were, so a decoded layer keeps its key order.
      const head = JSON.stringify({
        format: SHARED_REGION_ENCODING_FORMAT, ...common, shapes: shapeOf.size,
        layers: topology.layers.map(layer => ({...layer, regions: layer.regions.length})),
        ...tail,
      })
      const text = new TextEncoder().encode(`${head.slice(0, -1)},"records":[${records.join(',')}]}`)
      out.unsigned(text.length)
      out.raw(text)
      out.raw(shapes.bytes.subarray(0, shapes.at))
      out.raw(members.bytes.subarray(0, members.at))
    }
  }
  // Points that round to the same place as the one before them are left out; the ends stay.
  const kept: (Uint8Array | undefined)[] = new Array(arcs.length)
  if(!scale){
    // Raw arcs and their interior ranks have a known byte count. Allocate
    // once and hand the completed buffer directly to the caller.
    let bytes=out.at
    for(const xy of arcs){
      const n=xy.length>>1
      bytes+=xy.byteLength+1+(detail?Math.max(0,n-2):0)
      for(let v=n;v>=128;v=Math.floor(v/128)) bytes++
    }
    if(bytes>out.bytes.length){
      const target=new Uint8Array(bytes)
      target.set(out.bytes.subarray(0,out.at))
      out.bytes=target
    }
    for(const xy of arcs){
      out.unsigned(xy.length>>1)
      out.raw(new Uint8Array(xy.buffer,xy.byteOffset,xy.byteLength))
    }
  }else{
    const result=encodeArcs(arcs,scale,exact)
    let at=result.length-arcs.reduce((n,xy)=>n+(xy.length>>1),0)
    out.raw(new Uint8Array(result.subarray(0,at)))
    if(detail&&!exact) arcs.forEach((xy,a)=>{
      const mask=result.subarray(at,at+=xy.length>>1)
      if(mask.includes(0)) kept[a]=new Uint8Array(mask)
    })
  }
  if (detail) for (let a = 0; a < arcs.length; a++) {
    const rank = detail.ranks[a], keep = kept[a]
    if (rank.length !== arcs[a].length >> 1) throw new RangeError('detail levels belong to a different topology')
    if (!keep) {if (rank.length > 2) out.raw(rank.subarray(1, rank.length - 1)); continue}
    // A point that stands for the ones dropped after it takes the highest of their ranks.
    let last = -1
    const start = out.at
    out.reserve(rank.length)
    for (let k = 1; k < rank.length - 1; k++) {
      if (keep[k]) {out.bytes[out.at++] = rank[k]; last = out.at - 1}
      else if (last >= start && rank[k] > out.bytes[last]) out.bytes[last] = rank[k]
    }
  }
  return out.at===out.bytes.length ? out.bytes : out.done()
}

type Shape = Pick<TopologyRegion, 'type' | 'arcs'>
/** The regions of a version 2 file: records and shapes once, and for every layer its pairs of indices. */
interface SharedRegions {
  layers: (Omit<TopologyLayer, 'regions'> & {regions: number})[]
  records: RegionInfo[]
  shapes: Shape[]
  members: Uint32Array[]
}
interface Decoded {
  tolerance: number
  arcs: Float64Array[]
  detail?: DetailLevels
  /** Version 1. */
  layers?: TopologyLayer[]
  /** Version 2. */
  shared?: SharedRegions
}

/** Polygons → rings → arc references. `kind` 0 writes the number of polygons alone, 1 or 2 fold the geometry type into it. */
function writeShape(out: Writer, polygons: readonly (readonly (readonly number[])[])[], kind: 0 | 1 | 2) {
  out.unsigned(kind ? polygons.length * 2 + (kind - 1) : polygons.length)
  for (const polygon of polygons) {
    out.unsigned(polygon.length)
    for (const refs of polygon) {
      out.unsigned(refs.length)
      for (const ref of refs) out.signed(ref)
    }
  }
}

function decode(bytes: Uint8Array): Decoded {
  const input = new Reader(bytes)
  for (const byte of MAGIC) if (input.byte() !== byte) throw new RangeError('not encoded regions')
  const version = input.byte()
  if (version !== 1 && version !== 2) throw new RangeError(`unsupported region encoding version ${version}`)
  const flags = input.byte()
  const header = JSON.parse(new TextDecoder().decode(input.take(input.unsigned()))) as {
    format: string; tolerance: number; digits: number; arcs: number; shapes?: number; records?: RegionInfo[]
    layers: (Omit<TopologyLayer, 'regions'> & {regions: Omit<TopologyRegion, 'arcs'>[] | number})[]
    detail?: Pick<DetailLevels, 'tolerances' | 'stats'>
  }
  if (header.format !== (version === 1 ? REGION_ENCODING_FORMAT : SHARED_REGION_ENCODING_FORMAT)) throw new RangeError(`unsupported region encoding ${header.format}`)
  let layers: TopologyLayer[] | undefined, shared: SharedRegions | undefined
  if (version === 1) {
    layers = header.layers.map(layer => ({...layer, regions: (layer.regions as Omit<TopologyRegion, 'arcs'>[]).map(region => {
      const polygons: number[][][] = new Array(input.unsigned())
      for (let p = 0; p < polygons.length; p++) {
        const rings: number[][] = polygons[p] = new Array(input.unsigned())
        for (let r = 0; r < rings.length; r++) {
          const refs: number[] = rings[r] = new Array(input.unsigned())
          for (let k = 0; k < refs.length; k++) refs[k] = input.signed()
        }
      }
      return {...region, arcs: polygons}
    })}))
  } else {
    const records = header.records
    if (!Array.isArray(records) || !Number.isInteger(header.shapes) || header.shapes! < 0 || header.shapes! > bytes.length) throw new RangeError('encoded regions are damaged')
    const shapes: Shape[] = new Array(header.shapes)
    for (let s = 0; s < shapes.length; s++) {
      const head = input.count(), polygons: number[][][] = new Array(head >> 1)
      for (let p = 0; p < polygons.length; p++) {
        const rings: number[][] = polygons[p] = new Array(input.count())
        for (let r = 0; r < rings.length; r++) {
          const refs: number[] = rings[r] = new Array(input.count())
          for (let k = 0; k < refs.length; k++) refs[k] = input.signed()
        }
      }
      shapes[s] = {type: head & 1 ? 'MultiPolygon' : 'Polygon', arcs: polygons}
    }
    const members: Uint32Array[] = new Array(header.layers.length)
    for (let l = 0; l < members.length; l++) {
      const regions = header.layers[l].regions as number
      if (!Number.isInteger(regions) || regions < 0) throw new RangeError('encoded regions are damaged')
      if (regions * 2 > bytes.length - input.at) throw new RangeError('encoded regions are truncated')
      const pairs = members[l] = new Uint32Array(regions * 2)
      for (let k = 0; k < pairs.length; k += 2) {
        const r = input.unsigned(), s = input.unsigned()
        if (!(r < records.length) || !(s < shapes.length)) throw new RangeError('encoded regions are damaged')
        pairs[k] = r; pairs[k + 1] = s
      }
    }
    shared = {layers: header.layers as SharedRegions['layers'], records, shapes, members}
  }
  const arcs: Float64Array[] = new Array(header.arcs)
  const scale = flags & RAW ? 0 : 10 ** header.digits
  for (let a = 0; a < arcs.length; a++) {
    const n = input.unsigned()
    if (!scale) {
      // A copy starts at an offset that 64-bit numbers can be read from.
      const part = input.take(n * 16)
      arcs[a] = new Float64Array(part.slice().buffer)
      continue
    }
    const xy = arcs[a] = new Float64Array(n * 2)
    if (input.at + n * 2 > bytes.length) throw new RangeError('encoded regions are truncated')
    let x = 0, y = 0
    for (let k = 0; k < n; k++) {
      x += input.signed(); y += input.signed()
      xy[k * 2] = x / scale; xy[k * 2 + 1] = y / scale
    }
  }
  const out: Decoded = {tolerance: header.tolerance, arcs, layers, shared}
  if (!(flags & RANKS) || !header.detail) return out
  const top = header.detail.tolerances.length - 1
  const ranks = arcs.map(xy => {
    const n = xy.length >> 1, rank = new Uint8Array(n)
    if (n) rank[0] = rank[n - 1] = top
    if (n > 2) rank.set(input.take(n - 2), 1)
    return rank
  })
  out.detail = {tolerances: header.detail.tolerances, ranks, stats: header.detail.stats}
  return out
}

/**
 * Decodes what `encodeRegionTopology` wrote, in either version. From a version 2 file the
 * regions that were written with one shape share their `arcs` array, and regions written with
 * one record share its `name`, `properties` and `claims`: copy what you change.
 */
export function decodeRegionTopology(bytes: Uint8Array): DecodedRegions {
  const {tolerance, arcs, detail, layers, shared} = decode(bytes)
  const topology: RegionTopology = {format: REGION_TOPOLOGY_FORMAT, tolerance, arcs, layers: layers ?? shared!.layers.map((layer, l) => {
    const pairs = shared!.members[l], regions: TopologyRegion[] = new Array(pairs.length >> 1)
    for (let i = 0; i < regions.length; i++) {
      const shape = shared!.shapes[pairs[i * 2 + 1]]
      regions[i] = {...shared!.records[pairs[i * 2]], type: shape.type, arcs: shape.arcs}
    }
    return {...layer, regions}
  })}
  return detail ? {topology, detail} : {topology}
}

/**
 * Encodes layers (time slices, hierarchy levels) together: boundaries they share are stored
 * once, and so are the records and the shapes of regions that several layers repeat. Decoding
 * gives back the same rings (closed, without repeated vertices), each starting at one of its
 * junctions (#161: the bytes do not depend on where the source rings start); `ringStarts: true`
 * keeps the source's starting vertices at the cost of an arc end at each. `tolerance` is the
 * distance below which vertices are the same.
 */
export function encodeRegionLayers(layers: RegionLayer | readonly RegionLayer[], options: Pick<EncodeOptions, 'digits' | 'version' | 'verify'> & BuildTopologyOptions = {}): Uint8Array {
  // Repeated immutable geometry contributes no new vertices or junctions.
  // Keep metadata per slice and independent arc references for verify hooks.
  const build={tolerance:options.tolerance,ringStarts:options.ringStarts}
  const encode={digits:options.digits,version:options.version,verify:options.verify}
  const slices=layers as readonly RegionLayer[]
  if(Array.isArray(layers)&&slices.length>1){
    const first=slices[0]
    if(slices.every(layer=>layer.regions.length===first.regions.length &&
      layer.regions.every((r,i)=>r.geometry===first.regions[i].geometry))){
      const topology=buildRegionTopology(first,build)
      const shapes=topology.layers[0].regions
      return encodeRegionTopology({...topology,layers:slices.map(layer=>({...layer,
        regions:layer.regions.map(({geometry,...info},i)=>({...info,type:geometry.type,
          arcs:options.verify?shapes[i].arcs.map(p=>p.map(r=>r.slice())):shapes[i].arcs}))
      }))},encode)
    }
  }
  return encodeRegionTopology(buildRegionTopology(layers,build),encode)
}
/**
 * The layers of `encodeRegionLayers` or `encodeRegionTopology` output. Regions of different
 * layers that were written with one shape share one `geometry` object, and regions written
 * with one record share its `name`, `properties` and `claims`, so the time slices of a map
 * cost the memory and the decoding time of their distinct regions: copy what you change.
 */
export function decodeRegionLayers(bytes: Uint8Array): RegionLayer[] {
  const {tolerance, arcs, layers, shared} = decode(bytes)
  if (layers) return topologyToLayers({format: REGION_TOPOLOGY_FORMAT, tolerance, arcs, layers})
  const {records, shapes, members} = shared!
  const geometries: (Polygon | MultiPolygon | undefined)[] = new Array(shapes.length)
  const topology = {arcs}
  return shared!.layers.map((layer, l) => {
    const pairs = members[l], regions: RegionLayer['regions'] = new Array(pairs.length >> 1)
    for (let i = 0; i < regions.length; i++) {
      const s = pairs[i * 2 + 1]
      regions[i] = {...records[pairs[i * 2]], geometry: geometries[s] ??= topologyGeometry(topology, shapes[s])} as RegionLayer['regions'][number]
    }
    return {...layer, regions}
  })
}
