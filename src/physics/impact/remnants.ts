/** Remnant analysis of an offline ImpactCheckpoint. SI, deterministic, read only.
 * Surviving bonds, gravitational binding, spin, ejecta orbits and reaccretion are
 * reported separately. The checkpoint is never mutated; every result owns its data.
 * Point-mass two-body formulas are used outside the clumps and ignore the softening
 * and the tidal field of third bodies. Nothing here is a validated planetary model. */
import type {ImpactCheckpoint,ImpactVector} from './offline'

type V=ImpactVector
type Grain=ImpactCheckpoint['grains'][number]
const zero=():V=>[0,0,0]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm=(a:V)=>Math.sqrt(dot(a,a))
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const diff=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const positive=(v:number)=>Number.isFinite(v)&&v>0
const finiteVector=(v:V)=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
const TWO_PI=2*Math.PI

function check(cp:ImpactCheckpoint){
  if(!cp||cp.version!==1||!Array.isArray(cp.grains)||!Array.isArray(cp.links)||!cp.grains.length||
    !Number.isFinite(cp.gravity)||cp.gravity<0)throw RangeError('Invalid impact checkpoint')
  const n=cp.grains.length
  for(const p of cp.grains)if(![p.mass,p.radius].every(positive)||!finiteVector(p.position)||!finiteVector(p.velocity))
    throw RangeError('Invalid grain')
  for(const l of cp.links)if(!Number.isInteger(l.a)||!Number.isInteger(l.b)||l.a<0||l.a>=l.b||l.b>=n||typeof l.broken!=='boolean')
    throw RangeError('Invalid bond')
}
function pick(cp:ImpactCheckpoint,ids?:readonly number[]){
  const n=cp.grains.length
  if(!ids)return Array.from({length:n},(_,i)=>i)
  const seen=new Set<number>()
  for(const i of ids){
    if(!Number.isInteger(i)||i<0||i>=n||seen.has(i))throw RangeError('Invalid grain selection')
    seen.add(i)
  }
  if(!ids.length)throw RangeError('Empty grain selection')
  return [...ids].sort((a,b)=>a-b)
}
function body(g:readonly Grain[],ids:readonly number[]){
  const centreM=zero(),velocityMs=zero()
  let massKg=0
  for(const i of ids){
    const p=g[i]
    massKg+=p.mass
    for(let k=0;k<3;k++){centreM[k]+=p.mass*p.position[k];velocityMs[k]+=p.mass*p.velocity[k]}
  }
  for(let k=0;k<3;k++){centreM[k]/=massKg;velocityMs[k]/=massKg}
  return {massKg,centreM,velocityMs}
}
// Same softening as the integrator's pair gravity, so binding is judged by the dynamics that ran.
const soft=(p:Grain,q:Grain)=>{
  const d2=(p.position[0]-q.position[0])**2+(p.position[1]-q.position[1])**2+(p.position[2]-q.position[2])**2
  return Math.sqrt(d2+.01*(p.radius+q.radius)**2)
}
function sorted(groups:number[][]){
  return groups.sort((a,b)=>a[0]-b[0])
}

export interface RemnantOptions{
  /** Seed linking distance as a multiple of the sum of two grain radii. Default 1.5. */
  linkFactor?:number
  /** Smallest group counted as a clump. Default 2. */
  minGrains?:number
}
function settings(o:RemnantOptions){
  const linkFactor=o.linkFactor??1.5,minGrains=o.minGrains??2
  if(!positive(linkFactor)||!Number.isInteger(minGrains)||minGrains<1)throw RangeError('Invalid remnant options')
  return {linkFactor,minGrains}
}

