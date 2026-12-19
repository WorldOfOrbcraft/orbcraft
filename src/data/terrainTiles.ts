import type {Bounds} from '../core/types'
import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'

/**
 * Elevation tiles stored as RGB images, in metres:
 * - `terrarium` (Mapzen/Tilezen): h = R·256 + G + B/256 − 32768; steps of 1/256 m from −32768 to 32767.996 m.
 * - `terrain-rgb` (Mapbox Terrain-RGB v1): h = −10000 + (R·65536 + G·256 + B)·0.1; steps of 0.1 m from −10000 to
 *   1667721.5 m.
 * A pixel with alpha 0 has no value (NaN).
 */
export type TerrainEncoding = 'terrarium' | 'terrain-rgb'

const RANGE: Record<TerrainEncoding, [number, number]> = {
  terrarium: [-32768, 32768 - 1 / 256],
  'terrain-rgb': [-10000, -10000 + (2 ** 24 - 1) * .1],
}

export function decodeTerrainPixel(r: number, g: number, b: number, encoding: TerrainEncoding): number {
  if (encoding === 'terrarium') return r * 256 + g + b / 256 - 32768
  if (encoding === 'terrain-rgb') return -10000 + (r * 65536 + g * 256 + b) * .1
  throw new TypeError(`Unknown terrain encoding ${String(encoding)}`)
}

/** Decode RGBA pixels into metres (NaN where alpha is 0). */
export function decodeTerrainRgba(rgba: ArrayLike<number>, encoding: TerrainEncoding, out = new Float32Array(rgba.length / 4)): Float32Array {
  if (rgba.length % 4 || out.length !== rgba.length / 4) throw new RangeError('RGBA length is not four times the output length')
  for (let i = 0; i < out.length; i++) out[i] = rgba[4 * i + 3] ? decodeTerrainPixel(rgba[4 * i], rgba[4 * i + 1], rgba[4 * i + 2], encoding) : NaN
  return out
}

export interface TerrainEncodeOptions {
  /** What to do with heights outside the range of the encoding: throw (default) or clamp to it. */
  outOfRange?: 'throw' | 'clamp'
}

/**
 * Encode metres as RGBA pixels, rounding to the nearest step of the encoding (halves upward, as `Math.round`). NaN and other non-finite values become transparent pixels.
 */
export function encodeTerrainRgba(values: ArrayLike<number>, encoding: TerrainEncoding, options: TerrainEncodeOptions = {}): Uint8ClampedArray {
  const range = RANGE[encoding]
  if (!range) throw new TypeError(`Unknown terrain encoding ${String(encoding)}`)
  const out = new Uint8ClampedArray(values.length * 4)
  for (let i = 0; i < values.length; i++) {
    let h = values[i]
    if (!Number.isFinite(h)) continue
    if (h < range[0] || h > range[1]) {
      if (options.outOfRange !== 'clamp') throw new RangeError(`Height ${h} m at ${i} is outside the ${encoding} range`)
      h = Math.min(range[1], Math.max(range[0], h))
    }
    // Integer number of steps, so that each byte is exact.
    const steps = encoding === 'terrarium' ? Math.round((h + 32768) * 256) : Math.round((h + 10000) * 10)
    const clamped = Math.min(steps, 2 ** 24 - 1)
    out[4 * i] = Math.floor(clamped / 65536)
    out[4 * i + 1] = Math.floor(clamped / 256) % 256
    out[4 * i + 2] = clamped % 256
    out[4 * i + 3] = 255
  }
  return out
}

export interface TerrainTile {
  x: number
  y: number
  /** Square tile of `size` × `size` RGBA pixels, rows north to south. */
  rgba: ArrayLike<number>
  size: number
}

export interface TerrainMosaicOptions {
  zoom: number
  encoding: TerrainEncoding
  /** Bounds of the grid nodes, endpoints included. West may exceed 180 or lie below −180; tiles wrap in longitude. */
  bounds: Bounds
  width: number
  height: number
  /** `bilinear` (default) interpolates decoded metres between the four nearest pixel centres; `nearest` takes the pixel that holds the node. */
  sampling?: 'bilinear' | 'nearest'
}

const MERCATOR_LIMIT = 360 / Math.PI * Math.atan(Math.exp(Math.PI)) - 90

