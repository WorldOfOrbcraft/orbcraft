/**
 * Static sea-water connectivity ("spill level") over a row-major elevation grid.
 *
 * For every cell the solver returns the lowest uniform water level at which the
 * cell is submerged *and* joined to a seed through submerged cells: the minimum,
 * over all four-connected paths from any seed, of the maximum elevation on the
 * path (both ends included). It is the priority-flood / minimax-path transform,
 * so `spill >= elevation` everywhere it is defined, and for any level L the cells
 * with `spill <= L` are exactly what a flood fill from the seeds over
 * `elevation <= L` reaches. Closed depressions that do not touch a seed receive
 * the level of their lowest outlet, never their own floor.
 *
 * Grids are cell-centred, north row first, west column first. `wrapX` joins the
 * first and last column (antimeridian); `crossPoles` joins each cell of the first
 * (last) row with the cell half-way round the same row, the four-connected step
 * across a pole on a global equirectangular grid (requires an even width).
 * Inputs are never modified.
 */

/** Spill output for cells no seed can reach (isolated by missing data). */
export const SPILL_UNREACHED_I16 = 32767
export const SPILL_NODATA_I16 = -32768

export interface SpillOptions {
  /** Seed cell indices (`row * width + col`). Missing or out-of-range seeds throw. */
  seeds: Iterable<number>
  /** Join first and last column. Default true (global longitude grid). */
  wrapX?: boolean
  /** Join first/last-row cells across the pole. Default false. */
  crossPoles?: boolean
  /** Elevation value that marks missing data, besides NaN. Missing cells block water. */
  nodata?: number
  /**
   * When set, every seed must lie at or below this elevation, and every cell that a
   * seed reaches through terrain at or below it counts as seed water: its spill
   * level is its own elevation. This is identical to seeding the whole deep-water
   * component, and only changes results below this level.
   */
  seedComponentMaxM?: number
}

export interface SpillResultI16 {spill: Int16Array; reached: number; nodata: number; maxLevel: number}
export interface SpillResultF64 {spill: Float64Array; reached: number; nodata: number; maxLevel: number}

function checkGrid(length: number, width: number, height: number, crossPoles: boolean) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || length !== width * height)
    throw Error('Invalid spill grid')
  if (crossPoles && width % 2) throw Error('crossPoles needs an even grid width')
}

/**
 * Int16 metre grids (e.g. quantized DEMs) use an exact bucket queue: O(n) time,
 * 4 bytes per cell of queue links plus the Int16 output. Valid elevations must be
 * below 32767. Missing cells come back as -32768; cells no seed reaches as 32767.
 */
