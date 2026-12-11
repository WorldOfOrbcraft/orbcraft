// The GLSL inverse of Stereographic alone: the entry `@dajiaohuang/orbcraft/gpu/stereographic`, text and numbers only.
// d3-geo's stereographic map, clipped at 142° as `/projections/stereographic` clips it (r ≤ tan 71°): the vector is (1 − r², 2x, 2y) / (1 + r²), no trigonometry.
import type {GlslInverse} from '../types'

/** The inverse of 'stereographic' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'stereographic', camera: 'rotate', unitWidth: 5.808421755351644,
  glsl: "float r=dot(p,p);if(r>8.43444082)return false;v=vec3(1.-r,2.*p)/(1.+r);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.15, degrees: 3e-05},
}
