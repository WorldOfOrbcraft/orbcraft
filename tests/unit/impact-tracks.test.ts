import {test,expect} from 'bun:test'
import {piecesTrack,type TrackedWorld} from '../../src/simulation/debrisTrack'
import {createBursts,salvageTiming} from '../../src/simulation/impactBurst'
import {lcg} from '../../src/core/random'

// ---------------------------------------------------------------- debris track
type P={id:number,mass:number,x:number,y:number,z?:number,vx:number,vy:number,vz?:number}
const world=(time:number,pieces:P[]):TrackedWorld=>({time,pieces} as unknown as TrackedWorld)
// The scan the track was before: every piece of the world per query, one centre of mass.
function scanned(data:TrackedWorld,ids:readonly number[],time:number){
  const wanted=new Set(ids)
  let m=0,x=0,y=0,z=0,vx=0,vy=0,vz=0
  for(const p of data.pieces){
    if(!wanted.has(p.id))continue
    m+=p.mass;x+=p.mass*p.x;y+=p.mass*p.y;z+=p.mass*(p.z??0)
    vx+=p.mass*p.vx;vy+=p.mass*p.vy;vz+=p.mass*(p.vz??0)
  }
  if(!(m>0))return
  const dt=time-data.time
  return {x:(x+vx*dt)/m,y:(y+vy*dt)/m,z:(z+vz*dt)/m}
}
const drift=(pieces:P[],dt:number)=>pieces.map(p=>({...p,x:p.x+p.vx*dt,y:p.y+p.vy*dt,z:(p.z??0)+(p.vz??0)*dt}))
const cloud:P[]=[
  {id:1,mass:4,x:0,y:0,z:0,vx:1,vy:0,vz:0},
  {id:2,mass:2,x:30,y:10,z:5,vx:3,vy:1,vz:0},
  {id:3,mass:1,x:-20,y:5,z:-4,vx:-2,vy:4,vz:1},
  {id:4,mass:3,x:8,y:-25,z:2,vx:0,vy:-3,vz:0},
]

test('1. a lost piece no longer makes the centre jump: the track carries on, then follows what is left',()=>{
  let w=world(10,cloud)
  const track=piecesTrack(()=>w,[1,2,3,4])
  const before=track(10)!
  expect(before).toEqual(scanned(w,[1,2,3,4],10)!)
  // Piece 2 is absorbed in the same instant. The plain centre of the rest is far from where the track was.
  w=world(10,cloud.filter(p=>p.id!==2))
  const plain=scanned(w,[1,2,3,4],10)!
  expect(Math.hypot(plain.x-before.x,plain.y-before.y)).toBeGreaterThan(4)
  const after=track(10)!
  expect(after.x).toBeCloseTo(before.x,9);expect(after.y).toBeCloseTo(before.y,9);expect(after.z!).toBeCloseTo(before.z!,9)
  // From then on it moves as the remaining pieces' centre does (their common velocity), not as the old whole.
  const rest=cloud.filter(p=>p.id!==2)
  const mass=rest.reduce((s,p)=>s+p.mass,0)
  const velocity={x:rest.reduce((s,p)=>s+p.mass*p.vx,0)/mass,y:rest.reduce((s,p)=>s+p.mass*p.vy,0)/mass}
  w=world(14,drift(rest,4))
  const later=track(14)!
  expect(later.x-after.x).toBeCloseTo(velocity.x*4,9);expect(later.y-after.y).toBeCloseTo(velocity.y*4,9)
  // A time other than the world's is still the straight drift, with the same offset.
  const ahead=track(16)!
  expect(ahead.x-later.x).toBeCloseTo(velocity.x*2,9)
  // Going back to a world where the piece exists (a rewind) answers the true centre again.
  w=world(10,cloud)
  expect(track(10)).toEqual(scanned(w,[1,2,3,4],10)!)
  // Nothing left: undefined, as before.
  w=world(20,[])
  expect(track(20)).toBeUndefined()
})
test('1. the carried track is the same in any list order, and an unusable piece is left out of every sum',()=>{
  const reversed=[...cloud].reverse()
  let w=world(3,cloud)
  const a=piecesTrack(()=>w,[1,2,3,4]),b=piecesTrack(()=>w,[1,2,3,4])
  a(3);w=world(3,reversed);b(3)
  // Same set in another order is not a change.
  expect(a(3)).toEqual(scanned(world(3,cloud),[1,2,3,4],3)!)
  const poisoned=[...cloud,{id:5,mass:2,x:Number.NaN,y:0,vx:0,vy:0},{id:6,mass:0,x:100,y:100,vx:9,vy:9}]
  w=world(3,poisoned)
  const c=piecesTrack(()=>w,[1,2,3,4,5,6])
  const at=c(3)!
  expect(Number.isFinite(at.x)&&Number.isFinite(at.y)&&Number.isFinite(at.z!)).toBe(true)
  expect(at).toEqual(scanned(world(3,cloud),[1,2,3,4],3)!)
  expect(c(Number.NaN)).toEqual(at)
})
test('2. the tracked pieces are found once and read again only if the list changed; the sums equal the plain scan bit for bit',()=>{
  const rng=lcg(11)
  const pieces:P[]=Array.from({length:300},(_,i)=>({id:i+1,mass:.5+rng()*4,x:rng()*200-100,y:rng()*200-100,z:rng()*40,vx:rng()-.5,vy:rng()-.5,vz:rng()-.5}))
  const ids=[3,17,18,42,120,299,9999]
  let w=world(5,pieces)
  const track=piecesTrack(()=>w,ids)
  for(const t of [5,5,5.25,2,9]){
    const got=track(t)!,want=scanned(w,ids,t)!
    expect(got.x).toBe(want.x);expect(got.y).toBe(want.y);expect(got.z).toBe(want.z!)
  }
  // Untracked pieces come and go ahead of the tracked ones: slots shift, the answer does not change.
  w=world(5,pieces.filter(p=>p.id%7!==0||ids.includes(p.id)))
  expect(track(6)).toEqual(scanned(w,ids,6)!)
  w=world(5,[...pieces].sort((p,q)=>q.mass-p.mass))
  expect(track(6)).toEqual(scanned(w,ids,6)!)
  // The same list mutated in place, same length: the cached slots are checked against the ids and found again.
  const live=pieces.map(p=>({...p}))
  w=world(5,live)
  const inPlace=piecesTrack(()=>w,ids)
  inPlace(5)
  live.reverse()
  expect(inPlace(5.5)).toEqual(scanned(w,ids,5.5)!)
  live.sort((p,q)=>p.x-q.x)
  expect(inPlace(5.5)).toEqual(scanned(w,ids,5.5)!)
  // Reads of the world per query: the plain scan reads every piece's id, the track reads the six tracked ones.
  let reads=0
  const counted=pieces.map(p=>Object.defineProperty({...p},'id',{get(){reads++;return p.id}}))
  w=world(5,counted)
  const counting=piecesTrack(()=>w,ids)
  counting(5)
  reads=0
  counting(5.5)
  expect(reads).toBeLessThanOrEqual(3*6)
  reads=0
  scanned(w,ids,5.5)
  expect(reads).toBe(300)
})


