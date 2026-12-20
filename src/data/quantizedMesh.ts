import type {Bounds} from '../core/types'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'
import {inflateBytes, isGzip} from './gzip'

/**
 * Cesium quantized-mesh-1.0 terrain tiles (https://github.com/CesiumGS/quantized-mesh): a header, zig-zag delta coded
 * u/v/height vertices quantized to 0..32767 across the tile, high-water-mark coded triangle indices, the vertices on
 * each tile edge, then optional extensions (1 oct-encoded normals, 2 water mask, 4 JSON metadata). Little-endian.
 *
 * The decoder keeps the quantized arrays as stored; `quantizedMeshVertices` and `rasterizeQuantizedMesh` turn them
 * into longitude, latitude and metres for a tile's bounds. Header positions are Earth-centred Cartesian metres in the
 * frame of the producer (Cesium: WGS84 ECEF); they are carried, not reinterpreted.
 */

export class QuantizedMeshError extends Error {
  override readonly name = 'QuantizedMeshError'
}

export interface QuantizedMeshHeader {
  readonly center: readonly [number, number, number]
  readonly minimumHeight: number
  readonly maximumHeight: number
  readonly boundingSphere: {readonly center: readonly [number, number, number]; readonly radius: number}
  readonly horizonOcclusionPoint: readonly [number, number, number]
}

export interface QuantizedMeshEdges {
  readonly west: Uint16Array | Uint32Array
  readonly south: Uint16Array | Uint32Array
  readonly east: Uint16Array | Uint32Array
  readonly north: Uint16Array | Uint32Array
}

export interface QuantizedMesh {
  readonly header: QuantizedMeshHeader
  /** 0 (west) … 32767 (east). */
  readonly u: Uint16Array
  /** 0 (south) … 32767 (north). */
  readonly v: Uint16Array
  /** 0 (minimumHeight) … 32767 (maximumHeight). */
  readonly height: Uint16Array
  /** Counter-clockwise triangles, three vertex indices each. */
  readonly indices: Uint16Array | Uint32Array
  readonly edges: QuantizedMeshEdges
  /** Extension 1: two oct-encoded bytes per vertex. */
  readonly normals?: Uint8Array
  /** Extension 2: one byte (0 land, 255 water, for the whole tile) or 256 × 256 bytes, rows north to south. */
  readonly waterMask?: Uint8Array
  /** Extension 4: parsed JSON (for example `available` child ranges). */
  readonly metadata?: unknown
  /** Ids of every extension present, including unknown ones (skipped). */
  readonly extensions: readonly number[]
}

export const QUANTIZED_MAX = 32767
const HEADER_BYTES = 88

const zigZag = (value: number) => (value >> 1) ^ -(value & 1)

/** Decode one tile. Gzip-compressed input (as many servers store it) needs `readQuantizedMesh`. */
export function decodeQuantizedMesh(input: ArrayBuffer | Uint8Array): QuantizedMesh {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (isGzip(bytes)) throw new QuantizedMeshError('Tile is gzip-compressed; use readQuantizedMesh')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 0
  const need = (count: number, what: string) => {
    if (offset + count > bytes.byteLength) throw new QuantizedMeshError(`Tile ends inside ${what} (${bytes.byteLength} bytes)`)
  }
  const f64 = () => {const value = view.getFloat64(offset, true); offset += 8; return value}
  const f32 = () => {const value = view.getFloat32(offset, true); offset += 4; return value}
  const u32 = () => {const value = view.getUint32(offset, true); offset += 4; return value}
  need(HEADER_BYTES + 4, 'the header')
  const center = [f64(), f64(), f64()] as const
  const minimumHeight = f32(), maximumHeight = f32()
  const sphereCenter = [f64(), f64(), f64()] as const, radius = f64()
  const horizonOcclusionPoint = [f64(), f64(), f64()] as const
  const vertexCount = u32()
  need(vertexCount * 6, 'the vertex data')
  const u = new Uint16Array(vertexCount), v = new Uint16Array(vertexCount), height = new Uint16Array(vertexCount)
  for (const [target, base] of [[u, offset], [v, offset + vertexCount * 2], [height, offset + vertexCount * 4]] as const) {
    let value = 0
    for (let i = 0; i < vertexCount; i++) {
      value += zigZag(view.getUint16(base + i * 2, true))
      if (value < 0 || value > QUANTIZED_MAX) throw new QuantizedMeshError(`Quantized coordinate ${value} out of range at vertex ${i}`)
      target[i] = value
    }
  }
  offset += vertexCount * 6
  const wide = vertexCount > 65536, indexBytes = wide ? 4 : 2
  if (offset % indexBytes) offset += indexBytes - offset % indexBytes
  const readIndices = (count: number, what: string) => {
    need(count * indexBytes, what)
    const out = wide ? new Uint32Array(count) : new Uint16Array(count)
    for (let i = 0; i < count; i++) out[i] = wide ? view.getUint32(offset + i * 4, true) : view.getUint16(offset + i * 2, true)
    offset += count * indexBytes
    return out
  }
  need(4, 'the triangle count')
  const triangleCount = u32()
  const indices = readIndices(triangleCount * 3, 'the triangle indices')
  let highest = 0
  for (let i = 0; i < indices.length; i++) {
    const code = indices[i]
    indices[i] = highest - code
    if (code === 0) highest++
    if (indices[i] >= vertexCount) throw new QuantizedMeshError(`Triangle index ${indices[i]} is not a vertex`)
  }
  const edge = (what: string) => {
    need(4, what)
    const list = readIndices(u32(), what)
    for (const index of list) if (index >= vertexCount) throw new QuantizedMeshError(`Edge index ${index} is not a vertex`)
    return list
  }
  const edges = {west: edge('the west edge'), south: edge('the south edge'), east: edge('the east edge'), north: edge('the north edge')}
  const extensions: number[] = []
  let normals: Uint8Array | undefined, waterMask: Uint8Array | undefined, metadata: unknown
  while (offset < bytes.byteLength) {
    need(5, 'an extension header')
    const id = bytes[offset++], length = u32()
    need(length, `extension ${id}`)
    const data = bytes.subarray(offset, offset + length)
    extensions.push(id)
    if (id === 1) {
      if (length !== vertexCount * 2) throw new QuantizedMeshError('Normal extension does not hold two bytes per vertex')
      normals = data.slice()
    } else if (id === 2) {
      if (length !== 1 && length !== 256 * 256) throw new QuantizedMeshError('Water mask is neither 1 nor 65536 bytes')
      waterMask = data.slice()
    } else if (id === 4) {
      const jsonLength = length >= 4 ? view.getUint32(offset, true) : -1
      if (jsonLength < 0 || jsonLength + 4 > length) throw new QuantizedMeshError('Metadata extension length is inconsistent')
      metadata = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + jsonLength)))
    }
    offset += length
  }
  return {
    header: {center, minimumHeight, maximumHeight, boundingSphere: {center: sphereCenter, radius}, horizonOcclusionPoint},
    u, v, height, indices, edges, normals, waterMask, metadata, extensions,
  }
}

