import {expect,test} from 'bun:test'
import {inspectHydro,stepHydro,type HydroState} from '../../src/physics/impact/hydro'
import {
  adaptHydro,assertRefinementOptions,conservationLedger,conservationTotals,defaultRefinementOptions,fieldContinuity,findMergeGroups,
  massGradingViolations,mergeParticles,normalizeRefinementOptions,planRefinement,reconstructHydro,reconstructScalar,refineHydro,
  refinementIndicators,refinementOptionsIssues,refinementStateIssues,splitParticle,splitStencil,SPLIT_PATTERN_SIZES,
  type RefinementIndicator,type SplitPattern
} from '../../src/physics/impact/refinement'
import {lcg} from '../fixtures/random'

const near = (a:number,b:number,rel=1e-12) => expect(Math.abs(a-b)).toBeLessThanOrEqual(rel*Math.max(1,Math.abs(a),Math.abs(b)))
const nearV = (a:readonly number[],b:readonly number[],rel=1e-12) => a.forEach((x,i) => near(x,b[i]!,rel))
const sub = (a:readonly number[],b:readonly number[]) => [a[0]!-b[0]!,a[1]!-b[1]!,a[2]!-b[2]!]
const cross = (a:readonly number[],b:readonly number[]) => [a[1]!*b[2]!-a[2]!*b[1]!,a[2]!*b[0]!-a[0]!*b[2]!,a[0]!*b[1]!-a[1]!*b[0]!]

/** n³ cubic lattice, spacing 1 m, mass 1 kg, ideal gas (γ = 5/3). Index (i·n + j)·n + k. */
function lattice(n:number,o:{h?:number,jitter?:number,seed?:number,speed?:number,u?:number,gravity?:number} = {}):HydroState {
  const rand = lcg(o.seed ?? 7),particles = []
  for (let i = 0;i<n;i++) for (let j = 0;j<n;j++) for (let k = 0;k<n;k++) {
    const jit = () => ((rand()-.5)*2)*(o.jitter ?? 0),vel = () => ((rand()-.5)*2)*(o.speed ?? 0)
    particles.push({massKg:1,positionM:[i+jit(),j+jit(),k+jit()] as [number,number,number],velocityMs:[vel(),vel(),vel()] as [number,number,number],
      energyJkg:o.u ?? 1,material:0})
  }
  return {timeS:0,steps:0,hM:o.h ?? 1.2,gravity:o.gravity ?? 0,viscosity:1,materials:[{kind:'ideal',gamma:5/3},{kind:'ideal',gamma:1.4}],particles}
}
const at = (n:number,i:number,j:number,k:number) => (i*n+j)*n+k
const clone = <T,>(v:T):T => structuredClone(v)
const flat = (n:number,score:number,over:Record<number,number> = {}):RefinementIndicator[] => Array.from({length:n},(_,i) => ({
  values:{density:0,pressure:0,energy:0,compression:0,shear:0,smoothness:0},score:over[i] ?? score,dominant:'none' as const,surface:false}))

