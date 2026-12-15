import type {RegionLayer} from './types'

/**
 * Round-trip equality of region geometry (0.24.0): rings compared as cycles. Since 0.20.0 (#161, `ringStarts: false`
 * by default) `encodeRegionLayers` and `buildRegionTopology` give back each ring from one of its junctions, so a decoded
 * ring is the same figure as its source but may start at another vertex. These functions say whether two shapes are
 * the same figure point for point: the same vertices in the same direction, whatever vertex each ring starts at; the
 * closing vertex of a closed ring is not counted. Coordinates compare exactly (`===`, every dimension given). Nothing
 * here changes its input.
 */

type Ring = readonly (readonly number[])[]
type Shape =
  | {readonly type: 'Polygon'; readonly coordinates: readonly Ring[]}
  | {readonly type: 'MultiPolygon'; readonly coordinates: readonly (readonly Ring[])[]}

const samePoint = (a: readonly number[], b: readonly number[]): boolean => {
  if (a.length !== b.length) return false
  for (let d = 0; d < a.length; d++) if (a[d] !== b[d]) return false
  return true
}
/** Vertices of a ring without its closing repeat. */
const openLength = (ring: Ring): number => ring.length > 1 && samePoint(ring[0], ring[ring.length - 1]) ? ring.length - 1 : ring.length

/**
 * Whether two rings are one cycle: the same vertices in the same order and direction, starting anywhere. Closed and
 * open rings compare alike (the closing vertex is not counted). A reversed ring is not the same (its winding differs).
 */
export function sameRing(a: Ring, b: Ring): boolean {
  const n = openLength(a)
  if (n !== openLength(b)) return false
  if (n === 0) return true
  for (let shift = 0; shift < n; shift++) {
    if (!samePoint(a[0], b[shift])) continue
    let k = 1
    while (k < n && samePoint(a[k], b[(k + shift) % n])) k++
    if (k === n) return true
  }
  return false
}

/**
 * Whether two polygons or multipolygons are the same figure as an encoding gives it back: the same type, the same
 * polygons and rings in the same order, each ring the same cycle (`sameRing`).
 */
export function sameRegionGeometry(a: Shape, b: Shape): boolean {
  if (a.type !== b.type) return false
  const pa = a.type === 'Polygon' ? [a.coordinates] : a.coordinates, pb = b.type === 'Polygon' ? [b.coordinates as readonly Ring[]] : b.coordinates as readonly (readonly Ring[])[]
  if (pa.length !== pb.length) return false
  for (let p = 0; p < pa.length; p++) {
    if (pa[p].length !== pb[p].length) return false
    for (let r = 0; r < pa[p].length; r++) if (!sameRing(pa[p][r], pb[p][r])) return false
  }
  return true
}

/** Structural equality of plain data; a key whose value is undefined counts as absent (as JSON writes it). */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b)
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    if (a.length !== other.length) return false
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], other[i])) return false
    return true
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter(key => o[key] !== undefined)
  const kx = keys(x), ky = keys(y)
  if (kx.length !== ky.length) return false
  for (const key of kx) if (!(key in y) || !sameData(x[key], y[key])) return false
  return true
}

/**
 * Whether region layers are the same as an encoding round trip should give them back (0.24.0): the same layers and
 * regions in the same order, every field but `geometry` structurally equal (an undefined field counts as absent),
 * and each region's geometry the same figure (`sameRegionGeometry`: rings as cycles). The check for
 * `decodeRegionLayers(encodeRegionLayers(layers))` against `layers` with the default `ringStarts: false`; with
 * `ringStarts: true` the rings also start where they did, and a plain deep equality holds as well.
 */
export function sameRegionLayers(a: RegionLayer | readonly RegionLayer[], b: RegionLayer | readonly RegionLayer[]): boolean {
  const la: readonly RegionLayer[] = Array.isArray(a) ? a : [a as RegionLayer], lb: readonly RegionLayer[] = Array.isArray(b) ? b : [b as RegionLayer]
  if (la.length !== lb.length) return false
  for (let l = 0; l < la.length; l++) {
    const {regions: ra, ...ia} = la[l], {regions: rb, ...ib} = lb[l]
    if (!sameData(ia, ib) || ra.length !== rb.length) return false
    for (let i = 0; i < ra.length; i++) {
      const {geometry: ga, ...fa} = ra[i], {geometry: gb, ...fb} = rb[i]
      if (!sameData(fa, fb) || !sameRegionGeometry(ga, gb)) return false
    }
  }
  return true
}
