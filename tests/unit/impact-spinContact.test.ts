import {expect,test} from 'bun:test'
import {
  SPIN_MAX_BODIES,contactPointVelocity,contactVelocities,integrateSpinOrientation,resolveSpinPair,rotateBySpinOrientation,
  separateSpinOverlaps,spinAngularMomentum,spinCoincidentDirection,spinEnergy,spinInertia,spinLinearMomentum,spinRestitution,
  stepSpinContacts,sweptSphereTOI,type SpinBody,type SpinVec3,
} from '../../src/physics/impact/spinContact'

function body(id:number,p:SpinVec3,v:SpinVec3=[0,0,0],w:SpinVec3=[0,0,0],o:Partial<SpinBody>={}):SpinBody{
  return {id,x:p[0],y:p[1],z:p[2],vx:v[0],vy:v[1],vz:v[2],wx:w[0],wy:w[1],wz:w[2],mass:1,radius:1,...o}
}
const NO_FRICTION={staticFriction:0,kineticFriction:0,rollingResistance:0,twistingResistance:0}
const NO_RESIST={rollingResistance:0,twistingResistance:0}
const close=(a:readonly number[],b:readonly number[],digits=9)=>{expect(a.length).toBe(b.length);a.forEach((x,i)=>expect(x).toBeCloseTo(b[i],digits))}
const W=(b:SpinBody):SpinVec3=>[b.wx??0,b.wy??0,b.wz??0]
const V=(b:SpinBody):SpinVec3=>[b.vx,b.vy,b.vz??0]
const P=(b:SpinBody):SpinVec3=>[b.x,b.y,b.z??0]
const sub=(a:SpinVec3,b:SpinVec3):SpinVec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]

/** Deterministic pseudo-random numbers so the trials are reproducible. */
import {lcg} from '../fixtures/random'

test('1 spinning sphere state: inertia, energy split and orientation helpers', () => {
  expect(spinInertia({id:1,x:0,y:0,vx:0,vy:0,mass:2,radius:3})).toBeCloseTo(0.4*2*9,12)
  expect(spinInertia({id:1,x:0,y:0,vx:0,vy:0,mass:2,radius:3,inertiaFactor:2/3})).toBeCloseTo(12,12)
  expect(spinInertia({id:1,x:0,y:0,vx:0,vy:0,mass:2,radius:3,inertiaFactor:0.7})).toBeNull()
  expect(spinInertia({id:1,x:0,y:0,vx:0,vy:0,mass:0,radius:3})).toBeNull()
  const e=spinEnergy([body(1,[0,0,0],[1,2,2],[1,2,2],{mass:2})])
  expect(e.translational).toBeCloseTo(9,12)
  expect(e.rotational).toBeCloseTo(0.5*0.8*9,12)
  expect(e.total).toBeCloseTo(e.translational+e.rotational,12)
  // A pinned body is stationary and non-rotating whatever it was given.
  expect(spinEnergy([body(2,[0,0,0],[5,5,5],[1,1,1],{pinned:true})]).total).toBe(0)
  // Orientation: a quarter turn about z takes x to y; ω=(0,0,π/2) for one time unit.
  const q=integrateSpinOrientation([0,0,0,1],[0,0,Math.PI/2],1)
  close(rotateBySpinOrientation(q,[1,0,0]),[0,1,0])
})