// ---------------------------------------------------------------- 1. surviving bonds
export interface BondedFragment{
  grains:number[]
  massKg:number
  centreM:V
  velocityMs:V
  /** Intact springs inside the fragment. */
  bonds:number
  /** Mass contributed by each original aggregate, indexed by Grain.source. */
  sourceMassKg:number[]
}
function bondLabels(cp:ImpactCheckpoint){
  const parent=cp.grains.map((_,i)=>i)
  const root=(i:number)=>{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  for(const l of cp.links)if(!l.broken){
    const a=root(l.a),b=root(l.b)
    if(a!==b)parent[Math.max(a,b)]=Math.min(a,b)
  }
  return cp.grains.map((_,i)=>root(i))
}
/** Connected components of unbroken springs, largest first. Singletons are fragments too. */
export function bondedFragments(cp:ImpactCheckpoint):BondedFragment[]{
  check(cp)
  const label=bondLabels(cp),groups=new Map<number,number[]>()
  label.forEach((r,i)=>{const list=groups.get(r);if(list)list.push(i);else groups.set(r,[i])})
  const bonds=new Map<number,number>()
  for(const l of cp.links)if(!l.broken)bonds.set(label[l.a],(bonds.get(label[l.a])??0)+1)
  const sources=1+Math.max(...cp.grains.map(p=>p.source))
  return [...groups.entries()].map(([r,grains])=>{
    const sourceMassKg=Array<number>(sources).fill(0)
    for(const i of grains)sourceMassKg[cp.grains[i].source]+=cp.grains[i].mass
    return {grains,...body(cp.grains,grains),bonds:bonds.get(r)??0,sourceMassKg}
  }).sort((a,b)=>b.massKg-a.massKg||a.grains[0]-b.grains[0])
}

// ---------------------------------------------------------------- 2. iterative unbinding
export interface BoundCluster{
  grains:number[]
  massKg:number
  centreM:V
  velocityMs:V
  /** Kinetic energy about the cluster centre of mass. */
  internalKineticJ:number
  /** Softened pair gravity among members only. Elastic and contact energy are excluded. */
  potentialJ:number
  energyJ:number
  /** 2K/|U|; 1 is virial equilibrium. */
  virialRatio:number
  /** Largest centre distance plus that grain's radius. */
  extentM:number
}
export interface BoundSet{
  clusters:BoundCluster[]
  /** Grains in no bound clump. */
  free:number[]
  /** Cluster index per grain, -1 when free. */
  clusterOf:number[]
  /** Passes that removed at least one grain, summed over all candidate groups. */
  passes:number
}
function linkGroups(g:readonly Grain[],ids:readonly number[],factor:number){
  const maxR=Math.max(...ids.map(i=>g[i].radius)),cell=factor*2*maxR
  const parent=new Map<number,number>(ids.map(i=>[i,i]))
  const root=(i:number)=>{
    let r=i
    while(parent.get(r)!==r)r=parent.get(r)!
    while(parent.get(i)!==r){const next=parent.get(i)!;parent.set(i,r);i=next}
    return r
  }
  const key=(x:number,y:number,z:number)=>`${x},${y},${z}`
  const cells=new Map<string,number[]>()
  const at=(i:number)=>g[i].position.map(c=>Math.floor(c/cell)) as V
  for(const i of ids){
    const [x,y,z]=at(i),k=key(x,y,z),list=cells.get(k)
    if(list)list.push(i);else cells.set(k,[i])
  }
  for(const i of ids){
    const [x,y,z]=at(i),p=g[i]
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
      for(const j of cells.get(key(x+dx,y+dy,z+dz))??[]){
        if(j<=i)continue
        const q=g[j]
        if(norm(diff(p.position,q.position))<=factor*(p.radius+q.radius)){
          const a=root(i),b=root(j)
          if(a!==b)parent.set(Math.max(a,b),Math.min(a,b))
        }
      }
    }
  }
  const groups=new Map<number,number[]>()
  for(const i of [...ids].sort((a,b)=>a-b)){
    const r=root(i),list=groups.get(r)
    if(list)list.push(i);else groups.set(r,[i])
  }
  return sorted([...groups.values()])
}
function unbind(g:readonly Grain[],ids:readonly number[],gravity:number,minGrains:number){
  const n=ids.length,phi=new Float64Array(n),alive=new Array<boolean>(n).fill(true)
  for(let a=0;a<n;a++)for(let b=a+1;b<n;b++){
    const p=g[ids[a]],q=g[ids[b]],s=soft(p,q)
    phi[a]-=gravity*q.mass/s
    phi[b]-=gravity*p.mass/s
  }
  let count=n,passes=0
  while(count>0){
    const live=ids.filter((_,a)=>alive[a])
    const {velocityMs}=body(g,live)
    const drop:number[]=[]
    for(let a=0;a<n;a++)if(alive[a]){
      const v=diff(g[ids[a]].velocity,velocityMs)
      if(.5*dot(v,v)+phi[a]>0)drop.push(a)
    }
    if(!drop.length)break
    passes++
    for(const d of drop){alive[d]=false;count--}
    for(const d of drop)for(let a=0;a<n;a++)if(alive[a])phi[a]+=gravity*g[ids[d]].mass/soft(g[ids[a]],g[ids[d]])
    if(count<minGrains){alive.fill(false);count=0;break}
  }
  return {kept:ids.filter((_,a)=>alive[a]),removed:ids.filter((_,a)=>!alive[a]),passes}
}
function summarize(cp:ImpactCheckpoint,grains:number[]):BoundCluster{
  const g=cp.grains,b=body(g,grains)
  let internalKineticJ=0,potentialJ=0,extentM=0
  for(let a=0;a<grains.length;a++){
    const p=g[grains[a]],v=diff(p.velocity,b.velocityMs)
    internalKineticJ+=.5*p.mass*dot(v,v)
    extentM=Math.max(extentM,norm(diff(p.position,b.centreM))+p.radius)
    for(let c=a+1;c<grains.length;c++){
      const q=g[grains[c]]
      potentialJ-=cp.gravity*p.mass*q.mass/soft(p,q)
    }
  }
  return {grains,...b,internalKineticJ,potentialJ,energyJ:internalKineticJ+potentialJ,
    virialRatio:potentialJ?2*internalKineticJ/-potentialJ:Infinity,extentM}
}
/** Gravitationally bound clumps found without looking at bonds. Touching grains seed
 * candidate groups; each is unbound iteratively: a grain leaves when its kinetic energy
 * about the current centre of mass exceeds its potential from the remaining members,
 * and the loop repeats until no grain leaves. Removed grains are regrouped and retried. */