/** Decode a tile that may be gzip-compressed (servers often store `.terrain` files gzipped without Content-Encoding). */
export async function readQuantizedMesh(input: ArrayBuffer | Uint8Array): Promise<QuantizedMesh> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  return decodeQuantizedMesh(isGzip(bytes) ? await inflateBytes(bytes, 'gzip') : bytes)
}

/** Unit normal of an oct-encoded pair of bytes (Cigolle et al. 2014, as Cesium's AttributeCompression.octDecode). */
export function decodeOctNormal(x: number, y: number): [number, number, number] {
  let nx = x / 255 * 2 - 1, ny = y / 255 * 2 - 1
  const nz = 1 - Math.abs(nx) - Math.abs(ny)
  if (nz < 0) {
    const ox = nx
    nx = (1 - Math.abs(ny)) * (ox >= 0 ? 1 : -1)
    ny = (1 - Math.abs(ox)) * (ny >= 0 ? 1 : -1)
  }
  const length = Math.hypot(nx, ny, nz)
  return [nx / length, ny / length, nz / length]
}

/** Longitude, latitude (degrees) and height (metres) of every vertex, interleaved, for a tile covering `bounds`. */
export function quantizedMeshVertices(mesh: QuantizedMesh, bounds: Bounds): Float64Array {
  const [west, south, east, north] = bounds
  const {minimumHeight, maximumHeight} = mesh.header
  const out = new Float64Array(mesh.u.length * 3)
  for (let i = 0; i < mesh.u.length; i++) {
    out[i * 3] = west + (east - west) * mesh.u[i] / QUANTIZED_MAX
    out[i * 3 + 1] = south + (north - south) * mesh.v[i] / QUANTIZED_MAX
    out[i * 3 + 2] = minimumHeight + (maximumHeight - minimumHeight) * mesh.height[i] / QUANTIZED_MAX
  }
  return out
}

/**
 * Sample the mesh on a grid of `width` × `height` nodes spanning `bounds` (the tile's bounds, endpoints included),
 * interpolating heights linearly inside each triangle. A node no triangle covers is NaN.
 */
export function rasterizeQuantizedMesh(mesh: QuantizedMesh, bounds: Bounds, width: number, height: number): ElevationGrid {
  const grid = defineElevationGrid({bounds: [...bounds] as Bounds, width, height, values: new Float32Array(width * height).fill(Number.NaN)})
  const values = grid.values
  const {minimumHeight, maximumHeight} = mesh.header
  const scale = (maximumHeight - minimumHeight) / QUANTIZED_MAX
  // Node (column, row) sits at u = column/(width−1)·32767 and v = (1 − row/(height−1))·32767.
  const columnOf = (u: number) => u / QUANTIZED_MAX * (width - 1), rowOf = (v: number) => (1 - v / QUANTIZED_MAX) * (height - 1)
  const epsilon = 1e-9
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t], b = mesh.indices[t + 1], c = mesh.indices[t + 2]
    const ax = columnOf(mesh.u[a]), ay = rowOf(mesh.v[a]), bx = columnOf(mesh.u[b]), by = rowOf(mesh.v[b]), cx = columnOf(mesh.u[c]), cy = rowOf(mesh.v[c])
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (area === 0) continue
    const ha = minimumHeight + mesh.height[a] * scale, hb = minimumHeight + mesh.height[b] * scale, hc = minimumHeight + mesh.height[c] * scale
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - epsilon)), x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) + epsilon))
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - epsilon)), y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) + epsilon))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const wa = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area
      const wb = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area
      const wc = 1 - wa - wb
      if (wa < -epsilon || wb < -epsilon || wc < -epsilon) continue
      values[y * width + x] = wa * ha + wb * hb + wc * hc
    }
  }
  return grid
}

