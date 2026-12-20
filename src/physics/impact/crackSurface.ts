/** Fracture surface reconstruction for an offline ImpactCheckpoint. SI, deterministic, read only.
 * A crack is the set of broken springs. Each broken spring becomes one oriented facet whose normal is
 * the spring axis and whose position is the spring midpoint. Facet areas, openings, tractions and
 * energies are lattice estimates built from the stored spring law of offline.ts, not a resolved crack
 * mesh and not a validated planetary fracture model. The checkpoint is never mutated; every result
 * owns its data. Indices named `link` refer to ImpactCheckpoint.links, `grain` to ImpactCheckpoint.grains.
 * Orientation frame is the checkpoint frame: +z is "up", azimuth runs from +x towards +y. */
import type {ImpactCheckpoint,ImpactVector} from './offline'
import {bondedFragments,type BondedFragment} from './remnants'

type V=ImpactVector
type Grain=ImpactCheckpoint['grains'][number]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm=(a:V)=>Math.sqrt(dot(a,a))
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const scale=(a:V,k:number):V=>[a[0]*k,a[1]*k,a[2]*k]
const positive=(v:number)=>Number.isFinite(v)&&v>0
const finiteVector=(v:V)=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
const TWO_PI=2*Math.PI
const wrap=(x:number)=>{const y=x%TWO_PI;return y<0?y+TWO_PI:y}
/** Crack planes have no sign: flip so that z>0, then y>0, then x>0. */
const axial=(v:V):V=>v[2]<0||(v[2]===0&&(v[1]<0||(v[1]===0&&v[0]<0)))?[0-v[0],0-v[1],0-v[2]]:[v[0],v[1],v[2]]

export interface CrackSurfaceOptions{
  /** Earlier checkpoint with identical grains and links, usually the seed. Enables displacement based
   * opening and shear in crackKinematics. */
  reference?:ImpactCheckpoint
  /** Facets join a patch when their midpoints are closer than this multiple of the mean grain diameter
   * of the two springs, or when they share a grain. Default 1.5, the seeding cutoff of offline.ts. */
  joinFactor?:number
  /** Coulomb coefficient for the hypothetical frictional shear capacity of closed facets. Default none. */
  frictionCoefficient?:number
  /** Dip bins over [0, pi/2] in the orientation histogram. Default 6. */
  dipBins?:number
  /** Azimuth bins over [0, 2pi) in the orientation histogram. Default 8. */
  azimuthBins?:number
}
function settings(o:CrackSurfaceOptions){
  const joinFactor=o.joinFactor??1.5,dipBins=o.dipBins??6,azimuthBins=o.azimuthBins??8,friction=o.frictionCoefficient
  if(!positive(joinFactor)||!Number.isInteger(dipBins)||dipBins<1||dipBins>180||!Number.isInteger(azimuthBins)||
    azimuthBins<1||azimuthBins>720||(friction!==undefined&&!(Number.isFinite(friction)&&friction>=0)))
    throw RangeError('Invalid crack surface options')
  return {joinFactor,dipBins,azimuthBins,friction:friction??null}
}
function check(cp:ImpactCheckpoint){
  if(!cp||cp.version!==1||!Array.isArray(cp.grains)||!Array.isArray(cp.links)||!cp.grains.length||
    !Number.isFinite(cp.gravity)||cp.gravity<0)throw RangeError('Invalid impact checkpoint')
  const n=cp.grains.length
  for(const p of cp.grains)if(![p.mass,p.radius,p.speed].every(positive)||!finiteVector(p.position)||!finiteVector(p.velocity)||
    !Number.isSafeInteger(p.source)||p.source<0||!Number.isFinite(p.dissipatedJ)||p.dissipatedJ<0)throw RangeError('Invalid grain')
  const seen=new Set<number>()
  for(const l of cp.links){
    if(!Number.isInteger(l.a)||!Number.isInteger(l.b)||l.a<0||l.a>=l.b||l.b>=n||typeof l.broken!=='boolean'||
      !positive(l.rest)||!positive(l.strain)||seen.has(l.a*n+l.b)||cp.grains[l.a].source!==cp.grains[l.b].source)
      throw RangeError('Invalid bond')
    seen.add(l.a*n+l.b)
  }
}
/** Symmetric 3x3 eigen-decomposition by Jacobi rotations. Values ascending, axes[i] belongs to values[i]. */
function eigenSym(m:readonly number[][]){
  const a=m.map(r=>[...r]),v=[[1,0,0],[0,1,0],[0,0,1]]
  const total=a[0][0]**2+a[1][1]**2+a[2][2]**2+2*(a[0][1]**2+a[0][2]**2+a[1][2]**2)
  for(let sweep=0;sweep<60;sweep++){
    if(a[0][1]**2+a[0][2]**2+a[1][2]**2<=1e-30*total)break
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
  return {values:order.map(i=>a[i][i]) as V,axes:order.map(i=>axial([v[0][i],v[1][i],v[2][i]])) as [V,V,V]}
}
function orientationTensor(items:readonly {normal:V,weight:number}[]){
  const t=[[0,0,0],[0,0,0],[0,0,0]]
  let w=0
  for(const {normal:n,weight}of items){
    w+=weight
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)t[i][j]+=weight*n[i]*n[j]
  }
  if(w>0)for(const row of t)for(let j=0;j<3;j++)row[j]/=w
  return {tensor:t,weight:w}
}
/** The spring law of offline.ts: reduced mass, slower wave speed, k = mu (c/rest)^2. */
function law(p:Grain,q:Grain,rest:number){
  const mu=p.mass*q.mass/(p.mass+q.mass),speed=Math.min(p.speed,q.speed),h=p.radius+q.radius
  return {k:mu*(speed/rest)**2,kContact:mu*(speed/h)**2,h}
}

