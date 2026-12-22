/** Updated-Lagrangian constant-strain tetrahedra. SI, lumped nodal masses. */
import type {ImpactVector as V} from './offline'
import {advanceSolidPoint,seedSolidPoint,type SolidLaw,type SolidPoint} from './solidPath'
import {elasticEnergy,pressureOf,waveSpeeds} from './plasticity'
import {cohesiveRetention} from './porosity'

export interface SolidNode {positionM:V;velocityMs:V}
export interface TetraInput {nodes:[number,number,number,number];material:number;normal:V}
export interface TetraState {
  timeS:number
  steps:number
  nodes:SolidNode[]
  elements:{nodes:TetraInput['nodes'];material:number;referenceVolumeM3:number;point:SolidPoint}[]
}
const vec=():V=>[0,0,0]
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
function add(a:V,b:V,k:number){for(let d=0;d<3;d++)a[d]+=k*b[d]}
const valid=(v:V)=>v.length===3&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Number.isFinite(v[2])

/** Six conforming tetrahedra per brick around the low to high diagonal. */
export function tetraBlock(count:V,spacingM:V,law:SolidLaw,normal:V,velocity:(x:V)=>V=vec,seed=0){
  if(!valid(count)||!valid(spacingM)||count.some(v=>!Number.isSafeInteger(v)||v<1)||
    spacingM.some(v=>v<=0)||count[0]*count[1]*count[2]>100000)throw RangeError('Invalid brick grid')
  const [nx,ny,nz]=count,sy=nx+1,sz=sy*(ny+1)
  const nodes:SolidNode[]=[],cells:TetraInput[]=[]
  for(let z=0;z<=nz;z++)for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){
    const positionM:V=[x*spacingM[0],y*spacingM[1],z*spacingM[2]]
    const i=nodes.length
    nodes.push({positionM,velocityMs:[...velocity([...positionM])]})
    if(x===nx||y===ny||z===nz)continue
    const ring=[1,1+sy,sy,sy+sz,sz,sz+1]
    for(let k=0;k<6;k++)cells.push({nodes:[i,i+ring[k],i+ring[(k+1)%6],i+1+sy+sz],material:0,normal})
  }
  return seedTetra(nodes,cells,[law],seed)
}

export function tetraGeometry(x:readonly V[]) {
  if(x.length!==4||!x.every(valid))throw RangeError('Expected four finite vertices')
  const a=sub(x[1],x[0]),b=sub(x[2],x[0]),c=sub(x[3],x[0])
  const det=dot(a,cross(b,c))
  if(!(det>1e-12*Math.hypot(...a)*Math.hypot(...b)*Math.hypot(...c))||!Number.isFinite(det))
    throw RangeError('Inverted or degenerate tetrahedron')
  const gradients=[vec(),cross(b,c),cross(c,a),cross(a,b)]
  for(let i=1;i<4;i++){
    for(let d=0;d<3;d++)gradients[i][d]/=det
    add(gradients[0],gradients[i],-1)
  }
  return {volumeM3:det/6,gradients,minAltitudeM:1/Math.max(...gradients.map(g=>Math.hypot(...g)))}
}
export function tetraGradient(x:readonly V[],v:readonly V[]){
  if(v.length!==4||!v.every(valid))throw RangeError('Invalid velocities')
  const {gradients}=tetraGeometry(x),L=Array<number>(9).fill(0)
  for(let i=1;i<4;i++){
    const u=sub(v[i],v[0])
    for(let j=0;j<9;j++)L[j]+=u[Math.floor(j/3)]*gradients[i][j%3]
  }
  return L
}
export function seedTetra(nodes:readonly SolidNode[],cells:readonly TetraInput[],laws:readonly SolidLaw[],seed=0):TetraState{
  const state:TetraState={timeS:0,steps:0,nodes:structuredClone([...nodes]),elements:cells.map((c,i)=>{
    const ids:[number,number,number,number]=[...c.nodes]
    if(!laws[c.material]||ids.some(j=>!nodes[j]))throw RangeError('Unknown material or node')
    const {volumeM3}=tetraGeometry(ids.map(j=>nodes[j].positionM))
    return {nodes:ids,material:c.material,referenceVolumeM3:volumeM3,
      point:seedSolidPoint(laws[c.material],c.normal,seed+i)}
  })}
  inspectTetra(state,laws)
  return state
}

