import {expect,test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {seedHydroStrata,type HydroState} from '../../src/physics/impact/hydro'
import {createStrata} from '../../src/physics/impact/strata'
import {sphGradient3,sphDensity3} from '../../src/physics/impact/sph3'
import {
  SURFACE_EDGE,SURFACE_INTERIOR,SURFACE_ISOLATED,SYM3,analyseSurface,conditioning,correctionMatrices,linearGradient,linearInterpolate,
  linearVectorGradient,momentMatrices,prepare,surfaceCurvature,surfaceMask,surfaceNormals
} from '../../src/physics/impact/surfaceFit'

type V3 = [number,number,number]
const DX = .01

function state(positions:V3[],hk = 1.3):HydroState {
  return {timeS:0,steps:0,hM:hk*DX,gravity:0,viscosity:1,materials:[{kind:'ideal',gamma:1.4}],
    particles:positions.map(positionM => ({massKg:2860*DX**3,positionM,velocityMs:[0,0,0],energyJkg:1,material:0}))}
}
/** Cubic block nx×ny×nz of spacing DX centred on the origin; `ball` keeps particles within ball·DX. `jitter` moves each by ±jitter·DX/2. */
function block(nx:number,ny:number,nz:number,options:{ball?:number,jitter?:number,seed?:number,hk?:number} = {}):HydroState {
  const rnd = mulberry32(options.seed ?? 1),positions:V3[] = [],j = options.jitter ?? 0
  for (let a = 0;a<nx;a++) for (let b = 0;b<ny;b++) for (let c = 0;c<nz;c++) {
    const p:V3 = [(a-(nx-1)/2)*DX,(b-(ny-1)/2)*DX,(c-(nz-1)/2)*DX]
    if (options.ball && Math.hypot(...p)>options.ball*DX+1e-9) continue
    if (j) for (let k = 0;k<3;k++) p[k] += (rnd()-.5)*j*DX
    positions.push(p)
  }
  return state(positions,options.hk)
}
const indexAt = (s:HydroState,x:number,y:number,z:number) =>
  s.particles.findIndex(q => Math.abs(q.positionM[0]-x*DX)<1e-12 && Math.abs(q.positionM[1]-y*DX)<1e-12 && Math.abs(q.positionM[2]-z*DX)<1e-12)
const linear = (p:readonly number[]) => 5+3*p[0]-2*p[1]+.5*p[2]
const maxAbs = (a:ArrayLike<number>,expected:(i:number)=>number) => {
  let m = 0
  for (let i = 0;i<a.length;i++) m = Math.max(m,Math.abs(a[i]-expected(i)))
  return m
}
const quantile = (v:number[],f:number) => v.slice().sort((a,b) => a-b)[Math.floor(f*(v.length-1))]

test('01 moment matrices: complete interior gives B ≈ I, Γ ≈ 1 and a zero first moment; B is symmetric and not negative', () => {
  const s = block(9,9,9),m = momentMatrices(s),c = indexAt(s,0,0,0),f = indexAt(s,4,0,0)
  expect(m.gamma[c]).toBeCloseTo(1,2)
  for (let k = 0;k<3;k++) {
    expect(m.matrix[SYM3*c+k]).toBeGreaterThan(.99)
    expect(m.matrix[SYM3*c+k]).toBeLessThan(1.001)
    expect(Math.abs(m.firstMomentM[3*c+k])).toBeLessThan(1e-15)
    expect(Math.abs(m.matrix[SYM3*c+3+k])).toBeLessThan(1e-12)
  }
  expect(m.neighbours[c]).toBe(80)
  // A face particle sees one side: the first moment points inward (−x there) and the normal eigenvalue halves.
  expect(m.firstMomentM[3*f]).toBeLessThan(-1e-3)
  expect(m.matrix[SYM3*f]).toBeCloseTo(.50,1)
  // Every B_i is positive semi-definite: leading minors on a jittered block.
  const j = momentMatrices(block(7,7,7,{jitter:.4}))
  for (let i = 0;i<j.gamma.length;i++) {
    const [xx,yy,zz,xy,xz,yz] = Array.from(j.matrix.slice(SYM3*i,SYM3*i+SYM3))
    expect(xx).toBeGreaterThanOrEqual(0)
    expect(xx*yy-xy*xy).toBeGreaterThanOrEqual(-1e-12)
    expect(xx*(yy*zz-yz*yz)-xy*(xy*zz-yz*xz)+xz*(xy*yz-yy*xz)).toBeGreaterThanOrEqual(-1e-12)
  }
})

test('02 conditioning: spectrum, condition number and rank tell bulk, sheet, chain and isolated particles apart', () => {
  const bulk = conditioning(block(9,9,9)),s = block(9,9,9),c = indexAt(s,0,0,0)
  expect(bulk.rank[c]).toBe(3)
  expect(bulk.condition[c]).toBeLessThan(1.1)
  expect(Array.from(bulk.rank).every(r => r===3)).toBe(true)
  expect(Math.max(...bulk.condition)).toBeLessThan(3)
  for (let i = 0;i<s.particles.length;i++) {
    expect(bulk.eigenvalues[3*i]).toBeGreaterThanOrEqual(bulk.eigenvalues[3*i+1])
    expect(bulk.eigenvalues[3*i+1]).toBeGreaterThanOrEqual(bulk.eigenvalues[3*i+2])
  }
  // The eigenvalues add up to the trace of B.
  const m = momentMatrices(s).matrix
  for (const i of [c,indexAt(s,4,4,4),indexAt(s,4,1,2)])
    expect(bulk.eigenvalues[3*i]+bulk.eigenvalues[3*i+1]+bulk.eigenvalues[3*i+2]).toBeCloseTo(m[SYM3*i]+m[SYM3*i+1]+m[SYM3*i+2],12)
  const sheet = conditioning(block(7,7,1)),sheetState = block(7,7,1)
  expect(sheet.rank[indexAt(sheetState,0,0,0)]).toBe(2)
  expect(sheet.condition[indexAt(sheetState,0,0,0)]).toBeGreaterThan(1e10)
  const chain = state([-3,-2,-1,0,1,2,3].map(i => [i*DX,0,0] as V3)),cc = conditioning(chain)
  expect(cc.rank[3]).toBe(1)
  expect(cc.eigenvalues[9]).toBeGreaterThan(.5)
  expect(cc.eigenvalues[10]).toBeLessThan(1e-12)
  const lone = conditioning(state([[0,0,0],[1,0,0]]))
  expect(Array.from(lone.rank)).toEqual([0,0])
  expect(lone.condition[0]).toBe(Infinity)
})

test('03 correction matrices: L·B is the identity at full rank and a projector where directions are dropped', () => {
  const s = block(7,7,7,{jitter:.5,seed:3}),{matrix,rank} = correctionMatrices(s),b = momentMatrices(s).matrix
  const mul = (x:ArrayLike<number>,y:ArrayLike<number>,o:number) => {
    const A = (m:ArrayLike<number>) => [[m[o],m[o+3],m[o+4]],[m[o+3],m[o+1],m[o+5]],[m[o+4],m[o+5],m[o+2]]]
    const p = A(x),q = A(y)
    return p.map((row,i) => q[0].map((_,j) => row[0]*q[0][j]+row[1]*q[1][j]+row[2]*q[2][j]))
  }
  let worst = 0
  for (let i = 0;i<s.particles.length;i++) {
    expect(rank[i]).toBe(3)
    const lb = mul(matrix,b,SYM3*i)
    for (let r = 0;r<3;r++) for (let c = 0;c<3;c++) worst = Math.max(worst,Math.abs(lb[r][c]-(r===c ? 1 : 0)))
  }
  expect(worst).toBeLessThan(1e-12)
  // Chain: rank 1, L is zero across the line, and L B L = L (Moore–Penrose).
  const chain = state([-3,-2,-1,0,1,2,3].map(i => [i*DX,0,0] as V3)),cm = correctionMatrices(chain),bc = momentMatrices(chain).matrix
  expect(cm.rank[3]).toBe(1)
  expect(cm.matrix[SYM3*3+1]).toBe(0)
  expect(cm.matrix[SYM3*3+2]).toBe(0)
  expect(cm.matrix[SYM3*3+3]).toBe(0)
  const lxx = cm.matrix[SYM3*3]
  expect(lxx*bc[SYM3*3]*lxx).toBeCloseTo(lxx,9)
  expect(cm.matrix[SYM3*3]).toBeCloseTo(1/bc[SYM3*3],6)
  // Floors are validated; a huge floor drops everything instead of amplifying.
  expect(Array.from(correctionMatrices(s,{eigenvalueFloor:10}).rank).every(r => r===0)).toBe(true)
  expect(() => correctionMatrices(s,{eigenvalueFloor:-1})).toThrow(RangeError)
  expect(() => correctionMatrices(s,{relativeFloor:NaN})).toThrow(RangeError)
})

test('04 linear gradient: exact for linear fields on disordered particles and at the free surface, unlike the plain difference form', () => {
  const s = block(9,9,9,{jitter:.4,seed:5}),values = s.particles.map(q => linear(q.positionM)),g = linearGradient(s,values)
  expect(maxAbs(g,i => [3,-2,.5][i%3])).toBeLessThan(1e-9)
  const positions = s.particles.map(q => q.positionM),rho = sphDensity3(positions,s.particles.map(q => q.massKg),s.hM)
  const plain = sphGradient3(positions,s.particles[0].massKg,rho,values,s.hM)
  let plainWorst = 0
  plain.forEach(p => { plainWorst = Math.max(plainWorst,Math.abs(p[0]-3)) })
  expect(plainWorst).toBeGreaterThan(.3)
  // Constants give zero; a chain differentiates along the line only; the call does not change its inputs.
  expect(maxAbs(linearGradient(s,s.particles.map(() => 4.25)),() => 0)).toBe(0)
  const chain = state([-3,-2,-1,0,1,2,3].map(i => [i*DX,0,0] as V3)),cg = linearGradient(chain,chain.particles.map(q => 3*q.positionM[0]))
  expect(cg[9]).toBeCloseTo(3,9); expect(cg[10]).toBe(0); expect(cg[11]).toBe(0)
  const before = structuredClone(s),vb = values.slice()
  linearGradient(s,values)
  expect(s).toEqual(before); expect(values).toEqual(vb)
  expect(() => linearGradient(s,[1,2])).toThrow(RangeError)
  // Reversing the particle order mirrors the result.
  const rev = {...s,particles:s.particles.slice().reverse()},gr = linearGradient(rev,values.slice().reverse()),n = values.length
  for (let i = 0;i<n;i++) for (let k = 0;k<3;k++) expect(gr[3*(n-1-i)+k]).toBeCloseTo(g[3*i+k],8)
})

test('05 linear vector gradient: rigid rotation is divergence-free with curl 2ω, and any linear field returns its matrix', () => {
  const s = block(9,9,9,{jitter:.4,seed:9}),w = [.3,-.2,.5]
  const rot = s.particles.map(({positionM:[x,y,z]}) => [w[1]*z-w[2]*y,w[2]*x-w[0]*z,w[0]*y-w[1]*x])
  const r = linearVectorGradient(s,rot)
  expect(maxAbs(r.divergence,() => 0)).toBeLessThan(1e-9)
  expect(maxAbs(r.curl,i => 2*w[i%3])).toBeLessThan(1e-9)
  const A = [[1,2,-1],[.5,-1,.25],[0,4,2]]
  const lin = s.particles.map(({positionM:p}) => A.map(row => row[0]*p[0]+row[1]*p[1]+row[2]*p[2]))
  const t = linearVectorGradient(s,lin)
  expect(maxAbs(t.tensor,i => A[Math.floor(i%9/3)][i%3])).toBeLessThan(1e-9)
  expect(maxAbs(t.divergence,() => 2)).toBeLessThan(1e-9)
  expect(() => linearVectorGradient(s,[[1,2,3]])).toThrow(RangeError)
  expect(() => linearVectorGradient(s,s.particles.map(() => [1,2] as number[]))).toThrow(RangeError)
})

test('06 surface normals: flat faces are exact, bulk strength is small, and outer ball particles point outward', () => {
  const slab = block(21,21,5),n = surfaceNormals(slab),top = indexAt(slab,0,0,2),bottom = indexAt(slab,0,0,-2),mid = indexAt(slab,0,0,0)
  expect(n.normal[3*top+2]).toBeCloseTo(1,12)
  expect(n.normal[3*bottom+2]).toBeCloseTo(-1,12)
  expect(Math.abs(n.normal[3*top])).toBeLessThan(1e-12)
  expect(n.strength[top]).toBeGreaterThan(.4)
  expect(n.strength[mid]).toBeLessThan(.25)
  const ball = block(23,23,23,{ball:8}),bn = surfaceNormals(ball),angles:number[] = []
  const outer = new Set(ball.particles.map(q => q.positionM.map(x => Math.round(x/DX)).join()))
  ball.particles.forEach((q,i) => {
    const c = q.positionM.map(x => Math.round(x/DX))
    const open = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].some(d => !outer.has([c[0]+d[0],c[1]+d[1],c[2]+d[2]].join()))
    if (!open) return
    const r = Math.hypot(...q.positionM),dot = (bn.normal[3*i]*q.positionM[0]+bn.normal[3*i+1]*q.positionM[1]+bn.normal[3*i+2]*q.positionM[2])/r
    angles.push(Math.acos(Math.min(1,dot))*180/Math.PI)
    expect(Math.hypot(bn.normal[3*i],bn.normal[3*i+1],bn.normal[3*i+2])).toBeCloseTo(1,12)
  })
  // A staircase surface limits the angle: measured median ≈ 10°, maximum ≈ 28° for R = 8..12 spacings.
  expect(quantile(angles,.5)).toBeLessThan(15)
  expect(quantile(angles,1)).toBeLessThan(40)
  expect(() => surfaceNormals(slab,{normalFloor:-1})).toThrow(RangeError)
})

