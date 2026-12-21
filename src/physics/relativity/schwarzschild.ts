import {GRAVITATIONAL_CONSTANT as G, SPEED_OF_LIGHT_MS as c} from '../../core/physicalConstants'

/** Vacuum exterior, test bodies. Length unit GM/c² and time unit GM/c³. */
export function schwarzschildScale(massKg: number) {
  const lengthM = G * massKg / (c * c), timeS = lengthM / c
  if (!(timeS > 0 && Number.isFinite(lengthM))) throw new RangeError('Invalid massKg')
  return {lengthM, timeS, horizonM: 2 * lengthM, photonSphereM: 3 * lengthM,
    iscoM: 6 * lengthM, shadowImpactM: Math.sqrt(27) * lengthM}
}

/** Static observer measurements outside a spherical vacuum source. The two
 * transverse eigenvalues of the geodesic deviation tensor are equal. */
export function schwarzschildField(massKg:number, radiusM:number) {
  const {lengthM,horizonM}=schwarzschildScale(massKg)
  if (!(Number.isFinite(radiusM) && radiusM>horizonM)) throw new RangeError('No static observer at or below the horizon')
  const lapse=Math.sqrt((radiusM-horizonM)/radiusM)
  const curvature=lengthM/radiusM/radiusM/radiusM
  const gradient=G*massKg/radiusM/radiusM/radiusM
  return {lapse,redshiftToInfinity:(horizonM/radiusM)/(lapse*(1+lapse)),
    hoverAccelerationMs2:G*massKg/radiusM/radiusM/lapse,
    radialTidePerS2:2*gradient,transverseTidePerS2:-gradient,kretschmannPerM4:48*curvature*curvature}
}

/** Local static tetrad. Angle measured from the outward radial direction.
 * Omit speedFraction for a photon with unit local energy. */
export function localLaunch(radius:number,angleRad:number,speedFraction?:number):Omit<GeodesicInput,'interval'> {
  if (!(Number.isFinite(radius) && radius>2 && Number.isFinite(angleRad))
    || (speedFraction!==undefined && !(speedFraction>=0 && speedFraction<1)))
    throw new RangeError('Invalid launch radius, angle or speed fraction')
  const momentum=speedFraction===undefined ? 1 : speedFraction/Math.sqrt((1-speedFraction)*(1+speedFraction))
  return {kind:speedFraction===undefined?'photon':'particle',radius,
    radialRate:Math.sqrt((radius-2)/radius)*momentum*Math.cos(angleRad),
    angularMomentum:radius*momentum*Math.sin(angleRad)}
}

export interface GeodesicInput {
  kind: 'photon' | 'particle'
  radius: number
  radialRate: number
  angularMomentum: number
  /** Proper time (particle), affine interval (photon), in geometric units. */
  interval: number
  profile?: 'offline' | 'realtime'
  /** Stop at this radius on an outward crossing. */
  outerRadius?: number
  maxSteps?: number
}

// Integrate r, dr/ds and azimuth. Energy is an independent check, never projected.
function step(y: Float64Array, out: Float64Array, dt: number, k: number, h: number) {
  const r = y[0]!, v = y[1]!, hh = h*h
  const a = 1/r, va = a*a*(hh*a*(1-3*a)-k)
  const vb = v + dt*va/2, b = 1/(r + dt*v/2), ab = b*b*(hh*b*(1-3*b)-k)
  const vc = v + dt*ab/2, d = 1/(r + dt*vb/2), ac = d*d*(hh*d*(1-3*d)-k)
  const vd = v + dt*ac, e = 1/(r + dt*vc), ad = e*e*(hh*e*(1-3*e)-k)
  out[0] = r + dt/6*(v + 2*(vb+vc) + vd)
  out[1] = v + dt/6*(va + 2*(ab+ac) + ad)
  out[2] = y[2]! + dt*h/6*(a*a + 2*(b*b+d*d) + e*e)
}

/** Equatorial Schwarzschild geodesic. All orbital planes equivalent by symmetry.
 * Returns unwrapped azimuth, including repeated windings. No coordinate-time pole. */
export function traceSchwarzschild(input: GeodesicInput) {
  const {kind, radius, radialRate, angularMomentum:h, interval, profile='offline',
    outerRadius, maxSteps=100000} = input
  if (!['particle','photon'].includes(kind) || !['offline','realtime'].includes(profile)
    || ![radius,radialRate,h,interval].every(Number.isFinite) || radius<=2 || interval<0
    || (outerRadius!==undefined && !(Number.isFinite(outerRadius) && outerRadius>radius))
    || !(Number.isSafeInteger(maxSteps) && maxSteps>0 && maxSteps<=1000000))
    throw new RangeError('Invalid exterior geodesic or integration budget')
  const k = kind==='particle' ? 1 : 0, tol = profile==='offline' ? 2e-12 : 2e-6
  let y = new Float64Array([radius,radialRate,0]), next = new Float64Array(3)
  const full = new Float64Array(3), half = new Float64Array(3)
  const energy2 = (r:number,v:number) => v*v+(1-2/r)*(k+(h/r)**2)
  const initial = energy2(radius,radialRate)
  if (!(initial>0 && Number.isFinite(initial))) throw new RangeError('Invalid geodesic energy')
  let elapsed=0, steps=0, attempts=0, dt=interval, maxRelativeDrift=0
  let status: 'complete'|'horizon'|'outer'|'budget'|'resolution' = 'complete'
  function advance(t:number) {
    step(y,half,t/2,k,h)
    step(half,next,t/2,k,h)
  }
  while (elapsed<interval) {
    if (attempts++>=maxSteps) {status='budget'; break}
    const r=y[0]!, v=y[1]!
    dt=Math.min(dt, interval-elapsed, .25*r/(Math.abs(v)+Math.abs(h)/r+Math.sqrt(k/r)))
    if (!(elapsed+dt>elapsed)) {status='resolution'; break}
    step(y,full,dt,k,h)
    advance(dt)
    const err=Math.max(Math.abs(next[0]!-full[0]!)/r,
      Math.abs(next[1]!-full[1]!)/Math.sqrt(initial), Math.abs(next[2]!-full[2]!))/15
    if (!Number.isFinite(err)) {status='resolution'; break}
    const factor=Math.min(4, Math.max(.1,.9*(tol/err)**.2))
    if (err>tol) {dt*=factor; continue}
    const boundary=next[0]!<=2 ? 2 : outerRadius!==undefined && next[0]!>=outerRadius ? outerRadius : undefined
    if (boundary!==undefined) {
      let lo=0, hi=dt
      for (let i=0;i<52;i++) {
        const mid=(lo+hi)/2
        advance(mid)
        if (boundary===2 ? next[0]!>2 : next[0]!<boundary) lo=mid
        else hi=mid
      }
      dt=hi
      advance(dt)
      next[0]=boundary
      status=boundary===2 ? 'horizon' : 'outer'
    }
    const tmp=y
    y=next
    next=tmp
    elapsed+=dt
    steps++
    maxRelativeDrift=Math.max(maxRelativeDrift,Math.abs(energy2(y[0]!,y[1]!)-initial)/initial)
    if (boundary!==undefined) break
    dt*=factor
  }
  return {profile,status,elapsed,steps,radius:y[0]!,radialRate:y[1]!,azimuthRad:y[2]!,
    energy:Math.sqrt(initial),maxRelativeDrift}
}
