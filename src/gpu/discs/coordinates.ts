import {sampleLens,emptySample} from './lens'
import {RAD} from '../../core/angles'
import type {PlanetDisc} from '../planetDiscs'

type Pose = Pick<PlanetDisc, 'x' | 'y' | 'radius' | 'angle' | 'pitch' | 'lens'>
export interface Frame {ca: number; sa: number; cp: number; sp: number}

export function frameOf(disc: Pick<PlanetDisc, 'angle' | 'pitch'>): Frame {
  const pitch = Number.isFinite(disc.pitch) ? Math.max(-Math.PI/2,Math.min(Math.PI/2,disc.pitch!)) : 0
  const angle = Number.isFinite(disc.angle) ? disc.angle % (Math.PI*2) : 0
  return {ca: Math.cos(angle), sa: Math.sin(angle), cp: Math.cos(pitch), sp: Math.sin(pitch)}
}

/** Transform many body-fixed coordinates with one orientation. +X is east 90°, +Y north, +Z longitude 0°.
 * Returns unscaled clockwise-screen x, y and the component facing the observer in body radii. */
export function planetDiscFrame(disc: Pick<PlanetDisc,'angle'|'pitch'>) {
  const {ca,sa,cp,sp}=frameOf(disc)
  return (x:number,y:number,z:number) => {
    const forward=sa*x+ca*z
    return {x:ca*x-sa*z, y:sp*forward-cp*y, depth:sp*y+cp*forward}
  }
}

/** Screen position of a body-fixed location in degrees. Positive depth faces the camera. */
export function projectOnPlanetDisc(disc: Pose, lon: number, lat: number) {
  const cl = Math.cos(lat*RAD)
  const p = planetDiscFrame(disc)(Math.sin(lon*RAD)*cl,Math.sin(lat*RAD),Math.cos(lon*RAD)*cl)
  if(disc.lens){
    const {x,y,axes:[a,b,c],center:[cx,cy,cz],focal}=disc.lens
    const vx=a[0]*p.x-b[0]*p.y+c[0]*p.depth,vy=a[1]*p.x-b[1]*p.y+c[1]*p.depth,vz=a[2]*p.x-b[2]*p.y+c[2]*p.depth
    const z=-(cz+vz),k=focal/Math.max(z,1e-12)
    return {x:x+(cx+vx)*k,y:y-(cy+vy)*k,depth:z>0?-(vx*cx+vy*cy+vz*cz+1)/Math.hypot(cx+vx,cy+vy,z):-1}
  }
  return {x:disc.x+disc.radius*p.x,y:disc.y+disc.radius*p.y,depth:p.depth}
}

/** Inverse of the visible hemisphere. Optionally pin a drag to the limb after leaving the disc. */
export function locateOnPlanetDisc(disc: Pose, x: number, y: number, pinToLimb=false) {
  if (!(disc.radius>0 && Number.isFinite(disc.radius))) return
  let px = (x-disc.x)/disc.radius, py = (disc.y-y)/disc.radius
  let d2 = px*px + py*py
  if (!Number.isFinite(d2)) return
  const sample=disc.lens?emptySample():undefined
  if (disc.lens&&sample) {
    if(!sampleLens(disc.lens,x,y,sample)||(!pinToLimb&&sample.d2>1+1e-12))return
    px=sample.x;py=sample.y
  }else if (d2>1) {
    if (!pinToLimb && d2>1+8*Number.EPSILON) return
    const r=Math.sqrt(d2)
    px/=r; py/=r; d2=1
  }
  const {ca,sa,cp,sp} = frameOf(disc)
  const vz = sample?.z ?? Math.sqrt(1-d2)
  const ty = cp*py+sp*vz, tz = cp*vz-sp*py
  return {lon:Math.atan2(ca*px+sa*tz,ca*tz-sa*px)/RAD,lat:Math.asin(Math.max(-1,Math.min(1,ty)))/RAD}
}