export function boundClusters(cp:ImpactCheckpoint,options:RemnantOptions={}):BoundSet{
  check(cp)
  const {linkFactor,minGrains}=settings(options),g=cp.grains
  const stack=linkGroups(g,g.map((_,i)=>i),linkFactor).reverse()
  const found:number[][]=[]
  let passes=0
  while(stack.length){
    const group=stack.pop()!
    if(group.length<minGrains)continue
    const r=unbind(g,group,cp.gravity,minGrains)
    passes+=r.passes
    // A connected group with no bound core is released whole; regrouping it would loop forever.
    if(r.removed.length&&r.kept.length)stack.push(...linkGroups(g,r.removed,linkFactor).reverse())
    if(r.kept.length)found.push(r.kept)
  }
  const clusters=found.map(grains=>summarize(cp,grains)).sort((a,b)=>b.massKg-a.massKg||a.grains[0]-b.grains[0])
  const clusterOf=g.map(()=>-1)
  clusters.forEach((c,k)=>c.grains.forEach(i=>{clusterOf[i]=k}))
  return {clusters,free:clusterOf.flatMap((k,i)=>k<0?[i]:[]),clusterOf,passes}
}

// ---------------------------------------------------------------- 3. bonds versus gravity
export type CohesionClass='coherent'|'rubble'|'cohesive-only'|'free'
export interface CohesionOptions extends RemnantOptions{
  /** A clump is a rubble pile when its largest bonded piece holds less than this share. Default 0.5. */
  rubbleThreshold?:number
}
export interface CohesionCluster{
  cluster:number
  massKg:number
  /** Mass of members that still sit in a bonded piece of two or more grains. */
  bondedMassKg:number
  /** Largest bonded piece among the members, counting member grains only. */
  monolithKg:number
  monolithFraction:number
  rubblePile:boolean
}
export interface CohesionReport{
  /** coherent: bound and bonded. rubble: bound with every bond broken. cohesive-only: bonded but not
   * gravitationally bound, so only springs hold it. free: neither. */
  classes:CohesionClass[]
  massKg:Record<CohesionClass,number>
  clusters:CohesionCluster[]
}
export function classifyCohesion(cp:ImpactCheckpoint,options:CohesionOptions={}):CohesionReport{
  check(cp)
  const threshold=options.rubbleThreshold??.5
  if(!(threshold>0&&threshold<=1))throw RangeError('Invalid rubble threshold')
  const set=boundClusters(cp,options),label=bondLabels(cp),size=new Map<number,number>()
  for(const r of label)size.set(r,(size.get(r)??0)+1)
  const massKg:Record<CohesionClass,number>={coherent:0,rubble:0,'cohesive-only':0,free:0}
  const classes=cp.grains.map((p,i):CohesionClass=>{
    const bonded=size.get(label[i])!>1,bound=set.clusterOf[i]>=0
    const c=bound?bonded?'coherent':'rubble':bonded?'cohesive-only':'free'
    massKg[c]+=p.mass
    return c
  })
  const clusters=set.clusters.map((c,cluster):CohesionCluster=>{
    const piece=new Map<number,number>()
    let bondedMassKg=0
    for(const i of c.grains){
      piece.set(label[i],(piece.get(label[i])??0)+cp.grains[i].mass)
      if(size.get(label[i])!>1)bondedMassKg+=cp.grains[i].mass
    }
    const monolithKg=Math.max(...piece.values())
    return {cluster,massKg:c.massKg,bondedMassKg,monolithKg,monolithFraction:monolithKg/c.massKg,
      rubblePile:monolithKg/c.massKg<threshold}
  })
  return {classes,massKg,clusters}
}

// ---------------------------------------------------------------- 4. hierarchical bound pairs
export interface PairBody{massKg:number;centreM:V;velocityMs:V;radiusM:number}
export interface PairOrbit{
  separationM:number
  relativeSpeedMs:number
  /** Two-body orbital energy, 0.5 mu v^2 - G m1 m2 / d, negative when bound. */
  bindingJ:number
  specificEnergyJkg:number
  semiMajorAxisM:number
  eccentricity:number
  periapsisM:number
  apoapsisM:number
  periodS:number
  /** Centre separation is below the sum of the enclosing radii; point-mass elements are unreliable. */
  overlapping:boolean
}
export interface PairNode{
  index:number
  /** Input body indices below this node. */
  leaves:number[]
  children:[number,number]|null
  massKg:number
  centreM:V
  velocityMs:V
  radiusM:number
  orbit:PairOrbit|null
}
export interface PairTree{nodes:PairNode[];roots:number[]}
function kepler(gravity:number,m1:number,m2:number,r:V,v:V){
  const mu=gravity*(m1+m2),d=norm(r),h=cross(r,v),h2=dot(h,h),speed=norm(v)
  const eps=.5*speed*speed-mu/d
  const e=Math.sqrt(Math.max(0,1+2*eps*h2/(mu*mu)))
  return {mu,d,eps,e,h2,speed,
    a:eps<0?-mu/(2*eps):Infinity,
    rp:h2/(mu*(1+e)),
    reduced:m1*m2/(m1+m2)}
}
/** Greedy dendrogram: repeatedly merge the most tightly bound pair (lowest two-body energy)
 * of the remaining bodies into one point mass at their centre of mass, until no pair is bound.
 * Unbound bodies and groups are roots. Pass clusters through pairBodies. */
