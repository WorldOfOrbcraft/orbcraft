// The arc encoding of native/compute/regions.rs ported to TypeScript (0.41), so `roundingGuard` and the region encoders
// no longer carry the kernel (its other operation, significance, is content/significance's `arcSignificance`, 0.38). The operations run in the kernel's order
// and its integer arithmetic is kept (i64 with saturating casts and wrapping deltas, through BigInt where a value
// leaves the doubles' exact integers), so the output is the kernel's; tests/unit/native-ports-0410 compares them.

/** All arcs in one pass, as the kernel's op 1: their encoded bytes, then the kept-vertex mask (1 or 0 per vertex). */
export function encodeArcs(arcs:readonly Float64Array[],scale:number,exact=false):Float64Array {
  let vertices=0
  for(const arc of arcs) vertices+=arc.length>>1
  const mask=new Uint8Array(vertices).fill(1), out=new Bytes(4*vertices+16)
  let at=0
  for(const arc of arcs) {encode(arc,scale,exact,out,mask.subarray(at,at+=arc.length>>1))}
  const result=new Float64Array(out.n+vertices)
  result.set(out.a.subarray(0,out.n)); result.set(mask,out.n)
  return result
}

/** A growing byte list (as doubles: the kernel's output type). */
class Bytes {
  a:Float64Array
  n=0
  constructor(capacity:number) {this.a=new Float64Array(capacity)}
  push(v:number) {
    if (this.n===this.a.length) {const a=new Float64Array(2*this.n); a.set(this.a); this.a=a}
    this.a[this.n++]=v
  }
}

// x·scale rounded half up, as the kernel's `as i64`: NaN 0, saturated at ±2⁶³. Exact below 2⁵¹ as a number.
const SAFE=2**51, I64=2**63
function quant(x:number,scale:number) {
  const v=x*scale, lo=Math.floor(v)
  const q=lo+(v-lo>=.5?1:0)
  return q!==q?0:q
}
function wide(q:number) {
  return q>=I64?(1n<<63n)-1n:q<=-I64?-(1n<<63n):BigInt(q)
}

let qs=new Float64Array(64)
function encode(xy:Float64Array,scale:number,exact:boolean,out:Bytes,mask:Uint8Array) {
  const n=xy.length>>1
  if (qs.length<2*n) qs=new Float64Array(2*n)
  let safe=true
  for(let k=0;k<2*n;k++) {const q=qs[k]=quant(xy[k],scale); if (!(Math.abs(q)<SAFE)) safe=false}
  let count=n
  if (!exact&&n>2) {
    let px=qs[0], py=qs[1]
    const ex=qs[2*n-2], ey=qs[2*n-1]
    count=2
    for(let k=1;k<n-1;k++) {
      const x=qs[2*k], y=qs[2*k+1]
      // Equal doubles are equal i64s, and saturated values compare as their saturation does.
      if ((x===px||!safe&&same(x,px))&&(y===py||!safe&&same(y,py))||k===n-2&&count>2&&(x===ex||!safe&&same(x,ex))&&(y===ey||!safe&&same(y,ey))) {mask[k]=0; continue}
      px=x; py=y
      count++
    }
  }
  varint(count,out)
  if (safe) {
    let px=0, py=0
    for(let k=0;k<n;k++) {
      if (!mask[k]) continue
      const x=qs[2*k], y=qs[2*k+1], dx=x-px, dy=y-py
      varint(dx<0?-2*dx-1:2*dx,out)
      varint(dy<0?-2*dy-1:2*dy,out)
      px=x; py=y
    }
    return
  }
  let px=0n, py=0n
  for(let k=0;k<n;k++) {
    if (!mask[k]) continue
    const x=wide(qs[2*k]), y=wide(qs[2*k+1])
    for(const delta of [BigInt.asIntN(64,x-px),BigInt.asIntN(64,y-py)]) {
      let v=BigInt.asUintN(64,(delta<<1n)^(delta>>63n))
      while (v>=128n) {out.push(Number(v&127n|128n)); v>>=7n}
      out.push(Number(v))
    }
    px=x; py=y
  }
}
// The i64 the kernel compares: saturation folds everything at or beyond ±2⁶³.
function same(a:number,b:number) {
  return a===b||a>=I64&&b>=I64||a<=-I64&&b<=-I64
}
function varint(v:number,out:Bytes) {
  while (v>=2**31) {out.push(v%128+128); v=Math.floor(v/128)}
  while (v>=128) {out.push(v&127|128); v>>>=7}
  out.push(v)
}
