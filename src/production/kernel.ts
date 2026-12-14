import {compiler} from '../native/compute'
import binary from '../native/productionBinary'
import type {Recipe} from './recipe'

interface SurfaceModule extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  allocate(n: number): number
  heights(): number
  generate(seed: number): void
  build(radius: number, sea: number, exaggeration: number): number
  positions(): number
  normals(): number
  indices(): number
}

const instantiate = compiler<SurfaceModule>(binary)
let idle: SurfaceModule | undefined

/** The input callback may recursively build a scene. Lease the instance until all results are copied. */
export function buildSurface(r: Recipe, generate: boolean, fill: (heights: Float64Array, angles: Float64Array) => void) {
  const wasm = idle ?? instantiate()
  idle = undefined
  const n = r.segments, count = 2+n*(n/2-1)
  const ptr = wasm.allocate(n)
  const angles = new Float64Array(wasm.memory.buffer,ptr,3*n+2)
  for (let i = 0; i < n; i++) {
    const angle = (i*360/n-180)*Math.PI/180
    angles[2*i] = Math.sin(angle)
    angles[2*i+1] = Math.cos(angle)
  }
  for (let j = 0; j <= n/2; j++) {
    const angle = (90-j*180/(n/2))*Math.PI/180
    angles[2*(n+j)] = Math.sin(angle)
    angles[2*(n+j)+1] = Math.cos(angle)
  }
  if (generate) wasm.generate(r.seed)
  fill(new Float64Array(wasm.memory.buffer,wasm.heights(),count),angles)
  const extentM = wasm.build(r.radiusM,r.seaLevelM,r.exaggeration)
  if (!Number.isFinite(extentM)) throw Error('Invalid mesh normal')
  const memory = wasm.memory.buffer
  const result = {
    positions:new Float32Array(memory,wasm.positions(),count*3).slice(),
    normals:new Float32Array(memory,wasm.normals(),count*3).slice(),
    indices:new Uint32Array(memory,wasm.indices(),(count-2)*6).slice(),
    elevations:new Float64Array(memory,wasm.heights(),count).slice(),
    extentM,
  }
  idle = wasm
  return result
}
