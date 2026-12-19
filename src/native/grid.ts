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
  const dist=op===1||op===2||op===6?rowSteps(g):new Float64Array(0)
  const result=op===0?flood(arrays,n,w,c,h,wrap):op===1?Float64Array.from(d8(arrays[0],arrays[1],w,c,h,wrap,dist))
    :op===2?nearest(arrays[0],w,c,h,wrap,dist):op===6?dInfinity(arrays[0],arrays[1],arrays[2][0],w,c,h,wrap,dist)
    :op===3&&arrays.length===1&&arrays[0] instanceof Int32Array?Float64Array.from(receiverOrder(g,arrays[0])):order(op,arrays,n,w,c,h)
  if (!result.length) throw Error('Flow directions contain a cycle or invalid receiver')
  return result
}

/** The eight neighbour steps of every row in metres (`stepM`), row after row. */
function rowSteps(g:SphereGridGeometry) {
  const dist=new Float64Array(g.height*8)
  for(let y=0;y<g.height;y++) for(let d=0;d<8;d++) dist[y*8+d]=stepM(g,y,d)
  return dist
}

/** The eight neighbours of node i in the kernel's direction order, -1 off the grid. */
function around(i:number,nb:Int32Array,w:number,c:number,h:number,wrap:boolean) {
  const y=i/w|0, x=i-y*w
  for(let d=0;d<8;d++) {
    const yy=y+DY[d]
    let xx=x+DX[d]
    if (wrap) xx=xx<0?xx+c:xx>=c?xx-c:xx
    nb[d]=yy<0||yy>=h||xx<0||xx>=c?-1:yy*w+xx
  }
}
/** Nodes off the border rows and columns find their neighbours at these offsets (direction order of DX, DY). */
const offsets=(w:number)=>new Int32Array([1,1-w,-w,-w-1,-1,w-1,w,w+1])

// 0.43: the passes hydrology calls as functions on typed arrays, without the kernel's Float64 interface (gridKernel
// keeps it and converts). Each runs the kernel's comparisons and arithmetic in the kernel's order.

/** D8 receivers (op 1) of the routing surface `z`: -1 at outlets and where no neighbour is lower. */
export function flowReceiversD8(g:SphereGridGeometry,z:ArrayLike<number>,outlet:ArrayLike<number>):Int32Array {
  return d8(z,outlet,g.width,g.columns,g.height,g.wrap,rowSteps(g))
}
/** The four D-infinity arrays (op 6) one after another: receiver A, receiver B, fraction, azimuth. */
export function flowDirectionsDInfinity(g:SphereGridGeometry,z:ArrayLike<number>,outlet:ArrayLike<number>):Float64Array {
  return dInfinity(z,outlet,g.northM,g.width,g.columns,g.height,g.wrap,rowSteps(g))
}
/**
 * Kahn order (op 3) of D8 receivers: every node before its receiver. Throws, as the kernel's empty result does,
 * where a receiver is outside the grid or on the seam column, or where the receivers form a cycle.
 */
