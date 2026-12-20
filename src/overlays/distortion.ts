// Distortion of a map projection (0.49): Tissot's indicatrix at a point, a lattice of indicatrices to draw over a map,
// and grids of a distortion measure as a scalar layer.
//
// The measures are those of Snyder, "Map Projections: A Working Manual" (USGS PP 1395, 1987), eqs. 4-9 to 4-12 and
// pp. 20-24: the scale along the meridian h and the parallel k, the angle θ′ between them on the map, the semi-axes a ≥ b
// of the indicatrix, the area scale s = a·b and the maximum angular deformation ω = 2 asin((a − b)/(a + b)). The partial
// derivatives are central differences of the projection itself (one-sided where the two sides disagree, as at a seam
// or at the edge of an interruption), so any projection a d3 projection or a plain function describes can be measured.
// The sphere is the unit sphere: a projection's `scale()` (pixels per radius) is divided out unless `scale` is given.
// The ellipse is also given in the projection's output coordinates (for d3 these have y down) by a 2 × 2 singular value
// decomposition of the Jacobian, so it can be drawn as it is.
import {RAD} from '../core/angles'
import type {Bounds, ElevationGrid, LonLat} from '../core/types'
import type {ScalarLayer} from '../core/scene'

/** A projection to measure: a d3 projection, or any function from [longitude, latitude] in degrees to plane coordinates. */
export interface DistortionProjection {
  (position: [number, number]): [number, number] | null | undefined
  scale?(): number
}
/** Options shared by the measuring functions. */
export interface DistortionOptions {
  /** Plane units per radius of the unit sphere. Default `projection.scale()` if it has one, else 1. */
  scale?: number
  /** The difference step in degrees. Default 1e-4 (the error of the central difference is then near 10⁻⁹ relative). */
  step?: number
}
/** Tissot's indicatrix at a point, with the measures Snyder derives from it. */
export interface TissotIndicatrix {
  position: LonLat
  /** The projected position, in the projection's output coordinates. */
  centre: [number, number]
  /** Scale along the meridian. */
  h: number
  /** Scale along the parallel. */
  k: number
  /** Greatest and least scale at the point (semi-axes of the indicatrix), a ≥ b. */
  a: number
  b: number
  /** Area scale a·b (1 everywhere on an equal-area map). */
  area: number
  /** Greatest angular deformation ω in degrees (0 everywhere on a conformal map). */
  angularDeformation: number
  /** Angle between the projected meridian and parallel, degrees in (0, 180): 90 where they cross at right angles. */
  intersection: number
  /** Direction of the major axis in the output coordinates, radians anticlockwise from +x in those coordinates. */
  orientation: number
}

function scaleOf(projection: DistortionProjection, options: DistortionOptions) {
  const scale = options.scale ?? (typeof projection.scale === 'function' ? projection.scale() : 1)
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError('The scale of a distortion measure must be a positive number')
  return scale
}

/** d/du of the projection at a point, in plane units per degree; null where neither side is defined. */
function derivative(projection: DistortionProjection, lon: number, lat: number, dLon: number, dLat: number, centre: [number, number]): [number, number] | null {
  const ahead = projection([lon + dLon, lat + dLat]), behind = projection([lon - dLon, lat - dLat])
  const step = Math.hypot(dLon, dLat)
  const forward = ahead && Number.isFinite(ahead[0]) && Number.isFinite(ahead[1]) ? [(ahead[0] - centre[0]) / step, (ahead[1] - centre[1]) / step] as [number, number] : null
  const backward = behind && Number.isFinite(behind[0]) && Number.isFinite(behind[1]) ? [(centre[0] - behind[0]) / step, (centre[1] - behind[1]) / step] as [number, number] : null
  if (!forward) return backward
  if (!backward) return forward
  // The two sides agree away from a seam: the central difference. Across a seam one side jumps: keep the smaller.
  const gap = Math.hypot(forward[0] - backward[0], forward[1] - backward[1]), size = Math.max(Math.hypot(...forward), Math.hypot(...backward))
  if (gap <= 1e-2 * size + 1e-12) return [(forward[0] + backward[0]) / 2, (forward[1] + backward[1]) / 2]
  return Math.hypot(...forward) <= Math.hypot(...backward) ? forward : backward
}