// ---------------------------------------------------------------- shared context
export interface CrackFacet{
  /** Index into ImpactCheckpoint.links. */
  link:number
  a:number
  b:number
  source:number
  /** Spring midpoint, where the crack surface passes. */
  midpointM:V
  /** Unit vector from grain a to grain b. */
  directedNormal:V
  /** Same axis without sign, z>0 (then y>0, then x>0). Swapping a and b never changes it. */
  normal:V
  /** Current centre distance. */
  separationM:number
  /** Angle between the plane and the xy plane, 0 horizontal to pi/2 vertical. */
  dipRad:number
  /** Azimuth of steepest descent, counter-clockwise from +x in [0, 2pi). 0 for horizontal planes. */
  dipDirectionRad:number
  /** Dip direction plus pi/2: looking along strike the plane dips to the right. */
  strikeRad:number
}
interface Ctx{
  cp:ImpactCheckpoint
  facets:CrackFacet[]
  areas:number[]
  exposed:boolean[]
  volumeM3:number
  frag?:{label:number[],fragments:BondedFragment[]}
}
function bondAreas(cp:ImpactCheckpoint){
  // Crofton calibration: a random plane of area A meets (1/2V) sum_k d_k |n.e| bonds per cell and, averaged over
  // directions, sum_k A_k d_k = 4V. With A_k proportional to 1/d_k^2 this fixes the constant per aggregate.
  const inv=cp.grains.map(()=>0),best=new Map<number,number>()
  for(const l of cp.links){inv[l.a]+=1/l.rest;inv[l.b]+=1/l.rest}
  cp.grains.forEach((p,i)=>{
    const q=inv[i]/(2*p.radius)**3
    if(q>(best.get(p.source)??0))best.set(p.source,q)
  })
  return cp.links.map(l=>4/(best.get(cp.grains[l.a].source)!*l.rest**2))
}
function build(cp:ImpactCheckpoint):Ctx{
  check(cp)
  const degree=cp.grains.map(()=>0),most=new Map<number,number>()
  for(const l of cp.links){degree[l.a]++;degree[l.b]++}
  cp.grains.forEach((p,i)=>most.set(p.source,Math.max(most.get(p.source)??0,degree[i])))
  const facets:CrackFacet[]=[]
  cp.links.forEach((l,link)=>{
    if(!l.broken)return
    const p=cp.grains[l.a],q=cp.grains[l.b],x=sub(q.position,p.position),d=norm(x)
    if(!(d>0))throw RangeError('Coincident grain centres')
    const directedNormal:V=[x[0]/d,x[1]/d,x[2]/d],normal=axial(directedNormal)
    const horizontal=Math.hypot(normal[0],normal[1])
    const dipDirectionRad=horizontal===0?0:wrap(Math.atan2(-normal[1],-normal[0]))
    facets.push({link,a:l.a,b:l.b,source:p.source,midpointM:[(p.position[0]+q.position[0])/2,
      (p.position[1]+q.position[1])/2,(p.position[2]+q.position[2])/2],directedNormal,normal,separationM:d,
      dipRad:Math.acos(Math.min(1,Math.abs(normal[2]))),dipDirectionRad,strikeRad:wrap(dipDirectionRad+Math.PI/2)})
  })
  return {cp,facets,areas:bondAreas(cp),exposed:cp.grains.map((p,i)=>degree[i]<(most.get(p.source)??0)),
    volumeM3:cp.grains.reduce((s,p)=>s+(2*p.radius)**3,0)}
}
function fragments(cx:Ctx){
  if(!cx.frag){
    const list=bondedFragments(cx.cp),label=cx.cp.grains.map(()=>0)
    list.forEach((f,i)=>{for(const g of f.grains)label[g]=i})
    cx.frag={label,fragments:list}
  }
  return cx.frag
}