test('2 swept sphere TOI: closed form, oblique 3D agrees with bisection, no tunnelling', () => {
  const head=sweptSphereTOI(body(1,[0,0,0],[2,0,0]),body(2,[10,0,0]),10)!
  expect(head.time).toBeCloseTo(4,12)
  close(head.normal,[1,0,0],12)
  close(head.point,[9,0,0],12)
  expect(head.closingSpeed).toBeCloseTo(2,12)
  expect(head.overlapping).toBe(false)
  expect(sweptSphereTOI(body(1,[0,0,0],[2,0,0]),body(2,[10,0,0]),3.9)).toBeNull()
  expect(sweptSphereTOI(body(1,[0,0,0],[2,0,0]),body(2,[10,3,0]),10)).toBeNull()
  expect(sweptSphereTOI(body(1,[0,0,0],[-2,0,0]),body(2,[10,0,0]),10)).toBeNull()
  // grazing: the path touches the combined sphere only tangentially
  expect(sweptSphereTOI(body(1,[0,0,0],[2,0,0]),body(2,[10,2,0]),10)).toBeNull()
  // already overlapping and closing: time 0
  const over=sweptSphereTOI(body(1,[0,0,0],[1,0,0]),body(2,[1.5,0,0]),1)!
  expect(over.time).toBe(0)
  expect(over.overlapping).toBe(true)
  expect(sweptSphereTOI(body(1,[0,0,0],[-1,0,0]),body(2,[1.5,0,0]),1)).toBeNull()
  expect(sweptSphereTOI({...body(1,[0,0,0]),mass:-1},body(2,[3,0,0],[-1,0,0]),5)).toBeNull()
  // oblique 3D trajectories against a fine scan + bisection of the centre distance
  const rnd=lcg(7)
  let hits=0
  for(let n=0;n<60;n++){
    const a=body(1,[0,0,0],[rnd()*4-2,rnd()*4-2,rnd()*4-2],[0,0,0],{radius:.4+rnd()})
    const bp:SpinVec3=[rnd()*8-4,rnd()*8-4,rnd()*8-4],aim=.8+rnd()*.4
    // aimed roughly at the origin with a perturbation, so a good share of the trials really touch
    const b=body(2,bp,[-bp[0]/3*aim+rnd()-.5,-bp[1]/3*aim+rnd()-.5,-bp[2]/3*aim+rnd()-.5],[0,0,0],{radius:.4+rnd()})
    const dt=3,R=a.radius+b.radius
    const dist=(t:number)=>Math.hypot(b.x+b.vx*t-a.x-a.vx*t,b.y+b.vy*t-a.y-a.vy*t,(b.z??0)+(b.vz??0)*t-(a.z??0)-(a.vz??0)*t)
    const toi=sweptSphereTOI(a,b,dt)
    if(dist(0)<=R)continue
    let first=-1
    const steps=3000
    for(let k=1;k<=steps;k++)if(dist(dt*k/steps)<=R){first=k;break}
    if(first<0){ if(toi)expect(toi.time).toBeGreaterThan(dt-0.01);continue }
    expect(toi).not.toBeNull()
    hits++
    expect(Math.abs(dist(toi!.time)-R)).toBeLessThan(1e-9)
    expect(toi!.time).toBeGreaterThan(dt*(first-1)/steps-1e-9)
    expect(toi!.time).toBeLessThanOrEqual(dt*first/steps+1e-9)
  }
  expect(hits).toBeGreaterThan(5)
  // A small fast sphere crosses a pinned sphere inside one step: the end positions do not overlap, the sweep still hits.
  const bullet=body(1,[0,0,0],[1000,0,0],[0,0,0],{radius:.1}),wall=body(2,[5,0,0],[0,0,0],[0,0,0],{radius:.5,pinned:true})
  expect(Math.abs(bullet.x+bullet.vx*0.02-wall.x)).toBeGreaterThan(bullet.radius+wall.radius)
  const res=stepSpinContacts([bullet,wall],0.02)
  expect(res.events.length).toBe(1)
  expect(res.events[0].time).toBeCloseTo(4.4/1000,9)
  expect(res.bodies[0].vx).toBeLessThan(0)
  expect(res.bodies[1]).toEqual(wall)
})

test('3 contact point velocities include spin and split into normal and slip parts', () => {
  const a=body(1,[0,0,0],[0,0,0],[0,0,3]),b=body(2,[2,0,0])
  const c=contactVelocities(a,b)!
  close(c.normal,[1,0,0],12)
  close(c.relative,[0,-3,0],12)
  expect(c.normalSpeed).toBeCloseTo(0,12)
  expect(c.slipSpeed).toBeCloseTo(3,12)
  close(contactPointVelocity(body(1,[1,2,3],[1,0,0],[0,0,2]),[2,2,3]),[1,2,0],12)
  // 3-axis spin, relative velocity equals the difference of the two surface-point velocities at the contact point
  const a3=body(1,[0,0,0],[0.3,0,0],[1,2,3]),b3=body(2,[2,0,0],[-1,0,0],[-1,0,2])
  const c3=contactVelocities(a3,b3)!
  close(c3.point,[1,0,0],12)
  close(c3.relative,sub(contactPointVelocity(b3,c3.point),contactPointVelocity(a3,c3.point)),12)
  close(c3.relative,[-1.3,-5,2],12)
  close(c3.slip,[0,-5,2],12)
  expect(contactVelocities({...a3,mass:NaN},b3)).toBeNull()
})