// 1. conservative split
test('split: every stencil conserves mass, centre of mass, momentum, angular momentum, kinetic and thermal energy',() => {
  const s = lattice(5,{jitter:.05,speed:3,u:2}),before = clone(s)
  s.particles.forEach((q,i) => { q.massKg = 1+.5*Math.sin(i); q.energyJkg = 1+(i%7) })
  const c = at(5,2,2,2),copy = clone(s)
  for (const pattern of ['pair','tetra','cube'] as SplitPattern[]) {
    const r = splitParticle(s,c,{pattern,axis:[1,2,-1]})
    const k = SPLIT_PATTERN_SIZES[pattern]
    expect(r.state.particles.length).toBe(125-1+k)
    expect(r.ledger.ok).toBe(true)
    expect(r.ledger.relative.mass).toBeLessThan(1e-14)
    expect(r.ledger.relative.momentum).toBeLessThan(1e-13)
    expect(r.ledger.relative.angularMomentum).toBeLessThan(1e-13)
    expect(r.ledger.relative.energy).toBeLessThan(1e-13)
    nearV(r.ledger.centerOfMassShiftM,[0,0,0],1e-13)
    expect(r.splits).toBe(1)
    expect(r.origin.slice(c,c+k)).toEqual(Array.from({length:k},() => [c]))
    expect(r.origin.length).toBe(r.state.particles.length)
    const kids = r.state.particles.slice(c,c+k)
    kids.forEach(q => { near(q.massKg,s.particles[c]!.massKg/k); expect(q.material).toBe(0) })
    const ctr = [0,1,2].map(a => kids.reduce((t,q) => t+q.positionM[a]!,0)/k)
    nearV(ctr,s.particles[c]!.positionM,1e-13)
  }
  expect(s).toEqual(copy)
  expect(before.particles.length).toBe(125)
})
test('split: stencils have unit spacing, zero sum, isotropic second moment (tetra, cube) and honour axis and frame',() => {
  for (const pattern of ['pair','tetra','cube'] as SplitPattern[]) {
    const o = splitStencil(pattern),k = o.length
    expect(k).toBe(SPLIT_PATTERN_SIZES[pattern])
    nearV([0,1,2].map(a => o.reduce((t,v) => t+v[a]!,0)),[0,0,0],1e-15)
    let nearest = Infinity
    for (let i = 0;i<k;i++) for (let j = 0;j<i;j++) nearest = Math.min(nearest,Math.hypot(...sub(o[i]!,o[j]!)))
    near(nearest,1,1e-14)
    if (pattern!=='pair') {
      const m = [0,1,2].map(a => o.reduce((t,v) => t+v[a]!*v[a]!,0))
      near(m[0]!,m[1]!,1e-14); near(m[1]!,m[2]!,1e-14)
      const xy = o.reduce((t,v) => t+v[0]!*v[1]!,0)
      expect(Math.abs(xy)).toBeLessThan(1e-14)
    }
  }
  const a = splitStencil('pair',{axis:[0,0,5]})
  nearV(a[0]!,[0,0,.5]); nearV(a[1]!,[0,0,-.5])
  const f = [[0,1,0],[0,0,1],[1,0,0]]
  const t = splitStencil('cube',{frame:f})
  near(Math.hypot(...t[0]!),Math.hypot(.5,.5,.5),1e-14)
  expect(() => splitStencil('pair',{axis:[0,0,0]})).toThrow(RangeError)
  expect(() => splitStencil('cube',{frame:[[1,1,0],[0,1,0],[0,0,1]]})).toThrow(RangeError)
  expect(() => splitStencil('cube',{frame:[[1,0,0]]})).toThrow(RangeError)
})
test('split: default spacing fills the parent SPH volume; explicit spacing and gravity potential are reported honestly',() => {
  const s = lattice(5,{gravity:1e-3}),c = at(5,2,2,2)
  const {rho} = {rho:inspectHydro(s).fields[c]!.densityKgM3}
  const r = splitParticle(s,c,{pattern:'cube'})
  const d = Math.hypot(...sub(r.state.particles[c]!.positionM,r.state.particles[c+1]!.positionM))
  near(d,Math.cbrt(1/(8*rho)),1e-12)
  const wide = splitParticle(s,c,{pattern:'cube',spacingM:.4})
  near(Math.hypot(...sub(wide.state.particles[c]!.positionM,wide.state.particles[c+1]!.positionM)),.4,1e-12)
  expect(Math.abs(wide.ledger.potentialDeltaJ)).toBeGreaterThan(0)
  expect(wide.ledger.relative.energy).toBeLessThan(1e-13)
  expect(Math.abs(wide.ledger.totalEnergyResidualJ)).toBeGreaterThan(Math.abs(wide.ledger.energyResidualJ))
  expect(() => splitParticle(s,c,{spacingM:-1})).toThrow(RangeError)
})
test('split with reconstruct: a linear strain field is resolved by the children; momentum and spin stay exact',() => {
  const s = lattice(5,{u:50}),c = at(5,2,2,2),G = [.05,-.03,.02]
  s.particles.forEach(q => { q.velocityMs = [G[0]!*q.positionM[0],G[1]!*q.positionM[1],G[2]!*q.positionM[2]] })
  const r = splitParticle(s,c,{pattern:'tetra',reconstruct:true})
  const parent = s.particles[c]!
  r.state.particles.slice(c,c+4).forEach(q => {
    const dx = sub(q.positionM,parent.positionM)
    nearV(sub(q.velocityMs,parent.velocityMs),[G[0]!*dx[0]!,G[1]!*dx[1]!,G[2]!*dx[2]!],1e-9)
  })
  expect(r.kineticFromThermalJ).toBeGreaterThan(0)
  near(r.ledger.thermalDeltaJ,-r.kineticFromThermalJ,1e-9)
  expect(r.ledger.relative.momentum).toBeLessThan(1e-13)
  expect(r.ledger.relative.angularMomentum).toBeLessThan(1e-13)
  expect(r.ledger.relative.energy).toBeLessThan(1e-13)
  expect(r.ledger.ok).toBe(true)
})
test('split with reconstruct: rigid rotation of the parent neighbourhood adds no spin and no kinetic energy',() => {
  const s = lattice(5,{u:50}),c = at(5,2,2,2)
  s.particles.forEach(q => { q.velocityMs = [-q.positionM[1],q.positionM[0],0] })
  for (const pattern of ['pair','tetra','cube'] as SplitPattern[]) {
    const r = splitParticle(s,c,{pattern,reconstruct:true,axis:[1,1,1]})
    expect(r.kineticFromThermalJ).toBeLessThan(1e-9)
    expect(r.ledger.relative.angularMomentum).toBeLessThan(1e-12)
    expect(r.ledger.ok).toBe(true)
  }
})
test('split with reconstruct: kinetic energy drawn from heat is capped by maxKineticFraction',() => {
  const s = lattice(5,{u:1e-6}),c = at(5,2,2,2)
  s.particles.forEach(q => { q.velocityMs = [.5*q.positionM[0],-.5*q.positionM[1],0] })
  const r = splitParticle(s,c,{pattern:'cube',reconstruct:true,maxKineticFraction:.5})
  near(r.kineticFromThermalJ,.5*1e-6,1e-8)
  expect(r.state.particles.every(q => q.energyJkg>=0)).toBe(true)
  const none = splitParticle(s,c,{pattern:'cube',reconstruct:true,maxKineticFraction:0})
  expect(none.kineticFromThermalJ).toBe(0)
  expect(() => splitParticle(s,c,{maxKineticFraction:2})).toThrow(RangeError)
})

