// The part of the world a view shows (0.20.0, #178, #170): a longitude-latitude rectangle round everything the canvas
// shows of a map, for making only the graticule lines, tiles or labels near the view. Pure: no DOM, no data; any
// projection with an `invert` (d3's, `createProjection`'s, a camera model's, a plane frame's).

/** `[[west, south], [east, north]]` in degrees (west may exceed east across the antimeridian), or a plane's units. */
export type ViewExtent = [[west: number, south: number], [east: number, north: number]]

/** What `viewExtent` reads of a projection: a d3 projection is one. */
export interface ViewExtentProjection {
  (point: [number, number]): [number, number] | null
  invert?(pixel: [number, number]): [number, number] | null
  /** A d3 projection's stream: what its clip angle cuts away is not shown. */
  stream?(sink: {point(x: number, y: number): void; lineStart(): void; lineEnd(): void; polygonStart(): void; polygonEnd(): void; sphere?(): void}): {point(x: number, y: number): void}
  rotate?(): number[]
  clipAngle?(): number | null
}

export interface ViewExtentOptions {
  /**
   * Degrees (or plane units) added round the rectangle. Default: the largest step between neighbouring samples, so
   * that what lies between samples is inside; a page that draws lines `step` apart adds nothing more.
   */
  margin?: number
  /** Samples along each side of the canvas (default 16: 17 × 17 pixels taken back to the map). */
  samples?: number
  /**
   * `sphere` (longitude wraps, poles) or `plane` (a plane frame's units: the rectangle of the samples, no wrap).
   * Default: `plane` for a projection without `rotate` (d3's `geoIdentity`, `createPlaneProjection`), else `sphere`.
   */
  kind?: 'sphere' | 'plane'
}

const RAD = Math.PI / 180
const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180

/**
 * The longitude-latitude rectangle that holds what `projection` shows on the canvas `area` (a viewport `{width,
 * height}` or `[[x0, y0], [x1, y1]]` in pixels), or null when the canvas shows nothing of the map (or the projection
 * has no `invert`). A grid of pixels is taken back to the map; a pixel counts when its position goes back to it (a
 * position off the world, behind a globe or beyond its clip angle does not); on a globe the limb is sampled as well,
 * and a pole on the canvas makes the rectangle every longitude from that pole. Longitudes are the shortest arc that
 * holds every sample; when that leaves less than the margin twice over, the rectangle is every longitude
 * (`[-180, 180]`). The result is what `graticule({extent})` takes. Inputs are not changed. About 300 inversions.
 */
