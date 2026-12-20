import {expect,test} from 'bun:test'
import {E_MAX,MAX_PAIRS,ROLL_RES,debrisAngularMomentum,debrisAxes,debrisContact,debrisInertia,debrisKineticEnergy,debrisMomentum,debrisPairs,escapeSpeed,resolveDebris,resolveDebrisCopy,restitution,type DebrisBody} from '../../src/physics/impact/debrisContacts'

type Piece=DebrisBody
function piece(id:number,x:number,y:number,vx:number,vy:number,o:Partial<Piece>={}):Piece{
  return {id,x,y,vx,vy,mass:1,radius:10,angle:0,angularVelocity:0,aspect:1,...o}
}
const inertia=(p:Piece)=>{
  const k=Math.min(Math.max(p.aspect ?? 1,1),2),a=p.radius*Math.cbrt(k*k),b=p.radius/Math.cbrt(k)
  return p.mass*(a*a+b*b)/5
}
const momentum=(ps:Piece[])=>ps.reduce((s,p)=>[s[0]+p.mass*p.vx,s[1]+p.mass*p.vy,s[2]+p.mass*(p.vz ?? 0)],[0,0,0])
const angular=(ps:(Piece)[])=>ps.reduce((s,p)=>s+p.mass*(p.x*p.vy-p.y*p.vx)+inertia(p)*(p.angularVelocity ?? 0),0)
const energy=(ps:(Piece)[])=>ps.reduce((s,p)=>s+p.mass*(p.vx**2+p.vy**2+(p.vz ?? 0)**2)/2+inertia(p)*(p.angularVelocity ?? 0)**2/2,0)

test('head-on contact conserves momentum, angular momentum and never gains energy', () => {
  const ps=[piece(1,0,0,40,5,{aspect:1.6,angle:.3}),piece(2,21.5,2,-30,0,{aspect:1.3,angle:1.1,mass:2})]
  const p0=momentum(ps),l0=angular(ps),e0=energy(ps)
  expect(resolveDebris(ps,0)).toBe(true)
  const p1=momentum(ps)
  for(let k=0;k<3;k++)expect(p1[k]).toBeCloseTo(p0[k],9)
  expect(angular(ps)).toBeCloseTo(l0,6)
  expect(energy(ps)).toBeLessThanOrEqual(e0*(1+1e-9))
})

test('the same axis ratio touches earlier end-on than broadside', () => {
  // Centre distance 25: two aspect-2 pieces reach 15.9 each along their long axes, only 6.3 across them.
  const end=[piece(1,0,0,10,0,{aspect:2}),piece(2,25,0,-10,0,{aspect:2})]
  const side=[piece(1,0,0,10,0,{aspect:2,angle:Math.PI/2}),piece(2,25,0,-10,0,{aspect:2,angle:Math.PI/2})]
  expect(resolveDebris(end,0)).toBe(true)
  expect(resolveDebris(side,0)).toBe(false)
  expect(side[0].vx).toBe(10)
})

test('an off-centre glancing blow spins both pieces and moves orbital angular momentum into spin', () => {
  const ps=[piece(1,0,0,60,0,{aspect:1.5}),piece(2,18,-6,0,0,{aspect:1.5,angle:.7})]
  const l0=angular(ps)
  expect(resolveDebris(ps,0)).toBe(true)
  expect(Math.abs(ps[0].angularVelocity!)+Math.abs(ps[1].angularVelocity!)).toBeGreaterThan(.01)
  expect(angular(ps)).toBeCloseTo(l0,5)
})

test('slow bound approach aggregates, fast approach rebounds with restitution below the maximum', () => {
  const gravity=800000
  const slow=[piece(1,0,0,.5,0,{mass:50}),piece(2,19.9,0,-.5,0,{mass:50})]
  resolveDebris(slow,gravity)
  const closing=slow[0].vx-slow[1].vx
  expect(Math.abs(closing)).toBeLessThan(1e-6) // perfectly inelastic along the normal
  const fast=[piece(1,0,0,2000,0,{mass:1}),piece(2,19.9,0,-2000,0,{mass:1})]
  resolveDebris(fast,gravity)
  const separation=fast[1].vx-fast[0].vx
  expect(separation).toBeGreaterThan(0)
  expect(separation).toBeLessThanOrEqual(E_MAX*4000+1e-9)
})

