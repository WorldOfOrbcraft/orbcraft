// Candidates for region labels: where in a region a label may go, worked out once from its source geometry in the
// frame's own units (`regionLabelAnchors`), then put on the canvas each frame (`regionLabelCandidates`).
import type {Polygon, MultiPolygon, Position} from 'geojson'
import {regionLabelPoint} from '../content/spatial'
import type {LabelProjection, LabelProjector} from './candidates'
import {labelProjector} from './candidates'

/**
 * A place for a region's label in the region's frame (longitude, latitude in degrees, or the plane's units), with
 * `distance` from it to the nearest edge of the region in the same units (the radius of the widest circle round it
 * that stays inside), and its cost.
 */
export interface RegionLabelAnchor {
  point: Position
  distance: number
  cost: number
  /**
   * `pole`: the point of the largest polygon farthest from its outline (polylabel), cost 0. `centroid`: that
   * polygon's centre of area, when it lies inside (a crescent's does not), cost 1. `seed`: the point given, when
   * inside, cost 2. `part`: the pole of another polygon of the region, largest first, cost 3, 4, ...
   */
  source: 'pole' | 'centroid' | 'seed' | 'part'
}

/** A generator of anchors: the default is `regionLabelAnchors`; a page may give its own (a seed from its data, a capital). */
export type RegionAnchorGenerator = (geometry: Polygon | MultiPolygon) => RegionLabelAnchor[]

export interface RegionAnchorOptions {
  /** Precision of the poles, in the frame's units (default 1% of the shorter side of each polygon's box). */
  precision?: number
  /** A point the page knows for the region (a seed of `seedPartition`, a capital); kept when it lies inside. */
  seed?: Position
  /** How many other polygons of a multipolygon get an anchor (default 2). */
  parts?: number
}

/** A ring's positions; readonly coordinates are welcome (0.19.0). */
type Ring = readonly (readonly number[])[]

/**
 * A polygon or multipolygon as `regionLabelAnchors` reads it (0.19.0, #136): a GeoJSON `Polygon` or `MultiPolygon`,
 * readonly or not.
 */
export type RegionLabelGeometry =
  | {readonly type: 'Polygon'; readonly coordinates: readonly Ring[]}
  | {readonly type: 'MultiPolygon'; readonly coordinates: readonly (readonly Ring[])[]}
/**
 * What `regionLabelAnchors` takes: a geometry, or anything that carries one in `geometry` (a `Region` of /content, a
 * GeoJSON `Feature`). A feature without geometry has no anchor.
 */
export type RegionLabelSource = RegionLabelGeometry | {readonly geometry: RegionLabelGeometry | null}
function ringArea(ring: Ring): number {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return Math.abs(a) / 2
}
function polygonArea(polygon: readonly Ring[]): number {
  if (!polygon.length) return 0
  let a = ringArea(polygon[0])
  for (let h = 1; h < polygon.length; h++) a -= ringArea(polygon[h])
  return a > 0 ? a : 0
}
/** Distance from a point to a polygon's outline, positive inside (even-odd, holes outside). */
function signedDistance(polygon: readonly Ring[], px: number, py: number): number {
  let inside = false, min = Infinity
  for (const ring of polygon) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      let x = xj, y = yj
      const dx = xi - xj, dy = yi - yj
      if (dx !== 0 || dy !== 0) {
        const t = ((px - xj) * dx + (py - yj) * dy) / (dx * dx + dy * dy)
        if (t > 1) {x = xi; y = yi} else if (t > 0) {x += dx * t; y += dy * t}
      }
      const d = (px - x) ** 2 + (py - y) ** 2
      if (d < min) min = d
    }
  }
  const d = Math.sqrt(min)
  return inside ? d : -d
}
function centroid(ring: Ring): [number, number] | null {
  let a = 0, cx = 0, cy = 0
  const x0 = ring[0][0], y0 = ring[0][1]
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0] - x0, ay = ring[j][1] - y0, bx = ring[i][0] - x0, by = ring[i][1] - y0, f = ax * by - bx * ay
    cx += (ax + bx) * f; cy += (ay + by) * f; a += f * 3
  }
  return a === 0 ? null : [x0 + cx / a, y0 + cy / a]
}

/**
 * Where a region's label may go, cheapest first (see `RegionLabelAnchor.source`): the pole of inaccessibility of its
 * largest polygon (#113: inside a non-convex region, where its centre of area may lie outside), its centre of area
 * when inside, the seed when inside, and the poles of its next largest polygons. Work it out once for a region and
 * keep it: it does not depend on the view. `source` is a polygon or multipolygon, or a `Region` or `Feature` that
 * carries one (0.19.0, #136). The geometry is not changed.
 */
