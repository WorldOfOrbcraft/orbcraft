// The GLSL inverse of Eckert VI alone: the entry `@dajiaohuang/orbcraft/gpu/eckert-6`, text and numbers only.
// d3-geo-projection's Eckert VI: θ = y · √((1 + π/2)/2), λ = 2x√((1 + π/2)/2) / (1 + cos θ), sin φ = (θ + sin θ) / (1 + π/2), in closed form. Width: the bounds of `/projections/eckert-6`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'eckert-6' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'eckert-6', camera: 'rotate', unitWidth: 5.5419299352,
  glsl: "float t=p.y*1.13375401;if(abs(t)>1.57079633)return false;\nfloat lambda=p.x*2.26750803/(1.+cos(t));\nif(abs(lambda)>3.14159265)return false;\nfloat phi=asin(clamp((t+sin(t))/2.57079633,-1.,1.));\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.02},
}
