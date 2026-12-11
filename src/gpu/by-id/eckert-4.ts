// The GLSL inverse of Eckert IV alone: the entry `@dajiaohuang/orbcraft/gpu/eckert-4`, text and numbers only.
// d3-geo-projection's Eckert IV: its inverse is in closed form (Newton's method is in the forward map only): sin θ = y · √((4 + π)/π) / 2, λ = x / (2/√(π(4 + π)) · (1 + cos θ)), sin φ = (θ + sin θ (cos θ + 2)) / (2 + π/2). Width: the bounds of `/projections/eckert-4`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'eckert-4' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'eckert-4', camera: 'rotate', unitWidth: 5.3060017128,
  glsl: "float a=p.y*.753863307;if(abs(a)>1.)return false;\nfloat t=asin(a),ct=sqrt(max(0.,1.-a*a));\nfloat lambda=p.x/(.422238200*(1.+ct));\nif(abs(lambda)>3.14159265)return false;\nfloat phi=asin(clamp((t+a*(ct+2.))/3.57079633,-1.,1.));\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
