// The GLSL inverse of Wagner VI alone: the entry `@dajiaohuang/orbcraft/gpu/wagner-6`, text and numbers only.
// d3-geo-projection's Wagner VI: φ = y, λ = x / √(1 − 3φ²/π²), in closed form. Width: the bounds of `/projections/wagner-6`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'wagner-6' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'wagner-6', camera: 'rotate', unitWidth: 6.2831853072,
  glsl: "if(abs(p.y)>1.57079633)return false;\nfloat phi=p.y,k=sqrt(max(0.,1.-.303963551*phi*phi));\nif(abs(p.x)>3.14159265*k)return false;\nfloat lambda=k>0.?p.x/k:0.;\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
