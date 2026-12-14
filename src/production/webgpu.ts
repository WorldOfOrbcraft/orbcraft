// WebGPU production renderer. The CPU sends a recipe (and, optionally, elevations); compute shaders generate the
// illustrative relief, apply brush edits, place and colour the vertices, find the extent, build the normals and the
// index buffer. The render pass draws the space backdrop and the planet with the lighting of `./light`, and frames come
// back through a ring of mapAsync buffers or go straight to a canvas for WebCodecs. The WebGL2 renderer (`./gpu`) and
// the Rust raster (`./render`) remain the fallbacks; the three share the surface contract of `./scene` (vertex order,
// face order, extent) and the light table, and `tests/browser/production.spec.ts` compares them.
import {recipe, type Recipe} from './recipe'
import {CAMERA_BYTES, cameraUniforms, computeWgsl, renderWgsl, surfaceInputs} from './webgpuShaders'
import type {Surface} from './scene'

export interface WebGpuRendererOptions {
  /**
   * Elevations in metres above the input datum, one per vertex in the order of `prepare` (north pole, rows of
   * `segments` from 90° N, south pole); NaN where there is no coverage. Without them the relief is the illustrative
   * noise of `prepare`, generated on the GPU.
   */
  elevations?: ArrayLike<number>
  /**
   * Albedo, three channels per vertex (as `Production.mesh.colors`), replacing the palette of the recipe. With
   * `elevations` (after edits; pass a recipe without edits) this draws any prepared scene, custom colours included.
   */
  colors?: ArrayLike<number>
  /** Canvas to show frames on (and to wrap in a VideoFrame). Default: a new OffscreenCanvas; null for none. */
  canvas?: HTMLCanvasElement | OffscreenCanvas | null
  /** Multisampling: 4 (default, as the WebGL2 canvas) or 1. */
  samples?: 1 | 4
  /** An existing device to share. It is not destroyed by `dispose`. */
  device?: GPUDevice
}
export interface WebGpuMesh extends Surface {
  /** Heights after brush edits, metres; NaN where missing. */
  elevations: Float32Array
  extentM: number
}
export interface WebGpuRenderer {
  readonly backend: 'webgpu'
  readonly adapter: string
  readonly width: number
  readonly height: number
  readonly settings: Recipe
  readonly canvas: HTMLCanvasElement | OffscreenCanvas | null
  /** Draw a frame to the canvas (if any). */
  draw(frame?: number, settings?: Recipe): void
  /** Draw a frame and read it back, rows top to bottom (RGBA, straight alpha). */
  read(frame?: number, out?: Uint8Array, settings?: Recipe): Promise<Uint8Array>
  /** Draw frames in order with `depth` readbacks in flight; the array handed to `onFrame` is reused after it settles. */
  stream(frames: Iterable<number>, onFrame: (pixels: Uint8Array, frame: number) => void | Promise<void>, options?: {depth?: number, signal?: AbortSignal, settings?: Recipe}): Promise<void>
  /** Resolves when the GPU has finished all submitted work. */
  finish(): Promise<void>
  /** The generated surface, copied back to the CPU (for exports and consistency tests). */
  mesh(): Promise<WebGpuMesh>
  dispose(): void
}

// WebGPU flag values, inlined so that the module loads where the GPU* globals are missing (Node, older type libraries).
const S = {MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128} as const
const T = {COPY_SRC: 1, COPY_DST: 2, RENDER_ATTACHMENT: 16} as const
const STAGE = {VERTEX: 1, FRAGMENT: 2, COMPUTE: 4} as const, MAP_READ = 1

/** Whether `navigator.gpu` exists. An adapter may still be refused: `createWebGpuRenderer` then returns null. */
export function hasWebGpu() {
  return typeof navigator !== 'undefined' && !!(navigator as Navigator & {gpu?: GPU}).gpu
}

/**
 * A WebGPU renderer for a recipe, or null where WebGPU or an adapter is missing (use `createGpuRenderer` or
 * `createRenderer`). Custom colour callbacks of `prepare` do not run on the GPU: colour comes from the recipe's palette.
 */