// ---------------------------------------------------------------- bursts
const view = {x:15,y:30,k:1.25}
const event = {
  x:100,y:90,vx:4,vy:3,radius:12,speed:8,kind:'shatter',colorA:'#4bd987',colorB:'#b466ff',seed:123456,
} as const

function recordingContext() {
  const calls: Array<[string,...unknown[]]> = []
  let depth = 0
  function record(name: string) {return (...args:unknown[])=>{calls.push([name,...args])}}
  const ctx = {
    canvas:{width:800,height:600},
    getTransform:()=>({a:2,b:0,c:0,d:2,e:0,f:0}),setTransform:record('setTransform'),
    save(){depth++; calls.push(['save'])},
    restore(){depth--; calls.push(['restore'])},
    scale:record('scale'),rect:record('box'),closePath:record('close'),
    translate:record('translate'),rotate:record('rotate'),ellipse:record('ellipse'),
    createRadialGradient(...args:unknown[]) {
      calls.push(['gradient',...args])
      return {addColorStop:record('stop')}
    },
    beginPath:record('begin'),stroke:record('stroke'),fill:record('fill'),
    fillRect:record('rect'),arc:record('arc'),moveTo:record('move'),lineTo:record('line'),
    set globalCompositeOperation(value:string){calls.push(['blend',value])},
    set fillStyle(value:string){calls.push(['fillStyle',typeof value === 'object' ? 'gradient' : value])},
    set strokeStyle(value:string){calls.push(['strokeStyle',value])},
    set lineWidth(value:number){calls.push(['width',value])},
    set lineCap(value:string){calls.push(['cap',value])},
  } as unknown as CanvasRenderingContext2D
  return {ctx,calls,depth:()=>depth}
}