test('4 normal restitution: continuous curve, inelastic below the rest speed, energy loss by the textbook formula', () => {
  const a=body(1,[0,0,0],[1,0,0]),b=body(2,[2,0,0],[-1,0,0])
  const r=resolveSpinPair(a,b,{...NO_FRICTION,restitution:.5,restSpeed:1e-3})!
  expect(r.report.restitution).toBeCloseTo(.5,5)
  expect(r.b.vx-r.a.vx).toBeCloseTo(2*.5,4)
  expect(r.report.normalImpulse).toBeCloseTo(1.5,4)
  expect(r.report.loss.normal).toBeCloseTo(0.5*0.5*4*(1-.25),4)
  expect(r.report.loss.friction).toBe(0)
  // slow contact: inelastic, the pair leaves with equal normal velocity
  const slow=resolveSpinPair(body(1,[0,0,0],[.05,0,0]),body(2,[2,0,0]),{...NO_FRICTION,restSpeed:.1})!
  expect(slow.report.restitution).toBe(0)
  expect(slow.a.vx).toBeCloseTo(slow.b.vx,12)
  // curve: zero at the bound, continuous just above it, monotone, bounded by e
  expect(spinRestitution(.1,.5,.1)).toBe(0)
  expect(spinRestitution(.1*(1+1e-9),.5,.1)).toBeLessThan(1e-8)
  expect(spinRestitution(.2,.5,.1)).toBeCloseTo(.5*(1-.25),12)
  let prev=-1
  for(let s=.05;s<50;s*=1.3){const e=spinRestitution(s,.5,.1);expect(e).toBeGreaterThanOrEqual(prev);expect(e).toBeLessThanOrEqual(.5);prev=e}
  expect(spinRestitution(5,3,0)).toBe(1)
  // unequal masses conserve momentum
  const heavy=resolveSpinPair(body(1,[0,0,0],[2,0,0],[0,0,0],{mass:3}),body(2,[2,0,0],[0,0,0],[0,0,0],{mass:1}),NO_FRICTION)!
  expect(3*heavy.a.vx+heavy.b.vx).toBeCloseTo(6,9)
  // apart, separating or ineligible pairs do nothing
  expect(resolveSpinPair(body(1,[0,0,0],[1,0,0]),body(2,[2.5,0,0]))).toBeNull()
  expect(resolveSpinPair(body(1,[0,0,0],[-1,0,0]),body(2,[2,0,0]))).toBeNull()
  expect(resolveSpinPair(body(1,[0,0,0],[1,0,0]),body(1,[2,0,0],[-1,0,0]))).toBeNull()
})

test('5 Coulomb tangential contact: stick inside the cone, slip outside, direction in the 3D tangent plane', () => {
  const tangentSlip=(a:SpinBody,b:SpinBody)=>contactVelocities(a,b)!.slip
  const mk=(wz:number)=>[body(1,[0,0,0],[0,0,0],[0,0,wz]),body(2,[2,0,0],[-1,0,0])] as const
  // Kt = 1/m1+1/m2 + r²/I1 + r²/I2 = 2+2.5+2.5 = 7
  const stick=resolveSpinPair(...mk(.5),NO_RESIST)!
  expect(stick.report.friction.mode).toBe('stick')
  expect(stick.report.friction.impulse).toBeCloseTo(.5/7,12)
  expect(norm(tangentSlip(stick.a,stick.b))).toBeLessThan(1e-12)
  const slip=resolveSpinPair(...mk(30),NO_RESIST)!
  const jn=slip.report.normalImpulse,jt=slip.report.friction.impulse
  expect(slip.report.friction.mode).toBe('slip')
  expect(jt).toBeCloseTo(.4*jn,12)
  expect(norm(tangentSlip(slip.a,slip.b))).toBeCloseTo(30-7*jt,9)
  // oblique 3-axis slip: friction direction equals the slip direction and the slip drops by Kt·jt along it
  const a=body(1,[0,0,0],[0,0,0],[1,2,3]),b=body(2,[2,0,0],[-1,0,0],[-1,0,2])
  const o=resolveSpinPair(a,b,NO_RESIST)!
  const s0=tangentSlip(a,b)
  const l0=norm(s0)
  close(o.report.friction.direction,[s0[0]/l0,s0[1]/l0,s0[2]/l0],12)
  expect(o.report.friction.slipSpeed).toBeCloseTo(l0,12)
  expect(o.report.friction.mode).toBe('slip')
  const jo=o.report.friction.impulse
  expect(jo).toBeCloseTo(.4*o.report.normalImpulse,12)
  const s1=tangentSlip(o.a,o.b)
  close(s1,[s0[0]-7*jo*s0[0]/l0,s0[1]-7*jo*s0[1]/l0,s0[2]-7*jo*s0[2]/l0],9)
  // linear momentum and total angular momentum about an arbitrary origin are conserved
  close(spinLinearMomentum([o.a,o.b]),spinLinearMomentum([a,b]),12)
  close(spinAngularMomentum([o.a,o.b],[3,-1,2]),spinAngularMomentum([a,b],[3,-1,2]),12)
  // no slip, no friction
  expect(resolveSpinPair(body(1,[0,0,0],[1,0,0]),body(2,[2,0,0],[-1,0,0]))!.report.friction.mode).toBe('none')
  // kinetic friction cannot exceed static friction
  const clamp=resolveSpinPair(...mk(30),{...NO_RESIST,staticFriction:.2,kineticFriction:.9})!
  expect(clamp.report.friction.impulse).toBeCloseTo(.2*clamp.report.normalImpulse,12)
})
function norm(v:readonly number[]){return Math.hypot(...v)}

