// The GLSL inverse of Mollweide alone: the entry `@dajiaohuang/orbcraft/gpu/mollweide`, text and numbers only.
// d3-geo-projection's Mollweide. Its inverse has a closed form (Newton's method is in the forward map only): sin θ = y/√2, λ = x / (2√2/π · cos θ), sin φ = (2θ + sin 2θ)/π. Width: the bounds of `/projections/mollweide`, 2 · 2.8284271248.
import type {GlslInverse} from '../types'

/** The inverse of 'mollweide' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'mollweide', camera: 'rotate', unitWidth: 5.6568542496,
  glsl: "if(abs(p.y)>1.41421356)return false;\nfloat s=clamp(p.y*.707106781,-1.,1.),c=sqrt((1.-s)*(1.+s));\nif(abs(p.x)>2.82842712*c)return false;\nfloat lambda=c>0.?p.x/(.900316316*c):0.;\nfloat z=clamp((2.*asin(s)+2.*s*c)/3.14159265,-1.,1.),k=sqrt((1.-z)*(1.+z));\nv=vec3(k*cos(lambda),k*sin(lambda),z);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