test('07 surface mask: separates the outermost layer from the bulk for h = 1.2 and 1.3 spacings, and flags isolated particles', () => {
  for (const hk of [1.2,1.3]) {
    const ball = block(23,23,23,{ball:10,hk}),m = surfaceMask(ball),keys = new Set(ball.particles.map(q => q.positionM.map(x => Math.round(x/DX)).join()))
    let wrong = 0
    ball.particles.forEach((q,i) => {
      const c = q.positionM.map(x => Math.round(x/DX))
      const open = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].some(d => !keys.has([c[0]+d[0],c[1]+d[1],c[2]+d[2]].join()))
      if ((m.mask[i]===SURFACE_EDGE)!==open) wrong++
    })
    expect(wrong).toBe(0)
    expect(m.interior+m.surface+m.isolated).toBe(ball.particles.length)
  }
  const duo = surfaceMask(state([[0,0,0],[DX,0,0],[10,10,10]]))
  expect(Array.from(duo.mask)).toEqual([SURFACE_EDGE,SURFACE_EDGE,SURFACE_ISOLATED])
  expect(duo.isolated).toBe(1)
  expect(surfaceMask(block(9,9,9)).mask[indexAt(block(9,9,9),0,0,0)]).toBe(SURFACE_INTERIOR)
  // Thresholds can be pushed: nothing is surface when both are removed and the rank is full.
  expect(surfaceMask(block(9,9,9),{gammaMax:0,strengthMin:99}).surface).toBe(0)
  expect(() => surfaceMask(block(5,5,5),{gammaMax:NaN})).toThrow(RangeError)
})

