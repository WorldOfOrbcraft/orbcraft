import {expect,test} from 'bun:test'
import {createAdvectedForces,createForceHistory,createForceTimeline,type AdvectedForces,type ForceHistoryOptions,
  type PlanetForceEvent} from '../../src/simulation/forces'

const W=64,H=32,DT=1/30
/** A deterministic relief standing in for the measured bed; the provisional solver has none. */
const relief=new Float32Array(W*H).map((_,i)=>((i*7919)%2000)-1200)
const relief2=new Float32Array(W*H).map((_,i)=>((i*104729)%3000)-2000)
const make=(bed:Float32Array|undefined)=>createAdvectedForces({material:'ocean',width:W,height:H,...(bed?{elevation:bed}:{})})
const planes=(f:AdvectedForces)=>[f.heightDelta,f.wave,f.water,f.heat,f.windEast,f.windNorth,f.shake,f.transport.east,f.transport.north].map(a=>Bun.hash(a))
const ev=(kind:PlanetForceEvent['kind'],lon:number):PlanetForceEvent=>({kind,lon,lat:10,radiusDeg:14,strength:1.2,bearingDeg:60,spin:1})
/** Strokes by frame: a tsunami at 0, a storm at 12, two impacts at 30. */
const SCRIPT:[number,PlanetForceEvent[]][]=[[0,[ev('tsunami',20)]],[12,[ev('storm',-60)]],[30,[ev('impact',120),ev('impact',125)]]]

/** Fake clocks: `fast` never spends a budget (every replay finishes in the call that runs it), `slow` spends it on
 * every reading (the least work per call, and a step-cost estimate far above any sync threshold). */
const clocks={
  fast:()=>()=>0,
  slow:()=>{let t=0;return()=>(t+=1000)},
  jitter:()=>{let t=0,s=7;return()=>{s=(s*1103515245+12345)%2147483648;return t+=s%5===0?400:s%11*.9}},
}
type Clock=keyof typeof clocks
type Extra=Partial<ForceHistoryOptions<PlanetForceEvent,Float32Array,AdvectedForces>>
function history(extra:Extra={},clock:Clock='fast'){
  return createForceHistory<PlanetForceEvent,Float32Array,AdvectedForces>({create:make,now:clocks[clock](),...extra})
}
/** The same strokes on a solver that had the bed from the start; `skip` leaves strokes out. */
function reference(frames:number,skip=new Set<number>()){
  const f=make(relief)
  for(let i=0;i<frames;i++){
    SCRIPT.forEach(([at,events],k)=>{if(at===i&&!skip.has(k))for(const e of events)f.apply(e)})
    if(f.active)f.step(DT)
  }
  return f
}
function drive(h:ReturnType<typeof history>,from:number,to:number,arrive=-1){
  for(let i=from;i<to;i++){
    if(i===arrive)h.rebase(relief)
    for(const [at,events] of SCRIPT)if(at===i){h.begin();for(const e of events)expect(h.add(e)).toBeTrue()}
    h.step(DT)
  }
}

test('a late bed re-integrates every stroke at its own moment, bit for bit, while the shown field keeps moving',()=>{
  const want=planes(reference(120))
  for(const clock of ['slow','jitter'] as const)for(const arrive of [5,20,31,50]){
    const h=history({},clock)
    drive(h,0,arrive+1,arrive)
    expect(h.stats().replay).toBe('rebase')
    expect(h.field.width).toBe(W)
    drive(h,arrive+1,120)
    expect(h.stats().replay).toBeFalse()
    expect(planes(h.field)).toEqual(want)
    expect(h.stats()).toMatchObject({restarts:0,refused:0})
  }
})

test('without steps the late bed applies at once',()=>{
  const h=history()
  h.add(ev('uplift',40))
  expect(h.rebase(relief)).toBeTrue()
  expect(h.stats().replay).toBeFalse()
  expect(h.field.sample(40,10)!.heightDelta).toBeGreaterThan(0)
})

test('undo returns to the moment the last stroke began and goes on from there',()=>{
  const h=history()
  h.rebase(relief)
  drive(h,0,40)
  expect(h.undo()).toBeTrue()
  expect(h.count).toBe(2)
  expect(h.stats().replay).toBeFalse()
  expect(planes(h.field)).toEqual(planes(reference(30,new Set([2]))))
  drive(h,40,55)
  // The log was cut at frame 30: 15 more steps of the two remaining strokes.
  expect(planes(h.field)).toEqual(planes(reference(45,new Set([2]))))
  h.undo()
  expect(planes(h.field)).toEqual(planes(reference(12,new Set([1,2]))))
})

