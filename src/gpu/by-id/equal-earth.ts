// The GLSL inverse of Equal Earth alone: the entry `@dajiaohuang/orbcraft/gpu/equal-earth`, text and numbers only.
// d3-geo's Equal Earth (Šavrič, Patterson and Jenny 2018). The parametric latitude by Newton's method from a degree-five odd seed, two steps, then sin φ = sin l / (√3/2).
import type {GlslInverse} from '../types'

/** The inverse of 'equal-earth' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
// Least-squares fit of l/y against y² on 150,000 evenly spaced l in (0, π/3].
// Two corrections bring the double-precision residual below 1e-14.
export const inverse: GlslInverse = {
  id: 'equal-earth', camera: 'rotate', unitWidth: 5.413259967393,
  glsl: "if(abs(p.y)>1.31736276)return false;\nfloat y2=p.y*p.y,l=p.y*(.74599082+y2*(.02638198+.00127201*y2)),l2,l6;\nfor(int i=0;i<2;i++){l2=l*l;l6=l2*l2*l2;l-=(l*(1.340264-.081106*l2+l6*(.000893+.003796*l2))-p.y)/(1.340264-.243318*l2+l6*(.006251+.034164*l2));}\nl2=l*l;l6=l2*l2*l2;\nfloat lambda=.866025404*p.x*(1.340264-.243318*l2+l6*(.006251+.034164*l2))/cos(l);\nif(abs(lambda)>3.14159265)return false;\nfloat s=clamp(sin(l)/.866025404,-1.,1.),c=sqrt((1.-s)*(1.+s));\nv=vec3(c*cos(lambda),c*sin(lambda),s);return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.04},
}
