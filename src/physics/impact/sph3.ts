// Three-dimensional smoothed-particle (SPH) numerics: kernel, neighbour search and discrete field operators.
// SI units, no dynamics, no integrator, no React, DOM, database or game imports. Inputs are never mutated.

/** Radius of the kernel support in smoothing lengths: W(r,h) = 0 for r ≥ SPH_SUPPORT·h. */
export const SPH_SUPPORT = 2

const INV_PI = 1/Math.PI
/** Cells are a hair wider than the support, so that rounding in floor(x/cell) never separates two particles closer than 2h by two cells. */
const CELL_SLACK = 1+1e-9
/** Largest |coordinate|/cell kept in the grid; beyond it floor() cannot resolve neighbouring cells and the particle is not paired. */
const MAX_CELL_INDEX = 2**40

/** A vector field sample or a position: three components. */
export type SphVec3 = readonly number[]

/** Normalised cubic spline (Monaghan & Lattanzio 1985) in 3-D, compact support 2h, ∫W dV = 1, units 1/m³.
 * W = 1/(πh³)·{1 − 1.5q² + 0.75q³ (0 ≤ q < 1); 0.25(2 − q)³ (1 ≤ q < 2); 0 (q ≥ 2)}, q = |r|/h.
 * W is even in r, so a negative r is read as |r|. A non-finite r or a non-positive or non-finite h returns 0. */
export function sphKernel3(r:number,h:number):number {
  if (!(h>0) || !Number.isFinite(h) || !Number.isFinite(r)) return 0
  const q = Math.abs(r)/h
  if (q>=2) return 0
  const s = INV_PI/(h*h*h)
  if (q<1) return s*(1-1.5*q*q+.75*q*q*q)
  const t = 2-q
  return s*.25*t*t*t
}

/** Radial derivative dW/dr of `sphKernel3`, units 1/m⁴, ≤ 0 for r ≥ 0, exactly 0 at r = 0 and from r = 2h outward.
 * dW/dr = 1/(πh⁴)·{−3q + 2.25q² (0 ≤ q < 1); −0.75(2 − q)² (1 ≤ q < 2)}. It is odd in r: a negative r returns the
 * negated value, so that the gradient ∇W = (dW/dr)·r̂ stays consistent. Invalid arguments return 0. */
export function sphSlope3(r:number,h:number):number {
  if (!(h>0) || !Number.isFinite(h) || !Number.isFinite(r)) return 0
  const q = Math.abs(r)/h
  if (q>=2) return 0
  const s = INV_PI/(h*h*h*h)
  const d = q<1 ? s*(-3*q+2.25*q*q) : s*-.75*(2-q)*(2-q)
  return r<0 ? -d : d
}

type Grid = {
  lookup:(a:number,b:number,c:number)=>number[]|undefined
  cx:Float64Array,cy:Float64Array,cz:Float64Array,
  ok:Uint8Array,cellSize:number
}

function validPoint(p:SphVec3|undefined) {
  return !!p && p.length>=3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])
}

