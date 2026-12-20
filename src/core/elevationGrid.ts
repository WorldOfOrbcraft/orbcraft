import {platformLittleEndian} from './byteOrder'
import type {ElevationGrid, ElevationGridView, GridRun} from './types'
export type {ElevationGridView, GridRegion, ElevationGrid, GridRun} from './types'
const edits = new WeakMap<ElevationGrid, {base: WeakRef<ElevationGrid>; runs: readonly GridRun[]}>()

export function recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid {
  edits.set(grid, {base: new WeakRef(base), runs})
  return grid
}

/** A patch is valid only against the snapshot from which it was computed. */
export function gridEditRuns(base: ElevationGrid | undefined, grid: ElevationGrid): readonly GridRun[] | undefined {
  const edit = edits.get(grid)
  return base && edit?.base.deref() === base ? edit.runs : undefined
}
export function defineElevationGrid(grid: ElevationGrid): ElevationGrid {
  const [west, south, east, north] = grid.bounds
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 2 || grid.height < 2 || grid.values.length !== grid.width * grid.height || !grid.bounds.every(Number.isFinite) || west >= east || south >= north || south < -90 || north > 90 || east - west > 360) throw new Error('Invalid elevation grid dimensions or bounds')
  return grid
}
/** Bilinear sampling; missing coverage remains transparent, never zero-filled.
 * The one TypeScript grid sampler. Contract shared with native/compute/sample.rs
 * and `gridUV` in src/three/material.ts: nodes span the bounds inclusively, a
 * longitude outside them shifts by whole turns toward their centre, and every
 * corner must be finite and not `noData` (tests/unit/raster-contract.spec.ts). */
export function sampleElevation(grid: ElevationGridView, longitude: number, latitude: number, method: 'bilinear' | 'nearest' = 'bilinear'): number | null {
  const bounds = grid.bounds, west = bounds[0], south = bounds[1], east = bounds[2], north = bounds[3]
  const lon = longitude >= west && longitude <= east ? longitude : longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return null
  const width = grid.width, values = grid.values, noData = grid.noData
  const x = (lon - west) / (east - west) * (width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  if (method === 'nearest') {const value = values[Math.round(y) * width + Math.round(x)]; return Number.isFinite(value) && value !== noData ? value : null}
  const value = bilinearAt(values, width, x, y, noData)
  return value === value ? value : null
}

/** Bilinear value at fractional column `x` and row `y` (both ≥ 0, inside the
 * field) of a row-major field starting at `offset`; NaN when a corner is missing. */
export function bilinearAt(values: ArrayLike<number>, width: number, x: number, y: number, noData?: number, offset = 0): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), top = offset + y0 * width, bottom = offset + Math.ceil(y) * width, x1 = Math.ceil(x)
  const a = values[top + x0], b = values[top + x1], c = values[bottom + x0], d = values[bottom + x1]
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d) || a === noData || b === noData || c === noData || d === noData) return NaN
  const tx = x - x0, ty = y - y0
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}

/** Bit `index` of an MSB-first packed bitmask. */
export function bitmaskBit(bytes: Uint8Array, index: number): boolean {
  return (bytes[index >> 3] & (128 >> (index & 7))) !== 0
}

/** Unpack an MSB-first, row-major bitmask into one byte per cell (`on`/`off`).
 * `flipY` turns rows stored south-up into north-up rows (or back).
 */
export function unpackBitmask(bytes: Uint8Array, width: number, height: number, options: {flipY?: boolean; on?: number; off?: number} = {}): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || bytes.length !== Math.ceil(width * height / 8)) {
    throw new RangeError('Invalid bitmask dimensions')
  }
  const {flipY = false, on = 255, off = 0} = options
  const cells = new Uint8Array(width * height)
  if (!flipY) {
    // Row-major without flipping is one continuous bit stream.
    const total = width * height, whole = total >> 3
    expandBits(bytes, 0, whole, cells, 0, on, off)
    for (let index = whole * 8; index < total; index++) cells[index] = (bytes[index >> 3] & (128 >> (index & 7))) ? on : off
    return cells
  }
  if ((width & 7) === 0) {
    // Byte-aligned rows: expand each source row into its flipped destination row.
    const rowBytes = width >> 3
    for (let y = 0; y < height; y++) expandBits(bytes, y * rowBytes, (y + 1) * rowBytes, cells, (height - 1 - y) * width, on, off)
    return cells
  }
  for (let y = 0; y < height; y++) {
    const row = (height - 1 - y) * width
    let index = y * width
    for (let x = 0; x < width; x++, index++) cells[row + x] = (bytes[index >> 3] & (128 >> (index & 7))) ? on : off
  }
  return cells
}

