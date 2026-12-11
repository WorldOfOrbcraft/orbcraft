// The GLSL inverse of Azimuthal equidistant alone: the entry `@dajiaohuang/orbcraft/gpu/azimuthal-equidistant`, text and numbers only.
// d3-geo's azimuthal equidistant map, clipped at 180° − 0.001°: the distance from the centre is the angle.
import type {GlslInverse} from '../types'

/** The inverse of 'azimuthal-equidistant' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'azimuthal-equidistant', camera: 'rotate', unitWidth: 6.283185307179586,
  glsl: "float z=length(p);if(z>3.1415752)return false;v=vec3(cos(z),z>0.?p*(sin(z)/z):p);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.0012},
}
