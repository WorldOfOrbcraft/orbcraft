// Mutable state of one surface-transport engine, and the per-row spans that keep every pass sparse.
//
// Persistent per engine: the origin offsets (ox, oy, oz: origin minus cell position on the unit sphere, Float64, zero for
// an untouched cell), the published displacement (east, north), this frame's candidates (candE, candN) and the spans.
// The offsets and candidates are allocated at the first wind; until then an engine holds only east, north and the spans.
// A grid of N cells then holds 3 x 8 N + 4 x 4 N bytes (5 MiB at 512 x 256). The passes' scratch (row rings, row
// buffers) lives in their modules, shared by every engine and sized to a few rows.
import type {TransportGrid} from './grid'

/** Winds whose squared speed reaches this, (m/s)^2, are absurd and treated as calm. */
export const HUGE_WIND2 = 1e12

export interface TransportState {
  readonly grid: TransportGrid
  readonly east: Float32Array
  readonly north: Float32Array
  ox: Float64Array
  oy: Float64Array
  oz: Float64Array
  candE: Float32Array
  candN: Float32Array
  allocated: boolean
  /** Per row, the first and last column of: cells with wind (w), displaced cells (d), cells published non-zero (p), and
   * this frame's work span (k: displaced or published). A row with nothing has lo > hi. */
  readonly wLo: Int32Array
  readonly wHi: Int32Array
  readonly dLo: Int32Array
  readonly dHi: Int32Array
  readonly pLo: Int32Array
  readonly pHi: Int32Array
  readonly kLo: Int32Array
  readonly kHi: Int32Array
  /** 1 where the row holds a non-zero offset (or wind that is about to make one). Every non-zero offset lies in a dirty
   * row, inside its displaced span. */
  readonly rowDirty: Uint8Array
  revision: number
  liveWind: boolean
  dirtyRows: number
  publishedRows: number
}

const EMPTY64 = new Float64Array(0), EMPTY32 = new Float32Array(0)

export function createTransportState(grid: TransportGrid): TransportState {
  const {W, H, N} = grid
  const lo = () => new Int32Array(H).fill(W), hi = () => new Int32Array(H).fill(-1)
  return {
    grid, east: new Float32Array(N), north: new Float32Array(N),
    ox: EMPTY64, oy: EMPTY64, oz: EMPTY64, candE: EMPTY32, candN: EMPTY32, allocated: false,
    wLo: lo(), wHi: hi(), dLo: lo(), dHi: hi(), pLo: lo(), pHi: hi(), kLo: lo(), kHi: hi(),
    rowDirty: new Uint8Array(H), revision: 0, liveWind: false, dirtyRows: 0, publishedRows: 0,
  }
}

/** Allocates the offsets and candidates (once, at the first wind). */
export function allocateTransport(s: TransportState): void {
  if (s.allocated) return
  const N = s.grid.N
  s.allocated = true
  s.ox = new Float64Array(N); s.oy = new Float64Array(N); s.oz = new Float64Array(N)
  s.candE = new Float32Array(N); s.candN = new Float32Array(N)
}

/** Finds each row's wind span (cells above calm and below absurd) and returns the largest squared speed (0: no wind). */
export function scanWind(s: TransportState, wE: ArrayLike<number>, wN: ArrayLike<number>, calm2: number): number {
  const {W, H} = s.grid, wLo = s.wLo, wHi = s.wHi
  let maxS2 = 0
  for (let y = 0; y < H; y++) {
    const row = y * W
    let lo = W, hi = -1
    for (let x = 0; x < W; x++) {
      const u = +wE[row + x], v = +wN[row + x], s2 = u * u + v * v
      if (s2 > calm2 && s2 < HUGE_WIND2) {if (lo === W) lo = x; hi = x; if (s2 > maxS2) maxS2 = s2}
    }
    wLo[y] = lo; wHi[y] = hi
  }
  return maxS2
}

/** Widens the displaced spans by the wind spans (wind is about to displace those cells) and marks their rows dirty. */
export function markWindRows(s: TransportState): void {
  const {H} = s.grid, {wLo, wHi, dLo, dHi, rowDirty} = s
  for (let y = 0; y < H; y++) {
    if (wLo[y] > wHi[y]) continue
    rowDirty[y] = 1
    if (wLo[y] < dLo[y]) dLo[y] = wLo[y]
    if (wHi[y] > dHi[y]) dHi[y] = wHi[y]
  }
}

/**
 * Rows of new offsets that a pass produces while it still reads the old ones, copied over the old ones once no later row
 * can read them. Rows are produced in increasing order and a slot is committed just before row y + depth takes it, so a
 * pass whose row y reads no row below y - depth + 1 gets exactly the result of a full second plane while holding
 * `depth` rows. Shared by every engine (passes never interleave).
 */
export class RowRing {
  x = new Float64Array(0)
  y = new Float64Array(0)
  z = new Float64Array(0)
  lo = new Int32Array(0)
  hi = new Int32Array(0)
  /** Grid row each slot holds, or -1. */
  row = new Int32Array(0)
  W = 0
  depth = 0

  /** Prepares `depth` empty slots of W cells. The storage grows when needed, and drops back when a call needs less than
   * an eighth of more than 64 Ki cells (a frame of extreme winds can ask for the whole grid). */
  open(W: number, depth: number): void {
    const cells = W * depth, have = this.x.length
    if (have < cells || (have > 65536 && have > 8 * cells)) {this.x = new Float64Array(cells); this.y = new Float64Array(cells); this.z = new Float64Array(cells)}
    if (this.row.length < depth) {this.lo = new Int32Array(depth); this.hi = new Int32Array(depth); this.row = new Int32Array(depth)}
    this.W = W; this.depth = depth
    this.row.fill(-1, 0, depth)
  }

  /** The slot for grid row y, after committing the row it held. Columns lo..hi of the slot will be committed. */
  take(s: TransportState, y: number, lo: number, hi: number): number {
    const slot = y % this.depth
    this.commit(s, slot)
    this.row[slot] = y; this.lo[slot] = lo; this.hi[slot] = hi
    return slot * this.W
  }

  /** Commits every pending slot. */
  flush(s: TransportState): void {
    for (let k = 0; k < this.depth; k++) this.commit(s, k)
  }

  private commit(s: TransportState, slot: number): void {
    const y = this.row[slot]
    if (y < 0) return
    this.row[slot] = -1
    const W = this.W, from = slot * W - y * W, rx = this.x, ry = this.y, rz = this.z, ox = s.ox, oy = s.oy, oz = s.oz
    for (let i = y * W + this.lo[slot], end = y * W + this.hi[slot]; i <= end; i++) {ox[i] = rx[i + from]; oy[i] = ry[i + from]; oz[i] = rz[i + from]}
  }
}

/** Zero displacement everywhere; array references are kept. Does not bump the revision. */
export function clearTransport(s: TransportState): void {
  const {W} = s.grid
  s.east.fill(0); s.north.fill(0)
  s.rowDirty.fill(0); s.wLo.fill(W); s.wHi.fill(-1); s.dLo.fill(W); s.dHi.fill(-1); s.pLo.fill(W); s.pHi.fill(-1); s.kLo.fill(W); s.kHi.fill(-1)
  s.dirtyRows = 0; s.publishedRows = 0; s.liveWind = false
  if (s.allocated) {s.ox.fill(0); s.oy.fill(0); s.oz.fill(0); s.candE.fill(0); s.candN.fill(0)}
}