export function spillLevelsI16(elevation: Int16Array, width: number, height: number, options: SpillOptions): SpillResultI16 {
  const wrapX = options.wrapX ?? true, crossPoles = options.crossPoles ?? false
  checkGrid(elevation.length, width, height, crossPoles)
  const n = elevation.length, OFF = 32768, UN = SPILL_UNREACHED_I16
  const nod = options.nodata, hasNod = nod !== undefined
  const spill = new Int16Array(n).fill(UN), next = new Int32Array(n), heads = new Int32Array(65536).fill(-1)
  let missing = 0
  for (let i = 0; i < n; i++) {
    const h = elevation[i]
    if (hasNod && h === nod) { spill[i] = SPILL_NODATA_I16; missing++ }
    else if (h >= UN) throw Error(`Elevation ${h} at cell ${i} is outside the Int16 spill range`)
  }
  let pending = 0, low = 65535, reached = 0
  const t = options.seedComponentMaxM
  for (const s of options.seeds) {
    if (!Number.isInteger(s) || s < 0 || s >= n) throw Error(`Seed ${s} is outside the grid`)
    if (hasNod && elevation[s] === nod) throw Error(`Seed ${s} is missing data`)
    if (t !== undefined && elevation[s] > t) throw Error(`Seed ${s} at ${elevation[s]} m is above ${t} m`)
    if (spill[s] !== UN) continue
    const k = elevation[s] + OFF
    spill[s] = elevation[s]; next[s] = heads[k]; heads[k] = s; pending++; if (k < low) low = k
  }
  if (!pending) throw Error('Spill needs at least one seed')
  const half = width >> 1, lastRow = n - width
  let level = low
  while (pending) {
    let c = heads[level]
    while (c < 0) c = heads[++level]
    heads[level] = next[c]; pending--; reached++
    const key = level - OFF, x = c % width
    // Inlined four-neighbour visit: key' = max(key, h[n]).
    let m: number
    m = x > 0 ? c - 1 : wrapX ? c + width - 1 : -1
    if (m >= 0 && spill[m] === UN) { const h = elevation[m], k = (h > key ? h : key); spill[m] = k; const b = k + OFF; next[m] = heads[b]; heads[b] = m; pending++ }
    m = x + 1 < width ? c + 1 : wrapX ? c - width + 1 : -1
    if (m >= 0 && spill[m] === UN) { const h = elevation[m], k = (h > key ? h : key); spill[m] = k; const b = k + OFF; next[m] = heads[b]; heads[b] = m; pending++ }
    m = c >= width ? c - width : crossPoles ? (x < half ? c + half : c - half) : -1
    if (m >= 0 && m !== c && spill[m] === UN) { const h = elevation[m], k = (h > key ? h : key); spill[m] = k; const b = k + OFF; next[m] = heads[b]; heads[b] = m; pending++ }
    m = c < lastRow ? c + width : crossPoles ? (x < half ? c + half : c - half) : -1
    if (m >= 0 && m !== c && spill[m] === UN) { const h = elevation[m], k = (h > key ? h : key); spill[m] = k; const b = k + OFF; next[m] = heads[b]; heads[b] = m; pending++ }
  }
  let maxLevel = -Infinity
  for (let i = 0; i < n; i++) {
    const s = spill[i]
    if (s === SPILL_NODATA_I16 || s === UN) continue
    if (t !== undefined && s <= t) spill[i] = elevation[i]
    if (s > maxLevel) maxLevel = s
  }
  return {spill, reached, nodata: missing, maxLevel}
}

/**
 * General float grids use a binary heap (O(n log n)). Missing cells (NaN or
 * `nodata`) come back as NaN; unreachable cells as +Infinity.
 */
export function spillLevels(elevation: ArrayLike<number>, width: number, height: number, options: SpillOptions): SpillResultF64 {
  const wrapX = options.wrapX ?? true, crossPoles = options.crossPoles ?? false
  checkGrid(elevation.length, width, height, crossPoles)
  const n = elevation.length, nod = options.nodata
  const spill = new Float64Array(n).fill(Infinity), done = new Uint8Array(n)
  let missing = 0
  for (let i = 0; i < n; i++) {
    const h = elevation[i]
    if (Number.isNaN(h) || h === nod) { spill[i] = NaN; done[i] = 1; missing++ }
    else if (!Number.isFinite(h)) throw Error(`Elevation ${h} at cell ${i} is not finite`)
  }
  const heapKey = new Float64Array(n), heapCell = new Int32Array(n)
  let size = 0
  const push = (cell: number, key: number) => {
    let i = size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heapKey[p] <= key) break
      heapKey[i] = heapKey[p]; heapCell[i] = heapCell[p]; i = p
    }
    heapKey[i] = key; heapCell[i] = cell
  }
  const pop = () => {
    const cell = heapCell[0], key = heapKey[--size], last = heapCell[size]
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= size) break
      if (c + 1 < size && heapKey[c + 1] < heapKey[c]) c++
      if (heapKey[c] >= key) break
      heapKey[i] = heapKey[c]; heapCell[i] = heapCell[c]; i = c
    }
    heapKey[i] = key; heapCell[i] = last
    return cell
  }
  const t = options.seedComponentMaxM
  for (const s of options.seeds) {
    if (!Number.isInteger(s) || s < 0 || s >= n) throw Error(`Seed ${s} is outside the grid`)
    if (done[s] && Number.isNaN(spill[s])) throw Error(`Seed ${s} is missing data`)
    if (t !== undefined && elevation[s] > t) throw Error(`Seed ${s} at ${elevation[s]} m is above ${t} m`)
    if (done[s]) continue
    done[s] = 1; spill[s] = elevation[s]; push(s, elevation[s])
  }
  if (!size) throw Error('Spill needs at least one seed')
  const half = width >> 1, lastRow = n - width
  let reached = 0, maxLevel = -Infinity
  const visit = (m: number, key: number) => {
    if (m < 0 || done[m]) return
    const h = elevation[m], k = h > key ? h : key
    done[m] = 1; spill[m] = k; push(m, k)
  }
  while (size) {
    const c = pop(), key = spill[c], x = c % width
    reached++
    visit(x > 0 ? c - 1 : wrapX ? c + width - 1 : -1, key)
    visit(x + 1 < width ? c + 1 : wrapX ? c - width + 1 : -1, key)
    visit(c >= width ? c - width : crossPoles ? (x < half ? c + half : c - half) : -1, key)
    visit(c < lastRow ? c + width : crossPoles ? (x < half ? c + half : c - half) : -1, key)
  }
  for (let i = 0; i < n; i++) {
    const s = spill[i]
    if (!Number.isFinite(s)) continue
    if (s > maxLevel) maxLevel = s
    if (t !== undefined && s <= t) spill[i] = elevation[i]
  }
  return {spill, reached, nodata: missing, maxLevel}
}

