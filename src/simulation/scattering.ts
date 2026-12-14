import type {OrbitVector} from './orbits'
import {RAD} from '../core/angles'

export interface AtmosphereProfile {
  radiusM:number
  heightM:number
  rayleighScaleM:number
  aerosolScaleM:number
  /** Sea-level RGB scattering coefficients in inverse metres. */
  rayleighRGB:OrbitVector
  /** Grey, non-absorbing aerosol, with Henyey–Greenstein phase function. */
  aerosolPerM:number
  asymmetry:number
}

type RGB = [number,number,number]

/** Single scattering at ground level. Angles in degrees. Returns radiance per unit incident
 * normal irradiance (sr⁻¹) and transmittance along the view, in linear RGB. */
export function skyScattering(profile:AtmosphereProfile, sunAltitudeDeg:number, viewAltitudeDeg:number,
  relativeAzimuthDeg:number, samples=24) {
  const {radiusM:R,heightM:H,rayleighScaleM:hr,aerosolScaleM:hm,rayleighRGB:beta,aerosolPerM:m,asymmetry:g}=profile
  if (![R,H,hr,hm].every(x=>Number.isFinite(x) && x>0) ||
    ![m,...beta].every(x=>Number.isFinite(x) && x>=0) || !(Math.abs(g)<1) ||
    !(Math.abs(sunAltitudeDeg)<=90 && viewAltitudeDeg>=0 && viewAltitudeDeg<=90) ||
    !Number.isFinite(relativeAzimuthDeg) || !Number.isInteger(samples) || samples<1 || samples>256)
    throw new RangeError('Invalid atmosphere, angles or quadrature order')
  const rad = RAD, a=sunAltitudeDeg*rad, b=viewAltitudeDeg*rad
  const cos=Math.max(-1,Math.min(1,Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(relativeAzimuthDeg*rad)))
  const rayleigh=3*(1+cos*cos)/(16*Math.PI)
  const mie=(1-g*g)/(4*Math.PI*(1+g*g-2*g*cos)**1.5)
  // Squared distance above the ground sphere, projected distance along each ray.
  const shell=H*(2*R+H), up=R*Math.sin(b), sunUp=R*Math.sin(a)
  const ds=(Math.sqrt(up*up+shell)-up)/samples
  const radiance:RGB=[0,0,0], transmittance:RGB=[1,1,1]
  let viewR=0,viewM=0
  for (let i=0;i<samples;i++) {
    const t=(i+.5)*ds, delta=t*(t+2*up)
    const h=Math.sqrt(R*R+delta)-R
    const dr=Math.exp(-h/hr)*ds, dm=Math.exp(-h/hm)*ds
    const along=sunUp+t*cos
    // A sample in the planet's shadow still extinguishes light on the view path.
    if (along>=0 || along*along<=delta) {
      const dl=(Math.sqrt(along*along+shell-delta)-along)/samples
      let lightR=0,lightM=0
      for (let j=0;j<samples;j++) {
        const l=(j+.5)*dl, altitude=Math.sqrt(R*R+delta+l*(l+2*along))-R
        lightR+=Math.exp(-altitude/hr)*dl
        lightM+=Math.exp(-altitude/hm)*dl
      }
      for (let k=0;k<3;k++) {
        const depth=beta[k]*(lightR+viewR+dr/2)+m*(lightM+viewM+dm/2)
        radiance[k]+=Math.exp(-depth)*(beta[k]*dr*rayleigh+m*dm*mie)
      }
    }
    viewR+=dr
    viewM+=dm
  }
  for (let k=0;k<3;k++) transmittance[k]=Math.exp(-beta[k]*viewR-m*viewM)
  return {radiance,transmittance}
}