/** Tissot's indicatrix at a position, or null where the projection or its derivatives are not defined (as at a pole). */
export function tissotAt(projection: DistortionProjection, position: readonly [number, number], options: DistortionOptions = {}): TissotIndicatrix | null {
  const [lon, lat] = position
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) throw new RangeError('A position is [longitude, latitude] in degrees')
  const step = options.step ?? 1e-4, scale = scaleOf(projection, options), cosPhi = Math.cos(lat * RAD)
  if (!(step > 0) || 90 - Math.abs(lat) < 2 * step) return null
  const centre = projection([lon, lat])
  if (!centre || !Number.isFinite(centre[0]) || !Number.isFinite(centre[1])) return null
  const east = derivative(projection, lon, lat, step, 0, centre), north = derivative(projection, lon, lat, 0, step, centre)
  if (!east || !north) return null
  // The Jacobian on the unit sphere: columns are the images of a unit step east and a unit step north.
  const per = 1 / (scale * RAD)
  const p = east[0] * per / cosPhi, r = east[1] * per / cosPhi, q = north[0] * per, s = north[1] * per
  const h = Math.hypot(q, s), k = Math.hypot(p, r), det = p * s - q * r
  // 2 × 2 singular values: J = R(β) diag(a, b) R(γ).
  const E = (p + s) / 2, F = (p - s) / 2, G = (r + q) / 2, H = (r - q) / 2
  const Q = Math.hypot(E, H), R = Math.hypot(F, G), a = Q + R, b = Math.abs(Q - R)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  const orientation = (Math.atan2(G, F) + Math.atan2(H, E)) / 2
  const sinTheta = h > 0 && k > 0 ? Math.abs(det) / (h * k) : 0
  // θ′ from its cosine as well, so it is obtuse when the meridian leans the other way.
  const cosTheta = h > 0 && k > 0 ? (p * q + r * s) / (h * k) : 0
  return {
    position: [lon, lat], centre: [centre[0], centre[1]], h, k, a, b, area: Math.abs(det),
    angularDeformation: a > 0 ? 2 * Math.asin(Math.min(1, (a - b) / (a + b))) / RAD : 0,
    intersection: Math.atan2(sinTheta, cosTheta) / RAD, orientation,
  }
}

/** Options of `tissotIndicatrices`. */
export interface TissotLatticeOptions extends DistortionOptions {
  /** Degrees between the centres along both axes. Default 30. */
  spacing?: number
  /** Area of the lattice, [west, south, east, north]. Default the globe within 80° of the equator. */
  bounds?: Bounds
}

/** Indicatrices on a regular lattice of parallels and meridians, without the points where they are not defined. */
export function tissotIndicatrices(projection: DistortionProjection, options: TissotLatticeOptions = {}): TissotIndicatrix[] {
  const spacing = options.spacing ?? 30, [west, south, east, north] = options.bounds ?? [-180, -80, 180, 80]
  if (!(spacing > 0) || !(east > west) || !(north >= south)) throw new RangeError('A lattice needs a positive spacing and bounds west < east, south <= north')
  const out: TissotIndicatrix[] = []
  // Centred in longitude, so the lattice is symmetric about the middle of the bounds (the whole globe: ±15°, ±45° …
  // for 30°), and the antimeridian is not taken twice.
  const first = west + ((east - west) % spacing || spacing) / 2
  for (let lat = Math.ceil(south / spacing) * spacing; lat <= north + 1e-9; lat += spacing) {
    for (let lon = first; lon < east; lon += spacing) {
      const found = tissotAt(projection, [lon, lat], options)
      if (found) out.push(found)
    }
  }
  return out
}

/** The path calls `drawTissotIndicatrices` makes: a CanvasRenderingContext2D, a Path2D or d3-path's path. */
export interface IndicatrixPath {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  closePath(): void
  ellipse?(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number): void
}
/** Options of `drawTissotIndicatrices`. */
export interface IndicatrixDrawOptions extends DistortionOptions {
  /** Angular radius of the circles on the sphere, degrees. Default 2.5. */
  radius?: number
  /**
   * `ellipse` draws the indicatrix (exact to first order: the ellipse of the derivatives); `circle` projects a small
   * circle of the sphere point by point, which shows the curvature as well. Default `ellipse`.
   */
  mode?: 'ellipse' | 'circle'
  /** Points of a projected circle. Default 48. */
  segments?: number
}

