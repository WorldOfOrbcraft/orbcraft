import {expect,test} from 'bun:test'
import {mulberry32} from '../../src/core/random'
import {
  SPH_SUPPORT,sphCurl3,sphDensity3,sphDivergence3,sphGradient3,sphInterpolate3,sphKernel3,sphLaplacian3,sphPairs3,sphSlope3,sphSmooth3
} from '../../src/physics/impact/sph3'

type V3 = [number,number,number]

/** Cubic lattice of n³ particles, spacing dx, centred on the origin. The particle at index `centre` sits at the origin. */
function lattice(n:number,dx:number,rho0 = 2860) {
  const positions:V3[] = [],o = (n-1)/2
  for (let i = 0;i<n;i++) for (let j = 0;j<n;j++) for (let k = 0;k<n;k++) positions.push([(i-o)*dx,(j-o)*dx,(k-o)*dx])
  const mass = rho0*dx*dx*dx,h = 1.3*dx
  const centre = positions.findIndex(p => p[0]===0 && p[1]===0 && p[2]===0)
  return {positions,mass,h,dx,rho0,centre}
}

function brutePairs(positions:readonly (readonly number[])[],h:number) {
  const out:[number,number][] = []
  for (let i = 0;i<positions.length;i++) for (let j = i+1;j<positions.length;j++) {
    const dx = positions[i]![0]!-positions[j]![0]!,dy = positions[i]![1]!-positions[j]![1]!,dz = positions[i]![2]!-positions[j]![2]!
    if (dx*dx+dy*dy+dz*dz<(2*h)*(2*h)) out.push([i,j])
  }
  return out
}

test('kernel is normalised to one, in 1/m³, for several smoothing lengths', () => {
  for (const h of [1e-3,.37,1,250,6e6]) {
    // 4π ∫ W r² dr by composite Simpson over [0, 2h].
    const n = 4000,dr = 2*h/n
    let s = 0
    for (let i = 0;i<=n;i++) {
      const r = i*dr,w = i===0||i===n ? 1 : i%2 ? 4 : 2
      s += w*sphKernel3(r,h)*r*r
    }
    expect(Math.abs(4*Math.PI*s*dr/3-1)).toBeLessThan(1e-9)
  }
})

test('kernel shape: peak 1/(πh³), 0.25 of it at r = h, zero from 2h, positive and decreasing between', () => {
  const h = .8
  expect(sphKernel3(0,h)).toBeCloseTo(1/(Math.PI*h**3),14)
  expect(sphKernel3(h,h)).toBeCloseTo(.25/(Math.PI*h**3),14)
  expect(SPH_SUPPORT).toBe(2)
  expect(sphKernel3(2*h,h)).toBe(0)
  expect(sphKernel3(5*h,h)).toBe(0)
  let prev = Infinity
  for (let i = 0;i<200;i++) {
    const w = sphKernel3(i/100*h,h)
    expect(w).toBeGreaterThan(0)
    expect(w).toBeLessThan(prev)
    prev = w
  }
  // Scale law: W(kr, kh) = W(r, h)/k³.
  expect(sphKernel3(3*.5,3*h)*27).toBeCloseTo(sphKernel3(.5,h),12)
})

test('kernel handles odd, invalid and extreme arguments without throwing', () => {
  expect(sphKernel3(-.3,1)).toBe(sphKernel3(.3,1))
  for (const bad of [0,-1,NaN,Infinity,-Infinity]) {
    expect(sphKernel3(.1,bad)).toBe(0)
    expect(sphSlope3(.1,bad)).toBe(0)
  }
  for (const r of [NaN,Infinity,-Infinity]) { expect(sphKernel3(r,1)).toBe(0); expect(sphSlope3(r,1)).toBe(0) }
  expect(Number.isFinite(sphKernel3(0,1e-50))).toBe(true)
  expect(Number.isFinite(sphSlope3(.5e-50,1e-50))).toBe(true)
  // Below about h = 1e-100 the peak 1/(πh³) itself exceeds the double range: a documented limit, not a hidden clamp.
  expect(sphKernel3(0,1e-150)).toBe(Infinity)
})

test('slope matches a central difference of the kernel and is continuous at r = h and r = 2h', () => {
  const h = 1.7
  for (const r of [.01,.4,.9,.999999,1.000001,1.3,1.8,1.99]) {
    const e = 1e-6*h,num = (sphKernel3(r*h+e,h)-sphKernel3(r*h-e,h))/(2*e)
    expect(sphSlope3(r*h,h)).toBeCloseTo(num,5)
  }
  expect(sphSlope3(h*(1-1e-12),h)).toBeCloseTo(sphSlope3(h*(1+1e-12),h),9)
  expect(sphSlope3(h,h)).toBeCloseTo(-.75/(Math.PI*h**4),12)
  expect(sphSlope3(0,h)).toBe(0)
  expect(sphSlope3(2*h,h)).toBe(0)
  expect(Math.abs(sphSlope3(2*h*(1-1e-9),h))).toBeLessThan(1e-8/h**4)
  for (let i = 1;i<200;i++) expect(sphSlope3(i/100*h,h)).toBeLessThan(0)
  expect(sphSlope3(-.5,1)).toBe(-sphSlope3(.5,1))
  expect(sphSlope3(2*.5,2*h)*16).toBeCloseTo(sphSlope3(.5,h),12)
})

