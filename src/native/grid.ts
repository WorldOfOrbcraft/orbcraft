import {DX,DY,stepM,type SphereGridGeometry} from '../core/sphereGrid'
import {atan2,hypot} from './libm'
import {DEG as DEGREES} from '../core/angles'

// The spherical raster passes of native/compute/grid.rs, ported to TypeScript (0.41) so `analyzeDrainage` and the
// other hydrology functions no longer carry the 24 kB kernel. Every operation runs in the kernel's order with its
// arithmetic (atan2 and hypot are its libm's), so the results are the kernel's bits; tests/unit/native-ports-0410
// compares them on random grids. The crate stays the reference. Row stride includes the optional duplicate seam.

const ANGLE=[90,45,0,315,270,225,180,135]

/** Run one pass (op as numbered in grid.rs) on the grid; an empty result means a cycle or an invalid receiver. */
export function gridKernel(op:number,g:SphereGridGeometry,...arrays:ArrayLike<number>[]):Float64Array {
  const {width:w,height:h,columns:c,wrap}=g
  const n=w*h
  if (!Number.isInteger(w)||!Number.isInteger(h)||!Number.isInteger(c)||c<1||c>w||h<1||
      arrays.some((a,i)=>a.length!==((op===0&&i===0)||(op===6&&i===2)?1:n))) throw new RangeError('Invalid spherical field')
  // The neighbour in direction d, or -1 off the grid.
  const next=(i:number,d:number)=>{
    const y=(i/w|0)+DY[d]
    if (y<0||y>=h) return -1
    let x=i%w+DX[d]
    if (wrap) x=(x%c+c)%c
    return x<0||x>=c?-1:y*w+x
  }
  // All eight at once, for the passes that visit every direction of a node.
  const around=(i:number,nb:Int32Array)=>{
    const y=i/w|0, x=i-y*w
    for(let d=0;d<8;d++) {
      const yy=y+DY[d]
      let xx=x+DX[d]
      if (wrap) xx=xx<0?xx+c:xx>=c?xx-c:xx
      nb[d]=yy<0||yy>=h||xx<0||xx>=c?-1:yy*w+xx
    }
  }
  const dist=new Float64Array(op===1||op===2||op===6?h*8:0)
  for(let y=0;y<dist.length/8;y++) for(let d=0;d<8;d++) dist[y*8+d]=stepM(g,y,d)
  const step=(i:number,d:number)=>dist[(i/w|0)*8+d]
  const result=op===0?flood(arrays,n,w,c,h,around):op===1?d8(arrays[0],arrays[1],n,w,c,h,around,dist)
    :op===2?nearest(arrays[0],w,c,h,next,step):op===6?dInfinity(arrays[0],arrays[1],arrays[2][0],n,w,c,h,next,step)
    :order(op,arrays,n,w,c,h)
  if (!result.length) throw Error('Flow directions contain a cycle or invalid receiver')
  return result
}

type Next=(i:number,d:number)=>number
type Around=(i:number,nb:Int32Array)=>void
type Step=(i:number,d:number)=>number

// Priority flood: the open set orders by elevation (−0 as +0, NaN above +∞), then by insertion; flats drain through a FIFO.
// (key, serial) is a total order, so this binary heap pops the kernel's sequence. Every node enters it at most once.
const before=(ka:number,sa:number,kb:number,sb:number)=>ka<kb||(ka===kb?sa<sb:ka!==ka?kb!==kb&&sa<sb:kb!==kb)
function flood(arrays:ArrayLike<number>[],n:number,w:number,c:number,h:number,around:Around) {
  const inc=arrays[0][0], source=arrays[1], seed=arrays[2]
  const out=new Float64Array(2*n)
  out.set(source); out.set(source,n)
  const level=out.subarray(0,n), route=out.subarray(n)
  const closed=new Uint8Array(n), nb=new Int32Array(8)
  for(let i=0;i<n;i++) closed[i]=+(seed[i]!==0)
  const pit=new Int32Array(n), nodeOf=new Int32Array(n), key=new Float64Array(n), ser=new Int32Array(n)
  let pitHead=0, pitTail=0, serial=0, size=0
  const push=(i:number,z:number)=>{
    const s=serial++
    nodeOf[s]=i
    let at=size++
    while (at>0) {
      const up=(at-1)>>1
      if (!before(z,s,key[up],ser[up])) break
      key[at]=key[up]; ser[at]=ser[up]; at=up
    }
    key[at]=z; ser[at]=s
  }
  const pop=()=>{
    const node=nodeOf[ser[0]]
    if (--size) {
      const z=key[size], s=ser[size]
      let at=0
      for(;;) {
        let m=2*at+1
        if (m>=size) break
        if (m+1<size&&before(key[m+1],ser[m+1],key[m],ser[m])) m++
        if (!before(key[m],ser[m],z,s)) break
        key[at]=key[m]; ser[at]=ser[m]; at=m
      }
      key[at]=z; ser[at]=s
    }
    return node
  }
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const i=y*w+x
    if (!closed[i]) continue
    around(i,nb)
    for(let d=0;d<8;d++) {
      const j=nb[d]
      if (j>=0&&!closed[j]) {push(i,route[i]); break}
    }
  }
  for(;;) {
    let i:number
    if (pitHead<pitTail) i=pit[pitHead++]
    else if (size) i=pop()
    else break
    around(i,nb)
    for(let d=0;d<8;d++) {
      const j=nb[d]
      if (j<0||closed[j]) continue
      closed[j]=1
      // f64::max as the kernel compiles it: the other operand where one is NaN, level[i] when equal (signed zeros).
      const a=source[j], b=level[i]
      level[j]=a>b||b!==b?a:b
      if (a<=route[i]) {route[j]=route[i]+inc; pit[pitTail++]=j}
      else push(j,a)
    }
  }
  return out
}

