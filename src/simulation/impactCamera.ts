import {RAD} from '../core/angles'
import {cross3,dot3,length3,type Vec3} from '../core/sphereMath'
import type {OrbitalPosition as Point,OrbitalVector} from './orbitalFrame'

/** Positions and radii have the same unit. The scene's Y axis points down. */
export type ShotSphere=Point & {radius:number}
export type ImpactAngle='close'|'surface'|'chase'
export interface ImpactShot {
  a:ShotSphere
  b:ShotSphere
  angle:ImpactAngle
  width:number
  height:number
  /** Direction from the scene to the user's spectator camera. */
  side?:Point
  /** Look around in degrees without moving either body. */
  yaw?:number
  pitch?:number
  zoom?:number
  /** Centre of the expanding fragments and distance to back away in world units. */
  follow?:Point
  pullback?:number
  shiftX?:number
  shiftY?:number
}
export interface SphereLens {
  /** Centre of this sphere relative to the eye in units of its own radius. +Y is up and the eye looks along -Z. */
  center:readonly [number,number,number]
  /** Optical centre in top-down screen pixels and focal length in pixels. */
  x:number
  y:number
  focal:number
  /** World X/Y/Z in camera coordinates. Camera and world axes here both use +Y up. */
  axes:readonly [Vec3,Vec3,Vec3]
}
const vec=({x,y,z=0}:Point):Vec3=>[x,y,z]
const point=([x,y,z]:Vec3):OrbitalVector=>({x,y,z})
const add=(a:Vec3,b:Vec3,k=1):Vec3=>[a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k]
const scale=(a:Vec3,s:number):Vec3=>[a[0]*s,a[1]*s,a[2]*s]
const unit=(v:Vec3,fallback:Vec3=[1,0,0])=>{const n=length3(v);return n>1e-12?scale(v,1/n):fallback}
const clamp=(v:number,l:number,h:number)=>Math.max(l,Math.min(h,v))
function perpendicular(axis:Vec3,preferred:Vec3){
  const v=add(preferred,axis,-dot3(axis,preferred))
  return length3(v)>1e-7?unit(v):unit(cross3(axis,Math.abs(axis[1])<.8?[0,1,0]:[1,0,0]))
}

export interface PerspectiveSetup {
  eye:Point
  direction:Point
  up:Point
  /** Vertical angle, in degrees, strictly between 0 and 180. */
  fov:number
  width:number
  height:number
  shiftX?:number
  shiftY?:number
}
export type OrbitalCamera=ReturnType<typeof orbitalCamera>
/** Pinhole projection. Calculations subtract the eye before rotating to retain precision in large orbits. */
export function orbitalCamera(options:PerspectiveSetup) {
  const {width,height,fov,shiftX=0,shiftY=0}=options
  const eye=vec(options.eye),aim=vec(options.direction),vertical=vec(options.up)
  if(![width,height,fov,shiftX,shiftY,...eye,...aim,...vertical].every(Number.isFinite)||
    width<=0||height<=0||fov<=0||fov>=180||!length3(aim)||!length3(vertical))throw new RangeError('Invalid orbital camera')
  const forward=unit(aim),up=perpendicular(forward,vertical),right=cross3(up,forward)
  const x=width*.5+shiftX,y=height*.5+shiftY,focal=.5*height/Math.tan(fov*.5*RAD)
  const axes:SphereLens['axes']=[
    [right[0],up[0],-forward[0]],[-right[1],-up[1],forward[1]],[right[2],up[2],-forward[2]]
  ]
  function vector(p:Point) {
    const v=vec(p)
    return {x:dot3(right,v),y:-dot3(up,v),z:-dot3(forward,v)}
  }
  function local(p:Point) {
    const v=add(vec(p),eye,-1)
    return {x:dot3(right,v),y:-dot3(up,v),depth:dot3(forward,v)}
  }
  function project(p:Point) {
    const v=local(p)
    if(v.depth<=0)return
    const k=focal/v.depth
    return {x:x+k*v.x,y:y+k*v.y,depth:v.depth,k}
  }
  function ray(px:number,py:number) {
    return point(unit(add(add(forward,right,(px-x)/focal),up,(y-py)/focal)))
  }
  function sphere(p:ShotSphere):SphereLens|undefined{
    const {radius:r}=p
    if(!(r>0)||!Number.isFinite(r))return
    const v=local(p)
    const center:Vec3=[v.x/r,-v.y/r,-v.depth/r]
    if(!center.every(Number.isFinite)||length3(center)<=1||v.depth<=-r)return
    // Sphere against the four frustum side planes. A centre outside the frustum can still cover it.
    if(v.x*focal < -x*v.depth-r*Math.hypot(focal,x)||v.x*focal > (width-x)*v.depth+r*Math.hypot(focal,width-x)||
       v.y*focal < -y*v.depth-r*Math.hypot(focal,y)||v.y*focal > (height-y)*v.depth+r*Math.hypot(focal,height-y))return
    return {center,x,y,focal,axes}
  }
  return {eye:point(eye),direction:point(forward),up:point(up),width,height,x,y,focal,vector,local,ray,project,sphere}
}

