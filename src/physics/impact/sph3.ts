// Three-dimensional smoothed-particle (SPH) numerics: kernel, neighbour search and discrete field operators.
// SI units, no dynamics, no integrator, no React, DOM, database or game imports. Inputs are never mutated.

/** Radius of the kernel support in smoothing lengths: W(r,h) = 0 for r ≥ SPH_SUPPORT·h. */
export const SPH_SUPPORT = 2

const INV_PI = 1/Math.PI
/** Cells are a hair wider than the support, so that rounding in floor(x/cell) never separates two particles closer than 2h by two cells. */
const CELL_SLACK = 1+1e-9
/** Largest |coordinate|/cell kept in the grid; beyond it floor() cannot resolve neighbouring cells and the particle is not paired. */
const MAX_CELL_INDEX = 2**40

/** Whether a finite point can participate in the pair-search grid for this h. */
export function sphGridEligible3(p:readonly number[],h:number):boolean {
  const cell=SPH_SUPPORT*h*CELL_SLACK
  return validPoint(p) && Number.isFinite(cell) && cell>0 &&
    p.slice(0,3).every(x=>Math.abs(Math.floor(x/cell))<=MAX_CELL_INDEX)
}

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

/** Caller pairs: tuples, or a packed Int32Array [i0,j0,i1,j1,…] from `sphPairsPacked3`. */
type PairList = readonly (readonly [number,number])[]|Int32Array
/** Packed pair list: entries 2k and 2k+1 of `pk` are i and j of pair k, k < `count`. */
type Packed = {pk:Int32Array,count:number}

/** Dense cell-sorted layout (counting sort, particle indices ascending inside each cell) used when the occupied box is small enough. */
type Dense = {
  start:Int32Array,items:Int32Array,sx:Float64Array,sy:Float64Array,sz:Float64Array,
  ix:Int32Array,iy:Int32Array,iz:Int32Array,ex:number,ey:number,ez:number,ox:number,oy:number,oz:number
}

const DENSE_MAX = 1<<24

/** Counting-sort the finite particles into a dense box of cells of width `width`, padded by `pad` empty cells on every side.
 * Returns undefined when the box is too large or too sparse for the dense layout (the caller then uses the hash fallback). */
function buildDense(px:Float64Array,py:Float64Array,pz:Float64Array,ok:Uint8Array,width:number,pad:number):Dense|undefined {
  const n = px.length
  const ix = new Int32Array(n),iy = new Int32Array(n),iz = new Int32Array(n)
  const fa = new Float64Array(n),fb = new Float64Array(n),fc = new Float64Array(n)
  let x0 = Infinity,y0 = Infinity,z0 = Infinity,x1 = -Infinity,y1 = -Infinity,z1 = -Infinity,m = 0
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    const a = Math.floor(px[i]!/width),b = Math.floor(py[i]!/width),c = Math.floor(pz[i]!/width)
    fa[i] = a; fb[i] = b; fc[i] = c; m++
    if (a<x0) x0 = a; if (a>x1) x1 = a
    if (b<y0) y0 = b; if (b>y1) y1 = b
    if (c<z0) z0 = c; if (c>z1) z1 = c
  }
  if (!m) return undefined
  const ex = x1-x0+1+2*pad,ey = y1-y0+1+2*pad,ez = z1-z0+1+2*pad,cells = ex*ey*ez
  if (!(cells<=Math.min(Math.max(16*n,65536),DENSE_MAX))) return undefined
  const start = new Int32Array(cells+2),slot = new Int32Array(n)
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    const a = fa[i]!-x0+pad,b = fb[i]!-y0+pad,c = fc[i]!-z0+pad
    ix[i] = a; iy[i] = b; iz[i] = c
    const key = (a*ey+b)*ez+c
    slot[i] = key; start[key+1]++
  }
  for (let k = 0;k<cells;k++) start[k+1]! += start[k]!
  const fill = start.slice(0,cells),items = new Int32Array(m),sx = new Float64Array(m),sy = new Float64Array(m),sz = new Float64Array(m)
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    const t = fill[slot[i]!]!++
    items[t] = i; sx[t] = px[i]!; sy[t] = py[i]!; sz[t] = pz[i]!
  }
  return {start,items,sx,sy,sz,ix,iy,iz,ex,ey,ez,ox:x0-pad,oy:y0-pad,oz:z0-pad}
}