// ---------------------------------------------------------------- 1. oriented facets
/** One facet per broken spring in link order: position, spring-axis normal, dip, dip direction and strike. */
export function crackFacets(cp:ImpactCheckpoint):CrackFacet[]{
  return build(cp).facets
}

// ---------------------------------------------------------------- 2. facet area
export interface CrackAreas{
  /** Area of every spring, indexed by link, whether broken or not. */
  linkAreaM2:number[]
  crackAreaM2:number
  intactAreaM2:number
  /** Broken over total spring area; 0 for an intact body, 1 for rubble. */
  damageFraction:number
  bySource:{source:number,crackAreaM2:number,totalAreaM2:number,damageFraction:number}[]
}
/** Area represented by each spring, Crofton-calibrated per aggregate so that random plane cuts recover the plane area. */
export function crackAreas(cp:ImpactCheckpoint):CrackAreas{
  return areasOf(build(cp))
}
function areasOf(cx:Ctx):CrackAreas{
  const {cp}=cx,by=new Map<number,{crack:number,total:number}>()
  cp.links.forEach((l,i)=>{
    const s=cp.grains[l.a].source,e=by.get(s)??{crack:0,total:0}
    e.total+=cx.areas[i]
    if(l.broken)e.crack+=cx.areas[i]
    by.set(s,e)
  })
  let crack=0,total=0
  for(const e of by.values()){crack+=e.crack;total+=e.total}
  return {linkAreaM2:[...cx.areas],crackAreaM2:crack,intactAreaM2:total-crack,damageFraction:total?crack/total:0,
    bySource:[...by.entries()].sort((x,y)=>x[0]-y[0]).map(([source,e])=>({source,crackAreaM2:e.crack,totalAreaM2:e.total,
      damageFraction:e.total?e.crack/e.total:0}))}
}