export function regionLabelAnchors(source: RegionLabelSource, options: RegionAnchorOptions = {}): RegionLabelAnchor[] {
  const geometry = 'coordinates' in source ? source : source.geometry
  if (!geometry) return []
  const polygons = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).filter(p => p.length && p[0].length >= 3)
  if (!polygons.length) return []
  const areas = polygons.map(polygonArea), byArea = polygons.map((_, k) => k).sort((a, b) => areas[b] - areas[a] || a - b)
  const largest = polygons[byArea[0]], out: RegionLabelAnchor[] = []
  const pole = (polygon: readonly Ring[]) => regionLabelPoint({geometry: {type: 'Polygon', coordinates: polygon}} as unknown as Parameters<typeof regionLabelPoint>[0], {precision: options.precision})
  const first = pole(largest)
  if (first) out.push({point: first.point, distance: first.distance, cost: 0, source: 'pole'})
  const centre = centroid(largest[0])
  if (centre) {
    const d = signedDistance(largest, centre[0], centre[1])
    if (d > 0) out.push({point: centre, distance: d, cost: 1, source: 'centroid'})
  }
  if (options.seed) {
    const [x, y] = options.seed
    let best = -Infinity
    for (const polygon of polygons) best = Math.max(best, signedDistance(polygon, x, y))
    if (best > 0) out.push({point: [x, y], distance: best, cost: 2, source: 'seed'})
  }
  const parts = Math.min(options.parts ?? 2, byArea.length - 1)
  for (let k = 1; k <= parts; k++) {
    const anchor = pole(polygons[byArea[k]])
    if (anchor && anchor.distance > 0) out.push({point: anchor.point, distance: anchor.distance, cost: 2 + k, source: 'part'})
  }
  return out
}

export interface RegionCandidateOptions {
  /**
   * Leave out an anchor whose widest circle is less than this many pixels across on the canvas (default 0), as
   * `labelMinSize` of the region painter does.
   */
  minSize?: number
  /**
   * Cost added for each pixel the label's half diagonal exceeds the anchor's circle on the canvas, divided by the half
   * diagonal (default 4): a label that overflows its region loses to one that fits elsewhere in it.
   */
  overflow?: number
  /** Added to every cost (default 0). */
  cost?: number
  /**
   * Candidates round each anchor besides the anchor itself (0.19.0, #118: move inside the region before giving up):
   * this many, evenly spaced from the east, as far from the anchor as the label still fits in its circle (half the
   * circle's radius when it does not fit at all), each costing the anchor's cost plus `aroundCost`. Default 0.
   */
  around?: number
  /** Added to the cost of a candidate round an anchor (default 0.5). */
  aroundCost?: number
  /**
   * 0.20.0 (#170): an anchor that only the projection's clip rectangle cuts away (just off the canvas) still gets its
   * candidates, so that those `around` it on the canvas are found; the layout passes over the ones off it. Default false.
   */
  offCanvas?: boolean
}

/**
 * Candidates for a region label of `width` × `height` pixels from its anchors: each anchor put on the canvas by
 * `project` (a d3 projection's clipping hides the far side of a globe; see `labelProjector`), its circle's radius
 * measured on the canvas north-south. An anchor put nowhere has no candidate.
 */
export function regionLabelCandidates(anchors: readonly RegionLabelAnchor[], project: LabelProjection | LabelProjector,
  width: number, height: number, options: RegionCandidateOptions = {}): Float64Array {
  const to = 'stream' in project && typeof project.stream === 'function' ? labelProjector(project as LabelProjection, {offCanvas: options.offCanvas}) : project as LabelProjector
  const minSize = options.minSize ?? 0, weight = options.overflow ?? 4, base = options.cost ?? 0
  const half = Math.hypot(width, height) / 2, around = Math.max(0, Math.floor(options.around ?? 0)), aroundCost = options.aroundCost ?? 0.5
  const out = new Float64Array(anchors.length * 3 * (1 + around))
  let k = 0
  for (const anchor of anchors) {
    const [x, y] = anchor.point, at = to([x, y])
    if (!at) continue
    // The circle's radius on the canvas: to its north, or its south where the north is nowhere (over a pole).
    const edge = to([x, y + anchor.distance]) ?? to([x, y - anchor.distance])
    const radius = edge ? Math.hypot(edge[0] - at[0], edge[1] - at[1]) : 0
    if (minSize > 0 && 2 * radius < minSize) continue
    const cost = base + anchor.cost + (half > radius ? weight * (half - radius) / half : 0)
    out[3 * k] = at[0]; out[3 * k + 1] = at[1]; out[3 * k + 2] = cost
    k++
    const reach = radius > half ? radius - half : radius / 2
    if (reach > 0) for (let a = 0; a < around; a++) {
      const angle = 2 * Math.PI * a / around
      out[3 * k] = at[0] + reach * Math.cos(angle); out[3 * k + 1] = at[1] - reach * Math.sin(angle); out[3 * k + 2] = cost + aroundCost
      k++
    }
  }
  return 3 * k === out.length ? out : out.slice(0, 3 * k)
}
