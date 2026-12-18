// Grid tables of the surface transport (src/simulation/surfaceTransport.ts): cell-centre trigonometry, the strain
// stencil widths and their inverse chords. Immutable after construction, so engines of the same grid size (several
// bodies sharing one resolution) share one table set; see `transportGrid`.

export interface TransportGrid {
  readonly W: number
  readonly H: number
  readonly N: number
  /** W / 2: the column shift of the mirrored row across a pole. */
  readonly half: number
  /** Cell width in longitude and height in latitude, radians. */
  readonly dLonR: number
  readonly dLatR: number
  /** sin and cos of each row-centre latitude (row 0 is the northernmost). */
  readonly sinLat: Float64Array
  readonly cosLat: Float64Array
  /** sin and cos of each column-centre longitude (column 0 starts at -180 degrees). */
  readonly sinLon: Float64Array
  readonly cosLon: Float64Array
  /** Strain stencil: columns x -+ stride[y] (widening toward the poles, as in the forces' reduced grid) and rows y -+ 1. */
  readonly stride: Int32Array
  /** Inverse chord of the east-west and north-south stencils on the unit sphere (0 where the chord vanishes). */
  readonly invChordX: Float64Array
  readonly invChordY: Float64Array
}

// Small: a 512 x 256 grid holds about 14 KiB of tables. Kept per size while some engine may still use it.
const cache = new Map<string, WeakRef<TransportGrid>>()

/** The tables of a W x H grid, shared with every engine of that size that is still alive. */
export function transportGrid(W: number, H: number): TransportGrid {
  const key = W + 'x' + H, hit = cache.get(key)?.deref()
  if (hit) return hit
  const grid = buildGrid(W, H)
  cache.set(key, new WeakRef(grid))
  return grid
}

function buildGrid(W: number, H: number): TransportGrid {
  const half = W >> 1, dLonR = 2 * Math.PI / W, dLatR = Math.PI / H
  const sinLat = new Float64Array(H), cosLat = new Float64Array(H), sinLon = new Float64Array(W), cosLon = new Float64Array(W)
  for (let y = 0; y < H; y++) {const lat = Math.PI / 2 - (y + .5) * dLatR; sinLat[y] = Math.sin(lat); cosLat[y] = Math.cos(lat)}
  for (let x = 0; x < W; x++) {const lon = -Math.PI + (x + .5) * dLonR; sinLon[x] = Math.sin(lon); cosLon[x] = Math.cos(lon)}
  const stride = new Int32Array(H), invChordX = new Float64Array(H), invChordY = new Float64Array(H)
  for (let y = 0; y < H; y++) {
    const k = Math.min(Math.max(1, Math.ceil(.5 * dLatR / (dLonR * Math.max(cosLat[y], 1e-9)))), half)
    stride[y] = k
    const cx = 2 * cosLat[y] * Math.sin(k * dLonR)
    invChordX[y] = cx > 1e-9 ? 1 / cx : 0
    invChordY[y] = 1 / (2 * Math.sin((Math.min(H - 1, y + 1) - Math.max(0, y - 1)) * dLatR / 2))
  }
  return Object.freeze({W, H, N: W * H, half, dLonR, dLatR, sinLat, cosLat, sinLon, cosLon, stride, invChordX, invChordY})
}