function flatten(positions:readonly SphVec3[]) {
  const n = positions.length,px = new Float64Array(n),py = new Float64Array(n),pz = new Float64Array(n),ok = new Uint8Array(n)
  for (let i = 0;i<n;i++) {
    const p = positions[i]
    if (!validPoint(p)) { px[i] = NaN; py[i] = NaN; pz[i] = NaN; continue }
    px[i] = p![0]!; py[i] = p![1]!; pz[i] = p![2]!; ok[i] = 1
  }
  return {px,py,pz,ok}
}

/** Pair search to a packed, i-then-j sorted list. Dense fine-cell stencil when the layout fits, hash fallback otherwise. */
function searchPairs(positions:readonly SphVec3[],h:number):Packed {
  if (!(h>0) || !Number.isFinite(h)) return {pk:new Int32Array(0),count:0}
  const n = positions.length,{px,py,pz,ok} = flatten(positions),limit = (SPH_SUPPORT*h)*(SPH_SUPPORT*h)
  const cell = SPH_SUPPORT*h*CELL_SLACK
  // Same eligibility as the hash grid: |coordinate|/cell within 2^40.
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    if (!(Math.abs(Math.floor(px[i]!/cell))<=MAX_CELL_INDEX && Math.abs(Math.floor(py[i]!/cell))<=MAX_CELL_INDEX && Math.abs(Math.floor(pz[i]!/cell))<=MAX_CELL_INDEX)) ok[i] = 0
  }
  // Cells of width cell/2 with a ±2 stencil cover the same 2h ball as cells of width cell with ±1, but with a smaller candidate volume.
  const g = buildDense(px,py,pz,ok,cell/2,2)
  let pk = new Int32Array(Math.max(1024,4*n)),count = 0
  let found = new Int32Array(256)
  if (g) {
    const {start,items,sx,sy,sz,ix,iy,iz,ey,ez} = g
    for (let i = 0;i<n;i++) {
      if (!ok[i]) continue
      const x = px[i]!,y = py[i]!,z = pz[i]!,a = ix[i]!,b = iy[i]!,c = iz[i]!
      let nf = 0
      for (let da = -2;da<=2;da++) for (let db = -2;db<=2;db++) {
        const row = ((a+da)*ey+(b+db))*ez+c,hi = start[row+3]!
        for (let s = start[row-2]!;s<hi;s++) {
          const j = items[s]!
          if (j<=i) continue
          const dx = x-sx[s]!,dy = y-sy[s]!,dz = z-sz[s]!
          if (dx*dx+dy*dy+dz*dz<limit) {
            if (nf===found.length) { const f = new Int32Array(nf*2); f.set(found); found = f }
            found[nf++] = j
          }
        }
      }
      if (nf>1) {
        if (nf<=48) {
          for (let u = 1;u<nf;u++) { const v = found[u]!;let w = u-1; while (w>=0 && found[w]!>v) { found[w+1] = found[w]!; w-- } found[w+1] = v }
        } else found.subarray(0,nf).sort()
      }
      if ((count+nf)*2>pk.length) { const q = new Int32Array(Math.max(pk.length*2,(count+nf)*4)); q.set(pk.subarray(0,count*2)); pk = q }
      for (let u = 0;u<nf;u++) { pk[count*2] = i; pk[count*2+1] = found[u]!; count++ }
    }
    return {pk,count}
  }
  return hashPairs(positions,h,ok)
}

/** Sparse fallback: the original coarse hash grid (cell 2h, ±1 stencil). */
function hashPairs(positions:readonly SphVec3[],h:number,_ok:Uint8Array):Packed {
  const g = buildGrid(positions,h),n = positions.length,limit = (SPH_SUPPORT*h)*(SPH_SUPPORT*h)
  const found:number[] = []
  let pk = new Int32Array(Math.max(1024,4*n)),count = 0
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
    if ((count+found.length)*2>pk.length) { const q = new Int32Array(Math.max(pk.length*2,(count+found.length)*4)); q.set(pk.subarray(0,count*2)); pk = q }
    for (const j of found) { pk[count*2] = i; pk[count*2+1] = j; count++ }
  }
  return {pk,count}
}

