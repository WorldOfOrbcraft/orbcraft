import {drawSpot,softSpot} from './impactArt/softSpot'
import type {OrbitalImpact, OrbitalImpactKind} from './collisions'
import type {ImpactTiming} from './impactArt/timeline'
import {FRACTURE_FRONT} from './fractureFront'
export {FRACTURE_FRONT} from './fractureFront'
import {impactOrigins} from './impactOrigin'
import {exposedSurfaceK, radiativeCooling, BASALT_COOLING, type CoolingMaterial} from '../physics/radiativeCooling'
import {THERMAL_EXPONENTS} from '../physics/radiation'
export {impactOrigins} from './impactOrigin'
export type {FragmentOrigin, ImpactOrigins, OriginFragment, OriginParent} from './impactOrigin'

type Point = {x:number, y:number, z?:number}
type Projector = {width:number, height:number, k:number, screen(q:Point):Point}
const unit = (x:number) => Math.min(1, Math.max(0,x))
const ease = (x:number) => {const t=unit(x);return t*t*(3-2*t)}
const finite = (x:number,fallback=0)=>Number.isFinite(x)?x:fallback

/** Normalize a contact in the caller's physical units. No dimensional constant enters the physical solver.
 * Radius is the apparent radius of the smaller participant in CSS px, not a rescaling of its mass. */
export function impactResponse(hit: Pick<OrbitalImpact,'kind'|'speed'|'normalSpeed'>, referenceSpeed:number, radius:number) {
  const speed=Math.max(0,finite(hit.speed))
  const normal=speed>0?unit(finite(hit.normalSpeed)/speed):0
  const ratio=referenceSpeed>0&&Number.isFinite(referenceSpeed)?speed/referenceSpeed:speed>0?1:0
  const apparent=ease(finite(radius)/48)
  const collision=hit.kind==='shatter'?1:hit.kind==='merge'?.7:.43
  const force=1-Math.exp(-.96*ratio*(.46+.79*normal))
  const strength=unit(collision*(.4+.6*apparent)*force*1.17)
  return {strength, obliqueness:1-normal}
}

export interface ImpactImpulse extends Point {
  /** Relative velocity, expressed in the same coordinate frame as the contact. */
  vx:number; vy:number; vz?:number
  radius:number
  strength:number
  kind:OrbitalImpactKind
}
interface Beat extends ImpactImpulse {age:number, gain:number}
export interface ImpactCamera {
  /** Apply x*scale+dx and y*scale+dy to the scene only, keeping UI and authored camera unchanged. */
  scale:number; dx:number; dy:number
  /** Intensity of one short reflected-light wash, with a burst limiter for simultaneous hits. */
  light:number; lightX:number; lightY:number
}

/** Bounded presentation clock. advance() consumes real seconds. Rendering and screenshots are pure reads.
 * A cluster of contacts can restart the recoil but cannot pin the simulation in the hold phase. */