test('6 rolling and twisting resistance: capped couples that never overshoot and conserve angular momentum', () => {
  const closing=(wa:SpinVec3,wb:SpinVec3)=>[body(1,[0,0,0],[1,0,0],wa),body(2,[2,0,0],[-1,0,0],wb)] as const
  const o={...NO_FRICTION,restitution:.5}
  // twisting: relative spin 2 about the normal; Iw sum is 5; cap = μ·jn·r_eff with r_eff = 1/2
  const capped=resolveSpinPair(...closing([0,0,0],[2,0,0]),{...o,twistingResistance:.1})!
  const cap=.1*capped.report.normalImpulse*.5
  expect(capped.report.twistingImpulse).toBeCloseTo(cap,12)
  expect(W(capped.b)[0]-W(capped.a)[0]).toBeCloseTo(2-5*cap,10)
  expect(capped.report.rollingImpulse).toBe(0)
  const full=resolveSpinPair(...closing([0,0,0],[2,0,0]),{...o,twistingResistance:50})!
  expect(full.report.twistingImpulse).toBeCloseTo(2/5,12)
  expect(W(full.b)[0]-W(full.a)[0]).toBeCloseTo(0,12)
  // rolling: relative spin across the normal is damped, again to zero at most
  const roll=resolveSpinPair(...closing([0,0,0],[0,0,2]),{...o,rollingResistance:50})!
  expect(roll.report.rollingImpulse).toBeCloseTo(2/5,12)
  close(sub(W(roll.b),W(roll.a)),[0,0,0],12)
  // both at once on arbitrary 3-axis spins: angular momentum about any origin, linear momentum and the energy budget hold
  const a=body(1,[0,0,0],[1,0,.2],[.7,-1.5,2.2]),b=body(2,[2,0,0],[-1,.1,0],[-2,.4,-.9],{mass:2})
  const both=resolveSpinPair(a,b,{rollingResistance:.3,twistingResistance:.3})!
  close(spinAngularMomentum([both.a,both.b],[1,2,3]),spinAngularMomentum([a,b],[1,2,3]),10)
  close(spinLinearMomentum([both.a,both.b]),spinLinearMomentum([a,b]),12)
  expect(both.report.rollingImpulse).toBeGreaterThan(0)
  expect(both.report.twistingImpulse).toBeGreaterThan(0)
  expect(both.report.loss.rolling).toBeGreaterThanOrEqual(0)
  // a pinned partner absorbs the relative spin: only the free sphere's spin changes
  const wall=body(2,[2,0,0],[0,0,0],[9,9,9],{pinned:true,radius:5})
  const onWall=resolveSpinPair(body(1,[-4,0,0],[1,0,0],[0,0,4],{radius:1}),wall,{...o,rollingResistance:50})!
  expect(onWall.b).toEqual(wall)
  expect(W(onWall.a)[2]).toBeLessThan(4)
})

