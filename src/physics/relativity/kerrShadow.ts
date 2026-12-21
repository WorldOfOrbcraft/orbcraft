/** Kerr vacuum shadow, observer at infinity. Bardeen alpha (horizontal)
 * and beta (vertical) in GM/c², inclination from spin axis in radians.
 * Reference: Perlick & Tsupko (2022), §V, arXiv:2105.07101.
 * The silhouette describes capture, not radiance or foreground emission. */
export function kerrShadow(spin:number, inclinationRad:number) {
  if (!(Number.isFinite(spin) && spin>=0 && spin<=1 && inclinationRad>=0 && inclinationRad<=Math.PI))
    throw new RangeError('Expected spin magnitude in [0,1] and inclination in [0,pi]')
  const projected=inclinationRad===Math.PI ? 0 : spin*Math.sin(inclinationRad)
  const d=(1-spin)*(1+spin), horizon=1+Math.sqrt(d), cube=Math.cbrt(2*d)
  // R = (r² + a² + a alpha sin i)² - Delta [(alpha+a sin i)² + beta²].
  // Minimize the squared first factor / Delta outside the horizon. With
  // x=r-1 the stationary point obeys x³-(2+d+a alpha sin i)x-2d=0.
  // Newton starts above the unique positive root, on the convex branch.
  function heightSquared(alpha:number) {
    if (!Number.isFinite(alpha)) throw new RangeError('Expected finite alpha')
    if (Math.abs(alpha)>8) return -Infinity // all Kerr shadows lie inside this field
    if (spin===0) return 27-alpha*alpha
    const shift=projected*alpha
    if (shift < -2*horizon || (d>0 && shift===-2*horizon)) return -Infinity
    const p=2+d+shift
    let x=Math.sqrt(Math.max(0,p))
    if (d>0) {
      x+=cube
      for(let i=0;i<16;i++){
        const dx=((x*x-p)*x-2*d)/(3*x*x-p)
        x-=dx
        if (Math.abs(dx)<=2*Number.EPSILON*x) break
      }
    }
    // At extremality x=0 is the limiting horizon generator (vertical edge).
    return 4*(1+x)**2*(d===0 ? 1 : 1-d/(x*x))-(alpha+projected)**2
  }
  /** Half-height for a closed silhouette, null outside. */
  function halfHeight(alpha:number) {
    const h=heightSquared(alpha)
    return h>=0 ? Math.sqrt(h) : null
  }
  // At the minimizing x the envelope derivative is 4(1+1/x) projected
  // - 2(alpha+projected). x increases with alpha, hence h² is concave.
  // Each row is one interval. Keep only its left and right endpoints.
  let left=new Int32Array(0), right=new Int32Array(0)
  /** Pixel centers in a centered square field. One potential solve per
   * column, symmetric vertical spans. Byte 1 includes the critical curve. */
  function maskInto(out:Uint8Array,size:number,span:number) {
    if (!(Number.isSafeInteger(size) && size>0 && out.length===size*size && Number.isFinite(span) && span>0))
      throw new RangeError('Invalid square mask or impact span')
    const coord=(i:number)=>(2*i+1-size)/(2*size)*span
    const rows=Math.ceil(size/2)
    if (left.length!==rows) {
      left=new Int32Array(rows)
      right=new Int32Array(rows)
    }
    left.fill(size)
    right.fill(0)
    for(let i=0;i<size;i++){
      const h=halfHeight(coord(i))
      if (h===null) continue
      let lo=0, hi=rows
      while(lo<hi) {
        const mid=(lo+hi)>>>1
        if (-coord(mid)<=h) hi=mid
        else lo=mid+1
      }
      if (lo<rows) {
        if (left[lo]===size) left[lo]=i
        right[lo]=i+1
      }
    }
    out.fill(0)
    let start=size,end=0
    for(let j=0;j<rows;j++) {
      start=Math.min(start,left[j]!)
      end=Math.max(end,right[j]!)
      if (start>=end) continue
      const first=j*size, last=(size-1-j)*size
      out.fill(1,first+start,first+end)
      if (last!==first) out.fill(1,last+start,last+end)
    }
    return out
  }
  return {spin,inclinationRad,halfHeight,maskInto}
}