/** Same pairs as `sphPairs3`, in the same i-then-j order, as one packed Int32Array [i0,j0,i1,j1,…] without per-pair allocations.
 * The field operators accept it in place of tuple pairs. */
export function sphPairsPacked3(positions:readonly (readonly number[])[],h:number):Int32Array {
  const {pk,count} = searchPairs(positions,h)
  return pk.slice(0,2*count)
}

/** Exact packed pair queries over consecutive snapshots at fixed h. Keep one search per particle stream.
 * The same index must refer to the same position or a nearby position for reuse. Large moves, validity changes,
 * or length changes rebuild automatically. Every query returns an independent, lexicographically ordered array. */
export function createSphPairSearch3(h:number): (positions:readonly SphVec3[])=>Int32Array {
  const cell = SPH_SUPPORT*h*CELL_SLACK, limit = (SPH_SUPPORT*h)*(SPH_SUPPORT*h)
  // Relative travel is bounded by 2*sqrt(3)*drift < 0.11h.
  const drift = h/32, guardH = h*1.055, inside = (h*1.89)*(h*1.89)
  const edge = cell*(MAX_CELL_INDEX-1)
  // Leave ample rounding margin for the distance bounds, including at the extremes of binary64.
  if (!(h>0 && inside>=2**-1022 && Number.isFinite((SPH_SUPPORT*guardH)**2))) {
    return positions => sphPairsPacked3(positions,h)
  }
  let cache:{origin:ReturnType<typeof flatten>,initial:Int32Array,boundary:Int32Array,changed:Int32Array}|undefined
  let current:ReturnType<typeof flatten>|undefined

  return positions => {
    const n = positions.length
    if (!current || current.px.length!==n) {
      current = {px:new Float64Array(n),py:new Float64Array(n),pz:new Float64Array(n),ok:new Uint8Array(n)}
    }
    const {px,py,pz,ok} = current
    const origin = cache?.origin
    let reuse = origin?.px.length===n
    let same = reuse
    for (let i = 0;i<n;i++) {
      const p = positions[i]
      if (!validPoint(p)) {
        if (origin?.ok[i]) reuse = false
        ok[i] = 0
        continue
      }
      const x = p![0]!,y = p![1]!,z = p![2]!
      // Inside this box eligibility is stable for both grids. Near the eligibility boundary retain the legacy search.
      if (Math.abs(x)>=edge || Math.abs(y)>=edge || Math.abs(z)>=edge) {
        cache = undefined
        return sphPairsPacked3(positions,h)
      }
      if (reuse) {
        const dx = Math.abs(x-origin!.px[i]!),dy = Math.abs(y-origin!.py[i]!),dz = Math.abs(z-origin!.pz[i]!)
        if (!origin!.ok[i] || dx>drift || dy>drift || dz>drift) reuse = false
        if (dx || dy || dz) same = false
      }
      px[i] = x; py[i] = y; pz[i] = z; ok[i] = 1
    }
    if (!reuse) {
      const {pk,count} = searchPairs(positions,guardH)
      // The signed boundary markers encode offsets into a two-index-per-pair array.
      if (count>0x3fffffff) { cache = undefined; return sphPairsPacked3(positions,h) }
      const outer = new Int32Array(3*count)
      let size = 0, nb = 0
      for (let k = 0;k<count;k++) {
        const i = pk[2*k]!,j = pk[2*k+1]!
        const dx = px[i]!-px[j]!,dy = py[i]!-py[j]!,dz = pz[i]!-pz[j]!
        const d2 = dx*dx+dy*dy+dz*dz
        if (d2>=inside) {
          outer[nb++] = i; outer[nb++] = j; outer[nb++] = d2<limit ? ~size : size
        }
        if (d2<limit) { pk[size++] = i; pk[size++] = j }
      }
      const initial = pk.slice(0,size)
      cache = {
        origin:{px:px.slice(),py:py.slice(),pz:pz.slice(),ok:ok.slice()},
        initial,boundary:outer.slice(0,nb),changed:new Int32Array(nb/3),
      }
      return initial.slice()
    }
    const {initial,boundary,changed} = cache!
    if (same) return initial.slice()
    let size = initial.length, changes = 0
    for (let k = 0;k<boundary.length;k+=3) {
      const i = boundary[k]!,j = boundary[k+1]!,wasInside = boundary[k+2]!<0
      const dx = px[i]!-px[j]!,dy = py[i]!-py[j]!,dz = pz[i]!-pz[j]!
      if ((dx*dx+dy*dy+dz*dz<limit)!==wasInside) {
        changed[changes++] = k
        size += wasInside ? -2 : 2
      }
    }
    if (!changes) return initial.slice()
    const out = new Int32Array(size)
    let offset = 0, copied = 0
    for (let t = 0;t<changes;t++) {
      const k = changed[t]!,mark = boundary[k+2]!,end = mark<0 ? ~mark : mark
      if (end-copied>=32) {
        out.set(initial.subarray(copied,end),offset)
        offset += end-copied; copied = end
      } else while (copied<end) out[offset++] = initial[copied++]!
      if (mark<0) copied += 2
      else { out[offset++] = boundary[k]!; out[offset++] = boundary[k+1]! }
    }
    out.set(initial.subarray(copied),offset)
    return out
  }
}