// 2. conservative merge
test('merge: mass, centre of mass, momentum and total energy carry over; relative motion is thermalised and spin loss is declared',() => {
  const s = lattice(3,{jitter:.1,speed:2,u:3,seed:11}),g = [at(3,1,1,1),at(3,1,1,2),at(3,1,2,1),at(3,2,1,1)]
  g.forEach((i,m) => { s.particles[i]!.massKg = 1+m })
  const copy = clone(s),r = mergeParticles(s,[g[3]!,g[0]!,g[2]!,g[1]!])
  expect(r.state.particles.length).toBe(27-3)
  expect(r.merges).toBe(1)
  const M = g.reduce((t,i) => t+s.particles[i]!.massKg,0)
  const merged = r.state.particles[g[0]!]!
  near(merged.massKg,M)
  const X = [0,1,2].map(a => g.reduce((t,i) => t+s.particles[i]!.massKg*s.particles[i]!.positionM[a]!,0)/M)
  const V = [0,1,2].map(a => g.reduce((t,i) => t+s.particles[i]!.massKg*s.particles[i]!.velocityMs[a]!,0)/M)
  nearV(merged.positionM,X); nearV(merged.velocityMs,V)
  let krel = 0,spin = [0,0,0]
  for (const i of g) {
    const q = s.particles[i]!,dv = sub(q.velocityMs,V)
    krel += .5*q.massKg*(dv[0]!**2+dv[1]!**2+dv[2]!**2)
    const l = cross(sub(q.positionM,X),dv)
    spin = spin.map((x,a) => x+q.massKg*l[a]!)
  }
  near(r.thermalizedJ,krel,1e-12)
  nearV(r.spinLostKgM2s,spin,1e-12)
  expect(r.ledger.relative.energy).toBeLessThan(1e-13)
  expect(r.ledger.relative.momentum).toBeLessThan(1e-13)
  expect(r.ledger.thermalDeltaJ).toBeGreaterThan(0)
  near(r.ledger.thermalDeltaJ,krel,1e-10)
  nearV(r.ledger.angularMomentumResidual,spin.map(x => -x),1e-9)
  expect(r.ledger.relative.angularMomentum).toBeLessThan(1e-12)
  expect(r.ledger.ok).toBe(true)
  // Without the declaration the same books do not balance.
  expect(conservationLedger(s,r.state).ok).toBe(false)
  expect(r.origin[g[0]!]).toEqual([...g].sort((a,b) => a-b))
  expect(s).toEqual(copy)
})
test('merge: refuses mixed materials, overlaps, singletons, bad indices; split then merge restores the parent',() => {
  const s = lattice(3,{u:2,speed:1}),c = at(3,1,1,1)
  s.particles[1]!.material = 1
  expect(() => mergeParticles(s,[0,1])).toThrow(RangeError)
  expect(() => mergeParticles(s,[0])).toThrow(RangeError)
  expect(() => mergeParticles(s,[0,0])).toThrow(RangeError)
  expect(() => mergeParticles(s,[0,99])).toThrow(RangeError)
  expect(() => refineHydro(s,{split:[2],merge:[[2,3]]})).toThrow(RangeError)
  s.particles[1]!.material = 0
  const out = splitParticle(s,c,{pattern:'tetra'}),back = mergeParticles(out.state,[c,c+1,c+2,c+3])
  const q = back.state.particles[c]!,p = s.particles[c]!
  near(q.massKg,p.massKg); nearV(q.positionM,p.positionM,1e-13); nearV(q.velocityMs,p.velocityMs,1e-13); near(q.energyJkg,p.energyJkg,1e-13)
  expect(back.thermalizedJ).toBeLessThan(1e-25)
  expect(back.state.particles.length).toBe(27)
})