test('pairs equal the brute-force list for random clouds, sorted, unique, i < j', () => {
  for (const seed of [1,2,3]) {
    const rnd = mulberry32(seed),pts:V3[] = []
    for (let i = 0;i<400;i++) pts.push([(rnd()-.5)*10-3,(rnd()-.5)*6,(rnd()-.5)*8+1e3])
    for (const h of [.15,.4,1.1]) {
      const got = sphPairs3(pts,h),want = brutePairs(pts,h)
      expect(got).toEqual(want)
      for (const [i,j] of got) expect(i<j).toBe(true)
      expect(new Set(got.map(p => p[0]+','+p[1])).size).toBe(got.length)
    }
  }
})

test('pairs: strict r < 2h, negative and straddling cells, duplicates, determinism', () => {
  expect(sphPairs3([[0,0,0],[2,0,0]],1)).toEqual([])
  expect(sphPairs3([[0,0,0],[1.9999999,0,0]],1)).toEqual([[0,1]])
  expect(sphPairs3([[-.001,0,0],[.001,0,0],[-1.9,0,0]],1)).toEqual([[0,1],[0,2],[1,2]])
  expect(sphPairs3([[-2.1,-.1,-.1],[-.3,-.1,-.1]],1)).toEqual([[0,1]])
  expect(sphPairs3([[-2.1,-.1,-.1],[-.05,-.1,-.1]],1)).toEqual([])
  expect(sphPairs3([[1,1,1],[1,1,1]],1)).toEqual([[0,1]])
  const a = [[0,0,0],[1,0,0],[.5,.5,.5],[9,9,9]]
  const first = sphPairs3(a,1),second = sphPairs3(a,1)
  expect(second).toEqual(first)
  expect(first).toEqual([[0,1],[0,2],[1,2]])
})

test('pairs tolerate empty, short, non-finite and huge inputs, and bad h, without touching the input', () => {
  expect(sphPairs3([],1)).toEqual([])
  expect(sphPairs3([[0,0,0]],1)).toEqual([])
  for (const h of [0,-1,NaN,Infinity]) expect(sphPairs3([[0,0,0],[.1,0,0]],h)).toEqual([])
  const pts = Object.freeze([
    Object.freeze([0,0,0]),Object.freeze([.1,0,0]),Object.freeze([NaN,0,0]),Object.freeze([0,Infinity,0]),
    Object.freeze([.2,0]),Object.freeze([1e30,0,0]),Object.freeze([1e30,.1,0])
  ]) as readonly (readonly number[])[]
  expect(sphPairs3(pts,1)).toEqual([[0,1]])
  // Many cells far apart: the numeric key would overflow, the string-key path must still be exact.
  const far:V3[] = [[0,0,0],[.5,0,0],[1e9,1e9,1e9],[1e9+.5,1e9,1e9],[-1e9,3e8,-7e8]]
  expect(sphPairs3(far,1e-3 * 1e3)).toEqual([[0,1],[2,3]])
  expect(pts[1]).toEqual([.1,0,0])
})

test('density of a regular lattice is the bulk value inside and lower at corners', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  expect(rho.length).toBe(L.positions.length)
  expect(Math.abs(rho[L.centre]!/L.rho0-1)).toBeLessThan(.01)
  const corner = L.positions.findIndex(p => p[0]<0 && p[1]<0 && p[2]<0 && Math.abs(p[0])+Math.abs(p[1])+Math.abs(p[2])>1.1)
  expect(rho[corner]!).toBeLessThan(.5*rho[L.centre]!)
  // A per-particle mass array equal to the scalar gives the same result; pairs may be reused.
  const pairs = sphPairs3(L.positions,L.h)
  expect(sphDensity3(L.positions,L.positions.map(() => L.mass),L.h,pairs)).toEqual(rho)
})

test('density of a lone particle is its own m·W(0,h); total mass with no neighbours is kept', () => {
  expect(sphDensity3([[0,0,0]],3,.5)).toEqual([3*sphKernel3(0,.5)])
  expect(sphDensity3([],1,1)).toEqual([])
})

