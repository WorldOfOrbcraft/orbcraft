// The GLSL inverse of Hammer alone: the entry `@dajiaohuang/orbcraft/gpu/hammer`, text and numbers only.
// d3-geo-projection's Hammer (B = 2): the inverse of the azimuthal equal-area map at (x/2, y), its longitude doubled, inside the ellipse x²/8 + y²/2 ≤ 1. Width: the bounds of `/projections/hammer`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'hammer' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'hammer', camera: 'rotate', unitWidth: 5.6568542496,
  glsl: "if(p.x*p.x*.125+p.y*p.y*.5>1.)return false;\nvec2 q=vec2(p.x*.5,p.y);float z=length(q);\nif(z<1e-7){v=vec3(1.,0.,0.);return true;}\nfloat cz=1.-.5*z*z,sz=z*sqrt(max(0.,1.-.25*z*z));\nfloat lambda=2.*atan(q.x*sz,z*cz),phi=asin(clamp(q.y*sz/z,-1.,1.));\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.4, degrees: 0.006},
}