test('adds directional collisions, replays paused frames, and restores canvas state', () => {
  const bursts = createBursts()
  const first = recordingContext()
  const paused = recordingContext()
  expect(bursts.active).toBe(false)
  bursts.add(event)
  expect(bursts.active).toBe(true)
  bursts.draw(first.ctx,.47,view,false)
  bursts.draw(paused.ctx,0,view,false)
  expect(first.calls).toEqual(paused.calls)
  // Oblique ejection can be transverse to the impact. Test equivariance of the actual geometry.
  const quarter=createBursts(), side=recordingContext()
  quarter.add({...event,vx:-3,vy:4});quarter.draw(side.ctx,.47,view,false)
  const points=(list:typeof first.calls)=>list.filter(([op])=>op==='translate').map(([,x,y])=>[Number(x)-140,Number(y)-142.5])
  const a=points(first.calls), b=points(side.calls)
  expect(a.length).toBeGreaterThan(2)
  expect(b.length).toBe(a.length)
  expect(a.some(([x,y],i)=>Math.hypot(x,y)>1&&Math.hypot(x-b[i][1],y+b[i][0])<.05)).toBe(true)
  expect(first.depth()).toBe(0)
  expect(first.calls.some(([kind])=>kind==='move')).toBe(true)
  expect(first.calls.some(([kind])=>kind==='gradient')).toBe(true)
})

test('visual budgets scale with collision size and speed; reduced motion keeps a quiet front', () => {
  const strong = createBursts()
  const weak = createBursts()
  const normal = recordingContext()
  const reduced = recordingContext()
  const lowEnergy = recordingContext()
  strong.add(event)
  weak.add({...event,radius:3,speed:.1,kind:'bounce'})
  weak.draw(lowEnergy.ctx,.24,view,false)
  strong.draw(normal.ctx,.24,view,false)
  strong.draw(reduced.ctx,0,view,true)
  const extent=(calls:typeof normal.calls)=>Math.max(...calls.filter(([op])=>op==='gradient')
    .map(call=>Number(call.at(-1))))
  expect(extent(normal.calls)).toBeGreaterThan(extent(lowEnergy.calls))
  const strokes=(calls:typeof normal.calls)=>calls.filter(([op])=>op==='line'||op==='box').length
  expect(strokes(normal.calls)).toBeGreaterThan(strokes(lowEnergy.calls))
  expect(strokes(reduced.calls)).toBeLessThan(strokes(normal.calls))
  expect(strokes(reduced.calls)).toBeGreaterThan(0)
  expect(reduced.depth()).toBe(0)
})

test('offscreen events age, new requests evict old bursts, and clear empties the overlay', () => {
  const bursts = createBursts()
  const mock = recordingContext()
  for (let i=0;i<32;i++) bursts.add({...event,x:100+4*i,seed:i})
  const kept = createBursts(), reference=recordingContext()
  // The overlay retains the last twelve impacts. Replay at a time past the flash, with highlights reduced.
  for(let i=20;i<32;i++)kept.add({...event,x:100+4*i,seed:i})
  bursts.draw(mock.ctx,.25,view,true);kept.draw(reference.ctx,.25,view,true)
  expect(mock.calls.length).toBeGreaterThan(1)
  expect(mock.calls).toEqual(reference.calls)
  const offscreen = recordingContext()
  bursts.draw(offscreen.ctx,.22,{...view,x:-6000},false)
  expect(offscreen.calls.filter(([op])=>op!=='save'&&op!=='restore')).toHaveLength(0)
  expect(bursts.active).toBe(true)
  bursts.draw(offscreen.ctx,5,view,false)
  expect(bursts.active).toBe(false)
  bursts.add({...event,radius:NaN})
  expect(bursts.active).toBe(false)
  bursts.add(event)
  bursts.clear()
  expect(bursts.active).toBe(false)
})

test('salvageTiming keeps usable numbers and replays of one contact are one burst',()=>{
  expect(salvageTiming(undefined)).toBeUndefined()
  expect(salvageTiming({time:2,duration:-1,drift:{x:Number.NaN,y:3,z:0}} as never)).toEqual({time:2,drift:{x:0,y:3}})
  expect(salvageTiming({time:Number.NaN,duration:4} as never) as unknown).toEqual({duration:4})
  const bursts=createBursts(),a=recordingContext(),b=recordingContext()
  const once=createBursts()
  bursts.add(event,{time:1,duration:2});bursts.add(event,{time:1,duration:2})
  once.add(event,{time:1,duration:2})
  bursts.drawAt(a.ctx,1.4,view,false);once.drawAt(b.ctx,1.4,view,false)
  expect(a.calls).toEqual(b.calls)
  // Seeking back before its birth drops it, and it may be submitted again.
  bursts.drawAt(recordingContext().ctx,.5,view,false)
  bursts.add(event,{time:1,duration:2})
  const c=recordingContext();bursts.drawAt(c.ctx,1.4,view,false)
  expect(c.calls).toEqual(b.calls)
})