// 3. reconstruction
test('reconstruct: order 1 reproduces a linear field and its gradient exactly on irregular particles; order 0 stays bounded',() => {
  const s = lattice(6,{jitter:.15,seed:3}),f = s.particles.map(q => 3+2*q.positionM[0]-q.positionM[1]+.5*q.positionM[2])
  const pts = [[2.5,2.5,2.5],[2.1,3.3,2.7],[3.4,2.2,3.1]]
  for (const r of reconstructScalar(s,f,pts)) expect(r.order).toBe(1)
  reconstructScalar(s,f,pts).forEach((r,i) => {
    const x = pts[i]!
    near(r.value,3+2*x[0]!-x[1]!+.5*x[2]!,1e-9)
    nearV(r.gradient,[2,-1,.5],1e-8)
    expect(r.neighbours).toBeGreaterThan(10)
  })
  const lo = Math.min(...f),hi = Math.max(...f)
  const z = reconstructScalar(s,f,pts,{order:0})
  z.forEach(r => { expect(r.order).toBe(0); expect(r.value).toBeGreaterThanOrEqual(lo); expect(r.value).toBeLessThanOrEqual(hi); nearV(r.gradient,[0,0,0]) })
  const constant = reconstructScalar(s,s.particles.map(() => 4.5),pts,{order:0})
  constant.forEach(r => near(r.value,4.5,1e-13))
})
test('reconstruct: no neighbours gives the fallback, coplanar stencils fall back to order 0, bad input throws',() => {
  const s = lattice(4),f = s.particles.map(q => q.positionM[0])
  const far = reconstructScalar(s,f,[[50,50,50]])
  expect(Number.isNaN(far[0]!.value)).toBe(true); expect(far[0]!.neighbours).toBe(0)
  expect(reconstructScalar(s,f,[[50,50,50]],{fallback:-1})[0]!.value).toBe(-1)
  const sheet = lattice(4); sheet.particles = sheet.particles.filter(q => q.positionM[2]===0)
  const r = reconstructScalar(sheet,sheet.particles.map(q => q.positionM[0]),[[1.5,1.5,0]])[0]!
  expect(r.order).toBe(0)
  expect(() => reconstructScalar(s,[1,2,3],[[0,0,0]])).toThrow(RangeError)
  const oops = lattice(2); oops.particles[0]!.massKg = -1
  expect(() => reconstructScalar(oops,[1,2,3,4,5,6,7,8],[[0,0,0]])).toThrow(RangeError)
})
test('reconstruct: hydro fields at a point match the SPH values; velocity gradient is recovered',() => {
  const s = lattice(6,{u:3}),G = [[0,.2,0],[0,0,0],[0,0,.1]]
  s.particles.forEach(q => { q.velocityMs = G.map(row => row[0]!*q.positionM[0]+row[1]!*q.positionM[1]+row[2]!*q.positionM[2]) as [number,number,number] })
  const f = inspectHydro(s).fields,c = at(6,3,3,3)
  const [r] = reconstructHydro(s,[s.particles[c]!.positionM])
  near(r!.densityKgM3,f[c]!.densityKgM3,1e-12)
  near(r!.pressurePa,f[c]!.pressurePa,5e-2) // the pressure field is curved near the lattice surface; the fit is linear
  near(r!.energyJkg,3,1e-12)
  nearV(r!.velocityMs,s.particles[c]!.velocityMs,1e-9)
  r!.velocityGradient.forEach((row,i) => nearV(row,G[i]!,1e-8))
  expect(r!.order).toBe(1)
  const off = reconstructHydro(s,[[100,0,0]])[0]!
  expect(off.densityKgM3).toBe(0); expect(Number.isNaN(off.pressurePa)).toBe(true); expect(off.order).toBe(0)
})
test('reconstruct: field continuity of a split is small and a vandalised state is detected',() => {
  const s = lattice(6,{u:3}),c = at(6,3,3,3)
  s.particles.forEach(q => { q.velocityMs = [.1*q.positionM[0],0,0] })
  const r = splitParticle(s,c,{pattern:'cube'})
  const ok = fieldContinuity(s,r.state)
  expect(ok.compared).toBe(216); expect(ok.unresolved).toBe(0)
  expect(ok.density.max).toBeLessThan(.05)
  expect(ok.velocity.max).toBeLessThan(.01)
  expect(ok.energy.max).toBeLessThan(1e-9)
  const broken = clone(r.state)
  broken.particles.forEach(q => { q.energyJkg *= 3 })
  expect(fieldContinuity(s,broken).energy.max).toBeGreaterThan(1)
  expect(fieldContinuity(s,broken).pressure.max).toBeGreaterThan(1)
  const away = clone(r.state)
  away.particles.forEach(q => { q.positionM[0] += 100 })
  expect(fieldContinuity(s,away).unresolved).toBe(216)
})

