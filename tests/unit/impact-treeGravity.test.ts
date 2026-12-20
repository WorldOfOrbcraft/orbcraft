import {expect,test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {inspectHydro,type HydroState} from '../../src/physics/impact/hydro'
import {
  SOFTENING_PER_H,buildHydroTree,cellMoments,compareTreeToDirect,directGravity,fieldAt,forceBalance,gravityTimeStep,runTreeGravity,
  stepTreeGravity,thetaForTolerance,tidalEigenvalues,treeAcceleration,treeBodies,treeEnergy,treePotential,treeStructure,treeTidal
} from '../../src/physics/impact/treeGravity'

const G = 6.674e-11
const IDEAL = {kind:'ideal' as const,gamma:1.4}

/** n particles of 0.5–1.5e19 kg in a ball of about 1e5 m, softening h/2 = 1 km. */
function cluster(n:number,seed=7,gravity=G,hM=2000):HydroState {
  const rnd = mulberry32(seed),g = () => (rnd()+rnd()+rnd()-1.5)*1e5
  return {timeS:0,steps:0,hM,gravity,viscosity:1,materials:[IDEAL],
    particles:Array.from({length:n},() => ({massKg:1e19*(.5+rnd()),positionM:[g(),g(),g()] as [number,number,number],
      velocityMs:[(rnd()-.5)*20,(rnd()-.5)*20,(rnd()-.5)*20] as [number,number,number],energyJkg:1,material:0}))}
}
function pair(d:number,m1=1e22,m2=1e22,hM=100):HydroState {
  return {timeS:0,steps:0,hM,gravity:G,viscosity:1,materials:[IDEAL],particles:[
    {massKg:m1,positionM:[-d/2,0,0],velocityMs:[0,0,0],energyJkg:1,material:0},
    {massKg:m2,positionM:[d/2,0,0],velocityMs:[0,0,0],energyJkg:1,material:0}]}
}
const rms = (a:ArrayLike<number>,n:number) => {let s = 0;for (let i = 0;i<a.length;i++) s += a[i]**2;return Math.sqrt(s/n)}
function errorOf(a:ArrayLike<number>,b:ArrayLike<number>,n:number) {
  const d = new Float64Array(a.length)
  for (let i = 0;i<a.length;i++) d[i] = a[i]-b[i]
  return rms(d,n)/rms(b,n)
}
const relClose = (a:number,b:number,rel:number) => expect(Math.abs(a-b)).toBeLessThanOrEqual(rel*Math.max(Math.abs(a),Math.abs(b)))

// 1. bodies

test('particles become arrays in state order with the hydro softening, and the state is untouched',() => {
  const s = cluster(40),copy = structuredClone(s),b = treeBodies(s)
  expect(b.count).toBe(40)
  expect(b.softeningM).toBe(SOFTENING_PER_H*s.hM)
  expect(b.softeningM).toBe(1000)
  expect(b.r.every(v => v===0)).toBe(true)
  expect(b.massKg).toBeCloseTo(s.particles.reduce((t,q) => t+q.massKg,0),0)
  expect([b.x[5],b.y[5],b.z[5],b.m[5]]).toEqual([...s.particles[5].positionM,s.particles[5].massKg])
  expect(b.gravity).toBe(G)
  expect(s).toEqual(copy)
  const bad = (f:(s:HydroState) => void) => {const t = cluster(3);f(t);expect(() => treeBodies(t)).toThrow(RangeError)}
  bad(t => {t.hM = 0})
  bad(t => {t.gravity = -1})
  bad(t => {t.gravity = NaN})
  bad(t => {t.particles = []})
  bad(t => {t.particles[1].massKg = 0})
  bad(t => {t.particles[2].positionM[1] = Infinity})
})

// 2. tree

test('the octree partitions every particle once and carries the total mass and centre',() => {
  const s = cluster(500),h = buildHydroTree(s,{theta:.5,leafSize:6}),t = treeStructure(h)
  expect(t.partition).toBe(true)
  expect(Math.abs(t.rootMassError)).toBeLessThan(1e-14)
  expect(t.centreErrorM).toBeLessThan(1e-7)
  expect(t.largestLeaf).toBeLessThanOrEqual(6)
  expect(t.depth).toBeGreaterThan(2)
  expect(t.leaves).toBeGreaterThan(500/6)
  expect(t.nodes).toBeGreaterThan(t.leaves)
  expect(t.rootSideM).toBeGreaterThan(1e5)
  const again = buildHydroTree(s,{theta:.5,leafSize:6})
  expect(Array.from(again.tree.perm.subarray(0,500))).toEqual(Array.from(h.tree.perm.subarray(0,500)))
  expect(h.theta).toBe(.5)
  expect(buildHydroTree(s).leafSize).toBe(8)
  for (const o of [{theta:-1},{theta:NaN},{leafSize:0},{leafSize:2.5}]) expect(() => buildHydroTree(s,o)).toThrow(RangeError)
})

test('coincident particles stay in one capped leaf and a single particle is a one-node tree',() => {
  const s = cluster(30)
  for (const q of s.particles) q.positionM = [5,5,5]
  const t = treeStructure(buildHydroTree(s,{leafSize:4}))
  expect(t.partition).toBe(true)
  expect(t.largestLeaf).toBe(30)
  const one = treeStructure(buildHydroTree(cluster(1)))
  expect([one.nodes,one.leaves,one.depth]).toEqual([1,1,0])
  expect(one.partition).toBe(true)
})

// 3. multipoles

test('second moments equal the direct sum, add by the parallel-axis rule and have a zero-trace quadrupole',() => {
  const s = cluster(300),h = buildHydroTree(s,{leafSize:5}),root = cellMoments(h,0)
  let c = [0,0,0],M = 0
  for (const q of s.particles) {M += q.massKg;for (let k = 0;k<3;k++) c[k] += q.massKg*q.positionM[k]}
  c = c.map(v => v/M)
  const sum = [0,0,0,0,0,0]
  for (const q of s.particles) {
    const d = q.positionM.map((v,k) => v-c[k])
    sum[0] += q.massKg*d[0]*d[0];sum[1] += q.massKg*d[0]*d[1];sum[2] += q.massKg*d[0]*d[2]
    sum[3] += q.massKg*d[1]*d[1];sum[4] += q.massKg*d[1]*d[2];sum[5] += q.massKg*d[2]*d[2]
  }
  root.secondMoment.forEach((v,k) => relClose(v,sum[k],1e-11))
  expect(root.bodies).toBe(300)
  expect(root.leaf).toBe(false)
  const trace = root.tracelessQuadrupole[0]+root.tracelessQuadrupole[3]+root.tracelessQuadrupole[5]
  expect(Math.abs(trace)).toBeLessThan(1e-12*root.secondMoment[0])
  relClose(root.b2,root.secondMoment[0]+root.secondMoment[3]+root.secondMoment[5],1e-12)
  expect(root.b3).toBeLessThanOrEqual(root.massKg*root.extentM**3*(1+1e-12))
  expect(root.b2).toBeLessThanOrEqual(root.massKg*root.extentM**2*(1+1e-12))
  const t = h.tree
  let inner = 0
  for (let n = 0;n<t.nodes;n++) {
    if (t.leaf[n]) continue
    inner++
    const p = cellMoments(h,n),acc = [0,0,0,0,0,0]
    for (let k = t.first[n];k<t.first[n]+t.count[n];k++) {
      const q = cellMoments(h,k),d = [q.centreM[0]-p.centreM[0],q.centreM[1]-p.centreM[1],q.centreM[2]-p.centreM[2]]
      const parts = [d[0]*d[0],d[0]*d[1],d[0]*d[2],d[1]*d[1],d[1]*d[2],d[2]*d[2]]
      for (let e = 0;e<6;e++) acc[e] += q.secondMoment[e]+q.massKg*parts[e]
    }
    acc.forEach((v,e) => expect(Math.abs(v-p.secondMoment[e])).toBeLessThanOrEqual(1e-10*p.secondMoment[0]+1e-12*Math.abs(v)))
  }
  expect(inner).toBeGreaterThan(20)
  expect(() => cellMoments(h,t.nodes)).toThrow(RangeError)
  expect(() => cellMoments(h,-1)).toThrow(RangeError)
})

test('two equal masses have the analytic second moment and a zero-trace quadrupole of 2 m s² (2, -1, -1)',() => {
  const m = 3e20,h = buildHydroTree(pair(2e4,m,m),{leafSize:1}),root = cellMoments(h,0),s = 1e4
  expect(root.secondMoment[0]).toBeCloseTo(2*m*s*s,-15)
  expect(root.secondMoment[3]).toBe(0)
  expect(root.tracelessQuadrupole[0]).toBeCloseTo(4*m*s*s,-15)
  expect(root.tracelessQuadrupole[3]).toBeCloseTo(-2*m*s*s,-15)
  expect(root.b3).toBeCloseTo(2*m*s**3,-20)
})

// 4. acceleration

test('a pair accelerates by the softened Newton law, equal and opposite in momentum',() => {
  const s = pair(1e5,2e22,5e21,300),e = 150,r = treeAcceleration(s,{theta:0,order:1})
  const k = 1e5/(1e10+e*e)**1.5
  expect(r.accelerationMs2[0]).toBeCloseTo(G*5e21*k,12)
  expect(r.accelerationMs2[3]).toBeCloseTo(-G*2e22*k,12)
  expect(r.accelerationMs2[1]).toBe(0)
  expect(2e22*r.accelerationMs2[0]+5e21*r.accelerationMs2[3]).toBeCloseTo(0,2)
  expect(r.interactions).toEqual({cells:0,bodies:2})
  expect(r.boundMs2[0]).toBe(0)
})

test('theta 0 reproduces the direct sum for every walk and order',() => {
  const s = cluster(250),d = directGravity(s)
  for (const o of [{order:1 as const},{order:2 as const},{method:'dual' as const},{method:'dual' as const,symmetric:true}]) {
    const t = treeAcceleration(s,{theta:0,...o})
    expect(errorOf(t.accelerationMs2,d.accelerationMs2,250)).toBeLessThan(1e-13)
    expect(Math.max(...t.boundMs2)).toBe(0)
  }
})

test('on isolated particles the tree and the direct sum agree with inspectHydro gravity and potential',() => {
  const s = cluster(12)
  s.hM = 500
  s.particles.forEach((q,i) => {q.positionM = [i*3e4,(i%3)*4e4,(i%5)*2e4]})
  const hydro = inspectHydro(s),d = directGravity(s),t = treeAcceleration(s,{theta:0})
  const flat = Float64Array.from(hydro.acceleration.flat())
  expect(errorOf(flat,d.accelerationMs2,12)).toBeLessThan(1e-13)
  expect(errorOf(t.accelerationMs2,flat,12)).toBeLessThan(1e-13)
  relClose(d.potentialEnergyJ,hydro.potentialJ,1e-13)
  relClose(treePotential(s,{theta:0}).potentialEnergyJ,hydro.potentialJ,1e-13)
  expect(hydro.potentialJ).toBeLessThan(0)
})

test('every particle is within its bound, and the bound is tight enough to be informative',() => {
  const s = cluster(400),d = directGravity(s)
  const cases = [{theta:.3,order:1 as const},{theta:.6,order:1 as const},{theta:1,order:1 as const},{theta:.3,order:2 as const},
    {theta:.6,order:2 as const},{theta:1,order:2 as const},{theta:.6,method:'dual' as const},{theta:.6,method:'dual' as const,symmetric:true}]
  for (const o of cases) {
    const t = treeAcceleration(s,o),scale = rms(d.accelerationMs2,400)
    for (let i = 0;i<400;i++) {
      const err = Math.hypot(t.accelerationMs2[3*i]-d.accelerationMs2[3*i],t.accelerationMs2[3*i+1]-d.accelerationMs2[3*i+1],t.accelerationMs2[3*i+2]-d.accelerationMs2[3*i+2])
      expect(err).toBeLessThanOrEqual(t.boundMs2[i]+1e-12*scale)
    }
    const c = compareTreeToDirect(s,o)
    expect(c.boundHolds).toBe(true)
    expect(c.worstBoundRatio).toBeLessThanOrEqual(1)
    expect(c.worstBoundRatio).toBeGreaterThan(1e-4)
  }
})

test('the quadrupole lowers the error, and error falls with the opening angle',() => {
  const s = cluster(600),d = directGravity(s),err = (o:object) => errorOf(treeAcceleration(s,o).accelerationMs2,d.accelerationMs2,600)
  for (const theta of [.4,.7,1]) expect(err({theta,order:2})).toBeLessThan(err({theta,order:1})/2)
  expect(err({theta:.3,order:1})).toBeLessThan(err({theta:.6,order:1}))
  expect(err({theta:.6,order:1})).toBeLessThan(err({theta:1,order:1}))
  expect(err({theta:.3,order:2})).toBeLessThan(err({theta:.6,order:2}))
  expect(err({theta:.6,order:2})).toBeLessThan(err({theta:1,order:2}))
  expect(err({theta:.5,order:2})).toBeLessThan(5e-3)
})

test('the walk visits a small fraction of the pairs and fewer at larger theta',() => {
  const s = cluster(1500),c = (theta:number) => compareTreeToDirect(s,{theta,order:2}).workFraction!
  expect(c(.5)).toBeLessThan(.35)
  expect(c(1)).toBeLessThan(c(.5))
  expect(c(.5)).toBeLessThan(c(.25))
  expect(c(0)).toBeGreaterThan(.99)
})

test('a dual-walk tree equals the library walk and a prebuilt tree gives the same numbers as a state',() => {
  const s = cluster(120),h = buildHydroTree(s,{theta:.6})
  const a = treeAcceleration(h,{order:1,method:'probe'}),b = treeAcceleration(s,{theta:.6,order:1})
  expect(Array.from(a.accelerationMs2)).toEqual(Array.from(b.accelerationMs2))
  expect(treeAcceleration(h,{method:'dual'}).order).toBe(1)
  expect(treeAcceleration(h,{method:'dual'}).interactions).toBeNull()
  expect(() => treeAcceleration(s,{order:3 as never})).toThrow(RangeError)
  expect(() => treeAcceleration(s,{method:'dual',order:2})).toThrow(RangeError)
  expect(() => treeAcceleration(s,{symmetric:true})).toThrow(RangeError)
  expect(() => treeAcceleration(s,{method:'x' as never})).toThrow(RangeError)
})

test('accelerations scale with the masses and G exactly, and zero gravity gives zeros',() => {
  const s = cluster(150),t = treeAcceleration(s,{theta:.6}).accelerationMs2
  const twice = structuredClone(s)
  for (const q of twice.particles) q.massKg *= 2
  const u = treeAcceleration(twice,{theta:.6}).accelerationMs2,g = structuredClone(s)
  g.gravity = 3*G
  const v = treeAcceleration(g,{theta:.6}).accelerationMs2
  for (let i = 0;i<t.length;i++) {
    relClose(u[i],2*t[i],1e-12)
    relClose(v[i],3*t[i],1e-12)
  }
  s.gravity = 0
  expect(treeAcceleration(s).accelerationMs2.every(x => x===0)).toBe(true)
  expect(treePotential(s).potentialEnergyJ).toBe(0)
  expect(fieldAt(s,[0,0,0]).potentialJkg).toBe(0)
})

test('the tree and its input are not modified by any walk',() => {
  const s = cluster(80),copy = structuredClone(s),h = buildHydroTree(s)
  const perm = Array.from(h.tree.perm),mass = Array.from(h.tree.mass.subarray(0,h.tree.nodes))
  treeAcceleration(h);treePotential(h);treeTidal(h);fieldAt(h,[0,0,0])
  compareTreeToDirect(s);thetaForTolerance(s,1e-3);runTreeGravity(s,5,5,{theta:.5})
  expect(s).toEqual(copy)
  expect(Array.from(h.tree.perm)).toEqual(perm)
  expect(Array.from(h.tree.mass.subarray(0,h.tree.nodes))).toEqual(mass)
})

// 5. potential

test('a pair has potential -G m1 m2 / sqrt(d² + ε²) and per-particle potentials of the other mass',() => {
  const s = pair(1e5,2e22,5e21,300),e2 = 150**2,r = treePotential(s,{theta:0}),U = -G*2e22*5e21/Math.sqrt(1e10+e2)
  relClose(r.potentialEnergyJ,U,1e-13)
  relClose(r.potentialJkg[0],-G*5e21/Math.sqrt(1e10+e2),1e-13)
  relClose(r.potentialJkg[1],-G*2e22/Math.sqrt(1e10+e2),1e-13)
  expect(r.boundEnergyJ).toBe(0)
})

test('tree potentials equal the direct sum at theta 0 and fall within their bounds, better with the quadrupole',() => {
  const s = cluster(400),d = directGravity(s)
  const exact = treePotential(s,{theta:0})
  expect(errorOf(exact.potentialJkg,d.potentialJkg,400)).toBeLessThan(1e-13)
  relClose(exact.potentialEnergyJ,d.potentialEnergyJ,1e-13)
  let prev = Infinity
  for (const order of [1,2] as const) {
    const t = treePotential(s,{theta:.6,order})
    for (let i = 0;i<400;i++) expect(Math.abs(t.potentialJkg[i]-d.potentialJkg[i])).toBeLessThanOrEqual(t.boundJkg[i]+1e-12*Math.abs(d.potentialJkg[i]))
    const e = Math.abs(t.potentialEnergyJ-d.potentialEnergyJ)
    expect(e).toBeLessThanOrEqual(t.boundEnergyJ)
    expect(e).toBeLessThan(prev)
    prev = e
    expect(compareTreeToDirect(s,{theta:.6,order}).energyBoundHolds).toBe(true)
  }
  expect(Math.abs(treePotential(s,{theta:.6,order:2}).potentialEnergyJ/d.potentialEnergyJ-1)).toBeLessThan(2e-3)
})

test('the point field at a particle position excluding it matches the particle walk, and a far point is a point mass',() => {
  const s = cluster(200),h = buildHydroTree(s,{theta:.5}),a = treeAcceleration(h),p = treePotential(h)
  const f = fieldAt(h,s.particles[17].positionM,{exclude:17})
  for (let k = 0;k<3;k++) expect(f.accelerationMs2[k]).toBe(a.accelerationMs2[51+k])
  expect(f.potentialJkg).toBe(p.potentialJkg[17])
  expect(f.boundAccelerationMs2).toBe(a.boundMs2[17])
  expect(f.cells).toBeGreaterThan(0)
  const M = treeBodies(s).massKg,far = fieldAt(h,[1e9,0,0])
  relClose(far.potentialJkg,-G*M/1e9,1e-3)
  relClose(far.accelerationMs2[0],-G*M/1e18,2e-3)
  expect(far.cells).toBe(1)
  expect(far.bodies).toBe(0)
  expect(() => fieldAt(h,[NaN,0,0])).toThrow(RangeError)
})

// 6. tidal

test('a pair has the analytic softened tidal tensor, trace -3 G m ε² / e⁵',() => {
  const s = pair(1e5,2e22,5e21,300),e2 = 1e10+150**2,e = Math.sqrt(e2),m = 5e21
  const t = treeTidal(s,{theta:0}).tensorS2
  relClose(t[0],G*m*(3e10/e**5-1/e**3),1e-12)
  relClose(t[3],-G*m/e**3,1e-12)
  relClose(t[5],-G*m/e**3,1e-12)
  expect(t[1]).toBe(0)
  relClose(t[0]+t[3]+t[5],-3*G*m*150**2/e**5,1e-9)
  const [hi,mid,lo] = tidalEigenvalues(t)
  relClose(hi,t[0],1e-14)
  relClose(mid,t[3],1e-14)
  relClose(lo,t[5],1e-14)
  expect(hi).toBeGreaterThan(0)
  expect(lo).toBeLessThan(0)
  relClose(hi/Math.abs(lo),2,1e-3)
})

test('tidal tensors equal the direct sum at theta 0, stay within bounds, and eigenvalues are ordered and sum to the trace',() => {
  const s = cluster(300),d = directGravity(s)
  const exact = treeTidal(s,{theta:0})
  expect(errorOf(exact.tensorS2,d.tidalS2,300)).toBeLessThan(1e-12)
  const t = treeTidal(s,{theta:.6})
  let worst = 0
  for (let i = 0;i<300;i++) {
    const diff = Array.from({length:6},(_,k) => t.tensorS2[6*i+k]-d.tidalS2[6*i+k])
    // The bound is on the operator norm; the Frobenius norm over-reads it by at most sqrt(3).
    const frob = Math.sqrt(diff[0]**2+2*diff[1]**2+2*diff[2]**2+diff[3]**2+2*diff[4]**2+diff[5]**2)
    expect(frob/Math.sqrt(3)).toBeLessThanOrEqual(t.boundS2[i]+1e-12*Math.abs(d.tidalS2[6*i]))
    worst = Math.max(worst,frob/(t.boundS2[i]||1))
    const [a,b,c] = tidalEigenvalues(t.tensorS2,6*i)
    expect(a).toBeGreaterThanOrEqual(b)
    expect(b).toBeGreaterThanOrEqual(c)
    relClose(a+b+c,t.tensorS2[6*i]+t.tensorS2[6*i+3]+t.tensorS2[6*i+5],1e-9)
  }
  expect(worst).toBeGreaterThan(0)
})

test('eigenvalues of a rotated diagonal tensor, a degenerate one and a zero one',() => {
  const c = Math.cos(.7),s = Math.sin(.7),D = [5,-1,-4]
  // R diag(D) Rᵀ for a rotation about z by .7, then about x by .4.
  const R1 = [[c,-s,0],[s,c,0],[0,0,1]],c2 = Math.cos(.4),s2 = Math.sin(.4),R2 = [[1,0,0],[0,c2,-s2],[0,s2,c2]]
  const R = R2.map(row => [0,1,2].map(j => row[0]*R1[0][j]+row[1]*R1[1][j]+row[2]*R1[2][j]))
  const T = (i:number,j:number) => D.reduce((t,d,k) => t+R[i][k]*d*R[j][k],0)
  const e = tidalEigenvalues([T(0,0),T(0,1),T(0,2),T(1,1),T(1,2),T(2,2)])
  D.forEach((d,k) => expect(e[k]).toBeCloseTo(d,12))
  expect(tidalEigenvalues([2,0,0,2,0,2])).toEqual([2,2,2])
  expect(tidalEigenvalues([0,0,0,0,0,0])).toEqual([0,0,0])
  const deg = tidalEigenvalues([1,0,0,1,0,-2])
  expect(deg[0]).toBeCloseTo(1,12);expect(deg[1]).toBeCloseTo(1,12);expect(deg[2]).toBeCloseTo(-2,12)
})

// 7. error control

test('the opening angle chosen for a tolerance meets it, shrinks as it tightens, and falls back to exact',() => {
  const s = cluster(500),d = directGravity(s)
  const loose = thetaForTolerance(s,1e-1),mid = thetaForTolerance(s,1e-2),tight = thetaForTolerance(s,1e-3)
  for (const r of [loose,mid,tight]) {
    expect(r.theta).toBeGreaterThan(0)
    expect(r.achieved).toBeLessThanOrEqual(r.tolerance)
    expect(r.trials.length).toBeGreaterThan(0)
    const t = treeAcceleration(s,{theta:r.theta})
    expect(errorOf(t.accelerationMs2,d.accelerationMs2,500)).toBeLessThanOrEqual(r.tolerance)
  }
  expect(mid.theta).toBeLessThanOrEqual(loose.theta)
  expect(tight.theta).toBeLessThan(mid.theta)
  expect(tight.interactions!.cells+tight.interactions!.bodies).toBeGreaterThan(mid.interactions!.cells+mid.interactions!.bodies)
  const tiny = thetaForTolerance(s,1e-30)
  expect(tiny.achieved).toBe(0)
  expect(errorOf(treeAcceleration(s,{theta:tiny.theta}).accelerationMs2,d.accelerationMs2,500)).toBeLessThan(1e-13)
  const exact = thetaForTolerance(s,1e-30,{minTheta:1.2})
  expect(exact.theta).toBe(0)
  expect(exact.achieved).toBe(0)
  expect(exact.interactions!.bodies).toBe(500*499)
  expect(thetaForTolerance(s,1e6).theta).toBe(1.2)
  expect(() => thetaForTolerance(s,0)).toThrow(RangeError)
  expect(() => thetaForTolerance(s,1e-2,{minTheta:2})).toThrow(RangeError)
  expect(() => thetaForTolerance(s,1e-2,{refine:-1})).toThrow(RangeError)
})

test('the dual walk obeys the same tolerance and the bound it returns covers its error',() => {
  const s = cluster(300),r = thetaForTolerance(s,1e-2,{method:'dual'}),d = directGravity(s)
  const t = treeAcceleration(s,{theta:r.theta,method:'dual'})
  expect(r.achieved).toBeLessThanOrEqual(1e-2)
  expect(errorOf(t.accelerationMs2,d.accelerationMs2,300)).toBeLessThanOrEqual(1e-2)
  expect(r.interactions).toBeNull()
})

// 8. direct reference

test('the direct sum conserves momentum, counts pairs, matches hydro and leaves its input alone',() => {
  const s = cluster(160),copy = structuredClone(s),d = directGravity(s)
  expect(s).toEqual(copy)
  expect(d.pairs).toBe(160*159/2)
  const f = forceBalance(s,d.accelerationMs2)
  expect(f.forceResidual).toBeLessThan(1e-13)
  expect(f.torqueResidual).toBeLessThan(1e-13)
  let U = 0
  const p = s.particles
  for (let i = 0;i<160;i++) for (let j = 0;j<i;j++) U -= G*p[i].massKg*p[j].massKg/Math.sqrt(p[i].positionM.reduce((t,v,k) => t+(v-p[j].positionM[k])**2,0)+1e6)
  relClose(d.potentialEnergyJ,U,1e-12)
  const half = d.potentialJkg.reduce((t,v,i) => t+.5*p[i].massKg*v,0)
  relClose(half,d.potentialEnergyJ,1e-12)
})

test('comparison reports errors, bound coverage, energy error and work for one configuration',() => {
  const s = cluster(500),exact = compareTreeToDirect(s,{theta:0}),c = compareTreeToDirect(s,{theta:.5,order:2})
  expect(exact.maxRelativeError).toBeLessThan(1e-13)
  expect(exact.energyRelativeError).toBeLessThan(1e-13)
  expect(exact.boundHolds).toBe(true)
  expect(c.maxRelativeError).toBeGreaterThanOrEqual(c.rmsRelativeError)
  expect(c.rmsRelativeError).toBeGreaterThan(1e-7)
  expect(c.rmsRelativeError).toBeLessThan(5e-3)
  expect(c.boundHolds).toBe(true)
  expect(c.energyBoundHolds).toBe(true)
  expect(c.workFraction).toBeLessThan(.6)
  expect(c.options).toEqual({theta:.5,order:2,method:'probe',symmetric:false})
  expect(compareTreeToDirect(s,{theta:.5,method:'dual'}).workFraction).toBeNull()
})

// 9. conservation

test('symmetric cell pairs conserve momentum to rounding where one-sided walks do not',() => {
  const s = cluster(500),a = treeAcceleration(s,{theta:.8,method:'dual'}),b = treeAcceleration(s,{theta:.8,method:'dual',symmetric:true})
  const c = treeAcceleration(s,{theta:.8,order:1}),d = directGravity(s)
  const f = (x:Float64Array) => forceBalance(s,x)
  expect(f(d.accelerationMs2).forceResidual).toBeLessThan(1e-13)
  expect(f(b.accelerationMs2).forceResidual).toBeLessThan(1e-12)
  expect(f(a.accelerationMs2).forceResidual).toBeGreaterThan(1e-5)
  expect(f(c.accelerationMs2).forceResidual).toBeGreaterThan(1e-5)
  expect(f(b.accelerationMs2).forceResidual).toBeLessThan(f(a.accelerationMs2).forceResidual/1e5)
  expect(forceBalance(s,b.accelerationMs2).netForceN.every(v => Number.isFinite(v))).toBe(true)
})

test('gravitational power equals the rate of fall of the potential energy along the velocities',() => {
  const s = cluster(60),d = directGravity(s),f = forceBalance(s,d.accelerationMs2)
  const at = (k:number) => {
    const t = structuredClone(s)
    for (const q of t.particles) for (let i = 0;i<3;i++) q.positionM[i] += k*q.velocityMs[i]
    return directGravity(t).potentialEnergyJ
  }
  const eps = 1e-3,dU = (at(eps)-at(-eps))/(2*eps)
  relClose(f.powerW,-dU,1e-6)
  expect(() => forceBalance(s,new Float64Array(5))).toThrow(RangeError)
})

// 10. stepping

test('the gravity step limit is 0.23 sqrt(h / a max), unbounded at rest',() => {
  const s = pair(1e5,1e22,1e22,100),a = treeAcceleration(s,{theta:0}).accelerationMs2,top = Math.hypot(a[0],a[1],a[2])
  relClose(gravityTimeStep(s,a),.23*Math.sqrt(100/top),1e-14)
  expect(gravityTimeStep(s,new Float64Array(6))).toBe(Infinity)
  expect(() => gravityTimeStep(s,new Float64Array(3))).toThrow(RangeError)
})

function binary() {
  const m = 1e22,d = 1e5,e2 = d*d+50*50,omega = Math.sqrt(2*G*m/e2**1.5),v = omega*d/2,s = pair(d,m,m,100)
  s.particles[0].velocityMs = [0,-v,0];s.particles[1].velocityMs = [0,v,0]
  return {s,omega,period:2*Math.PI/omega,d}
}

test('an equal-mass binary completes one softened Kepler period and keeps its energy and momentum',() => {
  const {s,period,d} = binary(),copy = structuredClone(s)
  const run = runTreeGravity(s,period,period/50,{theta:0})
  expect(s).toEqual(copy)
  expect(run.state.timeS).toBeCloseTo(period,9)
  expect(run.steps).toBe(run.state.steps)
  expect(run.steps).toBeGreaterThan(400)
  expect(run.smallestStepS).toBeLessThanOrEqual(period/50)
  const q = run.state.particles
  expect(Math.abs(q[0].positionM[0]+d/2)).toBeLessThan(2e-4*d)
  expect(Math.abs(q[0].positionM[1])).toBeLessThan(2e-3*d)
  expect(Math.abs(Math.hypot(q[1].positionM[0]-q[0].positionM[0],q[1].positionM[1]-q[0].positionM[1])-d)).toBeLessThan(1e-4*d)
  expect(Math.abs(run.energyDrift)).toBeLessThan(1e-4)
  const mom = q.reduce((t,p) => t+p.massKg*p.velocityMs[1],0)
  expect(Math.abs(mom)).toBeLessThan(1e-8*1e22*Math.abs(q[0].velocityMs[1]))
  expect(run.state.particles.every(p => p.energyJkg===1)).toBe(true)
})

test('the leapfrog is time reversible and second order in the step',() => {
  const s = cluster(30),dt = 20
  let x = s
  for (let i = 0;i<10;i++) x = stepTreeGravity(x,dt,{theta:0})
  expect(x.steps).toBe(10)
  expect(x.timeS).toBe(200)
  let y = structuredClone(x)
  for (const q of y.particles) q.velocityMs = q.velocityMs.map(v => -v) as [number,number,number]
  for (let i = 0;i<10;i++) y = stepTreeGravity(y,dt,{theta:0})
  s.particles.forEach((q,i) => {for (let k = 0;k<3;k++) expect(Math.abs(y.particles[i].positionM[k]-q.positionM[k])).toBeLessThan(1e-6)})
  const {s:b,period} = binary(),miss = (n:number) => {
    let z = b
    for (let i = 0;i<n;i++) z = stepTreeGravity(z,period/n,{theta:0})
    const q = z.particles[0].positionM
    return Math.hypot(q[0]+5e4,q[1])
  }
  const e1 = miss(200),e2 = miss(400)
  expect(e2).toBeLessThan(e1/3.5)
  expect(e2).toBeGreaterThan(e1/4.5)
  expect(() => stepTreeGravity(s,0)).toThrow(RangeError)
  expect(() => stepTreeGravity(s,NaN)).toThrow(RangeError)
  expect(() => runTreeGravity(s,-1,1)).toThrow(RangeError)
  expect(() => runTreeGravity(binary().s,1e9,1e-3,{},3)).toThrow(RangeError)
})

test('tree energy adds kinetic, thermal and potential parts and a smooth cluster drifts little under tree and exact forces',() => {
  const s = cluster(120,7,G,2e4),e = treeEnergy(s,{theta:.4})
  expect(e.totalJ).toBeCloseTo(e.kineticJ+e.thermalJ+e.potentialJ,-10)
  expect(e.thermalJ).toBeCloseTo(treeBodies(s).massKg,-8)
  expect(e.potentialJ).toBeLessThan(0)
  const run = runTreeGravity(s,2000,200,{theta:.4,order:2})
  expect(run.steps).toBeGreaterThanOrEqual(10)
  expect(Math.abs(run.energyDrift)).toBeLessThan(2e-3)
  const exact = runTreeGravity(s,2000,200,{theta:0})
  expect(Math.abs(exact.energyDrift)).toBeLessThan(2e-3)
})