/** Isotropic damage approximation: reduce shear and tensile stress, retain
 * compressive pressure. This unloads cells without cutting the mesh. */
export function inspectTetra(s:TetraState,laws:readonly SolidLaw[]){
  const {nodes}=s
  if(!nodes.length||!Number.isSafeInteger(s.steps)||s.steps<0||!(s.timeS>=0&&Number.isFinite(s.timeS))||
    nodes.some(n=>!valid(n.positionM)||!valid(n.velocityMs)))throw RangeError('Invalid mesh state')
  const massesKg=nodes.map(()=>0),forcesN=nodes.map(vec),seen=new Set<string>()
  let stepS=Infinity,plasticJ=0,compactionJ=0,elasticJ=0
  const cells=s.elements.map(e=>{
    const law=laws[e.material],ids=e.nodes
    const key=[...ids].sort((a,b)=>a-b).join(',')
    if(!law||!Number.isInteger(e.material)||seen.has(key)||ids.some(j=>!Number.isInteger(j)||!nodes[j])||
      !(e.referenceVolumeM3>0))throw RangeError('Invalid element')
    seen.add(key)
    const x=ids.map(i=>nodes[i].positionM),v=ids.map(i=>nodes[i].velocityMs)
    const {volumeM3,gradients,minAltitudeM}=tetraGeometry(x)
    const mass=law.skeleton.density*e.referenceVolumeM3
    const stress=e.point.matrix.stress,p=Math.max(0,pressureOf(stress))
    const retention=cohesiveRetention(law.pores.cohesive,e.point.pores.openingMax)
    const effective=stress.map((t,i)=>t*retention-(i%4===0?p*(1-retention):0))
    for(let k=0;k<4;k++){
      const i=ids[k],g=gradients[k]
      massesKg[i]+=mass/4
      for(let d=0;d<3;d++){
        const j=3*d
        forcesN[i][d]-=volumeM3*(effective[j]*g[0]+effective[j+1]*g[1]+effective[j+2]*g[2])
      }
    }
    const signal=waveSpeeds(law.skeleton).longitudinal*Math.sqrt(volumeM3/e.referenceVolumeM3)
    const relative=Math.max(...v.map(u=>Math.hypot(...sub(u,v[0]))))
    stepS=Math.min(stepS,.15*minAltitudeM/(signal+relative))
    plasticJ+=e.point.matrix.plasticWork*e.referenceVolumeM3
    elasticJ+=elasticEnergy(law.skeleton,effective)*e.referenceVolumeM3
    compactionJ+=e.point.pores.work*mass
    return {volumeM3,retention,stressPa:effective,densityKgM3:mass/volumeM3}
  })
  const momentum=vec(),angularMomentum=vec()
  let kineticJ=0,powerW=0
  nodes.forEach(({positionM:x,velocityMs:v},i)=>{
    const m=massesKg[i]
    if(!(m>0&&Number.isFinite(m))||!valid(forcesN[i]))throw RangeError('Unused vertex or invalid force')
    add(momentum,v,m);add(angularMomentum,cross(x,v),m)
    kineticJ+=.5*m*dot(v,v)
    powerW+=dot(forcesN[i],v)
  })
  return {cells,massesKg,forcesN,momentum,angularMomentum,kineticJ,elasticJ,plasticJ,compactionJ,powerW,stepS}
}

/** Explicit erosion option: release all faces touching failed cells. Each
 * remaining connected fan around a vertex gets a separate copy. Nodal mass
 * follows the incident cells, with no change in position or velocity. No
 * post-release contact is implied. */
