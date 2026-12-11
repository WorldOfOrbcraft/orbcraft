// Raw projections of d3-geo-projection 4.0, step for step, made by a call in the module that uses them. d3 makes its
// Mollweide (`mollweideRaw = mollweideBromleyRaw(...)`) once, in its own module: a value made by a call, which a
// bundle cannot copy into two maps loaded on demand (`copySharedChunks` of `/bundler`), so a second map that imported
// it would leave `/projections/mollweide` two requests. The maps of 0.18.0 that build on these take them from here.
//
// Since 0.18.0 (docs/proj-0180.md).
import type {GeoRawProjection} from 'd3-geo'

const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, EPSILON = 1e-6
/** d3-geo-projection's sinuMollweidePhi and sinuMollweideY: where Goode's homolosine changes from the sinusoidal map to Mollweide's. */
const SINU_MOLLWEIDE_PHI = 0.7109889596207567, SINU_MOLLWEIDE_Y = 0.0528035274542

/** d3-geo-projection's sinusoidal raw projection (sinusoidal.js), with its inverse. */
export function sinusoidalRaw(): GeoRawProjection {
  const raw = ((lambda: number, phi: number) => [lambda * Math.cos(phi), phi]) as GeoRawProjection
  raw.invert = (x: number, y: number) => [x / Math.cos(y), y]
  return raw
}

/** d3-geo-projection's Mollweide raw projection (mollweide.js, `mollweideBromleyRaw(√2 / (π/2), √2, π)`), with its inverse. */
export function mollweideRaw(): GeoRawProjection {
  const cx = Math.SQRT2 / HALF_PI, cy = Math.SQRT2, cp = PI
  const raw = ((lambda: number, phi: number) => {
    const p = cp * Math.sin(phi)
    let i = 30, delta
    do phi -= delta = (phi + Math.sin(phi) - p) / (1 + Math.cos(phi))
    while (Math.abs(delta) > EPSILON && --i > 0)
    phi /= 2
    return [cx * lambda * Math.cos(phi), cy * Math.sin(phi)]
  }) as GeoRawProjection
  raw.invert = (x: number, y: number) => {
    const theta = Math.asin(y / cy)
    return [x / (cx * Math.cos(theta)), Math.asin((2 * theta + Math.sin(2 * theta)) / cp)]
  }
  return raw
}

/** d3-geo-projection's Goode homolosine raw projection (homolosine.js), with its inverse. */
export function homolosineRaw(): GeoRawProjection {
  const mollweide = mollweideRaw(), sinusoidal = sinusoidalRaw()
  const raw = ((lambda: number, phi: number) => {
    if (Math.abs(phi) > SINU_MOLLWEIDE_PHI) {
      const p = mollweide(lambda, phi)
      p[1] -= phi > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y
      return p
    }
    return sinusoidal(lambda, phi)
  }) as GeoRawProjection
  raw.invert = (x: number, y: number) => Math.abs(y) > SINU_MOLLWEIDE_PHI
    ? mollweide.invert!(x, y + (y > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y))
    : sinusoidal.invert!(x, y)
  return raw
}