test('08 surface curvature: zero on a plane, positive of the right order on a lattice ball, NaN in the bulk', () => {
  const slab = block(21,21,5),k = surfaceCurvature(slab),top = indexAt(slab,0,0,2)
  expect(Math.abs(k[top])).toBeLessThan(1e-9)
  expect(Number.isNaN(k[indexAt(slab,0,0,0)])).toBe(true)
  const R = 8,ball = block(2*R+3,2*R+3,2*R+3,{ball:R}),kb = surfaceCurvature(ball),mask = surfaceMask(ball).mask,ratio:number[] = []
  kb.forEach((v,i) => {
    if (mask[i]===SURFACE_EDGE) ratio.push(v*R*DX/2)
    else expect(Number.isNaN(v)).toBe(true)
  })
  expect(ratio.length).toBeGreaterThan(500)
  expect(ratio.every(Number.isFinite)).toBe(true)
  // Measured on stair-stepped balls: median κ/(2/R) is 1.1–1.6 with a q10–q90 spread of about 0.2–2.5. An order-of-magnitude indicator.
  expect(quantile(ratio,.5)).toBeGreaterThan(.8)
  expect(quantile(ratio,.5)).toBeLessThan(2)
  expect(quantile(ratio,.1)).toBeGreaterThan(-.5)
})