test('restitution grows with speed above the escape speed', () => {
  const run=(v:number)=>{
    const ps=[piece(1,0,0,v,0,{mass:1}),piece(2,19.9,0,-v,0,{mass:1})]
    resolveDebris(ps,1000)
    return (ps[1].vx-ps[0].vx)/(2*v)
  }
  const a=run(5),b=run(10),c=run(100)
  expect(a).toBeLessThan(b)
  expect(b).toBeLessThan(c)
  expect(c).toBeLessThanOrEqual(E_MAX)
})

test('overlap is removed about the centre of mass without changing momentum', () => {
  const ps=[piece(1,0,0,0,0,{mass:3}),piece(2,12,0,0,0,{mass:1})]
  const cx=(3*0+12)/4
  expect(resolveDebris(ps,0)).toBe(true)
  expect((3*ps[0].x+ps[1].x)/4).toBeCloseTo(cx,9)
  expect(ps[1].x-ps[0].x).toBeGreaterThan(12)
})

test('pieces without a valid aspect, pinned pieces and spheres of other kinds are left untouched', () => {
  const a=piece(1,0,0,40,0,{aspect:undefined}),b=piece(2,15,0,-40,0,{aspect:undefined})
  const c=piece(3,0,0,40,0,{aspect:.5}),d=piece(4,15,0,-40,0,{aspect:Number.NaN})
  const e=piece(5,0,0,40,0,{pinned:true}),f=piece(6,15,0,-40,0)
  const ps=[a,b,c,d,e,f],before=JSON.stringify(ps)
  expect(resolveDebris(ps,1000)).toBe(false)
  expect(JSON.stringify(ps)).toBe(before)
  // A valid piece in contact with an ineligible one is also unchanged.
  const g=piece(7,0,0,40,0),h=piece(8,15,0,-40,0,{aspect:undefined})
  const hb=JSON.stringify(h)
  expect(resolveDebris([g,h],0)).toBe(false)
  expect(JSON.stringify(h)).toBe(hb)
})

test('non-finite or degenerate pieces cannot poison the others', () => {
  const bad=[piece(1,Number.NaN,0,1,0),piece(2,0,0,Number.POSITIVE_INFINITY,0),piece(3,0,0,0,0,{mass:0}),piece(4,0,0,0,0,{radius:-1}),
    piece(5,0,0,0,0,{angle:Number.NaN})]
  const good=[piece(10,0,0,30,0),piece(11,19,0,-30,0)]
  expect(resolveDebris([...bad,...good],1e5)).toBe(true)
  for(const p of good)for(const v of [p.x,p.y,p.vx,p.vy,p.angularVelocity!])expect(Number.isFinite(v)).toBe(true)
  expect(Number.isNaN(bad[0].x)).toBe(true)
  // Coincident centres and a zero gravity are safe.
  const same=[piece(20,5,5,1,0,{aspect:1.5}),piece(21,5,5,-1,0,{aspect:1.5})]
  resolveDebris(same,Number.NaN)
  for(const p of same)for(const v of [p.x,p.y,p.vx,p.vy])expect(Number.isFinite(v)).toBe(true)
})

test('the result does not depend on array order and repeats exactly', () => {
  const make=()=>Array.from({length:24},(_,i)=>piece(i+1,(i%6)*17+((i*7)%5),Math.floor(i/6)*17+((i*3)%4),((i*13)%9)-4,((i*5)%7)-3,
    {aspect:1+(i%5)/4,angle:i*.4,mass:1+i%3}))
  const a=make(),b=make().reverse()
  resolveDebris(a,5e4);resolveDebris(b,5e4)
  const key=(ps:Piece[])=>JSON.stringify(ps.slice().sort((p,q)=>p.id-q.id))
  expect(key(b)).toBe(key(a))
  const c=make();resolveDebris(c,5e4)
  expect(key(c)).toBe(key(a))
})