export async function createWebGpuRenderer(input: Partial<Recipe>, options: WebGpuRendererOptions = {}): Promise<WebGpuRenderer | null> {
  const r = recipe(input)
  if (!hasWebGpu()) return null
  const gpu = (navigator as Navigator & {gpu: GPU}).gpu
  let device = options.device, adapterName = 'shared device'
  if (!device) {
    const adapter = await gpu.requestAdapter({powerPreference: 'high-performance'})
    if (!adapter) return null
    adapterName = [adapter.info?.vendor, adapter.info?.architecture, adapter.info?.description].filter(Boolean).join(' ') || 'unknown'
    try {device = await adapter.requestDevice()}
    catch {return null}
  }
  const dev = device, owned = !options.device
  const n = r.segments, rows = n / 2, count = 2 + n * (rows - 1), faces = (count - 2) * 2
  const {width, height} = r, samples = options.samples ?? 4
  const elevations = options.elevations
  const disposables: {destroy(): void}[] = []
  const buffer = (size: number, usage: number) => {
    const b = dev.createBuffer({size: Math.max(16, Math.ceil(size / 4) * 4), usage})
    disposables.push(b)
    return b
  }
  const inputs = surfaceInputs(r, elevations, options.colors)
  const {params, tables} = inputs
  const paramBuffer = buffer(64, S.UNIFORM | S.COPY_DST)
  const tableBuffer = buffer(tables.byteLength, S.STORAGE | S.COPY_DST)
  const heightBuffer = buffer(count * 4, S.STORAGE | S.COPY_DST | S.COPY_SRC)
  const positionBuffer = buffer(count * 16, S.STORAGE | S.VERTEX | S.COPY_SRC)
  const normalBuffer = buffer(count * 16, S.STORAGE | S.VERTEX | S.COPY_SRC)
  const colorBuffer = buffer(count * 4, S.STORAGE | S.VERTEX | S.COPY_SRC | S.COPY_DST)
  const indexBuffer = buffer(faces * 12, S.STORAGE | S.INDEX | S.COPY_SRC)
  const extentBuffer = buffer(4, S.STORAGE | S.COPY_DST | S.COPY_SRC)
  dev.queue.writeBuffer(paramBuffer, 0, params)
  dev.queue.writeBuffer(tableBuffer, 0, tables)
  dev.queue.writeBuffer(extentBuffer, 0, new Float32Array([r.radiusM]))
  if (inputs.heights) dev.queue.writeBuffer(heightBuffer, 0, inputs.heights)
  if (inputs.colors) dev.queue.writeBuffer(colorBuffer, 0, inputs.colors)

  const computeModule = dev.createShaderModule({code: computeWgsl})
  const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({binding, visibility: STAGE.COMPUTE, buffer: {type}})
  const computeLayout = dev.createBindGroupLayout({entries: [storage(0, 'uniform'), storage(1, 'read-only-storage'),
    ...[2, 3, 4, 5, 6, 7].map(b => storage(b, 'storage'))]})
  const computeGroup = dev.createBindGroup({layout: computeLayout, entries: [paramBuffer, tableBuffer, heightBuffer, positionBuffer,
    normalBuffer, colorBuffer, indexBuffer, extentBuffer].map((b, binding) => ({binding, resource: {buffer: b}}))})
  const pipelineLayout = dev.createPipelineLayout({bindGroupLayouts: [computeLayout]})
  const kernels = await Promise.all(['generate', 'surface', 'normal', 'connect'].map(entryPoint =>
    dev.createComputePipelineAsync({layout: pipelineLayout, compute: {module: computeModule, entryPoint}})))
  {
    const encoder = dev.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setBindGroup(0, computeGroup)
    const groups = Math.ceil(count / 64)
    if (!elevations) {pass.setPipeline(kernels[0]); pass.dispatchWorkgroups(groups)}
    pass.setPipeline(kernels[1]); pass.dispatchWorkgroups(groups)
    pass.setPipeline(kernels[2]); pass.dispatchWorkgroups(groups)
    pass.setPipeline(kernels[3]); pass.dispatchWorkgroups(Math.ceil(rows * n / 64))
    pass.end()
    dev.queue.submit([encoder.finish()])
  }

  // Render targets: multisampled colour and depth, resolved into a texture the readback and the canvas copy from.
  const format: GPUTextureFormat = 'rgba8unorm'
  const texture = (usage: number, f: GPUTextureFormat, sampleCount: number) => {
    const t = dev.createTexture({size: [width, height], format: f, usage, sampleCount})
    disposables.push(t)
    return t
  }
  const resolved = texture(T.RENDER_ATTACHMENT | T.COPY_SRC, format, 1)
  const msaa = samples > 1 ? texture(T.RENDER_ATTACHMENT, format, samples) : null
  const depthTexture = texture(T.RENDER_ATTACHMENT, 'depth24plus', samples)
  const canvas = options.canvas === undefined ? (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null) : options.canvas
  let context: GPUCanvasContext | null = null
  if (canvas) {
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, {width, height})
    context = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!context) throw Error('Cannot create a WebGPU canvas context')
    context.configure({device: dev, format, usage: T.RENDER_ATTACHMENT | T.COPY_DST, alphaMode: 'premultiplied'})
  }
  const renderModule = dev.createShaderModule({code: renderWgsl})
  const cameraBuffer = buffer(96, S.UNIFORM | S.COPY_DST)
  const renderLayout = dev.createBindGroupLayout({entries: [
    {binding: 0, visibility: STAGE.VERTEX | STAGE.FRAGMENT, buffer: {type: 'uniform'}},
    {binding: 1, visibility: STAGE.VERTEX, buffer: {type: 'read-only-storage'}}]})
  const renderGroup = dev.createBindGroup({layout: renderLayout, entries: [{binding: 0, resource: {buffer: cameraBuffer}}, {binding: 1, resource: {buffer: extentBuffer}}]})
  const layout = dev.createPipelineLayout({bindGroupLayouts: [renderLayout]})
  const multisample = {count: samples}
  const [planet, sky] = await Promise.all([
    dev.createRenderPipelineAsync({layout, multisample,
      vertex: {module: renderModule, entryPoint: 'planet', buffers: [
        {arrayStride: 16, attributes: [{shaderLocation: 0, offset: 0, format: 'float32x4'}]},
        {arrayStride: 16, attributes: [{shaderLocation: 1, offset: 0, format: 'float32x4'}]},
        {arrayStride: 4, attributes: [{shaderLocation: 2, offset: 0, format: 'unorm8x4'}]}]},
      fragment: {module: renderModule, entryPoint: 'lit', targets: [{format}]},
      primitive: {topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back'},
      depthStencil: {format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less'}}),
    dev.createRenderPipelineAsync({layout, multisample,
      vertex: {module: renderModule, entryPoint: 'fullscreen'},
      fragment: {module: renderModule, entryPoint: 'sky', targets: [{format}]},
      primitive: {topology: 'triangle-list'},
      depthStencil: {format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always'}}),
  ])
  const camera = new ArrayBuffer(CAMERA_BYTES)
  const bytesPerRow = Math.ceil(width * 4 / 256) * 256, frameBytes = width * height * 4
  let disposed = false

  function encodeFrame(frame: number, settings: Recipe, readback?: GPUBuffer) {
    if (disposed) throw Error('WebGPU renderer unavailable')
    const drawSky = cameraUniforms(settings, frame, width, height, camera)
    dev.queue.writeBuffer(cameraBuffer, 0, camera)
    const encoder = dev.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{view: (msaa ?? resolved).createView(), resolveTarget: msaa ? resolved.createView() : undefined,
        clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: msaa ? 'discard' : 'store'}],
      depthStencilAttachment: {view: depthTexture.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard'}})
    pass.setBindGroup(0, renderGroup)
    if (drawSky) {pass.setPipeline(sky); pass.draw(3)}
    pass.setPipeline(planet)
    pass.setVertexBuffer(0, positionBuffer)
    pass.setVertexBuffer(1, normalBuffer)
    pass.setVertexBuffer(2, colorBuffer)
    pass.setIndexBuffer(indexBuffer, 'uint32')
    pass.drawIndexed(faces * 3)
    pass.end()
    if (context) encoder.copyTextureToTexture({texture: resolved}, {texture: context.getCurrentTexture()}, [width, height])
    if (readback) encoder.copyTextureToBuffer({texture: resolved}, {buffer: readback, bytesPerRow}, [width, height])
    dev.queue.submit([encoder.finish()])
  }
  const copyOut = (mapped: ArrayBuffer, out: Uint8Array) => {
    const src = new Uint8Array(mapped)
    if (bytesPerRow === width * 4) out.set(src.subarray(0, frameBytes))
    else for (let y = 0; y < height; y++) out.set(src.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4)
  }
  const readBuffers: GPUBuffer[] = []
  const readBuffer = (i: number) => readBuffers[i] ??= buffer(bytesPerRow * height, S.MAP_READ | S.COPY_DST)

  const self: WebGpuRenderer = {
    backend: 'webgpu', adapter: adapterName, width, height, settings: r, canvas,
    draw(frame = 0, settings = r) {encodeFrame(frame, settings)},
    async read(frame = 0, out = new Uint8Array(frameBytes), settings = r) {
      if (out.length !== frameBytes) throw RangeError('Invalid target length')
      const target = readBuffer(0)
      encodeFrame(frame, settings, target)
      await target.mapAsync(MAP_READ)
      try {copyOut(target.getMappedRange(), out)} finally {target.unmap()}
      return out
    },
    async stream(frames, onFrame, streamOptions = {}) {
      const depth = Math.max(1, Math.min(8, Math.floor(streamOptions.depth ?? 3)))
      const pending: (Promise<void> | null)[] = Array(depth).fill(null), labels: number[] = []
      const pixels = new Uint8Array(frameBytes)
      const drain = async (slot: number) => {
        const p = pending[slot]
        if (!p) return
        pending[slot] = null
        await p
        const target = readBuffer(slot)
        try {copyOut(target.getMappedRange(), pixels)} finally {target.unmap()}
        await onFrame(pixels, labels[slot])
      }
      let k = 0
      try {
        for (const frame of frames) {
          streamOptions.signal?.throwIfAborted()
          const slot = k++ % depth
          await drain(slot)
          const target = readBuffer(slot)
          encodeFrame(frame, streamOptions.settings ?? r, target)
          labels[slot] = frame
          pending[slot] = target.mapAsync(MAP_READ)
        }
        for (let i = 0; i < depth; i++) await drain((k + i) % depth)
      } finally {
        await Promise.allSettled(pending.filter(Boolean) as Promise<void>[])
        readBuffers.forEach(b => b.mapState === 'mapped' && b.unmap())
      }
    },
    finish: () => dev.queue.onSubmittedWorkDone(),
    async mesh() {
      const sizes = [count * 16, count * 16, count * 4, faces * 12, count * 4, 4]
      const sources = [positionBuffer, normalBuffer, colorBuffer, indexBuffer, heightBuffer, extentBuffer]
      const staging = sizes.map(size => buffer(size, S.MAP_READ | S.COPY_DST))
      const encoder = dev.createCommandEncoder()
      sources.forEach((source, i) => encoder.copyBufferToBuffer(source, 0, staging[i], 0, sizes[i]))
      dev.queue.submit([encoder.finish()])
      await Promise.all(staging.map(b => b.mapAsync(MAP_READ)))
      const copy = staging.map(b => b.getMappedRange().slice(0))
      staging.forEach(b => b.destroy())
      const p4 = new Float32Array(copy[0]), n4 = new Float32Array(copy[1]), c4 = new Uint8Array(copy[2])
      const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), colors = new Uint8Array(count * 3)
      for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
        positions[3 * i + k] = p4[4 * i + k]
        normals[3 * i + k] = n4[4 * i + k]
        colors[3 * i + k] = c4[4 * i + k]
      }
      return {positions, normals, colors, indices: new Uint32Array(copy[3]), elevations: new Float32Array(copy[4]), extentM: new Float32Array(copy[5])[0]}
    },
    dispose() {
      if (disposed) return
      disposed = true
      context?.unconfigure()
      disposables.forEach(d => d.destroy())
      if (owned) dev.destroy()
    },
  }
  return self
}
