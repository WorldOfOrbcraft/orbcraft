import {fnv1aWords} from '../../core/hash'
// Dimensionless, single-contact model. A retarded compressive pulse loads a
// scalar spring lattice. Springs yield, accumulate plastic strain and soften
// irreversibly. The radiating source is prescribed, not a pressure EOS.
type Lattice = readonly (readonly number[])[]
export interface StressSolution {
  failed:Uint8Array
  peak:Float64Array
  plastic:Float64Array
  damage:Float64Array
  duration:number
  /** Substep at which each cell first failed, or -1. Crack-front timing; the pulse needs time to arrive. */
  failedAt:Int32Array
}
interface Geometry {
  n:number
  from:Int32Array
  to:Int32Array
  arrival:Int32Array
  attenuation:Float64Array
  degree:Uint8Array
  duration:number
  /** Cells ordered by the first step at which they can hold motion, and how many are live at step t. */
  cellOrder:Int32Array
  cellLive:Int32Array
  /** Springs grouped by first step with a non-zero force; ascending spring index inside each group. */
  bondOrder:Int32Array
  bondStart:Int32Array
  /** Exact copy of the coordinates this geometry was built from, used to prove reuse is valid. */
  snapshot:Float64Array
  fingerprint:number
  /** Recent solutions of this geometry, keyed by load, seed and step limit. Never handed out directly. */
  memo:Map<string,StressSolution>
}

/** Counters for diagnostics and tests. Reading them never changes a result. */
export const stressStats={
  builds:0, identityHits:0, sharedHits:0, stale:0,
  solves:0, memoHits:0, bondVisits:0, cellVisits:0,
}
export function resetStressStats(){for(const k of Object.keys(stressStats) as (keyof typeof stressStats)[])stressStats[k]=0}

const pulse=[.5,1,.55,.12]
const MAX_ARRIVAL=4096        // a lattice in unit radii needs ~2.4 steps per cell crossing
const MAX_LOAD=1e12           // far beyond total failure, still finite through the whole solve
const SHARED=8                // content-shared geometries kept alive
const MEMO=4                  // solutions kept per geometry
const NOISE=1e-9              // gaps below this (unit radii, scaled by |coordinate| beyond 1) are rounding noise
const shared:Geometry[]=[]
// Geometry only. Never share damage or displacement between contacts.
let identity=new WeakMap<Lattice,Geometry>()

function fingerprintOf(snapshot:Float64Array):number {
  return fnv1aWords(new Uint32Array(snapshot.buffer,snapshot.byteOffset,snapshot.length*2))
}
const same=(a:number,b:number)=>a===b||(a!==a&&b!==b)
function matches(snapshot:Float64Array,cells:Lattice):boolean {
  if(snapshot.length!==cells.length*3)return false
  for(let i=0;i<cells.length;i++){
    const c=cells[i]
    if(!same(snapshot[3*i],c[0])||!same(snapshot[3*i+1],c[1])||!same(snapshot[3*i+2],c[2]))return false
  }
  return true
}
function equalSnapshots(a:Float64Array,b:Float64Array):boolean {
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(!same(a[i],b[i]))return false
  return true
}

function mix(h:number):number {
  h^=h>>>16;h=Math.imul(h,0x85ebca6b)
  h^=h>>>13;h=Math.imul(h,0xc2b2ae35)
  return (h^(h>>>16))>>>0
}

/** Open-addressed integer lattice index. Last cell wins on a duplicate site, as a map would. */
class Sites {
  private readonly table:Int32Array
  private readonly mask:number
  constructor(private readonly qx:Int32Array,private readonly qy:Int32Array,private readonly qz:Int32Array) {
    let size=16
    while(size<2*qx.length)size*=2
    this.table=new Int32Array(size).fill(-1)
    this.mask=size-1
  }
  private slot(x:number,y:number,z:number):number {
    let h=mix(Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca6b)^Math.imul(z,0xc2b2ae35))&this.mask
    for(;;){
      const j=this.table[h]
      if(j<0||(this.qx[j]===x&&this.qy[j]===y&&this.qz[j]===z))return h
      h=(h+1)&this.mask
    }
  }
  find(x:number,y:number,z:number):number {return this.table[this.slot(x,y,z)]}
  put(i:number) {this.table[this.slot(this.qx[i],this.qy[i],this.qz[i])]=i}
}