/** Uniform hash grid of cell size 2h over the finite particles. Cells list particle indices in ascending order. */
function buildGrid(positions:readonly SphVec3[],h:number):Grid {
  const n = positions.length,cellSize = SPH_SUPPORT*h*CELL_SLACK
  const cx = new Float64Array(n),cy = new Float64Array(n),cz = new Float64Array(n),ok = new Uint8Array(n)
  let x0 = Infinity,y0 = Infinity,z0 = Infinity,x1 = -Infinity,y1 = -Infinity,z1 = -Infinity
  for (let i = 0;i<n;i++) {
    const p = positions[i]
    if (!validPoint(p)) continue
    const a = Math.floor(p![0]/cellSize),b = Math.floor(p![1]/cellSize),c = Math.floor(p![2]/cellSize)
    if (!(Math.abs(a)<=MAX_CELL_INDEX && Math.abs(b)<=MAX_CELL_INDEX && Math.abs(c)<=MAX_CELL_INDEX)) continue
    cx[i] = a; cy[i] = b; cz[i] = c; ok[i] = 1
    if (a<x0) x0 = a; if (a>x1) x1 = a
    if (b<y0) y0 = b; if (b>y1) y1 = b
    if (c<z0) z0 = c; if (c>z1) z1 = c
  }
  const cells = new Map<number|string,number[]>()
  // Pad one cell on each side so a ±1 neighbour probe stays in range; fall back to string keys if the box overflows 2^53.
  const ex = x1-x0+3,ey = y1-y0+3,ez = z1-z0+3
  const numeric = Number.isFinite(ex*ey*ez) && ex*ey*ez<=Number.MAX_SAFE_INTEGER
  const keyOf = (a:number,b:number,c:number):number|string|undefined => {
    if (numeric) {
      const i = a-x0+1,j = b-y0+1,k = c-z0+1
      if (i<0 || i>=ex || j<0 || j>=ey || k<0 || k>=ez) return undefined
      return (i*ey+j)*ez+k
    }
    return a+','+b+','+c
  }
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    const key = keyOf(cx[i]!,cy[i]!,cz[i]!)!
    const list = cells.get(key)
    if (list) list.push(i); else cells.set(key,[i])
  }
  const lookup = (a:number,b:number,c:number) => {
    const key = keyOf(a,b,c)
    return key===undefined ? undefined : cells.get(key)
  }
  return {lookup,cx,cy,cz,ok,cellSize}
}

/** All unordered particle pairs [i,j], i < j, whose centres are closer than 2h (r < 2h strictly, tested as r² < (2h)²),
 * found with a uniform spatial hash of cell size 2h, so cost grows with particle count and local neighbour count rather than N².
 * Pairs are sorted by i then j, so the output is deterministic and independent of hash iteration order. Coincident particles pair.
 * Entries with fewer than three components, non-finite components or |x|/(2h) above 2^40 never pair. An h that is not
 * finite and positive returns []. Positions are read only. */
export function sphPairs3(positions:readonly (readonly number[])[],h:number):[number,number][] {
  const out:[number,number][] = []
  if (!(h>0) || !Number.isFinite(h)) return out
  const g = buildGrid(positions,h),n = positions.length,limit = (SPH_SUPPORT*h)*(SPH_SUPPORT*h)
  const found:number[] = []
  for (let i = 0;i<n;i++) {
    if (!g.ok[i]) continue
    const p = positions[i]!,a = g.cx[i]!,b = g.cy[i]!,c = g.cz[i]!
    found.length = 0
    for (let da = -1;da<=1;da++) for (let db = -1;db<=1;db++) for (let dc = -1;dc<=1;dc++) {
      const list = g.lookup(a+da,b+db,c+dc)
      if (!list) continue
      for (let k = 0;k<list.length;k++) {
        const j = list[k]!
        if (j<=i) continue
        const q = positions[j]!,dx = p[0]!-q[0]!,dy = p[1]!-q[1]!,dz = p[2]!-q[2]!
        if (dx*dx+dy*dy+dz*dz<limit) found.push(j)
      }
    }
    found.sort((u,v) => u-v)
    for (const j of found) out.push([i,j])
  }
  return out
}

function check(n:number,name:string,v:{length:number}|number) {
  if (typeof v!=='number' && v.length!==n) throw new RangeError(`${name} has ${v.length} entries for ${n} particles`)
}

function at(v:readonly number[]|number,i:number) {
  return typeof v==='number' ? v : v[i]!
}

/** Pairs to use: the caller's, or a fresh search. Callers' pairs may be stale; contributions beyond 2h vanish in the kernel. */
function pairsOf(positions:readonly SphVec3[],h:number,pairs?:readonly (readonly [number,number])[]) {
  return pairs ?? sphPairs3(positions,h)
}

/** Visit each pair once with its separation: i, j, r, and the unit vector from j to i. Skips invalid and coincident pairs. */
function eachPair(positions:readonly SphVec3[],pairs:readonly (readonly [number,number])[],visit:(i:number,j:number,r:number,ex:number,ey:number,ez:number)=>void) {
  const n = positions.length
  for (const pr of pairs) {
    const i = pr[0],j = pr[1]
    if (!(Number.isInteger(i) && Number.isInteger(j) && i>=0 && j>=0 && i<n && j<n && i!==j)) continue
    const p = positions[i]!,q = positions[j]!
    const dx = p[0]!-q[0]!,dy = p[1]!-q[1]!,dz = p[2]!-q[2]!
    const r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) continue
    visit(i,j,r,dx/r,dy/r,dz/r)
  }
}