/** Two-body composition. The first body carries the surface camera. The chase rig rides behind it. */
export function impactCamera(options:ImpactShot):OrbitalCamera {
  const {a,b,width,height,angle,side={x:0,y:0,z:1},zoom=1,yaw=0,pitch=0,pullback=0}=options
  const A=vec(a),B=vec(b),ra=a.radius,rb=b.radius
  if(![...A,...B,...vec(side),ra,rb,zoom,yaw,pitch,pullback].every(Number.isFinite)||
    ra<=0||rb<=0||zoom<=0||pullback<0)throw new RangeError('Invalid impact shot')
  const delta=add(B,A,-1),d=length3(delta),sum=ra+rb
  const axis=unit(delta),near=perpendicular(axis,vec(side))
  const top=unit(cross3(axis,near))
  const along=d>sum?(d+ra-rb)/2:d*ra/sum
  const meet=add(A,axis,along)
  let origin:Vec3,look:Vec3,up:Vec3,fov:number
  if(angle==='surface'){
    // Keep the contact visible just above the limb. The offset avoids intersecting the incoming sphere.
    // For small projectiles both the standoff and the altitude shrink relative to the host.
    const h=Math.min(.047,.05*rb/ra)
    const approach=clamp((d-sum)/sum,0,1)
    const alpha0=Math.acos((1+.38*h*ra/sum)/(1+h))
    // Travel along the surface from the shoulder to the impact site. A fixed spot
    // directly under the incoming body would hide it at the top of the frame.
    const alpha=alpha0+(1.12-alpha0)*approach*approach*(3-2*approach)
    up=add(scale(axis,Math.cos(alpha)),top,Math.sin(alpha))
    const tangent=add(scale(axis,Math.sin(alpha)),top,-Math.cos(alpha))
    origin=add(A,up,ra*(1+h))
    const toOther=add(B,origin,-1)
    const elevation=Math.atan2(dot3(up,toOther),Math.max(0,dot3(tangent,toOther)))
    const angular=Math.asin(clamp(rb/length3(toOther),0,1))
    const horizon=-Math.acos(1/(1+h))
    // Compose the approaching lower limb against the ground, then bring the contact line to mid-frame.
    const tilt=clamp((elevation-.61*angular+horizon)*.46,horizon+.045,.55)
    look=add(scale(tangent,Math.cos(tilt)),up,Math.sin(tilt))
    fov=94
  }else if(angle==='chase'){
    up=top
    const closing=clamp((1.9*sum-d)/(.9*sum),0,1)
    origin=add(add(add(A,axis,-1.95*ra),top,1.73*ra),near,ra*(.4+1.24*closing*closing))
    look=unit(add(add(B,top,-Math.min(rb*.55,d*.16)),origin,-1))
    fov=76
  }else if(angle==='close'){
    up=top
    // Anchor on the facing limbs. Curvature remains visible on both sides even at extreme radius ratios.
    const gap=Math.max(0,d-sum)
    const dist=Math.max(.55*sum,1.24*Math.sqrt(ra*rb),(.55*sum+.79*gap)*Math.max(1,height/width))
    origin=add(add(meet,near,dist),top,dist*.09)
    look=unit(add(meet,origin,-1))
    fov=59
  }else throw new RangeError('Unknown impact camera angle')
  if(options.follow)origin=add(origin,add(vec(options.follow),meet,-1))
  origin=add(origin,look,-pullback)
  const vertical=perpendicular(look,up),horizontal=cross3(vertical,look)
  const turn=yaw*RAD,tilt=clamp(pitch,-89,89)*RAD
  const level=add(scale(look,Math.cos(turn)),horizontal,Math.sin(turn))
  const direction=add(scale(level,Math.cos(tilt)),vertical,Math.sin(tilt))
  return orbitalCamera({eye:point(origin),direction:point(direction),up:point(vertical),width,height,
    fov:clamp(fov/zoom,8,134),shiftX:options.shiftX,shiftY:options.shiftY})
}
