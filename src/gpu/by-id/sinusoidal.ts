// The GLSL inverse of Sinusoidal alone: the entry `@dajiaohuang/orbcraft/gpu/sinusoidal`, text and numbers only.
// d3-geo-projection's sinusoidal: φ = y, λ = x / cos φ, in closed form. Width: the bounds of `/projections/sinusoidal`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'sinusoidal' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'sinusoidal', camera: 'rotate', unitWidth: 6.2831853072,
  glsl: "if(abs(p.y)>1.57079633)return false;\nfloat phi=p.y,c0=cos(phi);\nif(abs(p.x)>3.14159265*c0)return false;\nfloat lambda=c0>0.?p.x/c0:0.;\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.04},
}
