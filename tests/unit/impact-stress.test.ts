import {expect,test} from 'bun:test'
import {clearStressCache,failedBy,materialStrength,resetStressStats,solveStress,solveStressAt,stressDamage,stressStats,summarizeStress} from '../../src/physics/impact/stress'
import {accretedScars,footprint,healScars,localDamage,meanScar,normalizeScars,scarAfterStrike,strikeScars,validScars,weakestFace} from '../../src/physics/impact/fractureMemory'

// Brute-force reference: O(n^2) neighbour search, every spring and cell visited every step.
function dense(cells:number[][],load:number,seed:number,steps=Infinity){
  const n=cells.length
  let h=Infinity
  for(let a=0;a<3;a++){
    const v=[...new Set(cells.map(c=>c[a]))].sort((p,q)=>p-q)
    for(let i=1;i<v.length;i++)h=Math.min(h,v[i]-v[i-1])
  }
  if(!Number.isFinite(h))h=1
  const from:number[]=[],to:number[]=[],degree=new Array(n).fill(0),arrival:number[]=[],att:number[]=[]
  let duration=0
  for(let i=0;i<n;i++){
    const [x,y,z]=cells[i],r2=(1-x)**2+y*y+z*z
    att.push(1/(.25+r2));arrival.push(Math.round(Math.sqrt(r2)/(.42*h)));duration=Math.max(duration,arrival[i]+7)
    for(let k=0;k<3;k++)for(const sign of [-1,1]){
      let j=-1
      for(let c=0;c<i;c++)if([0,1,2].every(a=>Math.abs(cells[c][a]-cells[i][a]-(a===k?sign*h:0))<h/4))j=c
      if(j>=0){from.push(j);to.push(i);degree[i]++;degree[j]++}
    }
  }
  const m=from.length,pulse=[.5,1,.55,.12]
  const failed=new Uint8Array(n),peak=new Float64Array(n),strength=new Float64Array(n)
  const plastic=new Float64Array(m),damage=new Float64Array(m)
  const u=new Float64Array(n),vel=new Float64Array(n),force=new Float64Array(n),lost=new Float64Array(n)
  for(let i=0;i<n;i++)strength[i]=1+((Math.imul(i+seed,0x9e3779b1)>>>0)/4294967296-.5)*.28
  for(let t=0;t<Math.min(duration,steps);t++){
    force.fill(0)
    for(let j=0;j<m;j++){
      if(damage[j]===1)continue
      const a=from[j],b=to[j],strain=u[b]-u[a]-plastic[j],limit=.32*(strength[a]+strength[b])
      const excess=Math.max(0,Math.abs(strain)-limit)
      if(excess>0){
        plastic[j]+=Math.sign(strain)*.24*excess
        const inc=Math.min(1-damage[j],.36*excess/limit)
        damage[j]+=inc;lost[a]+=inc;lost[b]+=inc
      }
      const f=(1-damage[j])*strain
      force[a]+=f;force[b]-=f
    }
    for(let i=0;i<n;i++){
      const phase=t-arrival[i],incident=phase>=0&&phase<4?load*att[i]*pulse[phase]:0
      vel[i]=.87*vel[i]+.42*(force[i]-.6*u[i]+incident)
      u[i]+=.42*vel[i]
      const stress=Math.abs(incident+.08*force[i])
      peak[i]=Math.max(peak[i],stress)
      if(stress>strength[i]*(1-.18*lost[i]/Math.max(1,degree[i])))failed[i]=1
    }
  }
  return {failed,peak,plastic,damage,duration,bonds:m}
}
const bitwise=(a:ArrayLike<number>,b:ArrayLike<number>)=>a.length===b.length&&Array.from(a).every((v,i)=>Object.is(v,b[i]))

function sphere(n:number){
  const cells:number[][]=[]
  for(let x=1-n;x<n;x+=2)for(let y=1-n;y<n;y+=2)for(let z=1-n;z<n;z+=2)
    if(x*x+y*y+z*z<=n*n)cells.push([x/n,y/n,z/n])
  return cells
}
const grid=sphere(11)
const fraction=(c:number[][],load:number)=>stressDamage(c,load,1).reduce((a,b)=>a+b,0)/c.length