export interface QuantizedMeshInput {
  readonly header: QuantizedMeshHeader
  readonly u: ArrayLike<number>
  readonly v: ArrayLike<number>
  readonly height: ArrayLike<number>
  readonly indices: ArrayLike<number>
  /** Default: found from u = 0 / 32767 and v = 0 / 32767. */
  readonly edges?: {readonly west: ArrayLike<number>; readonly south: ArrayLike<number>; readonly east: ArrayLike<number>; readonly north: ArrayLike<number>}
  readonly normals?: Uint8Array
  readonly waterMask?: Uint8Array
  readonly metadata?: unknown
}

/** Encode a tile (the inverse of `decodeQuantizedMesh`), for producing tiles and for fixtures. Not gzipped. */
export function encodeQuantizedMesh(mesh: QuantizedMeshInput): Uint8Array {
  const count = mesh.u.length
  if (mesh.v.length !== count || mesh.height.length !== count || mesh.indices.length % 3) throw new QuantizedMeshError('Inconsistent mesh arrays')
  const wide = count > 65536, indexBytes = wide ? 4 : 2
  const pick = (test: (i: number) => boolean) => Array.from({length: count}, (_, i) => i).filter(test)
  const edges = mesh.edges ?? {
    west: pick(i => mesh.u[i] === 0), south: pick(i => mesh.v[i] === 0),
    east: pick(i => mesh.u[i] === QUANTIZED_MAX), north: pick(i => mesh.v[i] === QUANTIZED_MAX),
  }
  const json = mesh.metadata === undefined ? undefined : new TextEncoder().encode(JSON.stringify(mesh.metadata))
  let size = HEADER_BYTES + 4 + count * 6
  if (size % indexBytes) size += indexBytes - size % indexBytes
  size += 4 + mesh.indices.length * indexBytes
  for (const list of [edges.west, edges.south, edges.east, edges.north]) size += 4 + list.length * indexBytes
  if (mesh.normals) size += 5 + mesh.normals.length
  if (mesh.waterMask) size += 5 + mesh.waterMask.length
  if (json) size += 9 + json.length
  const bytes = new Uint8Array(size), view = new DataView(bytes.buffer)
  let offset = 0
  const f64 = (value: number) => {view.setFloat64(offset, value, true); offset += 8}
  const u32 = (value: number) => {view.setUint32(offset, value, true); offset += 4}
  const {header} = mesh
  header.center.forEach(f64)
  view.setFloat32(offset, header.minimumHeight, true); view.setFloat32(offset + 4, header.maximumHeight, true); offset += 8
  header.boundingSphere.center.forEach(f64); f64(header.boundingSphere.radius)
  header.horizonOcclusionPoint.forEach(f64)
  u32(count)
  for (const source of [mesh.u, mesh.v, mesh.height]) {
    let previous = 0
    for (let i = 0; i < count; i++) {
      const value = source[i]
      if (!Number.isInteger(value) || value < 0 || value > QUANTIZED_MAX) throw new QuantizedMeshError(`Quantized value ${value} out of range`)
      const delta = value - previous
      view.setUint16(offset, (delta << 1) ^ (delta >> 31), true)
      offset += 2
      previous = value
    }
  }
  if (offset % indexBytes) offset += indexBytes - offset % indexBytes
  const write = (value: number) => {if (wide) view.setUint32(offset, value, true); else view.setUint16(offset, value, true); offset += indexBytes}
  u32(mesh.indices.length / 3)
  let highest = 0
  for (let i = 0; i < mesh.indices.length; i++) {
    const index = mesh.indices[i]
    if (index > highest) throw new QuantizedMeshError('Indices must introduce vertices in order (high-water mark coding)')
    write(highest - index)
    if (index === highest) highest++
  }
  for (const list of [edges.west, edges.south, edges.east, edges.north]) {u32(list.length); for (let i = 0; i < list.length; i++) write(list[i])}
  const extension = (id: number, data: Uint8Array) => {bytes[offset++] = id; u32(data.length); bytes.set(data, offset); offset += data.length}
  if (mesh.normals) extension(1, mesh.normals)
  if (mesh.waterMask) extension(2, mesh.waterMask)
  if (json) {
    const data = new Uint8Array(4 + json.length)
    new DataView(data.buffer).setUint32(0, json.length, true)
    data.set(json, 4)
    extension(4, data)
  }
  return bytes
}