export function createImpactMotion() {
  const beats:Beat[]=[]
  let age=Infinity, power=0, sinceLight=Infinity
  function clear(){beats.length=0;age=sinceLight=Infinity;power=0}
  function release(){age=Infinity;power=0}
  function add(input:ImpactImpulse) {
    if(![input.x,input.y,input.z??0,input.vx,input.vy,input.vz??0,input.radius,input.strength].every(Number.isFinite)||
      input.radius<=0||input.strength<=0)return
    const strength=unit(input.strength)
    if(beats.length>=8)beats.shift()
    const gain=sinceLight>=.38?strength:0
    if(gain>0)sinceLight=0
    beats.push({...input,strength,age:0,gain})
    if(input.kind==='shatter'&&strength>=.17){
      if(age>=.9){age=0;power=strength}
      else if(age<.11)power=Math.max(power,strength)
    }
  }
  function advance(dt:number) {
    if(!(dt>0&&Number.isFinite(dt)))return
    age+=dt;sinceLight+=dt
    for(let j=beats.length-1;j>=0;j--)if((beats[j].age+=dt)>=.84)beats.splice(j,1)
  }
  function rate(){
    if(age>=.84)return 1
    const hold=.022+.054*power, end=.37+.45*power
    return age<hold?0:.055+.945*ease((age-hold)/(end-hold))
  }
  function sample(view:Projector):ImpactCamera {
    const {width:w,height:h}=view
    const short=Math.min(w,h)
    let dx=0,dy=0,zoom=0,cx=0,cy=0,light=0,lightX=0,lightY=0
    for(const b of beats){
      const p=view.screen(b),r=Math.max(b.radius*view.k,1)
      const distance=Math.hypot(Math.max(-p.x,p.x-w,0),Math.max(-p.y,p.y-h,0))
      const near=1-ease(distance/(r+short*.16))
      if(!near)continue
      const t=b.age,amp=b.strength*near
      const q=view.screen({x:b.x+b.vx,y:b.y+b.vy,z:(b.z??0)+(b.vz??0)})
      const len=Math.hypot(q.x-p.x,q.y-p.y)
      const nx=len>1e-8?(q.x-p.x)/len:0,ny=len>1e-8?(q.y-p.y)/len:1
      const k=Math.exp(-7*t)*(1-ease((t-.45)/.36))*amp
      const strike=k*(.85*Math.cos(34*t)+.15*Math.cos(89*t))
      const lateral=k*(.26*Math.sin(65*t)+.14*Math.sin(97*t))
      dx+=nx*strike-ny*lateral;dy+=ny*strike+nx*lateral
      const z=amp*(.038+.017*Math.cos(17*t))*Math.exp(-5.2*t)*(1-ease((t-.45)/.36))
      zoom+=z;cx+=p.x*z;cy+=p.y*z
      const flash=b.gain*near*Math.exp(-23*t)
      if(flash>light){light=flash;lightX=p.x;lightY=p.y}
    }
    const shift=Math.min(15,short*.019)/Math.max(1,Math.hypot(dx,dy))
    const f=Math.min(.067,zoom)
    const anchor=(value:number,extent:number)=>zoom?Math.min(extent,Math.max(0,value/zoom))*f:0
    return {scale:1+f,dx:dx*shift-anchor(cx,w),dy:dy*shift-anchor(cy,h),light,lightX,lightY}
  }
  return {add,advance,sample,clear,release,rate,get active(){return beats.length>0}}
}

export interface FracturePose<T> {
  body:T
  /** Always 1. A breaking shell loses coverage through its own fracture front, never as a translucent whole. */
  opacity:number
  /** `ends: 2` (a `tear`) asks for fronts from both ends of `direction`. Renderers that know one front open it from
   * `direction` only; the 0.29 disc shader is one of them (docs/sim-0290.md, section 5). */
  fracture:{direction: [number,number,number], progress:number, ends?: 1 | 2}
}

/** Where a shell's host body is at a simulation time, in the units of the contact. A body id is resolved through the
 * `locate` option of createImpactDebris; a function is called directly. Undefined or non-finite answers fall back to
 * the inertial drift for that frame. */
export type DebrisTrack = number | ((time:number) => Point | undefined)
export interface ImpactDebrisOptions {
  /** Position of body `id` at simulation time `time`, for numeric tracks. */
  locate?: (id:number, time:number) => Point | undefined
  /** Fragment heat along a radiative cooling curve instead of exp(-age / life) (docs/sim-0300.md §6). Off by default. */
  cooling?: DebrisCooling
}

/** What createImpactDebris reads from a cooling curve; `radiativeCooling` (orbcraft/physics) returns one. */
export interface DebrisCoolingCurve {
  at(seconds:number):{surfaceK:number}
  secondsTo(kelvin:number):number
}

/** A cooling model: `radiativeCooling` of orbcraft/physics (docs/render-0290.md §5) has this signature. */
export type DebrisCoolingModel = (fragment:{temperatureK:number,radiusM:number,meltFraction?:number,
  material?:Partial<CoolingMaterial>,surface?:'lumped'|'crust'})=>DebrisCoolingCurve

/**
 * Cooling of revealed fragments. The clock of a fragment starts at its reveal time: under the shell its material is
 * still inside the parent, and it radiates once the front has opened it (Doomsday adoption 0.29, §8.1). The model is
 * `radiativeCooling` (orbcraft/physics since 0.31; Stefan-Boltzmann with a conductive crust) unless the host passes
 * another; curves are tabulated once per quarter octave of radius. `curve` replaces the model with any per-fragment
 * curve. Curves run in seconds; `secondsPerUnit` converts the debris clock (0.31, docs/sim-0310.md §4).
 */
