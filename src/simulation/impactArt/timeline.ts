import {planImpact, type ImpactPlan, type ImpactVisual} from './plan'

export interface ImpactTiming {
  /** Contact on the absolute simulation clock, in the same units as drawAt(). */
  time: number
  /** Simulation time corresponding to one unit of the analytic particle plan. Defaults to one. */
  duration?: number
  /** Bulk velocity at contact, in world length per unit simulation time. */
  drift?: {x:number, y:number, z?:number}
}

type PlacedPlan = ImpactPlan & {
  born:number; duration:number; x0:number; y0:number; z0?:number; dx:number; dy:number; dz:number
  load:number
}

/** Timed contact plans are independent of painting. Advancing to the same instant
 * never integrates a velocity twice. Hosts replay the contacts on a backward seek. */
export function createImpactTimeline(capacity:number) {
  const live:PlacedPlan[]=[]
  let now=0
  // A short contact may expire between paints. Retain just its exposure, never its particle arrays.
  let last:{born:number;load:number}|undefined
  function clear() {live.length=0;now=0;last=undefined}
  function add(event:ImpactVisual, timing?:ImpactTiming) {
    if(!event||!(event.radius>0&&event.speed>=0)||![event.x,event.y,event.vx,event.vy,event.radius,event.speed,event.seed].every(Number.isFinite))return
    const born=timing?.time??now, duration=timing?.duration??1
    const {x:dx=0,y:dy=0,z:dz=0}=timing?.drift??{}
    if(!(duration>0)||![born,duration,dx,dy,dz].every(Number.isFinite))return
    const plan=planImpact(event)
    // Attenuate clusters at the actual contact times, including several hits in one simulation step.
    const recent=last?last.load*Math.exp(-Math.max(0,born-last.born)/.45):0
    plan.glare=1/(1+1.6*recent)
    const load=recent+plan.severity*(plan.mats[0].flash+plan.mats[1].flash)/2
    last={born,load}
    if(live.length>=capacity)live.shift()
    live.push(Object.assign(plan,{born,duration,x0:plan.x,y0:plan.y,z0:plan.z,dx,dy,dz,load}))
  }
  function sync(time:number) {
    if(!Number.isFinite(time))return
    const backwards=time<now
    now=time
    for(let i=live.length-1;i>=0;i--){
      const p=live[i], elapsed=time-p.born
      if((backwards&&elapsed<0)||elapsed>=p.life*p.duration){live.splice(i,1);continue}
      p.age=elapsed/p.duration
      p.x=p.x0+elapsed*p.dx
      p.y=p.y0+elapsed*p.dy
      if(p.z0!==undefined||p.dz!==0)p.z=(p.z0??0)+elapsed*p.dz
    }
    if(backwards&&last&&last.born>time) {
      const previous=live[live.length-1]
      last=previous?{born:previous.born,load:previous.load}:undefined
    }
  }
  function advance(dt:number){sync(now+(Number.isFinite(dt)&&dt>0?dt:0))}
  return {live,clear,add,sync,advance}
}