export function hierarchicalPairs(bodies:readonly PairBody[],gravity:number):PairTree{
  if(!bodies.length||!Number.isFinite(gravity)||gravity<=0)throw RangeError('Invalid pair input')
  for(const b of bodies)if(!positive(b.massKg)||!Number.isFinite(b.radiusM)||b.radiusM<0||!finiteVector(b.centreM)||!finiteVector(b.velocityMs))
    throw RangeError('Invalid pair body')
  const nodes:PairNode[]=bodies.map((b,index)=>({index,leaves:[index],children:null,massKg:b.massKg,
    centreM:[...b.centreM],velocityMs:[...b.velocityMs],radiusM:b.radiusM,orbit:null}))
  let active=nodes.map(n=>n.index)
  for(;;){
    let best:{a:number;b:number;energy:number}|null=null
    for(let x=0;x<active.length;x++)for(let y=x+1;y<active.length;y++){
      const p=nodes[active[x]],q=nodes[active[y]]
      const r=diff(q.centreM,p.centreM)
      if(!norm(r))continue
      const k=kepler(gravity,p.massKg,q.massKg,r,diff(q.velocityMs,p.velocityMs))
      if(k.eps>=0)continue
      const energy=k.reduced*k.eps
      if(!best||energy<best.energy)best={a:active[x],b:active[y],energy}
    }
    if(!best)break
    const p=nodes[best.a],q=nodes[best.b],massKg=p.massKg+q.massKg
    const centreM=zero(),velocityMs=zero()
    for(let k=0;k<3;k++){
      centreM[k]=(p.massKg*p.centreM[k]+q.massKg*q.centreM[k])/massKg
      velocityMs[k]=(p.massKg*p.velocityMs[k]+q.massKg*q.velocityMs[k])/massKg
    }
    const leaves=[...p.leaves,...q.leaves].sort((a,b)=>a-b)
    const radiusM=Math.max(...leaves.map(i=>norm(diff(bodies[i].centreM,centreM))+bodies[i].radiusM))
    const r=diff(q.centreM,p.centreM),v=diff(q.velocityMs,p.velocityMs),k=kepler(gravity,p.massKg,q.massKg,r,v)
    nodes.push({index:nodes.length,leaves,children:[best.a,best.b],massKg,centreM,velocityMs,radiusM,orbit:{
      separationM:k.d,relativeSpeedMs:k.speed,bindingJ:best.energy,specificEnergyJkg:k.eps,semiMajorAxisM:k.a,
      eccentricity:k.e,periapsisM:k.rp,apoapsisM:k.a*(1+k.e),periodS:TWO_PI*Math.sqrt(k.a**3/k.mu),
      overlapping:k.d<p.radiusM+q.radiusM}})
    active=active.filter(i=>i!==best!.a&&i!==best!.b).concat(nodes.length-1)
  }
  return {nodes,roots:active.sort((a,b)=>a-b)}
}
/** Clusters as point bodies for hierarchicalPairs. */
export function pairBodies(clusters:readonly BoundCluster[]):PairBody[]{
  return clusters.map(c=>({massKg:c.massKg,centreM:[...c.centreM],velocityMs:[...c.velocityMs],radiusM:c.extentM}))
}