test('a contact pulse starts near the impact face and reaches the back later',()=>{
  const face=grid.findIndex(([x,y,z])=>x===10/11&&!y&&!z)
  const back=grid.findIndex(([x,y,z])=>x===-10/11&&!y&&!z)
  const early=solveStress(grid,6,1,4)
  expect(early.failed[face]).toBe(1)
  expect(early.peak[back]).toBe(0)
  const late=solveStress(grid,6,1)
  expect(late.failed[back]).toBe(1)
  expect(late.peak[back]).toBeLessThan(late.peak[face])
})

test('elastic loads leave no permanent strain or bond damage',()=>{
  const s=solveStress(grid,.01,17)
  expect(s.failed.some(Boolean)).toBe(false)
  expect(s.plastic.some(Boolean)).toBe(false)
  expect(s.damage.some(Boolean)).toBe(false)
  expect(s.peak.some(Boolean)).toBe(true)
})

test('strong loads leave plastic strain, sever bonds and do not repair prior damage',()=>{
  const early=solveStress(grid,2,3,9),late=solveStress(grid,2,3)
  expect(early.damage.some(Boolean)).toBe(true)
  expect(late.damage.includes(1)).toBe(true)
  expect(late.damage.every((v,i)=>v>=early.damage[i]&&v<=1)).toBe(true)
  expect(late.failed.every((v,i)=>v>=early.failed[i])).toBe(true)
  expect(late.plastic.some(v=>Math.abs(v)>.01)).toBe(true)
  expect(late.plastic.every(Number.isFinite)).toBe(true)
})

test('different material seeds change the crack pattern without leaking state',()=>{
  const before=structuredClone(grid)
  const first=stressDamage(grid,1,100)
  expect(first).not.toEqual(stressDamage(grid,1,101))
  expect(stressDamage(grid,0,100).some(Boolean)).toBe(false)
  expect(stressDamage(grid,1,100)).toEqual(first)
  expect(stressDamage(before,1,100)).toEqual(first)
  expect(grid).toEqual(before)
})

test('bond geometry joins face neighbours only, independent of input ordering',()=>{
  const c=[[1,0,0],[0,0,0],[0,1,0],[0,1,1]]
  expect(solveStress(c,1,1).damage).toHaveLength(3)
  expect(solveStress(c.reverse(),1,1).damage).toHaveLength(3)
  expect(stressDamage([],1,1)).toHaveLength(0)
  expect(stressDamage([[1,0,0]],1,1)[0]).toBe(1)
})

for(const n of [7,11,15]){
  const c=sphere(n)
  test(`n=${n} increasing pulse loads give increasing mass loss`,()=>{
    let prev=0
    for(const load of [.3,.5,.8,1,2,6]){
      const f=fraction(c,load)
      expect(f).toBeGreaterThan(prev)
      prev=f
    }
    expect(prev).toBe(1)
  })
  for(const load of [.5,1,2])test(`n=${n} load=${load} tracks the contact-centred failure volume`,()=>{
    // Intersection of a unit sphere and the attenuation envelope centred
    // one radius away. This checks behaviour against the analytic baseline.
    const r=Math.sqrt(load-.25)
    const expected=r**3*(8-3*r)/16
    expect(Math.abs(fraction(c,load)-expected)).toBeLessThan(.04)
  })
}

// ---- Solver and geometry production behaviour ----

test('1 integer lattice index builds the same bonds as brute-force search for any input order', () => {
  const base=sphere(7)
  const shuffled=base.map((c,i)=>[(i*37)%base.length,c] as const).sort((a,b)=>a[0]-b[0]).map(v=>v[1])
  for(const cells of [base,shuffled,[...base].reverse()])for(const [load,seed,steps] of [[.5,1,Infinity],[2,9,Infinity],[6,3,5]] as const){
    const a=solveStress(cells,load,seed,steps),b=dense(cells,load,seed,steps)
    expect(bitwise(a.damage,b.damage)&&bitwise(a.plastic,b.plastic)).toBe(true)
    expect(bitwise(a.peak,b.peak)&&bitwise(a.failed,b.failed)).toBe(true)
    expect(a.damage).toHaveLength(b.bonds)
  }
})

test('2 float-noisy lattice coordinates still bond into the same lattice', () => {
  const clean=sphere(7)
  const noisy=clean.map((c,i)=>c.map((v,k)=>v+Math.sin(i*12.9898+k*78.233)*1e-12))
  const a=solveStress(clean,1,5),b=solveStress(noisy,1,5)
  expect(b.damage).toHaveLength(a.damage.length)
  expect(a.damage.length).toBe(dense(clean,1,5).bonds)
  expect(b.failed).toEqual(a.failed)
  expect(b.duration).toBe(a.duration)
})