export function viewExtent(projection: ViewExtentProjection, area: {width: number; height: number} | readonly [readonly [number, number], readonly [number, number]], options: ViewExtentOptions = {}): ViewExtent | null {
  const invert = projection.invert
  if (typeof invert !== 'function') return null
  const [x0, y0, x1, y1] = 'width' in area ? [0, 0, area.width, area.height] : [area[0][0], area[0][1], area[1][0], area[1][1]]
  const n = Math.max(2, Math.floor(options.samples ?? 16))
  const plane = (options.kind ?? (typeof projection.rotate === 'function' ? 'sphere' : 'plane')) === 'plane'
  // Shown: through the stream when there is one (a globe's far side is not shown), else the function.
  let sx = NaN, sy = NaN
  const noop = () => {}
  const stream = typeof projection.stream === 'function'
    ? projection.stream({point(x: number, y: number) {sx = x; sy = y}, lineStart: noop, lineEnd: noop, polygonStart: noop, polygonEnd: noop, sphere: noop})
    : null
  const shown = (lon: number, lat: number): boolean => {
    if (stream) {sx = sy = NaN; stream.point(lon, lat)}
    else {const at = projection([lon, lat]); sx = at ? at[0] : NaN; sy = at ? at[1] : NaN}
    return sx === sx && sy === sy
  }
  const inside = (x: number, y: number) => x >= x0 - 0.5 && x <= x1 + 0.5 && y >= y0 - 0.5 && y <= y1 + 0.5
  const tolerance = Math.max(0.5, 1e-6 * Math.max(x1 - x0, y1 - y0))
  // The grid: each pixel's position, or NaN where it does not go back.
  const lons = new Float64Array((n + 1) * (n + 1)), lats = new Float64Array((n + 1) * (n + 1))
  const pixel: [number, number] = [0, 0]
  let count = 0
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const k = j * (n + 1) + i
    // A thousandth of a pixel in from the edges, which a clip rectangle on the canvas's edge may cut by rounding.
    pixel[0] = Math.min(x1 - 1e-3, Math.max(x0 + 1e-3, x0 + (x1 - x0) * i / n)); pixel[1] = Math.min(y1 - 1e-3, Math.max(y0 + 1e-3, y0 + (y1 - y0) * j / n))
    const p = invert.call(projection, [pixel[0], pixel[1]])
    lons[k] = lats[k] = NaN
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue
    if (!plane && Math.abs(p[1]) > 90 + 1e-9) continue
    if (!shown(p[0], p[1]) || Math.abs(sx - pixel[0]) > tolerance || Math.abs(sy - pixel[1]) > tolerance) continue
    lons[k] = plane ? p[0] : wrap(p[0]); lats[k] = p[1]
    count++
  }
  // Extra positions shown on the canvas: the limb of a globe, the centre of the view, the poles.
  const extra: number[] = []
  let north = false, south = false
  if (!plane) {
    const rotate = typeof projection.rotate === 'function' ? projection.rotate() : null
    const angle = typeof projection.clipAngle === 'function' ? projection.clipAngle() : null
    const centre: [number, number] | null = rotate ? [wrap(-rotate[0]), -(rotate[1] ?? 0)] : null
    if (centre && shown(centre[0], centre[1]) && inside(sx, sy)) extra.push(centre[0], centre[1])
    if (centre && angle && angle > 0) {
      // Points just inside the clip circle, all round.
      const r = Math.min(angle, 179.9) * RAD - 1e-6, lat0 = centre[1] * RAD, lon0 = centre[0] * RAD
      for (let a = 0; a < 64; a++) {
        const b = 2 * Math.PI * a / 64
        const lat = Math.asin(Math.sin(lat0) * Math.cos(r) + Math.cos(lat0) * Math.sin(r) * Math.cos(b))
        // The longitude east of the centre, by its cosine and the sign of its sine (no atan2 here: graticule requests
        // carry this code, and glyph placement is told apart from them by atan2).
        const east = Math.sin(b) * Math.sin(r) * Math.cos(lat0), north = Math.cos(r) - Math.sin(lat0) * Math.sin(lat), length = Math.sqrt(east * east + north * north)
        const lon = lon0 + (length > 0 ? (east < 0 ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, north / length))) : 0)
        if (shown(lon / RAD, lat / RAD) && inside(sx, sy)) extra.push(wrap(lon / RAD), lat / RAD)
      }
    }
    // A pole on the canvas, at any longitude (a pole drawn as a line, as Collignon's).
    for (let lon = -180; lon < 180 && !(north && south); lon += 15) {
      if (!north && shown(lon, 90) && inside(sx, sy)) north = true
      if (!south && shown(lon, -90) && inside(sx, sy)) south = true
    }
    if (north) extra.push(0, 90)
    if (south) extra.push(0, -90)
    // The canvas's edges, four times as densely as the grid: what is shown in slivers there (the lobes of an
    // interrupted map) is seldom missed.
    const m = 4 * n
    for (let k = 0; k < 4 * m; k++) {
      const side = k / m | 0, t = (k % m + 0.5) / m
      const px = side === 0 ? x0 + (x1 - x0) * t : side === 1 ? x1 - 1e-3 : side === 2 ? x1 - (x1 - x0) * t : x0 + 1e-3
      const py = side === 0 ? y0 + 1e-3 : side === 1 ? y0 + (y1 - y0) * t : side === 2 ? y1 - 1e-3 : y1 - (y1 - y0) * t
      const p = invert.call(projection, [px, py])
      if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[1]) > 90 + 1e-9) continue
      if (shown(p[0], p[1]) && Math.abs(sx - px) <= tolerance && Math.abs(sy - py) <= tolerance) extra.push(wrap(p[0]), p[1])
    }
  }
  if (!count && !extra.length) return null
  // The margin: the largest step between neighbouring samples that both go back.
  let marginLon = 0, marginLat = 0
  if (options.margin !== undefined) marginLon = marginLat = Math.max(0, options.margin)
  else for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const k = j * (n + 1) + i
    if (lons[k] !== lons[k]) continue
    for (const m of [i < n ? k + 1 : -1, j < n ? k + n + 1 : -1]) {
      if (m < 0 || lons[m] !== lons[m]) continue
      const dl = Math.abs(lons[m] - lons[k])
      marginLon = Math.max(marginLon, plane ? dl : Math.min(dl, 360 - dl))
      marginLat = Math.max(marginLat, Math.abs(lats[m] - lats[k]))
    }
  }
  if (plane) {
    let w = Infinity, s = Infinity, e = -Infinity, nn = -Infinity
    for (let k = 0; k < lons.length; k++) if (lons[k] === lons[k]) {
      w = Math.min(w, lons[k]); e = Math.max(e, lons[k]); s = Math.min(s, lats[k]); nn = Math.max(nn, lats[k])
    }
    return [[w - marginLon, s - marginLat], [e + marginLon, nn + marginLat]]
  }
  // Latitudes, and longitudes on the circle: the shortest arc that holds them all is the circle less its widest gap.
  let s = Infinity, nn = -Infinity
  const all: number[] = []
  for (let k = 0; k < lons.length; k++) if (lons[k] === lons[k]) {all.push(lons[k]); s = Math.min(s, lats[k]); nn = Math.max(nn, lats[k])}
  for (let k = 0; k < extra.length; k += 2) {
    s = Math.min(s, extra[k + 1]); nn = Math.max(nn, extra[k + 1])
    if (Math.abs(extra[k + 1]) < 90) all.push(extra[k])
  }
  s = Math.max(-90, s - marginLat); nn = Math.min(90, nn + marginLat)
  if (north) nn = 90
  if (south) s = -90
  if (north || south || !all.length) return [[-180, s], [180, nn]]
  all.sort((a, b) => a - b)
  let gap = all[0] + 360 - all[all.length - 1], east = all[all.length - 1], west = all[0]
  for (let k = 1; k < all.length; k++) {
    const g = all[k] - all[k - 1]
    if (g > gap) {gap = g; east = all[k - 1]; west = all[k]}
  }
  if (gap <= 2 * marginLon + 1e-9) return [[-180, s], [180, nn]]
  return [[wrap(west - marginLon), s], [wrap(east + marginLon), nn]]
}

/**
 * Whether a longitude-latitude position lies in a `viewExtent` (west may exceed east across the antimeridian; a full
 * circle of longitude holds every one), with `margin` degrees more round it.
 */
export function inViewExtent(extent: ViewExtent, lon: number, lat: number, margin = 0): boolean {
  if (lat < extent[0][1] - margin || lat > extent[1][1] + margin) return false
  return longitudeInExtent(extent, lon, margin)
}

/** Whether a longitude lies between the extent's west and east (across the antimeridian when west exceeds east). */
export function longitudeInExtent(extent: ViewExtent, lon: number, margin = 0): boolean {
  const west = extent[0][0], east = extent[1][0]
  const span = east >= west ? east - west : east - west + 360
  if (span + 2 * margin >= 360) return true
  const d = ((lon - (west - margin)) % 360 + 360) % 360
  return d <= span + 2 * margin
}
