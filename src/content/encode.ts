import type {RegionLayer} from './types'
import type {TopologyOptions} from './regions'
import type {DetailLevels} from './simplify'
import {buildRegionTopology, REGION_TOPOLOGY_FORMAT, topologyToLayers, type RegionTopology, type TopologyLayer, type TopologyRegion} from './topology'

/**
 * Compact binary form of region partitions. Arcs are stored once, as integer steps between
 * points written in a variable number of bytes; regions keep their properties as JSON and
 * their rings as arc references. By default every coordinate is reproduced exactly.
 *
 * Layout: `ORBT`, a version byte, a flags byte, the JSON header (length first), the arc
 * references of every region, the arcs, and optionally the detail rank of every point.
 */

export const REGION_ENCODING_FORMAT = 'orbcraft.regions/v1'
export interface EncodeOptions {
  /**
   * Decimal places to keep. Default: as many as it takes to reproduce every coordinate exactly
   * (plain 64-bit numbers when no number of places does). Fewer places make the result smaller
   * and inexact: check the decoded layers with `checkRegionTopology` when you choose that.
   */
  digits?: number
  /** Levels of detail to store with the arcs (`rankRegionTopology`). */
  detail?: DetailLevels
}
export interface DecodedRegions {
  topology: RegionTopology
  detail?: DetailLevels
}

const MAGIC = [0x4f, 0x52, 0x42, 0x54], VERSION = 1
const RAW = 1, RANKS = 2
/** Largest integer whose doubled value and differences stay exact. */
const LIMIT = 2 ** 50