// ---------------------------------------------------------------- 3. aperture and shear
export interface CrackKinematics{
  link:number
  /** Current separation minus the rest length of the intact spring. Negative: grains closer than intact. */
  apertureM:number
  /** Centre distance minus the sum of radii. Negative: grains overlap and the contact law pushes. */
  gapM:number
  contact:boolean
  /** Relative velocity of b against a along the spring axis; positive opens. */
  normalSpeedMs:number
  /** Magnitude of the relative velocity perpendicular to the spring axis. Includes rigid rotation. */
  shearSpeedMs:number
  /** Opening against the reference geometry along the reference axis. Null without a reference. */
  openingFromReferenceM:number|null
  shearDisplacementM:number|null
  shearVectorM:V|null
  /** atan2(shear, opening) against the reference. Null without a reference. */
  mixityRad:number|null
  /** closed, open, mixed or sheared. Without a reference only closed and open can occur. */
  mode:'closed'|'open'|'mixed'|'sheared'
}
function matchReference(cp:ImpactCheckpoint,ref:ImpactCheckpoint){
  check(ref)
  if(ref.grains.length!==cp.grains.length||ref.links.length!==cp.links.length||
    ref.links.some((l,i)=>l.a!==cp.links[i].a||l.b!==cp.links[i].b))throw RangeError('Reference checkpoint does not match')
}
function kinematicsOf(cx:Ctx,reference?:ImpactCheckpoint):CrackKinematics[]{
  const {cp}=cx
  if(reference)matchReference(cp,reference)
  return cx.facets.map(f=>{
    const l=cp.links[f.link],p=cp.grains[l.a],q=cp.grains[l.b],n=f.directedNormal,d=f.separationM
    const rel=sub(q.velocity,p.velocity),vn=dot(rel,n),apertureM=d-l.rest,gapM=d-(p.radius+q.radius)
    let opening:number|null=null,shear:number|null=null,vector:V|null=null,mixity:number|null=null
    let mode:CrackKinematics['mode']=apertureM>0?'open':'closed'
    if(reference){
      const x0=sub(reference.grains[l.b].position,reference.grains[l.a].position),d0=norm(x0)
      if(!(d0>0))throw RangeError('Coincident grain centres in reference')
      const n0=scale(x0,1/d0),delta=sub(sub(q.position,p.position),x0)
      opening=dot(delta,n0)
      vector=sub(delta,scale(n0,opening))
      shear=norm(vector)
      mixity=Math.atan2(shear,opening)
      mode=shear<=1e-9*l.rest&&opening<=0?'closed':mixity<Math.PI/8?'open':mixity<3*Math.PI/8?'mixed':'sheared'
    }
    return {link:f.link,apertureM,gapM,contact:gapM<0,normalSpeedMs:vn,shearSpeedMs:norm(sub(rel,scale(n,vn))),
      openingFromReferenceM:opening,shearDisplacementM:shear,shearVectorM:vector,mixityRad:mixity,mode}
  })
}
/** Opening and shear of every crack facet; displacement based when a reference checkpoint is given. */
export function crackKinematics(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):CrackKinematics[]{
  settings(options)
  return kinematicsOf(build(cp),options.reference)
}

// ---------------------------------------------------------------- 4. traction
export interface CrackTraction{
  link:number
  areaM2:number
  /** Stiffness of the intact spring, N/m. */
  stiffnessNpm:number
  /** Force the integrator applies along the axis now. Tension positive; only overlap pushes, so <= 0. */
  contactForceN:number
  normalTractionPa:number
  /** Traction the severed spring would carry at the current separation. Tension positive. */
  springTractionPa:number
  /** Traction at which the spring breaks: k * strain * rest / area. */
  strengthPa:number
  /** The central-force model has no tangential law, so this is exactly 0 and not a measurement. */
  shearTractionPa:number
  /** frictionCoefficient times the compressive normal traction; null when no coefficient is given. */
  frictionCapacityPa:number|null
}
function tractionsOf(cx:Ctx,friction:number|null):CrackTraction[]{
  return cx.facets.map(f=>{
    const l=cx.cp.links[f.link],{k,kContact,h}=law(cx.cp.grains[l.a],cx.cp.grains[l.b],l.rest),A=cx.areas[f.link]
    const force=f.separationM<h?kContact*(f.separationM-h):0
    return {link:f.link,areaM2:A,stiffnessNpm:k,contactForceN:force,normalTractionPa:force/A,
      springTractionPa:k*(f.separationM-l.rest)/A,strengthPa:k*l.strain*l.rest/A,shearTractionPa:0,
      frictionCapacityPa:friction===null?null:friction*Math.max(0,-force/A)}
  })
}
/** Contact traction on every facet from the stored spring law, plus the strength that law implies. */
export function crackTractions(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):CrackTraction[]{
  return tractionsOf(build(cp),settings(options).friction)
}