// 4. refinement indicators
test('indicators: a uniform interior is quiet; a hot spot is seen by smoothness and by its neighbours',() => {
  // 9³: the centre and its neighbours are all more than 2h from the free surface, so the density there is exactly uniform.
  const calm = lattice(9),q = refinementIndicators(calm)[at(9,4,4,4)]!
  expect(q.score).toBeLessThan(1e-9); expect(q.dominant).toBe('none'); expect(q.surface).toBe(false)
  const s = lattice(7),c = at(7,3,3,3),nb = at(7,4,3,3)
  expect(refinementIndicators(s)[c]!.score).toBeLessThan(.02) // residual Löhner curvature of the surface-deficient density
  s.particles[c]!.energyJkg = 20
  const hot = refinementIndicators(s)
  expect(hot[c]!.values.smoothness).toBeGreaterThan(.9)
  expect(hot[c]!.score).toBeGreaterThanOrEqual(1)
  expect(hot[nb]!.values.energy).toBeGreaterThan(.3)
  expect(hot[nb]!.score).toBeGreaterThanOrEqual(1)
  expect(hot[at(7,3,3,0)]!.values.energy).toBe(0)
  expect(hot.length).toBe(343)
})
test('indicators: compression sees convergence only, shear sees rotation only, and each dominates its own case',() => {
  const conv = lattice(7),c = at(7,3,3,3)
  conv.particles.forEach(q => { q.velocityMs = [-2*(q.positionM[0]-3),-2*(q.positionM[1]-3),-2*(q.positionM[2]-3)] })
  const a = refinementIndicators(conv)[c]!
  expect(a.values.compression).toBeGreaterThan(1); expect(a.values.shear).toBeLessThan(1e-9); expect(a.dominant).toBe('compression')
  const div = clone(conv); div.particles.forEach(q => { q.velocityMs = q.velocityMs.map(v => -v) as [number,number,number] })
  expect(refinementIndicators(div)[c]!.values.compression).toBe(0)
  const rot = lattice(7)
  rot.particles.forEach(q => { q.velocityMs = [-(q.positionM[1]-3),q.positionM[0]-3,0] })
  const b = refinementIndicators(rot)[c]!
  expect(b.values.shear).toBeGreaterThan(1); expect(b.values.compression).toBeLessThan(1e-9); expect(b.dominant).toBe('shear')
})
test('indicators: Löhner smoothness is zero for a linear field and large at a kink',() => {
  const lin = lattice(9),c = at(9,4,4,4)
  lin.particles.forEach(q => { q.velocityMs = [q.positionM[0]-4,0,0] })
  expect(refinementIndicators(lin)[c]!.values.smoothness).toBeLessThan(1e-9)
  const kink = clone(lin); kink.particles.forEach(q => { q.velocityMs = [Math.abs(q.positionM[0]-4),0,0] })
  expect(refinementIndicators(kink)[c]!.values.smoothness).toBeGreaterThan(.3)
})
test('indicators: surface particles are detected and their density and pressure terms are masked unless asked for',() => {
  const s = lattice(7),corner = 0,c = at(7,3,3,3)
  const masked = refinementIndicators(s)
  expect(masked[corner]!.surface).toBe(true); expect(masked[c]!.surface).toBe(false)
  expect(masked[corner]!.values.density).toBe(0); expect(masked[corner]!.values.pressure).toBe(0)
  const shown = refinementIndicators(s,{refineSurface:true})
  expect(shown[corner]!.values.density).toBeGreaterThan(0)
  expect(shown[corner]!.score).toBeGreaterThan(masked[corner]!.score)
  const strict = refinementIndicators(s,{thresholds:{density:10,pressure:10}}),loose = refinementIndicators(s,{refineSurface:true,thresholds:{density:.01}})
  expect(strict.length).toBe(343)
  expect(loose[corner]!.score).toBeGreaterThan(1)
  expect(() => refinementIndicators(s,{thresholds:{density:0}})).toThrow(RangeError)
})

