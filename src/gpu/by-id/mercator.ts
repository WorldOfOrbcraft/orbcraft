// The GLSL inverse of Mercator alone: the entry `@dajiaohuang/orbcraft/gpu/mercator`, text and numbers only.
// d3-geo's Mercator, y = ln tan(π/4 + φ/2), in the band of ±85.0511° (|y| ≤ π) that createProjection draws; cos φ = sech y and sin φ = tanh y, from one exp.
import type {GlslInverse} from '../types'

/** The inverse of 'mercator' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'mercator', camera: 'longitude', unitWidth: 6.283185307179586,
  glsl: "if(abs(p.x)>3.14159265||abs(p.y)>3.14159265)return false;\nfloat e=exp(p.y),f=1./e,s=2./(e+f);v=vec3(s*cos(p.x),s*sin(p.x),.5*(e-f)*s);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 1, degrees: 0.006},
}