/** Adds the indicatrices to a path; the caller fills or strokes it. The projection is the one that measured them. */
export function drawTissotIndicatrices(path: IndicatrixPath, projection: DistortionProjection, indicatrices: readonly TissotIndicatrix[], options: IndicatrixDrawOptions = {}): void {
  const radius = options.radius ?? 2.5, mode = options.mode ?? 'ellipse', segments = Math.max(8, Math.floor(options.segments ?? 48))
  if (!(radius > 0 && radius < 90)) throw new RangeError('The radius of an indicatrix is in (0, 90) degrees')
  const scale = scaleOf(projection, options), rho = radius * RAD
  for (const t of indicatrices) {
    if (mode === 'ellipse') {
      const rx = t.a * rho * scale, ry = t.b * rho * scale, [x, y] = t.centre
      if (path.ellipse) {
        path.moveTo(x + rx * Math.cos(t.orientation), y + rx * Math.sin(t.orientation))
        path.ellipse(x, y, rx, ry, t.orientation, 0, 2 * Math.PI)
      } else {
        for (let i = 0; i <= segments; i++) {
          const u = 2 * Math.PI * i / segments, ex = rx * Math.cos(u), ey = ry * Math.sin(u)
          const px = x + ex * Math.cos(t.orientation) - ey * Math.sin(t.orientation), py = y + ex * Math.sin(t.orientation) + ey * Math.cos(t.orientation)
          if (i === 0) path.moveTo(px, py); else path.lineTo(px, py)
        }
      }
      path.closePath()
      continue
    }
    const phi = t.position[1] * RAD, sinPhi = Math.sin(phi), cosPhi = Math.cos(phi)
    let open = false
    for (let i = 0; i < segments; i++) {
      const azimuth = 2 * Math.PI * i / segments
      const sinLat = sinPhi * Math.cos(rho) + cosPhi * Math.sin(rho) * Math.cos(azimuth)
      const lat = Math.asin(Math.max(-1, Math.min(1, sinLat)))
      const lon = t.position[0] + Math.atan2(Math.sin(azimuth) * Math.sin(rho) * cosPhi, Math.cos(rho) - sinPhi * sinLat) / RAD
      const point = projection([lon, lat / RAD])
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {open = false; continue}
      if (open) path.lineTo(point[0], point[1]); else {path.moveTo(point[0], point[1]); open = true}
    }
    if (open) path.closePath()
  }
}

/** A measure of distortion for a grid. */
export type DistortionMeasure =
  /** Area scale a·b. */
  | 'area'
  /** log₂ of the area scale: 0 on an equal-area map, +1 where areas are doubled. */
  | 'log-area'
  /** Greatest angular deformation ω, degrees. */
  | 'angle'
  /** Greatest and least scale a and b. */
  | 'max-scale' | 'min-scale'
  /** a / b: 1 on a conformal map. */
  | 'scale-ratio'
  /** Scale along the meridian h and along the parallel k. */
  | 'meridian-scale' | 'parallel-scale'
  /** Airy–Kavrayskiy local measure √(((ln a)² + (ln b)²)/2): 0 only where the map is locally an isometry. */
  | 'airy-kavrayskiy'

/** Options of `distortionGrid`. */
export interface DistortionGridOptions extends DistortionOptions {
  measure: DistortionMeasure
  /** Nodes along longitude and latitude, endpoints included. Default 181 × 91 (2° over the globe). */
  width?: number
  height?: number
  /** Default the globe. Latitudes at a pole are measured 10⁻³ degrees inside it. */
  bounds?: Bounds
  /** The value of a node where the measure is not defined. Default -9999. */
  noData?: number
}

/** One measure of an indicatrix. */
export function distortionValue(t: TissotIndicatrix, measure: DistortionMeasure): number {
  switch (measure) {
    case 'area': return t.area
    case 'log-area': return Math.log2(t.area)
    case 'angle': return t.angularDeformation
    case 'max-scale': return t.a
    case 'min-scale': return t.b
    case 'scale-ratio': return t.a / t.b
    case 'meridian-scale': return t.h
    case 'parallel-scale': return t.k
    case 'airy-kavrayskiy': return Math.sqrt((Math.log(t.a) ** 2 + Math.log(t.b) ** 2) / 2)
  }
  throw new RangeError(`Unknown distortion measure ${String(measure)}`)
}

