/** Compiled once per realm. Stateful solvers receive private instances. */
export function compiler<T extends WebAssembly.Exports>(base64:string) {
  let module:WebAssembly.Module|undefined
  return () => {
    module ??= new WebAssembly.Module(Uint8Array.from(atob(base64), c=>c.charCodeAt(0)))
    return new WebAssembly.Instance(module).exports as T
  }
}

interface Batch extends WebAssembly.Exports {
  memory:WebAssembly.Memory
  prepare(n:number):number
  run(op:number):number
  length():number
}

/** Fill before running. Rust allocations may grow memory, so reacquire output
 * views and copy results before the next call can reuse the scratch buffers. */
export function batch(base64:string) {
  const instantiate=compiler<Batch>(base64)
  let shared:Batch|undefined
  return (operation:number,length:number,fill:(data:Float64Array)=>void)=>{
    if (!Number.isSafeInteger(length) || length<0 || length>0x0fffffff) throw new RangeError('Invalid kernel input length')
    const wasm=shared??instantiate()
    shared=undefined
    const addr=wasm.prepare(length)
    fill(new Float64Array(wasm.memory.buffer,addr,length))
    const result=wasm.run(operation)
    const values=new Float64Array(wasm.memory.buffer,result,wasm.length()).slice()
    // WASM memory never shrinks. Release unusually large scratch arenas.
    if (wasm.memory.buffer.byteLength<=64*1024*1024) shared=wasm
    return values
  }
}
