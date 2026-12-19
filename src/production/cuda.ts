// `@dajiaohuang/orbcraft/production/cuda`: optional NVIDIA backend for Node/Bun
// batch production. Surface generation, brushes, mesh, normals, shading and
// rasterisation run as CUDA kernels; video frames go straight from VRAM into
// NVENC. Everything falls back to the Rust CPU path when the addon, driver or
// device is missing, and every result says which backend produced it.
import {writeFileSync} from 'node:fs'
import {defineElevationGrid, sampleElevation, type ElevationGrid} from '../core/elevationGrid'
import {cudaAddon, probeCuda, type CudaAddon, type CudaRendererHandle, type CudaSurfaceHandle} from '../native/cuda'
import {createRenderer} from './render'
import {prepare, recipe, type Production, type Recipe, type SurfaceOptions} from './scene'
import {isBuiltinPalette, paint} from './plugins'
import {frameCount} from './timeline'
import {cameraAt, editTable, lightTable, surfaceAngles} from './cudaContract'
import {builtins, type Exporter} from './encoders'
import {png} from './png'

export {probeCuda, type CudaProbe} from '../native/cuda'
export {cameraAt, lightTable, productionLight, spacePixel, surfaceAngles, editTable} from './cudaContract'

export type ProductionBackend = 'cuda' | 'cpu'

/** A custom elevation palette evaluated on the GPU: packed 0xRRGGBB colours at ascending stops in metres above sea level. */
export interface PaletteTable {
  colors: readonly number[]
  stops: readonly number[]
}
export interface CudaSurfaceOptions extends SurfaceOptions {
  palette?: PaletteTable
}

export interface CudaProduction extends Production {
  backend: ProductionBackend
  /** Device copy of the mesh; absent on the CPU fallback. */
  cuda?: CudaSurfaceHandle
  /** Release device memory. Safe to call more than once. */
  dispose(): void
}

const surfaces = new WeakMap<Production, CudaSurfaceHandle>()

function grid(n: number, visit: (vertex: number, lon: number, lat: number) => void) {
  const rows = n/2
  let vertex = 0
  for (let j = 0; j <= rows; j++) for (let i = 0; i < (j === 0 || j === rows ? 1 : n); i++) visit(vertex++, i*360/n-180, 90-j*180/rows)
}

function paletteArrays(table: PaletteTable) {
  const {colors, stops} = table
  if (colors.length !== stops.length || colors.length < 2 || colors.length > 64 ||
      !colors.every(c => Number.isInteger(c) && c >= 0 && c <= 0xffffff) ||
      !stops.every((s, i) => Number.isFinite(s) && (i === 0 || s > stops[i-1]))) throw RangeError('Invalid palette table')
  return {palette: Uint32Array.from(colors), stops: Float64Array.from(stops)}
}

/**
 * prepare() on the GPU. Same inputs and output as prepare(); illustrative
 * terrain is generated on the device, grids and samplers are sampled on the
 * host. Built-in palettes and colour callbacks are painted on the host with
 * the shared materials code; a PaletteTable is painted on the GPU.
 */