// 5. budgeted plan
test('plan: a hot particle is split, counts add up, and the plan is deterministic and applies cleanly',() => {
  const s = lattice(3,{u:2}),c = at(3,1,1,1),ind = flat(27,.5,{[c]:5})
  const a = planRefinement(s,{},ind),b = planRefinement(s,{},ind)
  expect(a).toEqual(b)
  expect(a.split).toEqual([c]); expect(a.merge).toEqual([]); expect(a.countBefore).toBe(27); expect(a.countAfter).toBe(30)
  expect(a.overBudget).toBe(false); expect(a.gradingUnresolved).toEqual([])
  const r = refineHydro(s,a)
  expect(r.state.particles.length).toBe(a.countAfter)
  expect(r.ledger.ok).toBe(true)
  expect(() => planRefinement(s,{},ind.slice(1))).toThrow(RangeError)
})
test('plan: the particle cap and the minimum child mass each stop a split and name the reason',() => {
  const s = lattice(3,{u:2}),c = at(3,1,1,1),ind = flat(27,.5,{[c]:5})
  const cap = planRefinement(s,{maxParticles:29},ind)
  expect(cap.split).toEqual([]); expect(cap.skipped).toEqual([{index:c,reason:'budget'}]); expect(cap.countAfter).toBe(27)
  expect(planRefinement(s,{maxParticles:30},ind).split).toEqual([c])
  const light = planRefinement(s,{minMassKg:.3},ind)
  expect(light.split).toEqual([]); expect(light.skipped).toEqual([{index:c,reason:'minMass'}])
  expect(planRefinement(s,{minMassKg:.25},ind).split).toEqual([c])
  // The highest score is served first when only one split fits.
  const two = planRefinement(s,{maxParticles:30,pattern:'tetra'},flat(27,.5,{[3]:2,[20]:9}))
  expect(two.split).toEqual([20]); expect(two.skipped).toEqual([{index:3,reason:'budget'}])
})
test('plan: calm particles merge, hysteresis keeps middling ones, and an over-full state is forced down',() => {
  const s = lattice(3,{u:2})
  const calm = planRefinement(s,{},flat(27,0))
  expect(calm.split).toEqual([])
  expect(calm.merge.length).toBeGreaterThan(1)
  const members = calm.merge.flat()
  expect(new Set(members).size).toBe(members.length)
  calm.merge.forEach(g => { expect(g.length).toBeGreaterThanOrEqual(2); expect(g.length).toBeLessThanOrEqual(4) })
  const r = refineHydro(s,calm)
  expect(r.state.particles.length).toBe(calm.countAfter)
  expect(r.ledger.ok).toBe(true)
  expect(planRefinement(s,{},flat(27,.5)).merge).toEqual([])
  expect(planRefinement(s,{coarsen:false},flat(27,0)).merge).toEqual([])
  const forced = planRefinement(s,{maxParticles:20},flat(27,.5))
  expect(forced.countAfter).toBeLessThanOrEqual(20); expect(forced.overBudget).toBe(false)
  const hopeless = planRefinement(s,{maxParticles:1},flat(27,.5))
  expect(hopeless.overBudget).toBe(true)
})
test('grading: split neighbours are pulled along, merges that would make a heavy neighbour are dissolved, budget limits are reported',() => {
  const s = lattice(3,{u:2}),c = at(3,1,1,1),ind = flat(27,.5,{[c]:5})
  const loose = planRefinement(s,{maxMassRatio:2,maxParticles:1000},ind)
  expect(loose.split.length).toBe(27); expect(loose.gradingUnresolved).toEqual([])
  const tight = planRefinement(s,{maxMassRatio:2,maxParticles:40},ind)
  expect(tight.countAfter).toBeLessThanOrEqual(40); expect(tight.gradingUnresolved.length).toBeGreaterThan(0)
  tight.gradingUnresolved.forEach(v => expect(v.ratio).toBeGreaterThan(2))
  const calm = planRefinement(s,{},flat(27,0,{[c]:5}))
  expect(calm.split).toEqual([c]); expect(calm.dissolved.length).toBeGreaterThan(0); expect(calm.merge).toEqual([])
  expect(calm.gradingUnresolved).toEqual([])
  const masses = s.particles.map((_,i) => i===0 ? 10 : 1)
  const v = massGradingViolations(s,4,masses)
  expect(v.length).toBeGreaterThan(0); v.forEach(x => { expect(x.i===0||x.j===0).toBe(true); near(x.ratio,10) })
  expect(massGradingViolations(s,10,masses)).toEqual([])
  expect(massGradingViolations(s,4)).toEqual([])
  expect(() => massGradingViolations(s,.5)).toThrow(RangeError)
  expect(() => massGradingViolations(s,4,[1])).toThrow(RangeError)
})

// 7. merge candidates
test('merge groups: disjoint, compact, same material, mass and thermalised-heat limits respected, deterministic',() => {
  const s = lattice(4,{u:2})
  s.particles.forEach((q,i) => { q.material = Math.floor(i/16)%2 }) // alternate x layers: neighbours across a layer differ
  const ind = flat(64,0),a = findMergeGroups(s,ind),b = findMergeGroups(s,ind)
  expect(a).toEqual(b); expect(a.length).toBeGreaterThan(3)
  const seen = new Set<number>()
  for (const g of a) {
    expect(g.length).toBeGreaterThanOrEqual(2); expect(g.length).toBeLessThanOrEqual(4)
    expect(new Set(g.map(i => s.particles[i]!.material)).size).toBe(1)
    g.forEach(i => { expect(seen.has(i)).toBe(false); seen.add(i) })
    const X = [0,1,2].map(k => g.reduce((t,i) => t+s.particles[i]!.positionM[k]!,0)/g.length)
    g.forEach(i => expect(Math.hypot(...sub(s.particles[i]!.positionM,X))).toBeLessThanOrEqual(1.2+1e-12))
  }
  expect(findMergeGroups(s,ind,{maxMergeGroup:2}).every(g => g.length===2)).toBe(true)
  expect(findMergeGroups(s,ind,{maxMassKg:1.5})).toEqual([])
  expect(findMergeGroups(s,ind,{maxMassKg:2.5}).every(g => g.length===2)).toBe(true)
  expect(findMergeGroups(s,ind,{},{removeAtLeast:1}).length).toBe(1)
  expect(findMergeGroups(s,flat(64,.5))).toEqual([])
  expect(findMergeGroups(s,flat(64,.5),{},{maxScore:1}).length).toBeGreaterThan(0)
  const fast = clone(s); fast.particles.forEach((q,i) => { q.velocityMs = [(Math.floor(i/16)+Math.floor(i/4)+i)%2 ? 100 : -100,0,0] })
  expect(findMergeGroups(fast,ind,{maxThermalizedFraction:.01})).toEqual([])
  expect(findMergeGroups(fast,ind,{maxThermalizedFraction:1e9}).length).toBeGreaterThan(0)
  expect(() => findMergeGroups(s,ind.slice(2))).toThrow(RangeError)
})