export interface DebrisCooling {
  /** The cooling model, called with each fragment's radius in metres. Default `radiativeCooling` (0.31) unless `curve`
   * is given. */
  model?:DebrisCoolingModel
  /** Metres per length unit of the bodies' radii. Required unless `curve` is given. */
  metresPerUnit?:number
  /** Seconds per unit of the debris clock (`advance`, `sync`, impact times): curves are read at (clock time since the
   * reveal) × secondsPerUnit, model and `curve` alike. Default 1, the 0.30 behaviour (0.31, docs/sim-0310.md §4). */
  secondsPerUnit?:number
  /** Temperature when the fragment formed, K. Default 2000. */
  temperatureK?:number
  /** Molten mass fraction when it formed. Default 1. */
  meltFraction?:number
  /** Default basalt (`BASALT_COOLING`). */
  material?:Partial<CoolingMaterial>
  /** Default 'crust': for fragments larger than about 0.1 m the surface is far colder than the interior. */
  surface?:'lumped'|'crust'
  /** The glow ends, and the record expires, when the surface falls to this temperature. Default 798 K (Draper point). */
  floorK?:number
  /** A fragment's own curve (any model). Called once when the fragment is recorded; undefined skips cooling for it. */
  curve?:(fragment:Point & {id:number,radius?:number,mass?:number})=>DebrisCoolingCurve|undefined
}

/** Draper point: the lowest temperature at which a solid glows visibly (Draper 1847), K. */
export const DRAPER_POINT_K = 798
const GLOW_WAVELENGTH_M = 650e-9, C2 = 1.438776877e-2
/** Spectral radiance at 0.65 µm relative to its value at `floor`, as a log fraction of the range up to `top`: the
 * display heat of a cooling surface. Illustrative mapping; the temperature itself is physical. */
function glowFraction(T:number,top:number,floor:number){
  if(!(T>floor))return 0
  const lnB=(K:number)=>-Math.log(Math.expm1(C2/(GLOW_WAVELENGTH_M*K)))
  const span=lnB(top)-lnB(floor)
  return span>0?unit((lnB(T)-lnB(floor))/span):1
}
export interface TearOptions {
  /** Simulation time of the breakup. Default: the debris clock. */
  time?:number
  /** Seconds until the fronts have crossed the body. Give this or `speed`. */
  life?:number
  /** Opening speed (for example the escape speed); the life is then fractureLife(radius, speed, 0). */
  speed?:number
  /** Trajectory the shell follows instead of a straight drift. */
  follow?:DebrisTrack
  /** Fragments the opening exposes, revealed from the nearer end. */
  fragments?:readonly (Point & {id:number})[]
}
export interface HotFragment {
  /** 0 while the parent shell still covers this fragment's material, 1 once the front has opened it. */
  opacity:number
  heat:number
  from:Point
  /** Simulation time at which the front reaches this fragment's material and the opacity starts to rise (0.30). Known
   * from the moment the fragment is recorded; the contact time when it has no shell. */
  revealAt:number
  /** Radiating surface temperature, K, with the `cooling` option. */
  surfaceK?:number
}
/** Options of `fireballs()` (0.31, docs/sim-0310.md §7). Defaults come from the debris' `cooling` option. */
export interface FireballOptions {
  /** Interior temperature of the material the front exposes, K. Default `cooling.temperatureK`, else 2000. */
  temperatureK?:number
  /** Default `cooling.material`, else basalt. */
  material?:Partial<CoolingMaterial>
  /** Seconds per unit of the debris clock. Default `cooling.secondsPerUnit`, else 1. */
  secondsPerUnit?:number
  /** Rings the opened cap is integrated over. Default 32. */
  rings?:number
}

/**
 * The glowing opening of one breaking shell as a point light (0.31, docs/sim-0310.md §7). Lengths in the units of the
 * bodies, positions in the debris' frame; `x, y, z, radius, temperatureK, emissivity` is a `PointLightSource` once
 * the host makes the centre relative to the receiver.
 */
