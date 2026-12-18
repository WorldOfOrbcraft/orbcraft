import type {ImageWindowBounds} from './imageWindow'

export interface ImageGrid {
  readonly tilePixels: number
  readonly pixelDegrees: number
  readonly columns: number
  readonly rows: number
}

/** Key of a tile in the map `resampleImageWindow` reads (columns stay below a million at any usable level). */
export function imageWindowTileKey(row: number, column: number): number {
  return row * 0x100000 + column
}

type Tile = Uint8ClampedArray | null | undefined
type Tiles = ReadonlyMap<number, Uint8ClampedArray | null>

// Keep the footprint weights in double precision. The order of the four
// neighbours and the final rounding both matter for partially transparent edges.
function columns(origin: number, size: number, left: number, width: number, tx: number, ty: number, g: ImageGrid) {
  const t = g.tilePixels, pixels = t * g.columns, share = 1 / (tx * ty)
  const taps = width * tx * 2
  const slot = new Uint32Array(taps), x = new Uint32Array(taps), weight = new Float64Array(taps)
  const slots = new Map<number, number>()
  let k = 0
  for (let i = left; i < left + width; i++) for (let a = 0; a < tx; a++) {
    const lon = origin + (i + (a + 0.5) / tx) * size
    const gx = (lon + 180) / g.pixelDegrees - 0.5
    const ix = Math.floor(gx), fx = gx - ix
    for (let dx = 0; dx < 2; dx++, k++) {
      const u = ((ix + dx) % pixels + pixels) % pixels, col = Math.floor(u / t)
      let index = slots.get(col)
      if (index === undefined) {index = slots.size; slots.set(col, index)}
      slot[k] = index
      x[k] = 4 * (u - col * t)
      weight[k] = share * (dx ? fx : 1 - fx)
    }
  }
  return {addresses: [...slots.keys()], slot, x, weight, stride: tx * 2}
}

type Lines = {tiles: Tile[], row: number}
type Pair = {top: Lines, bottom: Lines, y: number, y1: number, fy: number}

// Map keys and integer divisions are resolved outside the pixel loop. A
// bilinear tap needs at most two tile rows, including across a seam.
function sampleRow(out: Uint8ClampedArray, start: number, cols: ReturnType<typeof columns>, lines: Pair[], n: number) {
  const {slot, x, weight, stride} = cols
  let covered = 0
  for (let i = 0; i < x.length; i += stride, start += 4) {
    let sr = 0, sg = 0, sb = 0, sa = 0
    for (let b = 0; b < n; b++) {
      const line = lines[b]
      for (let k = i; k < i + stride; k += 2) {
        for (let d = 0; d < 2; d++) {
          const tiles = d ? line.bottom.tiles : line.top.tiles
          const row = d ? line.y1 : line.y, wy = d ? line.fy : 1 - line.fy
          const l = tiles[slot[k]], r = tiles[slot[k + 1]]
          if (l) {
            const o = row + x[k], a = l[o + 3] * (weight[k] * wy)
            sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a
          }
          if (r) {
            const o = row + x[k + 1], a = r[o + 3] * (weight[k + 1] * wy)
            sr += r[o] * a; sg += r[o + 1] * a; sb += r[o + 2] * a; sa += a
          }
        }
      }
    }
    if (!sa) continue
    out[start] = sr / sa; out[start + 1] = sg / sa; out[start + 2] = sb / sa
    out[start + 3] = sa
    if (out[start + 3]) covered++
  }
  return covered
}

/** One implementation for synchronous and cooperative reads. Limit scratch
 * space even for a very wide, short window. No copy of a source tile is made. */
export function* imageWindowRows(g: ImageGrid, bounds: ImageWindowBounds, width: number, height: number, tiles: Tiles) {
  const [west, south, east, north] = bounds
  const outLon = (east - west) / width, outLat = (north - south) / height
  const tx = Math.min(4, Math.max(1, Math.ceil(outLon / g.pixelDegrees - 0.01)))
  const ty = Math.min(4, Math.max(1, Math.ceil(outLat / g.pixelDegrees - 0.01)))
  const t = g.tilePixels, maxY = t * g.rows - 1
  const pixels = new Uint8ClampedArray(width * height * 4)
  let covered = 0
  for (let left = 0; left < width; left += 2048) {
    const cols = columns(west, outLon, left, Math.min(2048, width - left), tx, ty, g)
    const cache = new Map<number, Lines>()
    function source(row: number) {
      let entry = cache.get(row)
      if (!entry) {
        entry = {row, tiles: cols.addresses.map(c => tiles.get(imageWindowTileKey(row, c)))}
        cache.set(row, entry)
      }
      return entry
    }
    const lines: Pair[] = []
    for (let j = 0; j < height; j++) {
      let n = 0
      for (let b = 0; b < ty; b++) {
        const lat = north - (j + (b + 0.5) / ty) * outLat
        if (lat > 90 || lat < -90) continue
        const gy = (90 - lat) / g.pixelDegrees - 0.5, y0 = Math.floor(gy)
        const v = Math.min(maxY, Math.max(0, y0)), v1 = Math.min(maxY, Math.max(0, y0 + 1))
        const top = source(Math.floor(v / t)), bottom = source(Math.floor(v1 / t))
        lines[n++] = {top, bottom, y: (v - top.row * t) * t * 4, y1: (v1 - bottom.row * t) * t * 4, fy: gy - y0}
      }
      covered += sampleRow(pixels, 4 * (j * width + left), cols, lines, n)
      if (cache.size > 8) cache.clear()
      if (j + 1 < height || left + 2048 < width) yield
    }
  }
  return {pixels, coverage: covered / (width * height)}
}
