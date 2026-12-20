/** Offline, deterministic bonded particle model. SI. No rendering or wall clock.
 * Central forces conserve all three angular momentum components. The lattice
 * is a discretization, not a validated planetary equation of state. */
export type ImpactVector = [number, number, number]
export interface ImpactAggregate {
  massKg:number
  radiusM:number
  positionM:ImpactVector
  velocityMs:ImpactVector
  spinRadS?:ImpactVector
  /** Cells along the diameter. Direct pair gravity costs O(N²) per step. */
  resolution:number
  /** Effective axial wave speed and tensile breaking strain. */
  waveSpeedMs:number
  failureStrain:number
}
interface Grain {
  source:number
  mass:number
  radius:number
  speed:number
  position:ImpactVector
  velocity:ImpactVector
  dissipatedJ:number
}
interface Link {a:number;b:number;rest:number;strain:number;broken:boolean}
export interface ImpactCheckpoint {
  version:1
  timeS:number
  steps:number
  gravity:number
  damping:number
  grains:Grain[]
  links:Link[]
}
const zero=():ImpactVector=>[0,0,0]
function add(a:ImpactVector,b:ImpactVector,k=1){
  for(let i=0;i<3;i++)a[i]+=k*b[i]
  return a
}
const sub=(a:ImpactVector,b:ImpactVector)=>add([...a],b,-1)
const dot=(a:ImpactVector,b:ImpactVector)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm=(a:ImpactVector)=>Math.sqrt(dot(a,a))
const cross=(a:ImpactVector,b:ImpactVector):ImpactVector=>[
  a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const positive=(v:number)=>Number.isFinite(v)&&v>0
const vector=(v:ImpactVector)=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
const limit=4096

export function seedImpact(bodies:readonly ImpactAggregate[],gravity=6.6743e-11,damping=.1):ImpactCheckpoint{
  const grains:Grain[]=[],links:Link[]=[]
  bodies.forEach((body,source)=>{
    const {resolution:n,radiusM:r,spinRadS:spin=zero()}=body
    if(!Number.isInteger(n)||n<1||n>18||![body.massKg,r,body.waveSpeedMs,body.failureStrain].every(positive)||
      ![body.positionM,body.velocityMs,spin].every(vector))throw RangeError('Invalid impact aggregate')
    const spacing=2*r/n, offsets:ImpactVector[]=[]
    const stride=n+2,plane=stride*stride,sites:number[]=[],at=new Int32Array(plane*stride).fill(-1)
    let site=0
    for(let i=1-n;i<n;i+=2)for(let j=1-n;j<n;j+=2)for(let k=1-n;k<n;k+=2){
      if(i*i+j*j+k*k<=n*n){
        site=((i+n+1)/2)*plane+((j+n+1)/2)*stride+(k+n+1)/2
        at[site]=offsets.length
        sites.push(site)
        offsets.push([i*r/n,j*r/n,k*r/n])
      }
    }
    if(grains.length+offsets.length>limit)throw RangeError('Direct gravity particle limit exceeded')
    const start=grains.length
    // Only axis and face diagonals fit the cutoff. Ascending padded
    // lattice offsets preserve the original (b,a) checkpoint order.
    const prior=[-plane-stride,-plane-1,-plane,-plane+1,-plane+stride,-stride-1,-stride,-stride+1,-1]
    offsets.forEach((offset,i)=>{
      grains.push({source,mass:body.massKg/offsets.length,radius:spacing/2,speed:body.waveSpeedMs,
        position:add([...body.positionM],offset),velocity:add([...body.velocityMs],cross(spin,offset)),dissipatedJ:0})
      for(const delta of prior){
        const j=at[sites[i]+delta]
        if(j<0)continue
        const rest=norm(sub(offset,offsets[j]))
        if(rest<1.5*spacing)links.push({a:start+j,b:start+i,rest,strain:body.failureStrain,broken:false})
      }
    })
  })
  const state:ImpactCheckpoint={version:1,timeS:0,steps:0,gravity,damping,grains,links}
  validate(state)
  return state
}
function validate(s:ImpactCheckpoint){
  if(s.version!==1||!Number.isSafeInteger(s.steps)||s.steps<0||!Number.isFinite(s.timeS)||s.timeS<0||
    !Number.isFinite(s.gravity)||s.gravity<0||!Number.isFinite(s.damping)||s.damping<0||s.damping>1||
    !s.grains.length||s.grains.length>limit)throw RangeError('Invalid impact checkpoint')
  for(const p of s.grains)if(![p.mass,p.radius,p.speed].every(positive)||!vector(p.position)||!vector(p.velocity)||
    !Number.isSafeInteger(p.source)||p.source<0||!Number.isFinite(p.dissipatedJ)||p.dissipatedJ<0)throw RangeError('Invalid grain')
  const seen=new Set<number>()
  for(const l of s.links){
    const key=l.a*limit+l.b
    if(!Number.isInteger(l.a)||!Number.isInteger(l.b)||l.a<0||l.a>=l.b||l.b>=s.grains.length||
      !positive(l.rest)||!positive(l.strain)||typeof l.broken!=='boolean'||seen.has(key)||
      s.grains[l.a].source!==s.grains[l.b].source)throw RangeError('Invalid bond')
    seen.add(key)
  }
}
function indexLinks(s:ImpactCheckpoint){
  const rows:Link[][]=Array.from({length:s.grains.length},()=>[])
  for(const l of s.links)rows[l.a].push(l)
  for(const row of rows)row.sort((a,b)=>a.b-b.b)
  return rows
}

// A pair carries either an intact spring or unilateral contact. When tension
// breaks a spring its stored work is booked once as irreversible energy.
function forces(s:ImpactCheckpoint,links:Link[][],fracture:boolean){
  const a=s.grains.map(zero),g=s.grains
  const contacts:number[]=[]
  let gravityJ=0,elasticJ=0
  for(let i=0;i<g.length;i++)for(let j=i+1,cursor=0;j<g.length;j++){
    const p=g[i],q=g[j],x=q.position[0]-p.position[0],y=q.position[1]-p.position[1],z=q.position[2]-p.position[2]
    const d2=x*x+y*y+z*z,h=p.radius+q.radius
    const soft2=d2+.01*h*h, potential=-s.gravity*p.mass*q.mass/Math.sqrt(soft2)
    gravityJ+=potential
    let f=-potential/soft2
    const l=links[i][cursor]?.b===j?links[i][cursor++]:undefined
    if(d2<h*h||(l&&!l.broken)){
      const d=Math.sqrt(d2)
      if(!d)throw RangeError('Coincident grain centres: reduce step or fix initial geometry')
      const rest=l&&!l.broken?l.rest:h,dx=d-rest
      const mu=p.mass/(1+p.mass/q.mass)
      const k=mu*(Math.min(p.speed,q.speed)/rest)**2,work=.5*k*dx*dx
      if(fracture&&l&&!l.broken&&dx>l.strain*rest){
        l.broken=true;p.dissipatedJ+=work/2;q.dissipatedJ+=work/2
      }else{
        contacts.push(i,j)
        elasticJ+=work
        f+=k*dx/d
      }
    }
    const u=f/p.mass,v=f/q.mass
    a[i][0]+=u*x;a[i][1]+=u*y;a[i][2]+=u*z
    a[j][0]-=v*x;a[j][1]-=v*y;a[j][2]-=v*z
  }
  return {a,gravityJ,elasticJ,contacts}
}

// Exact radial dashpot impulse. The lost kinetic energy goes into the two grains.
function damp(s:ImpactCheckpoint,pairs:number[],dt:number){
  if(!s.damping)return
  for(let n=0;n<pairs.length;n+=2){
    const p=s.grains[pairs[n]],q=s.grains[pairs[n+1]]
    const axis=sub(q.position,p.position),d=norm(axis)
    const speed=dot(sub(q.velocity,p.velocity),axis)/d
    if(speed>=0)continue
    const mu=p.mass/(1+p.mass/q.mass)
    const loss=-Math.expm1(-dt*s.damping*Math.min(p.speed,q.speed)/(p.radius+q.radius))
    const impulse=mu*speed*loss/d
    add(p.velocity,axis,impulse/p.mass)
    add(q.velocity,axis,-impulse/q.mass)
    const heat=.25*mu*speed**2*loss*(2-loss)
    p.dissipatedJ+=heat;q.dissipatedJ+=heat
  }
}

/** Velocity Verlet. Every yielded frame owns its state. Resume at a frame with
 * the same step cap and absolute end time. Stop iteration to cancel. */
export function* integrateImpact(input:ImpactCheckpoint,untilS:number,maxStepS:number,every=1){
  validate(input)
  if(!positive(maxStepS)||!Number.isFinite(untilS)||untilS<input.timeS||!Number.isSafeInteger(every)||every<1)
    throw RangeError('Invalid integration interval')
  const s=structuredClone(input),links=indexLinks(s)
  let f=forces(s,links,true)
  while(s.timeS<untilS){
    let dt=Math.min(maxStepS,untilS-s.timeS)
    const ref=s.grains[0].velocity
    s.grains.forEach((p,i)=>{
      dt=Math.min(dt,.08*p.radius/(p.speed+norm(sub(p.velocity,ref))+Math.sqrt(norm(f.a[i])*p.radius)))
    })
    if(!(s.timeS+dt>s.timeS))throw RangeError('Step underflow')
    s.grains.forEach((p,i)=>{
      add(p.velocity,f.a[i],dt/2)
      add(p.position,p.velocity,dt)
    })
    f=forces(s,links,true)
    s.grains.forEach((p,i)=>add(p.velocity,f.a[i],dt/2))
    damp(s,f.contacts,dt)
    s.timeS+=dt;s.steps++
    if(s.steps%every===0||s.timeS>=untilS){
      validate(s)
      yield structuredClone(s)
    }
  }
}

/** Connected components count surviving bonded material, not gravitationally bound clusters. */
export function inspectImpact(s:ImpactCheckpoint){
  validate(s)
  const {gravityJ,elasticJ}=forces(s,indexLinks(s),false)
  const momentum=zero(),angularMomentum=zero(),centreM=zero()
  let kineticJ=0,dissipatedJ=0,massKg=0,broken=0
  const parents=s.grains.map((_,i)=>i)
  function root(i:number){while(i!==parents[i])i=parents[i];return i}
  for(const l of s.links){
    if(l.broken)broken++
    else parents[root(l.a)]=root(l.b)
  }
  const fragments=new Map<number,number>()
  s.grains.forEach((p,i)=>{
    const id=root(i)
    fragments.set(id,(fragments.get(id)??0)+p.mass)
    massKg+=p.mass
    kineticJ+=.5*p.mass*dot(p.velocity,p.velocity)
    dissipatedJ+=p.dissipatedJ
    add(centreM,p.position,p.mass)
    add(momentum,p.velocity,p.mass)
    add(angularMomentum,cross(p.position,p.velocity),p.mass)
  })
  for(let i=0;i<3;i++)centreM[i]/=massKg
  return {massKg,centreM,momentum,angularMomentum,kineticJ,gravityJ,elasticJ,dissipatedJ,
    totalJ:kineticJ+gravityJ+elasticJ+dissipatedJ,broken,fragmentMassesKg:[...fragments.values()].sort((a,b)=>b-a)}
}