test('7 arbitrary 3-axis angular momentum is conserved through many events, and free spin is torque-free', () => {
  const rnd=lcg(42)
  let events=0
  for(let trial=0;trial<30;trial++){
    const bodies:SpinBody[]=[]
    while(bodies.length<5){
      const r=.5+rnd()*.5,p:SpinVec3=[rnd()*4.5,rnd()*4.5,rnd()*4.5]
      if(bodies.some(b=>Math.hypot(b.x-p[0],b.y-p[1],(b.z??0)-p[2])<b.radius+r+.05))continue
      bodies.push(body(bodies.length+1,p,[rnd()*4-2,rnd()*4-2,rnd()*4-2],[rnd()*6-3,rnd()*6-3,rnd()*6-3],{mass:.5+rnd()*2,radius:r}))
    }
    const out=stepSpinContacts(bodies,4,{separate:false})
    events+=out.events.length
    for(const origin of [[0,0,0],[2,-3,5]] as SpinVec3[]){
      const l0=spinAngularMomentum(bodies,origin),l1=spinAngularMomentum(out.bodies,origin)
      const scaleL=norm(l0)+1
      for(let k=0;k<3;k++)expect(Math.abs(l1[k]-l0[k])/scaleL).toBeLessThan(1e-9)
    }
    const p0=spinLinearMomentum(bodies),p1=spinLinearMomentum(out.bodies)
    for(let k=0;k<3;k++)expect(p1[k]).toBeCloseTo(p0[k],9)
    expect(out.budget.after.total).toBeLessThanOrEqual(out.budget.before.total*(1+1e-9))
  }
  expect(events).toBeGreaterThan(20)
  // a free sphere keeps ω and its orientation follows the exact rotation about ω (Rodrigues), however the time is split
  const w:SpinVec3=[1,2,3],lone=body(1,[0,0,0],[0,0,0],w,{q:[0,0,0,1]})
  const one=stepSpinContacts([lone],1)
  const half=stepSpinContacts(stepSpinContacts([lone],.5).bodies,.5)
  close(W(one.bodies[0]),w,12)
  const theta=norm(w),k=w.map(c=>c/theta) as SpinVec3,v:SpinVec3=[1,0,0]
  const kv=[k[1]*v[2]-k[2]*v[1],k[2]*v[0]-k[0]*v[2],k[0]*v[1]-k[1]*v[0]],kd=k[0]*v[0]+k[1]*v[1]+k[2]*v[2]
  const rod=v.map((c,i)=>c*Math.cos(theta)+kv[i]*Math.sin(theta)+k[i]*kd*(1-Math.cos(theta)))
  close(rotateBySpinOrientation(one.bodies[0].q!,v),rod,12)
  close(one.bodies[0].q!,half.bodies[0].q!,12)
  // the input orientation array is untouched
  expect(lone.q).toEqual([0,0,0,1])
})

test('8 energy budget: per-stage losses are non-negative, add up, and the step budget closes', () => {
  const rnd=lcg(11)
  for(let trial=0;trial<20;trial++){
    // deliberately overlapping starts so the separation line of the budget is exercised too
    const bodies=Array.from({length:6},(_,n)=>body(n+1,[rnd()*5,rnd()*5,rnd()*5],[rnd()*4-2,rnd()*4-2,rnd()*4-2],[rnd()*6-3,rnd()*6-3,rnd()*6-3],{radius:.5+rnd()*.4,mass:.5+rnd()}))
    const out=stepSpinContacts(bodies,2)
    let n=0,f=0,r=0
    for(const e of out.events){
      expect(e.loss.normal).toBeGreaterThan(-1e-12)
      expect(e.loss.friction).toBeGreaterThan(-1e-12)
      expect(e.loss.rolling).toBeGreaterThan(-1e-12)
      expect(e.loss.total).toBeCloseTo(e.loss.normal+e.loss.friction+e.loss.rolling,12)
      n+=e.loss.normal;f+=e.loss.friction;r+=e.loss.rolling
    }
    const {before,after,loss,separation}=out.budget
    expect(loss.normal).toBeCloseTo(n,10);expect(loss.friction).toBeCloseTo(f,10);expect(loss.rolling).toBeCloseTo(r,10)
    expect(after.total).toBeCloseTo(before.total-loss.total+separation,8)
    expect(after.translational+after.rotational).toBeCloseTo(after.total,10)
  }
  // an elastic frictionless contact keeps translational and rotational energy exactly
  const elastic=resolveSpinPair(body(1,[0,0,0],[1,0,0],[0,2,1]),body(2,[2,0,0],[-1,0,0],[1,0,-1]),{...NO_FRICTION,restitution:1,restSpeed:0})!
  expect(elastic.report.loss.total).toBeCloseTo(0,12)
  expect(spinEnergy([elastic.a,elastic.b]).total).toBeCloseTo(spinEnergy([body(1,[0,0,0],[1,0,0],[0,2,1]),body(2,[2,0,0],[-1,0,0],[1,0,-1])]).total,12)
  // friction turns translation into spin (and heat): the rotational energy goes up while the total goes down
  const spun=resolveSpinPair(body(1,[0,0,0],[0,3,0]),body(2,[2,0,0],[-1,0,0]),NO_RESIST)!
  expect(spinEnergy([spun.a,spun.b]).rotational).toBeGreaterThan(0)
  expect(spun.report.loss.friction).toBeGreaterThan(0)
})

