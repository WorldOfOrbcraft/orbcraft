import {test,expect} from 'bun:test'
import {advanceCollisions,type OrbitalBody} from '../../src/simulation/collisions'
import {createImpactDebris, createImpactMotion, impactResponse, impactTiming, fractureLife, fragmentSeparation, FRACTURE_FRONT} from '../../src/simulation/impactMotion'
import {fractureShader} from '../../src/gpu/discs/fracture'
import {orbitalStepLimit,orbitalStepBudget,orbitalBarycentre} from '../../src/simulation/orbitalStep'
import {projectOnPlanetDisc,locateOnPlanetDisc} from '../../src/gpu/planetDiscs'

const left={id:1,x:0,y:0,z:-90,vx:0,vy:0,vz:100,mass:4,radius:10}
const right={...left,id:2,z:40,vz:-10,mass:8}
const options={gravity:0,splitSpeed:70,seed:52}
const screen={width:1600,height:960,k:1,screen:(p:{x:number,y:number})=>({x:p.x+800,y:p.y+480})}
const event={x:0,y:0,vx:90,vy:0,kind:'shatter' as const,radius:40,strength:1}
test('plume clock and drift follow the contact snapshots in world units',()=>{
  const hit=advanceCollisions([left,right],2,{...options,captureContact:true}).impacts[0]
  const clock=impactTiming(hit,{...left,vz:99,radius:3},{...right,radius:4},12)
  expect(clock.time).toBe(13)
  expect(clock.duration).toBe(fractureLife(10,110,fragmentSeparation(hit.fragments),110))
  expect(clock.drift?.z).toBeCloseTo((400-80)/12,12)
  const bounce={...hit,kind:'bounce' as const,incoming:undefined,normalSpeed:1,fragments:[]}
  const manual=impactTiming(bounce,{radius:7},right,0)
  expect(manual.duration).toBe(FRACTURE_FRONT*7/110)
  expect(manual.drift).toBeUndefined()
})

