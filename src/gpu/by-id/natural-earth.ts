// The GLSL inverse of Natural Earth alone: the entry `@dajiaohuang/orbcraft/gpu/natural-earth`, text and numbers only.
// d3-geo's Natural Earth I (Šavrič, Jenny, Patterson, Petrovič and Hurni 2011). The latitude by Newton's method from φ = y, up to six steps (d3 takes up to 25 to 1e-6; in doubles the sixth leaves at most 4.8e-11 over the whole map, the fifth 1.3e-6), then the longitude from the width of the parallel.
import type {GlslInverse} from '../types'

/** The inverse of 'natural-earth' for `inverseShader` and `inverseUniforms` of `@dajiaohuang/orbcraft/gpu`. */
export const inverse: GlslInverse = {
  id: 'natural-earth', camera: 'rotate', unitWidth: 5.471,
  glsl: "if(abs(p.y)>1.42239051)return false;\nfloat f=p.y,f2,f4;\nfor(int i=0;i<6;i++){float prior=f;f2=f*f;f4=f2*f2;f-=(f*(1.007226+f2*(.015085+f4*(-.044475+.028874*f2-.005916*f4)))-p.y)/(1.007226+f2*(.045255+f4*(-.311325+.259866*f2-.065076*f4)));if(f==prior)break;}\nf2=f*f;\nfloat lambda=p.x/(.8707+f2*(-.131979+f2*(-.013791+f2*f2*f2*(.003971-.001529*f2))));\nif(abs(lambda)>3.14159265||abs(f)>1.57079633)return false;\nfloat c=cos(f);v=vec3(c*cos(lambda),c*sin(lambda),sin(f));return true;",
  // Measured in headless Chromium (docs/glsl-0158.md), rounded up; tests/unit/gpu-inverse-0158.spec.mjs holds it.
  accuracy: {maxZoom: 14, pixels: 0.3, degrees: 0.006},
}