class Writer {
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
class Reader {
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
  take(length: number): Uint8Array {
    if (this.at + length > this.bytes.length) throw new RangeError('encoded regions are truncated')
    const part = this.bytes.subarray(this.at, this.at + length)
    this.at += length
    return part
  }
}

/** Decimal places that reproduce every coordinate exactly, or -1 when there are none within reach. */
function exactDigits(arcs: readonly Float64Array[]): number {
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
  const {arcs} = topology, detail = options.detail
  if (detail && detail.ranks.length !== arcs.length) throw new RangeError('detail levels belong to a different topology')
  let digits = options.digits
  if (digits !== undefined && (!Number.isInteger(digits) || digits < 0 || digits > 15)) throw new RangeError('digits must be an integer from 0 to 15')
  const exact = digits === undefined
  if (digits === undefined) digits = exactDigits(arcs)
  const scale = digits < 0 ? 0 : 10 ** digits
  if (scale) for (const xy of arcs) for (let k = 0; k < xy.length; k++) if (!(Math.abs(xy[k]) * scale < LIMIT)) throw new RangeError('coordinates are too large for this many digits')

  const out = new Writer()
  for (const byte of MAGIC) out.byte(byte)
  out.byte(VERSION)
  out.byte((scale ? 0 : RAW) | (detail ? RANKS : 0))
  const header = {
    format: REGION_ENCODING_FORMAT, tolerance: topology.tolerance, digits, exact, arcs: arcs.length,
    layers: topology.layers.map(layer => ({...layer, regions: layer.regions.map(({arcs: _arcs, ...region}) => region)})),
    ...(detail ? {detail: {tolerances: detail.tolerances, stats: detail.stats}} : {}),
  }
  const text = new TextEncoder().encode(JSON.stringify(header))
  out.unsigned(text.length)
  out.raw(text)
  for (const layer of topology.layers) for (const region of layer.regions) {
    out.unsigned(region.arcs.length)
    for (const polygon of region.arcs) {
      out.unsigned(polygon.length)
      for (const refs of polygon) {
        out.unsigned(refs.length)
        for (const ref of refs) out.signed(ref)
      }
    }
  }
  // Points that round to the same place as the one before them are left out; the ends stay.
  const kept: (Uint8Array | undefined)[] = new Array(arcs.length)
  for (let a = 0; a < arcs.length; a++) {
    const xy = arcs[a], n = xy.length >> 1
    if (!scale) {
      out.unsigned(n)
      out.raw(new Uint8Array(xy.buffer, xy.byteOffset, xy.byteLength))
      continue
    }
    let points = n
    if (!exact && n > 2) {
      const keep = new Uint8Array(n)
      keep[0] = keep[n - 1] = 1
      points = 2
      let px = Math.round(xy[0] * scale), py = Math.round(xy[1] * scale)
      const ex = Math.round(xy[n * 2 - 2] * scale), ey = Math.round(xy[n * 2 - 1] * scale)
      for (let k = 1; k < n - 1; k++) {
        const x = Math.round(xy[k * 2] * scale), y = Math.round(xy[k * 2 + 1] * scale)
        if (x === px && y === py) continue
        // The last point before the end may not land on the end either, except in a ring of three points.
        if (x === ex && y === ey && k === n - 2 && points > 2) continue
        keep[k] = 1; points++; px = x; py = y
      }
      if (points < n) kept[a] = keep
    }
    out.unsigned(points)
    out.reserve(points * 16)
    const keep = kept[a]
    let px = 0, py = 0
    for (let k = 0; k < n; k++) {
      if (keep && !keep[k]) continue
      const x = Math.round(xy[k * 2] * scale), y = Math.round(xy[k * 2 + 1] * scale)
      out.signed(x - px); out.signed(y - py)
      px = x; py = y
    }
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
  return out.done()
}

/** Decodes what `encodeRegionTopology` wrote. */
export function decodeRegionTopology(bytes: Uint8Array): DecodedRegions {
  const input = new Reader(bytes)
  for (const byte of MAGIC) if (input.byte() !== byte) throw new RangeError('not encoded regions')
  const version = input.byte()
  if (version !== VERSION) throw new RangeError(`unsupported region encoding version ${version}`)
  const flags = input.byte()
  const header = JSON.parse(new TextDecoder().decode(input.take(input.unsigned()))) as {
    format: string; tolerance: number; digits: number; arcs: number
    layers: (Omit<TopologyLayer, 'regions'> & {regions: Omit<TopologyRegion, 'arcs'>[]})[]
    detail?: Pick<DetailLevels, 'tolerances' | 'stats'>
  }
  if (header.format !== REGION_ENCODING_FORMAT) throw new RangeError(`unsupported region encoding ${header.format}`)
  const layers: TopologyLayer[] = header.layers.map(layer => ({...layer, regions: layer.regions.map(region => {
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
  const topology: RegionTopology = {format: REGION_TOPOLOGY_FORMAT, tolerance: header.tolerance, arcs, layers}
  if (!(flags & RANKS) || !header.detail) return {topology}
  const top = header.detail.tolerances.length - 1
  const ranks = arcs.map(xy => {
    const n = xy.length >> 1, rank = new Uint8Array(n)
    if (n) rank[0] = rank[n - 1] = top
    if (n > 2) rank.set(input.take(n - 2), 1)
    return rank
  })
  return {topology, detail: {tolerances: header.detail.tolerances, ranks, stats: header.detail.stats}}
}

/**
 * Encodes layers (time slices, hierarchy levels) together: boundaries they share are stored
 * once. Decoding gives back the same rings, starting at the same vertices, provided the rings
 * are closed and repeat no vertex. `tolerance` is the distance below which vertices are the same.
 */
export function encodeRegionLayers(layers: RegionLayer | readonly RegionLayer[], options: Pick<EncodeOptions, 'digits'> & TopologyOptions = {}): Uint8Array {
  return encodeRegionTopology(buildRegionTopology(layers, {tolerance: options.tolerance}), {digits: options.digits})
}
export function decodeRegionLayers(bytes: Uint8Array): RegionLayer[] {
  return topologyToLayers(decodeRegionTopology(bytes).topology)
}
