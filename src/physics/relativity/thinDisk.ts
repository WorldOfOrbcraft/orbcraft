import {GRAVITATIONAL_CONSTANT as G, SPEED_OF_LIGHT_MS as c} from '../../core/physicalConstants'
import {STEFAN_BOLTZMANN as sigma} from '../contract'
import {kerrCharacteristicOrbits, kerrScales, type KerrSense} from './kerr'

/** Radiation balanced against gravity for a prescribed flux mean opacity.
 * The default is electron scattering in fully ionized pure hydrogen. */
export function eddingtonPowerW(massKg:number, opacityM2Kg=6.6524587051e-29/1.67262192595e-27) {
  if (!(massKg>0 && opacityM2Kg>0 && Number.isFinite(massKg) && Number.isFinite(opacityM2Kg)))
    throw new RangeError('Expected positive finite mass and opacity')
  return 4*Math.PI*G*c*massKg/opacityM2Kg
}

export interface ThinDiskOptions {
  massKg:number
  spin:number
  sense?:KerrSense
  inflowKgS:number
  /** Outer edge in GM/c². */
  outerRadius:number
  rings?:number
}

/** Stationary, optically thick, equatorial Page-Thorne disk. Zero ISCO
 * torque, no returning radiation or photon capture correction. Radii in GM/c².
 * Integrate (E-Omega L)dL on log radius, including the Kerr volume factor. */
export function buildThinDisk(options:ThinDiskOptions) {
  const {massKg,spin,sense='prograde',inflowKgS,outerRadius,rings=2048}=options
  if (!(massKg>0 && Number.isFinite(massKg) && spin>=0 && spin<1 && (sense==='prograde'||sense==='retrograde')
    && Number.isSafeInteger(rings) && rings>=8 && rings<=1048576
    && Number.isFinite(inflowKgS) && inflowKgS>0))
    throw new RangeError('Expected subextremal spin, positive inflow and 8..1048576 rings')
  const {gravitationalRadiusM:rg}=kerrScales(massKg)
  const orbit=kerrCharacteristicOrbits(massKg,spin,sense)
  const innerRadius=orbit.iscoRadiusM/rg, efficiency=orbit.iscoBindingEnergyFraction
  if (!(outerRadius>innerRadius && Number.isFinite(outerRadius))) throw new RangeError('Outer edge must exceed ISCO')
  const a=sense==='prograde'?spin:-spin, dx=Math.log(outerRadius/innerRadius)/rings
  const fluxScale=inflowKgS*c*c/(4*Math.PI*rg*rg)
  const flux=new Float64Array(rings+1)
  // Integrand includes dr/d(log r) = r. All variables here are geometric.
  function integrand(r:number) {
    const w=1/Math.sqrt(r), z=a*w
    return (1+w*w*(-6+z*(8-3*z)))/(2*w*(1+w*w*(-3+2*z)))
  }
  let integral=0, previous=0, powerW=0, peakFlux=0, peakRadius=innerRadius
  for(let i=1;i<=rings;i++) {
    const r=innerRadius*Math.exp(dx*i), end=integrand(r)
    integral+=dx/6*(previous+4*integrand(innerRadius*Math.exp(dx*(i-.5)))+end)
    previous=end
    const w=1/Math.sqrt(r), d=1+w*w*(-3+2*a*w)
    // -Omega' / [r(E-Omega L)²] = 3/(2 r^(7/2) D)
    const f=1.5*fluxScale*integral*w/(r*r*r*d)
    if (!(f>=0 && Number.isFinite(f))) throw new RangeError('Disk flux outside numerical range')
    flux[i]=f
    if (f>peakFlux) { peakFlux=f; peakRadius=r }
    const energy=(1+w*w*(-2+a*w))/Math.sqrt(d)
    powerW+=4*Math.PI*rg*rg*dx*r*r*energy*f*(i===rings ? .5 : 1)
  }
  /** Interpolated local energy flux per face. No material outside the table. */
  function fluxWm2(radius:number) {
    if (!Number.isFinite(radius)) throw new RangeError('Invalid disk radius')
    if (radius<=innerRadius || radius>outerRadius) return 0
    const x=Math.min(rings,Math.log(radius/innerRadius)/dx)
    const i=Math.min(rings-1,Math.floor(x))
    return flux[i]!+(x-i)*(flux[i+1]!-flux[i]!)
  }
  /** nu_infinity / nu_emitter for an escaping photon. lambda = Lz/E
   * in GM/c², signed relative to the positive spin axis. */
  function frequencyRatio(radius:number,lambda:number) {
    if (!(radius>=innerRadius && radius<=outerRadius && Number.isFinite(lambda)))
      throw new RangeError('Expected a disk crossing and finite axial impact')
    const w=1/Math.sqrt(radius), l=sense==='prograde'?lambda:-lambda
    const ratio=Math.sqrt(1+w*w*(-3+2*a*w))/(1+(a-l)*w*w*w)
    if (!(ratio>0 && Number.isFinite(ratio))) throw new RangeError('Nonpositive emitter energy')
    return ratio
  }
  return {massKg,spin,sense,innerRadius,outerRadius,efficiency,frequencyRatio,peakRadius,peakTemperatureK:(peakFlux/sigma)**.25,
    powerW,asymptoticPowerW:efficiency*inflowKgS*c*c,fluxWm2,
    temperatureK:(radius:number)=>(fluxWm2(radius)/sigma)**.25}
}