test('09 linear interpolation: reproduces linear fields at arbitrary points, also outside the surface, where Shepard does not', () => {
  const s = block(9,9,9,{jitter:.4,seed:7}),values = s.particles.map(q => linear(q.positionM)),rnd = mulberry32(11)
  const points:V3[] = Array.from({length:200},() => [(rnd()-.5)*12*DX,(rnd()-.5)*12*DX,(rnd()-.5)*12*DX])
  const fit = linearInterpolate(s,values,points),shepard = linearInterpolate(s,values,points,{maxCondition:1})
  let linearWorst = 0,shepardWorst = 0,fitted = 0
  points.forEach((p,i) => {
    if (fit.mode[i]===2) { fitted++; linearWorst = Math.max(linearWorst,Math.abs(fit.values[i]-linear(p))) }
    if (shepard.mode[i]===1) shepardWorst = Math.max(shepardWorst,Math.abs(shepard.values[i]-linear(p)))
  })
  expect(fitted).toBeGreaterThan(150)
  expect(linearWorst).toBeLessThan(1e-9)
  expect(shepardWorst).toBeGreaterThan(1e-3)
  expect(Array.from(shepard.mode).includes(2)).toBe(false)
  // Constants, far points, the fallback and bad points.
  const c = linearInterpolate(s,s.particles.map(() => 7),[[0,0,0],[.5*DX,.2*DX,-.3*DX]])
  expect(c.values[0]).toBeCloseTo(7,12); expect(c.values[1]).toBeCloseTo(7,12)
  const far = linearInterpolate(s,values,[[1,1,1],[NaN,0,0],[0,0]],{fallback:-1})
  expect(Array.from(far.values)).toEqual([-1,-1,-1])
  expect(Array.from(far.mode)).toEqual([0,0,0])
  expect(Number.isNaN(linearInterpolate(s,values,[[1,1,1]]).values[0])).toBe(true)
  // A linear fit is not a convex combination: a quadratic field can leave the particle range. Documented, so pinned here.
  const q = s.particles.map(p => 1e4*p.positionM[0]**2),lo = Math.min(...q),hi = Math.max(...q),wide = linearInterpolate(s,q,points)
  let over = 0
  wide.values.forEach((v,i) => { if (wide.mode[i]===2) over = Math.max(over,lo-v,v-hi) })
  expect(over).toBeGreaterThan(0)
  expect(() => linearInterpolate(s,[1],points)).toThrow(RangeError)
  expect(() => linearInterpolate(s,values,points,{maxCondition:.5})).toThrow(RangeError)
})