/** All unordered particle pairs [i,j], i < j, whose centres are closer than 2h (r < 2h strictly, tested as r² < (2h)²),
 * found with a uniform spatial grid, so cost grows with particle count and local neighbour count rather than N².
 * Pairs are sorted by i then j, so the output is deterministic and independent of hash iteration order. Coincident particles pair.
 * Entries with fewer than three components, non-finite components or |x|/(2h) above 2^40 never pair. An h that is not
 * finite and positive returns []. Positions are read only. */
export function sphPairs3(positions:readonly (readonly number[])[],h:number):[number,number][] {
  const {pk,count} = searchPairs(positions,h),out = new Array<[number,number]>(count)
  for (let k = 0;k<count;k++) out[k] = [pk[2*k]!,pk[2*k+1]!]
  return out
}

function check(n:number,name:string,v:{length:number}|number) {
  if (typeof v!=='number' && v.length!==n) throw new RangeError(`${name} has ${v.length} entries for ${n} particles`)
}

function f64(v:readonly number[]|number,n:number) {
  if (typeof v==='number') return new Float64Array(n).fill(v)
  const out = new Float64Array(n)
  for (let i = 0;i<n;i++) out[i] = v[i]!
  return out
}

/** Pairs to use: the caller's (validated and packed), or a fresh search. Callers' pairs may be stale; contributions beyond 2h vanish in the kernel. */
function pairsOf(positions:readonly SphVec3[],h:number,pairs?:PairList):Packed {
  if (!pairs) return searchPairs(positions,h)
  const n = positions.length
  if (pairs instanceof Int32Array) {
    let ok = pairs.length%2===0
    for (let t = 0;ok && t<pairs.length;t++) { const v = pairs[t]!;if (v<0 || v>=n) ok = false }
    if (ok) {
      for (let t = 0;t<pairs.length;t+=2) if (pairs[t]===pairs[t+1]) { ok = false;break }
      if (ok) return {pk:pairs,count:pairs.length/2}
    }
    const q = new Int32Array(pairs.length);let c = 0
    for (let t = 0;t+1<pairs.length;t+=2) { const i = pairs[t]!,j = pairs[t+1]!;if (i>=0 && j>=0 && i<n && j<n && i!==j) { q[2*c] = i; q[2*c+1] = j; c++ } }
    return {pk:q,count:c}
  }
  const pk = new Int32Array(pairs.length*2);let count = 0
  for (let k = 0;k<pairs.length;k++) {
    const pr = pairs[k]!,i = pr[0],j = pr[1]
    if (!(Number.isInteger(i) && Number.isInteger(j) && i>=0 && j>=0 && i<n && j<n && i!==j)) continue
    pk[count*2] = i; pk[count*2+1] = j; count++
  }
  return {pk,count}
}

