/** Bounded uniform cubic B-spline for cell-centred continuous fields. The 4×4 basis is
 * nonnegative and partitions unity. It smooths the sampled values, so do not use this
 * for discrete class IDs, masks in an export, or numeric probe read-back. */
export const cubicGridGLSL = `
vec4 ocCubicGrid(highp sampler2D t, vec2 uv, vec2 texel) {
  vec2 p = uv / texel - .5;
  vec2 i = floor(p), x = p - i, x2 = x * x, x3 = x2 * x;
  vec2 w0 = (1. - 3.*x + 3.*x2 - x3) / 6., w1 = (4. - 6.*x2 + 3.*x3) / 6.;
  vec2 w2 = (1. + 3.*x + 3.*x2 - 3.*x3) / 6., w3 = x3 / 6.;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 c0 = (i - .5 + w1 / g0) * texel, c1 = (i + 1.5 + w3 / g1) * texel;
  return g0.y * (g0.x * textureLod(t, c0, 0.) + g1.x * textureLod(t, vec2(c1.x, c0.y), 0.))
       + g1.y * (g0.x * textureLod(t, vec2(c0.x, c1.y), 0.) + g1.x * textureLod(t, c1, 0.));
}
`

/** Software equivalent of ocCubicGrid with horizontal REPEAT and vertical CLAMP_TO_EDGE.
 * A north-first equirectangular field uses u = (longitude + 180)/360, v = (90 - latitude)/180.
 * Callers supply a finite packed grid and an output with at least stride slots. No scratch allocation. */
export function sampleCubicGrid(data:Float32Array, width:number, height:number, stride:number, u:number, v:number, out:Float64Array) {
  const px=u*width-.5, py=v*height-.5, ix=Math.floor(px), iy=Math.floor(py)
  const x=px-ix, y=py-iy, ax=1-x, ay=1-y
  const wx0=ax*ax*ax/6, wx1=(4+x*x*(3*x-6))/6, wx2=(4+ax*ax*(3*ax-6))/6, wx3=x*x*x/6
  const wy0=ay*ay*ay/6, wy1=(4+y*y*(3*y-6))/6, wy2=(4+ay*ay*(3*ay-6))/6, wy3=y*y*y/6
  const line=width*stride
  const a=((ix-1)%width+width)%width*stride
  const b=a+stride<line?a+stride:0, c=b+stride<line?b+stride:0, d=c+stride<line?c+stride:0
  for(let k=0;k<stride;k++)out[k]=0
  for(let j=0;j<4;j++){
    const row=Math.max(0,Math.min(height-1,iy+j-1))*line
    const weight=j===0?wy0:j===1?wy1:j===2?wy2:wy3
    for(let k=0,o=row;k<stride;k++,o++)
      out[k]+=weight*(wx0*data[o+a]+wx1*data[o+b]+wx2*data[o+c]+wx3*data[o+d])
  }
}