/** Summation density ρ_i = Σ_j m_j W(r_ij, h), self term m_i W(0, h) included, kg/m³. `masses` is one value or one per particle.
 * Near a free surface the sum misses the absent neighbours, so ρ falls below the bulk value there (kernel deficiency). */
export function sphDensity3(positions:readonly SphVec3[],masses:readonly number[]|number,h:number,pairs?:readonly (readonly [number,number])[]):number[] {
  const n = positions.length
  check(n,'masses',masses)
  const w0 = sphKernel3(0,h),rho = new Array<number>(n)
  for (let i = 0;i<n;i++) rho[i] = at(masses,i)*w0
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r) => {
    const w = sphKernel3(r,h)
    rho[i]! += at(masses,j)*w
    rho[j]! += at(masses,i)*w
  })
  return rho
}

/** Value of a scalar field at arbitrary points, f(x) = Σ_j V_j f_j W(|x − x_j|, h) with V_j = m_j/ρ_j. By default the sum is
 * Shepard-normalised (divided by Σ_j V_j W), which reproduces a constant exactly and returns a convex combination of the
 * particle values, so it never overshoots them. `normalize: false` gives the raw sum, which is below the true value near
 * surfaces. A point with no particle inside 2h (or zero weight) returns `fallback`, NaN unless given: no data is not zero.
 * Uses the spatial hash, so it costs the local neighbour count per point. */
export function sphInterpolate3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  points:readonly SphVec3[],options:{normalize?:boolean,fallback?:number} = {}
):number[] {
  const n = positions.length,normalize = options.normalize!==false,fallback = options.fallback ?? NaN
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const out = new Array<number>(points.length).fill(fallback)
  if (!(h>0) || !Number.isFinite(h)) return out
  const g = buildGrid(positions,h)
  for (let m = 0;m<points.length;m++) {
    const p = points[m]
    if (!validPoint(p)) continue
    const a = Math.floor(p![0]!/g.cellSize),b = Math.floor(p![1]!/g.cellSize),c = Math.floor(p![2]!/g.cellSize)
    let sum = 0,weight = 0,seen = false
    for (let da = -1;da<=1;da++) for (let db = -1;db<=1;db++) for (let dc = -1;dc<=1;dc++) {
      const list = g.lookup(a+da,b+db,c+dc)
      if (!list) continue
      for (let k = 0;k<list.length;k++) {
        const j = list[k]!,q = positions[j]!
        const dx = p![0]!-q[0]!,dy = p![1]!-q[1]!,dz = p![2]!-q[2]!
        const w = sphKernel3(Math.sqrt(dx*dx+dy*dy+dz*dz),h)
        if (w<=0) continue
        const vol = at(masses,j)/densities[j]!*w
        sum += vol*values[j]!; weight += vol; seen = true
      }
    }
    if (!seen) continue
    if (normalize) { if (weight>0) out[m] = sum/weight } else out[m] = sum
  }
  return out
}

/** Gradient of a scalar field at the particles, ∇f_i = Σ_j V_j (f_j − f_i) ∇_iW_ij with V_j = m_j/ρ_j, units of f per metre.
 * The difference form vanishes for a constant field by construction. It is exact for linear fields only with a complete
 * symmetric neighbourhood (regular interior); near surfaces and on disordered particles it carries an O(1) relative error. */
export function sphGradient3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:readonly (readonly [number,number])[]
):[number,number,number][] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const out:[number,number,number][] = Array.from({length:n},() => [0,0,0] as [number,number,number])
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r,ex,ey,ez) => {
    const s = sphSlope3(r,h)
    if (s===0) return
    const d = values[j]!-values[i]!,gi = out[i]!,gj = out[j]!
    const ci = at(masses,j)/densities[j]!*d*s,cj = at(masses,i)/densities[i]!*d*s
    gi[0] += ci*ex; gi[1] += ci*ey; gi[2] += ci*ez
    gj[0] += cj*ex; gj[1] += cj*ey; gj[2] += cj*ez
  })
  return out
}

