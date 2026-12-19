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
  const result=op===0?flood(arrays,n,w,c,h,wrap):op===1?d8(arrays[0],arrays[1],n,w,c,h,around,dist)
    :op===2?nearest(arrays[0],w,c,h,wrap,dist):op===6?dInfinity(arrays[0],arrays[1],arrays[2][0],n,w,c,h,next,step)
    :order(op,arrays,n,w,c,h)
  if (!result.length) throw Error('Flow directions contain a cycle or invalid receiver')
  return result
}

type Next=(i:number,d:number)=>number
type Around=(i:number,nb:Int32Array)=>void
type Step=(i:number,d:number)=>number

// Priority flood: the open set orders by elevation (−0 as +0, NaN above +∞), then by insertion; flats drain through a FIFO.
// (key, serial) is a total order, so any priority queue pops the kernel's sequence. Every node enters it at most once.
function flood(arrays:ArrayLike<number>[],n:number,w:number,c:number,h:number,wrap:boolean) {
  const source=arrays[1], out=new Float64Array(2*n)
  out.set(source); out.set(source,n)
  priorityFlood(out.subarray(0,n),out.subarray(n),source,arrays[2],arrays[0][0],w,c,h,wrap)
  return out
}

// Like the kernel's instance memory, the work arrays of the last flood stay for the next one of the same grid while
// they take at most 32 MiB.
type FloodScratch={w:number; c:number; h:number; inner:Uint8Array; closed:Uint8Array; queue:Int32Array; key:Float64Array; node:Int32Array; serial:Int32Array}
let kept:FloodScratch|undefined
function floodScratch(n:number,w:number,c:number,h:number):FloodScratch {
  if (kept&&kept.w===w&&kept.c===c&&kept.h===h) return kept
  const s={w,c,h,inner:new Uint8Array(n),closed:new Uint8Array(n),queue:new Int32Array(n),key:new Float64Array(n),node:new Int32Array(n),serial:new Int32Array(n)}
  // Nodes off the border (and off the seam column) have their eight neighbours at fixed offsets.
  for(let y=1;y<h-1;y++) s.inner.fill(1,y*w+1,y*w+c-1)
  kept=22*n<=1<<25?s:undefined
  return s
}

/**
 * Op 0 of grid.rs in place (0.42): `level` and `route` start as copies of `source` and become the filled surface
 * and the routing surface; `route` may be `source` itself (a node's source value is read only before it is written).
 * `seed` marks the closed nodes (outlets). The queue is
 * a binary heap that takes the hole down to the bottom and lifts the last entry from there (as Rust's `BinaryHeap`
 * pops), keyed by elevation with the insertion serial looked up only on ties; NaN keys, all equal and above every
 * other, wait in a FIFO of their own; nodes off the border find their neighbours at fixed offsets.
 */
