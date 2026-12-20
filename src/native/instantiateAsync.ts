import {decodeBase64, hasWasm} from './compute'

/**
 * 0.45: compile a built-in kernel with `WebAssembly.compile` (asynchronous, off the main thread where the engine
 * compiles in the background) and instantiate it, for the kernels that load on demand (`KernelLoadOptions.compile`).
 * Undefined where the realm cannot; the kernel's first call then tries its synchronous compile as before. A module of its
 * own: only the chunks of those kernels import it, so no first load carries it (in ./compute it went with `hasWasm`).
 */
export async function instantiateAsync<T extends WebAssembly.Exports>(base64:string):Promise<T|undefined> {
  if (!hasWasm() || typeof WebAssembly.compile !== 'function') return undefined
  try {return new WebAssembly.Instance(await WebAssembly.compile(decodeBase64(base64))).exports as T} catch {return undefined}
}
