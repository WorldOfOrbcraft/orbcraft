// The GLSL inverse of Lambert azimuthal equal-area alone: the entry `@dajiaohuang/orbcraft/gpu/azimuthal-equal-area`, text and numbers only.
// d3-geo's Lambert azimuthal equal-area map, clipped at 180° − 0.001° (the disc of radius 2 less 8e-11, which a float cannot tell from 2): cos c = 1 − r²/2 and sin c / r = √(1 − r²/4), no trigonometry.
import type {GlslInverse} from '../types'

/** The inverse of 'azimuthal-equal-area' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'azimuthal-equal-area', camera: 'rotate', unitWidth: 4,
  glsl: "float r=dot(p,p);if(r>4.)return false;v=vec3(1.-.5*r,p*sqrt(max(0.,1.-.25*r)));return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.5, degrees: 0.0003},
}