test('interpolation: constant exact, convex bound, raw sum drops near the edge, no data is NaN or the fallback', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const ones = L.positions.map(() => 7)
  const inside:V3[] = [[0,0,0],[.013,-.021,.05],[-.11,.07,.02]]
  for (const v of sphInterpolate3(L.positions,L.mass,rho,ones,L.h,inside)) expect(v).toBeCloseTo(7,12)
  const raw = sphInterpolate3(L.positions,L.mass,rho,ones,L.h,[[0,0,0],[.5,0,0]],{normalize:false})
  expect(Math.abs(raw[0]!-7)).toBeLessThan(7*.02)
  expect(raw[1]!).toBeLessThan(raw[0]!)
  const far:V3[] = [[5,5,5],[NaN,0,0]]
  const none = sphInterpolate3(L.positions,L.mass,rho,ones,L.h,far)
  expect(none.every(Number.isNaN)).toBe(true)
  expect(sphInterpolate3(L.positions,L.mass,rho,ones,L.h,far,{fallback:-1})).toEqual([-1,-1])
  // Linear field recovered at an interior point within a small error; result stays inside the data range.
  const lin = L.positions.map(p => 3*p[0]-2*p[1]+p[2]+5)
  const got = sphInterpolate3(L.positions,L.mass,rho,lin,L.h,[[.021,-.034,.012]])[0]!
  expect(Math.abs(got-(3*.021+2*.034+.012+5))).toBeLessThan(.01)
  const lo = Math.min(...lin),hi = Math.max(...lin)
  for (const v of sphInterpolate3(L.positions,L.mass,rho,lin,L.h,[[.4,.4,.4],[-.43,0,.1]])) { expect(v).toBeGreaterThanOrEqual(lo-1e-12); expect(v).toBeLessThanOrEqual(hi+1e-12) }
  expect(sphInterpolate3(L.positions,L.mass,rho,lin,0,[[0,0,0]])[0]).toBeNaN()
})

test('gradient: a linear field gives its slope inside a regular lattice, a constant gives zero everywhere', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const a:V3 = [3,-2,.5],f = L.positions.map(p => a[0]*p[0]+a[1]*p[1]+a[2]*p[2]+11)
  const g = sphGradient3(L.positions,L.mass,rho,f,L.h)[L.centre]!
  for (let c = 0;c<3;c++) expect(Math.abs(g[c]!-a[c]!)).toBeLessThan(.01*Math.hypot(...a))
  for (const v of sphGradient3(L.positions,L.mass,rho,L.positions.map(() => 4),L.h)) expect(v).toEqual([0,0,0])
})

test('gradient is antisymmetric in pair exchange: swapping particle order mirrors the result', () => {
  const rnd = mulberry32(5),pts:V3[] = []
  for (let i = 0;i<60;i++) pts.push([rnd(),rnd(),rnd()])
  const m = pts.map(() => 1),rho = sphDensity3(pts,1,.4),f = pts.map(p => Math.sin(3*p[0])+p[1]*p[2])
  const g = sphGradient3(pts,m,rho,f,.4),rev = (a:readonly unknown[]) => [...a].reverse()
  const gr = sphGradient3(rev(pts) as V3[],rev(m) as number[],rev(rho) as number[],rev(f) as number[],.4)
  const back = rev(gr) as V3[]
  for (let i = 0;i<g.length;i++) for (let c = 0;c<3;c++) expect(back[i]![c]!).toBeCloseTo(g[i]![c]!,9)
})

test('divergence: ∇·(x, 2y, −z/2) = 2.5 and a solenoidal rotation has none', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const d = sphDivergence3(L.positions,L.mass,rho,L.positions.map(p => [p[0],2*p[1],-.5*p[2]]),L.h)[L.centre]!
  expect(Math.abs(d-2.5)).toBeLessThan(.01*2.5)
  const w:V3 = [.3,-.2,.5]
  const rot = L.positions.map(p => [w[1]*p[2]-w[2]*p[1],w[2]*p[0]-w[0]*p[2],w[0]*p[1]-w[1]*p[0]])
  expect(Math.abs(sphDivergence3(L.positions,L.mass,rho,rot,L.h)[L.centre]!)).toBeLessThan(1e-9)
})

test('curl: rigid rotation ω × x gives 2ω and a gradient field is irrotational', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const w:V3 = [.3,-.2,.5]
  const rot = L.positions.map(p => [w[1]*p[2]-w[2]*p[1],w[2]*p[0]-w[0]*p[2],w[0]*p[1]-w[1]*p[0]])
  const c = sphCurl3(L.positions,L.mass,rho,rot,L.h)[L.centre]!
  for (let k = 0;k<3;k++) expect(Math.abs(c[k]!-2*w[k]!)).toBeLessThan(.01*2*Math.hypot(...w))
  const grad = L.positions.map(p => [p[0]*2,p[1]*3,p[2]*-1])
  const z = sphCurl3(L.positions,L.mass,rho,grad,L.h)[L.centre]!
  for (const k of z) expect(Math.abs(k)).toBeLessThan(1e-9)
})