/** Divergence of a vector field at the particles, ∇·v_i = Σ_j V_j (v_j − v_i)·∇_iW_ij, units of v per metre. `vectors` has three components per particle. */
export function sphDivergence3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],vectors:readonly SphVec3[],h:number,
  pairs?:readonly (readonly [number,number])[]
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'vectors',vectors)
  const out = new Array<number>(n).fill(0)
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r,ex,ey,ez) => {
    const s = sphSlope3(r,h)
    if (s===0) return
    const a = vectors[i]!,b = vectors[j]!
    const d = (b[0]!-a[0]!)*ex+(b[1]!-a[1]!)*ey+(b[2]!-a[2]!)*ez
    out[i]! += at(masses,j)/densities[j]!*d*s
    out[j]! += at(masses,i)/densities[i]!*d*s
  })
  return out
}

/** Curl of a vector field at the particles, ∇×v_i = Σ_j V_j ∇_iW_ij × (v_j − v_i), units of v per metre. Rigid rotation ω × x gives 2ω on a complete neighbourhood. */
export function sphCurl3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],vectors:readonly SphVec3[],h:number,
  pairs?:readonly (readonly [number,number])[]
):[number,number,number][] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'vectors',vectors)
  const out:[number,number,number][] = Array.from({length:n},() => [0,0,0] as [number,number,number])
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r,ex,ey,ez) => {
    const s = sphSlope3(r,h)
    if (s===0) return
    const a = vectors[i]!,b = vectors[j]!
    const dx = b[0]!-a[0]!,dy = b[1]!-a[1]!,dz = b[2]!-a[2]!
    // g × Δ with g = s·e; the same cross product serves both particles of the pair.
    const cx = s*(ey*dz-ez*dy),cy = s*(ez*dx-ex*dz),cz = s*(ex*dy-ey*dx)
    const wi = at(masses,j)/densities[j]!,wj = at(masses,i)/densities[i]!,oi = out[i]!,oj = out[j]!
    oi[0] += wi*cx; oi[1] += wi*cy; oi[2] += wi*cz
    oj[0] += wj*cx; oj[1] += wj*cy; oj[2] += wj*cz
  })
  return out
}

/** Kernel smoothing of a scalar field at the particles, f̃_i = Σ_j V_j f_j W_ij / Σ_j V_j W_ij with the self term included.
 * Shepard weights are positive and sum to one, so the result stays inside [min f, max f], a constant is kept exactly, and
 * the input is not changed. It damps structure shorter than about h; it is a filter, not a conservative transport step. */
export function sphSmooth3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:readonly (readonly [number,number])[]
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const w0 = sphKernel3(0,h),sum = new Array<number>(n),weight = new Array<number>(n)
  for (let i = 0;i<n;i++) { const v = at(masses,i)/densities[i]!*w0; sum[i] = v*values[i]!; weight[i] = v }
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r) => {
    const w = sphKernel3(r,h)
    const vi = at(masses,j)/densities[j]!*w,vj = at(masses,i)/densities[i]!*w
    sum[i]! += vi*values[j]!; weight[i]! += vi
    sum[j]! += vj*values[i]!; weight[j]! += vj
  })
  return sum.map((s,i) => weight[i]!>0 ? s/weight[i]! : values[i]!)
}

/** Laplacian of a scalar field at the particles with Brookshaw's form (1985), ∇²f_i = Σ_j 2 V_j (f_i − f_j)(dW/dr)/r_ij,
 * which uses only first kernel derivatives and so stays free of the noise of a second derivative. Units of f per m². Exact for
 * a quadratic on a complete regular neighbourhood to within kernel accuracy; near surfaces it is not. */
export function sphLaplacian3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:readonly (readonly [number,number])[]
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const out = new Array<number>(n).fill(0)
  eachPair(positions,pairsOf(positions,h,pairs),(i,j,r) => {
    const s = sphSlope3(r,h)
    if (s===0) return
    const d = 2*(values[i]!-values[j]!)*s/r
    out[i]! += at(masses,j)/densities[j]!*d
    out[j]! -= at(masses,i)/densities[i]!*d
  })
  return out
}