/** Hoisted kernel constants; an invalid h behaves as the zero kernel (h → ∞ makes q = 0 and the amplitude 0). */
function kernelOf(h:number) {
  const ok = h>0 && Number.isFinite(h)
  return {h:ok ? h : Infinity,sw:ok ? INV_PI/(h*h*h) : 0,ss:ok ? INV_PI/(h*h*h*h) : 0}
}

// Both mirror sphKernel3 / sphSlope3 expression for expression (r > 0 here), so results are bit-identical.
function wOf(q:number,s:number) {
  if (q>=2) return 0
  if (q<1) return s*(1-1.5*q*q+.75*q*q*q)
  const t = 2-q
  return s*.25*t*t*t
}
function dOf(q:number,s:number) {
  if (q>=2) return 0
  return q<1 ? s*(-3*q+2.25*q*q) : s*-.75*(2-q)*(2-q)
}

/** Summation density ρ_i = Σ_j m_j W(r_ij, h), self term m_i W(0, h) included, kg/m³. `masses` is one value or one per particle.
 * Near a free surface the sum misses the absent neighbours, so ρ falls below the bulk value there (kernel deficiency). */
export function sphDensity3(positions:readonly SphVec3[],masses:readonly number[]|number,h:number,pairs?:PairList):number[] {
  const n = positions.length
  check(n,'masses',masses)
  const w0 = sphKernel3(0,h),{px,py,pz} = flatten(positions),m = f64(masses,n),rho = new Float64Array(n),kn = kernelOf(h)
  for (let i = 0;i<n;i++) rho[i] = m[i]!*w0
  const {pk,count} = pairsOf(positions,h,pairs),hh = kn.h,sw = kn.sw
  for (let k = 0;k<count;k++) {
    const i = pk[2*k]!,j = pk[2*k+1]!
    const dx = px[i]!-px[j]!,dy = py[i]!-py[j]!,dz = pz[i]!-pz[j]!
    const r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) continue
    const w = wOf(r/hh,sw)
    rho[i]! += m[j]!*w
    rho[j]! += m[i]!*w
  }
  return Array.from(rho)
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
  const cell = SPH_SUPPORT*h*CELL_SLACK,{px,py,pz,ok} = flatten(positions)
  for (let i = 0;i<n;i++) {
    if (!ok[i]) continue
    if (!(Math.abs(Math.floor(px[i]!/cell))<=MAX_CELL_INDEX && Math.abs(Math.floor(py[i]!/cell))<=MAX_CELL_INDEX && Math.abs(Math.floor(pz[i]!/cell))<=MAX_CELL_INDEX)) ok[i] = 0
  }
  const m = f64(masses,n),d = f64(densities,n),v = f64(values,n),kn = kernelOf(h),sw = kn.sw
  const g = buildDense(px,py,pz,ok,cell,1)
  if (!g) return interpolateHash(positions,m,d,v,h,points,normalize,out)
  const {start,items,sx,sy,sz,ex,ey,ez} = g
  for (let t = 0;t<points.length;t++) {
    const p = points[t]
    if (!validPoint(p)) continue
    const x = p![0]!,y = p![1]!,z = p![2]!
    const a = Math.floor(x/cell)-g.ox,b = Math.floor(y/cell)-g.oy,c = Math.floor(z/cell)-g.oz
    let sum = 0,weight = 0,seen = false
    for (let da = -1;da<=1;da++) {
      const ia = a+da
      if (ia<0 || ia>=ex) continue
      for (let db = -1;db<=1;db++) {
        const ib = b+db
        if (ib<0 || ib>=ey) continue
        for (let dc = -1;dc<=1;dc++) {
          const ic = c+dc
          if (ic<0 || ic>=ez) continue
          const key = (ia*ey+ib)*ez+ic,hi = start[key+1]!
          for (let s = start[key]!;s<hi;s++) {
            const dx = x-sx[s]!,dy = y-sy[s]!,dz = z-sz[s]!
            const w = wOf(Math.sqrt(dx*dx+dy*dy+dz*dz)/h,sw)
            if (w<=0) continue
            const j = items[s]!,vol = m[j]!/d[j]!*w
            sum += vol*v[j]!; weight += vol; seen = true
          }
        }
      }
    }
    if (!seen) continue
    if (normalize) { if (weight>0) out[t] = sum/weight } else out[t] = sum
  }
  return out
}

