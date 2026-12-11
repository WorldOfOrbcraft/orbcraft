// The GLSL inverse of Equirectangular alone: the entry `@dajiaohuang/orbcraft/gpu/equirectangular`, text and numbers only.
// d3-geo's equirectangular map: the plane is longitude and latitude in radians.
import type {GlslInverse} from '../types'

/** The inverse of 'equirectangular' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'equirectangular', camera: 'rotate', unitWidth: 6.283185307179586,
  glsl: "if(abs(p.x)>3.14159265||abs(p.y)>1.57079633)return false;\nfloat c=cos(p.y);v=vec3(c*cos(p.x),c*sin(p.x),sin(p.y));return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