// ---------------------------------------------------------------- 5. spin and inertia
export interface SpinState{
  grains:number
  massKg:number
  centreM:V
  velocityMs:V
  /** About the centre of mass, from grain motion relative to it. */
  angularMomentum:V
  /** Row major, point-mass grains about the centre of mass. */
  inertiaKgM2:number[]
  /** Ascending, with unit axes in the same order. */
  principalMomentsKgM2:V
  principalAxes:[V,V,V]
  /** I^-1 L; components along zero-inertia axes are zero. */
  angularVelocityRadS:V
  rotationalJ:number
  /** Radius of a sphere with the lattice cell volume (2 r_grain)^3 per grain. A lattice estimate. */
  volumeRadiusM:number
  densityKgM3:number
  /** sqrt(G M / R^3) for that radius. */
  breakupRadS:number
  /** |omega| over breakup; null when the checkpoint gravity is zero. */
  breakupFraction:number|null
}
function eigenSym(m:readonly number[]){
  const a=[[m[0],m[1],m[2]],[m[3],m[4],m[5]],[m[6],m[7],m[8]]],v=[[1,0,0],[0,1,0],[0,0,1]]
  const scale=m.reduce((s,x)=>s+x*x,0)
  for(let sweep=0;sweep<60;sweep++){
    const off=a[0][1]**2+a[0][2]**2+a[1][2]**2
    if(off<=1e-30*scale)break
    for(const [p,q] of [[0,1],[0,2],[1,2]]){
      if(!a[p][q])continue
      const theta=(a[q][q]-a[p][p])/(2*a[p][q])
      const t=(theta<0?-1:1)/(Math.abs(theta)+Math.sqrt(theta*theta+1))
      const c=1/Math.sqrt(t*t+1),s=t*c,app=a[p][p],aqq=a[q][q],apq=a[p][q]
      a[p][p]=app-t*apq;a[q][q]=aqq+t*apq;a[p][q]=a[q][p]=0
      const r=3-p-q,arp=a[r][p],arq=a[r][q]
      a[r][p]=a[p][r]=c*arp-s*arq
      a[r][q]=a[q][r]=s*arp+c*arq
      for(let k=0;k<3;k++){
        const vp=v[k][p],vq=v[k][q]
        v[k][p]=c*vp-s*vq;v[k][q]=s*vp+c*vq
      }
    }
  }
  const order=[0,1,2].sort((i,j)=>a[i][i]-a[j][j])
  const axes=order.map(i=>{
    const e:V=[v[0][i],v[1][i],v[2][i]]
    const big=e.reduce((m,x,k)=>Math.abs(x)>Math.abs(e[m])+1e-12?k:m,0)
    return (e[big]<0?[-e[0],-e[1],-e[2]]:e) as V
  }) as [V,V,V]
  return {values:order.map(i=>a[i][i]) as V,axes}
}
function spinOf(inertia:readonly number[],L:V){
  const {values,axes}=eigenSym(inertia),w=zero()
  for(let k=0;k<3;k++)if(values[k]>1e-12*values[2]){
    const c=dot(axes[k],L)/values[k]
    for(let i=0;i<3;i++)w[i]+=c*axes[k][i]
  }
  return {values,axes,omega:w}
}
export function spinInertia(cp:ImpactCheckpoint,grains?:readonly number[]):SpinState{
  check(cp)
  const ids=pick(cp,grains),g=cp.grains,b=body(g,ids)
  const I=Array<number>(9).fill(0),L=zero()
  let cells=0
  for(const i of ids){
    const p=g[i],d=diff(p.position,b.centreM),v=diff(p.velocity,b.velocityMs),d2=dot(d,d)
    for(let r=0;r<3;r++)for(let c=0;c<3;c++)I[3*r+c]+=p.mass*((r===c?d2:0)-d[r]*d[c])
    const l=cross(d,v)
    for(let k=0;k<3;k++)L[k]+=p.mass*l[k]
    cells+=(2*p.radius)**3
  }
  const {values,axes,omega}=spinOf(I,L)
  const volumeRadiusM=Math.cbrt(3*cells/(4*Math.PI)),breakupRadS=Math.sqrt(cp.gravity*b.massKg/volumeRadiusM**3)
  const w=norm(omega)
  return {grains:ids.length,...b,angularMomentum:L,inertiaKgM2:I,principalMomentsKgM2:values,principalAxes:axes,
    angularVelocityRadS:omega,rotationalJ:.5*dot(omega,L),volumeRadiusM,densityKgM3:b.massKg/cells,breakupRadS,
    breakupFraction:breakupRadS>0?w/breakupRadS:null}
}

// ---------------------------------------------------------------- 6. ejecta escape
export interface EjectaOptions{
  /** Radius inside which ejecta count as reaccreted. Default is the primary's extentM. */
  captureRadiusM?:number
  /** Restrict to these grains. Default is every grain outside the primary. */
  grains?:readonly number[]
}
export interface EjectaGrain{
  grain:number
  massKg:number
  distanceM:number
  speedMs:number
  radialSpeedMs:number
  escapeSpeedMs:number
  specificEnergyJkg:number
  escaping:boolean
  /** sqrt(2 energy) for escaping grains, 0 otherwise. */
  speedAtInfinityMs:number
  semiMajorAxisM:number|null
  eccentricity:number
  periapsisM:number
  apoapsisM:number|null
  periodS:number|null
  /** Periapsis inside the capture radius and the grain is bound or moving inward. */
  hitsPrimary:boolean
  /** Elapsed time to first reach the capture radius; null when unbound or never. */
  captureTimeS:number|null
}
export interface EjectaReport{
  gravity:number
  primaryMassKg:number
  captureRadiusM:number
  ejecta:EjectaGrain[]
  escapingMassKg:number
  boundMassKg:number
  /** Share of ejecta mass with non-negative two-body energy. */
  escapeMassFraction:number
  escapingMomentum:V
  /** Kinetic energy left at infinity, 0.5 m v_inf^2 summed. */
  kineticAtInfinityJ:number
}
function captureTime(mu:number,r:number,vr:number,k:ReturnType<typeof kepler>,rc:number){
  if(r<=rc)return 0
  if(k.eps>=0||k.rp>=rc)return null
  const {a,e}=k,clamp=(x:number)=>Math.max(-1,Math.min(1,x))
  const ec=-Math.acos(clamp((1-rc/a)/e)),mc=ec-e*Math.sin(ec)
  const e0=Math.atan2(r*vr/(e*Math.sqrt(mu*a)),clamp((1-r/a)/e)),m0=e0-e*Math.sin(e0)
  let dm=mc-m0
  if(dm<0)dm+=TWO_PI
  return dm*Math.sqrt(a**3/mu)
}
/** Two-body energy and orbit of each non-member grain about the primary clump, treating the primary
 * as a point mass at its centre of mass. Other ejecta and clumps are ignored. */
