import {skyScattering, type AtmosphereProfile} from './scattering'
import type {OrbitVector} from './orbits'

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

function around(axis:RGB,cos:number,phi:number):RGB {
  const [x,y,z]=axis, r=Math.hypot(x,y)
  const u=r?-y/r:1,v=r?x/r:0
  const sin=Math.sqrt(Math.max(0,1-cos*cos)), a=sin*Math.cos(phi), b=sin*Math.sin(phi)
  return [x*cos+u*a-z*v*b,y*cos+v*a+z*u*b,z*cos+(x*v-y*u)*b]
}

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
  const rad=Math.PI/180, a=sunAltitudeDeg*rad,b=viewAltitudeDeg*rad,c=relativeAzimuthDeg*rad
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
  const optical=new Float64Array(samples)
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
      optical[j]=total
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
  for (let k=0;k<3 && orders>1;k++) {
    let mean=0, variance=0
    for (let path=0;path<paths;path++) {
      // Separate subsequences keep earlier orders unchanged when the cutoff moves.
      let state=(seed+Math.imul(path+1,0x9e3779b9))>>>0
      function random() {
        state=(state+0x6d2b79f5)>>>0
        let v=Math.imul(state^(state>>>15),state|1)
        v^=v+Math.imul(v^(v>>>7),v|61)
        return ((v^(v>>>14))>>>0)+.5
      }
      const unit=()=>random()/4294967296
      const p:RGB=[...start]
      let d=view, weight=1, contribution=0
      for (let order=0;order<orders;order++) {
        const distance=chord(p,d,k,false), hit=distance<0 || Object.is(distance,-0)
        const tau=optical[samples-1], scatter=-Math.expm1(-tau)
        const reflect=hit?groundAlbedo[k]*Math.exp(-tau):0
        weight*=scatter+reflect
        if (!weight) break
        const ground=unit()*(scatter+reflect)<reflect
        let t=Math.abs(distance)
        if (!ground) {
          const target=-Math.log1p(-unit()*scatter)
          let j=0
          while (j<samples-1 && optical[j]<target) j++
          const start=j?optical[j-1]:0
          const f=(target-start)/(optical[j]-start)
          const q=j/samples, h=(j+1)/samples
          const lo=hit?q*(2-q):q*q, hi=hit?h*(2-h):h*h
          t*=lo+f*(hi-lo)
        }
        for (let i=0;i<3;i++) p[i]+=t*d[i]
        const radius=Math.hypot(...p)
        if (ground) {
          const normal:RGB=[p[0]/radius,p[1]/radius,p[2]/radius]
          for (let i=0;i<3;i++) p[i]=normal[i]*R
          const mu=dot(normal,sun)
          if (order>0 && mu>0) {
            const value=weight*mu/Math.PI*chord(p,sun,k,true)
            byOrder[order][k]+=value/paths
            contribution+=value
          }
          d=around(normal,Math.sqrt(unit()),2*Math.PI*unit())
        } else {
          const height=Math.max(0,radius-R)
          const ray=beta[k]*Math.exp(-height/hr), haze=m*Math.exp(-height/hm)
          const ratio=ray+haze>0?ray/(ray+haze):1
          if (order>0) {
            const tr=chord(p,sun,k,true)
            if (tr>0) {
              const mu=clamp(dot(d,sun))
              const phase=ratio*3*(1+mu*mu)/(16*Math.PI)+(1-ratio)*(1-g*g)/(4*Math.PI*((1-g)**2+2*g*(1-mu))**1.5)
              const value=weight*phase*tr
              byOrder[order][k]+=value/paths
              contribution+=value
            }
          }
          let mu:number
          if (unit()<ratio) {
            do { mu=2*unit()-1 } while (unit()>(1+mu*mu)/2)
          } else {
            const q=unit()
            mu=Math.abs(g)<1e-6?2*q-1:clamp((1+g*g-((1-g*g)/(1-g+2*g*q))**2)/(2*g))
          }
          d=around(d,mu,2*Math.PI*unit())
        }
      }
      const delta=contribution-mean
      mean+=delta/(path+1)
      variance+=delta*(contribution-mean)
    }
    radiance[k]+=mean
    standardError[k]=paths>1?Math.sqrt(variance/(paths*(paths-1))):NaN
  }
  return {radiance,transmittance:first.transmittance,byOrder,standardError}
}
