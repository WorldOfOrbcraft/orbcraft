import {bendSchwarzschild,createShadowMap,kerrShadow} from '../src/physics/relativity'

function benchmarkKerr(size:number) {
  const shadow=kerrShadow(.94,1.3), mask=new Uint8Array(size*size), direct=mask.slice()
  function baseline() {
    for(let row=0;row<size;row++) {
      const beta=Math.abs((2*row+1-size)/(2*size)*16)
      for(let col=0;col<size;col++) {
        const height=shadow.halfHeight((2*col+1-size)/(2*size)*16)
        direct[row*size+col]=Number(height!==null && beta<=height)
      }
    }
  }
  const batch=()=>shadow.maskInto(mask,size,16)
  function time(fn:()=>void) {
    fn()
    return Array.from({length:7},()=>{
      const start=performance.now()
      fn()
      return performance.now()-start
    }).sort((a,b)=>a-b)[3]!
  }
  const pixelMs=time(baseline),columnMs=time(batch)
  if(!mask.every((v,i)=>v===direct[i])) throw Error('shadow mask mismatch')
  console.log(JSON.stringify({size,pixelMs,columnMs,speedup:pixelMs/columnMs}))
}
benchmarkKerr(1024)

const size=128,span=24
for(const profile of ['offline','realtime'] as const) {
  const pixels=new Float64Array(size*size), out=new Float64Array(size*size)
  function direct() {
    for(let j=0;j<size;j++) for(let i=0;i<size;i++){
      const x=2*i+1-size,y=2*j+1-size
      const ray=bendSchwarzschild(Math.sqrt(x*x+y*y)/(2*size)*span,profile)
      pixels[j*size+i]=ray.deflectionRad??(ray.status==='critical'?Infinity:NaN)
    }
  }
  function median(fn:()=>void,n=1) {
    fn()
    return Array.from({length:5},()=>{
      const t=performance.now()
      for(let i=0;i<n;i++) fn()
      return (performance.now()-t)/n
    }).sort((a,b)=>a-b)[2]!
  }
  const map=createShadowMap(size,span,profile)
  const directMs=median(direct), buildMs=median(()=>createShadowMap(size,span,profile).copyInto(out))
  const reuseMs=median(()=>map.copyInto(out),1000)
  if (!pixels.every((v,i)=>Object.is(v,out[i]))) throw Error('ray mismatch')
  console.log(JSON.stringify({profile,size,span,uniqueRays:map.uniqueRays,directMs,buildMs,reuseMs,
    buildSpeedup:directMs/buildMs,reuseSpeedup:directMs/reuseMs,bytes:out.byteLength}))
}