test('smoothing keeps a constant, stays inside the data range, damps a spike and does not change its input', () => {
  const L = lattice(7,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const ones = L.positions.map(() => 3)
  for (const v of sphSmooth3(L.positions,L.mass,rho,ones,L.h)) expect(v).toBeCloseTo(3,12)
  const spike = L.positions.map((_,i) => i===L.centre ? 10 : 0),copy = [...spike]
  const s = sphSmooth3(L.positions,L.mass,rho,spike,L.h)
  expect(spike).toEqual(copy)
  expect(s[L.centre]!).toBeLessThan(10)
  expect(s[L.centre]!).toBeGreaterThan(0)
  for (const v of s) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(10) }
  // A linear field is preserved at the symmetric centre.
  const lin = L.positions.map(p => 2*p[0]+1)
  expect(sphSmooth3(L.positions,L.mass,rho,lin,L.h)[L.centre]!).toBeCloseTo(1,9)
  // Isolated particle: nothing to blend with, value returned.
  expect(sphSmooth3([[0,0,0],[9,9,9]],1,[1,1],[2,8],.5)).toEqual([2,8])
})

test('Laplacian: ∇²|x|² = 6 and a linear field has none, in the interior', () => {
  const L = lattice(9,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const q = L.positions.map(p => p[0]*p[0]+p[1]*p[1]+p[2]*p[2])
  expect(Math.abs(sphLaplacian3(L.positions,L.mass,rho,q,L.h)[L.centre]!-6)).toBeLessThan(.01*6)
  const lin = L.positions.map(p => 4*p[0]-p[1])
  expect(Math.abs(sphLaplacian3(L.positions,L.mass,rho,lin,L.h)[L.centre]!)).toBeLessThan(1e-9)
  for (const v of sphLaplacian3(L.positions,L.mass,rho,q.map(() => 2),L.h)) expect(v).toBe(0)
})

test('operators ignore coincident particles, accept stale or bad pair lists and reject length mismatches', () => {
  const pts:V3[] = [[0,0,0],[0,0,0],[.1,0,0]],m = [1,1,1],rho = sphDensity3(pts,m,.2),f = [0,1,2]
  for (const out of sphGradient3(pts,m,rho,f,.2)) for (const c of out) expect(Number.isFinite(c)).toBe(true)
  const bad = [[0,0],[0,9],[-1,1],[0.5,1],[0,1]] as [number,number][]
  expect(sphGradient3(pts,m,rho,f,.2,bad)).toEqual(sphGradient3(pts,m,rho,f,.2,[]))
  // Pairs beyond 2h contribute nothing.
  const wide = [[0,2]] as [number,number][],spread:V3[] = [[0,0,0],[5,0,0]]
  expect(sphLaplacian3(spread,[1,1],[1,1],[0,1],.2,wide)).toEqual([0,0])
  expect(() => sphDensity3(pts,[1,1],.2)).toThrow(RangeError)
  expect(() => sphGradient3(pts,m,rho,[1],.2)).toThrow(RangeError)
  expect(() => sphDivergence3(pts,m,[1],[[0,0,0],[0,0,0],[0,0,0]],.2)).toThrow(RangeError)
  expect(sphCurl3([],1,[],[],1)).toEqual([])
  expect(sphDensity3(pts,1,0)).toEqual([0,0,0])
})

test('no operator mutates its inputs and repeated calls are bit-identical', () => {
  const L = lattice(5,.1),rho = sphDensity3(L.positions,L.mass,L.h)
  const f = L.positions.map(p => p[0]+p[1]*p[2]),v = L.positions.map(p => [p[1],-p[0],p[2]])
  const frozen = (a:readonly unknown[]) => { a.forEach(x => Array.isArray(x) && Object.freeze(x)); return Object.freeze(a) }
  const P = frozen(L.positions) as readonly V3[],F = frozen(f) as number[],V = frozen(v) as V3[],R = frozen(rho) as number[]
  const run = () => [
    sphDensity3(P,L.mass,L.h),sphGradient3(P,L.mass,R,F,L.h),sphDivergence3(P,L.mass,R,V,L.h),sphCurl3(P,L.mass,R,V,L.h),
    sphSmooth3(P,L.mass,R,F,L.h),sphLaplacian3(P,L.mass,R,F,L.h),sphInterpolate3(P,L.mass,R,F,L.h,[[.01,0,0]]),sphPairs3(P,L.h)
  ]
  expect(run()).toEqual(run())
})