function build(snapshot:Float64Array,fingerprint:number):Geometry {
  const n=snapshot.length/3
  const finite=new Uint8Array(n)
  const low=[Infinity,Infinity,Infinity]
  for(let i=0;i<n;i++){
    const ok=Number.isFinite(snapshot[3*i])&&Number.isFinite(snapshot[3*i+1])&&Number.isFinite(snapshot[3*i+2])
    finite[i]=ok?1:0
    if(!ok)continue
    for(let k=0;k<3;k++)low[k]=Math.min(low[k],snapshot[3*i+k])
  }
  // Smallest real coordinate gap. Gaps at rounding level belong to the same lattice plane.
  let h=Infinity
  for(let k=0;k<3;k++){
    const axis:number[]=[]
    for(let i=0;i<n;i++)if(finite[i])axis.push(snapshot[3*i+k])
    const values=Float64Array.from(axis).sort()
    for(let i=1;i<values.length;i++){
      const gap=values[i]-values[i-1]
      if(gap>NOISE*Math.max(1,Math.abs(values[i]),Math.abs(values[i-1]))&&gap<h)h=gap
    }
  }
  if(!Number.isFinite(h)||!(h>0))h=1
  const arrival=new Int32Array(n),attenuation=new Float64Array(n),degree=new Uint8Array(n)
  const qx=new Int32Array(n),qy=new Int32Array(n),qz=new Int32Array(n),bondable=new Uint8Array(n)
  let duration=0
  for(let i=0;i<n;i++){
    if(!finite[i])continue       // not a material site: no load, no bonds, never fails
    const x=snapshot[3*i],y=snapshot[3*i+1],z=snapshot[3*i+2],r2=(1-x)**2+y*y+z*z
    attenuation[i]=1/(.25+r2)
    // Unit wave speed; substep is 0.42 cell crossings.
    arrival[i]=Math.min(MAX_ARRIVAL,Math.round(Math.sqrt(r2)/(.42*h)))
    duration=Math.max(duration,arrival[i]+7)
    const ux=Math.round((x-low[0])/h),uy=Math.round((y-low[1])/h),uz=Math.round((z-low[2])/h)
    if(Math.abs(ux)<1<<30&&Math.abs(uy)<1<<30&&Math.abs(uz)<1<<30){qx[i]=ux;qy[i]=uy;qz[i]=uz;bondable[i]=1}
  }
  const sites=new Sites(qx,qy,qz)
  const from:number[]=[],to:number[]=[]
  for(let i=0;i<n;i++){
    if(!bondable[i])continue
    const q=[qx[i],qy[i],qz[i]]
    for(let k=0;k<3;k++)for(const sign of [-1,1]){
      q[k]+=sign
      const j=sites.find(q[0],q[1],q[2])
      q[k]-=sign
      if(j<0)continue
      from.push(j);to.push(i);degree[i]++;degree[j]++
    }
    sites.put(i)
  }
  const m=from.length
  // Earliest step at which a cell can move: its own arrival, or one step after a bonded neighbour moves.
  const wake=Int32Array.from(arrival)
  for(let i=0;i<n;i++)if(!finite[i])wake[i]=0x7fffffff
  for(let changed=true;changed;){
    changed=false
    for(let j=0;j<m;j++){
      const a=from[j],b=to[j]
      if(wake[a]+1<wake[b]){wake[b]=wake[a]+1;changed=true}
      else if(wake[b]+1<wake[a]){wake[a]=wake[b]+1;changed=true}
    }
  }
  const cellLive=new Int32Array(duration+1),cellOrder=new Int32Array(n)
  for(let i=0;i<n;i++)if(wake[i]<=duration)cellLive[wake[i]]++
  for(let t=1;t<=duration;t++)cellLive[t]+=cellLive[t-1]
  const place=new Int32Array(duration+1)
  for(let t=1;t<=duration;t++)place[t]=cellLive[t-1]
  for(let i=0;i<n;i++)if(wake[i]<=duration)cellOrder[place[wake[i]]++]=i
  const bondStart=new Int32Array(duration+2),bondOrder=new Int32Array(m),first=new Int32Array(m)
  for(let j=0;j<m;j++){first[j]=Math.min(wake[from[j]],wake[to[j]])+1;bondStart[first[j]+1]++}
  for(let t=1;t<=duration+1;t++)bondStart[t]+=bondStart[t-1]
  const next=bondStart.slice(0,duration+1)
  for(let j=0;j<m;j++)bondOrder[next[first[j]]++]=j
  return {n,from:Int32Array.from(from),to:Int32Array.from(to),arrival,attenuation,degree,duration,
    cellOrder,cellLive,bondOrder,bondStart,snapshot,fingerprint,memo:new Map()}
}

