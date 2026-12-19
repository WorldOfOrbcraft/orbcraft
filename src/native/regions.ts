// native/compute/regions.rs ported to TypeScript (0.41): Douglas–Peucker significance and the arc encoding, so
// `roundingGuard`, simplification and encoding no longer carry the kernel. The operations run in the kernel's order
// and its integer arithmetic is kept (i64 with saturating casts and wrapping deltas, through BigInt where a value
// leaves the doubles' exact integers), so the output is the kernel's; tests/unit/native-ports-0410 compares them.

/** All arcs in one pass: with `scale`, their encoded bytes and then the kept-vertex mask; without, the squared
 * significance of every vertex. */
export function arcKernel(arcs:readonly Float64Array[],scale=0,exact=false):Float64Array {
  let vertices=0
  for(const arc of arcs) vertices+=arc.length>>1
  if (!scale) {
    const sig=new Float64Array(vertices)
    let at=0
    for(const arc of arcs) {significance(arc,sig.subarray(at,at+=arc.length>>1))}
    return sig
  }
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

// Squared Douglas-Peucker significance, capped by each ancestor split.
function significance(xy:Float64Array,sig:Float64Array) {
  const n=xy.length>>1
  if (!n) return
  sig[0]=Infinity
  sig[n-1]=Infinity
  if (n<3) return
  const stack=[0,n-1,Infinity]
  while (stack.length) {
    const cap=stack.pop()!, j=stack.pop()!, i=stack.pop()!
    const ax=xy[2*i], ay=xy[2*i+1], dx=xy[2*j]-ax, dy=xy[2*j+1]-ay, l=dx*dx+dy*dy
    let best=i+1, far=0
    for(let k=i+1;k<j;k++) {
      const px=xy[2*k]-ax, py=xy[2*k+1]-ay, along=px*dx+py*dy
      let d:number
      if (along<=0) d=px*px+py*py
      else if (along>=l) {const ex=px-dx, ey=py-dy; d=ex*ex+ey*ey}
      else {const cross=px*dy-py*dx; d=cross*cross/l}
      if (d>far) {far=d; best=k}
    }
    if (far<=0) continue
    const v=far<cap?far:cap
    sig[best]=v
    if (best-i>1) stack.push(i,best,v)
    if (j-best>1) stack.push(best,j,v)
  }
  if (xy[0]===xy[2*n-2]&&xy[1]===xy[2*n-1]) {
    let a=0, b=0
    for(let k=1;k<n-1;k++) {
      const s=sig[k]
      if (a===0||s>sig[a]) {b=a; a=k}
      else if (b===0||s>sig[b]) b=k
    }
    sig[a]=Infinity
    sig[b]=Infinity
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
