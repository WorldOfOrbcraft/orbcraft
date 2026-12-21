import {traceKerr} from './kerrTrace'

export interface DiskScreen {
  spin:number
  inclinationRad:number
  innerRadius:number
  outerRadius:number
  /** Finite start of the asymptotic Bardeen ray, in GM/c². */
  startRadius?:number
  profile?:'offline'|'realtime'
}

/** First opaque equatorial annulus hit. Tracing inward with the same E,L,Q
 * reverses the radial and polar path of an outgoing photon. By stationarity
 * and axisymmetry the emitter azimuth and absolute time are immaterial. */
export function createDiskScreen(options:DiskScreen) {
  const {spin,inclinationRad:i,innerRadius,outerRadius,
    startRadius=Math.max(1e4,2*outerRadius),profile='offline'}=options
  if (!(spin>=0 && spin<=1 && i>0 && i<Math.PI && Math.sin(i)>1e-6 &&
    innerRadius>1+Math.sqrt(1-spin*spin) && outerRadius>innerRadius &&
    startRadius>outerRadius && Number.isFinite(startRadius) &&
    (profile==='offline'||profile==='realtime'))) throw new RangeError('Invalid Kerr disk screen')
  const sin=Math.sin(i), cos=Math.cos(i)
  const tolerance=profile==='offline'?{relative:1e-12,absolute:1e-14}:{relative:1e-9,absolute:1e-11}
  function trace(alpha:number,beta:number) {
    if (!Number.isFinite(alpha)||!Number.isFinite(beta)||Math.hypot(alpha,beta)>=startRadius)
      throw new RangeError('Invalid impact coordinates')
    if (i===Math.PI/2 && beta===0) throw new RangeError('Coplanar ray requires disk thickness')
    const angularMomentum=-alpha*sin
    const carter=beta*beta+cos*cos*(alpha*alpha-spin*spin)
    const result=traceKerr({kind:'null',spin,radius:startRadius,thetaRad:i,energy:1,
      angularMomentum,carter,polarDirection:beta>0?-1:1,interval:20,escapeRadius:startRadius,
      tolerance,maxSteps:20000,onSample(sample) {
        if (sample.event==='equator' && sample.r>=innerRadius && sample.r<=outerRadius) return false
        return true
      }})
    const {stop,final,steps,equatorCrossings,maxInvariants}=result
    return {status:stop==='callback'?'disk' as const:stop,steps,equatorCrossings,
      maxInvariantError:maxInvariants.max,angularMomentum,carter,
      hit:stop==='callback'?{radius:final.r,polarMomentum:-final.dtheta}:null}
  }
  return {trace,spin,inclinationRad:i,innerRadius,outerRadius,startRadius,profile}
}