export function ejectaEscape(cp:ImpactCheckpoint,primary:Pick<BoundCluster,'grains'|'massKg'|'centreM'|'velocityMs'|'extentM'>,
  options:EjectaOptions={}):EjectaReport{
  check(cp)
  const members=new Set(pick(cp,primary.grains))
  const rc=options.captureRadiusM??primary.extentM
  if(!positive(rc)||!positive(primary.massKg))throw RangeError('Invalid primary')
  const ids=options.grains?pick(cp,options.grains):cp.grains.map((_,i)=>i)
  const ejecta:EjectaGrain[]=[]
  let escapingMassKg=0,boundMassKg=0,kineticAtInfinityJ=0
  const escapingMomentum=zero()
  for(const i of ids){
    if(members.has(i))continue
    const p=cp.grains[i],r=diff(p.position,primary.centreM),v=diff(p.velocity,primary.velocityMs)
    const d=norm(r)
    if(!d)continue
    const k=kepler(cp.gravity,primary.massKg,p.mass,r,v),vr=dot(r,v)/d
    const escaping=k.eps>=0
    const vinf=escaping?Math.sqrt(2*k.eps):0
    const hits=k.rp<rc&&(!escaping||vr<0)
    ejecta.push({grain:i,massKg:p.mass,distanceM:d,speedMs:k.speed,radialSpeedMs:vr,
      escapeSpeedMs:Math.sqrt(2*k.mu/d),specificEnergyJkg:k.eps,escaping,speedAtInfinityMs:vinf,
      semiMajorAxisM:escaping?null:k.a,eccentricity:k.e,periapsisM:k.rp,apoapsisM:escaping?null:k.a*(1+k.e),
      periodS:escaping?null:TWO_PI*Math.sqrt(k.a**3/k.mu),hitsPrimary:hits,captureTimeS:hits?captureTime(k.mu,d,vr,k,rc):null})
    if(escaping){
      escapingMassKg+=p.mass
      kineticAtInfinityJ+=.5*p.mass*vinf*vinf
      for(let c=0;c<3;c++)escapingMomentum[c]+=p.mass*p.velocity[c]
    }else boundMassKg+=p.mass
  }
  const total=escapingMassKg+boundMassKg
  return {gravity:cp.gravity,primaryMassKg:primary.massKg,captureRadiusM:rc,ejecta,escapingMassKg,boundMassKg,
    escapeMassFraction:total?escapingMassKg/total:0,escapingMomentum,kineticAtInfinityJ}
}

// ---------------------------------------------------------------- 7. mass spectrum
export interface MassSpectrum{
  count:number
  totalKg:number
  /** Descending. */
  massesKg:number[]
  largestFraction:number
  secondFraction:number
  /** (sum m)^2 / sum m^2: how many equal pieces would carry the same mass concentration. */
  effectiveCount:number
  /** Smallest mass m such that pieces of at least m hold half the total. */
  halfMassPieceKg:number
  /** N(>=m) at each distinct mass, descending in mass. */
  cumulative:{massKg:number;count:number}[]
  /** b in N(>=m) ~ m^-b by least squares in log-log; null with fewer than three distinct masses. */
  cumulativeSlope:number|null
}
export function massSpectrum(massesKg:readonly number[]):MassSpectrum{
  if(!massesKg.length||!massesKg.every(positive))throw RangeError('Invalid fragment masses')
  const m=[...massesKg].sort((a,b)=>b-a)
  const total=m.reduce((s,x)=>s+x,0),squares=m.reduce((s,x)=>s+x*x,0)
  const cumulative:{massKg:number;count:number}[]=[]
  m.forEach((x,i)=>{
    if(cumulative.length&&cumulative[cumulative.length-1].massKg===x)cumulative[cumulative.length-1].count=i+1
    else cumulative.push({massKg:x,count:i+1})
  })
  let running=0,half=m[0]
  for(const x of m){running+=x;half=x;if(running>=total/2)break}
  let slope:number|null=null
  if(cumulative.length>=3){
    const xs=cumulative.map(c=>Math.log(c.massKg)),ys=cumulative.map(c=>Math.log(c.count))
    const mx=xs.reduce((s,x)=>s+x,0)/xs.length,my=ys.reduce((s,x)=>s+x,0)/ys.length
    let sxy=0,sxx=0
    xs.forEach((x,i)=>{sxy+=(x-mx)*(ys[i]-my);sxx+=(x-mx)**2})
    slope=-sxy/sxx
  }
  return {count:m.length,totalKg:total,massesKg:m,largestFraction:m[0]/total,secondFraction:(m[1]??0)/total,
    effectiveCount:total*total/squares,halfMassPieceKg:half,cumulative,cumulativeSlope:slope}
}