test('9 continuous stepping: ordered events, bounces between pinned walls, split-step consistency, caps, determinism', () => {
  const walls=[body(10,[0,0,0],[0,0,0],[0,0,0],{pinned:true}),body(11,[10,0,0],[0,0,0],[0,0,0],{pinned:true})]
  const ball=body(1,[5,0,0],[7,0,0],[0,0,0],{radius:.5})
  const opt={...NO_FRICTION,restitution:.5}
  const run=stepSpinContacts([ball,...walls],10,opt)
  expect(run.events.map(e=>e.b)).toEqual([11,10,11])
  expect(run.events.length).toBe(3)
  expect(run.events.map(e=>e.time)).toEqual([...run.events.map(e=>e.time)].sort((x,y)=>x-y))
  expect(run.events[0].time).toBeCloseTo(.5,3)
  expect(run.events[1].time).toBeCloseTo(2.5,2)
  expect(run.events[2].time).toBeCloseTo(6.5,2)
  expect(run.bodies[0].x).toBeCloseTo(8.5-0.875*3.5,1)
  expect(run.truncated).toBe(false)
  for(const w of [run.bodies[1],run.bodies[2]])expect(w).toEqual(walls[w.id-10])
  // splitting the step anywhere gives the same state
  const first=stepSpinContacts([ball,...walls],5,opt),second=stepSpinContacts(first.bodies,5,opt)
  close(P(second.bodies[0]),P(run.bodies[0]),9)
  close(V(second.bodies[0]),V(run.bodies[0]),9)
  expect(first.events.length+second.events.length).toBe(run.events.length)
  // cap on events
  const capped=stepSpinContacts([ball,...walls],10,{...opt,maxEvents:1})
  expect(capped.events.length).toBe(1)
  expect(capped.truncated).toBe(true)
  // Newton-cradle-like chain in one step: a hits b, later b hits c
  const chain=[body(1,[0,0,0],[1,0,0],[0,0,0],{radius:.5}),body(2,[3,0,0],[0,0,0],[0,0,0],{radius:.5}),body(3,[6,0,0],[0,0,0],[0,0,0],{radius:.5})]
  const cradle=stepSpinContacts(chain,10,{...NO_FRICTION,restitution:1,restSpeed:0})
  expect(cradle.events.map(e=>[e.a,e.b])).toEqual([[1,2],[2,3]])
  expect(cradle.events[0].time).toBeCloseTo(2,9)
  expect(cradle.events[1].time).toBeCloseTo(4,9)
  close(V(cradle.bodies[0]),[0,0,0],9);close(V(cradle.bodies[1]),[0,0,0],9);close(V(cradle.bodies[2]),[1,0,0],9)
  // no input is written (deeply frozen), and the result does not depend on array order
  const frozen=[ball,...walls].map(b=>Object.freeze({...b}))
  const a=stepSpinContacts(frozen,10,opt),b=stepSpinContacts([...frozen].reverse(),10,opt)
  for(const x of a.bodies){const y=b.bodies.find(q=>q.id===x.id)!;expect(y).toEqual(x)}
  expect(a.events).toEqual(b.events)
  // zero, negative or non-finite durations change nothing
  for(const dt of [0,-1,NaN,Infinity])expect(stepSpinContacts([ball],dt).bodies[0]).toEqual(ball)
})

