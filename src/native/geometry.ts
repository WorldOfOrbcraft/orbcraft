// native/compute/geometry.rs ported to TypeScript (0.41): vertex snapping (op 0) and edge intersections (op 1) for
// region topology, so `topologyCheck`, `checkRegionTopology` and `snapRegionLayer` no longer carry the kernel. The
// call keeps the kernel's shape (one flat input filled by the caller, one flat output) and its order of work, so the
// output is the kernel's; tests/unit/native-ports-0410 compares them. The crate stays the reference.

/** Run op 0 or 1 on `length` doubles written by `fill`. */
export function geometryKernel(op:number,length:number,fill:(data:Float64Array)=>void):Float64Array {
  if (!Number.isSafeInteger(length)||length<0||length>0x0fffffff) throw new RangeError('Invalid kernel input length')
  const data=new Float64Array(length)
  fill(data)
  return op===0?snap(data):intersections(data)
}

const EXACT=2**53, I64=2**63
/** The cell of a coordinate as the kernel's `floor() as i64`: NaN 0, saturated at ±2⁶³ (kept as the double ±2⁶³). */
function cellOf(v:number) {
  const q=Math.floor(v)
  return q!==q?0:q>=I64?I64:q<=-I64?-I64:q
}

// Representatives: the earliest point of the first neighbouring cell (in the kernel's order) within tolerance.
// The kernel chains its buckets newest first and keeps the last match, i.e. the oldest representative of the cell
// that matches. 0.42: cells are kept here as lists in creation order, so the search stops at the first match, and a
// neighbouring cell is visited only when it can hold a match (below). Which hash the cells use does not change the
// result; this one takes the low 32 bits of each cell index (larger indices only collide more) and keeps neighbouring
// cells of a column in neighbouring buckets, which a ring's points visit in turn.
//
// Skipped neighbours. A point whose quotient x / cell is i + f (i = floor) is more than 0.299 cells from any point
// of cell i − 1 when f ≥ 0.3, and from any point of cell i + 1 when f ≤ 0.7, as long as |x / cell| < 2⁴⁰ (the
// quotients are then within 2⁻¹³ of the exact ones). With cell = 4 · tolerance that is 1.19 tolerances; the
// rounded differences, squares and root stay above the tolerance as long as squares of about the tolerance do not
// underflow (tolerance ≥ 2⁻⁴⁸⁰), so the kernel finds no match there either. Other points visit all nine cells.
//
// A point equal to a representative takes it: an older representative within tolerance of the point would have
// been within tolerance of that one, which then would not exist, and later ones are never within tolerance of it.
// So the point's own cell is looked up first and searched for an equal point (tolerance ≥ 0 is implied above).
const FAST=2**32
// Like the kernel's instance memory, the arrays stay for the next call while they take at most 32 MiB.
type Scratch={heads:Int32Array; px:Float64Array; py:Float64Array; after:Int32Array; ci:Float64Array; cj:Float64Array; last:Int32Array; chain:Int32Array; out:Int32Array}
let kept:Scratch|undefined
function scratch(buckets:number,cap:number,n:number):Scratch {
  if (kept&&kept.heads.length>=buckets&&kept.px.length>=cap&&kept.out.length>=n) return kept
  const s={heads:new Int32Array(buckets),px:new Float64Array(cap),py:new Float64Array(cap),after:new Int32Array(cap),ci:new Float64Array(cap),
    cj:new Float64Array(cap),last:new Int32Array(cap),chain:new Int32Array(cap),out:new Int32Array(n)}
  if (4*buckets+48*cap+4*n<=1<<25) kept=s
  return s
}
function snap(d:Float64Array) {
  const tol=d[0], cell=4*tol, n=(d.length-1)>>1, fast=tol>=2**-480&&cell<Infinity
  // A point with a NaN coordinate never matches, so it makes a representative in both passes.
  let cap=n
  for(let k=1;k<d.length-1;k+=2) if (d[k]!==d[k]||d[k+1]!==d[k+1]) cap++
  let buckets=1
  while (buckets<cap+1) buckets*=2
  // Representatives: point and the next one of their cell. A cell is named by its first representative, which
  // holds the cell's key, its last representative and the next cell of the bucket. Everything but the bucket heads
  // is written before it is read.
  const {heads,px,py,after,ci,cj,last,chain,out}=scratch(buckets,cap,n), mask=buckets-1
  heads.fill(-1,0,buckets)
  let count=0
  for(let pass=0;pass<2;pass++) for(let at=0;at<n;at++) {
    const x=d[1+2*at], y=d[2+2*at]
    // No later representative can be created within tolerance of an existing one; only non-identical matches
    // need the second pass.
    if (pass===1) {const r=out[at]; if (px[r]===x&&py[r]===y) continue}
    const qx=x/cell, qy=y/cell
    let i:number, j:number, x0=-1, x1=1, y0=-1, y1=1
    if (fast&&qx<FAST&&qx>-FAST&&qy<FAST&&qy>-FAST) {
      i=Math.floor(qx); j=Math.floor(qy)
      const fx=qx-i, fy=qy-j
      if (fx>=.2501) x0=0
      if (fx<=.7499) x1=0
      if (fy>=.2501) y0=0
      if (fy<=.7499) y1=0
    } else {
      i=cellOf(qx); j=cellOf(qy)
      // Beyond 2⁵³ the neighbouring indices are odd integers no cell has (or, saturated, the same cell again).
      if (!(Math.abs(i)<EXACT)) x0=x1=0
      if (!(Math.abs(j)<EXACT)) y0=y1=0
    }
    let id=-1
    // Offsets, not indices: past 2⁵³ an index plus one is the index again.
    search: for(let dx=x0;dx<=x1;dx++) for(let dy=y0;dy<=y1;dy++) {
      const a=i+dx, b=j+dy
      let h=Math.imul(a|0,1031)+(b|0)
      h=(h^h>>>16)&mask
      let c=heads[h]
      while (c>=0&&(ci[c]!==a||cj[c]!==b)) c=chain[c]
      for(let k=c;k>=0;k=after[k]) {
        const ex=px[k]-x, ey=py[k]-y
        if (Math.sqrt(ex*ex+ey*ey)<=tol) {id=k; break search}
      }
    }
    if (id<0) {
      id=count++
      px[id]=x; py[id]=y; after[id]=-1
      let h=Math.imul(i|0,1031)+(j|0)
      h=(h^h>>>16)&mask
      let c=heads[h]
      while (c>=0&&(ci[c]!==i||cj[c]!==j)) c=chain[c]
      if (c<0) {ci[id]=i; cj[id]=j; last[id]=id; chain[id]=heads[h]; heads[h]=id}
      else {after[last[c]]=id; last[c]=id}
    }
    out[at]=id
  }
  const result=new Float64Array(n+2*count)
  result.set(out.subarray(0,n)); result.set(px.subarray(0,count),n); result.set(py.subarray(0,count),n+count)
  return result
}