export interface DebrisFireball extends Point {
  z:number
  /** Id of the shell's body. */
  id:number
  /** Which end of the shell: 1 the contact side (or `tear` axis), -1 the far end of a two-ended `tear`. */
  end:1|-1
  /** Radius of the sphere with the opening's projected area seen along `axis`: √(A_proj / π). */
  radius:number
  /** Temperature whose Planck radiance at the red primary is the mean over that projected area, K. */
  temperatureK:number
  emissivity:number
  /** Area of the opened cap, L² (π (c R)² for an opening that has reached chord c). */
  area:number
  /** Outward unit axis of the opening. */
  axis:[number,number,number]
  /** Front chord in radii, 0 to 2 (one end) or √2 (each end of a tear). */
  chord:number
}

/** Front position, in chord units, at which a fragment's material is exposed and the fragment takes over from it. */
const REVEAL = .9, REVEAL_WIDTH = .12

type MovingMass = {mass?:number; vx?:number; vy?:number; vz?:number}

/** Inertial drift of unresolved ejecta and opening shells, calculated from the incoming pair. */
export function impactDrift(a:MovingMass,b:MovingMass) {
  const ma=a.mass??0, mb=b.mass??0, total=ma+mb
  if(!(ma>0&&mb>0&&Number.isFinite(total)))return
  const axis=(key:'vx'|'vy'|'vz')=>(ma/total)*finite(a[key]??0)+(mb/total)*finite(b[key]??0)
  return {x:axis('vx'),y:axis('vy'),z:axis('vz')}
}

/** Physical time scale of one shattered body. The front crosses `FRACTURE_FRONT` radii at the faster of the contact's
 * normal closing speed and the fragments' own separation speed, so a larger body or a slower, more oblique contact
 * breaks more slowly. Units are the caller's: radius in L, speeds in L/T, result in T. */
export function fractureLife(radius:number, normalSpeed:number, separation:number, speed=0) {
  const wave=Math.max(finite(normalSpeed),finite(separation),0)||Math.max(0,finite(speed))
  return radius>0&&Number.isFinite(radius)&&wave>0?FRACTURE_FRONT*radius/wave:0
}
/** Mass-weighted rms speed of the fragments about their common centre of mass (L/T); 0 for fewer than two. */
export function fragmentSeparation(fragments:readonly {mass:number,vx:number,vy:number,vz?:number}[]) {
  let m=0,px=0,py=0,pz=0
  for(const f of fragments)if(f.mass>0&&Number.isFinite(f.mass)){m+=f.mass;px+=f.mass*f.vx;py+=f.mass*f.vy;pz+=f.mass*(f.vz??0)}
  if(!(m>0)||fragments.length<2)return 0
  let e=0
  for(const f of fragments)if(f.mass>0&&Number.isFinite(f.mass))
    e+=f.mass*((f.vx-px/m)**2+(f.vy-py/m)**2+((f.vz??0)-pz/m)**2)
  return finite(Math.sqrt(e/m))
}

/** Tie an analytic contact plume to the same clock and incoming centre of mass as the shells.
 * A through-going fracture spans the larger body. For an intact pair use the crossing time of
 * the smaller participant at the full relative speed, including glancing motion. */
export function impactTiming(hit:OrbitalImpact, a:MovingMass & {radius:number}, b:MovingMass & {radius:number}, stepStart:number):ImpactTiming {
  const [left,right]=hit.incoming??[a,b]
  const duration=hit.kind==='shatter'
    ?fractureLife(Math.max(left.radius,right.radius),hit.normalSpeed,fragmentSeparation(hit.fragments),hit.speed)
    :fractureLife(Math.min(left.radius,right.radius),hit.speed,0)
  return {time:stepStart+hit.time,duration:duration||1,drift:impactDrift(left,right)}
}

/** Track the breaking shells of shattered bodies and their incandescent fragments on the physical clock.
 *
 * Presentation (camera recoil, exposure flash) runs on wall time in `createImpactMotion`. Here everything follows the
 * simulation: `advance(dt)` takes simulated seconds, or `sync(time)` follows the simulation's own clock, so a pause
 * freezes the breakup, slow motion slows it, a replay that rewinds drops shells born after the new time, and offline
 * frames are a pure function of simulation time. A shell moves with the pair's centre of mass (from the bodies' own
 * masses), stays opaque and disappears only by its fracture front; each fragment is hidden until the front has opened
 * the part of its parent it came from, so the same material is never drawn twice. That parent is the dominant source
 * from `impactOrigins`, the model a host should also use for fragment material. Directions are projected on every
 * draw so that an orbit during breakup still has the right contact normal. */