test('captures incoming contact geometry even when both bodies disappear in a high-speed sweep',()=>{
  const old=advanceCollisions([left,right],2,options)
  const res=advanceCollisions([left,right],2,{...options,captureContact:true})
  const hit=res.impacts[0], {incoming,...same}=hit
  expect(same).toEqual(old.impacts[0])
  expect(res.bodies).toHaveLength(0)
  expect(hit.time).toBe(1)
  expect(hit.z).toBe(20)
  expect(incoming).toEqual([{...left,z:10},{...right,z:30}])
  expect(incoming![0]).not.toBe(left)
  expect(hit.normalSpeed).toBe(110)
  const debris=createImpactDebris<OrbitalBody>()
  debris.add(hit,left,right,1)
  const poses:{direction:number[],opacity:number,progress:number}[]=[]
  debris.draw(q=>q,p=>poses.push({...p.fracture,opacity:p.opacity}))
  expect(poses.map(p=>p.direction[2])).toEqual([1,-1])
  // Both shells break on the contact's own time scale: radius over the normal closing speed.
  const life=fractureLife(10,110,fragmentSeparation(hit.fragments),110)
  expect(life).toBeCloseTo(FRACTURE_FRONT*10/110,12)
  const id=hit.fragments[0].id
  expect(debris.fragment(id)?.opacity).toBe(0)
  debris.advance(life*.999)
  debris.draw(q=>q,p=>expect(p.opacity).toBe(1))
  debris.advance(life*.002)
  debris.draw(q=>q,()=>{throw Error('unexpected surviving shell')})
  expect(debris.fragment(id)?.opacity).toBe(1)
  expect(debris.fragment(id)?.heat).toBeCloseTo(Math.exp(-1.001),3)
  debris.advance(7*life)
  expect(debris.active).toBe(false)
  expect(debris.fragment(id)).toBeUndefined()
})
test('breakup follows the physical clock: pause, slow motion and rewinds are exact, size and speed set the pace',()=>{
  const res=advanceCollisions([left,right],2,{...options,captureContact:true}),hit=res.impacts[0]
  const debris=createImpactDebris<OrbitalBody>()
  debris.sync(100)
  debris.add(hit,left,right,1,99.5)
  const life=FRACTURE_FRONT*10/110
  const progress=()=>{const p:number[]=[];debris.draw(q=>q,s=>p.push(s.fracture.progress));return p}
  debris.sync(99.5+life/4)
  const quarter=progress()
  expect(quarter[0]).toBeCloseTo(.25,12)
  // A paused simulation keeps the same time however many frames are drawn.
  for(let i=0;i<50;i++)debris.sync(99.5+life/4)
  expect(progress()).toEqual(quarter)
  // Ten slow-motion steps reach the same state as one normal step.
  const slow=createImpactDebris<OrbitalBody>();slow.add(hit,left,right,1,0)
  for(let i=0;i<10;i++)slow.advance(life/40)
  const p:number[]=[];slow.draw(q=>q,s=>p.push(s.fracture.progress))
  expect(p[0]).toBeCloseTo(.25,12)
  // Shells move with the pair's centre of mass, taken from the bodies' own masses.
  const bodies:OrbitalBody[]=[];debris.draw(q=>q,s=>bodies.push(s.body))
  const vz=(left.mass*left.vz+right.mass*right.vz)/(left.mass+right.mass)
  expect(bodies[0].z).toBeCloseTo(hit.incoming![0].z!+vz*life/4,9)
  expect(bodies[1].z).toBeCloseTo(hit.incoming![1].z!+vz*life/4,9)
  // A replay that rewinds before the contact removes it; the replayed contact adds it again.
  debris.sync(90)
  expect(debris.active).toBe(false)
  // Twice the radius or half the speed doubles the time scale; a grazing contact falls back to the separation speed.
  expect(fractureLife(20,110,10)).toBeCloseTo(2*fractureLife(10,110,10),12)
  expect(fractureLife(10,55,10)).toBeCloseTo(2*fractureLife(10,110,10),12)
  expect(fractureLife(10,1,30)).toBeCloseTo(FRACTURE_FRONT*10/30,12)
  expect(fractureLife(10,0,0,0)).toBe(0)
  expect(fragmentSeparation([{mass:1,vx:1,vy:0},{mass:1,vx:-1,vy:0}])).toBeCloseTo(1,12)
  expect(fragmentSeparation([{mass:1,vx:5,vy:0}])).toBe(0)
})
test('fragments appear where the front has opened their parent, never under an unbroken shell',()=>{
  const res=advanceCollisions([left,right],2,{...options,captureContact:true}),hit=res.impacts[0]
  const debris=createImpactDebris<OrbitalBody>()
  debris.add(hit,left,right,1,0)
  const life=FRACTURE_FRONT*10/110
  let seen=0
  for(let i=1;i<=100;i++){
    debris.sync(life*i/100)
    const open=hit.fragments.filter(f=>debris.fragment(f.id)!.opacity>0).length
    expect(open).toBeGreaterThanOrEqual(seen)
    seen=open
  }
  expect(seen).toBe(hit.fragments.length)
  debris.sync(0)
  expect(hit.fragments.every(f=>debris.fragment(f.id)!.opacity===0)).toBe(true)
})
test('the fracture shader front matches the physical clock and uses no map about the contact',()=>{
  expect(fractureShader).toContain(`t*${FRACTURE_FRONT.toFixed(3)} - distanceFromHit`)
  expect(fractureShader).not.toContain('inversesqrt(max(.06')
})
test('exact snapshots track changed velocities in a single-step three-body rebound',()=>{
  const bodies=[0,5,12].map((x,i)=>({id:i,x,y:0,radius:1,mass:1,vx:i?0:10,vy:0}))
  const r=advanceCollisions(bodies,1,{gravity:0,splitSpeed:Infinity,restitution:1,captureContact:true})
  expect(r.impacts.map(h=>h.incoming![0].vx)).toEqual([10,10])
  expect(r.impacts.map(h=>h.incoming![0].x)).toEqual([3,10])
  expect(bodies[1].vx).toBe(0)
})
test('visible shatter has stronger impulse than distant grazing hit, static inputs never pulse',()=>{
  const hit={kind:'shatter' as const,speed:110,normalSpeed:110}
  const power=impactResponse(hit,75,50)
  expect(power.strength).toBeGreaterThan(.85)
  expect(power.obliqueness).toBe(0)
  expect(impactResponse({...hit,normalSpeed:10},75,50).strength).toBeLessThan(power.strength)
  expect(impactResponse(hit,75,1).strength).toBeLessThan(.5)
  expect(impactResponse({...hit,speed:0},0,60).strength).toBe(0)
})
test('three shocks share one flash and one hit stop, the recoil settles without altering the camera',()=>{
  const m=createImpactMotion()
  const before=m.sample(screen)
  m.add(event)
  const a=m.sample(screen)
  expect(a.scale).toBeGreaterThan(1.01)
  expect(m.sample(screen)).toEqual(a)
  expect(m.rate()).toBe(0)
  m.advance(.05);m.add({...event,x:31})
  expect(m.sample(screen).light).toBeLessThan(.4)
  m.advance(.055);m.add({...event,x:-19,vx:-1,vy:-12})
  expect(m.rate()).toBeGreaterThan(0)
  expect(m.rate()).toBeLessThan(.17)
  for(let i=0;i<30;i++){
    m.add({...event,x:17*i});m.advance(.025)
    const f=m.sample(screen)
    expect(f.scale).toBeLessThanOrEqual(1.0671)
    expect(f.light).toBeLessThanOrEqual(1)
  }
  expect(m.rate()).toBe(1)
  m.advance(1)
  expect(m.sample(screen)).toEqual(before)
  expect(m.active).toBe(false)
  m.add({...event,x:5000})
  expect(m.sample(screen)).toEqual(before)
  m.release()
  expect(m.rate()).toBe(1)
  m.clear()
  expect(m.active).toBe(false)
})
test('pair work, barycentres and adaptive step sizes respect the third axis',()=>{
  expect(orbitalStepBudget(4,60,120)).toBe(10)
  expect(orbitalStepBudget(999,60,120)).toBe(1)
  expect(orbitalStepBudget(0,600,120)).toBe(120)
  expect(()=>orbitalStepBudget(-2,8,1)).toThrow()
  const bc=orbitalBarycentre([left,right,{...right,mass:0,z:5}])
  expect(bc.z).toBeCloseTo(-10/3,10)
  expect(bc.vz).toBeCloseTo(80/3,10)
  expect(()=>orbitalBarycentre([])).toThrow()
  expect(orbitalStepLimit([left,right],{gravity:0},7)).toBe(7)
  expect(orbitalStepLimit([left,right],{gravity:1},7)).toBeCloseTo(.35*130/110,9)
  expect(orbitalStepLimit([left,right],{gravity:50000},7)).toBeLessThan(.15)
  expect(()=>orbitalStepLimit([left],{gravity:-1},4)).toThrow()
})
test('disc dragging can pin to the horizon without changing regular picking',()=>{
  const d={x:67,y:108,radius:11,angle:2.9,pitch:.8}
  expect(locateOnPlanetDisc(d,89,108)).toBeUndefined()
  const ll=locateOnPlanetDisc(d,89,108,true)!
  const q=projectOnPlanetDisc(d,ll.lon,ll.lat)
  expect(q.depth).toBeCloseTo(0,10)
  expect(q.x).toBeCloseTo(78,10)
  expect(q.y).toBeCloseTo(108,10)
  expect(locateOnPlanetDisc({...d,radius:0},0,0,true)).toBeUndefined()
})
