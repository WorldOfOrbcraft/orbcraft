// An audit of how much of the sphere each region paints (0.26.0, ochre #4): three realms were painted as their
// complements for a whole version without anything noticing. A region of a layer drawn on a sphere that covers more than
// half of it is nearly always a ring that d3 read the wrong way round, or one that winds round a pole or crosses ±180°
// and was never split; this finds them at build time, from the geometry alone.
import {geoArea} from 'd3-geo'
import type {Polygon, MultiPolygon, Position} from '../core/geojson'
import type {Region, RegionLayer} from '../content/types'
import {woundForSphere, type PolarRings} from './regions'

/** What one region paints on a sphere. */
export interface RegionCoverage {
  id: string
  /** The share of the sphere (0–1) that `drawRegions` paints for it: its geometry wound by `woundForSphere`. */
  painted: number
  /** The share d3 reads from the rings as they are given (`drawPlaneRegions` under a sphere, `geoPath` of the geometry). */
  asGiven: number
  /** A step of a ring jumps more than 180° of longitude (a ring across ±180° that was not split at the antimeridian). */
  crossesSeam: boolean
  /** A ring winds once round the pole axis (a cap or a band: read as `polar` says, never by its planar turn). */
  windsPole: boolean
}

/** A finding of `auditRegionCoverage`. */
export interface RegionCoverageIssue {
  id: string
  /**
   * `over-half`: `drawRegions` paints more than `limit` of the sphere for it. `complement`: its rings as given read as
   * more than `limit` (a ring wound the other way), and the painters wind them (`painted` is below it) but d3 itself,
   * a GeoJSON export or `drawPlaneRegions` under a sphere paints the rest of the globe. `seam`: a ring crosses ±180°
   * without being split; `pole`: a ring winds round a pole (read as `polar` says, so it needs that to be right).
   */
  kind: 'over-half' | 'complement' | 'seam' | 'pole'
  message: string
  coverage: RegionCoverage
}

export interface RegionCoverageOptions {
  /** The share of the sphere above which a region is reported (default 0.5: more than a hemisphere). */
  limit?: number
  /** How rings round a pole are read, as `drawRegions`' `polar` (default `nearer`). */
  polar?: PolarRings
  /** Ids of regions that are meant to be large or to wind a pole (an ocean, a cap): none of their findings are reported. */
  allow?: readonly string[]
  /** Report rings that cross ±180° or wind a pole (`seam`, `pole`), which a layer cut at the antimeridian has none of. Default true. */
  seams?: boolean
}

const FULL = 4 * Math.PI

/** Ring features: steps jumping over 180° of longitude, and the net longitude turned (±360 once round a pole). */
function ringSeams(ring: readonly Position[]): {jumps: number; travel: number} {
  let jumps = 0, travel = 0
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i], q = ring[i + 1 === n ? 0 : i + 1]
    const d = q[0] - p[0]
    // A step along a pole from -180 to 180 closes a cut cap: a figure of the plane, not a crossing.
    if (d === 0 || (Math.abs(d) === 360 && p[1] === q[1] && Math.abs(p[1]) === 90)) continue
    if (d > 180) {jumps++; travel += d - 360} else if (d < -180) {jumps++; travel += d + 360} else travel += d
  }
  return {jumps, travel}
}

/**
 * What each region of a layer (or list of regions) paints on a sphere, and what is wrong with it (0.26.0): the share of
 * the globe `drawRegions` paints (`painted`, from d3's spherical area of the wound geometry), the share the rings as given
 * read as, and the rings that cross ±180° or wind a pole. A region over `limit` of the sphere is `over-half`; one that
 * the painters rescue by winding but d3 reads as its complement is `complement`. Inputs are not changed; nothing is
 * drawn. For a build step or a test: `expect(auditRegionCoverage(layer).issues).toEqual([])`.
 */
export function auditRegionCoverage(layer: RegionLayer | readonly Pick<Region, 'id' | 'geometry'>[], options: RegionCoverageOptions = {}): {regions: RegionCoverage[]; issues: RegionCoverageIssue[]} {
  const list = 'regions' in layer ? layer.regions : layer, limit = options.limit ?? 0.5, allow = new Set(options.allow ?? [])
  const regions: RegionCoverage[] = [], issues: RegionCoverageIssue[] = []
  for (const region of list) {
    const geometry = region.geometry as Polygon | MultiPolygon
    let crossesSeam = false, windsPole = false
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    for (const polygon of polygons) for (const ring of polygon) {
      const {jumps, travel} = ringSeams(ring)
      if (jumps) crossesSeam = true
      if (Math.abs(travel) > 180) windsPole = true
    }
    const coverage: RegionCoverage = {id: region.id, painted: geoArea(woundForSphere(geometry, options.polar) as never) / FULL, asGiven: geoArea(geometry as never) / FULL, crossesSeam, windsPole}
    regions.push(coverage)
    const percent = (share: number) => `${(100 * share).toFixed(1)}%`
    if (allow.has(region.id)) continue
    if (coverage.painted > limit) issues.push({id: region.id, kind: 'over-half', coverage,
      message: `region ${region.id} paints ${percent(coverage.painted)} of the sphere: a ring wound the wrong way, or one that winds round a pole or crosses ±180° and was not split`})
    else if (coverage.asGiven > limit) issues.push({id: region.id, kind: 'complement', coverage,
      message: `region ${region.id} reads as ${percent(coverage.asGiven)} of the sphere as given (its complement): the painters wind it, d3 and exports do not`})
    if (options.seams !== false) {
      if (crossesSeam) issues.push({id: region.id, kind: 'seam', coverage, message: `region ${region.id} has a ring that crosses ±180° (split it at the antimeridian)`})
      if (windsPole) issues.push({id: region.id, kind: 'pole', coverage, message: `region ${region.id} has a ring that winds round a pole (read as ${String(options.polar ?? 'nearer')})`})
    }
  }
  return {regions, issues}
}