export function receiverOrder(g:SphereGridGeometry,receiver:Int32Array):Int32Array {
  const {width:w,height:h,columns:c}=g, n=w*h
  if (receiver.length!==n) throw new RangeError('Invalid spherical field')
  const degree=new Int32Array(n)
  for(let y=0;y<h;y++) for(let x=0,i=y*w;x<c;x++,i++) {
    const j=receiver[i]
    if (j>=0) {
      if (j>=n||j%w>=c) throw Error('Flow directions contain a cycle or invalid receiver')
      degree[j]++
    }
  }
  const sequence=new Int32Array(h*c)
  let length=0, head=0
  for(let y=0;y<h;y++) for(let x=0,i=y*w;x<c;x++,i++) if (!degree[i]) sequence[length++]=i
  while (head<length) {
    const j=receiver[sequence[head++]]
    if (j>=0&&--degree[j]===0) sequence[length++]=j
  }
  if (length!==h*c) throw Error('Flow directions contain a cycle or invalid receiver')
  return sequence
}
/** The shape check of gridKernel for passes called directly: n values per array. */
function field(g:SphereGridGeometry,...arrays:ArrayLike<number>[]) {
  const {width:w,height:h,columns:c}=g
  if (!Number.isInteger(w)||!Number.isInteger(h)||!Number.isInteger(c)||c<1||c>w||h<1||arrays.some(a=>a.length!==w*h)) throw new RangeError('Invalid spherical field')
}
/** Shortest distance in metres to a node of value 0 (op 2), e.g. Infinity elsewhere; gridKernel(2) without its dispatch. */
export function chamferDistance(g:SphereGridGeometry,input:ArrayLike<number>):Float64Array {
  field(g,input)
  return nearest(input,g.width,g.columns,g.height,g.wrap,rowSteps(g))
}
/** D-infinity accumulation (op 5): gridKernel(5) without its dispatch; throws on a cycle or an invalid receiver. */
export function accumulateDInfinity(g:SphereGridGeometry,receiverA:ArrayLike<number>,receiverB:ArrayLike<number>,fraction:ArrayLike<number>,weights:ArrayLike<number>):Float64Array {
  field(g,receiverA,receiverB,fraction,weights)
  if (receiverA instanceof Int32Array&&receiverB instanceof Int32Array) return accumulateDInfinityInPlace(g,receiverA,receiverB,fraction,Float64Array.from(weights))
  const out=order(5,[receiverA,receiverB,fraction,weights],g.width*g.height,g.width,g.columns,g.height)
  if (!out.length) throw Error('Flow directions contain a cycle or invalid receiver')
  return out
}
/**
 * D-infinity accumulation (op 5) of Int32 receivers in place on `out`, which holds each node's weight (0.44). The
 * in-degrees count both receivers in one sweep and every node passes its flow on as Kahn's queue reaches it, so the
 * order is the kernel's and each node's sums arrive in the order of its donors in that sequence, as the kernel's
 * second loop adds them: the same bits without the separate order or the copy of the weights.
 */
export function accumulateDInfinityInPlace(g:SphereGridGeometry,receiverA:Int32Array,receiverB:Int32Array,fraction:ArrayLike<number>,out:Float64Array):Float64Array {
  const {width:w,height:h,columns:c}=g, n=w*h, seam=c<w
  if (receiverA.length!==n||receiverB.length!==n||fraction.length!==n||out.length!==n) throw new RangeError('Invalid spherical field')
  const invalid=()=>Error('Flow directions contain a cycle or invalid receiver')
  const degree=new Int32Array(n)
  for(let y=0;y<h;y++) for(let x=0,i=y*w;x<c;x++,i++) {
    const a=receiverA[i], b=receiverB[i]
    if (a>=0) {if (a>=n||seam&&a%w>=c) throw invalid(); degree[a]++}
    if (b>=0) {if (b>=n||seam&&b%w>=c) throw invalid(); degree[b]++}
  }
  const sequence=new Int32Array(h*c)
  let length=0, head=0
  for(let y=0;y<h;y++) for(let x=0,i=y*w;x<c;x++,i++) if (!degree[i]) sequence[length++]=i
  while (head<length) {
    const i=sequence[head++], a=receiverA[i], b=receiverB[i], v=out[i], f=fraction[i]
    if (a>=0) {out[a]+=v*f; if (--degree[a]===0) sequence[length++]=a}
    if (b>=0) {out[b]+=v*(1-f); if (--degree[b]===0) sequence[length++]=b}
  }
  if (length!==h*c) throw invalid()
  return out
}
/** D8 accumulation (op 4) along an order from `receiverOrder`, in place: each node's weight plus all upstream. */
export function accumulateD8(order:Int32Array,receiver:Int32Array,out:Float64Array):Float64Array {
  for(let k=0;k<order.length;k++) {
    const i=order[k], j=receiver[i]
    if (j>=0) out[j]+=out[i]*1
  }
  return out
}

