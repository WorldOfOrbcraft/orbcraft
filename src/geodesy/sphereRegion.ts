import {geoContains} from 'd3-geo'
import type {GeoPermissibleObjects} from 'd3-geo'
import type {LonLat} from '../core/types'
import {wrapLongitude} from '../core/angles'
import {arcAngleOfVectors, toUnitVector} from '../core/sphereMath'
import {windPolygonForD3} from './sphereWinding'

// Regions of a sphere by their outline (0.24.0): caps and bands round a stated pole (serina), and how far a position
// lies inside a region (sagan4's "well inside by a margin"). GeoJSON.Positions are [lon, lat] degrees, distances metres on a
// sphere of an explicit radius; inputs are never changed.

const check = (radius: number, point: LonLat) => {
  if (!(radius > 0) || !Number.isFinite(radius)) throw new RangeError('The radius of the sphere must be a positive number of metres')
  if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) throw new RangeError('A distance from an outline needs a finite position')
}

/**
 * The edge of a polar region: one latitude, a function of longitude, or key points `[lon, lat]` joined linearly in
 * longitude round the whole turn (the last key point leads back to the first across the antimeridian).
 */
export type PolarEdge = number | ((longitude: number) => number) | readonly (readonly number[])[]
export interface PolarCapOptions {
  /** A second edge nearer the pole: the region is the band between the two (no cap round the pole). */
  hole?: PolarEdge
  /** Degrees of longitude between samples of an edge (default 2; key points are always kept). */
  step?: number
}

function edgeFunction(edge: PolarEdge): (longitude: number) => number {
  if (typeof edge === 'number') return () => edge
  if (typeof edge === 'function') return edge
  if (!edge.length) throw new RangeError('A polar edge needs at least one key point')
  const keys = edge.map(p => [wrapLongitude(p[0], 'west'), p[1]] as const).sort((a, b) => a[0] - b[0])
  return longitude => {
    if (keys.length === 1) return keys[0][1]
    const lon = wrapLongitude(longitude, 'west')
    let i = 0
    while (i < keys.length && keys[i][0] <= lon) i++
    const a = keys[(i + keys.length - 1) % keys.length], b = keys[i % keys.length]
    let span = b[0] - a[0], along = lon - a[0]
    if (span <= 0) span += 360
    if (along < 0) along += 360
    return span ? a[1] + (b[1] - a[1]) * along / span : a[1]
  }
}
function edgeRing(edge: PolarEdge, step: number): GeoJSON.Position[] {
  const at = edgeFunction(edge), longitudes = new Set<number>()
  for (let lon = -180; lon < 180; lon += step) longitudes.add(lon)
  if (typeof edge === 'object') for (const p of edge) longitudes.add(wrapLongitude(p[0], 'west'))
  longitudes.add(180)
  const ring = [...longitudes].sort((a, b) => a - b).map((lon): GeoJSON.Position => {
    const lat = at(lon)
    if (!(Math.abs(lat) <= 90)) throw new RangeError(`A polar edge has latitude ${lat} at longitude ${lon}`)
    return [lon, lat]
  })
  ring.push([...ring[0]])
  return ring
}

/**
 * The region round a pole out to an edge, as a GeoJSON polygon wound for d3 (0.24.0, from serina): the cap round
 * `pole` whichever way the edge runs and however far from the pole it reaches, or with `hole` the band between the
 * two edges. The edge is sampled every `step` degrees of longitude from -180 and closed at 180; it stays on its side
 * of the pole, so the cap is that of `pole` even when the edge lies in the other hemisphere.
 */
export function polarCap(pole: 'north' | 'south', edge: PolarEdge, options: PolarCapOptions = {}): GeoJSON.Polygon {
  const step = options.step ?? 2
  if (!(step > 0)) throw new RangeError('polarCap needs a positive step')
  const rings = [edgeRing(edge, step)]
  if (options.hole !== undefined) rings.push(edgeRing(options.hole, step))
  return {type: 'Polygon', coordinates: windPolygonForD3(rings, false, pole)}
}

type Ring = readonly GeoJSON.Position[]
function ringsOf(object: GeoPermissibleObjects | null, out: Ring[] = []): Ring[] {
  switch (object?.type) {
    case 'FeatureCollection': if ('features' in object) object.features.forEach(f => ringsOf(f, out)); break
    case 'Feature': if ('geometry' in object) ringsOf(object.geometry, out); break
    case 'GeometryCollection': if ('geometries' in object) object.geometries.forEach(g => ringsOf(g, out)); break
    case 'Polygon': if ('coordinates' in object) out.push(...object.coordinates); break
    case 'MultiPolygon': if ('coordinates' in object) object.coordinates.forEach((p: GeoJSON.Position[][]) => out.push(...p))
  }
  return out
}
/** The outline's vertices as unit vectors, one run per ring with its closing edge, cached per object (inputs are not changed). */
const outlines = new WeakMap<object, Float64Array[]>()
function outlineOf(object: GeoPermissibleObjects): Float64Array[] {
  let runs = outlines.get(object)
  if (!runs) {
    runs = ringsOf(object).filter(ring => ring.length > 1).map(ring => {
      const n = ring.length, run = new Float64Array(3 * (n + 1))
      toUnitVector(ring[n - 1], run.subarray(0, 3))
      for (let i = 0; i < n; i++) toUnitVector(ring[i], run.subarray(3 * i + 3, 3 * i + 6))
      return run
    })
    outlines.set(object, runs)
  }
  return runs
}
/** Smallest angle (radians) from the unit vector p to the outline, stopping early once below `stop`. */
function outlineAngle(runs: readonly Float64Array[], p: readonly number[], stop: number): number {
  let min = Infinity
  for (const run of runs) {
    for (let k = 3; k < run.length; k += 3) {
      const d = arcAngleOfVectors(p, run, run, k - 3, k)
      if (d < min && (min = d) < stop) return min
    }
  }
  return min
}

/**
 * The distance in metres from a position to the outline of the polygons in the object, along the sphere: positive
 * inside, negative outside, with d3's orientation (`sphereContains`; wind authored regions with `windForSphere`
 * first). Edges are great-circle arcs, as d3 draws them; an open ring's closing edge counts. Infinity without rings.
 * The outline's unit vectors are cached per object, so test many points against one unchanged object.
 */
export function sphereSignedDistance(object: GeoPermissibleObjects, point: LonLat, radius: number): number {
  check(radius, point)
  const d = outlineAngle(outlineOf(object), toUnitVector(point), -1) * radius
  return geoContains(object, point) ? d : -d
}
/**
 * Whether a position lies inside the polygons of the object (d3's orientation) and at least `marginM` metres from
 * every edge of their outline (0.24.0, from sagan4): a test for points that should sit well inside a region. Stops at
 * the first edge closer than the margin. `sphereSignedDistance(object, point, radius) >= marginM`, faster.
 */
export function sphereInsideBy(object: GeoPermissibleObjects, point: LonLat, marginM: number, radius: number): boolean {
  check(radius, point)
  if (!geoContains(object, point)) return false
  const margin = marginM / radius
  return outlineAngle(outlineOf(object), toUnitVector(point), margin) >= margin
}