function interpolateHash(
  positions:readonly SphVec3[],m:Float64Array,d:Float64Array,v:Float64Array,h:number,points:readonly SphVec3[],normalize:boolean,out:number[]
):number[] {
  const g = buildGrid(positions,h)
  for (let t = 0;t<points.length;t++) {
    const p = points[t]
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
        const vol = m[j]!/d[j]!*w
        sum += vol*v[j]!; weight += vol; seen = true
      }
    }
    if (!seen) continue
    if (normalize) { if (weight>0) out[t] = sum/weight } else out[t] = sum
  }
  return out
}

/** Pair kernel loop shared by the vector and scalar operators: unit vector from j to i and slope, skipping invalid and coincident pairs. */
function slopeLoop(n:number,positions:readonly SphVec3[],h:number,pairs:PairList|undefined,visit:(i:number,j:number,r:number,ex:number,ey:number,ez:number,s:number)=>void) {
  const {px,py,pz} = flatten(positions),kn = kernelOf(h),{pk,count} = pairsOf(positions,h,pairs),hh = kn.h,ss = kn.ss
  for (let k = 0;k<count;k++) {
    const i = pk[2*k]!,j = pk[2*k+1]!
    const dx = px[i]!-px[j]!,dy = py[i]!-py[j]!,dz = pz[i]!-pz[j]!
    const r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) continue
    const s = dOf(r/hh,ss)
    if (s===0) continue
    visit(i,j,r,dx/r,dy/r,dz/r,s)
  }
}

function volumes(masses:readonly number[]|number,densities:readonly number[],n:number) {
  const m = f64(masses,n),d = f64(densities,n),vol = new Float64Array(n)
  for (let i = 0;i<n;i++) vol[i] = m[i]!/d[i]!
  return vol
}

function triples(a:Float64Array,n:number) {
  const out = new Array<[number,number,number]>(n)
  for (let i = 0;i<n;i++) out[i] = [a[3*i]!,a[3*i+1]!,a[3*i+2]!]
  return out
}

/** Gradient of a scalar field at the particles, ∇f_i = Σ_j V_j (f_j − f_i) ∇_iW_ij with V_j = m_j/ρ_j, units of f per metre.
 * The difference form vanishes for a constant field by construction. It is exact for linear fields only with a complete
 * symmetric neighbourhood (regular interior); near surfaces and on disordered particles it carries an O(1) relative error. */
export function sphGradient3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:PairList
):[number,number,number][] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const vol = volumes(masses,densities,n),f = f64(values,n),out = new Float64Array(3*n)
  slopeLoop(n,positions,h,pairs,(i,j,_r,ex,ey,ez,s) => {
    const d = f[j]!-f[i]!,ci = vol[j]!*d*s,cj = vol[i]!*d*s
    out[3*i]! += ci*ex; out[3*i+1]! += ci*ey; out[3*i+2]! += ci*ez
    out[3*j]! += cj*ex; out[3*j+1]! += cj*ey; out[3*j+2]! += cj*ez
  })
  return triples(out,n)
}

/** Divergence of a vector field at the particles, ∇·v_i = Σ_j V_j (v_j − v_i)·∇_iW_ij, units of v per metre. `vectors` has three components per particle. */
export function sphDivergence3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],vectors:readonly SphVec3[],h:number,
  pairs?:PairList
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'vectors',vectors)
  const vol = volumes(masses,densities,n),v = flatVec(vectors,n),out = new Float64Array(n)
  slopeLoop(n,positions,h,pairs,(i,j,_r,ex,ey,ez,s) => {
    const d = (v[3*j]!-v[3*i]!)*ex+(v[3*j+1]!-v[3*i+1]!)*ey+(v[3*j+2]!-v[3*i+2]!)*ez
    out[i]! += vol[j]!*d*s
    out[j]! += vol[i]!*d*s
  })
  return Array.from(out)
}

