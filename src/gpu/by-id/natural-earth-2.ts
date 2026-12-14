// The GLSL inverse of Natural Earth II alone: the entry `@dajiaohuang/orbcraft/gpu/natural-earth-2`, text and numbers only.
// d3-geo-projection's Natural Earth II (Šavrič, Patterson and Jenny 2015). The latitude by Newton's method from φ = y, up to six steps (d3 takes up to 25 to 1e-12), then the longitude from the width of the parallel. Width: the bounds of `/projections/natural-earth-2`. Since 0.18.0 (docs/proj-0180.md).
import type {GlslInverse} from '../types'

/** The inverse of 'natural-earth-2' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'natural-earth-2', camera: 'rotate', unitWidth: 5.3230517604,
  glsl: "if(abs(p.y)>1.42422917)return false;\nfloat phi=p.y,f2,f4;\nfor(int i=0;i<6;i++){float prior=phi;f2=phi*phi;f4=f2*f2;phi-=(phi*(1.01183+f4*f4*(-.02625+.01926*f2-.00396*f4))-p.y)/(1.01183+f4*f4*(-.23625+.21186*f2-.05148*f4));if(phi==prior)break;}\nf2=phi*phi;f4=f2*f2;float f6=f2*f4;\nfloat lambda=p.x/(.84719-.13063*f2+f6*f6*(-.04515+.05494*f2-.02326*f4+.00331*f6));\nif(abs(lambda)>3.14159265||abs(phi)>1.57079633)return false;\nfloat c=cos(phi);v=vec3(c*cos(lambda),c*sin(lambda),sin(phi));return true;",
  // Measured in headless Chromium (docs/proj-0180.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
