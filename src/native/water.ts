import {compiler} from './compute'
import binary from './oceanBinary'

const instantiate=/* @__PURE__ */ compiler<WebAssembly.Exports & {
  memory:WebAssembly.Memory
  init(...args:number[]):number
  prepare():number
  state():number
  vertical():number
  step(dt:number):number
}>(binary)

export function checkWaterField(field:ArrayLike<number>, n:number) {
  if (field.length!==n) throw new RangeError('Water field size mismatch')
  for (let i=0;i<n;i++) if (!Number.isFinite(field[i])) throw new RangeError('Invalid water field')
}

export function basinInstance(w:number,h:number,layers:number,dx:number,dz:number,g:number,f:number,
  stability:number,nu:number,drag:number,bed:Float64Array) {
  const n=w*h, size=n*Math.max(1,layers)
  if (size*114+n*80>3_000_000_000) throw new RangeError('Water grid exceeds WASM memory budget')
  const wasm=instantiate()
  const ptr=wasm.init(w,h,layers,dx,dz,g,f,stability,nu,drag)
  const view=(addr:number,len:number)=>new Float64Array(wasm.memory.buffer,addr,len)
  view(ptr,n).set(bed)
  const forces=wasm.prepare()
  function step(seconds:number,...fields:(ArrayLike<number>|undefined)[]) {
    for (let i=0;i<fields.length;i++) {
      const dest=view(forces+8*n*i,n), source=fields[i]
      if (source) {
        checkWaterField(source,n)
        dest.set(source)
      } else dest.fill(0)
    }
    const error=wasm.step(seconds)
    if (error) throw new RangeError(error===1?'Ocean overflow':'Dry surface layer')
  }
  return {step,state:()=>view(wasm.state(),layers?n+3*size:3*n),up:()=>view(wasm.vertical(),size).slice()}
}
