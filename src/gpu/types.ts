// The shape of a GLSL inverse of one projection (`/gpu/<id>`): text and numbers only, so that a module of one holds no
// code and a page that draws one map in a shader carries the text of that map alone.
import type {ProjectionId} from '../core/types'

/**
 * How far the inverse of a projection, compiled and run on a GPU, lands from d3's inverse (`invertPoint` of
 * `createProjection`), as measured pixel by pixel against it in headless Chromium (WebGL 2, ANGLE on SwiftShader,
 * 32-bit floats) by `tests/unit/gpu-inverse-0158.spec.mjs`, at the zooms from 0 to `maxZoom` and several cameras.
 * `docs/glsl-0158.md` has the table. A GPU whose `sin`, `cos`, `atan`, `asin` or `exp` are coarser than SwiftShader's
 * (GLSL ES leaves their precision open) may be farther off.
 */
export interface GlslInverseAccuracy {
  /** The highest zoom at which the measured error stays within `pixels` (a float has 24 bits: past it, it grows ×2 per zoom). */
  maxZoom: number
  /** The largest distance, in CSS pixels, from the centre of a pixel to where d3 projects the point the shader returns. */
  pixels: number
  /** The largest angle, in degrees, between the point the shader returns and the point d3's inverse returns. */
  degrees: number
}

/**
 * The inverse of one projection in GLSL, from the plane of the projection to the sphere, with the numbers that
 * `inverseUniforms` of `/gpu` needs to place a camera on it as `createProjection` does. `inverseShader` of `/gpu`
 * turns it into functions a fragment shader calls.
 */
export interface GlslInverse {
  id: ProjectionId
  /** As the projection's definition has it: whether the camera turns the sphere or only the axis (Mercator). */
  camera: 'rotate' | 'longitude'
  /** The width of the world at scale 1, as `createProjection` divides it into 256 · 2^zoom pixels. */
  unitWidth: number
  /**
   * The body of `bool <name>Raw(vec2 p, out vec3 v)`: from a point of the plane of the projection at scale 1 (d3's
   * units, y up, no rotation) to the unit vector of the sphere in the frame of the projection (x towards longitude 0
   * and latitude 0, y towards 90° E, z to the north pole). It returns false where d3's map draws nothing: outside
   * its outline, its clip angle, or the band of Mercator. It calls nothing but GLSL's own functions.
   */
  glsl: string
  /** Measured, not promised: see `GlslInverseAccuracy`. */
  accuracy: GlslInverseAccuracy
}
