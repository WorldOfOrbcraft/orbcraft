import {expect,test} from 'bun:test'
import {createAdvectedForces,createForceHistory,type AdvectedForces,type PlanetForceEvent} from '../../src/simulation/forces'

// Same operations, same result: random gesture sessions (strokes, undo bursts, clear, late beds, paused-host work)
// run under a fast, a slow and a jittery clock, and against a logical model without any replay.
const W=48,H=24,DT=1/30
const beds=[
  new Float32Array(W*H).map((_,i)=>((i*7919)%2000)-1200),
  new Float32Array(W*H).map((_,i)=>((i*104729)%3000)-2000),
]
const make=(bed:Float32Array|undefined)=>createAdvectedForces({material:'ocean',width:W,height:H,...(bed?{elevation:bed}:{})})
const planes=(f:AdvectedForces)=>[f.heightDelta,f.wave,f.water,f.heat,f.windEast,f.windNorth,f.shake,f.transport.east,f.transport.north].map(a=>Bun.hash(a))
const KINDS:PlanetForceEvent['kind'][]=['tsunami','storm','impact','heat','uplift','quake','volcano','cool']
const clocks={
  fast:()=>()=>0,
  slow:()=>{let t=0;return()=>(t+=1000)},
  jitter:()=>{let t=0,s=11;return()=>{s=(s*1103515245+12345)%2147483648;return t+=s%7===0?300:s%13*.7}},
}

function rng(seed:number){let s=seed>>>0||1;return()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296}}
type Op={kind:'stroke',events:PlanetForceEvent[]}|{kind:'undo'|'clear'|'work'|'bed'}
function session(seed:number,frames:number){
  const r=rng(seed),ops:Op[][]=[]
  const arrive=[2+Math.floor(r()*40),60+Math.floor(r()*50)]
  let strokes=0
  for(let i=0;i<frames;i++){
    const at:Op[]=[]
    if(arrive.includes(i))at.push({kind:'bed'})
    const x=r()
    if(x<.13){
      const n=1+Math.floor(r()*2)
      at.push({kind:'stroke',events:Array.from({length:n},()=>({kind:KINDS[Math.floor(r()*KINDS.length)],lon:-170+r()*340,
        lat:-60+r()*120,radiusDeg:6+r()*14,strength:.4+r()*1.2,bearingDeg:r()*360,spin:r()<.5?1:-1}))});strokes++
    }else if(x<.2&&strokes){const k=1+Math.floor(r()*3);for(let j=0;j<k;j++)at.push({kind:'undo'});strokes=Math.max(0,strokes-k)}
    else if(x<.205){at.push({kind:'clear'});strokes=0}
    else if(x<.26)at.push({kind:'work'})
    ops.push(at)
  }
  return ops
}

/** The meaning of the operations, with a snapshot per stroke and one solver per bed. A later bed's solver steps only
 * where every earlier one stepped (a replay only sees the steps its predecessor took). */
function model(){
  const solvers=[make(undefined),...beds.map(make)]
  const snaps:(()=>void)[][]=[]
  let cur=0
  const clear=()=>{for(const s of solvers)s.reset();snaps.length=0}
  return{
    get field(){return solvers[cur]},
    get count(){return snaps.length},
    bed(){cur++},
    stroke(events:PlanetForceEvent[]){snaps.push(solvers.map(s=>s.checkpoint()));for(const e of events)for(const s of solvers)s.apply(e)},
    step(dt:number){for(let k=cur;k<solvers.length;k++){if(!solvers[k].active)break;solvers[k].step(dt)}},
    undo(){if(snaps.length<=1){clear();return}for(const back of snaps.pop()!)back()},
    clear,
  }
}

function play(ops:Op[][],clock:keyof typeof clocks,checkpoints:number,activity?:(s:AdvectedForces)=>boolean){
  const h=createForceHistory<PlanetForceEvent,Float32Array,AdvectedForces>({create:make,now:clocks[clock](),checkpoints,...(activity?{activity}:{})})
  let b=0,maxPending=0,maxBytes=0
  for(const at of ops){
    for(const op of at){
      if(op.kind==='bed')h.rebase(beds[b++])
      else if(op.kind==='stroke'){h.begin();for(const e of op.events)h.add(e)}
      else if(op.kind==='undo')h.undo()
      else if(op.kind==='clear')h.clear()
      else h.work()
    }
    if(h.active)h.step(DT)
    const s=h.stats();maxPending=Math.max(maxPending,s.pending);maxBytes=Math.max(maxBytes,s.logBytes)
  }
  while(h.busy)h.work()
  return{h,maxPending,maxBytes}
}

test('random sessions give the same state on fast, slow and jittery clocks, equal to the logical model',()=>{
  const pending={fast:0,slow:0,jitter:0}
  for(const checkpoints of [2,0])for(const seed of [1,2,3,5,8,13]){
    const ops=session(seed,150)
    const m=model()
    for(const at of ops){
      for(const op of at){
        if(op.kind==='bed')m.bed()
        else if(op.kind==='stroke')m.stroke(op.events)
        else if(op.kind==='undo'){if(m.count)m.undo()}
        else if(op.kind==='clear')m.clear()
      }
      m.step(DT)
    }
    const want=planes(m.field)
    const runs=(['fast','slow','jitter'] as const).map(c=>play(ops,c,checkpoints))
    for(const {h} of runs){
      expect(h.count).toBe(m.count)
      expect(h.field.width).toBe(W)
      expect(planes(h.field)).toEqual(want)
      expect(h.stats()).toMatchObject({restarts:0,refused:0,overflow:false,bedPending:false,replay:false})
    }
    // The canonical log is the same length however long the replays took.
    expect(new Set(runs.map(r=>r.h.stats().steps)).size).toBe(1)
    pending.fast=Math.max(pending.fast,runs[0].maxPending)
    pending.slow=Math.max(pending.slow,runs[1].maxPending)
    pending.jitter=Math.max(pending.jitter,runs[2].maxPending)
  }
  // The fast clock finished every replay inside the call; the slow one left them pending across many frames.
  expect(pending.fast).toBe(0)
  expect(pending.slow).toBeGreaterThan(20)
})

test('an injected activity decides live recording and replay alike, so it stays clock-independent',()=>{
  const changing=(s:AdvectedForces)=>s.changing
  for(const seed of [4,9]){
    const ops=session(seed,150)
    const runs=(['fast','slow','jitter'] as const).map(c=>play(ops,c,1,changing))
    const plain=play(ops,'fast',1)
    for(const {h} of runs.slice(1)){
      expect(planes(h.field)).toEqual(planes(runs[0].h.field))
      expect(h.stats().steps).toBe(runs[0].h.stats().steps)
    }
    expect(runs[0].h.stats().steps).toBeLessThanOrEqual(plain.h.stats().steps)
  }
})
