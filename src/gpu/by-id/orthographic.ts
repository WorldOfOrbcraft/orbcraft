// The GLSL inverse of Orthographic alone: the entry `@dajiaohuang/orbcraft/gpu/orthographic`, text and numbers only.
// d3-geo's orthographic map, clipped at 90°: the point of the unit disc is the vector itself, no trigonometry.
import type {GlslInverse} from '../types'

/** The inverse of 'orthographic' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'orthographic', camera: 'rotate', unitWidth: 3.141592653589793,
  glsl: "float r=dot(p,p);if(r>1.)return false;v=vec3(sqrt(1.-r),p);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.6, degrees: 0.0003},
}
