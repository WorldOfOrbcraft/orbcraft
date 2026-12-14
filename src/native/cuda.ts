// Node/Bun loader for the optional CUDA addon built from native/cuda.
// The addon is not shipped in the npm package: build it with
// `bun native/cuda/build.ts addon` (Rust toolchain, NVIDIA driver; no CUDA
// Toolkit) or point ORBCRAFT_CUDA_ADDON at a prebuilt .node file.
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

export interface CudaProbe {
  available: boolean
  /** Why the backend is unavailable: no addon, no driver, no device, or JIT failure. */
  reason?: string
  device?: string
  computeCapability?: string
  /** CUDA driver API version, e.g. 13030 for 13.3. */
  driverVersion?: number
  memoryBytes?: number
  multiprocessors?: number
  /** Virtual architecture of the PTX the driver JIT-compiled. */
  ptx?: string
  /** NVENC codecs this device reports. Empty when NVENC is missing. */
  nvenc: ('h264' | 'hevc' | 'av1')[]
  nvencReason?: string
  /** Absolute path of the loaded addon. */
  addon?: string
}

export interface CudaSurfaceData {
  positions: Float32Array
  normals: Float32Array
  colors: Uint8Array
  indices: Uint32Array
  elevations?: Float64Array
  extent: number
}

export interface CudaSurfaceHandle {
  readonly extent: number
  readonly vertices: number
  setColors(colors: Uint8Array): void
  download(): CudaSurfaceData
  dispose(): void
}

export interface CudaRendererHandle {
  renderInto(out: Uint8Array, camera: Float64Array, seed: number, background: number): void
  dispose(): void
}

export interface CudaEncodeOptions {
  width: number
  height: number
  fps: number
  seed: number
  background: number
  codec: 'h264' | 'hevc' | 'av1'
  mode?: 'nvenc' | 'ffmpeg'
  quality?: number
  preset?: number
  bframes?: boolean
  output: string
  ffmpeg?: string
}

/** Median GPU milliseconds per render stage (CUDA events). */
export interface CudaFrameProfile {
  background: number
  project: number
  depth: number
  resolve: number
  readback: number
  total: number
}

export interface CudaAddon {
  probe(): Omit<CudaProbe, 'addon'>
  profile(surface: CudaSurfaceHandle, width: number, height: number, camera: Float64Array, light: Float64Array, seed: number,
    background: number, iterations: number): CudaFrameProfile
  memory(): [free: number, total: number]
  CudaSurface: {
    upload(positions: Float32Array, normals: Float32Array, colors: Uint8Array, indices: Uint32Array, extent: number): CudaSurfaceHandle
    build(segments: number, seed: number, radius: number, sea: number, exaggeration: number, angles: Float64Array,
      heights: Float64Array | undefined | null, edits: Float64Array, palette: Uint32Array, stops: Float64Array): CudaSurfaceHandle
  }
  CudaRenderer: new (surface: CudaSurfaceHandle, width: number, height: number, light: Float64Array) => CudaRendererHandle
  encode(surface: CudaSurfaceHandle, options: CudaEncodeOptions, cameras: Float64Array, light: Float64Array):
    Promise<{frames: number, bytes: number, milliseconds: number}>
}

export const cudaAddonName = `orbcraft-cuda.${process.platform}-${process.arch}.node`

function candidates() {
  const list: string[] = []
  if (process.env.ORBCRAFT_CUDA_ADDON) list.push(process.env.ORBCRAFT_CUDA_ADDON)
  // Source checkout (src/native) or built package (dist/): walk up to native/cuda/build.
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    list.push(join(dir, 'native', 'cuda', 'build', cudaAddonName))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return list
}

let loaded: {addon?: CudaAddon, path?: string, reason?: string} | undefined

/** Load once. Never throws: a missing addon is reported as a reason. */
export function loadCudaAddon(): {addon?: CudaAddon, path?: string, reason?: string} {
  if (loaded) return loaded
  if (process.env.ORBCRAFT_CUDA === '0') return loaded = {reason: 'Disabled by ORBCRAFT_CUDA=0'}
  const require = createRequire(import.meta.url)
  const tried: string[] = []
  for (const path of candidates()) {
    if (!existsSync(path)) { tried.push(path); continue }
    try {
      return loaded = {addon: require(path) as CudaAddon, path}
    } catch (error) {
      return loaded = {reason: `Cannot load ${path}: ${(error as Error).message}`}
    }
  }
  return loaded = {reason: `CUDA addon not built (${cudaAddonName}); run bun native/cuda/build.ts addon`}
}

let probed: CudaProbe | undefined

/** Capability report: addon, driver, device, PTX JIT and NVENC are each checked for real. */
export function probeCuda(): CudaProbe {
  if (probed) return probed
  const {addon, path, reason} = loadCudaAddon()
  if (!addon) return probed = {available: false, reason, nvenc: []}
  const report = addon.probe()
  return probed = {...report, nvenc: report.nvenc ?? [], addon: path}
}

/** The addon when the device is usable, else undefined. */
export function cudaAddon(): CudaAddon | undefined {
  return probeCuda().available ? loadCudaAddon().addon : undefined
}