function geometry(cells:Lattice):Geometry {
  const old=identity.get(cells)
  if(old){
    // The cache key is the array object; its contents may have changed since.
    if(matches(old.snapshot,cells)){stressStats.identityHits++;return old}
    stressStats.stale++
  }
  const snapshot=new Float64Array(cells.length*3)
  for(let i=0;i<cells.length;i++){
    const c=cells[i]
    snapshot[3*i]=c[0];snapshot[3*i+1]=c[1];snapshot[3*i+2]=c[2]
  }
  const fingerprint=fingerprintOf(snapshot)
  let g=shared.find(s=>s.fingerprint===fingerprint&&equalSnapshots(s.snapshot,snapshot))
  if(g){
    stressStats.sharedHits++
    shared.splice(shared.indexOf(g),1)
  }else{
    stressStats.builds++
    g=build(snapshot,fingerprint)
  }
  shared.push(g)
  if(shared.length>SHARED)shared.shift()
  identity.set(cells,g)
  return g
}

const copy=(s:StressSolution):StressSolution=>({failed:s.failed.slice(),peak:s.peak.slice(),plastic:s.plastic.slice(),
  damage:s.damage.slice(),duration:s.duration,failedAt:s.failedAt.slice()})

/** Optional substep limit exposes the advancing front for tests and diagnostics.
 * The supplied grid is an immutable, axis-aligned cubic lattice in unit radii. */
export function solveStress(cells:Lattice,load:number,seed:number,steps=Infinity):StressSolution {
  const g=geometry(cells)
  const {from,to,degree,arrival,attenuation,duration,n,cellOrder,cellLive,bondOrder,bondStart}=g
  const m=from.length
  // A non-finite load would turn displacement to NaN and silently disable failure tests.
  const p=Number.isNaN(load)?0:Math.max(-MAX_LOAD,Math.min(MAX_LOAD,load))
  const s=Number.isFinite(seed)?seed:0
  const key=`${p}|${s}|${steps}`
  const known=g.memo.get(key)
  if(known){
    stressStats.memoHits++
    g.memo.delete(key);g.memo.set(key,known)
    return copy(known)
  }
  stressStats.solves++
  const failed=new Uint8Array(n),peak=new Float64Array(n),failedAt=new Int32Array(n).fill(-1)
  const plastic=new Float64Array(m),damage=new Float64Array(m)
  const total=Math.min(duration,steps)
  if(p!==0&&total>0){
    // Cell index and seed through the published hash: existing worlds fracture exactly as before.
    const strength=new Float64Array(n)
    for(let i=0;i<n;i++)strength[i]=materialStrength(i,s)
    const u=new Float64Array(n),velocity=new Float64Array(n),force=new Float64Array(n)
    const lost=new Float64Array(n)
    const active=new Int32Array(m)
    let count=0
    for(let t=0;t<total;t++){
      force.fill(0)
      // Springs join the working list in ascending index, so force sums keep a fixed order.
      const lo=bondStart[t],hi=bondStart[t+1]
      if(hi>lo){
        let a=count-1,b=hi-1,w=count+hi-lo-1
        while(b>=lo)active[w--]=a>=0&&active[a]>bondOrder[b]?active[a--]:bondOrder[b--]
        count+=hi-lo
      }
      let kept=0
      for(let k=0;k<count;k++){
        const j=active[k]
        const a=from[j],b=to[j]
        const strain=u[b]-u[a]-plastic[j]
        const yieldLimit=.32*(strength[a]+strength[b])
        const excess=Math.max(0,Math.abs(strain)-yieldLimit)
        if(excess>0){
          plastic[j]+=Math.sign(strain)*.24*excess
          const increment=Math.min(1-damage[j],.36*excess/yieldLimit)
          damage[j]+=increment
          lost[a]+=increment;lost[b]+=increment
        }
        const f=(1-damage[j])*strain
        force[a]+=f;force[b]-=f
        // A severed spring carries nothing for the rest of the solve.
        if(damage[j]!==1)active[kept++]=j
      }
      stressStats.bondVisits+=count
      count=kept
      const live=cellLive[t]
      stressStats.cellVisits+=live
      for(let k=0;k<live;k++){
        const i=cellOrder[k]
        const phase=t-arrival[i]
        const incident=phase>=0&&phase<pulse.length ? p*attenuation[i]*pulse[phase] : 0
        // Damped symplectic Euler. A damaged neighbourhood lowers local
        // tensile resistance; both compression and rebound count toward failure.
        velocity[i]=.87*velocity[i]+.42*(force[i]-.6*u[i]+incident)
        u[i]+=.42*velocity[i]
        const stress=Math.abs(incident+.08*force[i])
        peak[i]=Math.max(peak[i],stress)
        if(!failed[i]&&stress>strength[i]*(1-.18*lost[i]/Math.max(1,degree[i]))){failed[i]=1;failedAt[i]=t}
      }
    }
  }
  const result={failed,peak,plastic,damage,duration,failedAt}
  g.memo.set(key,copy(result))
  if(g.memo.size>MEMO)g.memo.delete(g.memo.keys().next().value as string)
  return result
}

