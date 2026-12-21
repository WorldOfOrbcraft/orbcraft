// Keep the P6 solver out of the shared chunk loaded by other separable projections.
import {asin, HALF_PI, separableRaw} from './separable'
import type {RowedRaw} from './raws'

/**
 * Putniņš P6 and P6′ (PROJ putp6.cpp): (a − r) θ − asinh θ = b sin φ with r = √(1 + θ²), by Newton's method; x = cx λ
 * (d − r), y = cy θ. asinh θ in place of PROJ's log(θ + r): the same function, odd to the bit and without the
 * cancellation of log(θ + r) south of the equator. Equal-area (a = 2d). P6: cx 1.01346, cy 0.9191, a 4, b 2.1471437182129378784, d 2; P6′: cx 0.44329,
 * cy 0.80404, a 6, b 5.61125, d 3.
 */
export function putnins6Raw(cx: number, cy: number, a: number, b: number, d: number): RowedRaw {
  const pole = Math.sqrt(3)
  // Only P6 has F'(pole) = 0. For u = pole - |t|, expand
  // (F(pole) - F(pole-u)) / u² instead of subtracting nearly equal values.
  // F(t) = (4 - sqrt(1+t²))t - asinh(t). The omitted term is O(u³).
  const polarFactor = (u: number) => pole / 2 - u * (1 / 24 + u * pole / 128)
  return separableRaw((phi, out) => {
    if (a === 4 && Math.abs(phi) > HALF_PI - 1e-4) {
      const delta = Math.max(0, HALF_PI - Math.abs(phi))
      const chord = Math.sqrt(2 * b) * Math.sin(delta / 2)
      let u = chord / Math.sqrt(pole / 2)
      for (let j = 0; j < 2; j++) u = chord / Math.sqrt(polarFactor(u))
      const t = pole - u
      out.g = cx * (2 - Math.sqrt(1 + t * t))
      if (!delta) out.g = 0
      out.y = cy * (phi < 0 ? -t : t)
      return
    }
    const p = b * Math.sin(phi)
    let t = phi * 1.10265779, i = 10, v, r
    do {
      r = Math.sqrt(1 + t * t)
      t -= v = ((a - r) * t - Math.asinh(t) - p) / (a - 2 * r)
    } while (Math.abs(v) > 1e-10 && --i > 0)
    if (!i) t = p < 0 ? -pole : pole
    out.g = cx * (d - Math.sqrt(1 + t * t)); out.y = cy * t
  }, (y, out) => {
    const t = y / cy, r = Math.sqrt(1 + t * t)
    if (a === 4 && Math.abs(t) > pole - 1.2e-4 && Math.abs(t) <= pole) {
      const u = pole - Math.abs(t)
      const delta = 2 * asin(u * Math.sqrt(polarFactor(u) / (2 * b)))
      out.phi = y < 0 ? delta - HALF_PI : HALF_PI - delta
      out.g = cx * (d - r)
      return
    }
    out.phi = asin(((a - r) * t - Math.asinh(t)) / b); out.g = cx * (d - r)
  })
}
