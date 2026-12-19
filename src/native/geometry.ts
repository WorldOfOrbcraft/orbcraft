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
// Cells chain in buckets newest first and the search keeps the last match, so which hash the buckets use does not
// change the result; this one takes the low 32 bits of each cell index (larger indices only collide more).
function snap(d:Float64Array) {
  const tol=d[0], cell=4*tol, n=(d.length-1)>>1
  let buckets=1
  while (buckets<n+1) buckets*=2
  const mask=buckets-1, heads=new Int32Array(buckets).fill(-1), next=new Int32Array(n)
  const ki=new Float64Array(n), kj=new Float64Array(n), px=new Float64Array(n), py=new Float64Array(n)
  const out=new Float64Array(n)
  const hash=(i:number,j:number)=>{
    const h=Math.imul(i|0,0x9e3779b1)^Math.imul(j|0,0x85ebca6b)
    return (h^h>>>15)&mask
  }
  let count=0
  for(let pass=0;pass<2;pass++) for(let at=0;at<n;at++) {
    const x=d[1+2*at], y=d[2+2*at]
    // No later representative can be created within tolerance of an existing one; only non-identical matches
    // need the second pass.
    if (pass===1&&px[out[at]]===x&&py[out[at]]===y) continue
    const i=cellOf(x/cell), j=cellOf(y/cell)
    let id=count
    search: for(let dx=-1;dx<=1;dx++) {
      // Beyond 2⁵³ the neighbouring indices are odd integers no cell has (or, saturated, the same cell again).
      if (dx&&!(Math.abs(i)<EXACT)) continue
      for(let dy=-1;dy<=1;dy++) {
        if (dy&&!(Math.abs(j)<EXACT)) continue
        const a=i+dx, b=j+dy
        for(let k=heads[hash(a,b)];k>=0;k=next[k]) {
          if (ki[k]===a&&kj[k]===b) {
            const ex=px[k]-x, ey=py[k]-y
            if (Math.sqrt(ex*ex+ey*ey)<=tol) id=k
          }
        }
        if (id<count) break search
      }
    }
    if (id===count) {
      const h=hash(i,j)
      next[count]=heads[h]; heads[h]=count
      ki[count]=i; kj[count]=j; px[count]=x; py[count]=y
      count++
    }
    out[at]=id
  }
  const result=new Float64Array(n+2*count)
  result.set(out); result.set(px.subarray(0,count),n); result.set(py.subarray(0,count),n+count)
  return result
}

// Crossing edge pairs per grid cell in stable order, then vertices lying on an edge of their cell.
function intersections(d:Float64Array) {
  const n=d[0], cells=d[1], eps=d[2], tol=d[3]
  const coords=4, lo=coords+4*n, hi=lo+n, starts=hi+n, items=starts+cells+1, vertices=items+d[starts+cells]
  const out:number[]=[]
  const opposite=(a:number,b:number)=>a>eps&&b< -eps||a< -eps&&b>eps
  for(let c=0;c<cells;c++) {
    const from=d[starts+c], end=d[starts+c+1]
    if (end-from<2) continue
    for(let i=from;i<end-1;i++) {
      const s=d[items+i], e=coords+4*s, a=d[e], b=d[e+1], x=d[e+2], y=d[e+3]
      const ls=d[lo+s], hs=d[hi+s]
      for(let j=i+1;j<end;j++) {
        const t=d[items+j], lt=d[lo+t], ht=d[hi+t]
        if (lt===ls||lt===hs||ht===ls||ht===hs) continue
        const f=coords+4*t, u=d[f], v=d[f+1], p=d[f+2], q=d[f+3]
        if (opposite((p-u)*(b-v)-(q-v)*(a-u),(p-u)*(y-v)-(q-v)*(x-u))&&opposite((x-a)*(v-b)-(y-b)*(u-a),(x-a)*(q-b)-(y-b)*(p-a)))
          out.push(0,s,t)
      }
    }
  }
  for(let v=0,at=vertices;at+3<=d.length;v++,at+=3) {
    const vx=d[at], vy=d[at+1], c=d[at+2]
    if (c<0) continue
    for(let j=d[starts+c],end=d[starts+c+1];j<end;j++) {
      const t=d[items+j]
      if (d[lo+t]===v||d[hi+t]===v) continue
      const e=coords+4*t, a=d[e], b=d[e+1], dx=d[e+2]-a, dy=d[e+3]-b, l=dx*dx+dy*dy
      if (Math.abs(dx*(vy-b)-dy*(vx-a))>tol*Math.sqrt(l)) continue
      const along=((vx-a)*dx+(vy-b)*dy)/l
      if (along>1e-9&&along<1-1e-9) out.push(1,v,t)
    }
  }
  return Float64Array.from(out)
}