/** Deterministic per-cell material strength in [0.86,1.14], from cell index and seed. */
export function materialStrength(index:number,seed:number):number {
  const s=Number.isFinite(seed)?seed:0
  return 1+((Math.imul(index+s,0x9e3779b1)>>>0)/4294967296-.5)*.28
}

/** Same solve with the contact point anywhere in the lattice frame. The lattice
 * is translated on a copy (inputs stay untouched), so the result is isotropic about `contact`. */
export function solveStressAt(cells:Lattice,contact:readonly [number,number,number],load:number,seed:number,steps=Infinity):StressSolution {
  const dx=1-contact[0],dy=-contact[1],dz=-contact[2]
  if(!dx&&!dy&&!dz)return solveStress(cells,load,seed,steps)
  const moved=cells.map(c=>[c[0]+dx,c[1]+dy,c[2]+dz])
  return solveStress(moved,load,seed,steps)
}

export interface StressSummary {
  cells:number
  failedCells:number
  failedFraction:number
  bonds:number
  severedBonds:number
  damagedBonds:number
  /** Mean bond damage over all bonds, 0 when there are none. */
  meanBondDamage:number
  peak:number
  /** Largest substep at which any cell first failed, or -1 when nothing failed. */
  lastFailure:number
}

/** Scalar digest of a solution for HUDs, tests and budgets. Never mutates it. */
export function summarizeStress(s:StressSolution):StressSummary {
  let failedCells=0,peak=0,lastFailure=-1,severed=0,damaged=0,sum=0
  for(let i=0;i<s.failed.length;i++){
    if(s.failed[i])failedCells++
    if(s.peak[i]>peak)peak=s.peak[i]
    if(s.failedAt[i]>lastFailure)lastFailure=s.failedAt[i]
  }
  for(let j=0;j<s.damage.length;j++){
    const d=s.damage[j]
    sum+=d
    if(d>0)damaged++
    if(d===1)severed++
  }
  const cells=s.failed.length,bonds=s.damage.length
  return {cells,failedCells,failedFraction:cells?failedCells/cells:0,bonds,severedBonds:severed,damagedBonds:damaged,
    meanBondDamage:bonds?sum/bonds:0,peak,lastFailure}
}

/** Cells that had failed by substep `step` (inclusive), as a fresh mask. */
export function failedBy(s:StressSolution,step:number):Uint8Array {
  const out=new Uint8Array(s.failedAt.length)
  for(let i=0;i<out.length;i++)out[i]=s.failedAt[i]>=0&&s.failedAt[i]<=step?1:0
  return out
}

/** Drop every shared and identity-cached geometry. Memoised solutions go with them. */
export function clearStressCache():void {shared.length=0;identity=new WeakMap()}

export function stressDamage(cells:Lattice,load:number,seed:number):Uint8Array {
  if(load<=0)return new Uint8Array(cells.length)
  return solveStress(cells,load,seed).failed
}
