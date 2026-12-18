// The two ways the library loads WebAssembly:
// - `compiler(base64)`: synchronous, for the small kernels built into
//   src/native/*Binary.ts by native/build.ts (no fetch, no host asset URL);
// - `compileWasmUrl(url)`: asynchronous, for the large graph kernel.

/** Backend preference for operations with a TypeScript reference. Individual
 * entry points document whether an explicit 'wasm' may fall back. */
export type KernelBackend = 'auto' | 'wasm' | 'ts'

/** Optional native paths keep their own break-even thresholds and availability
 * after a failed compile. A per-call preference never changes another client. */
export function preferKernel(backend: KernelBackend | undefined, eligible: boolean): boolean {
  return (backend === 'wasm' || (backend ?? 'auto') === 'auto' && eligible) && hasWasm()
}

/** True when this realm can compile and run WebAssembly. Kernels without a
 * TypeScript fallback (see `nativeKernels` in ./index) need it. */
export function hasWasm(): boolean {
  return typeof WebAssembly === 'object' && typeof WebAssembly.Module === 'function' && typeof WebAssembly.Instance === 'function'
}

function requireWasm() {
  if (typeof WebAssembly != 'object') throw Error('WebAssembly unavailable')
}

/** Bytes of a base64 string. Uses `Uint8Array.fromBase64` where the realm has it (Chromium 140, Firefox 133,
 * Safari 18.2, Bun); otherwise a plain loop over `atob`. Measured cold in fresh Chromium 159 pages over ten kernels
 * (tools/perf/wasm-decode.ts): `Uint8Array.from(atob(s), mapper)` took 16 ms of main thread, the loop about 2.5 ms and
 * `fromBase64` about 0.4 ms. */
export function decodeBase64(text:string):Uint8Array<ArrayBuffer> {
  const native=(Uint8Array as unknown as {fromBase64?:(text:string)=>Uint8Array<ArrayBuffer>}).fromBase64
  if (typeof native==='function') return (Uint8Array as unknown as {fromBase64:(text:string)=>Uint8Array<ArrayBuffer>}).fromBase64(text)
  const chars=atob(text), bytes=new Uint8Array(chars.length)
  for (let i=0;i<chars.length;i++) bytes[i]=chars.charCodeAt(i)
  return bytes
}

/** Compiled once per realm. Stateful solvers receive private instances. */
export function compiler<T extends WebAssembly.Exports>(base64:string) {
  let module:WebAssembly.Module|undefined
  return () => {
    if (!module) {
      requireWasm()
      module = new WebAssembly.Module(decodeBase64(base64))
    }
    return new WebAssembly.Instance(module).exports as T
  }
}

/** Fetch and compile a module, streaming when the server labels it application/wasm. */
export async function compileWasmUrl(url: string | URL, label = 'WASM'): Promise<WebAssembly.Module> {
  requireWasm()
  const response = await fetch(url)
  if (!response.ok) throw Error(label + ' returned HTTP ' + response.status)
  if (typeof WebAssembly.compileStreaming === 'function' && response.headers.get('content-type') === 'application/wasm') {
    return WebAssembly.compileStreaming(response)
  }
  return WebAssembly.compile(await response.arrayBuffer())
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