/**
 * Resample Web Mercator elevation tiles of one zoom onto an equal-angle `ElevationGrid`.
 *
 * Each node at (lon, lat) is placed in the global pixel space of the zoom, u = (lon + 180)/360 · 2^z · size and
 * v = (1 − ln tan(π/4 + φ/2)/π)/2 · 2^z · size; pixel (i, j) covers [i, i+1) × [j, j+1) and its value sits at its
 * centre (i + ½, j + ½). Bilinear sampling interpolates the decoded heights of the four centres around the node,
 * across tile edges, wrapping in longitude and holding the first and last rows at the poles of the square. A node
 * that needs a missing tile or a transparent pixel, or that lies past ±85.0511°, is NaN: no coverage is invented.
 */
export function mosaicTerrainTiles(tiles: readonly TerrainTile[], options: TerrainMosaicOptions): ElevationGrid {
  const {zoom, encoding, width, height} = options
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 24) throw new RangeError(`Invalid zoom ${zoom}`)
  const n = 2 ** zoom, size = tiles[0]?.size
  if (!size) throw new RangeError('No tiles to mosaic')
  const decoded = new Map<number, Float32Array>()
  for (const tile of tiles) {
    if (tile.size !== size || !Number.isInteger(size) || size < 1) throw new RangeError('Tiles of a mosaic share one integer size')
    if (!Number.isInteger(tile.x) || !Number.isInteger(tile.y) || tile.x < 0 || tile.y < 0 || tile.x >= n || tile.y >= n) throw new RangeError(`Tile ${tile.x}/${tile.y} is outside zoom ${zoom}`)
    if (tile.rgba.length !== size * size * 4) throw new RangeError(`Tile ${tile.x}/${tile.y} has ${tile.rgba.length} bytes, not ${size * size * 4}`)
    const key = tile.y * n + tile.x
    if (decoded.has(key)) throw new RangeError(`Tile ${tile.x}/${tile.y} is given twice`)
    decoded.set(key, decodeTerrainRgba(tile.rgba, encoding))
  }
  const world = n * size
  const pixel = (i: number, j: number): number => {
    const column = ((i % world) + world) % world, row = Math.min(world - 1, Math.max(0, j))
    const values = decoded.get(Math.floor(row / size) * n + Math.floor(column / size))
    return values ? values[(row % size) * size + column % size] : NaN
  }
  const grid = defineElevationGrid({bounds: options.bounds, width, height, values: new Float32Array(width * height)})
  const [west, south, east, north] = grid.bounds, values = grid.values, nearest = options.sampling === 'nearest'
  for (let row = 0; row < height; row++) {
    const lat = north - (north - south) * row / (height - 1)
    if (Math.abs(lat) > MERCATOR_LIMIT) {values.fill(NaN, row * width, row * width + width); continue}
    const phi = lat * Math.PI / 180, v = (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2 * world
    for (let column = 0; column < width; column++) {
      const lon = west + (east - west) * column / (width - 1), u = (lon + 180) / 360 * world
      let value: number
      if (nearest) value = pixel(Math.floor(u), Math.min(world - 1, Math.floor(v)))
      else {
        const x = u - .5, y = v - .5, i = Math.floor(x), j = Math.floor(y), tx = x - i, ty = y - j
        const a = pixel(i, j), b = pixel(i + 1, j), c = pixel(i, j + 1), d = pixel(i + 1, j + 1)
        value = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
        // A weight of exactly zero on a missing pixel still leaves no coverage there, as NaN · 0 is NaN.
      }
      values[row * width + column] = value
    }
  }
  return grid
}

/** Tiles of one zoom that a terrain mosaic of these bounds reads (with the one-pixel margin of bilinear sampling). */
export function terrainTilesFor(bounds: Bounds, zoom: number, size = 256): [x: number, y: number][] {
  const [west, south, east, north] = bounds
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 24) throw new RangeError(`Invalid zoom ${zoom}`)
  if (![west, south, east, north].every(Number.isFinite) || west >= east || south >= north || east - west > 360) throw new RangeError('Invalid bounds')
  const n = 2 ** zoom, world = n * size
  const v = (lat: number) => {const phi = Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, lat)) * Math.PI / 180; return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2 * world}
  const u = (lon: number) => (lon + 180) / 360 * world
  const x0 = Math.floor((u(west) - 1) / size), x1 = Math.floor((u(east) + 1) / size)
  const y0 = Math.max(0, Math.floor((v(north) - 1) / size)), y1 = Math.min(n - 1, Math.floor((v(south) + 1) / size))
  const out: [number, number][] = [], seen = new Set<number>()
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const wrapped = ((x % n) + n) % n
    if (!seen.has(y * n + wrapped)) {seen.add(y * n + wrapped); out.push([wrapped, y])}
  }
  return out
}