function flatVec(vectors:readonly SphVec3[],n:number) {
  const out = new Float64Array(3*n)
  for (let i = 0;i<n;i++) { const a = vectors[i]!;out[3*i] = a[0]!; out[3*i+1] = a[1]!; out[3*i+2] = a[2]! }
  return out
}

/** Curl of a vector field at the particles, ∇×v_i = Σ_j V_j ∇_iW_ij × (v_j − v_i), units of v per metre. Rigid rotation ω × x gives 2ω on a complete neighbourhood. */
export function sphCurl3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],vectors:readonly SphVec3[],h:number,
  pairs?:PairList
):[number,number,number][] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'vectors',vectors)
  const vol = volumes(masses,densities,n),v = flatVec(vectors,n),out = new Float64Array(3*n)
  slopeLoop(n,positions,h,pairs,(i,j,_r,ex,ey,ez,s) => {
    const dx = v[3*j]!-v[3*i]!,dy = v[3*j+1]!-v[3*i+1]!,dz = v[3*j+2]!-v[3*i+2]!
    // g × Δ with g = s·e; the same cross product serves both particles of the pair.
    const cx = s*(ey*dz-ez*dy),cy = s*(ez*dx-ex*dz),cz = s*(ex*dy-ey*dx)
    const wi = vol[j]!,wj = vol[i]!
    out[3*i]! += wi*cx; out[3*i+1]! += wi*cy; out[3*i+2]! += wi*cz
    out[3*j]! += wj*cx; out[3*j+1]! += wj*cy; out[3*j+2]! += wj*cz
  })
  return triples(out,n)
}

/** Kernel smoothing of a scalar field at the particles, f̃_i = Σ_j V_j f_j W_ij / Σ_j V_j W_ij with the self term included.
 * Shepard weights are positive and sum to one, so the result stays inside [min f, max f], a constant is kept exactly, and
 * the input is not changed. It damps structure shorter than about h; it is a filter, not a conservative transport step. */
export function sphSmooth3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:PairList
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const w0 = sphKernel3(0,h),vol = volumes(masses,densities,n),f = f64(values,n),sum = new Float64Array(n),weight = new Float64Array(n)
  for (let i = 0;i<n;i++) { const t = vol[i]!*w0; sum[i] = t*f[i]!; weight[i] = t }
  const {px,py,pz} = flatten(positions),kn = kernelOf(h),{pk,count} = pairsOf(positions,h,pairs),hh = kn.h,sw = kn.sw
  for (let k = 0;k<count;k++) {
    const i = pk[2*k]!,j = pk[2*k+1]!
    const dx = px[i]!-px[j]!,dy = py[i]!-py[j]!,dz = pz[i]!-pz[j]!
    const r = Math.sqrt(dx*dx+dy*dy+dz*dz)
    if (!(r>0)) continue
    const w = wOf(r/hh,sw),vi = vol[j]!*w,vj = vol[i]!*w
    sum[i]! += vi*f[j]!; weight[i]! += vi
    sum[j]! += vj*f[i]!; weight[j]! += vj
  }
  const out = new Array<number>(n)
  for (let i = 0;i<n;i++) out[i] = weight[i]!>0 ? sum[i]!/weight[i]! : f[i]!
  return out
}

/** Laplacian of a scalar field at the particles with Brookshaw's form (1985), ∇²f_i = Σ_j 2 V_j (f_i − f_j)(dW/dr)/r_ij,
 * which uses only first kernel derivatives and so stays free of the noise of a second derivative. Units of f per m². Exact for
 * a quadratic on a complete regular neighbourhood to within kernel accuracy; near surfaces it is not. */
export function sphLaplacian3(
  positions:readonly SphVec3[],masses:readonly number[]|number,densities:readonly number[],values:readonly number[],h:number,
  pairs?:PairList
):number[] {
  const n = positions.length
  check(n,'masses',masses); check(n,'densities',densities); check(n,'values',values)
  const vol = volumes(masses,densities,n),f = f64(values,n),out = new Float64Array(n)
  slopeLoop(n,positions,h,pairs,(i,j,r,_ex,_ey,_ez,s) => {
    const d = 2*(f[i]!-f[j]!)*s/r
    out[i]! += vol[j]!*d
    out[j]! -= vol[i]!*d
  })
  return Array.from(out)
}