export function prepareCuda(input: Partial<Recipe> = {}, terrain?: ElevationGrid, options: CudaSurfaceOptions = {}): CudaProduction {
  const addon = cudaAddon()
  if (!addon) return Object.assign(prepare(input, terrain, options), {backend: 'cpu' as const, dispose() {}})
  if (terrain && options.sample) throw Error('Choose a grid or a custom sampler')
  if (options.palette && options.color) throw Error('Choose a palette table or a colour callback')
  const r = recipe(input)
  if (terrain) defineElevationGrid(terrain)
  const n = r.segments, count = 2+n*(n/2-1)
  let heights: Float64Array | undefined
  if (terrain || options.sample) {
    heights = new Float64Array(count)
    grid(n, (v, lon, lat) => {
      const h = terrain ? sampleElevation(terrain, lon, lat) : options.sample!(lon, lat)
      if (h !== null && !Number.isFinite(h)) throw RangeError('Invalid elevation')
      heights![v] = h ?? NaN
    })
  }
  const table = options.palette ? paletteArrays(options.palette) : {palette: new Uint32Array(0), stops: new Float64Array(0)}
  const surface = addon.CudaSurface.build(n, r.seed, r.radiusM, r.seaLevelM, r.exaggeration, surfaceAngles(n), heights,
    editTable(r), table.palette, table.stops)
  try {
    const data = surface.download()
    const elevations = data.elevations!
    let missing = 0
    for (let v = 0; v < count; v++) if (Number.isNaN(elevations[v])) missing++
    if (!options.palette) {
      const colors = data.colors
      grid(n, (v, lon, lat) => {
        const p = v*3, h = elevations[v]
        if (Number.isNaN(h)) { colors.fill(98, p, p+3); return }
        const height = h - r.seaLevelM
        if (options.color) {
          const rgb = options.color(height, lon, lat)
          if (!Number.isInteger(rgb) || rgb < 0 || rgb > 0xffffff) throw RangeError('Invalid surface color')
          colors[p] = rgb >> 16
          colors[p+1] = rgb >> 8
          colors[p+2] = rgb
        } else if (isBuiltinPalette(r.palette)) paint(colors, p, r.palette, height)
        else throw RangeError(`Unknown material ${r.palette}: the CUDA backend paints built-in palettes, a PaletteTable or options.color`)
      })
      surface.setColors(colors)
    }
    const scene: CudaProduction = {
      settings: r, backend: 'cuda', cuda: surface, extentM: data.extent, missing, elevations,
      mesh: {positions: data.positions, normals: data.normals, colors: data.colors, indices: data.indices},
      source: terrain ? 'project' : options.sample ? 'custom' : 'illustrative',
      dispose() { surfaces.delete(scene); surface.dispose() },
    }
    surfaces.set(scene, surface)
    return scene
  } catch (error) {
    surface.dispose()
    throw error
  }
}

function deviceSurface(addon: CudaAddon, scene: Production) {
  const own = surfaces.get(scene) ?? (scene as Partial<CudaProduction>).cuda
  if (own) return {surface: own, owned: false}
  const {positions, normals, colors, indices} = scene.mesh
  return {surface: addon.CudaSurface.upload(positions, normals, colors, indices, scene.extentM), owned: true}
}

export interface FrameRenderer {
  backend: ProductionBackend
  /** Why the CPU path was chosen, when it was. */
  reason?: string
  width: number
  height: number
  render(frame?: number): Uint8ClampedArray
  renderInto(out: Uint8ClampedArray, frame?: number): Uint8ClampedArray
  dispose(): void
}

/** Same frames as createRenderer(), rendered by CUDA. Throws when CUDA is unavailable. */
export function createCudaRenderer(scene: Production, width = scene.settings.width, height = scene.settings.height): FrameRenderer {
  const addon = cudaAddon()
  if (!addon) throw Error('CUDA unavailable: ' + (probeCuda().reason ?? 'unknown'))
  if (![width, height].every(v => Number.isInteger(v) && v > 0 && v <= 4096)) throw RangeError('Invalid frame dimensions')
  const {surface, owned} = deviceSurface(addon, scene)
  let native: CudaRendererHandle
  try { native = new addon.CudaRenderer(surface, width, height, lightTable()) }
  finally { if (owned) surface.dispose() }
  const r = scene.settings, camera = new Float64Array(6), size = width*height*4
  const background = r.background === 'transparent' ? 0 : 1
  function renderInto(out: Uint8ClampedArray, frame = 0) {
    if (out.length !== size) throw RangeError('Invalid target length')
    cameraAt(scene, frame, width, height, r, camera)
    native.renderInto(new Uint8Array(out.buffer, out.byteOffset, out.length), camera, r.seed, background)
    return out
  }
  return {backend: 'cuda', width, height, renderInto, render: (frame = 0) => renderInto(new Uint8ClampedArray(size), frame), dispose: () => native.dispose()}
}

/** CUDA when available (or required), otherwise the Rust CPU renderer. */
export function selectRenderer(scene: Production, options: {backend?: 'auto' | ProductionBackend, width?: number, height?: number} = {}): FrameRenderer {
  const {backend = 'auto', width = scene.settings.width, height = scene.settings.height} = options
  if (backend !== 'cpu') {
    const probe = probeCuda()
    if (probe.available) return createCudaRenderer(scene, width, height)
    if (backend === 'cuda') throw Error('CUDA unavailable: ' + probe.reason)
  }
  const cpu = createRenderer(scene, width, height)
  return {...cpu, backend: 'cpu', reason: backend === 'cpu' ? 'requested' : probeCuda().reason, dispose() {}}
}

