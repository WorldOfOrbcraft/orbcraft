import type {GeoRawProjection} from 'd3-geo'
import {asin} from './separable'

/** Spherical Lambert equal-area cylinder tangent or secant at the standard parallel. */
export function cylindricalEqualAreaRaw(standard: number): GeoRawProjection {
  const width = Math.cos(standard)
  const raw: GeoRawProjection = (lambda, phi) => [lambda * width, Math.sin(phi) / width]
  raw.invert = (x, y) => [x / width, asin(y * width)]
  return raw
}

/** Braun's cylindrical stereographic law with the scale set at the standard parallel. */
export function cylindricalStereographicRaw(standard: number): GeoRawProjection {
  const width = Math.cos(standard)
  const height = 1 + width
  const raw: GeoRawProjection = (lambda, phi) => [lambda * width, height * Math.tan(phi / 2)]
  raw.invert = (x, y) => [x / width, 2 * Math.atan(y / height)]
  return raw
}
