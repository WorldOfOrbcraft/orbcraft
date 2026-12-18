import {expect,test} from 'bun:test'
import {createAdvectedForces,createForcePreview,createForceReplay,createForceTimeline,
  type AdvectedForces,type PlanetForceEvent} from '../../src/simulation/forces'

const event=(kind:PlanetForceEvent['kind'],lon:number):PlanetForceEvent=>
  ({kind,lon,lat:12,radiusDeg:18,strength:1.3,bearingDeg:40,spin:1})
const options={width:64,height:32,material:'ocean' as const}
/** A deterministic relief that differs from the solver default, standing in for a late measured bed. */
const relief=new Float32Array(64*32).map((_,i)=>((i*7919)%2000)-1200)
const planes=(f:AdvectedForces)=>[f.heightDelta,f.wave,f.water,f.heat,f.windEast,f.windNorth,f.shake].map(a=>Bun.hash(a))

/** Logged run: a stand-in solver driven by a schedule of commits, previews and steps. */
function drive(late:boolean,arrive=Infinity) {
  const tape:PlanetForceEvent[]=[]
  const early=createAdvectedForces(late?options:{...options,elevation:relief})
  let trial=createForcePreview(early)
  const log=createForceTimeline({capacity:256})
  let replay:ReturnType<typeof createForceReplay<PlanetForceEvent,AdvectedForces>>|undefined
  let live=early
  for(let i=0;i<60;i++){
    if(i===3||i===25){const e=event(i===3?'impact':'tsunami',30+i);tape.push(e);live.apply(e);log.mark(tape.length)}
    // A preview opens at 10, is replaced at 14 and cancelled at 18. A second opens at 30 and commits at 36.
    if(i===10){log.begin();trial.preview([event('heat',80)])}
    if(i===14){trial.preview([event('storm',90)]);log.rewind()}
    if(i===18){trial.cancel();log.end()}
    if(i===30){log.begin();trial.preview([event('quake',120)])}
    if(i===36){const e=[event('quake',120)];tape.push(...e);trial.commit(e);log.end(tape.length)}
    log.record(1/30)
    if(live.active)live.step(1/30)
    if(late&&i>=arrive){
      replay??=createForceReplay(createAdvectedForces({...options,elevation:relief}),log,tape)
      if(replay.advance(3)&&!log.open&&replay.applied===tape.length){live=replay.solver;trial=createForcePreview(live);late=false}
    }
  }
  return {live,log,replay}
}

test('a late solver re-integrates the log bit for bit, whatever the arrival frame',()=>{
  const first=drive(false).live
  for(const arrive of [0,12,33,40]){
    const {live}=drive(true,arrive)
    expect(planes(live)).toEqual(planes(first))
  }
})

test('rewind and cancel discard preview steps and marks; commit marks the baseline',()=>{
  const log=createForceTimeline({capacity:8})
  log.record(.1);log.mark(1)
  log.begin();log.record(.1);log.mark(2);log.record(.1)
  expect(log.stable).toBe(1)
  log.rewind()
  expect([log.length,log.marks.length]).toEqual([1,1])
  log.record(.1);log.end()
  expect([log.length,log.open]).toEqual([1,false])
  log.begin();log.record(.2);log.end(3)
  expect(log.marks.at(-1)).toEqual({at:1,count:3})
  expect(log.length).toBe(2)
  log.end(4) // no baseline: ignored
  expect(log.marks).toHaveLength(2)
})

test('overflow stops recording and marking, and a replay never claims the live state',()=>{
  const log=createForceTimeline({capacity:2})
  expect([log.record(.1),log.record(.1),log.record(.1)]).toEqual([true,true,false])
  expect(log.overflow).toBe(true)
  expect(log.mark(1)).toBe(false)
  const solver={active:true,steps:0,step(){this.steps++},apply(){}}
  expect(createForceReplay(solver,log,[]).advance(10)).toBe(false)
  expect(solver.steps).toBe(0)
  const marks=createForceTimeline({capacity:2})
  marks.mark(0);marks.mark(0)
  expect([marks.mark(0),marks.overflow]).toEqual([false,true])
})

