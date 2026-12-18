import {test,expect} from 'bun:test'
import {advanceCollisions,type OrbitalBody} from '../../src/simulation/collisions'
import {createImpactDebris,FRACTURE_FRONT,impactOrigins} from '../../src/simulation/impactMotion'

// Earth and Mars in SI: metres, kilograms, metres per second.
const earth={id:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,radius:6.371e6,mass:5.972e24}
const mars={id:2,x:2e7,y:1.2e6,z:-.4e6,vx:-1.2e4,vy:0,vz:0,radius:3.3895e6,mass:6.417e23}
const shatter=(bodies:OrbitalBody[],seed=7,maxFragments=8)=>{
  const r=advanceCollisions(bodies,1000,{gravity:0,splitSpeed:1,maxFragments,seed,captureContact:true})
  const hit=r.impacts.find(h=>h.kind==='shatter')!
  return {hit,a:hit.incoming![0],b:hit.incoming![1]}
}
const sum=(xs:number[])=>xs.reduce((s,x)=>s+x,0)

test('a small parent supplies at most its own mass: no Mars-material rock larger than Mars, one mixed fragment',()=>{
  for(const seed of [1,7,19,52,301]){
    const {hit,a,b}=shatter([earth,mars],seed)
    const o=impactOrigins(hit.fragments,a,b)
    expect(o.constrained).toBe(true)
    expect(o.mass[0]/earth.mass).toBeCloseTo(1,12)
    expect(o.mass[1]/mars.mass).toBeCloseTo(1,12)
    expect(o.fragments.filter(f=>f.a>0&&f.a<1).length).toBeLessThanOrEqual(1)
    hit.fragments.forEach((f,k)=>{
      expect((1-o.fragments[k].a)*f.mass).toBeLessThanOrEqual(mars.mass*(1+1e-12))
      // A fragment shown as Mars has at least half its mass from Mars.
      if(o.fragments[k].source===1)expect(f.mass).toBeLessThanOrEqual(2*mars.mass*(1+1e-12))
    })
    // The alternating rule this replaces credits Mars with about half of the total mass.
    const alternating=sum(hit.fragments.filter((_,k)=>k%2).map(f=>f.mass))
    expect(alternating).toBeGreaterThan(2*mars.mass)
  }
})

test('swapping the parents or permuting the fragments mirrors the result exactly',()=>{
  const {hit,a,b}=shatter([earth,mars],19)
  const ab=impactOrigins(hit.fragments,a,b),ba=impactOrigins(hit.fragments,b,a)
  expect(ba.mass).toEqual([ab.mass[1],ab.mass[0]])
  ab.fragments.forEach((f,k)=>{expect(ba.fragments[k].a).toBe(1-f.a);expect(ba.fragments[k].source).toBe((1-f.source) as 0|1)})
  // The solver's own input order changes its fragments (seed, contact side); the budgets still hold.
  const {hit:hit2,a:a2,b:b2}=shatter([mars,earth],19),o2=impactOrigins(hit2.fragments,a2,b2)
  expect(o2.mass[0]/mars.mass).toBeCloseTo(1,12)
  expect(o2.mass[1]/earth.mass).toBeCloseTo(1,12)
  const reversed=[...hit.fragments].reverse(),r=impactOrigins(reversed,a,b)
  reversed.forEach((f,k)=>expect(r.fragments[k]).toEqual(ab.fragments[hit.fragments.indexOf(f)]))
  // Without ids the swap still mirrors up to rounding.
  const anon=({id:_,...p}:OrbitalBody)=>p
  const x=impactOrigins(hit.fragments,anon(a),anon(b)),y=impactOrigins(hit.fragments,anon(b),anon(a))
  x.fragments.forEach((f,k)=>expect(y.fragments[k].a).toBeCloseTo(1-f.a,12))
})

test('geometric ties share one fraction, and an exact half goes to the heavier parent, then the lower id',()=>{
  const a={id:5,x:-1,y:0,radius:1,mass:3},b={id:9,x:1,y:0,radius:1,mass:3}
  const tied=[{x:0,y:2,mass:2},{x:0,y:-2,mass:2},{x:0,y:4,mass:2}]
  const o=impactOrigins(tied,a,b)
  expect(o.fragments.map(f=>f.a)).toEqual([.5,.5,.5])
  expect(o.fragments.map(f=>f.source)).toEqual([0,0,0])
  expect(impactOrigins(tied,b,a).fragments.map(f=>f.source)).toEqual([1,1,1])
  expect(impactOrigins(tied,{...a,mass:2},{...b,mass:4}).fragments.map(f=>f.source)).toEqual([1,1,1])
  expect(impactOrigins(tied,{...a,mass:2},{...b,mass:4}).fragments.map(f=>f.a)).toEqual([1/3,1/3,1/3])
})