const littleEndian = /* @__PURE__ */ isLittleEndian()
// 0.46: a function called once, so that a bundler can drop the test with the code that reads it.
function isLittleEndian() {return new Uint8Array(new Uint32Array([1]).buffer)[0] === 1}
let wordTable: {on: number, off: number, words: Uint32Array} | undefined
/** Two little-endian words per source byte: cells 0..3 and 4..7, MSB first. 2 KiB, kept for the last on/off pair. */
function bitWords(on: number, off: number): Uint32Array {
  if (wordTable && wordTable.on === on && wordTable.off === off) return wordTable.words
  const words = new Uint32Array(512), cells = new Uint8Array(words.buffer)
  for (let byte = 0; byte < 256; byte++) for (let bit = 0; bit < 8; bit++) cells[8 * byte + bit] = byte & (128 >> bit) ? on : off
  wordTable = {on, off, words}
  return words
}

/** Expand bytes [start, end) MSB-first into 8 cells each, starting at `cell`. */
function expandBits(bytes: Uint8Array, start: number, end: number, cells: Uint8Array, cell: number, on: number, off: number): void {
  // Whole words where the destination is 4-byte aligned: one table read and two stores per source byte
  // (tools/perf/library.ts "unpack a 4096x2048 bitmask with flip").
  if (littleEndian && end - start >= 64 && (cells.byteOffset + cell) % 4 === 0) {
    const words = bitWords(on & 255, off & 255), out = new Uint32Array(cells.buffer, cells.byteOffset + cell, 2 * (end - start))
    for (let i = start, w = 0; i < end; i++, w += 2) {
      const byte = bytes[i] << 1
      out[w] = words[byte]; out[w + 1] = words[byte + 1]
    }
    return
  }
  for (let i = start; i < end; i++, cell += 8) {
    const byte = bytes[i]
    if (byte === 0) { if (off !== 0) cells.fill(off, cell, cell + 8); continue }
    if (byte === 255) { cells.fill(on, cell, cell + 8); continue }
    cells[cell] = byte & 128 ? on : off; cells[cell + 1] = byte & 64 ? on : off
    cells[cell + 2] = byte & 32 ? on : off; cells[cell + 3] = byte & 16 ? on : off
    cells[cell + 4] = byte & 8 ? on : off; cells[cell + 5] = byte & 4 ? on : off
    cells[cell + 6] = byte & 2 ? on : off; cells[cell + 7] = byte & 1 ? on : off
  }
}


/** Decode a raw 16-bit signed grid (little-endian unless stated). */
export function decodeInt16Grid(bytes: ArrayBuffer, width: number, height: number, littleEndian = true): Int16Array {
  if (bytes.byteLength !== width * height * 2) throw new RangeError('Grid dimensions mismatch')
  // Same byte order as the platform: one copy instead of a DataView read per value.
  if (littleEndian === platformLittleEndian) return new Int16Array(bytes.slice(0))
  const source = new DataView(bytes)
  const values = new Int16Array(width * height)
  for (let index = 0; index < values.length; index++) values[index] = source.getInt16(index * 2, littleEndian)
  return values
}

/** Number of set bits among the first `bitLength` bits of `bytes`. A partial last byte
 * is read in `order`: 'lsb' (default, bit 0 first) or 'msb' (like `bitmaskBit`). */
export function countSetBits(bytes: Uint8Array, bitLength = bytes.length * 8, order: 'lsb' | 'msb' = 'lsb'): number {
  let count = 0
  const whole = Math.min(bytes.length, bitLength >>> 3)
  for (let i = 0; i < whole; i++) { let v = bytes[i]; v = v - ((v >> 1) & 0x55); v = (v & 0x33) + ((v >> 2) & 0x33); count += (v + (v >> 4)) & 0x0f }
  const rest = bitLength - whole * 8
  if (rest > 0 && whole < bytes.length) {
    const mask = order === 'msb' ? (0xff << (8 - rest)) & 0xff : (1 << rest) - 1
    let v = bytes[whole] & mask
    while (v) { count += v & 1; v >>= 1 }
  }
  return count
}