test('a replay steps only while active, honours its budget and stays behind an open preview',()=>{
  const log=createForceTimeline({capacity:16})
  const applied:number[]=[]
  const solver={active:false,stepped:0,step(dt:number){this.stepped+=dt},apply(e:number){applied.push(e);this.active=true}}
  log.record(.5);log.mark(1);log.record(.25);log.record(.25)
  log.begin();log.record(1)
  const replay=createForceReplay(solver,log,[7,8])
  expect(replay.advance(1)).toBe(false)
  expect([replay.position,solver.stepped,replay.seconds]).toEqual([1,0,0])
  expect(replay.advance(10)).toBe(false)
  expect([replay.position,applied,replay.seconds]).toEqual([3,[7],.5])
  log.end();
  expect(replay.advance(10)).toBe(true)
  log.mark(2)
  expect(replay.advance(1)).toBe(true)
  expect(applied).toEqual([7,8])
})

test('invalid input is rejected',()=>{
  expect(()=>createForceTimeline({capacity:0})).toThrow(RangeError)
  const log=createForceTimeline({capacity:4})
  expect(()=>log.record(NaN)).toThrow(RangeError)
  expect(()=>log.record(-1)).toThrow(RangeError)
  expect(()=>log.mark(-1)).toThrow(RangeError)
  log.mark(3)
  expect(()=>createForceReplay({active:true,step(){},apply(){}},log,[1]).advance(1)).toThrow(RangeError)
  expect(log.bytes).toBe(4*8+16)
})

test('a zero-step preview never exposes a provisional mark, even if it shares the last committed tick',()=>{
  const log=createForceTimeline({capacity:8})
  const seen:number[]=[]
  const solver={active:true,step(){},apply(e:number){seen.push(e)}}
  const replay=createForceReplay(solver,log,[1,2,3])
  log.mark(1)
  expect(replay.advance(1)).toBe(true)
  log.begin()
  log.mark(2)
  expect(replay.advance(1)).toBe(false)
  expect(seen).toEqual([1])
  log.end()
  expect(replay.advance(1)).toBe(true)
  expect(log.marks).toEqual([{at:0,count:1}])
  log.begin();log.mark(2);log.record(.5);log.begin();log.mark(3)
  expect(()=>log.end(-1)).toThrow(RangeError)
  expect(()=>log.end(0)).toThrow(RangeError)
  expect(log.open).toBe(true)
  log.end(2)
  expect(log.marks).toEqual([{at:0,count:1},{at:0,count:2}])
  expect(replay.advance(1)).toBe(true)
  expect(seen).toEqual([1,2])
  expect(()=>log.mark(1)).toThrow(RangeError)
})

test('a short tape or invalid budget cannot silently advance the replay cursor',()=>{
  const log=createForceTimeline({capacity:4})
  log.mark(2);log.record(.125)
  const tape=[7], seen:number[]=[]
  const solver={active:true,step(){},apply(e:number){seen.push(e)}}
  const replay=createForceReplay(solver,log,tape)
  for(const budget of [-1,NaN,.01])expect(()=>replay.advance(budget)).toThrow(RangeError)
  expect(()=>replay.advance(1)).toThrow(RangeError)
  expect(()=>replay.advance(1)).toThrow(RangeError)
  expect([replay.position,replay.applied,seen]).toEqual([0,0,[]])
  tape.push(9)
  expect(replay.advance(Infinity)).toBe(true)
  expect([replay.position,replay.applied,seen]).toEqual([1,2,[7,9]])
})

test('replaying a display clock skips quiet intervals and resumes on the next marked event',()=>{
  const log=createForceTimeline({capacity:8})
  log.mark(1); log.record(.25); log.record(.125)
  log.mark(2); log.record(.5); log.record(1)
  const make=()=>({active:true, changing:false, value:0,
    apply(value:number){this.value+=value;this.changing=true},
    step(dt:number){this.value*=1+dt;this.changing=false}})
  for(const budget of [1,4,Infinity]){
    const r=createForceReplay(make(),log,[4,3],{activity:f=>f.changing})
    for(let i=0;i<log.length;i++)if(r.advance(budget))break
    expect([r.solver.value,r.seconds,r.position,r.applied]).toEqual([12,.75,4,2])
    expect(r.solver.active).toBe(true)
  }
  const continuous=createForceReplay(make(),log,[4,3])
  expect(continuous.advance(Infinity)).toBe(true)
  expect(continuous.seconds).toBe(1.875)
  expect(continuous.solver.value).toBe(25.875)
})