test('three-dimensional contacts conserve momentum and write depth only where it exists', () => {
  const ps=[piece(1,0,0,30,0,{z:0,vz:0,aspect:1.4}),piece(2,16,0,-30,0,{z:6,vz:2,aspect:1.4,angle:.5})]
  const flat=[piece(3,100,0,0,0),piece(4,300,0,0,0)]
  const p0=momentum(ps)
  expect(resolveDebris([...ps,...flat],0)).toBe(true)
  const p1=momentum(ps)
  for(let k=0;k<3;k++)expect(p1[k]).toBeCloseTo(p0[k],9)
  expect(flat[0].z).toBeUndefined()
})

test('a dense cluster stays bounded in time and stays finite', () => {
  const n=3000,ps=Array.from({length:n},(_,i)=>piece(i+1,(i%55)*9,Math.floor(i/55)*9,((i*7)%11)-5,((i*3)%13)-6,{aspect:1+(i%4)/3,angle:i}))
  const start=performance.now()
  expect(resolveDebris(ps,1e5)).toBe(true)
  expect(performance.now()-start).toBeLessThan(3000)
  expect(MAX_PAIRS).toBeGreaterThan(0)
  for(const p of ps)for(const v of [p.x,p.y,p.vx,p.vy,p.angularVelocity!])expect(Number.isFinite(v)).toBe(true)
  // Everything sitting on one x column cannot defeat the broad phase.
  const column=Array.from({length:3000},(_,i)=>piece(i+1,0,i*30,0,0,{aspect:1.5}))
  const t=performance.now()
  expect(resolveDebris(column,1e5)).toBe(false)
  expect(performance.now()-t).toBeLessThan(3000)
})

test('a column of pieces on one x line still resolves contacts at its far end', () => {
  const column=Array.from({length:3000},(_,i)=>piece(i+1,0,i*30,0,0,{aspect:1.5}))
  column[2999].y=column[2998].y+15
  column[2998].vy=5
  const start=performance.now()
  expect(resolveDebris(column,0)).toBe(true)
  expect(performance.now()-start).toBeLessThan(3000)
  expect(column[2999].vy-column[2998].vy).toBeGreaterThanOrEqual(-1e-9)
  expect(column[2998].vy).toBeLessThan(5)
})

test('when contacts exceed the pair budget the deepest ones are kept, not the lowest ids', () => {
  // Hex lattice of overlapping pieces gives more candidate pairs than MAX_PAIRS; the deep sentinel pair has the highest ids and sits far right.
  const lattice=Array.from({length:4000},(_,i)=>piece(i+1,(i%64)*12+(Math.floor(i/64)%2)*6,Math.floor(i/64)*10.4,0,0))
  const a=piece(4001,5000,0,0,0),b=piece(4002,5002,0,0,0)
  expect(resolveDebris([...lattice,a,b],0)).toBe(true)
  expect(b.x-a.x).toBeGreaterThan(19)
})

test('pieces sharing an id are skipped in either array order while unique pieces still collide', () => {
  const make=()=>[piece(1,0,0,40,0),piece(1,15,0,-40,0),piece(2,15,3,-40,0),piece(7,200,0,30,0),piece(8,219,0,-30,0)]
  const a=make(),b=make().reverse()
  expect(resolveDebris(a,0)).toBe(true)
  expect(resolveDebris(b,0)).toBe(true)
  const key=(ps:Piece[])=>JSON.stringify(ps.slice().sort((p,q)=>p.id-q.id||p.x-q.x))
  expect(key(b)).toBe(key(a))
  expect(a.slice(0,3).map(p=>p.vx)).toEqual([40,-40,-40])
  expect(a[4].vx).toBeGreaterThan(a[3].vx)
})

