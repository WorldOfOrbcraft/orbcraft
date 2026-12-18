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
//
// Every variant below adds the same products in the same order as the
// general loop (for each line b, for each tap pair, top row then bottom row,
// left then right), so the bytes match. They differ only in where the
// per-line values live: hoisted into locals instead of read per tap.
function sampleRow(out: Uint8ClampedArray, start: number, cols: ReturnType<typeof columns>, lines: Pair[], n: number) {
  if (n === 1 && cols.stride === 2) return sampleRow11(out, start, cols, lines[0])
  if (n === 2 && cols.stride === 4) return sampleRow22(out, start, cols, lines[0], lines[1])
  const {slot, x, weight, stride} = cols
  let covered = 0
  for (let i = 0; i < x.length; i += stride, start += 4) {
    let sr = 0, sg = 0, sb = 0, sa = 0
    for (let b = 0; b < n; b++) {
      const line = lines[b]
      const top = line.top.tiles, bottom = line.bottom.tiles, y = line.y, y1 = line.y1, w1 = line.fy, w0 = 1 - w1
      for (let k = i; k < i + stride; k += 2) {
        const s0 = slot[k], s1 = slot[k + 1], x0 = x[k], x1 = x[k + 1], v0 = weight[k], v1 = weight[k + 1]
        let l = top[s0], r = top[s1]
        if (l) {
          const o = y + x0, a = l[o + 3] * (v0 * w0)
          sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a
        }
        if (r) {
          const o = y + x1, a = r[o + 3] * (v1 * w0)
          sr += r[o] * a; sg += r[o + 1] * a; sb += r[o + 2] * a; sa += a
        }
        l = bottom[s0]; r = bottom[s1]
        if (l) {
          const o = y1 + x0, a = l[o + 3] * (v0 * w1)
          sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a
        }
        if (r) {
          const o = y1 + x1, a = r[o + 3] * (v1 * w1)
          sr += r[o] * a; sg += r[o + 1] * a; sb += r[o + 2] * a; sa += a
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

// One bilinear tap per output pixel: output no coarser than the source.
function sampleRow11(out: Uint8ClampedArray, start: number, cols: ReturnType<typeof columns>, line: Pair) {
  const {slot, x, weight} = cols
  const top = line.top.tiles, bottom = line.bottom.tiles, y = line.y, y1 = line.y1, w1 = line.fy, w0 = 1 - w1
  let covered = 0
  for (let k = 0; k < x.length; k += 2, start += 4) {
    const s0 = slot[k], s1 = slot[k + 1], x0 = x[k], x1 = x[k + 1], v0 = weight[k], v1 = weight[k + 1]
    let sr = 0, sg = 0, sb = 0, sa = 0
    let l = top[s0], r = top[s1]
    if (l) {
      const o = y + x0, a = l[o + 3] * (v0 * w0)
      sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a
    }
    if (r) {
      const o = y + x1, a = r[o + 3] * (v1 * w0)
      sr += r[o] * a; sg += r[o + 1] * a; sb += r[o + 2] * a; sa += a
    }
    l = bottom[s0]; r = bottom[s1]
    if (l) {
      const o = y1 + x0, a = l[o + 3] * (v0 * w1)
      sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a
    }
    if (r) {
      const o = y1 + x1, a = r[o + 3] * (v1 * w1)
      sr += r[o] * a; sg += r[o + 1] * a; sb += r[o + 2] * a; sa += a
    }
    if (!sa) continue
    out[start] = sr / sa; out[start + 1] = sg / sa; out[start + 2] = sb / sa
    out[start + 3] = sa
    if (out[start + 3]) covered++
  }
  return covered
}

// Two by two taps: output pixels one to two source pixels wide.
function sampleRow22(out: Uint8ClampedArray, start: number, cols: ReturnType<typeof columns>, p: Pair, q: Pair) {
  const {slot, x, weight} = cols
  const pt = p.top.tiles, pb = p.bottom.tiles, py = p.y, py1 = p.y1, p1 = p.fy, p0 = 1 - p1
  const qt = q.top.tiles, qb = q.bottom.tiles, qy = q.y, qy1 = q.y1, q1 = q.fy, q0 = 1 - q1
  let covered = 0
  for (let i = 0; i < x.length; i += 4, start += 4) {
    const s0 = slot[i], s1 = slot[i + 1], s2 = slot[i + 2], s3 = slot[i + 3]
    const x0 = x[i], x1 = x[i + 1], x2 = x[i + 2], x3 = x[i + 3]
    const v0 = weight[i], v1 = weight[i + 1], v2 = weight[i + 2], v3 = weight[i + 3]
    let sr = 0, sg = 0, sb = 0, sa = 0, l, o, a
    // Line p: pair (0, 1), then pair (2, 3); each top row, then bottom row.
    if ((l = pt[s0])) { o = py + x0; a = l[o + 3] * (v0 * p0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pt[s1])) { o = py + x1; a = l[o + 3] * (v1 * p0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pb[s0])) { o = py1 + x0; a = l[o + 3] * (v0 * p1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pb[s1])) { o = py1 + x1; a = l[o + 3] * (v1 * p1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pt[s2])) { o = py + x2; a = l[o + 3] * (v2 * p0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pt[s3])) { o = py + x3; a = l[o + 3] * (v3 * p0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pb[s2])) { o = py1 + x2; a = l[o + 3] * (v2 * p1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = pb[s3])) { o = py1 + x3; a = l[o + 3] * (v3 * p1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    // Line q, same order.
    if ((l = qt[s0])) { o = qy + x0; a = l[o + 3] * (v0 * q0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qt[s1])) { o = qy + x1; a = l[o + 3] * (v1 * q0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qb[s0])) { o = qy1 + x0; a = l[o + 3] * (v0 * q1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qb[s1])) { o = qy1 + x1; a = l[o + 3] * (v1 * q1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qt[s2])) { o = qy + x2; a = l[o + 3] * (v2 * q0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qt[s3])) { o = qy + x3; a = l[o + 3] * (v3 * q0); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qb[s2])) { o = qy1 + x2; a = l[o + 3] * (v2 * q1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
    if ((l = qb[s3])) { o = qy1 + x3; a = l[o + 3] * (v3 * q1); sr += l[o] * a; sg += l[o + 1] * a; sb += l[o + 2] * a; sa += a }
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