test('3 non-finite cells are inert and an outlier cannot stretch the solve', () => {
  const base=sphere(7),clean=solveStress(base,1,5)
  const holed=[...base,[NaN,0,0],[0,Infinity,0]]
  const holes=solveStress(holed,1,5)
  expect(holes.failed[base.length]+holes.failed[base.length+1]).toBe(0)
  expect(holes.peak[base.length]+holes.peak[base.length+1]).toBe(0)
  expect(Array.from(holes.failed.subarray(0,base.length))).toEqual(Array.from(clean.failed))
  const far=solveStress([...base,[1e9,0,0]],1,5)
  expect(far.duration).toBeLessThanOrEqual(4096+7)
  expect(Array.from(far.failed.subarray(0,base.length))).toEqual(Array.from(clean.failed))
  expect(far.failed[base.length]).toBe(0)
})

test('4 an in-place edited lattice is re-read instead of served from a stale geometry', () => {
  const cells=sphere(7).map(c=>[...c])
  const before=stressDamage(cells,1,4)
  const stale=stressStats.stale
  for(const c of cells)c[0]*=1.5
  cells.pop()
  const after=stressDamage(cells,1,4)
  expect(stressStats.stale).toBe(stale+1)
  expect(after).toHaveLength(cells.length)
  expect(after).toEqual(stressDamage(cells.map(c=>[...c]),1,4))
  expect(after).not.toEqual(before.subarray(0,after.length))
})

test('5 equal-content lattices share one geometry and stay independent', () => {
  const make=()=>sphere(9).map(c=>c.map(v=>v*1.0001))
  const first=make(),second=make()
  resetStressStats()
  stressDamage(first,1,31)
  expect(stressStats.builds).toBe(1)
  const other=stressDamage(second,1,32)
  expect(stressStats.builds).toBe(1)
  expect(stressStats.sharedHits).toBe(1)
  second[0][1]=.123
  expect(stressDamage(first,1,32)).toEqual(other)
  stressDamage(second,1,32)
  expect(stressStats.builds).toBe(2)
  // a bounded registry: nine different lattices cannot keep nine geometries alive
  for(let k=0;k<9;k++)stressDamage(sphere(5).map(c=>c.map(v=>v+k*1e-3)),1,1)
  resetStressStats()
  stressDamage(make(),1,31)
  expect(stressStats.builds).toBe(1)
})

test('6 springs and cells stay asleep until the pulse can reach them', () => {
  const c=sphere(13),n=c.length,T=dense(c,1,1).duration
  resetStressStats()
  const full=solveStress(c,1,601)
  const bonds=full.damage.length
  expect(stressStats.bondVisits).toBeLessThan(.7*bonds*T)
  expect(stressStats.cellVisits).toBeLessThan(.7*n*T)
  resetStressStats()
  solveStress(c,.4,602,4)
  expect(stressStats.cellVisits).toBeLessThan(.4*n*4)
  expect(stressStats.bondVisits).toBeLessThan(.5*bonds*4)
})

test('7 severed springs leave the working list', () => {
  const c=sphere(13)
  resetStressStats()
  const weak=solveStress(c,.05,611)
  const weakVisits=stressStats.bondVisits
  expect(weak.damage.includes(1)).toBe(false)
  resetStressStats()
  const strong=solveStress(c,40,611)
  expect(strong.damage.filter(v=>v===1).length).toBeGreaterThan(.5*strong.damage.length)
  expect(stressStats.bondVisits).toBeLessThan(.7*weakVisits)
  expect(bitwise(strong.damage,dense(c,40,611).damage)).toBe(true)
})

