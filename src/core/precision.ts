import type {GeoProjection} from 'd3-geo'

// 0.35.0: d3's `precision` is how finely a projection resamples lines and rings (the distance in pixels a segment may
// stray from the true curve before it is split). Three sites set it by hand: homo and evo-neon around the camera
// model's `project` (`mapCameras(kind, {precision})` now does it), and homo around single draws of its map
// (`withPrecision` below, in place of a `try { projection.precision(2) … } finally { projection.precision(before) }`).

/** A precision d3 accepts: a finite number, 0 (no resampling) or more. d3 squares the number, so a negative one is not a distance. */
export function checkPrecision(precision: number, name = 'precision'): number {
  if (!(precision >= 0 && Number.isFinite(precision))) throw new RangeError(`${name} must be a finite number of pixels, 0 or more`)
  return precision
}

/**
 * Sets the precision of a d3 projection and returns it. A plane frame's projection (`planeCameras`, d3's `geoIdentity`)
 * has no `precision`: it draws no curve, so there is nothing to resample, and it is returned as it is.
 */
export function setPrecision(projection: GeoProjection, precision: number): GeoProjection {
  checkPrecision(precision)
  return typeof projection.precision === 'function' ? projection.precision(precision) : projection
}

/**
 * Runs `draw` with the projection at `precision` pixels, then puts the projection's own precision back, also when
 * `draw` throws (0.35.0, homo `AtlasMap`, which drew its political regions at 2 and its coasts at 0 and wrote the
 * restore itself). Returns what `draw` returns. 0 stops the resampling (a line is drawn between the projected
 * vertices), larger numbers resample less. Nested calls restore in order. The projection must not be used for
 * anything else while `draw` runs, since it is changed in place (d3 projections are mutable, and each change drops the
 * stream it has cached). Not for `draw` that returns a promise: the precision is back before it settles. A plane
 * frame's projection has no precision and is passed to `draw` unchanged.
 */
export function withPrecision<T>(projection: GeoProjection, precision: number, draw: () => T): T {
  checkPrecision(precision)
  if (typeof projection.precision !== 'function') return draw()
  const before = projection.precision()
  projection.precision(precision)
  try {
    return draw()
  } finally {
    projection.precision(before)
  }
}