test('a deep undo without a snapshot never restarts, however slow the machine: the field holds still and time goes on',()=>{
  for(const clock of ['fast','slow','jitter'] as const){
    const h=history({checkpoints:0},clock)
    h.rebase(relief)
    drive(h,0,40)
    const before=planes(h.field),shown=h.field
    h.undo()
    let k=0
    if(clock==='slow'){
      expect(h.stats().replay).toBe('undo')
      expect(h.active).toBeTrue()
      expect(h.field).toBe(shown)
      h.step(DT);k++
      expect(planes(h.field)).toEqual(before)
    }
    while(h.stats().replay){h.step(DT);k++}
    // Undo went back to frame 30; the k steps offered since are part of the timeline.
    expect(planes(h.field)).toEqual(planes(reference(30+k,new Set([2]))))
    expect(h.stats()).toMatchObject({restarts:0,refused:0,steps:30+k})
  }
})

test('a paused host finishes an undo replay with work: no time passes',()=>{
  const h=history({checkpoints:0},'slow')
  h.rebase(relief)
  drive(h,0,40)
  h.undo()
  expect(h.busy).toBeTrue()
  while(h.busy)h.work()
  expect(planes(h.field)).toEqual(planes(reference(30,new Set([2]))))
  expect(h.stats().steps).toBe(30)
})

test('a stroke added during an undo replay lands at the undone moment plus the time since',()=>{
  const heat=ev('heat',-120)
  const run=(clock:Clock)=>{
    const h=history({checkpoints:0},clock)
    h.rebase(relief)
    drive(h,0,40)
    h.undo()
    h.step(DT);h.step(DT)
    h.begin();h.add(heat)
    for(let i=0;i<6;i++)h.step(DT)
    while(h.busy)h.work()
    return h
  }
  const r=reference(32,new Set([2]));r.apply(heat)
  for(let i=0;i<6;i++)if(r.active)r.step(DT)
  for(const clock of ['fast','slow','jitter'] as const){
    const h=run(clock)
    expect(planes(h.field)).toEqual(planes(r))
    expect(h.count).toBe(3)
  }
})

test('undo and a repeated bed during the catch-up keep the result exact',()=>{
  for(const clock of ['slow','jitter'] as const){
    const h=history({},clock)
    drive(h,0,36,20)
    expect(h.stats().replay).toBe('rebase')
    h.undo()
    h.rebase(relief)
    drive(h,36,90)
    while(h.busy)h.work()
    // Undo went back to frame 30 and the clock continued from there: 54 more frames.
    expect(planes(h.field)).toEqual(planes(reference(84,new Set([2]))))
  }
})

test('undo to empty and clear are still at once, even with a replay pending',()=>{
  for(const end of ['undo','clear'] as const){
    const h=history({checkpoints:0},'slow')
    drive(h,0,14,10)
    expect(h.stats().replay).toBe('rebase')
    if(end==='undo'){h.undo();h.undo()}else h.clear()
    expect(h.active).toBeFalse()
    expect(h.count).toBe(0)
    expect(h.stats()).toMatchObject({replay:false,steps:0,checkpoints:0,bedPending:false})
    const f=h.field
    for(const a of [f.heightDelta,f.wave,f.heat,f.windEast,f.shake,f.transport.east])expect(a.every(x=>x===0)).toBeTrue()
    expect(f.width).toBe(W)
    expect(f.sample(0,0)!.elevationM).not.toBe(0)
  }
})

test('snapshots stay bounded and the log reports its size',()=>{
  const h=history({checkpoints:2})
  h.rebase(relief)
  for(let i=0;i<6;i++){h.begin();h.add(ev('heat',i*30));h.step(DT);h.step(DT)}
  const s=h.stats()
  expect(s.checkpoints).toBe(2)
  expect(s.steps).toBe(12)
  expect(s.logBytes).toBe(s.capacity*8+6*16)
})

test('an overflowing log keeps running and reports it; the bed waits instead of replaying every event at once',()=>{
  const h=history({capacity:8,checkpoints:1})
  drive(h,0,14)
  expect(h.stats().overflow).toBeTrue()
  const shown=h.field
  expect(h.rebase(relief)).toBeFalse()
  expect(h.field).toBe(shown)
  expect(h.stats()).toMatchObject({replay:false,restarts:0,refused:1,lastRefusal:'overflow',bedPending:true})
  // Still interactive: a new stroke, and its snapshot undoes it exactly.
  h.begin();h.add(ev('uplift',70))
  h.step(DT)
  expect(h.undo()).toBeTrue()
  expect(h.field.sample(70,10)!.heightDelta).toBe(0)
  expect(h.count).toBe(2)
  // The storm began after the overflow and has no snapshot left: refused, nothing changes.
  const before=planes(h.field)
  expect(h.undo()).toBeFalse()
  expect(h.count).toBe(2)
  expect(planes(h.field)).toEqual(before)
  // The host can still ask for the old fallback explicitly.
  h.restart()
  expect(h.stats()).toMatchObject({restarts:1,bedPending:false,overflow:false})
  expect(h.field.sample(20,10)!.elevationM).not.toBe(make(undefined).sample(20,10)!.elevationM)
})