test('8 non-finite loads and seeds degrade to defined results', () => {
  const nan=solveStress(grid,NaN,1)
  expect(nan.failed.some(Boolean)||nan.peak.some(Boolean)||nan.damage.some(Boolean)).toBe(false)
  expect(stressDamage(grid,NaN,1).some(Boolean)).toBe(false)
  const inf=solveStress(grid,Infinity,1)
  expect(inf.failed.every(Boolean)).toBe(true)
  expect(inf.peak.every(Number.isFinite)&&inf.plastic.every(Number.isFinite)&&inf.damage.every(Number.isFinite)).toBe(true)
  expect(stressDamage(grid,1,NaN)).toEqual(stressDamage(grid,1,0))
  expect(stressDamage(grid,1,Infinity)).toEqual(stressDamage(grid,1,0))
  const c=sphere(9)
  resetStressStats()
  const zero=solveStress(c,0,777)
  expect(stressStats.bondVisits+stressStats.cellVisits).toBe(0)
  expect(zero.peak.some(Boolean)||zero.failed.some(Boolean)).toBe(false)
  expect(zero.duration).toBe(dense(c,0,777).duration)
})

test('9 crack-front timing records when each cell first failed', () => {
  const face=grid.findIndex(([x,y,z])=>x===10/11&&!y&&!z)
  const back=grid.findIndex(([x,y,z])=>x===-10/11&&!y&&!z)
  const full=solveStress(grid,6,1)
  expect(full.failedAt.every((t,i)=>(t>=0)===(full.failed[i]===1))).toBe(true)
  expect(full.failedAt[face]).toBeLessThan(full.failedAt[back])
  expect(full.failedAt[face]).toBeGreaterThanOrEqual(0)
  // a truncated run is a prefix of the full history
  const early=solveStress(grid,6,1,5)
  early.failedAt.forEach((t,i)=>{if(t>=0)expect(full.failedAt[i]).toBe(t);else expect(full.failedAt[i]===-1||full.failedAt[i]>=5).toBe(true)})
  expect(early.failedAt[back]).toBe(-1)
  // time of failure grows with distance from the contact point over the whole body
  const rank=(v:number[])=>v
  const dist=grid.map(([x,y,z])=>Math.hypot(1-x,y,z))
  const pairs=grid.map((_,i)=>i).filter(i=>full.failedAt[i]>=0)
  const mean=(f:(i:number)=>number)=>pairs.reduce((s,i)=>s+f(i),0)/pairs.length
  const md=mean(i=>dist[i]),mt=mean(i=>full.failedAt[i])
  const cov=mean(i=>(dist[i]-md)*(full.failedAt[i]-mt))
  expect(cov).toBeGreaterThan(0)
  expect(rank([1])).toEqual([1])
})

test('10 repeating a solve returns a private copy of the remembered result', () => {
  const c=sphere(9)
  resetStressStats()
  const first=solveStress(c,1.5,901)
  expect(stressStats.solves).toBe(1)
  const snapshot=structuredClone({failed:Array.from(first.failed),damage:Array.from(first.damage),failedAt:Array.from(first.failedAt)})
  first.failed.fill(1);first.damage.fill(.5);first.failedAt.fill(7)
  const again=solveStress(c,1.5,901)
  expect(stressStats.solves).toBe(1)
  expect(stressStats.memoHits).toBe(1)
  expect(Array.from(again.failed)).toEqual(snapshot.failed)
  expect(Array.from(again.damage)).toEqual(snapshot.damage)
  expect(Array.from(again.failedAt)).toEqual(snapshot.failedAt)
  expect(again.failed).not.toBe(first.failed)
  solveStress(c,1.5,902);solveStress(c,1.6,901);solveStress(c,1.5,901,6)
  expect(stressStats.solves).toBe(4)
  expect(stressStats.memoHits).toBe(1)
})

// ---- New in Orbcraft ----

test('11 contact point can move without changing the physics', () => {
  const c=sphere(7),before=structuredClone(c)
  const base=solveStress(c,1.5,3)
  const shifted=c.map(p=>[p[0]+.5,p[1]-.25,p[2]+.125])
  const moved=solveStressAt(shifted,[1.5,-.25,.125],1.5,3)
  // translation re-rounds coordinates, so compare to tolerance, not bits
  expect(Array.from(moved.failed)).toEqual(Array.from(base.failed))
  moved.damage.forEach((d,i)=>expect(Math.abs(d-base.damage[i])).toBeLessThan(1e-6))
  expect(solveStressAt(c,[1,0,0],1.5,3).failed).toEqual(base.failed)
  expect(c).toEqual(before)
})