// 8. ledger
test('ledger: totals agree with inspectHydro and violations are named',() => {
  const s = lattice(3,{jitter:.1,speed:2,u:3,gravity:.05})
  const t = conservationTotals(s),i = inspectHydro(s)
  near(t.massKg,i.massKg); near(t.kineticJ,i.kineticJ); near(t.thermalJ,i.thermalJ); near(t.potentialJ,i.potentialJ); near(t.totalJ,i.totalJ)
  nearV(t.momentum,i.momentum); nearV(t.angularMomentum,i.angularMomentum)
  expect(t.count).toBe(27)
  const same = conservationLedger(s,clone(s))
  expect(same.ok).toBe(true); expect(same.reasons).toEqual([])
  const heavy = clone(s); heavy.particles[0]!.massKg *= 1.01
  const bad = conservationLedger(s,heavy)
  expect(bad.ok).toBe(false); expect(bad.reasons.some(x => x.startsWith('mass'))).toBe(true); expect(bad.massResidualKg).toBeGreaterThan(0)
  expect(conservationLedger(s,heavy,{mass:.1,momentum:.1,angularMomentum:.1,energy:.1}).ok).toBe(true)
  const fast = clone(s); fast.particles[1]!.velocityMs[0] += 1
  const lg = conservationLedger(s,fast)
  expect(lg.reasons.some(x => x.startsWith('momentum'))).toBe(true); expect(lg.reasons.some(x => x.startsWith('energy'))).toBe(true)
  expect(lg.kineticDeltaJ).not.toBe(0)
  const bumped = clone(s); bumped.particles[2]!.velocityMs[2] += 1
  const declared = conservationLedger(s,bumped,{momentum:1,energy:1},{angularMomentum:cross(bumped.particles[2]!.positionM,[0,0,1])})
  expect(declared.relative.angularMomentum).toBeLessThan(1e-12)
  const empty = clone(s); empty.particles = []
  expect(() => conservationTotals(empty)).toThrow(RangeError)
})

// 9. adaptive driver
test('adapt: refines a hot spot, conserves what it promises, tracks origins and leaves a steppable state',() => {
  const s = lattice(5,{u:2,speed:.02,seed:5}),c = at(5,2,2,2)
  s.particles[c]!.energyJkg = 60
  const copy = clone(s),r = adaptHydro(s,{maxParticles:400},{passes:2})
  expect(s).toEqual(copy)
  expect(r.passes.length).toBeGreaterThan(0)
  expect(r.state.particles.some(q => q.massKg<1)).toBe(true)
  expect(r.ledger.ok).toBe(true)
  expect(r.ledger.relative.mass).toBeLessThan(1e-13)
  expect(r.ledger.relative.energy).toBeLessThan(1e-13)
  expect(r.origin.length).toBe(r.state.particles.length)
  expect(new Set(r.origin.flat()).size).toBe(125)
  near(r.origin.reduce((t,o,i) => t+(o.includes(c) ? r.state.particles[i]!.massKg : 0),0)>=1 ? 1 : 0,1)
  expect(r.state.particles.length).toBe(r.passes.at(-1)!.count)
  const stepped = stepHydro(r.state,1e-3)
  expect(stepped.steps).toBe(1)
  near(inspectHydro(stepped).massKg,125)
  near(inspectHydro(stepped).totalJ,inspectHydro(r.state).totalJ,1e-9)
})
test('adapt: a quiet state settles, thresholds are the caller\'s, and passes are validated',() => {
  const s = lattice(4,{u:2}),big = {density:1e6,pressure:1e6,energy:1e6,compression:1e6,shear:1e6,smoothness:1e6}
  const r = adaptHydro(s,{coarsen:false,thresholds:big},{passes:3})
  expect(r.settled).toBe(true); expect(r.passes.length).toBe(0); expect(r.state).toEqual(s); expect(r.state).not.toBe(s)
  expect(r.ledger.ok).toBe(true)
  expect(() => adaptHydro(s,{},{passes:0})).toThrow(RangeError)
  const calm = adaptHydro(s,{thresholds:big},{passes:1})
  expect(calm.state.particles.length).toBeLessThan(64)
  expect(calm.ledger.ok).toBe(true)
})

