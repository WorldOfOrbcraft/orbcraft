// Newton polish of a raw projection's inverse (0.49). d3-geo-projection's Ginzburg VI solves its inverse with a Jacobian
// that leaves out the h φ³ term of y (ginzburgPolyconic.js, h = 0.045 for Ginzburg VI only), so its Newton iteration
// converges linearly and stops 10⁻⁵ ° from the answer. Two Newton steps on the forward map, with the Jacobian by central
// differences, take it to 10⁻¹² ° (tests/unit/proj-0490.spec.ts). The forward map is the raw projection's own.
import type {GeoRawProjection} from 'd3-geo'

/** The raw projection with its inverse followed by `steps` Newton steps on the forward map (default 2). */
export function polishedInverse(raw: GeoRawProjection, steps = 2): GeoRawProjection {
  const invert = raw.invert
  if (!invert) throw new TypeError('A raw projection without an inverse has nothing to polish')
  const h = 1e-7
  const polished = ((lambda: number, phi: number) => raw(lambda, phi)) as GeoRawProjection
  polished.invert = (x: number, y: number) => {
    const start = invert(x, y)
    if (!start) return start
    let [lambda, phi] = start
    for (let i = 0; i < steps; i++) {
      const at = raw(lambda, phi), east = raw(lambda + h, phi), west = raw(lambda - h, phi), north = raw(lambda, phi + h), south = raw(lambda, phi - h)
      if (!at || !east || !west || !north || !south) break
      const xl = (east[0] - west[0]) / (2 * h), yl = (east[1] - west[1]) / (2 * h), xp = (north[0] - south[0]) / (2 * h), yp = (north[1] - south[1]) / (2 * h)
      const det = xl * yp - xp * yl, fx = at[0] - x, fy = at[1] - y
      if (!det || !Number.isFinite(det)) break
      const dl = (fx * yp - fy * xp) / det, dp = (fy * xl - fx * yl) / det
      if (!Number.isFinite(dl) || !Number.isFinite(dp)) break
      lambda -= dl; phi -= dp
    }
    return [lambda, phi]
  }
  return polished
}