test('10 one-pass analysis: counts agree with the single calls and the corrected gradient reproduces the coordinates', () => {
  const s = block(11,11,11,{ball:5,jitter:.2,seed:2}),before = structuredClone(s),a = analyseSurface(s)
  expect(s).toEqual(before)
  expect(a.summary.count).toBe(s.particles.length)
  expect(a.summary.interior+a.summary.surface+a.summary.isolated).toBe(a.summary.count)
  expect(a.summary.reproductionResidual).toBeLessThan(1e-9)
  expect(a.summary.rankCounts[0]).toBe(a.summary.count)
  expect(a.summary.worstCondition).toBeGreaterThan(1)
  expect(a.summary.worstCondition).toBeLessThan(10)
  expect(Array.from(a.mask.mask)).toEqual(Array.from(surfaceMask(s).mask))
  expect(Array.from(a.normals.normal)).toEqual(Array.from(surfaceNormals(s).normal))
  expect(a.curvature.length).toBe(a.summary.count)
  // A prepared system is reused without rebuilding and gives the same numbers; later edits to the state are not seen by it.
  const sys = prepare(s),again = analyseSurface(sys)
  expect(again.system).toBe(sys)
  expect(Array.from(again.correction.matrix)).toEqual(Array.from(a.correction.matrix))
  s.particles[0].positionM[0] += 1
  expect(Array.from(linearGradient(sys,s.particles.map(q => q.positionM[1])).slice(0,3))).toEqual(Array.from(linearGradient(prepare(before),before.particles.map(q => q.positionM[1])).slice(0,3)))
  // A real layered seed from the hydro module is accepted unchanged.
  const model = createStrata([{outerRadiusM:.6,densityKgM3:3},{outerRadiusM:1,densityKgM3:1}],{gravityConstant:1,surfacePressurePa:2})
  const seed = seedHydroStrata(model,{count:64,omegaRadS:[.2,.1,.3]},.4,[{kind:'ideal',gamma:1.4},{kind:'ideal',gamma:5/3}])
  const sa = analyseSurface(seed)
  expect(sa.summary.count).toBe(64)
  expect(sa.summary.reproductionResidual).toBeLessThan(1e-8)
})