test('a tiny fast fragment whose spin would exceed the limit still collides through a central impulse', () => {
  const big=piece(1,0,0,0,0,{mass:100}),bit=piece(2,9.9995,.1,-3000,0,{mass:1e-3,radius:.003,aspect:2,angle:.9})
  const ps=[big,bit],p0=momentum(ps),l0=angular(ps),e0=energy(ps)
  expect(resolveDebris(ps,0)).toBe(true)
  expect(bit.vx).toBeGreaterThan(0)
  expect(bit.angularVelocity).toBe(0)
  const p1=momentum(ps)
  for(let k=0;k<3;k++)expect(p1[k]).toBeCloseTo(p0[k],6)
  expect(angular(ps)).toBeCloseTo(l0,4)
  expect(energy(ps)).toBeLessThanOrEqual(e0*(1+1e-9))
})

test('bound contacts damp relative rolling and conserve angular momentum', () => {
  // Counter-rotating spheres touch with no slip at the contact point, so only rolling resistance acts on the spins.
  const ps=[piece(1,0,0,10,0,{angularVelocity:2}),piece(2,19.9,0,-10,0,{angularVelocity:-2})]
  const l0=angular(ps),e0=energy(ps)
  expect(resolveDebris(ps,8e6)).toBe(true)
  const jn=10 // closing speed 20, unit masses, no lever arm along the centre line
  const dw=ROLL_RES*jn*10/(0.4*100)
  expect(ps[0].angularVelocity!).toBeCloseTo(2-dw,9)
  expect(ps[1].angularVelocity!).toBeCloseTo(-2+dw,9)
  expect(Math.abs(ps[1].angularVelocity!-ps[0].angularVelocity!)).toBeLessThan(4)
  expect(angular(ps)).toBeCloseTo(l0,6)
  expect(energy(ps)).toBeLessThan(e0)
})

test('restitution is continuous at the lowest rebound speed, with and without gravity', () => {
  const rebound=(closing:number,gravity:number)=>{
    const ps=[piece(1,0,0,closing/2,0),piece(2,19.9,0,-closing/2,0)]
    resolveDebris(ps,gravity)
    return (ps[1].vx-ps[0].vx)/closing
  }
  // The floor is 1e-3 times the surface distance, 0.02 here.
  for(const g of [0,1e-9]){
    expect(rebound(0.0199,g)).toBe(0)
    expect(rebound(0.0201,g)).toBeLessThan(0.01)
    expect(rebound(1,g)).toBeGreaterThan(0.55)
  }
})

test('the friction coefficient follows the restitution instead of jumping at the bound-contact limit', () => {
  // Gravity 125 puts the escape speed at 5. A fast sliding contact is friction-limited on both sides of it.
  const slip=(closing:number)=>{
    const ps=[piece(1,0,0,closing/2,20),piece(2,19.9,0,-closing/2,-20)]
    resolveDebris(ps,125)
    const cx=(ps[0].x+ps[1].x)/2
    return (ps[1].vy+ps[1].angularVelocity!*(cx-ps[1].x))-(ps[0].vy+ps[0].angularVelocity!*(cx-ps[0].x))
  }
  expect(Math.abs(slip(5.1)-slip(4.9))).toBeLessThan(2)
})

test('coincident pieces separate in id-dependent directions that do not depend on array order', () => {
  const dirs=new Set<string>()
  for(let k=0;k<6;k++){
    const a=piece(2*k+1,0,0,0,0),b=piece(2*k+2,0,0,0,0)
    const forward=[a,b],backward=[piece(2*k+2,0,0,0,0),piece(2*k+1,0,0,0,0)]
    expect(resolveDebris(forward,0)).toBe(true)
    resolveDebris(backward,0)
    expect(backward[1].x).toBe(a.x);expect(backward[1].y).toBe(a.y)
    expect((a.x+b.x)).toBeCloseTo(0,9);expect((a.y+b.y)).toBeCloseTo(0,9)
    dirs.add(Math.atan2(b.y-a.y,b.x-a.x).toFixed(1))
  }
  expect(dirs.size).toBeGreaterThan(3)
})