// ---------------------------------------------------------------- 5. energy
export interface CrackEnergy{
  link:number
  /** (1/2) k (strain rest)^2: a lower bound of the work booked when the spring broke. */
  failureEnergyJ:number
  /** Elastic energy of the current contact overlap, 0 when the grains do not overlap. */
  contactEnergyJ:number
  /** failureEnergyJ over facet area, per unit crack area (both faces). */
  fractureEnergyJm2:number
  /** Half of fractureEnergyJm2, per free surface. */
  surfaceEnergyJm2:number
}
export interface CrackEnergyReport{
  facets:CrackEnergy[]
  totalFailureJ:number
  totalContactJ:number
  /** Sum of Grain.dissipatedJ, which also contains dashpot heat. */
  dissipatedJ:number
  /** totalFailureJ over dissipatedJ; null when nothing was dissipated. */
  shareOfDissipated:number|null
  /** True when the lower bound exceeds what the grains booked: springs were broken outside the integrator. */
  unbooked:boolean
  /** Sum of fracture energy over sum of crack area, J/m2; null without facets. */
  meanFractureEnergyJm2:number|null
}
export function crackEnergies(cp:ImpactCheckpoint):CrackEnergyReport{
  return energiesOf(build(cp))
}
function energiesOf(cx:Ctx):CrackEnergyReport{
  const {cp}=cx,facets:CrackEnergy[]=[]
  let failure=0,contact=0,area=0
  for(const f of cx.facets){
    const l=cp.links[f.link],{k,kContact,h}=law(cp.grains[l.a],cp.grains[l.b],l.rest),A=cx.areas[f.link]
    const e=.5*k*(l.strain*l.rest)**2,c=f.separationM<h?.5*kContact*(h-f.separationM)**2:0
    facets.push({link:f.link,failureEnergyJ:e,contactEnergyJ:c,fractureEnergyJm2:e/A,surfaceEnergyJm2:e/A/2})
    failure+=e;contact+=c;area+=A
  }
  const dissipated=cp.grains.reduce((s,p)=>s+p.dissipatedJ,0)
  return {facets,totalFailureJ:failure,totalContactJ:contact,dissipatedJ:dissipated,
    shareOfDissipated:dissipated>0?failure/dissipated:null,unbooked:failure>dissipated*(1+1e-9),
    meanFractureEnergyJm2:area>0?failure/area:null}
}

// ---------------------------------------------------------------- 6. connected patches
export interface CrackPatch{
  /** Rank by area, largest first. */
  id:number
  source:number
  /** Link indices of its facets, ascending. */
  links:number[]
  grains:number[]
  areaM2:number
  /** Area weighted centroid of the facet midpoints. */
  centroidM:V
  /** Axis of the area weighted orientation tensor, z>0 convention. */
  meanNormal:V
  boundsM:{min:V,max:V}
}
export interface CrackPatchSet{
  patches:CrackPatch[]
  /** Patch id per link, -1 for intact springs. */
  patchOf:number[]
}
function patchesOf(cx:Ctx,joinFactor:number):CrackPatchSet{
  const {cp,facets}=cx,m=facets.length,parent=facets.map((_,i)=>i)
  const root=(i:number)=>{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  const join=(i:number,j:number)=>{
    const a=root(i),b=root(j)
    if(a!==b)parent[Math.max(a,b)]=Math.min(a,b)
  }
  const size=facets.map(f=>{const l=cp.links[f.link];return cp.grains[l.a].radius+cp.grains[l.b].radius})
  const cell=joinFactor*Math.max(0,...size)
  const key=(x:number,y:number,z:number)=>((x&1023)*1048576)+((y&1023)*1024)+(z&1023)
  const grid=new Map<number,number[]>(),owner=new Map<number,number>()
  facets.forEach((f,i)=>{
    const c=f.midpointM.map(x=>Math.floor(x/cell)) as V,k=key(c[0],c[1],c[2]),list=grid.get(k)
    if(list)list.push(i);else grid.set(k,[i])
    for(const g of [f.a,f.b]){
      const seen=owner.get(g)
      if(seen===undefined)owner.set(g,i);else join(seen,i)
    }
  })
  facets.forEach((f,i)=>{
    const c=f.midpointM.map(x=>Math.floor(x/cell)) as V
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
      for(const j of grid.get(key(c[0]+dx,c[1]+dy,c[2]+dz))??[]){
        if(j<=i||facets[j].source!==f.source)continue
        if(norm(sub(facets[j].midpointM,f.midpointM))<=joinFactor*(size[i]+size[j])/2)join(i,j)
      }
    }
  })
  const groups=new Map<number,number[]>()
  facets.forEach((_,i)=>{
    const r=root(i),list=groups.get(r)
    if(list)list.push(i);else groups.set(r,[i])
  })
  const built=[...groups.values()].map(members=>{
    const c:V=[0,0,0],min:V=[Infinity,Infinity,Infinity],max:V=[-Infinity,-Infinity,-Infinity],grains=new Set<number>()
    let area=0
    for(const i of members){
      const f=facets[i],A=cx.areas[f.link]
      area+=A;grains.add(f.a);grains.add(f.b)
      for(let k=0;k<3;k++){
        c[k]+=A*f.midpointM[k]
        min[k]=Math.min(min[k],f.midpointM[k]);max[k]=Math.max(max[k],f.midpointM[k])
      }
    }
    const {tensor}=orientationTensor(members.map(i=>({normal:facets[i].normal,weight:cx.areas[facets[i].link]})))
    return {source:facets[members[0]].source,links:members.map(i=>facets[i].link),grains:[...grains].sort((a,b)=>a-b),
      areaM2:area,centroidM:scale(c,1/area),meanNormal:eigenSym(tensor).axes[2],boundsM:{min,max}}
  }).sort((a,b)=>b.areaM2-a.areaM2||a.links[0]-b.links[0])
  const patchOf=cp.links.map(()=>-1)
  const patches=built.map((p,id)=>{
    for(const l of p.links)patchOf[l]=id
    return {id,...p}
  })
  return {patches,patchOf}
}
/** Cracks that touch through shared grains or neighbouring midpoints, within one aggregate. */
export function crackPatches(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):CrackPatchSet{
  return patchesOf(build(cp),settings(options).joinFactor)
}