test('10 overlap separation, eligibility, deterministic ids and minimal write-back', () => {
  // Overlapping pair: centre of mass stays, angular momentum about the origin is conserved, spheres end up touching.
  const a=body(1,[0,0,0],[1,2,0],[0,0,1],{mass:3}),b=body(2,[1.2,0.4,0.3],[-1,0,.5],[.3,0,0],{mass:1,radius:1.5})
  const sep=separateSpinOverlaps([a,b])
  const [sa,sb]=sep.bodies
  expect(Math.hypot(sb.x-sa.x,sb.y-sa.y,(sb.z??0)-(sa.z??0))).toBeCloseTo(2.5,9)
  const com=(bs:SpinBody[])=>[0,1,2].map(k=>bs.reduce((s,q)=>s+q.mass*P(q)[k],0)/bs.reduce((s,q)=>s+q.mass,0))
  close(com(sep.bodies),com([a,b]),9)
  close(spinAngularMomentum(sep.bodies),spinAngularMomentum([a,b]),9)
  close(V(sa),V(a),12);close(V(sb),V(b),12)
  expect(spinEnergy(sep.bodies).total-spinEnergy([a,b]).total).toBeCloseTo(sep.energyChange,10)
  expect(sa.x).not.toBe(a.x)
  // a pinned neighbour does not move; the free sphere takes the whole push
  const pin=body(5,[0,0,0],[0,0,0],[0,0,0],{pinned:true,radius:2}),free=body(6,[1,0,0],[0,1,0],[0,0,0])
  const pushed=separateSpinOverlaps([free,pin]).bodies
  expect(pushed[1]).toEqual(pin)
  expect(pushed[0].x).toBeCloseTo(3,9)
  // coincident centres separate in a direction fixed by the ids, not the array order
  const c1=body(7,[0,0,0]),c2=body(8,[0,0,0])
  const f=separateSpinOverlaps([c1,c2]).bodies,g=separateSpinOverlaps([c2,c1]).bodies
  expect(f[0]).toEqual(g[1]);expect(f[1]).toEqual(g[0])
  const d=spinCoincidentDirection(7,8)
  expect(norm(d)).toBeCloseTo(1,12)
  close(spinCoincidentDirection(8,7),d,12)
  close(sub(P(f[1]),P(f[0])),d.map(x=>x*2),9)
  // ineligible, duplicated and surplus bodies pass through unchanged and are reported
  const bad={...body(20,[0,0,0],[1,0,0]),mass:NaN}
  const dup1=body(21,[5,0,0],[1,0,0]),dup2=body(21,[7,0,0],[-1,0,0])
  const ok1=body(22,[10,0,0],[1,0,0]),ok2=body(23,[12.5,0,0],[-1,0,0])
  const out=stepSpinContacts([bad,dup1,dup2,ok1,ok2],1,NO_FRICTION)
  expect(out.skipped.sort()).toEqual([20,21,21])
  expect(out.bodies[0]).toEqual(bad);expect(out.bodies[1]).toEqual(dup1);expect(out.bodies[2]).toEqual(dup2)
  expect(out.events.length).toBe(1)
  const many=Array.from({length:SPIN_MAX_BODIES+5},(_,n)=>body(n+1,[n*10,0,0]))
  expect(stepSpinContacts(many,1).skipped.length).toBe(5)
  // optional fields stay absent unless a contact needs them
  const flat1:SpinBody={id:1,x:0,y:0,vx:1,vy:0,mass:1,radius:1},flat2:SpinBody={id:2,x:2.2,y:0,vx:-1,vy:0,mass:1,radius:1}
  const flat=stepSpinContacts([flat1,flat2],1,NO_FRICTION).bodies
  for(const p of flat){for(const key of ['z','vz','wx','wy','wz','q'] as const)expect(key in p).toBe(false)}
  expect(flat[0].vx).toBeLessThan(0)
  // an off-centre blow does write the spin it caused, only the axis that changed
  const skew1:SpinBody={id:1,x:0,y:0,vx:1,vy:0,mass:1,radius:1},skew2:SpinBody={id:2,x:2.2,y:1,vx:-1,vy:0,mass:1,radius:1}
  const skew=stepSpinContacts([skew1,skew2],1,NO_RESIST).bodies
  expect(skew[0].wz).not.toBeUndefined()
  expect('wx' in skew[0]).toBe(false)
})
