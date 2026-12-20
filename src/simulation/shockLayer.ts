import {createShockField,shockElongation} from './shockField'
import type {OrbitalImpact} from './collisions'

type Point={x:number,y:number,z?:number}
// `dir` is the downrange direction (unit, world axes) and `obliquity` how far the approach is from head-on, 0..1.
type Front={centre:Point,velocity:Point,start:number,radius:number,life:number,power:number,expansion:number,dir?:Point,obliquity:number}
const CAP=4
const SAME_TIME=.05
const SAME_PLACE=.5
const MAX_STRETCH=shockElongation(1)

/** Light left in a front at `time`: its power while it is still to come, falling to zero at the end of its run. */
const residual=(f:Front,time:number)=>f.power*(1-Math.min(1,Math.max(0,(time-f.start)/f.life)))**1.2

export function shockLayer(){
  const fronts:Front[]=[]
  let field:ReturnType<typeof createShockField>|undefined
  let clock=-Infinity
  function add(hit:OrbitalImpact,start:number,radius:number,power:number,expansion:number){
    if(!(power>0)||!hit.incoming)return
    const [a,b]=hit.incoming
    const share=b.mass/(a.mass+b.mass)
    const velocity={x:a.vx+(b.vx-a.vx)*share,y:a.vy+(b.vy-a.vy)*share,
      z:(a.vz??0)+((b.vz??0)-(a.vz??0))*share}
    // Downrange is where the lighter body goes, seen from the heavier one; the slant is the angle between that motion and the line of centres.
    const rel={x:b.vx-a.vx,y:b.vy-a.vy,z:(b.vz??0)-(a.vz??0)},speed=Math.hypot(rel.x,rel.y,rel.z)
    const sign=a.mass<b.mass?-1:1
    const dir=speed>1e-12?{x:sign*rel.x/speed,y:sign*rel.y/speed,z:sign*rel.z/speed}:undefined
    const cosine=hit.speed>1e-12?Math.min(1,Math.max(0,hit.normalSpeed/hit.speed)):1
    const front:Front={centre:{x:hit.x,y:hit.y,z:hit.z},velocity,start,radius,power:Math.min(1,power),
      life:Math.min(1.5,Math.max(.12,2*radius/Math.max(hit.normalSpeed,1e-9))),expansion,dir,obliquity:1-cosine}
    // The same contact fed again (a replay) refreshes its front; a cascade of contacts in one place and moment lights one
    // front together. Neither takes a second slot.
    for(const f of fronts){
      const gap=Math.hypot(f.centre.x-front.centre.x,f.centre.y-front.centre.y,(f.centre.z??0)-(front.centre.z??0))
      if(Math.abs(f.start-start)>SAME_TIME*Math.max(f.life,front.life)||gap>SAME_PLACE*Math.max(f.radius,radius))continue
      const again=Math.abs(f.start-start)<1e-9&&gap<=1e-9*Math.max(f.radius,radius,1)
      const stronger=front.power>f.power
      const power=again?Math.max(f.power,front.power):1-(1-f.power)*(1-front.power)
      Object.assign(f,stronger?front:{},{power,radius:Math.max(f.radius,radius),expansion:Math.max(f.expansion,expansion),
        life:Math.max(f.life,front.life),start:Math.min(f.start,start)})
      return
    }
    // A full layer gives up the front with the least light left, not simply the oldest.
    if(fronts.length>=CAP){
      const now=Math.max(clock,start)
      let weakest=0
      for(let i=1;i<fronts.length;i++)if(residual(fronts[i],now)<residual(fronts[weakest],now))weakest=i
      fronts.splice(weakest,1)
    }
    fronts.push(front)
  }
  function draw(ctx:CanvasRenderingContext2D,time:number,screen:(p:Point)=>Point,scale:(p:Point)=>number,
    viewport:Pick<HTMLCanvasElement,'width'|'height'>=ctx.canvas){
    clock=time
    for(let i=fronts.length-1;i>=0;i--){
      const f=fronts[i],dt=time-f.start,age=dt/f.life
      // Finished and not yet begun fronts are skipped, not dropped: a replay that rewinds the clock finds them again.
      if(age>=1||age<0)continue
      const q={x:f.centre.x+f.velocity.x*dt,y:f.centre.y+f.velocity.y*dt,z:(f.centre.z??0)+(f.velocity.z??0)*dt}
      const p=screen(q),k=scale(q),r=f.radius*k*(.9+f.expansion)
      const reach=r*MAX_STRETCH
      if(!(r>1)||!Number.isFinite(r+p.x+p.y)||p.x+reach<0||p.y+reach<0||p.x-reach>viewport.width||p.y-reach>viewport.height)continue
      // The heading is read off the screen: where a short step downrange lands. A direction along the line of sight
      // collapses to a point, so it neither turns nor stretches the front.
      let heading:number|undefined,obliquity=0
      if(f.dir){
        const eps=f.radius*.25,t=screen({x:q.x+f.dir.x*eps,y:q.y+f.dir.y*eps,z:(q.z??0)+(f.dir.z??0)*eps})
        const dx=t.x-p.x,dy=t.y-p.y,length=Math.hypot(dx,dy),flat=eps*k>0?Math.min(1,length/(eps*k)):0
        if(length>1e-6&&Number.isFinite(length)&&flat>.05){heading=Math.atan2(dy,dx);obliquity=f.obliquity*flat}
      }
      field??=createShockField()
      field.draw(ctx,p.x,p.y,r,age,f.power,heading===undefined?undefined:{heading,obliquity})
      // The backend is written to the canvas only when it changes, and only where a canvas has a dataset (not an offscreen one).
      const set=(ctx.canvas as HTMLCanvasElement).dataset
      if(set&&set.shockBackend!==field.backend)set.shockBackend=field.backend
    }
  }
  return {add,draw,clear:()=>{fronts.length=0},active:()=>fronts.length,
    dispose:()=>{fronts.length=0;field?.dispose();field=undefined}}
}