// D8 steepest descent; -1 where nothing is lower or the node is an outlet.
function d8(z:ArrayLike<number>,outlet:ArrayLike<number>,n:number,w:number,c:number,h:number,around:Around,dist:Float64Array) {
  const out=new Float64Array(n).fill(-1), nb=new Int32Array(8)
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const i=y*w+x
    if (outlet[i]!==0) continue
    let best=0
    const row=y*8
    around(i,nb)
    for(let d=0;d<8;d++) {
      const j=nb[d]
      if (j<0) continue
      const slope=(z[i]-z[j])/dist[row+d]
      if (slope>best) {best=slope; out[i]=j}
    }
  }
  return out
}

// Shortest distance to a source, alternating scan direction.
function nearest(input:ArrayLike<number>,w:number,c:number,h:number,next:Next,step:Step) {
  const out=Float64Array.from(input), cells=h*c
  for(let pass=0;pass<4*(w+h);pass++) {
    let changed=false
    for(const rev of [false,true]) {
      const dirs=rev?[0,7,6,5]:[4,3,2,1]
      for(let k=0;k<cells;k++) {
        const index=rev?cells-1-k:k, i=(index/c|0)*w+index%c
        for(const d of dirs) {
          const j=next(i,d)
          if (j<0) continue
          const candidate=out[j]+step(i,d)
          if (candidate<out[i]) {out[i]=candidate; changed=true}
        }
      }
    }
    if (!changed) break
  }
  return out
}

// Kahn order (op 3); D8 (op 4) or D-infinity (op 5) accumulation along it.
function order(op:number,input:ArrayLike<number>[],n:number,w:number,c:number,h:number) {
  const receivers=input.slice(0,op===5?2:1), degree=new Int32Array(n), empty=new Float64Array(0)
  for(const r of receivers) for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const v=r[y*w+x]
    if (v>=0) {
      const j=Math.trunc(Math.min(v,2**53))
      if (j>=n||j%w>=c) return empty
      degree[j]++
    }
  }
  const sequence=new Int32Array(h*c)
  let length=0, head=0
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) if (!degree[y*w+x]) sequence[length++]=y*w+x
  while (head<length) {
    const i=sequence[head++]
    for(const r of receivers) if (r[i]>=0) {
      const j=Math.trunc(r[i])
      if (--degree[j]===0) sequence[length++]=j
    }
  }
  if (length!==h*c) return empty
  if (op===3) return Float64Array.from(sequence)
  const out=Float64Array.from(input[input.length-1]), a=input[0], b=input[1], fraction=input[2]
  for(let k=0;k<length;k++) {
    const i=sequence[k], f=op===4?1:fraction[i]
    if (a[i]>=0) out[Math.trunc(a[i])]+=out[i]*f
    if (op===5&&b[i]>=0) out[Math.trunc(b[i])]+=out[i]*(1-f)
  }
  return out
}

// D-infinity triangular facets (Tarboton 1997).
function dInfinity(z:ArrayLike<number>,outlet:ArrayLike<number>,northM:number,n:number,w:number,c:number,h:number,next:Next,step:Step) {
  const out=new Float64Array(4*n)
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const i=y*w+x
    out[i]=-1; out[n+i]=-1; out[3*n+i]=NaN
    if (outlet[i]!==0) continue
    out[2*n+i]=1
    let best=0
    for(let facet=0;facet<8;facet++) {
      const side=(facet+1)%8&~1, diag=facet|1
      const a=next(i,side), b=next(i,diag)
      if (a<0||b<0) continue
      const d1=step(i,side), d2=side%4===0?northM:step(a,0)
      const s1=(z[i]-z[a])/d1, s2=(z[a]-z[b])/d2
      const alpha=atan2(d2,d1)
      let r=atan2(s2,s1), slope:number
      if (r<0) {r=0; slope=s1}
      else if (r>alpha) {r=alpha; slope=(z[i]-z[b])/hypot(d1,d2)}
      else slope=hypot(s1,s2)
      if (slope>best) {
        best=slope
        const f=(alpha-r)/alpha
        out[i]=f<=0?b:a
        out[n+i]=f<=0||f>=1?-1:b
        out[2*n+i]=f<=0?1:f
        const turn=facet%2===0?-1:1
        out[3*n+i]=(ANGLE[side]+turn*(r*DEGREES)+360)%360
      }
    }
  }
  return out
}
