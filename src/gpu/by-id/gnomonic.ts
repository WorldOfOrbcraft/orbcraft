// The GLSL inverse of Gnomonic alone: the entry `@dajiaohuang/orbcraft/gpu/gnomonic`, text and numbers only.
// d3-geo's gnomonic map, clipped at 60° as `/projections/gnomonic` clips it (r ≤ √3): the vector is (1, x, y), normalised.
import type {GlslInverse} from '../types'

/** The inverse of 'gnomonic' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'gnomonic', camera: 'rotate', unitWidth: 3.4641016151377544,
  glsl: "if(dot(p,p)>3.)return false;v=normalize(vec3(1.,p));return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.5, degrees: 3e-05},
}