// ---------------------------------------------------------------- 8. radial mass distribution
export interface RadialProfile{
  centreM:V
  massKg:number
  maxRadiusM:number
  rmsRadiusM:number
  /** Smallest grain-centre radius whose enclosed mass reaches each fraction. */
  radiiM:{fraction:number;radiusM:number}[]
  shells:{innerM:number;outerM:number;massKg:number;densityKgM3:number}[]
}
export interface RadialOptions{shells?:number;fractions?:readonly number[]}
/** Enclosed mass and shell density about the centre of mass. Shell density uses the exact shell
 * volume of the grain centres, not the lattice cell volume, so it is a smoothed mass density. */
export function radialMassProfile(cp:ImpactCheckpoint,grains?:readonly number[],options:RadialOptions={}):RadialProfile{
  check(cp)
  const n=options.shells??8,fractions=options.fractions??[.1,.25,.5,.75,.9]
  if(!Number.isInteger(n)||n<1||!fractions.every(f=>f>0&&f<=1))throw RangeError('Invalid radial options')
  const ids=pick(cp,grains),b=body(cp.grains,ids)
  const rows=ids.map(i=>({r:norm(diff(cp.grains[i].position,b.centreM)),m:cp.grains[i].mass})).sort((x,y)=>x.r-y.r)
  const maxRadiusM=rows[rows.length-1].r
  const rms=Math.sqrt(rows.reduce((s,x)=>s+x.m*x.r*x.r,0)/b.massKg)
  const radiiM=[...fractions].sort((x,y)=>x-y).map(fraction=>{
    let run=0
    for(const x of rows){run+=x.m;if(run>=fraction*b.massKg*(1-1e-12))return {fraction,radiusM:x.r}}
    return {fraction,radiusM:maxRadiusM}
  })
  const width=maxRadiusM/n,shells=Array.from({length:n},(_,k)=>({innerM:k*width,outerM:(k+1)*width,massKg:0,densityKgM3:0}))
  for(const x of rows)shells[Math.min(n-1,Math.floor(width?x.r/width:0))].massKg+=x.m
  for(const s of shells)s.densityKgM3=width?s.massKg/(4/3*Math.PI*(s.outerM**3-s.innerM**3)):0
  return {centreM:b.centreM,massKg:b.massKg,maxRadiusM,rmsRadiusM:rms,radiiM,shells}
}

// ---------------------------------------------------------------- 9. reaccretion forecast
export interface ReturnEvent{grain:number;massKg:number;timeS:number;primaryMassKg:number}
export interface ReaccretionForecast{
  /** Bound, or inbound, grains that reach the capture radius, by arrival time. */
  returning:ReturnEvent[]
  returningMassKg:number
  /** Unbound grains on inbound paths that cross the capture radius; no arrival time is computed. */
  flybyImpactors:number[]
  /** Returning mass over bound ejecta mass. */
  returnFraction:number
  /** Primary plus all returning mass, ignoring escapers and mutual ejecta interaction. */
  finalMassKg:number
  firstReturnS:number|null
  /** Time by which half the returning mass has arrived. */
  halfReturnS:number|null
  lastReturnS:number|null
}
export function predictReaccretion(report:EjectaReport):ReaccretionForecast{
  const returning=report.ejecta.filter(e=>e.hitsPrimary&&e.captureTimeS!==null)
    .sort((a,b)=>a.captureTimeS!-b.captureTimeS!||a.grain-b.grain)
  let mass=report.primaryMassKg,returningMassKg=0
  const events=returning.map(e=>{
    mass+=e.massKg;returningMassKg+=e.massKg
    return {grain:e.grain,massKg:e.massKg,timeS:e.captureTimeS!,primaryMassKg:mass}
  })
  let acc=0,half:number|null=null
  for(const e of events){acc+=e.massKg;if(acc>=returningMassKg/2){half=e.timeS;break}}
  const returningBoundKg=returning.filter(e=>!e.escaping).reduce((s,e)=>s+e.massKg,0)
  return {returning:events,returningMassKg,flybyImpactors:report.ejecta.filter(e=>e.escaping&&e.hitsPrimary).map(e=>e.grain),
    returnFraction:report.boundMassKg?returningBoundKg/report.boundMassKg:0,
    finalMassKg:mass,firstReturnS:events[0]?.timeS??null,halfReturnS:half,lastReturnS:events.at(-1)?.timeS??null}
}

