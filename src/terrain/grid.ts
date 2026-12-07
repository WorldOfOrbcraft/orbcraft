import type {ElevationGrid, ElevationGridView, GridRun} from '../core/types'
export type {ElevationGridView, GridRegion, ElevationGrid, GridRun} from '../core/types'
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
/** Bilinear sampling; missing coverage remains transparent, never zero-filled. */
export function sampleElevation(grid: ElevationGridView, longitude: number, latitude: number, method: 'bilinear' | 'nearest' = 'bilinear'): number | null {
  const [west, south, east, north] = grid.bounds
  const lon = longitude >= west && longitude <= east ? longitude : longitude + 360 * Math.round(((west + east) / 2 - longitude) / 360)
  if (lon < west || lon > east || latitude < south || latitude > north) return null
  const x = (lon - west) / (east - west) * (grid.width - 1), y = (north - latitude) / (north - south) * (grid.height - 1)
  if (method === 'nearest') {const value = grid.values[Math.round(y) * grid.width + Math.round(x)]; return Number.isFinite(value) && value !== grid.noData ? value : null}
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.ceil(x), y1 = Math.ceil(y)
  const a = grid.values[y0 * grid.width + x0], b = grid.values[y0 * grid.width + x1], c = grid.values[y1 * grid.width + x0], d = grid.values[y1 * grid.width + x1]
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d) || a === grid.noData || b === grid.noData || c === grid.noData || d === grid.noData) return null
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
  for (let y = 0; y < height; y++) {
    const row = (flipY ? height - 1 - y : y) * width
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      cells[row + x] = (bytes[index >> 3] & (128 >> (index & 7))) ? on : off
    }
  }
  return cells
}

/** Decode a raw 16-bit signed grid (little-endian unless stated). */
export function decodeInt16Grid(bytes: ArrayBuffer, width: number, height: number, littleEndian = true): Int16Array {
  if (bytes.byteLength !== width * height * 2) throw new RangeError('Grid dimensions mismatch')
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