/** A grid of one distortion measure over longitude and latitude, rows north to south, as the scalar layers take it. */
export function distortionGrid(projection: DistortionProjection, options: DistortionGridOptions): ElevationGrid {
  const width = options.width ?? 181, height = options.height ?? 91, noData = options.noData ?? -9999
  const bounds: Bounds = options.bounds ? [...options.bounds] as Bounds : [-180, -90, 180, 90]
  const [west, south, east, north] = bounds
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) throw new RangeError('A distortion grid has at least 2 × 2 nodes')
  if (!(east > west) || !(north > south) || south < -90 || north > 90 || east - west > 360) throw new RangeError('Invalid distortion grid bounds')
  const values = new Float32Array(width * height), limit = 90 - 1e-3
  for (let row = 0; row < height; row++) {
    const lat = Math.max(-limit, Math.min(limit, north - (north - south) * row / (height - 1)))
    for (let column = 0; column < width; column++) {
      const lon = west + (east - west) * column / (width - 1)
      const t = tissotAt(projection, [lon, lat], options)
      const value = t ? distortionValue(t, options.measure) : NaN
      values[row * width + column] = Number.isFinite(value) ? value : noData
    }
  }
  return {width, height, values, bounds, noData}
}

/** Options of `distortionLayer`. */
export interface DistortionLayerOptions extends DistortionGridOptions {
  id: string
  /** Default: a range that suits the measure (see `distortionDomain`). */
  domain?: [number, number]
  /** Colours from the low to the high end of the domain. Default a neutral ramp for the measure. */
  palette?: readonly string[]
  /** Default 0.6. */
  opacity?: number
}

// Neutral ramps, no world's style: diverging about 0 for log-area (shrunk blue, kept white, grown red); sequential else.
const DIVERGING = ['#2c7bb6', '#abd9e9', '#f7f7f7', '#fdae61', '#d7191c'] as const
const SEQUENTIAL = ['#f7f7f7', '#fee8c8', '#fdbb84', '#e34a33', '#7f0000'] as const

/** The default domain of a measure: symmetric about equal area for log-area, from no distortion upward otherwise. */
export function distortionDomain(measure: DistortionMeasure): [number, number] {
  switch (measure) {
    case 'log-area': return [-2, 2]
    case 'area': return [0, 4]
    case 'angle': return [0, 60]
    case 'scale-ratio': return [1, 3]
    case 'airy-kavrayskiy': return [0, 1]
    default: return [0, 2]
  }
}

/** A scalar layer of one distortion measure, for the map renderers that draw scalar layers. */
export function distortionLayer(projection: DistortionProjection, options: DistortionLayerOptions): ScalarLayer {
  return {
    id: options.id, kind: 'scalar', grid: distortionGrid(projection, options),
    domain: options.domain ?? distortionDomain(options.measure),
    palette: options.palette ?? (options.measure === 'log-area' ? DIVERGING : SEQUENTIAL),
    opacity: options.opacity ?? 0.6,
  }
}

/** Area-weighted summary of a projection's distortion over a region. */
export interface DistortionSummary {
  /** Mean and greatest angular deformation, degrees. */
  meanAngle: number
  maxAngle: number
  /** Least and greatest area scale, and their ratio. */
  minArea: number
  maxArea: number
  /** Airy–Kavrayskiy criterion: the root of the area-weighted mean of ((ln a)² + (ln b)²)/2. */
  airyKavrayskiy: number
  /** Points measured (cell centres where the indicatrix is defined). */
  samples: number
}

/** Summary on cell centres of a regular lattice, weighted by cos φ (the area of a cell). Default 2° over the globe. */
export function distortionSummary(projection: DistortionProjection, options: DistortionOptions & {spacing?: number; bounds?: Bounds} = {}): DistortionSummary {
  const spacing = options.spacing ?? 2, [west, south, east, north] = options.bounds ?? [-180, -90, 180, 90]
  if (!(spacing > 0) || !(east > west) || !(north > south)) throw new RangeError('A summary needs a positive spacing and bounds west < east, south < north')
  let weight = 0, angle = 0, maxAngle = 0, minArea = Infinity, maxArea = 0, ak = 0, samples = 0
  for (let lat = south + spacing / 2; lat < north; lat += spacing) {
    const w = Math.cos(lat * RAD)
    for (let lon = west + spacing / 2; lon < east; lon += spacing) {
      const t = tissotAt(projection, [lon, lat], options)
      if (!t || !(t.b > 0)) continue
      weight += w; samples++
      angle += w * t.angularDeformation
      maxAngle = Math.max(maxAngle, t.angularDeformation)
      minArea = Math.min(minArea, t.area); maxArea = Math.max(maxArea, t.area)
      ak += w * (Math.log(t.a) ** 2 + Math.log(t.b) ** 2) / 2
    }
  }
  return weight > 0
    ? {meanAngle: angle / weight, maxAngle, minArea, maxArea, airyKavrayskiy: Math.sqrt(ak / weight), samples}
    : {meanAngle: NaN, maxAngle: NaN, minArea: NaN, maxArea: NaN, airyKavrayskiy: NaN, samples: 0}
}
