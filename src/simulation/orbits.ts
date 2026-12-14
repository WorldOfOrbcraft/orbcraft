import {eccentricAnomaly} from './kepler'
import type {LonLat} from '../core/types'
import {RAD as rad} from '../core/angles'

/** SI units. Right-handed inertial frame, XY reference plane, +Z north. */
export type OrbitVector = readonly [number, number, number]
export interface EllipticOrbit {
  semiMajorAxisM: number
  eccentricity: number
  /** G times the sum of both masses, mÂ³/sÂ². */
  mu: number
  meanAnomalyDeg?: number
  inclinationDeg?: number
  ascendingNodeDeg?: number
  argumentOfPeriapsisDeg?: number
}
const tau = 2 * Math.PI
function finite(...values: number[]) {
  if (!values.every(Number.isFinite)) throw new RangeError('Expected finite orbital parameters')
}
function turn(seconds: number, period: number) {
  return (seconds % period) / period * tau
}
function rotateZ([x,y,z]: OrbitVector, a: number): OrbitVector {
  const c = Math.cos(a), s = Math.sin(a)
  return [x*c-y*s, x*s+y*c, z]
}
function rotateX([x,y,z]: OrbitVector, a: number): OrbitVector {
  const c = Math.cos(a), s = Math.sin(a)
  return [x, y*c-z*s, y*s+z*c]
}

/** Compile fixed two-body elements once. Evaluate at signed seconds from the common epoch. */
export function ellipticOrbit(elements: EllipticOrbit) {
  const {semiMajorAxisM:a, eccentricity:e, mu, meanAnomalyDeg:m=0,
    inclinationDeg:i=0, ascendingNodeDeg:node=0, argumentOfPeriapsisDeg:w=0} = elements
  finite(a,e,mu,m,i,node,w)
  if (a<=0 || mu<=0 || e<0 || e>=1) throw new RangeError('Require a, mu > 0 and 0 <= e < 1')
  const n = Math.sqrt(mu/a)/a, periodS = tau/n
  finite(n, periodS)
  const b = Math.sqrt((1-e)*(1+e))
  const orient = (x:number, y:number) =>
    rotateZ(rotateX(rotateZ([x,y,0], w*rad), i*rad), node*rad)
  function at(seconds:number) {
    finite(seconds)
    const phase = (m%360)*rad + turn(seconds,periodS)
    const E = eccentricAnomaly(phase,e)
    const c = Math.cos(E), s = Math.sin(E), scale = n*a/(1-e*c)
    return {positionM:orient(a*(c-e),a*b*s), velocityMps:orient(-scale*s,scale*b*c),
      distanceM:a*(1-e*c)}
  }
  return {periodS,at}
}

export interface UniformSpin {
  /** A negative period reverses spin. Tilt is around the inertial X axis. */
  periodS: number
  tiltDeg?: number
  primeMeridianDeg?: number
}

/** Observer on a sphere. All source vectors point from body centre to source. */
export function surfaceObserver(spin:UniformSpin, seconds:number, location:LonLat, radiusM:number) {
  const {periodS, tiltDeg=0, primeMeridianDeg=0} = spin
  const [lon,lat] = location
  finite(periodS,tiltDeg,primeMeridianDeg,seconds,lon,lat,radiusM)
  if (!periodS || radiusM<=0 || Math.abs(lat)>90) throw new RangeError('Invalid spin or observation site')
  const angle = turn(seconds,periodS)+(primeMeridianDeg%360)*rad
  const l = lon*rad, p = lat*rad
  const up:OrbitVector = [Math.cos(l)*Math.cos(p), Math.sin(l)*Math.cos(p), Math.sin(p)]
  function observe(sourceM:OrbitVector) {
    finite(...sourceM)
    const [x,y,z] = rotateZ(rotateX(sourceM,-tiltDeg*rad),-angle)
    const subpoint:LonLat = [Math.atan2(y,x)/rad,Math.atan2(z,Math.hypot(x,y))/rad]
    const dx = x-radiusM*up[0], dy = y-radiusM*up[1], dz = z-radiusM*up[2]
    const distanceM = Math.hypot(dx,dy,dz)
    if (!distanceM || Math.hypot(x,y,z)<=radiusM) throw new RangeError('Source must be outside the body')
    const east = dy*Math.cos(l)-dx*Math.sin(l)
    const north = dz*Math.cos(p)-(dx*Math.cos(l)+dy*Math.sin(l))*Math.sin(p)
    const vertical = dx*up[0]+dy*up[1]+dz*up[2]
    const direction:OrbitVector = [east/distanceM,north/distanceM,vertical/distanceM]
    return {subpoint,direction,distanceM,altitudeDeg:Math.atan2(vertical,Math.hypot(east,north))/rad}
  }
  return observe
}
export type ObservedSource = ReturnType<ReturnType<typeof surfaceObserver>>

/** Uniform circular discs in a local angular plane. Fraction of stellar area hidden, independent of horizon. */
export function stellarOccultation(star:ObservedSource, starRadiusM:number, moon:ObservedSource, moonRadiusM:number) {
  finite(starRadiusM,moonRadiusM,star.distanceM,moon.distanceM,...star.direction,...moon.direction)
  if (!(starRadiusM>0 && starRadiusM<star.distanceM && moonRadiusM>0 && moonRadiusM<moon.distanceM))
    throw new RangeError('Observer must be outside both discs')
  const r = Math.asin(starRadiusM/star.distanceM), s = Math.asin(moonRadiusM/moon.distanceM)
  const [x,y,z] = star.direction, [u,v,w] = moon.direction
  const d = Math.atan2(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u),x*u+y*v+z*w)
  let fraction = 0
  if (moon.distanceM<star.distanceM && d<r+s) {
    if (d<=Math.abs(r-s)) fraction = Math.min(1,(s/r)**2)
    else {
      const segment = (a:number,b:number) => {
        const t = Math.acos(Math.max(-1,Math.min(1,(d*d+a*a-b*b)/(2*d*a))))
        return a*a*(t-Math.sin(t)*Math.cos(t))
      }
      fraction = Math.min(1,Math.max(0,(segment(r,s)+segment(s,r))/(Math.PI*r*r)))
    }
  }
  return {fraction,separationDeg:d/rad,starRadiusDeg:r/rad,moonRadiusDeg:s/rad}
}

/** Direct irradiance on horizontal ground in vacuum, without scattered light. */
export function groundIrradiance(star:ObservedSource, luminosityW:number, obscured=0) {
  finite(luminosityW,obscured,star.distanceM,star.altitudeDeg)
  if (luminosityW<0 || obscured<0 || obscured>1 || star.distanceM<=0) throw new RangeError('Invalid flux inputs')
  return luminosityW/(4*Math.PI*star.distanceM**2)*Math.max(0,Math.sin(star.altitudeDeg*rad))*(1-obscured)
}