export function createImpactDebris<T extends Point & {id:number,radius:number,mass?:number,vx?:number,vy?:number,vz?:number}>(options:ImpactDebrisOptions={}) {
  type Shell = {body:T,start:Point,velocity:Point,normal:Point,born:number,life:number,ends:1|2,track?:(time:number)=>Point|undefined,anchor?:Point}
  type Hot = {born:number,cool:number,from:Point,power:number,shell?:Shell,chord:number,curve?:DebrisCoolingCurve,top?:number,end?:number}
  const shells:Shell[]=[]
  const hot=new Map<number,Hot>()
  let now=0
  const cooling=options.cooling, floorK=cooling?.floorK??DRAPER_POINT_K, unitSeconds=cooling?.secondsPerUnit??1
  if(cooling){
    if(!cooling.curve&&!(cooling.metresPerUnit!>0&&Number.isFinite(cooling.metresPerUnit)))throw new RangeError('cooling needs metresPerUnit, or a curve')
    if(!(floorK>0&&Number.isFinite(floorK)))throw new RangeError('cooling.floorK must be positive')
    if(!(unitSeconds>0&&Number.isFinite(unitSeconds)))throw new RangeError('cooling.secondsPerUnit must be positive')
  }
  const model=cooling?.model??radiativeCooling
  // Default curves by quarter octave of radius: a curve costs about 1-2 ms, and fragments of one impact share sizes.
  const curves=new Map<number,DebrisCoolingCurve>()
  function curveOf(f:Point&{id:number,radius?:number,mass?:number}):DebrisCoolingCurve|undefined{
    if(!cooling)return
    if(cooling.curve)return cooling.curve(f)
    const metres=(f.radius??0)*cooling.metresPerUnit!
    if(!(metres>0&&Number.isFinite(metres)))return
    const bucket=Math.round(4*Math.log2(metres))
    let c=curves.get(bucket)
    if(!c){
      c=model({temperatureK:cooling.temperatureK??2000,radiusM:2**(bucket/4),meltFraction:cooling.meltFraction??1,
        material:cooling.material,surface:cooling.surface??'crust'})
      curves.set(bucket,c)
    }
    return c
  }
  /** A hot record, with its cooling curve and the time from reveal to the end of the glow. */
  function record(f:Point&{id:number,radius?:number,mass?:number},h:Hot){
    const curve=curveOf(f)
    if(curve){
      const top=curve.at(0).surfaceK
      // `end` is in clock units; with the default secondsPerUnit of 1 the division is exact (the 0.30 values).
      h.curve=curve;h.top=top;h.end=top>floorK?curve.secondsTo(floorK)/unitSeconds:0
    }
    if(hot.size>=256)hot.delete(hot.keys().next().value!)
    hot.set(f.id,h)
  }
  /** Time at which the front reaches a record's material. */
  function revealOf(h:Hot){return h.shell?h.born+h.shell.life*(REVEAL+h.chord)/FRACTURE_FRONT:h.born}
  const point=(p:Point|undefined)=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z??0)?p:undefined
  /** Resolve a track and pin it at the shell's birth: the shell then moves by track(now) - track(born). */
  function follow(shell:Shell,track:DebrisTrack|undefined){
    if(track===undefined)return
    const at=typeof track==='number'?(t:number)=>options.locate?.(track,t):track
    const anchor=point(at(shell.born))
    if(anchor){shell.track=at;shell.anchor=anchor}
  }
  function place(s:Shell):Point{
    const age=Math.max(0,now-s.born)
    const p=s.track&&point(s.track(now))
    if(p&&s.anchor)return {x:s.start.x+p.x-s.anchor.x,y:s.start.y+p.y-s.anchor.y,z:(s.start.z??0)+(p.z??0)-(s.anchor.z??0)}
    return {x:s.start.x+s.velocity.x*age,y:s.start.y+s.velocity.y*age,z:(s.start.z??0)+(s.velocity.z??0)*age}
  }
  /** Chord, in radii, from fragment f to the nearest opening end of a shell. */
  function chordOf(shell:Shell,f:Point){
    const dx=f.x-shell.start.x,dy=f.y-shell.start.y,dz=(f.z??0)-(shell.start.z??0),d=Math.hypot(dx,dy,dz)
    const n=Math.hypot(shell.normal.x,shell.normal.y,shell.normal.z??0)
    if(!(d>0&&n>0))return 0
    const ux=dx/d,uy=dy/d,uz=dz/d,nx=shell.normal.x/n,ny=shell.normal.y/n,nz=(shell.normal.z??0)/n
    const front=Math.hypot(ux-nx,uy-ny,uz-nz)
    return shell.ends===2?Math.min(front,Math.hypot(ux+nx,uy+ny,uz+nz)):front
  }
  /** Shells follow `track` (one for both, or one per body) instead of drifting with the pair's centre of mass. */
  function add(hit:OrbitalImpact,a:T,b:T,strength:number,time=now,track?:DebrisTrack|readonly [DebrisTrack|undefined,DebrisTrack|undefined]) {
    if(hit.kind!=='shatter'||!(strength>0&&Number.isFinite(strength))||!Number.isFinite(time))return
    const power=unit(strength),pair=[a,b].map((source,index)=>({...source,...hit.incoming?.[index]}) as T)
    const separation=fragmentSeparation(hit.fragments)
    // Pair centre-of-mass velocity from the bodies' own masses. Without both masses each shell keeps its own velocity.
    const drift=impactDrift(pair[0],pair[1])
    const velocity=(p:T):Point=>drift??{x:p.vx??0,y:p.vy??0,z:p.vz??0}
    const made:(Shell|undefined)[]=[]
    for(const body of pair){
      const life=fractureLife(body.radius,hit.normalSpeed,separation,hit.speed)
      if(!(life>0)){made.push(undefined);continue}
      if(shells.length>=12)shells.shift()
      const shell:Shell={body,start:{x:body.x,y:body.y,z:body.z??0},velocity:velocity(body),born:time,life,ends:1,
        normal:{x:hit.x-body.x,y:hit.y-body.y,z:(hit.z??0)-(body.z??0)}}
      follow(shell,Array.isArray(track)?(track as readonly [DebrisTrack|undefined,DebrisTrack|undefined])[pair.indexOf(body)]:track as DebrisTrack|undefined)
      shells.push(shell);made.push(shell)
    }
    const from={x:hit.x,y:hit.y,z:hit.z}
    const cool=Math.max(...made.map(s=>s?.life??0),0)
    // The parent is the one that supplied most of the fragment's mass, from the same model a host uses for material.
    const origin=impactOrigins(hit.fragments,pair[0],pair[1]).fragments
    hit.fragments.forEach((f,k)=>{
      const shell=made[origin[k].source]??made[1-origin[k].source]
      const chord=shell?chordOf(shell,f):0
      record(f,{born:time,cool,power,from,shell,chord})
    })
  }
  /** A breakup without a contact point, such as a tidal disruption: the shell opens from both ends of `axis` over
   * `life` seconds and follows `follow` when given. Returns false when nothing was added. */
  function tear(body:T,axis:readonly [number,number,number],strength:number,o:TearOptions={}) {
    const time=o.time??now
    const life=o.life??fractureLife(body.radius,o.speed??0,0)
    const n=Math.hypot(axis[0],axis[1],axis[2])
    if(!(strength>0&&Number.isFinite(strength)&&life>0&&Number.isFinite(life)&&n>0&&Number.isFinite(n)&&Number.isFinite(time)&&body.radius>0))return false
    if(shells.length>=12)shells.shift()
    const shell:Shell={body:{...body},start:{x:body.x,y:body.y,z:body.z??0},velocity:{x:finite(body.vx??0),y:finite(body.vy??0),z:finite(body.vz??0)},
      born:time,life,ends:2,normal:{x:axis[0]*body.radius/n,y:axis[1]*body.radius/n,z:axis[2]*body.radius/n}}
    follow(shell,o.follow)
    shells.push(shell)
    const power=unit(strength),from={x:body.x,y:body.y,z:body.z}
    for(const f of o.fragments??[])record(f,{born:time,cool:life,power,from,shell,chord:chordOf(shell,f)})
    return true
  }
  function expire(){
    for(let i=shells.length-1;i>=0;i--){
      const age=now-shells[i].born
      if(age<0||age>=shells[i].life)shells.splice(i,1)
    }
    for(const [id,h] of hot){
      const age=now-h.born
      // With a cooling curve the glow ends at floorK after the reveal; otherwise at 6.5 times the e-folding time.
      if(age<0||(h.curve?now-revealOf(h)>=h.end!:!(h.cool>0)||age>=6.5*h.cool))hot.delete(id)
    }
  }
  /** Advance the physical clock by simulated seconds. */
  function advance(dt:number){
    if(!(dt>0&&Number.isFinite(dt)))return
    now+=dt;expire()
  }
  /** Follow the simulation clock. A clock that moves back before a contact removes that contact's records. */
  function sync(time:number){
    if(!Number.isFinite(time)||time===now)return
    now=time;expire()
  }
  function progress(s:Shell){return Math.max(0,now-s.born)/s.life}
  function draw(projectVector:(v:Point)=>Point,visit:(pose:FracturePose<T>)=>void) {
    for(const s of shells) {
      const p=projectVector(s.normal),len=Math.hypot(p.x,p.y,p.z??0)
      const body={...s.body,...place(s)}
      const fracture:FracturePose<T>['fracture']={direction:len?[p.x/len,-p.y/len,(p.z??0)/len]:[1,0,0],progress:Math.max(1e-3,progress(s))}
      if(s.ends===2)fracture.ends=2
      visit({body,opacity:1,fracture})
    }
  }
  function fragment(id:number):HotFragment|undefined{
    const h=hot.get(id)
    if(!h)return
    const age=Math.max(0,now-h.born)
    const open=h.shell?progress(h.shell)*FRACTURE_FRONT-h.chord:Infinity
    const revealAt=revealOf(h),opacity=ease((open-REVEAL)/REVEAL_WIDTH)
    if(h.curve){
      const surfaceK=h.curve.at(Math.max(0,now-revealAt)*unitSeconds).surfaceK
      return {opacity,heat:h.power*glowFraction(surfaceK,h.top!,floorK),from:h.from,revealAt,surfaceK}
    }
    return {opacity,heat:h.power*Math.exp(-age/h.cool),from:h.from,revealAt}
  }
  /**
   * The openings of the breaking shells as incandescent point lights (0.31, docs/sim-0310.md §7). The front exposes
   * chord c (in radii) at born + life·c/FRACTURE_FRONT; the material there was inside the body at `temperatureK` and
   * its surface cools by the crust balance of `exposedSurfaceK` (Carslaw & Jaeger 1959 §2.5) from that moment. The
   * opened cap (chord up to 2, or up to √2 from each end of a tear, where the two fronts meet) is cut into rings and
   * seen along its axis: the light has the cap's projected area, the mean red-primary Planck radiance over it, and its
   * centroid weighted by that radiance. One light per open end; none before the front starts or after the shell ends.
   */
  function fireballs(o:FireballOptions={}):DebrisFireball[]{
    const T0=o.temperatureK??cooling?.temperatureK??2000,material={...BASALT_COOLING,...(o.material??cooling?.material)}
    const perUnit=o.secondsPerUnit??unitSeconds,rings=o.rings??32
    if(!(T0>0&&Number.isFinite(T0)&&perUnit>0&&Number.isFinite(perUnit)&&Number.isSafeInteger(rings)&&rings>=1))throw new RangeError('fireballs needs a positive temperature, secondsPerUnit and ring count')
    const K=THERMAL_EXPONENTS[0],planck=(T:number)=>1/Math.expm1(Math.min(K/T,700))
    const out:DebrisFireball[]=[]
    for(const s of shells){
      const age=now-s.born
      if(!(age>0&&age<s.life))continue
      const R=s.body.radius,nl=Math.hypot(s.normal.x,s.normal.y,s.normal.z??0)
      if(!(R>0&&nl>0))continue
      const reach=s.ends===2?Math.SQRT2:2,chord=Math.min(age/s.life*FRACTURE_FRONT,reach)
      const centre=place(s),dc=chord/rings
      // Per ring: projected area along the axis dA cos θ = 2π R² c (1 − c²/2) dc, radiance at its exposure age.
      let area=0,projected=0,radiance=0,offset=0
      for(let k=0;k<rings;k++){
        const c=(k+.5)*dc,cos=1-c*c/2,dA=2*Math.PI*R*R*c*dc
        area+=dA
        if(!(cos>0))continue
        const exposed=s.born+s.life*c/FRACTURE_FRONT,T=exposedSurfaceK(T0,(now-exposed)*perUnit,material)
        const p=dA*cos,b=p*planck(T)
        projected+=p;radiance+=b;offset+=b*R*cos
      }
      if(!(projected>0&&radiance>0))continue
      const temperatureK=K/Math.log1p(projected/radiance),radius=Math.sqrt(projected/Math.PI),along=offset/radiance
      for(const end of (s.ends===2?[1,-1]:[1]) as (1|-1)[]){
        const ux=end*s.normal.x/nl,uy=end*s.normal.y/nl,uz=end*(s.normal.z??0)/nl
        out.push({id:s.body.id,end,x:centre.x+ux*along,y:centre.y+uy*along,z:(centre.z??0)+uz*along,radius,temperatureK,
          emissivity:material.emissivity,area,axis:[ux,uy,uz],chord})
      }
    }
    return out
  }
  return {add,tear,advance,sync,draw,fragment,fireballs,get time(){return now},get active(){return shells.length>0||hot.size>0},clear(){hot.clear();shells.length=0}}
}