test('boundaries: missing masses, unusable positions, declared parents and inconsistent inputs',()=>{
  const a={id:1,x:0,y:0,radius:10,mass:8},b={id:2,x:15,y:0,radius:5,mass:1}
  const frags=[{x:-20,y:0,mass:3},{x:15,y:3,mass:3},{x:19,y:0,mass:3}]
  // Without masses: the unconstrained geometric limit, nearest parent in its own radii.
  const loose=impactOrigins(frags,{...a,mass:undefined},b)
  expect(loose.constrained).toBe(false)
  expect(loose.fragments.map(f=>f.a)).toEqual([1,0,0])
  // With masses: b may only supply 1 of 9, so it gets a third of the farthest fragment and nothing else.
  const tight=impactOrigins(frags,a,b)
  expect(tight.fragments.map(f=>f.a)).toEqual([1,1,2/3])
  expect(tight.fragments.map(f=>f.source)).toEqual([0,0,0])
  // A fragment with no usable position is an even mixture at the parents' ratio.
  const blind=impactOrigins([{x:NaN,y:0,mass:9}],a,b)
  expect(blind.fragments[0].a).toBeCloseTo(8/9,15)
  expect(impactOrigins(frags,{...a,radius:0},b).fragments.every(f=>Math.abs(f.a-8/9)<1e-15)).toBe(true)
  // A declared parent is kept and taken out of the budgets first.
  const tiles=impactOrigins([{x:30,y:0,mass:1,parent:1},{x:-20,y:0,mass:8,parent:2}],a,b)
  expect(tiles.fragments).toEqual([{a:1,source:0,known:true},{a:0,source:1,known:true}])
  const mixed=impactOrigins([{x:30,y:0,mass:1,parent:2},...frags.slice(0,2),{x:30,y:0,mass:2}],a,b)
  expect(mixed.fragments.map(f=>f.a)).toEqual([0,1,1,1])
  // Fragments that carry twice the parents' mass are scaled to the same ratio rather than overfilling one parent.
  const heavy=impactOrigins(frags.map(f=>({...f,mass:6})),a,b)
  expect(heavy.mass[0]/heavy.mass[1]).toBeCloseTo(8,12)
  expect(impactOrigins([],a,b)).toEqual({fragments:[],mass:[0,0],constrained:true})
  for(const f of tight.fragments)expect(f.a).toBeGreaterThanOrEqual(0)
})

test('breaking shells hand over to the same parent the host uses for material, also on replay',()=>{
  // A body ten times smaller breaks ten times faster. Only fragments whose dominant source is the small body can
  // have opened when its shell is gone, because the large shell has covered a tenth of its life.
  const big={id:3,x:0,y:0,z:0,vx:0,vy:0,vz:0,radius:10,mass:1000}
  const small={id:4,x:11,y:0,z:0,vx:-200,vy:0,vz:0,radius:1,mass:250}
  const {hit,a,b}=shatter([big,small],11,12)
  expect(hit.time).toBe(0)
  const origin=impactOrigins(hit.fragments,a,b).fragments
  const draw=()=>{
    const debris=createImpactDebris<OrbitalBody>()
    debris.add(hit,big,small,1,0)
    const lives:number[]=[];debris.draw(q=>q,()=>{})
    debris.sync(FRACTURE_FRONT*1/hit.normalSpeed*.9999)
    debris.draw(q=>q,s=>lives.push(s.fracture.progress))
    return {open:hit.fragments.map(f=>debris.fragment(f.id)!.opacity>0),lives}
  }
  const first=draw()
  expect(first.open).toEqual(origin.map(o=>o.source===1))
  expect(origin.some(o=>o.source===1)).toBe(true)
  expect(sum(hit.fragments.filter((_,k)=>origin[k].source===1).map(f=>f.mass))).toBeLessThanOrEqual(2*small.mass)
  expect(draw()).toEqual(first)
})

test('cost is a sort over the fragments',()=>{
  // The solver's largest shatter: 256 fragments on a Fibonacci sphere about the pair's centre of mass.
  const {a,b}=shatter([earth,mars],3),M=earth.mass+mars.mass,g=Math.PI*(3-Math.sqrt(5))
  const fragments=Array.from({length:256},(_,k)=>{
    const h=1-(2*k+1)/256,r=Math.sqrt(1-h*h)
    return {id:k,x:a.x+2e7*r*Math.cos(g*k),y:a.y+2e7*r*Math.sin(g*k),z:a.z!+2e7*h,mass:M*(.4+(k*37%101)/100)}
  })
  const scale=M/sum(fragments.map(f=>f.mass))
  for(const f of fragments)f.mass*=scale
  const t0=performance.now()
  let check=0
  for(let i=0;i<2000;i++)check+=impactOrigins(fragments,a,b).mass[1]
  const us=(performance.now()-t0)/2000*1000
  expect(check/2000/mars.mass).toBeCloseTo(1,9)
  expect(impactOrigins(fragments,a,b).fragments.filter(f=>f.a>0&&f.a<1).length).toBeLessThanOrEqual(1)
  console.log(`impactOrigins: 256 fragments, ${us.toFixed(1)} us per call`)
})