// ---------------------------------------------------------------- 7. best fit plane
export interface PatchPlane{
  patch:number
  areaM2:number
  centroidM:V
  /** Unit normal of the fitted plane, z>0 convention. */
  normal:V
  /** points: smallest principal axis of the midpoint cloud. facet-normals: the patch has fewer than three
   * non-collinear midpoints, so the mean facet normal stands in. */
  basis:'points'|'facet-normals'
  /** Area weighted rms distance of the midpoints from the plane. */
  residualRmsM:number
  /** rms spread along the two in-plane principal axes, larger first; null for the facet-normals basis. */
  inPlaneRmsM:[number,number]|null
  /** residual over the smaller in-plane spread; 0 is flat. Null for the facet-normals basis. */
  flatness:number|null
  /** Area weighted mean angle between a facet axis and the plane normal. Lattice axes make this large. */
  normalDeviationRad:number
}
function planesOf(cx:Ctx,set:CrackPatchSet):PatchPlane[]{
  const byLink=new Map(cx.facets.map(f=>[f.link,f]))
  return set.patches.map(p=>{
    const items=p.links.map(l=>byLink.get(l)!)
    const cov=[[0,0,0],[0,0,0],[0,0,0]]
    let weight=0
    for(const f of items){
      const A=cx.areas[f.link],d=sub(f.midpointM,p.centroidM)
      weight+=A
      for(let i=0;i<3;i++)for(let j=0;j<3;j++)cov[i][j]+=A*d[i]*d[j]/p.areaM2
    }
    const {values,axes}=eigenSym(cov)
    const fit=items.length>=3&&values[1]>1e-12*Math.max(values[2],Number.MIN_VALUE)&&values[1]>0
    const normal=fit?axes[0]:p.meanNormal
    let residual=0,deviation=0
    for(const f of items){
      const A=cx.areas[f.link]
      residual+=A*dot(sub(f.midpointM,p.centroidM),normal)**2
      deviation+=A*Math.acos(Math.min(1,Math.abs(dot(f.normal,normal))))
    }
    const rms=[Math.sqrt(Math.max(0,values[2])),Math.sqrt(Math.max(0,values[1]))] as [number,number]
    return {patch:p.id,areaM2:p.areaM2,centroidM:[...p.centroidM] as V,normal,basis:fit?'points':'facet-normals',
      residualRmsM:Math.sqrt(residual/weight),inPlaneRmsM:fit?rms:null,
      flatness:fit?Math.sqrt(Math.max(0,values[0]))/rms[1]:null,normalDeviationRad:deviation/weight}
  })
}
/** Plane fitted to the midpoints of each patch; far better than a single spring axis, which is lattice-quantised. */
export function patchPlanes(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):PatchPlane[]{
  const cx=build(cp)
  return planesOf(cx,patchesOf(cx,settings(options).joinFactor))
}