export {globalCellIndex} from '../core/globalCell'

/** Ocean mask at a uniform water level: 1 where `spill <= level` (missing and unreached cells stay 0). */
export function seaMaskAtLevel(spill: ArrayLike<number>, level: number, unreached = SPILL_UNREACHED_I16, nodata = SPILL_NODATA_I16) {
  const mask = new Uint8Array(spill.length)
  for (let i = 0; i < spill.length; i++) {
    const s = spill[i]
    if (s <= level && s !== nodata && s !== unreached && !Number.isNaN(s)) mask[i] = 1
  }
  return mask
}

/**
 * Block order-statistic downsampling of an elevation plane and its spill plane by an
 * integer factor. Each output cell takes the lower median of the valid source cells
 * of its block in each plane separately. Because `spill >= elevation` cell by cell,
 * the k-th smallest spill of a block is >= its k-th smallest elevation, so the output
 * keeps `spill >= elevation`. A block with no valid cell is `nodata` in both planes.
 */
export function downsampleSpillI16(elevation: Int16Array, spill: Int16Array, width: number, height: number, factor: number, nodata = SPILL_NODATA_I16) {
  if (elevation.length !== width * height || spill.length !== elevation.length) throw Error('Invalid spill planes')
  if (!Number.isInteger(factor) || factor < 1 || width % factor || height % factor) throw Error('Factor must divide the grid')
  const ow = width / factor, oh = height / factor, outH = new Int16Array(ow * oh), outS = new Int16Array(ow * oh)
  const a = new Int16Array(factor * factor), b = new Int16Array(factor * factor)
  for (let oy = 0; oy < oh; oy++) for (let ox = 0; ox < ow; ox++) {
    let count = 0
    for (let y = oy * factor; y < (oy + 1) * factor; y++) {
      const row = y * width
      for (let x = ox * factor; x < (ox + 1) * factor; x++) {
        const h = elevation[row + x]
        if (h === nodata) continue
        a[count] = h; b[count] = spill[row + x]; count++
      }
    }
    const o = oy * ow + ox
    if (!count) { outH[o] = nodata; outS[o] = nodata; continue }
    const k = (count - 1) >> 1
    outH[o] = a.subarray(0, count).sort()[k]; outS[o] = b.subarray(0, count).sort()[k]
  }
  return {elevation: outH, spill: outS, width: ow, height: oh}
}