// ---------------------------------------------------------------- 10. inelastic merger
export interface MergeResult{
  massKg:number
  centreM:V
  velocityMs:V
  /** Orbital part of the angular momentum about the merged centre of mass. */
  orbitalAngularMomentum:V
  /** Spin angular momentum of the parts, summed. */
  partSpinAngularMomentum:V
  /** Total about the merged centre of mass; conserved. */
  angularMomentum:V
  /** Parts frozen at their present positions and rotating as one rigid body. */
  superposed:{inertiaKgM2:number[];angularVelocityRadS:V;rotationalJ:number;dissipatedJ:number}
  /** One uniform sphere with the parts' total lattice volume. Its rotational energy is reported
   * without a dissipation claim: compaction releases gravitational energy that is not tracked here. */
  compact:{radiusM:number;inertiaKgM2:number;angularVelocityRadS:V;rotationalJ:number;breakupFraction:number|null}
  /** Kinetic energy in the merged centre-of-mass frame before the merger, orbital plus spin. */
  initialKineticJ:number
}
/** Perfectly inelastic merger of remnants: conserves mass, linear and angular momentum exactly. */
export function mergeRemnants(parts:readonly SpinState[],gravity:number):MergeResult{
  if(!parts.length||!Number.isFinite(gravity)||gravity<0)throw RangeError('Invalid merger input')
  for(const p of parts)if(!positive(p.massKg)||!positive(p.volumeRadiusM)||!finiteVector(p.centreM)||!finiteVector(p.velocityMs)||
    !finiteVector(p.angularMomentum)||p.inertiaKgM2.length!==9)throw RangeError('Invalid remnant')
  const massKg=parts.reduce((s,p)=>s+p.massKg,0),centreM=zero(),velocityMs=zero()
  for(const p of parts)for(let k=0;k<3;k++){centreM[k]+=p.massKg*p.centreM[k]/massKg;velocityMs[k]+=p.massKg*p.velocityMs[k]/massKg}
  const orbital=zero(),spin=zero(),I=Array<number>(9).fill(0)
  let initialKineticJ=0,volume=0
  for(const p of parts){
    const d=diff(p.centreM,centreM),v=diff(p.velocityMs,velocityMs),d2=dot(d,d),l=cross(d,v)
    for(let k=0;k<3;k++){orbital[k]+=p.massKg*l[k];spin[k]+=p.angularMomentum[k]}
    for(let r=0;r<3;r++)for(let c=0;c<3;c++)I[3*r+c]+=p.inertiaKgM2[3*r+c]+p.massKg*((r===c?d2:0)-d[r]*d[c])
    initialKineticJ+=.5*p.massKg*dot(v,v)+p.rotationalJ
    volume+=p.volumeRadiusM**3
  }
  const L:V=[orbital[0]+spin[0],orbital[1]+spin[1],orbital[2]+spin[2]]
  const rigid=spinOf(I,L),rotationalJ=.5*dot(rigid.omega,L)
  const dissipated=initialKineticJ-rotationalJ
  const radiusM=Math.cbrt(volume),inertia=.4*massKg*radiusM*radiusM
  const omega:V=[L[0]/inertia,L[1]/inertia,L[2]/inertia],breakup=Math.sqrt(gravity*massKg/radiusM**3)
  return {massKg,centreM,velocityMs,orbitalAngularMomentum:orbital,partSpinAngularMomentum:spin,angularMomentum:L,
    superposed:{inertiaKgM2:I,angularVelocityRadS:rigid.omega,rotationalJ,
      dissipatedJ:Math.abs(dissipated)<=1e-12*initialKineticJ?0:dissipated},
    compact:{radiusM,inertiaKgM2:inertia,angularVelocityRadS:omega,rotationalJ:.5*dot(omega,L),
      breakupFraction:breakup>0?norm(omega)/breakup:null},initialKineticJ}
}

// ---------------------------------------------------------------- convenience
export interface RemnantAnalysis{
  fragments:BondedFragment[]
  bound:BoundSet
  cohesion:CohesionReport
  pairs:PairTree
  fragmentSpectrum:MassSpectrum
  clusterSpectrum:MassSpectrum|null
  /** Present when at least one bound clump exists and gravity is non-zero. */
  primary:{spin:SpinState;profile:RadialProfile;ejecta:EjectaReport;reaccretion:ReaccretionForecast}|null
}
/** Runs the nine analyses on one checkpoint, with the largest bound clump as primary. */
export function analyzeRemnants(cp:ImpactCheckpoint,options:CohesionOptions&EjectaOptions={}):RemnantAnalysis{
  const fragments=bondedFragments(cp),bound=boundClusters(cp,options),cohesion=classifyCohesion(cp,options)
  const lead=bound.clusters[0]
  const ejecta=lead&&cp.gravity>0?ejectaEscape(cp,lead,options):null
  return {fragments,bound,cohesion,
    pairs:cp.gravity>0&&bound.clusters.length?hierarchicalPairs(pairBodies(bound.clusters),cp.gravity):{nodes:[],roots:[]},
    fragmentSpectrum:massSpectrum(fragments.map(f=>f.massKg)),
    clusterSpectrum:bound.clusters.length?massSpectrum(bound.clusters.map(c=>c.massKg)):null,
    primary:lead&&ejecta?{spin:spinInertia(cp,lead.grains),profile:radialMassProfile(cp,lead.grains),ejecta,
      reaccretion:predictReaccretion(ejecta)}:null}
}
