// Which backend runs a packed physics operation: the Rust kernel (native/compute/physics.rs, compiled to WebAssembly
// and inlined as base64) or the TypeScript fallback. 'auto' takes WebAssembly where the realm has it.
import {batch, hasWasm} from '../native/compute'
import physics from '../native/physicsBinary'
import {runFallback} from './fallback'

const wasm = /* @__PURE__ */ batch(physics)

/** 'auto': WebAssembly when available, else TypeScript. 'wasm' throws without WebAssembly. */
export type PhysicsBackend = import('../native/compute').KernelBackend

/** The backend 'auto' resolves to in this realm. */
export function physicsBackend(backend: PhysicsBackend = 'auto'): 'wasm' | 'ts' {
  if (backend === 'ts') return 'ts'
  if (backend === 'wasm') {
    if (!hasWasm()) throw Error('WebAssembly unavailable')
    return 'wasm'
  }
  return hasWasm() ? 'wasm' : 'ts'
}

/** Run a packed operation (input[0] is the operation, see ./contract). */
export function runPhysics(input: Float64Array, backend: PhysicsBackend = 'auto'): Float64Array {
  if (physicsBackend(backend) === 'ts') return runFallback(input)
  return wasm(input[0], input.length, data => data.set(input))
}