export function releaseTetraFaces(input:TetraState,laws:readonly SolidLaw[]){
  inspectTetra(input,laws)
  const state=structuredClone(input),cells=state.elements
  const faces=new Map<string,{id:number;face:number[];paired:boolean}>()
  const parent=Array.from({length:4*cells.length},(_,i)=>i)
  function root(i:number){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}return i}
  let released=0
  cells.forEach((cell,id)=>{
    for(const opposite of cell.nodes){
      const face=cell.nodes.filter(j=>j!==opposite).sort((a,b)=>a-b)
      const key=face.join(','),other=faces.get(key)
      if(!other){faces.set(key,{id,face,paired:false});continue}
      if(other.paired)throw RangeError('Nonmanifold tetrahedral face')
      other.paired=true
      const neighbour=cells[other.id]
      if(cell.point.pores.failed||neighbour.point.pores.failed){released++;continue}
      for(const node of face){
        const a=root(4*id+cell.nodes.indexOf(node)),b=root(4*other.id+neighbour.nodes.indexOf(node))
        parent[a]=b
      }
    }
  })
  const source=state.nodes.map((_,i)=>i)
  if(!released)return {state,source,released}
  const index=new Map<number,number>(),used=new Set<number>()
  cells.forEach((cell,id)=>{
    cell.nodes.forEach((node,k)=>{
      const group=root(4*id+k)
      let j=index.get(group)
      if(j===undefined){
        j=node
        if(used.has(node)){
          j=state.nodes.length
          state.nodes.push(structuredClone(state.nodes[node]))
          source.push(node)
        }
        used.add(node)
        index.set(group,j)
      }
      cell.nodes[k]=j
    })
  })
  return {state,source,released}
}

function copyForTetraStep(input:TetraState):TetraState {
  const {nodes,elements}=input
  // Keep clone semantics for extended states and for shared vectors that a
  // kick or drift can change through more than one reference.
  if(Object.keys(input).length!==4||Object.keys(nodes).length!==nodes.length||
    Object.keys(elements).length!==elements.length)return structuredClone(input)
  const vectors=new Set<V>()
  for(const node of nodes){
    const {positionM,velocityMs}=node
    if(Object.keys(node).length!==2||Object.keys(positionM).length!==3||
      Object.keys(velocityMs).length!==3||positionM===velocityMs||
      vectors.has(positionM)||vectors.has(velocityMs))return structuredClone(input)
    vectors.add(positionM).add(velocityMs)
  }
  for(const e of elements){
    if(Object.keys(e).length!==4||Object.keys(e.nodes).length!==4||
      vectors.has(e.point.normal))return structuredClone(input)
  }
  // The material update reads the old history and replaces it with fresh
  // tensors and pore state. Copy only the parts that this step retains or mutates.
  return {timeS:input.timeS,steps:input.steps,
    nodes:nodes.map(q=>({positionM:[...q.positionM],velocityMs:[...q.velocityMs]})),
    elements:elements.map(e=>({nodes:[...e.nodes],material:e.material,
      referenceVolumeM3:e.referenceVolumeM3,point:e.point}))}
}

export function stepTetra(input:TetraState,laws:readonly SolidLaw[],maxStepS:number){
  const before=inspectTetra(input,laws)
  const dt=Math.min(before.stepS,maxStepS)
  if(!(maxStepS>0&&Number.isFinite(maxStepS)&&dt>0&&input.timeS+dt>input.timeS))throw RangeError('Invalid solid step')
  const s=copyForTetraStep(input)
  const kick=(f:typeof before)=>s.nodes.forEach((q,i)=>add(q.velocityMs,f.forcesN[i],.5*dt/f.massesKg[i]))
  kick(before)
  const mid=s.nodes.map(q=>{const x:V=[...q.positionM];add(x,q.velocityMs,.5*dt);return x})
  for(const e of s.elements){
    const L=tetraGradient(e.nodes.map(i=>mid[i]),e.nodes.map(i=>s.nodes[i].velocityMs))
    e.point=advanceSolidPoint(laws[e.material],e.point,L,dt).state
  }
  for(const q of s.nodes)add(q.positionM,q.velocityMs,dt)
  s.timeS+=dt;s.steps++
  kick(inspectTetra(s,laws))
  if(s.nodes.some(q=>!valid(q.velocityMs)))throw RangeError('Nonfinite solid velocity')
  return s
}
export function* integrateTetra(input:TetraState,laws:readonly SolidLaw[],untilS:number,maxStepS:number,every=1){
  if(!Number.isSafeInteger(every)||every<1||!Number.isFinite(untilS)||untilS<input.timeS||
    !Number.isFinite(maxStepS)||maxStepS<=0)throw RangeError('Invalid tetrahedral interval')
  let state=structuredClone(input)
  inspectTetra(state,laws)
  while(state.timeS<untilS){
    state=stepTetra(state,laws,Math.min(maxStepS,untilS-state.timeS))
    if(state.steps%every===0||state.timeS>=untilS)yield structuredClone(state)
  }
}