test('an impulse travels along a chain whose ids run against the sweep direction', () => {
  const n=8,ps=Array.from({length:n},(_,i)=>piece(n-i,i*19.9,0,i===0?50:0,0))
  const p0=momentum(ps)
  expect(resolveDebris(ps,0)).toBe(true)
  let worst=-Infinity
  for(let k=0;k+1<n;k++)worst=Math.max(worst,ps[k].vx-ps[k+1].vx)
  expect(worst).toBeLessThan(2)
  expect(momentum(ps)[0]).toBeCloseTo(p0[0],9)
})

test('a spin that a contact leaves unchanged is not written back, so a piece keeps following its ambient spin', () => {
    const ps=[piece(1,0,0,0,0,{spin:.5,angularVelocity:undefined,z:0,vz:20}),piece(2,0,0,0,0,{spin:.5,angularVelocity:undefined,z:19,vz:-20})]
  expect(resolveDebris(ps,0)).toBe(true)
  expect(ps[0].vz).toBeLessThan(0)
  expect(ps[0].angularVelocity).toBeUndefined()
  expect(ps[1].angularVelocity).toBeUndefined()
})

test('read-only helpers agree with the solver: axes, inertia, escape speed, contact and pairs', () => {
  const p=piece(1,0,0,0,0,{aspect:2,angle:0})
  const ax=debrisAxes(p)!
  expect(ax.a).toBeCloseTo(10*Math.cbrt(4),12);expect(ax.b).toBeCloseTo(10/Math.cbrt(2),12)
  expect(debrisInertia(p)).toBeCloseTo((ax.a**2+ax.b**2)/5,12)
  expect(debrisAxes(piece(2,0,0,0,0,{aspect:undefined}))).toBeNull()
  expect(escapeSpeed(125,1,1,19.9)).toBeCloseTo(Math.sqrt(2*125*2/19.9),12)
  expect(escapeSpeed(0,1,1,19.9)).toBe(0)
  const c=debrisContact(piece(1,0,0,0,0),piece(2,19,0,0,0))!
  expect(c.depth).toBeCloseTo(1,12);expect(c.normal[0]).toBeCloseTo(1,12);expect(c.point[0]).toBeCloseTo(9.5,12)
  expect(debrisContact(piece(1,0,0,0,0),piece(2,25,0,0,0))).toBeNull()
  expect(debrisPairs([piece(5,40,0,0,0),piece(1,0,0,0,0),piece(2,15,0,0,0),piece(3,15,0,0,0,{aspect:undefined})])).toEqual([[1,2]])
  expect(restitution(1,0,20)).toBeGreaterThan(0.55);expect(restitution(0.01,0,20)).toBe(0)
})

test('conservation diagnostics match a hand computation and the non-mutating variant leaves inputs alone', () => {
  const ps=[piece(1,0,0,40,5,{aspect:1.6,angle:.3}),piece(2,21.5,2,-30,0,{aspect:1.3,angle:1.1,mass:2})]
  expect(debrisMomentum(ps)).toEqual([40-60,5,0])
  const before=JSON.stringify(ps),l0=debrisAngularMomentum(ps),e0=debrisKineticEnergy(ps)
  const out=resolveDebrisCopy(ps,0)
  expect(out.changed).toBe(true)
  expect(JSON.stringify(ps)).toBe(before)
  expect(debrisAngularMomentum(out.pieces)).toBeCloseTo(l0,6)
  expect(debrisKineticEnergy(out.pieces)).toBeLessThanOrEqual(e0*(1+1e-9))
  expect(out.pieces.map(p=>p.id)).toEqual([1,2])
})