/** Low-opacity single envelope. The local hot core and shock front are handled by the impact overlay. */
export function drawImpactLight(c:CanvasRenderingContext2D,frame:ImpactCamera,width:number,height:number) {
  if(!(frame.light>=.002&&width>0&&height>0)||![frame.lightX,frame.lightY,width,height].every(Number.isFinite))return
  c.save()
  try{
    const x=frame.lightX,y=frame.lightY,r=Math.hypot(width,height)*.48
    c.globalCompositeOperation='lighter'
    c.globalAlpha*=.14*unit(frame.light)
    c.translate(x,y)
    drawSpot(c,softSpot(c,[[0,[255,228,198],1],[.29,[209,144,91],.47],[1,[172,96,40],0]],r),r)
  }finally{c.restore()}
}

/** Backlit suspended fines on the impact side of a fragment. No atmosphere or rocket exhaust assumed.
 * The projected contact can be behind the camera. A missing projection suppresses the trail entirely. */
export function drawImpactEmbers(c:CanvasRenderingContext2D,p:Point,r:number,from:Point,h:HotFragment,cold:boolean) {
  if(!(h.opacity>0&&r>0&&h.heat>.002)||![r,p.x,p.y,from.x,from.y].every(Number.isFinite))return
  const length=Math.hypot(p.x-from.x,p.y-from.y)
  const size=Math.min(90,r), heat=unit(h.heat), reach=Math.min(2.9*size,122,length)*Math.sqrt(heat)
  if(reach<1.5||length<.5*r)return
  const count=Math.min(6,2+Math.floor(size/8))
  const alpha=c.globalAlpha*heat*unit(h.opacity)*(cold?.15:.25)
  c.save()
  try {
    c.translate(p.x,p.y)
    c.rotate(Math.atan2(p.y-from.y,p.x-from.x))
    c.globalCompositeOperation=cold?'source-over':'lighter'
    for(let i=0;i<count;i++){
      const f=i/(count-1), distance=Math.min(.69*r,.42*length)+f*reach
      const x=-distance,y=(.025+.29*f)*size*Math.sin(i*2.4+.17)
      const a=size*(.5+.34*f)
      const g=softSpot(c,cold?
        [[0,[182,203,207],1],[.42,[151,166,176],.45],[1,[135,151,162],0]]:
        [[0,heat>.45?[239,157,85]:[180,78,39],1],[.42,[197,103,51],.35],[1,[154,69,33],0]],a)
      c.globalAlpha=alpha*(1-.86*f)
      c.translate(x,y)
      drawSpot(c,g,a)
      c.translate(-x,-y)
    }
  }finally{c.restore()}
}