// Priority flood: the open set orders by elevation (−0 as +0, NaN above +∞), then by insertion; flats drain through a FIFO.
// (key, serial) is a total order, so any priority queue pops the kernel's sequence. Every node enters it at most once.
function flood(arrays:ArrayLike<number>[],n:number,w:number,c:number,h:number,wrap:boolean) {
  const source=arrays[1], out=new Float64Array(2*n)
  out.set(source); out.set(source,n)
  priorityFlood(out.subarray(0,n),out.subarray(n),source,arrays[2],arrays[0][0],w,c,h,wrap)
  return out
}

// Like the kernel's instance memory, the work arrays of the last flood stay for the next one of the same grid while
// they take at most 32 MiB. 0.44: the heap's arrays start small and double when full (the open set of a 3601×1801 grid
// peaks near 90 000 entries), so a flood allocates 10 bytes per node instead of 22.
type FloodScratch={w:number; c:number; h:number; inner:Uint8Array; closed:Uint8Array; queue:Int32Array; key:Float64Array; node:Int32Array; serial:Int32Array}
let kept:FloodScratch|undefined
function floodScratch(n:number,w:number,c:number,h:number):FloodScratch {
  if (kept&&kept.w===w&&kept.c===c&&kept.h===h) return kept
  const s={w,c,h,inner:new Uint8Array(n),closed:new Uint8Array(n),queue:new Int32Array(n),key:new Float64Array(1024),node:new Int32Array(1024),serial:new Int32Array(n)}
  // Nodes off the border (and off the seam column) have their eight neighbours at fixed offsets.
  for(let y=1;y<h-1;y++) s.inner.fill(1,y*w+1,y*w+c-1)
  kept=10*n<=1<<25?s:undefined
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
  const n=w*h, scratch=floodScratch(n,w,c,h), {inner,closed,queue,serial:serOf}=scratch, nb=new Int32Array(8)
  let {key,node}=scratch, capacity=key.length
  for(let i=0;i<n;i++) closed[i]=+(seed[i]!==0)
  const off=new Int32Array([1,1-w,-w,-w-1,-1,w-1,w,w+1])
  // queue: the pit FIFO from the front, NaN keys from the back.
  let head=0, tail=0, nanHead=n, nanTail=n, serial=0, size=0
  const push=(i:number,z:number)=>{
    if (z!==z) {queue[--nanTail]=i; serial++; return}
    if (z===0) z=0
    const s=serOf[i]=serial++
    if (size===capacity) {
      capacity*=2
      const k=new Float64Array(capacity), m=new Int32Array(capacity)
      k.set(key); m.set(node); key=scratch.key=k; node=scratch.node=m
    }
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

// D8 steepest descent; -1 where nothing is lower or the node is an outlet. 0.43: nodes off the border take their
// neighbours at fixed offsets and the row's steps from locals; the comparisons are the kernel's, in its order.
function d8(z:ArrayLike<number>,outlet:ArrayLike<number>,w:number,c:number,h:number,wrap:boolean,dist:Float64Array) {
  const out=new Int32Array(w*h).fill(-1), nb=new Int32Array(8), off=offsets(w)
  for(let y=0;y<h;y++) {
    const row=y*8
    const s0=dist[row],s1=dist[row+1],s2=dist[row+2],s3=dist[row+3],s4=dist[row+4],s5=dist[row+5],s6=dist[row+6],s7=dist[row+7]
    for(let x=0;x<c;x++) {
      const i=y*w+x
      if (outlet[i]!==0) continue
      const zi=z[i]
      if (y>0&&y<h-1&&x>0&&x<c-1) {
        let best=0, r=-1, slope:number
        if ((slope=(zi-z[i+off[0]])/s0)>best) {best=slope; r=i+off[0]}
        if ((slope=(zi-z[i+off[1]])/s1)>best) {best=slope; r=i+off[1]}
        if ((slope=(zi-z[i+off[2]])/s2)>best) {best=slope; r=i+off[2]}
        if ((slope=(zi-z[i+off[3]])/s3)>best) {best=slope; r=i+off[3]}
        if ((slope=(zi-z[i+off[4]])/s4)>best) {best=slope; r=i+off[4]}
        if ((slope=(zi-z[i+off[5]])/s5)>best) {best=slope; r=i+off[5]}
        if ((slope=(zi-z[i+off[6]])/s6)>best) {best=slope; r=i+off[6]}
        if ((slope=(zi-z[i+off[7]])/s7)>best) r=i+off[7]
        out[i]=r
        continue
      }
      let best=0
      around(i,nb,w,c,h,wrap)
      for(let d=0;d<8;d++) {
        const j=nb[d]
        if (j<0) continue
        const slope=(zi-z[j])/dist[row+d]
        if (slope>best) {best=slope; out[i]=j}
      }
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

// D-infinity triangular facets (Tarboton 1997). 0.43: a facet's sides, its angle α = atan2(d2, d1) and its diagonal
// hypot(d1, d2) depend on the row alone and are taken once per row (the same calls on the same values, so the same
// bits); atan2(s2, s1) is called only for a facet whose slope may beat the steepest so far: where s2 < 0 makes it
// negative its slope is s1 without it, and a facet whose three possible slopes (s1, the diagonal's and
// hypot(s1, s2) ≤ |s1| + |s2|) are all at most the steepest cannot be taken. Non-finite slopes go the full way.
const FACET_SIDE=[0,2,2,4,4,6,6,0], FACET_DIAG=[1,1,3,3,5,5,7,7]
const BOUND=1+2**-40
function dInfinity(z:ArrayLike<number>,outlet:ArrayLike<number>,northM:number,w:number,c:number,h:number,wrap:boolean,dist:Float64Array) {
  const n=w*h, out=new Float64Array(4*n), nb=new Int32Array(8), off=offsets(w)
  // Per row and facet: d1, d2, α and the diagonal (NaN where the side leaves the grid; such a facet is skipped).
  const D1=new Float64Array(8*h), D2=new Float64Array(8*h), ALPHA=new Float64Array(8*h), DIAG=new Float64Array(8*h)
  for(let y=0;y<h;y++) for(let facet=0;facet<8;facet++) {
    const side=FACET_SIDE[facet], k=y*8+facet, ya=y+DY[side]
    if (ya<0||ya>=h) {D1[k]=D2[k]=ALPHA[k]=DIAG[k]=NaN; continue}
    const d1=dist[y*8+side], d2=side%4===0?northM:dist[ya*8]
    D1[k]=d1; D2[k]=d2; ALPHA[k]=atan2(d2,d1); DIAG[k]=hypot(d1,d2)
  }
  for(let y=0;y<h;y++) for(let x=0;x<c;x++) {
    const i=y*w+x
    out[i]=-1; out[n+i]=-1; out[3*n+i]=NaN
    if (outlet[i]!==0) continue
    out[2*n+i]=1
    const inner=y>0&&y<h-1&&x>0&&x<c-1
    if (!inner) around(i,nb,w,c,h,wrap)
    const zi=z[i]
    let best=0
    for(let facet=0;facet<8;facet++) {
      const side=FACET_SIDE[facet], diag=FACET_DIAG[facet]
      const a=inner?i+off[side]:nb[side], b=inner?i+off[diag]:nb[diag]
      if (a<0||b<0) continue
      const k=y*8+facet, d1=D1[k], d2=D2[k], za=z[a], zb=z[b]
      const s1=(zi-za)/d1, s2=(za-zb)/d2
      const alpha=ALPHA[k]
      let r:number, slope:number
      if (s2<0&&(s1<=0||s1>0&&s2/s1!==0)) {
        // atan2(s2, s1) < 0 for these: r becomes 0 and the slope is s1.
        if (!(s1>best)) continue
        r=0; slope=s1
      } else {
        const across=(zi-zb)/DIAG[k]
        if (best>1e-300&&s1<=best&&across<=best&&(Math.abs(s1)+Math.abs(s2))*BOUND<=best) continue
        r=atan2(s2,s1)
        if (r<0) {r=0; slope=s1}
        else if (r>alpha) {r=alpha; slope=across}
        else slope=hypot(s1,s2)
      }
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