test('12 summary and time slices digest a solution without mutating it', () => {
  const s=solveStress(grid,6,1),copy=structuredClone({f:Array.from(s.failed),a:Array.from(s.failedAt)})
  const sum=summarizeStress(s)
  expect(sum.cells).toBe(grid.length)
  expect(sum.failedFraction).toBeCloseTo(sum.failedCells/grid.length)
  expect(sum.severedBonds).toBeLessThanOrEqual(sum.damagedBonds)
  expect(sum.lastFailure).toBe(Math.max(...s.failedAt))
  expect(failedBy(s,-1).some(Boolean)).toBe(false)
  expect(failedBy(s,sum.lastFailure)).toEqual(s.failed)
  expect(Array.from(s.failed)).toEqual(copy.f);expect(Array.from(s.failedAt)).toEqual(copy.a)
  expect(summarizeStress(solveStress([],1,1))).toMatchObject({cells:0,failedFraction:0,meanBondDamage:0,lastFailure:-1})
})

test('13 material strength is a bounded deterministic hash and the cache can be cleared', () => {
  for(let i=0;i<200;i++){const v=materialStrength(i,7);expect(v).toBeGreaterThanOrEqual(.86);expect(v).toBeLessThanOrEqual(1.14)}
  expect(materialStrength(5,NaN)).toBe(materialStrength(5,0))
  const c=sphere(5)
  stressDamage(c,1,1)
  clearStressCache()
  resetStressStats()
  stressDamage(c,1,1)
  expect(stressStats.builds).toBe(1)
})

// ---- Directional fatigue (fracture memory) ----

test('a scar rotates with the crust, blends along diagonals and separates poles', () => {
  const x=footprint([1,0,0],0,1)
  expect(x).toEqual([1,0,0,0,0,0])
  expect(localDamage(x,footprint([0,1,0],Math.PI/2,1))).toBeCloseTo(1)
  expect(localDamage(x,footprint([1,0,0],0,-1))).toBe(0)
  expect(localDamage(x,footprint([.6,0,.8],0,1))).toBeCloseTo(.36)
  expect(footprint([0,0,1],3,-1)).toEqual([0,0,0,0,0,1])
})

test('cyclic loading saturates, respects yield, includes excavation and does not mutate history', () => {
  const w=footprint([1,0,0],0,1)
  expect(scarAfterStrike(undefined,w,.01,0)).toBeUndefined()
  const s=Object.freeze(scarAfterStrike(undefined,w,.3,0)!)
  expect(scarAfterStrike(s,w,.3,0)![0]).toBeGreaterThan(s[0])
  expect(scarAfterStrike(undefined,w,.3,.1)![0]).toBeGreaterThan(s[0])
  expect(scarAfterStrike(s,w,1e12,0)).toEqual(w)
  expect(s[0]).toBeLessThan(.1)
})

test('fallback averages infall over orientations, keeping the dominant body axes', () => {
  expect(accretedScars({mass:2,scars:[1,0,0,0,0,0]},{mass:2,scars:[1,0,0,1,1,0]})).toEqual([.75,.25,.25,.25,.25,.25])
  expect(accretedScars({mass:1},{mass:1})).toBeUndefined()
})

test('scar validation accepts only six lobes in [0,1]; normalisation repairs the rest', () => {
  expect(validScars([0,1,.5,0,0,0])).toBe(true)
  for(const bad of [null,[],[1,2,0,0,0,0],['0',0,0,0,0,0],[0,0,0,0,0,-.1]])expect(validScars(bad)).toBe(false)
  expect(normalizeScars([2,-1,NaN,.5,'x',0])).toEqual([1,0,0,.5,0,0])
  expect(normalizeScars([1,2])).toBeUndefined()
  expect(normalizeScars(null)).toBeUndefined()
})

test('strike, heal and inspect scars as one pipeline', () => {
  const hit=strikeScars(undefined,[1,0,0],0,1,.5,0)!
  expect(validScars(hit)).toBe(true)
  expect(weakestFace(hit)).toMatchObject({face:0})
  expect(meanScar(hit)).toBeCloseTo(hit[0]/6)
  const half=healScars(hit,.5)!
  expect(half[0]).toBeCloseTo(hit[0]/2)
  expect(healScars(hit,1)).toBeUndefined()
  expect(healScars(undefined,.5)).toBeUndefined()
  expect(healScars(hit,NaN)).toEqual([...hit])
  expect(weakestFace(undefined)).toBeUndefined()
  expect(meanScar(undefined)).toBe(0)
})