// ---------------------------------------------------------------- 8. fragment interface graph
export interface FragmentInterface{
  /** Indices into bondedFragments(cp), first < second. */
  fragments:[number,number]
  areaM2:number
  facets:number
  /** Unit area weighted axis pointing from the first fragment to the second; null if it cancels. */
  meanNormal:V|null
}
export interface FragmentGraph{
  fragments:{index:number,source:number,grains:number,massKg:number}[]
  interfaces:FragmentInterface[]
  /** Broken springs whose two grains still belong to the same fragment. */
  internalFacets:number
  internalAreaM2:number
  /** Connected components of the fragment interface graph; separate bodies and isolated fragments count. */
  components:number
  /** Independent loops, interfaces - fragments + components. */
  cycles:number
}
function interfacesOf(cx:Ctx):FragmentGraph{
  const {label,fragments:list}=fragments(cx),F=list.length,edges=new Map<number,{i:number,j:number,area:number,facets:number,sum:V}>()
  let internal=0,internalArea=0
  const parent=list.map((_,i)=>i)
  const root=(i:number)=>{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}
    return i
  }
  for(const f of cx.facets){
    const A=cx.areas[f.link],u=label[f.a],v=label[f.b]
    if(u===v){internal++;internalArea+=A;continue}
    const i=Math.min(u,v),j=Math.max(u,v),k=i*F+j,e=edges.get(k)??{i,j,area:0,facets:0,sum:[0,0,0] as V}
    // directed normal points a to b; orient it from fragment i to fragment j
    const s=label[f.a]===i?A:-A
    e.area+=A;e.facets++
    for(let c=0;c<3;c++)e.sum[c]+=s*f.directedNormal[c]
    edges.set(k,e)
    const a=root(i),b=root(j)
    if(a!==b)parent[Math.max(a,b)]=Math.min(a,b)
  }
  const interfaces=[...edges.values()].sort((a,b)=>a.i-b.i||a.j-b.j).map(e=>{
    const len=norm(e.sum)
    return {fragments:[e.i,e.j] as [number,number],areaM2:e.area,facets:e.facets,
      meanNormal:len>1e-9*e.area?scale(e.sum,1/len):null}
  })
  const components=list.reduce((n,_,i)=>n+(root(i)===i?1:0),0)
  return {fragments:list.map((f,index)=>({index,source:cx.cp.grains[f.grains[0]].source,grains:f.grains.length,massKg:f.massKg})),
    interfaces,internalFacets:internal,internalAreaM2:internalArea,components,cycles:interfaces.length-F+components}
}
/** Which bonded fragments are separated by which cracks, as a graph with loop count. */
export function fragmentInterfaces(cp:ImpactCheckpoint):FragmentGraph{
  return interfacesOf(build(cp))
}

// ---------------------------------------------------------------- 9. patch topology
export interface PatchTopology{
  patch:number
  /** separating: part of the patch splits two bonded fragments. surface-breaking: it reaches grains with
   * incomplete coordination but splits nothing. internal: neither. */
  kind:'separating'|'surface-breaking'|'internal'
  facets:number
  /** Facets whose grains lie in different fragments. */
  separatingFacets:number
  separatedAreaM2:number
  separatedFraction:number
  fragmentPairs:[number,number][]
  /** Facets touching a grain whose spring count is below the aggregate's maximum. */
  exposedFacets:number
}
function topologyOf(cx:Ctx,set:CrackPatchSet):PatchTopology[]{
  const {label}=fragments(cx),byLink=new Map(cx.facets.map(f=>[f.link,f]))
  return set.patches.map(p=>{
    let sep=0,sepArea=0,exposed=0
    const pairs=new Map<number,[number,number]>()
    for(const l of p.links){
      const f=byLink.get(l)!,u=label[f.a],v=label[f.b]
      if(cx.exposed[f.a]||cx.exposed[f.b])exposed++
      if(u===v)continue
      sep++;sepArea+=cx.areas[l]
      const i=Math.min(u,v),j=Math.max(u,v)
      pairs.set(i*cx.cp.grains.length+j,[i,j])
    }
    return {patch:p.id,kind:sep?'separating':exposed?'surface-breaking':'internal',facets:p.links.length,
      separatingFacets:sep,separatedAreaM2:sepArea,separatedFraction:sepArea/p.areaM2,
      fragmentPairs:[...pairs.entries()].sort((a,b)=>a[0]-b[0]).map(e=>e[1]),exposedFacets:exposed}
  })
}
/** Separating, surface-breaking or internal, with the fragment pairs each patch splits. */
export function classifyPatches(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):PatchTopology[]{
  const cx=build(cp)
  return topologyOf(cx,patchesOf(cx,settings(options).joinFactor))
}