test('inputs are validated, empty states pass and the caller densities replace the summation densities', () => {
  const good = block(3,3,3)
  expect(() => prepare({...good,hM:0})).toThrow(RangeError)
  expect(() => prepare({...good,hM:NaN})).toThrow(RangeError)
  expect(() => prepare(state([[0,0,0],[0,0,0]]))).toThrow('Coincident')
  const heavy = structuredClone(good); heavy.particles[0].massKg = 0
  expect(() => prepare(heavy)).toThrow(RangeError)
  const nan = structuredClone(good); nan.particles[1].positionM[2] = NaN
  expect(() => prepare(nan)).toThrow(RangeError)
  expect(() => prepare(good,{densityKgM3:[1,2]})).toThrow(RangeError)
  expect(() => prepare(good,{densityKgM3:good.particles.map(() => 0)})).toThrow(RangeError)
  expect(prepare({...good,particles:[]}).count).toBe(0)
  expect(analyseSurface({...good,particles:[]}).summary.count).toBe(0)
  // The caller's densities replace the summation densities (here half, so volumes double).
  const rho = sphDensity3(good.particles.map(q => q.positionM),good.particles[0].massKg,good.hM)
  expect(prepare(good,{densityKgM3:rho.map(v => v/2)}).volumeM3[0]).toBeCloseTo(2*prepare(good).volumeM3[0],20)
})