export function priorityFlood(level:Float64Array,route:Float64Array,source:ArrayLike<number>,seed:ArrayLike<number>,inc:number,
    w:number,c:number,h:number,wrap:boolean) {
  const n=w*h, {inner,closed,queue,key,node,serial:serOf}=floodScratch(n,w,c,h), nb=new Int32Array(8)
  for(let i=0;i<n;i++) closed[i]=+(seed[i]!==0)
  const off=new Int32Array([1,1-w,-w,-w-1,-1,w-1,w,w+1])
  // queue: the pit FIFO from the front, NaN keys from the back.
  let head=0, tail=0, nanHead=n, nanTail=n, serial=0, size=0
  const push=(i:number,z:number)=>{
    if (z!==z) {queue[--nanTail]=i; serial++; return}
    if (z===0) z=0
    const s=serOf[i]=serial++
    let at=size++
    while (at>0) {
      const up=(at-1)>>1, ku=key[up]
      if (!(z<ku||z===ku&&s<serOf[node[up]])) break
      key[at]=ku; node[at]=node[up]; at=up
    }
    key[at]=z; node[at]=i
  }
  const pop=()=>{
    const top=node[0], last=--size
    if (last) {
      let at=0
      for(;;) {
        let m=2*at+1
        if (m>=last) break
        if (m+1<last) {const k1=key[m+1], k0=key[m]; if (k1<k0||k1===k0&&serOf[node[m+1]]<serOf[node[m]]) m++}
        key[at]=key[m]; node[at]=node[m]; at=m
      }
      const z=key[last], i=node[last], s=serOf[i]
      while (at>0) {
        const up=(at-1)>>1, ku=key[up]
        if (!(z<ku||z===ku&&s<serOf[node[up]])) break
        key[at]=ku; node[at]=node[up]; at=up
      }
      key[at]=z; node[at]=i
    }
    return top
  }
  // The neighbours of a border node in the kernel's order, -1 off the grid.
  const around=(i:number)=>{
    const y=i/w|0, x=i-y*w
    for(let d=0;d<8;d++) {
      const yy=y+DY[d]
      let xx=x+DX[d]
      if (wrap) xx=xx<0?xx+c:xx>=c?xx-c:xx
      nb[d]=yy<0||yy>=h||xx<0||xx>=c?-1:yy*w+xx
    }
  }
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const i=y*w+x
    if (!closed[i]) continue
    if (inner[i]) {
      for(let d=0;d<8;d++) if (!closed[i+off[d]]) {push(i,route[i]); break}
      continue
    }
    around(i)
    for(let d=0;d<8;d++) {
      const j=nb[d]
      if (j>=0&&!closed[j]) {push(i,route[i]); break}
    }
  }
  for(;;) {
    let i:number
    if (head<tail) i=queue[head++]
    else if (size) i=pop()
    else if (nanTail<nanHead) i=queue[--nanHead]
    else break
    // f64::max as the kernel compiles it: the other operand where one is NaN, level[i] when equal (signed zeros).
    const ri=route[i], li=level[i]
    if (inner[i]) {
      for(let d=0;d<8;d++) {
        const j=i+off[d]
        if (closed[j]) continue
        closed[j]=1
        const a=source[j]
        level[j]=a>li||li!==li?a:li
        if (a<=ri) {route[j]=ri+inc; queue[tail++]=j}
        else push(j,a)
      }
      continue
    }
    around(i)
    for(let d=0;d<8;d++) {
      const j=nb[d]
      if (j<0||closed[j]) continue
      closed[j]=1
      const a=source[j]
      level[j]=a>li||li!==li?a:li
      if (a<=ri) {route[j]=ri+inc; queue[tail++]=j}
      else push(j,a)
    }
  }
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

// Shortest distance to a source, alternating scan direction. 0.42: row loops with each row's steps and neighbour columns
// at hand (0.41 asked a closure for every neighbour); the scan order, the comparisons and the sums are the kernel's.
function nearest(input:ArrayLike<number>,w:number,c:number,h:number,wrap:boolean,dist:Float64Array) {
  const out=Float64Array.from(input)
  for(let pass=0;pass<4*(w+h);pass++) {
    let changed=false
    // Forward: west (4), north-west (3), north (2), north-east (1).
    for(let y=0;y<h;y++) {
      const row=y*w, up=row-w, s4=dist[y*8+4], s3=dist[y*8+3], s2=dist[y*8+2], s1=dist[y*8+1]
      for(let x=0;x<c;x++) {
        const i=row+x, west=x>0?x-1:wrap?x-1+c:-1, east=x+1<c?x+1:wrap?x+1-c:-1
        let v=out[i], t:number
        if (west>=0) {t=out[row+west]+s4; if (t<v) {v=out[i]=t; changed=true}}
        if (y>0) {
          if (west>=0) {t=out[up+west]+s3; if (t<v) {v=out[i]=t; changed=true}}
          t=out[up+x]+s2; if (t<v) {v=out[i]=t; changed=true}
          if (east>=0) {t=out[up+east]+s1; if (t<v) {out[i]=t; changed=true}}
        }
      }
    }
    // Backward: east (0), south-east (7), south (6), south-west (5).
    for(let y=h-1;y>=0;y--) {
      const row=y*w, down=row+w, s0=dist[y*8], s7=dist[y*8+7], s6=dist[y*8+6], s5=dist[y*8+5]
      for(let x=c-1;x>=0;x--) {
        const i=row+x, west=x>0?x-1:wrap?x-1+c:-1, east=x+1<c?x+1:wrap?x+1-c:-1
        let v=out[i], t:number
        if (east>=0) {t=out[row+east]+s0; if (t<v) {v=out[i]=t; changed=true}}
        if (y<h-1) {
          if (east>=0) {t=out[down+east]+s7; if (t<v) {v=out[i]=t; changed=true}}
          t=out[down+x]+s6; if (t<v) {v=out[i]=t; changed=true}
          if (west>=0) {t=out[down+west]+s5; if (t<v) {out[i]=t; changed=true}}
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