// ---------------------------------------------------------------- 10. fabric and intensity
export interface CrackFabric{
  facets:number
  areaM2:number
  /** Sum of (2 r)^3 over all grains: the lattice estimate of the body volume. */
  volumeM3:number
  /** Crack area per unit volume (P32), 1/m. */
  intensityPerM:number
  /** Area weighted mean of n (x) n, trace 1; null without facets. */
  tensor:number[][]|null
  /** Eigenvalues descending with their axes; null without facets. */
  principal:{values:V,axes:V[]}|null
  /** Largest minus smallest eigenvalue: 0 isotropic, 1 one plane family. Null without facets. */
  anisotropy:number|null
  dominantNormal:V|null
  histogram:{dipEdgesRad:number[],azimuthEdgesRad:number[],areaM2:number[][]}
}
function fabricOf(cx:Ctx,dipBins:number,azimuthBins:number):CrackFabric{
  const items=cx.facets.map(f=>({normal:f.normal,weight:cx.areas[f.link]}))
  const {tensor,weight}=orientationTensor(items)
  const area=Array.from({length:dipBins},()=>Array<number>(azimuthBins).fill(0))
  cx.facets.forEach(f=>{
    const d=Math.min(dipBins-1,Math.floor(f.dipRad/(Math.PI/2)*dipBins)),a=Math.min(azimuthBins-1,Math.floor(f.dipDirectionRad/TWO_PI*azimuthBins))
    area[d][a]+=cx.areas[f.link]
  })
  const eig=cx.facets.length?eigenSym(tensor):null
  return {facets:cx.facets.length,areaM2:weight,volumeM3:cx.volumeM3,intensityPerM:weight/cx.volumeM3,
    tensor:eig?tensor:null,
    principal:eig?{values:[eig.values[2],eig.values[1],eig.values[0]],axes:[eig.axes[2],eig.axes[1],eig.axes[0]]}:null,
    anisotropy:eig?eig.values[2]-eig.values[0]:null,dominantNormal:eig?eig.axes[2]:null,
    histogram:{dipEdgesRad:Array.from({length:dipBins+1},(_,i)=>i*Math.PI/2/dipBins),
      azimuthEdgesRad:Array.from({length:azimuthBins+1},(_,i)=>i*TWO_PI/azimuthBins),areaM2:area}}
}
/** Orientation tensor, principal crack direction, crack intensity and a dip/azimuth area histogram. */
export function crackFabric(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):CrackFabric{
  const s=settings(options)
  return fabricOf(build(cp),s.dipBins,s.azimuthBins)
}

// ---------------------------------------------------------------- everything at once
export interface CrackSurfaceAnalysis{
  facets:CrackFacet[]
  areas:CrackAreas
  kinematics:CrackKinematics[]
  tractions:CrackTraction[]
  energies:CrackEnergyReport
  patches:CrackPatchSet
  planes:PatchPlane[]
  interfaces:FragmentGraph
  topology:PatchTopology[]
  fabric:CrackFabric
}
/** Runs items 1 to 10 on one shared reconstruction. Each field equals the stand-alone call. */
export function analyzeCrackSurfaces(cp:ImpactCheckpoint,options:CrackSurfaceOptions={}):CrackSurfaceAnalysis{
  const s=settings(options),cx=build(cp),set=patchesOf(cx,s.joinFactor)
  return {facets:cx.facets,areas:areasOf(cx),kinematics:kinematicsOf(cx,options.reference),tractions:tractionsOf(cx,s.friction),
    energies:energiesOf(cx),patches:set,planes:planesOf(cx,set),interfaces:interfacesOf(cx),topology:topologyOf(cx,set),
    fabric:fabricOf(cx,s.dipBins,s.azimuthBins)}
}