export interface CudaVideoOptions {
  codec?: 'h264' | 'hevc' | 'av1'
  /** nvenc: frames stay in VRAM (default). ffmpeg: pinned readback into FFmpeg's *_nvenc encoder. */
  mode?: 'nvenc' | 'ffmpeg'
  /** NVENC constant-quality target, 0 to 51; lower is better. Default 19. */
  quality?: number
  /** NVENC preset P1 (fastest) to P7 (best). Default 4. */
  preset?: number
  /** Allow B-frames. Off by default so raw streams mux without reordering. */
  bframes?: boolean
  ffmpeg?: string
}

/**
 * Render a whole clip and encode it on a worker thread. Raw `.h264`, `.hevc`
 * and `.obu` outputs need no FFmpeg; containers (`.mp4`, `.mkv`, `.mov`) are
 * muxed by FFmpeg with stream copy, so it never re-encodes.
 */
export async function encodeCudaVideo(scene: Production, output: string, options: CudaVideoOptions = {}) {
  const addon = cudaAddon()
  if (!addon) throw Error('CUDA unavailable: ' + (probeCuda().reason ?? 'unknown'))
  const r = scene.settings, codec = options.codec ?? 'h264'
  if (!probeCuda().nvenc.includes(codec)) throw Error(`NVENC ${codec} unavailable: ` + (probeCuda().nvencReason ?? 'not reported by device'))
  if (options.quality !== undefined && !(Number.isInteger(options.quality) && options.quality >= 0 && options.quality <= 51)) throw RangeError('Invalid quality')
  const frames = frameCount(r), cameras = new Float64Array(6*frames)
  for (let i = 0; i < frames; i++) cameraAt(scene, i, r.width, r.height, r, cameras, 6*i)
  const {surface, owned} = deviceSurface(addon, scene)
  try {
    const stats = await addon.encode(surface, {width: r.width, height: r.height, fps: r.fps, seed: r.seed,
      background: r.background === 'transparent' ? 0 : 1, codec, mode: options.mode, quality: options.quality, preset: options.preset,
      bframes: options.bframes, output, ffmpeg: options.ffmpeg}, cameras, lightTable())
    return {...stats, backend: 'cuda' as const, encoder: options.mode === 'ffmpeg' ? `ffmpeg ${codec}_nvenc` : `nvenc ${codec}`}
  } finally { if (owned) surface.dispose() }
}

function video(filename: string, codec: 'h264' | 'hevc' | 'av1'): Exporter {
  return {filename, async write({scene, path}) {
    const probe = probeCuda()
    if (probe.available && probe.nvenc.includes(codec)) {
      const stats = await encodeCudaVideo(scene, path, {codec})
      return {backend: 'cuda', encoder: stats.encoder, device: probe.device, frames: stats.frames}
    }
    if (codec !== 'h264') throw Error(`NVENC ${codec} unavailable: ` + (probe.nvencReason ?? probe.reason ?? 'not reported'))
    // The built-in mp4 exporter is the CPU reference: Rust renderer + libx264.
    await builtins.mp4.write({scene, path, renderer: createRenderer(scene)})
    return {backend: 'cpu', encoder: 'ffmpeg libx264', reason: probe.reason ?? probe.nvencReason ?? 'NVENC h264 unavailable'}
  }}
}

/**
 * Exporters for createProducer(): `nvenc` (H.264 MP4, falls back to Rust CPU +
 * libx264 and says so in the manifest), `hevc` and `av1` (need NVENC), and
 * `cuda-png` (first frame rendered by CUDA, CPU fallback).
 */
export const cudaExporters = {
  nvenc: video('planet-nvenc.mp4', 'h264'),
  hevc: video('planet-hevc.mp4', 'hevc'),
  av1: video('planet-av1.mp4', 'av1'),
  'cuda-png': {filename: 'planet-cuda.png', async write({scene, path}) {
    const renderer = selectRenderer(scene)
    try {
      writeFileSync(path, png(renderer.width, renderer.height, renderer.render(0)), {flag: 'wx'})
      return {backend: renderer.backend, ...renderer.reason ? {reason: renderer.reason} : {}}
    } finally { renderer.dispose() }
  }},
} satisfies Record<string, Exporter>