// Crossing edge pairs per grid cell in stable order, then vertices lying on an edge of their cell.
function intersections(d:Float64Array) {
  const n=d[0], cells=d[1], lo=4+4*n, hi=lo+n, starts=hi+n, items=starts+cells+1, vertices=items+d[starts+cells]
  return segmentHits({coords:d.subarray(4,lo), lo:d.subarray(lo,hi), hi:d.subarray(hi,starts), starts:d.subarray(starts,items),
    items:d.subarray(items,vertices), cells, eps:d[2], tolerance:d[3]}, d.subarray(vertices))
}

/** The segments of a grid for `segmentHits`: `coords` x0, y0, x1, y1 per segment, its end vertices `lo` and `hi`, and
 * per cell the segments `items[starts[c]] … items[starts[c + 1] − 1]`. */
export interface SegmentCells {
  coords: Float64Array
  lo: ArrayLike<number>
  hi: ArrayLike<number>
  starts: ArrayLike<number>
  items: ArrayLike<number>
  cells: number
  /** Crossing test margin, and the distance within which a vertex lies on a segment. */
  eps: number
  tolerance: number
}

/**
 * Op 1 of the geometry kernel on its parts (0.42), so a caller with typed arrays at hand does not copy them into
 * one input first: crossing pairs (0, s, t), then (1, v, t) for each vertex v (x, y and its cell, or a negative
 * cell to skip it, per triple of `vertices`) inside segment t of its cell but not an end of it. The kernel's
 * order and arithmetic; the differences both tests of a pair share are taken once.
 */
export function segmentHits(grid:SegmentCells, vertices:ArrayLike<number>):Float64Array {
  const {coords:C, lo:L, hi:H, starts:S, items:I, cells, eps, tolerance:tol}=grid
  let out=new Float64Array(96), size=0
  const push=(kind:number,s:number,t:number)=>{
    if (size+3>out.length) {const grown=new Float64Array(out.length*2); grown.set(out); out=grown}
    out[size]=kind; out[size+1]=s; out[size+2]=t; size+=3
  }
  const neps=-eps
  for(let c=0;c<cells;c++) {
    const from=S[c], end=S[c+1]
    if (end-from<2) continue
    for(let i=from;i<end-1;i++) {
      const s=I[i], e=4*s, a=C[e], b=C[e+1], x=C[e+2], y=C[e+3], xa=x-a, yb=y-b
      const ls=L[s], hs=H[s]
      for(let j=i+1;j<end;j++) {
        const t=I[j], lt=L[t], ht=H[t]
        if (lt===ls||lt===hs||ht===ls||ht===hs) continue
        const f=4*t, u=C[f], v=C[f+1], p=C[f+2], q=C[f+3], pu=p-u, qv=q-v
        const o1=pu*(b-v)-qv*(a-u), o2=pu*(y-v)-qv*(x-u)
        if (!(o1>eps&&o2<neps||o1<neps&&o2>eps)) continue
        const o3=xa*(v-b)-yb*(u-a), o4=xa*(q-b)-yb*(p-a)
        if (o3>eps&&o4<neps||o3<neps&&o4>eps) push(0,s,t)
      }
    }
  }
  for(let v=0,at=0;at+3<=vertices.length;v++,at+=3) {
    const vx=vertices[at], vy=vertices[at+1], c=vertices[at+2]
    if (c<0) continue
    for(let j=S[c],end=S[c+1];j<end;j++) {
      const t=I[j]
      if (L[t]===v||H[t]===v) continue
      const e=4*t, a=C[e], b=C[e+1], dx=C[e+2]-a, dy=C[e+3]-b, l=dx*dx+dy*dy
      if (Math.abs(dx*(vy-b)-dy*(vx-a))>tol*Math.sqrt(l)) continue
      const along=((vx-a)*dx+(vy-b)*dy)/l
      if (along>1e-9&&along<1-1e-9) push(1,v,t)
    }
  }
  return out.slice(0,size)
}
