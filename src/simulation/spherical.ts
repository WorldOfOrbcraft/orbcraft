import {batch} from '../native/compute'
import sky from '../native/skyBinary'
const trace=/* @__PURE__ */ batch(sky)
import {skyScattering, type AtmosphereProfile} from './scattering'
import type {OrbitVector} from './orbits'
import {RAD} from '../core/angles'

export interface SphericalSkyOptions {
  /** Maximum interactions including Lambertian ground reflections. */
  orders?:number
  /** Independent backward paths per colour channel. */
  paths?:number
  /** Quadrature segments on each ray. */
  samples?:number
  seed?:number
  groundAlbedo?:OrbitVector
  /** Height above the reference sphere, including viewpoints outside the atmosphere. */
  observerAltitudeM?:number
}

type RGB=[number,number,number]
const dot=(a:RGB,b:RGB)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const clamp=(x:number)=>Math.min(1,Math.max(-1,x))

/** Spherical backward path tracing. The direct single scatter is
 * deterministic. Higher orders use next-event estimation toward a distant point sun.
 * Rays may cross the limb or hit diffusely reflecting ground at any bounce. */
export function sphericalScattering(profile:AtmosphereProfile,sunAltitudeDeg:number,viewAltitudeDeg:number,
  relativeAzimuthDeg:number, options:SphericalSkyOptions={}) {
  const {orders=4,paths=256,samples=24,seed=1,groundAlbedo=[0,0,0],observerAltitudeM:height=0}=options
  if (!Number.isInteger(orders) || orders<1 || orders>16 || !Number.isInteger(paths) || paths<1 ||
      paths>65536 || !Number.isSafeInteger(seed) || !groundAlbedo.every(x=>x>=0 && x<=1) ||
      !Number.isFinite(height) || height<0 || !(Math.abs(viewAltitudeDeg)<=90))
    throw new RangeError('Invalid spherical sky options')
  const first=skyScattering(profile,sunAltitudeDeg,Math.max(0,viewAltitudeDeg),relativeAzimuthDeg,samples)
  const byOrder=Array.from({length:orders},():RGB=>[0,0,0])
  byOrder[0]=first.radiance
  const radiance:RGB=[...first.radiance], standardError:RGB=[0,0,0]
  const {radiusM:R,heightM:H,rayleighScaleM:hr,aerosolScaleM:hm,rayleighRGB:beta,aerosolPerM:m,asymmetry:g}=profile
  const rad = RAD, a=sunAltitudeDeg*rad,b=viewAltitudeDeg*rad,c=relativeAzimuthDeg*rad
  const sun:RGB=[Math.cos(a),0,Math.sin(a)]
  const view:RGB=[Math.cos(b)*Math.cos(c),Math.cos(b)*Math.sin(c),Math.sin(b)]
  const shell=H*(2*R+H)
  const start:RGB=[0,0,R+height]
  if (height>=H) {
    // Move an orbital camera to the near shell intersection before integrating.
    const impact=(R+height)*Math.cos(b)
    if (b>=0 || impact>=R+H) {
      byOrder[0]=[0,0,0]
      return {radiance:[0,0,0] as RGB,transmittance:[1,1,1] as RGB,byOrder,standardError}
    }
    const along=-Math.sqrt((R+H-impact)*(R+H+impact))
    start[0]=along*view[0]-impact*Math.sin(b)*Math.cos(c)
    start[1]=along*view[1]-impact*Math.sin(b)*Math.sin(c)
    start[2]=along*view[2]+impact*Math.cos(b)
  }
  // Integrate piecewise constant extinction on a chord. A negative length marks
  // a surface hit. Use more segments near the dense, lower end of the ray.
  function chord(p:RGB,d:RGB,k:number,solar:boolean) {
    const along=dot(p,d), delta=Math.max(0,dot(p,p)-R*R)
    const hit=along<0 && along*along>delta
    if (solar && hit) return -1
    const length=hit?delta/(-along+Math.sqrt(along*along-delta)):
      Math.sqrt(Math.max(0,along*along+shell-delta))-along
    let total=0, previous=0
    for (let j=0;j<samples;j++) {
      const q=(j+1)/samples
      const end=length*(hit?q*(2-q):q*q)
      const t=(previous+end)/2
      const h=Math.max(0,Math.sqrt(R*R+delta+t*(2*along+t))-R)
      total+=(end-previous)*(beta[k]*Math.exp(-h/hr)+m*Math.exp(-h/hm))
      previous=end
    }
    return solar?Math.exp(-total):hit?-length:length
  }
  // Elevated sightlines can end on the ground, or skim both halves of a limb.
  // Integrate direct light separately to avoid Monte Carlo noise at order one.
  if (height>0 || b<0) for (let k=0;k<3;k++) {
    const signed=chord(start,view,k,false), length=Math.abs(signed)
    const hit=signed<0 || Object.is(signed,-0)
    const mu=clamp(dot(view,sun))
    const rayleigh=3*(1+mu*mu)/(16*Math.PI)
    const aerosol=(1-g*g)/(4*Math.PI*((1-g)**2+2*g*(1-mu))**1.5)
    let transmission=1, light=0, previous=0
    const point:RGB=[0,0,0]
    for (let j=0;j<samples;j++) {
      const q=(j+1)/samples, end=length*(hit?q*(2-q):q*q)
      for (let i=0;i<3;i++) point[i]=start[i]+(previous+end)/2*view[i]
      const h=Math.max(0,Math.hypot(...point)-R)
      const r=beta[k]*Math.exp(-h/hr), a=m*Math.exp(-h/hm)
      const loss=-Math.expm1(-(r+a)*(end-previous))
      if (loss) light+=transmission*loss*(r*rayleigh+a*aerosol)/(r+a)*Math.max(0,chord(point,sun,k,true))
      transmission*=1-loss
      previous=end
    }
    if (hit) {
      for (let i=0;i<3;i++) point[i]=start[i]+length*view[i]
      const incidence=dot(point,sun)/R
      if (incidence>0) light+=transmission*groundAlbedo[k]*incidence/Math.PI*chord(point,sun,k,true)
    }
    byOrder[0][k]=radiance[k]=light
    first.transmittance[k]=transmission
  }
  if(orders>1){
    const params=[R,H,hr,hm,...beta,m,g,...start,...sun,...view,orders,paths,samples,seed>>>0,...groundAlbedo]
    const result=trace(0,params.length,data=>data.set(params))
    for(let k=0;k<3;k++){
      radiance[k]+=result[k]
      standardError[k]=result[3*orders+k]
      for(let order=1;order<orders;order++) byOrder[order][k]=result[3*order+k]
    }
  }
  return {radiance,transmittance:first.transmittance,byOrder,standardError}
}