test('undoing a stroke that began before the overflow cuts the log back and retries the waiting bed',()=>{
  const h=history({capacity:20,checkpoints:0})
  drive(h,0,40)
  expect(h.stats().overflow).toBeTrue()
  expect(h.rebase(relief)).toBeFalse()
  // The impacts began at step 30 > capacity: refused. Clearing them needs the host.
  expect(h.undo()).toBeFalse()
  const g=history({capacity:20,checkpoints:0})
  drive(g,0,18)
  expect(g.stats().overflow).toBeFalse()
  for(let i=18;i<40;i++)g.step(DT)
  expect(g.stats().overflow).toBeTrue()
  g.rebase(relief)
  expect(g.stats().bedPending).toBeTrue()
  // The storm began at step 12: the log is cut there, no longer overflows, and the bed replays.
  expect(g.undo()).toBeTrue()
  while(g.busy)g.work()
  expect(g.stats()).toMatchObject({overflow:false,bedPending:false,restarts:0})
  expect(planes(g.field)).toEqual(planes(reference(12,new Set([1,2]))))
})

test('step budgets refuse the same operations whatever the clock, and keep the field usable',()=>{
  for(const clock of ['fast','slow'] as const){
    const h=history({checkpoints:0,maxUndoReplaySteps:20,maxRebaseReplaySteps:25},clock)
    drive(h,0,40)
    expect(h.rebase(relief)).toBeFalse()
    expect(h.stats()).toMatchObject({lastRefusal:'budget',bedPending:true})
    expect(h.undo()).toBeFalse()
    expect(h.count).toBe(3)
    expect(h.active).toBeTrue()
    h.step(DT)
    expect(h.stats().steps).toBe(41)
  }
  const h=history({checkpoints:0,maxUndoReplaySteps:20},'slow')
  h.rebase(relief);drive(h,0,40)
  expect(h.undo()).toBeFalse()
  h.restart()
  expect(h.undo()).toBeTrue()
  expect(h.count).toBe(2)
})

test('the per-stroke, stroke and event limits hold',()=>{
  const h=history({strokes:2,perStroke:2,events:3})
  expect([h.add(ev('heat',0)),h.add(ev('heat',1)),h.add(ev('heat',2))]).toEqual([true,true,false])
  h.begin();expect(h.add(ev('heat',3))).toBeTrue()
  h.begin();expect(h.add(ev('heat',4))).toBeFalse()
  expect(h.events).toBe(3)
})

test('a truncated timeline keeps the marks up to the cut and stops overflowing',()=>{
  const log=createForceTimeline({capacity:4})
  log.mark(1);log.record(.1);log.mark(2);log.mark(3);log.record(.2);log.record(.3);log.record(.4)
  expect(log.record(.5)).toBeFalse()
  expect(log.overflow).toBeTrue()
  log.truncate(1,2)
  expect([log.length,log.overflow,log.marks.map(m=>[m.at,m.count])]).toEqual([1,false,[[0,1],[1,2]]])
  expect(()=>log.truncate(2,0)).toThrow(RangeError)
  log.begin()
  expect(()=>log.truncate(0,0)).toThrow(RangeError)
})

/** A one-number solver whose bed is its damping per step: the provisional one (no bed) comes to rest quickly. */
function toy(damp:number|undefined){
  let x=0,v=0
  const d=damp??.5
  return{get active(){return Math.abs(v)>1e-4},get x(){return x},apply(e:{kick:number}){v+=e.kick},
    step(dt:number){x+=v*dt;v*=1-d},reset(){x=v=0},checkpoint(){const a=x,b=v;return()=>{x=a;v=b}}}
}

test('a resting provisional solver does not hold back the time of the measured one during the catch-up',()=>{
  const run=(clock:Clock)=>{
    const h=createForceHistory<{kick:number},number,ReturnType<typeof toy>>({create:toy,now:clocks[clock](),catchUpSteps:2})
    h.add({kick:1})
    let offered=0
    for(let i=0;i<30;i++)if(h.active){h.step(DT);offered++}
    expect(h.field.active).toBeFalse()
    h.rebase(.01)
    for(let i=0;i<50;i++)if(h.active)h.step(DT)
    while(h.busy)h.work()
    return{x:h.field.x,offered,steps:h.stats().steps}
  }
  const fast=run('fast'),slow=run('slow')
  // The measured solver took the provisional's recorded steps, then every step offered after the bed arrived.
  const m=toy(.01);m.apply({kick:1})
  for(let i=0;i<fast.offered+50;i++)if(m.active)m.step(DT)
  expect(slow).toEqual(fast)
  expect(fast.x).toBe(m.x)
  expect(fast.steps).toBe(fast.offered+50)
})
