// Node: production frames on the native GPU through `native/wgpu` (wgpu on D3D12, Vulkan or Metal), running the WGSL
// of `./webgpuShaders`. The binary is optional: `nativeGpu()` says whether one is built and finds a hardware adapter;
// without it the callers fall back to the Rust/WASM raster (`createRenderer`). Video goes from the renderer's stdout
// straight into FFmpeg's stdin, so frames never pass through JavaScript.
import {spawn, execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {frameCount} from './timeline'
import type {Production} from './scene'
import type {Recipe} from './recipe'
import {CAMERA_BYTES, cameraUniforms, computeWgsl, renderWgsl, surfaceInputs, yuvWgsl} from './webgpuShaders'

export interface NativeGpuInfo {
  binary: string
  name: string
  backend: string
  type: string
}
export interface NativeGpuOptions {
  /** Path of `orbcraft-wgpu`. Default: $ORBCRAFT_WGPU, else native/wgpu/target/release of this package. */
  binary?: string
  /**
   * Multisampling, 4 or 1. Default 4 over the space backdrop, 1 on a transparent background (a resolved edge would
   * carry premultiplied colour in a straight-alpha frame; single samples match the Rust raster exactly).
   */
  samples?: 1 | 4
  signal?: AbortSignal
}

const exe = process.platform === 'win32' ? '.exe' : ''

/** Where the native renderer would be, whether or not it is built. */
export function nativeGpuBinary(binary?: string) {
  if (binary) return binary
  if (process.env.ORBCRAFT_WGPU) return process.env.ORBCRAFT_WGPU
  // src/production or dist: the package root is two levels up from either.
  for (const up of ['../../', '../']) {
    const path = fileURLToPath(new URL(up + 'native/wgpu/target/release/orbcraft-wgpu' + exe, import.meta.url))
    if (existsSync(path)) return path
  }
  return undefined
}

const probes = new Map<string, Promise<NativeGpuInfo | null>>()
/** The native renderer and its adapter, or null when it is not built or finds no hardware GPU. Cached per binary. */
export function nativeGpu(options: Pick<NativeGpuOptions, 'binary'> = {}): Promise<NativeGpuInfo | null> {
  const binary = nativeGpuBinary(options.binary)
  if (!binary || !existsSync(binary)) return Promise.resolve(null)
  let probe = probes.get(binary)
  if (!probe) {
    probe = new Promise(resolve => execFile(binary, ['--probe'], {windowsHide: true, timeout: 20000}, (error, stdout) => {
      if (error) return resolve(null)
      try {resolve({binary, ...JSON.parse(stdout)})} catch {resolve(null)}
    }))
    probes.set(binary, probe)
  }
  return probe
}

/** The request the native renderer reads on stdin for `frames` of a prepared scene, with its own mesh data. */
export function nativeRequest(scene: Production, frames: readonly number[], samples: 1 | 4 = 4, settings: Recipe = scene.settings, format: 'rgba' | 'yuv420p' = 'rgba'): Uint8Array {
  if (format === 'yuv420p' && (settings.width % 8 || settings.height % 2)) throw RangeError('yuv420p output needs a width divisible by 8')
  // The prepared heights already carry the edits, and the prepared colours any custom colouring: send both.
  const r = {...settings, edits: []}
  const inputs = surfaceInputs(r, scene.elevations, scene.mesh.colors)
  const text = new TextEncoder()
  const blobs = [text.encode(computeWgsl), text.encode(renderWgsl), new Uint8Array(inputs.params), new Uint8Array(inputs.tables),
    inputs.heights ? new Uint8Array(inputs.heights.buffer) : new Uint8Array(0), inputs.colors ? new Uint8Array(inputs.colors.buffer) : new Uint8Array(0),
    format === 'yuv420p' ? text.encode(yuvWgsl) : new Uint8Array(0)]
  const size = 40 + blobs.reduce((s, b) => s + 4 + b.length, 0) + 4 + frames.length * (CAMERA_BYTES + 4)
  const out = new Uint8Array(size), view = new DataView(out.buffer)
  out.set([79, 67, 87, 71])
  let o = 4
  const u32 = (v: number) => {view.setUint32(o, v, true); o += 4}
  for (const v of [1, settings.width, settings.height, samples, inputs.count, inputs.faces, inputs.rows * inputs.segments, inputs.heights ? 0 : 1, frames.length]) u32(v)
  for (const b of blobs) {u32(b.length); out.set(b, o); o += b.length}
  view.setFloat32(o, inputs.radiusM, true); o += 4
  const camera = new ArrayBuffer(CAMERA_BYTES), bytes = new Uint8Array(camera)
  for (const frame of frames) {
    const sky = cameraUniforms(settings, frame, settings.width, settings.height, camera)
    out.set(bytes, o)
    o += CAMERA_BYTES
    u32(sky ? 1 : 0)
  }
  return out
}

function launch(binary: string, request: Uint8Array, command: readonly string[] = []) {
  const child = spawn(binary, command.length ? ['--', ...command] : [], {stdio: ['pipe', command.length ? 'ignore' : 'pipe', 'pipe'], windowsHide: true})
  let stderr = ''
  child.stderr!.on('data', d => {stderr += d})
  child.stdin!.on('error', () => {})
  child.stdin!.end(request)
  const done = once(child, 'close').then(([code]) => {if (code !== 0) throw Error('orbcraft-wgpu failed (' + code + '): ' + stderr.trim())})
  return {child, done}
}

/**
 * Render frames of a prepared scene on the native GPU and hand each to `onFrame` (RGBA rows top to bottom, or planar
 * yuv420p with `format`; the array is reused after the callback settles). Throws when the renderer is missing: check `nativeGpu()` first.
 */
export async function renderNative(scene: Production, frames: readonly number[], onFrame: (pixels: Uint8Array, frame: number) => void | Promise<void>,
  options: NativeGpuOptions & {format?: 'rgba' | 'yuv420p'} = {}) {
  const info = await nativeGpu(options)
  if (!info) throw Error('No native GPU renderer')
  const {width, height} = scene.settings, format = options.format ?? 'rgba', size = width * height * (format === 'rgba' ? 4 : 1.5)
  const {child, done} = launch(info.binary, nativeRequest(scene, frames, options.samples ?? (scene.settings.background === 'transparent' ? 1 : 4), scene.settings, format))
  const abort = () => child.kill()
  options.signal?.addEventListener('abort', abort, {once: true})
  try {
    const pixels = new Uint8Array(size)
    let filled = 0, k = 0
    for await (const chunk of child.stdout! as AsyncIterable<Uint8Array>) {
      let at = 0
      while (at < chunk.length) {
        const n = Math.min(size - filled, chunk.length - at)
        pixels.set(chunk.subarray(at, at + n), filled)
        filled += n
        at += n
        if (filled === size) {
          await onFrame(pixels, frames[k++])
          filled = 0
        }
      }
    }
    await done
    options.signal?.throwIfAborted()
    if (k !== frames.length) throw Error('orbcraft-wgpu returned ' + k + ' of ' + frames.length + ' frames')
  } finally {
    options.signal?.removeEventListener('abort', abort)
    if (child.exitCode === null) child.kill()
  }
}

/**
 * Encode the whole clip with FFmpeg from the native GPU: the renderer's stdout is FFmpeg's stdin. `codec` are FFmpeg
 * output arguments (as the `mp4` and `webm` exporters of `./node` use). Resolves false, doing nothing, when there is
 * no native GPU, so that the caller can fall back to the CPU raster.
 */
export async function encodeNative(scene: Production, path: string, codec: readonly string[], options: NativeGpuOptions & {single?: boolean, ffmpeg?: string} = {}): Promise<boolean> {
  const info = await nativeGpu(options)
  if (!info) return false
  const {width, height, fps} = scene.settings
  const frames = Array.from({length: options.single ? 1 : frameCount(scene.settings)}, (_, i) => i)
  // Opaque 4:2:0 outputs take planar YUV made on the GPU: 2.67 times fewer bytes through the pipe and no conversion in
  // FFmpeg. Outputs with alpha or other sampling take RGBA.
  const at = codec.indexOf('-pix_fmt'), yuv = at >= 0 && codec[at + 1] === 'yuv420p' && width % 8 === 0 && height % 2 === 0
  const samples = options.samples ?? (scene.settings.background === 'transparent' ? 1 : 4)
  // The renderer spawns FFmpeg and writes into its stdin itself: no relay through this process.
  const {child, done} = launch(info.binary, nativeRequest(scene, frames, samples, scene.settings, yuv ? 'yuv420p' : 'rgba'), [options.ffmpeg ?? 'ffmpeg', '-v', 'error', '-n', '-f', 'rawvideo',
    '-pix_fmt', yuv ? 'yuv420p' : 'rgba', '-s', width + 'x' + height, '-r', String(fps), '-i', 'pipe:0', '-an', ...codec, path])
  const abort = () => child.kill()
  options.signal?.addEventListener('abort', abort, {once: true})
  try {
    await done
    options.signal?.throwIfAborted()
    return true
  } catch (error) {
    abort()
    throw error
  } finally {
    options.signal?.removeEventListener('abort', abort)
  }
}