// 10. options, validation, presets
test('options: defaults are valid and scale with the state; each bad field is named',() => {
  expect(refinementOptionsIssues(defaultRefinementOptions())).toEqual([])
  const s = lattice(3),d = defaultRefinementOptions(s)
  expect(refinementOptionsIssues(d)).toEqual([])
  expect(d.maxParticles).toBe(108); near(d.minMassKg,.125); near(d.maxMassKg,8)
  expect(defaultRefinementOptions()).not.toBe(defaultRefinementOptions())
  const worse = {...d,thresholds:{...d.thresholds,shear:0},coarsenBelow:1,maxParticles:1.5,maxMergeGroup:9,minMassKg:-1,maxMassRatio:.5,
    pattern:'hex',coarsen:'yes',surfaceThreshold:2}
  const issues = refinementOptionsIssues(worse).join('|')
  for (const word of ['thresholds.shear','coarsenBelow','maxParticles','maxMergeGroup','minMassKg','maxMassRatio','pattern','coarsen must','surfaceThreshold'])
    expect(issues).toContain(word)
  expect(() => assertRefinementOptions(worse)).toThrow(RangeError)
  expect(refinementOptionsIssues(null)).toEqual(['options is not an object'])
  expect(refinementOptionsIssues({...d,maxMassKg:.1,minMassKg:.1}).join()).toContain('maxMassKg')
})
test('options: normalize clamps and repairs untrusted data and survives a JSON round trip',() => {
  const s = lattice(3),d = defaultRefinementOptions(s)
  const n = normalizeRefinementOptions({thresholds:{density:-1,shear:.7,bogus:3},coarsenBelow:5,maxParticles:12.9,maxMergeGroup:100,mergeSpreadH:9,
    pattern:'x',coarsen:'no',maxMassRatio:'big',minMassKg:2,maxMassKg:1,extra:1},s)
  expect(refinementOptionsIssues(n)).toEqual([])
  expect(n.thresholds.density).toBe(d.thresholds.density); expect(n.thresholds.shear).toBe(.7)
  expect(n.coarsenBelow).toBeLessThan(1); expect(n.maxParticles).toBe(12); expect(n.maxMergeGroup).toBe(8); expect(n.mergeSpreadH).toBe(2)
  expect(n.pattern).toBe(d.pattern); expect(n.coarsen).toBe(true); expect(n.maxMassRatio).toBe(d.maxMassRatio)
  expect(n.maxMassKg).toBeGreaterThanOrEqual(2*n.minMassKg)
  expect('extra' in n).toBe(false)
  const loose = defaultRefinementOptions()
  const back = normalizeRefinementOptions(JSON.parse(JSON.stringify(loose)))
  expect(back).toEqual(loose)
  expect(normalizeRefinementOptions(undefined,s)).toEqual(d)
  expect(normalizeRefinementOptions('junk')).toEqual(loose)
})
test('options: state audit reports coincident, isolated, out-of-domain and badly graded particles without throwing',() => {
  expect(refinementStateIssues(lattice(3))).toEqual([])
  const dup = lattice(3); dup.particles[1]!.positionM = [...dup.particles[0]!.positionM]
  expect(refinementStateIssues(dup).join()).toContain('coincide')
  const lone = lattice(3); lone.particles[0]!.positionM = [50,50,50]
  expect(refinementStateIssues(lone).join()).toContain('particle 0 has no neighbour')
  const heavy = lattice(3); heavy.particles[13]!.massKg = 100
  expect(refinementStateIssues(heavy).join()).toContain('mass ratio')
  expect(refinementStateIssues(heavy,1000).join()).not.toContain('mass ratio')
  const broken = lattice(3); broken.particles[0]!.energyJkg = -1
  expect(refinementStateIssues(broken).length).toBeGreaterThan(0)
  const stiff = lattice(3); stiff.materials[0] = {kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:2,gamma0:1}
  stiff.particles.forEach(q => { q.massKg = 10 })
  expect(refinementStateIssues(stiff).join()).toContain('EOS')
})
test('refine: operations never touch the input and a result outside the EOS domain is refused',() => {
  const s = lattice(3,{u:2}),copy = clone(s)
  refineHydro(s,{split:[13],merge:[[0,1]]})
  expect(s).toEqual(copy)
  // Stiffened gas has a pressure floor but no density limit; Mie-Grüneisen is limited by χ < 1/s.
  const stiff = lattice(3,{u:0}); stiff.materials[0] = {kind:'mieGruneisen',rho0KgM3:1,c0Ms:1,s:1,gamma0:1}
  expect(() => mergeParticles(stiff,[0,1,2,3])).toThrow(RangeError)
  expect(() => refineHydro(s,{split:[1.5]})).toThrow(RangeError)
  expect(() => refineHydro(s,{},{pattern:'hex' as SplitPattern})).toThrow(RangeError)
})
