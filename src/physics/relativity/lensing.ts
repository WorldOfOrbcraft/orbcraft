/** Null rays from infinity in a vacuum Schwarzschild exterior.
 * Impact parameter is nonnegative in units of GM/c². */
export const CRITICAL_IMPACT = Math.sqrt(27)

export function bendSchwarzschild(impact: number, profile: 'offline'|'realtime'='offline') {
  if (!(impact>=0 && Number.isFinite(impact)) || (profile!=='offline' && profile!=='realtime'))
    throw new RangeError('Expected a finite impact magnitude and a known profile')
  if (impact<=CRITICAL_IMPACT) return {status:impact===CRITICAL_IMPACT ? 'critical' as const : 'captured' as const,
    deflectionRad:null, closestRadius:impact===CRITICAL_IMPACT ? 3 : null}
  // Turning point u=1/r. Near the double root solve for delta=1-3u instead.
  // Low part of sqrt(27) preserves separation one ulp above the rounded threshold.
  const gap=((impact-CRITICAL_IMPACT)+1.43036683195373e-16)/impact*(1+CRITICAL_IMPACT/impact)
  let delta:number, u:number
  if (impact<8) {
    delta=Math.sqrt(gap/3)
    for (let i=0;i<7;i++) delta+=(gap-delta*delta*(3-2*delta))/(6*delta*(1-delta))
    u=(1-delta)/3
  } else {
    u=1/impact
    for (let i=0;i<7;i++) u+=(1/impact/Math.sqrt(1-2*u)-u)*(1-2*u)/(1-3*u)
    delta=1-3*u
  }
  // Substitute inverse radius u(1-t²), then subtract the flat-space integrand
  // by rationalizing to retain even a tiny weak-field deflection.
  function f(t:number) {
    const z=t*t, q=1-z, a=Math.sqrt(1+q), b=Math.sqrt(2*delta+z*(6*u-1-2*u*z))
    return 8*u*(1+q+q*q)/(a*b*(a+b))
  }
  function integrate(l:number,r:number,fl:number,fm:number,fr:number,whole:number,tol:number,depth:number):number {
    const m=(l+r)/2, a=f((l+m)/2), b=f((m+r)/2)
    const left=(m-l)/6*(fl+4*a+fm), right=(r-m)/6*(fm+4*b+fr)
    const diff=left+right-whole
    if (Math.abs(diff)<=15*tol) return left+right+diff/15
    if (depth===0) throw new RangeError('Lensing quadrature did not converge')
    return integrate(l,m,fl,a,fm,left,tol/2,depth-1)+integrate(m,r,fm,b,fr,right,tol/2,depth-1)
  }
  const l=f(0), m=f(.5), r=f(1), whole=(l+4*m+r)/6
  const deflectionRad=integrate(0,1,l,m,r,whole,(profile==='offline'?1e-11:1e-5)*Math.min(1,8*u),32)
  return {status:'scattered' as const,deflectionRad,closestRadius:1/u}
}

/** Static centered square image plane. Equal squared radii share an exact ray.
 * Return a fresh map on demand, no implicit global cache or interpolation.
 * NaN = captured, +Infinity = critical asymptote. */
export function createShadowMap(size:number, span:number, profile:'offline'|'realtime'='offline') {
  if (!(Number.isSafeInteger(size) && size>0 && size<=4096 && Number.isFinite(span) && span>0))
    throw new RangeError('Expected 1..4096 pixels and positive impact span')
  const radii=new Map<number,number>(), data=new Float64Array(size*size)
  for (let j=0;j<size;j++) {
    const y=2*j+1-size
    for (let i=0;i<size;i++) {
      const x=2*i+1-size, d=x*x+y*y
      let angle=radii.get(d)
      if (angle===undefined) {
        const ray=bendSchwarzschild(Math.sqrt(d)/(2*size)*span,profile)
        angle=ray.deflectionRad ?? (ray.status==='critical' ? Infinity : NaN)
        radii.set(d,angle)
      }
      data[j*size+i]=angle
    }
  }
  return {size,span,profile,uniqueRays:radii.size,copyInto(out:Float64Array) {
    if (out.length!==data.length) throw new RangeError('Shadow map size mismatch')
    out.set(data)
    return out
  }}
}
