// The GLSL inverse of Kavrayskiy VII alone: the entry `@dajiaohuang/orbcraft/gpu/kavrayskiy-7`, text and numbers only.
// d3-geo-projection's Kavrayskiy VII: φ = y, λ = 2π/3 · x / √(π²/3 − φ²), in closed form. Width: the bounds of `/projections/kavrayskiy-7`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'kavrayskiy-7' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'kavrayskiy-7', camera: 'rotate', unitWidth: 5.4413980928,
  glsl: "if(abs(p.y)>1.57079633)return false;\nfloat phi=p.y,k=sqrt(max(0.,3.28986813-phi*phi));\nif(abs(p.x)>1.5*k)return false;\nfloat lambda=k>0.?2.09439510*p.x/k:0.;\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
