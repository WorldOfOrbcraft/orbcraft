// GPU raster layers on a flat map: the inverse of a projection (`inverseShader`) run once per pixel to find the point of
// the sphere, then every raster layer sampled at that point in the same pass, composited in order. Written for what a
// map does between frames: the camera moves while the rasters stay, or one tile of a raster is edited.
//
// What it saves, by where a frame's cost goes (measured: docs/gpu-0280.md, tools/perf/gpu-0280.ts):
//  - the inverse is the expensive part of a pixel, and it is evaluated once per pass for up to `batchSize` layers, not
//    once per layer (draw calls, texture binds and program switches fall with it);
//  - a raster is uploaded once: the same array in a new layer object is the same texture, a replaced array of the same
//    size reuses the storage, and `invalidate(id, rect)` sends the changed rectangle alone (rectangles coalesced);
//  - an unchanged frame (same camera, viewport, layers, nothing invalidated) draws nothing;
//  - GL state (program, texture units, blend, viewport) and uniform values are set only when they differ; the full
//    screen triangle needs no buffer, so there is no vertex data to upload or restore.
// A lost context drops every GL object and the next frame after `webglcontextrestored` rebuilds them from the rasters
// the caller still holds (this module keeps references, never copies). `dispose` deletes everything it made.
import type {Camera, Viewport} from '../core/types'
import {createViewportContext, observeContextLoss} from '../core/canvasContext'
import {inverseShader, inverseUniforms} from './shader'
import type {GlslInverse} from './types'

/** Straight-alpha RGBA8 pixels, row-major, the first row at the north edge (`ImageData` fits). */
export interface GpuRaster {readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray; readonly filter?: 'linear' | 'nearest'}
/** A raster: pixels (partial updates through `invalidate`), or a browser image source (whole-image updates only). */
export type GpuRasterSource = GpuRaster | ImageBitmap | HTMLCanvasElement | OffscreenCanvas

export interface GpuMapLayer {
  /** Unique among the layers of one `setLayers`; the key of `invalidate`. */
  id: string
  raster: GpuRasterSource
  /**
   * The outer edges of the raster in degrees, [west, south, east, north] (a pixel is an area, not a point). A raster that
   * crosses the antimeridian has east beyond 180; the width, east − west, is at most 360. The latitude is linear in the
   * rows (plate carrée); a raster in another projection is not resampled here.
   */
  bounds: readonly [number, number, number, number]
  /** 0 … 1, default 1. A layer with no opacity is not drawn, not uploaded, and costs no texture unit. */
  opacity?: number
  /** Default true. */
  visible?: boolean
  /** Change it to upload the whole raster again when its pixels changed in place without `invalidate`. */
  revision?: number
}

export interface PixelRect {x: number; y: number; width: number; height: number}

export interface GpuMapLayersOptions {
  /** Layers per pass, 1 … 8 and at most the texture units the GPU has; default 8. 1 is one pass per layer (the baseline). */
  batchSize?: number
  /** Texture filtering of every raster; default 'linear'. There are no mipmaps: a raster minified far past 2:1 aliases. */
  filter?: 'linear' | 'nearest'
  /**
   * Keep the drawing buffer after it is shown (default true). Needed to skip unchanged frames; with false every `render`
   * draws, because the browser clears the buffer once it has been shown.
   */
  preserveDrawingBuffer?: boolean
  /** Called with the reason when the GPU path is not available or stops being: draw on the CPU (`invertPoint`) then. */
  onFallback?(reason: GpuMapLayersFallback, detail?: string): void
  /** Called after the context is restored and the resources are rebuildable: draw a frame. */
  onRestored?(): void
}
export type GpuMapLayersFallback = 'no-webgl2' | 'canvas-in-use' | 'gpu-error'
export type GpuMapLayersStatus = 'ready' | 'lost' | 'failed' | 'disposed'

/** Counters since creation (or `resetStats`): what the GPU was asked to do, not how long it took. */
export interface GpuMapLayersStats {
  frames: number
  /** Calls of `render` that returned without drawing because nothing had changed. */
  skipped: number
  /** `drawArrays` calls. */
  draws: number
  programBuilds: number
  textureAllocations: number
  /** Allocations avoided by reusing the storage of a released texture of the same size. */
  textureReuses: number
  /** `texSubImage2D` calls, of rectangles or whole rasters. */
  uploads: number
  uploadedBytes: number
  textureBinds: number
  uniformCalls: number
  /** Uniform sets skipped because the value was already there. */
  uniformSkips: number
}

export interface GpuMapLayers {
  readonly status: GpuMapLayersStatus
  readonly stats: Readonly<GpuMapLayersStats>
  resetStats(): void
  /** The layers from bottom to top. Only what differs from the last call is acted on (nothing is uploaded here). */
  setLayers(layers: readonly GpuMapLayer[]): void
  /** The pixels of a layer's raster changed in place: all of them, or `rect` (raster pixels). Uploaded by the next `render`. */
  invalidate(id: string, rect?: PixelRect): void
  /** Draws the map for `camera` in `viewport` (CSS pixels; the canvas is `viewport` × the pixel ratio). True if it drew. */
  render(camera: Camera, viewport: Viewport, options?: {force?: boolean}): boolean
  dispose(): void
}

const PASS_LIMIT = 8
const MAX_RECTS = 8
const owners = new WeakSet<HTMLCanvasElement>()

/**
 * The rectangles to upload for the changed rectangles of a raster: clamped, empty ones dropped, neighbours merged while
 * the union is at most 25% larger than the two together, merged further by least growth down to `maxRects`, and one
 * whole-raster rectangle when they cover half of it.
 */
export function coalescePixelRects(rects: readonly PixelRect[], width: number, height: number, maxRects = MAX_RECTS): PixelRect[] {
  let list: PixelRect[] = []
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y))
    const x1 = Math.min(width, Math.ceil(r.x + r.width)), y1 = Math.min(height, Math.ceil(r.y + r.height))
    if (x1 > x0 && y1 > y0) list.push({x: x0, y: y0, width: x1 - x0, height: y1 - y0})
  }
  const area = (r: PixelRect) => r.width * r.height
  const union = (a: PixelRect, b: PixelRect): PixelRect => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
    return {x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y}
  }
  for (;;) {
    let best = Infinity, bi = 0, bj = 0
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const growth = area(union(list[i], list[j])) - area(list[i]) - area(list[j])
      if (growth < best) {best = growth; bi = i; bj = j}
    }
    if (best === Infinity) break
    const u = union(list[bi], list[bj])
    // Merge when the union wastes little (overlap gives negative growth), or when there are too many rectangles.
    if (best > .25 * (area(list[bi]) + area(list[bj])) && list.length <= maxRects) break
    list = list.filter((_, k) => k !== bi && k !== bj).concat(u)
  }
  return list.reduce((sum, r) => sum + area(r), 0) >= width * height / 2 ? [{x: 0, y: 0, width, height}] : list
}

const VERTEX = `#version 300 es
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}`

// One layer of the pass: sampled at the point of the sphere the inverse found, over what the layers below made.
// Level zero is explicit because pixels outside the projection return early. Global layers wrap at the meridian.
// A regional use of the same texture clamps to the first and last texel centres instead.
function fragmentSource(inverse: GlslInverse, passLayers: number) {
  let samplers = '', body = ''
  for (let i = 0; i < passLayers; i++) {
    samplers += `uniform sampler2D tex${i};`
    body += `if(alpha[${i}]>0.){
vec4 b=box[${i}];
float u=mod(ll.x-b.x,360.)*abs(b.y),v=(b.z-ll.y)*b.w;
float edge=b.y<0.?0.:.5/float(textureSize(tex${i},0).x);
vec4 c=textureLod(tex${i},vec2(clamp(u,edge,1.-edge),v),0.);
float a=c.a*alpha[${i}]*step(u,1.)*step(0.,v)*step(v,1.);
acc=vec4(c.rgb*a,a)+acc*(1.-a);}\n`
  }
  return `#version 300 es
precision highp float;
uniform vec3 screen;uniform vec2 origin;uniform mat3 rotation;uniform vec3 view;
uniform vec4 box[${passLayers}];uniform float alpha[${passLayers}];${samplers}
out vec4 o;
${inverseShader(inverse)}
void main(){
vec2 ll;vec4 acc=vec4(0.);
if(!orbcraftInverse(vec2(gl_FragCoord.x,view.x-gl_FragCoord.y)*view.yz,screen,origin,rotation,ll)){o=acc;return;}
${body}o=acc;}`
}

interface Entry {
  raster: GpuRasterSource
  width: number
  height: number
  texture: WebGLTexture | null
  /** The whole raster must be uploaded; else `rects` are the changed parts (empty: clean). */
  full: boolean
  rects: PixelRect[]
  refs: number
}
interface Layer {
  id: string
  entry: Entry
  bounds: readonly [number, number, number, number]
  opacity: number
  visible: boolean
  revision: number
}
interface Program {
  program: WebGLProgram
  size: number
  locations: Map<string, WebGLUniformLocation | null>
  last: Map<string, Float32Array>
}

const sourceSize = (raster: GpuRasterSource) => ({width: raster.width, height: raster.height})
const isPixels = (raster: GpuRasterSource): raster is GpuRaster => 'data' in raster

/**
 * Raster layers drawn on a dedicated canvas. The renderer owns its WebGL state until `dispose`.
 * A second renderer on that canvas returns undefined with 'canvas-in-use', as does a missing context with 'no-webgl2'.
 * Shader compilation or link failure and exceptions during rendering set status to 'failed' and report 'gpu-error'.
 * Rendering does not poll gl.getError. Use a separate 2D canvas for CPU fallback after acquiring WebGL.
 */
export function createGpuMapLayers(canvas: HTMLCanvasElement, inverse: GlslInverse, options: GpuMapLayersOptions = {}): GpuMapLayers | undefined {
  if (owners.has(canvas)) {options.onFallback?.('canvas-in-use'); return undefined}
  if (options.batchSize !== undefined && !Number.isInteger(options.batchSize)) throw new RangeError('batchSize must be an integer')
  const gl = createViewportContext(canvas, 'webgl2', {alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? true, powerPreference: 'high-performance'})
  if (!gl) {options.onFallback?.('no-webgl2'); return undefined}
  const filter = options.filter === 'nearest' ? gl.NEAREST : gl.LINEAR
  let maxSize = Infinity, batch = PASS_LIMIT, keeps = false
  function readLimits() {
    maxSize = Number(gl!.getParameter(gl!.MAX_TEXTURE_SIZE)) || 2048
    batch = Math.max(1, Math.min(PASS_LIMIT, options.batchSize ?? PASS_LIMIT, Number(gl!.getParameter(gl!.MAX_TEXTURE_IMAGE_UNITS)) || PASS_LIMIT))
    keeps = !!gl!.getContextAttributes()?.preserveDrawingBuffer
  }
  const stats: GpuMapLayersStats = {frames: 0, skipped: 0, draws: 0, programBuilds: 0, textureAllocations: 0, textureReuses: 0, uploads: 0, uploadedBytes: 0, textureBinds: 0, uniformCalls: 0, uniformSkips: 0}
  let status: GpuMapLayersStatus = gl.isContextLost() ? 'lost' : 'ready'
  if (status === 'ready') readLimits()

  let layers: Layer[] = []
  const pool = new Map<GpuRasterSource, Entry>()
  const programs = new Map<number, Program>()
  const spares = new Map<string, WebGLTexture[]>()
  let blank: WebGLTexture | null = null
  // GL state as this module last set it; forgotten whenever the context is.
  let current: Program | null = null, blendOn: boolean | null = null, viewportKey = '', active = -1
  let bound: (WebGLTexture | null)[] = []
  let unpackRow = -1, unpackSkipPixels = -1, unpackSkipRows = -1
  // The frame last drawn: the epoch counts the changes of layers, the key the camera and the sizes.
  let epoch = 1, drawn = 0, drawnKey = ''

  const forgetState = () => {current = null; blendOn = null; viewportKey = ''; active = -1; bound = []; unpackRow = unpackSkipPixels = unpackSkipRows = -1}
  const fail = (reason: GpuMapLayersFallback, detail?: string) => {
    if (status === 'ready') {status = 'failed'; freeResources(); options.onFallback?.(reason, detail)}
  }

  function bind(unit: number, texture: WebGLTexture | null, forUpload = false) {
    if (!forUpload && bound[unit] === texture) return
    if (active !== unit) {gl!.activeTexture(gl!.TEXTURE0 + unit); active = unit}
    if (bound[unit] === texture) return
    gl!.bindTexture(gl!.TEXTURE_2D, texture)
    bound[unit] = texture
    stats.textureBinds++
  }
  const unbound = (texture: WebGLTexture) => {for (let u = 0; u < bound.length; u++) if (bound[u] === texture) bound[u] = null}
  function setUniform(p: Program, name: string, kind: 'uniform1fv' | 'uniform2fv' | 'uniform3fv' | 'uniform4fv' | 'matrix3', values: ArrayLike<number>) {
    const last = p.last.get(name)
    if (last && last.length === values.length && last.every((v, i) => v === Math.fround(values[i]))) {stats.uniformSkips++; return}
    p.last.set(name, Float32Array.from(values))
    let location = p.locations.get(name)
    if (location === undefined) {location = gl!.getUniformLocation(p.program, name); p.locations.set(name, location)}
    if (!location) return
    const data = p.last.get(name)!
    if (kind === 'matrix3') gl!.uniformMatrix3fv(location, false, data)
    else gl![kind](location, data)
    stats.uniformCalls++
  }
  function use(p: Program) {
    if (current === p) return
    gl!.useProgram(p.program)
    current = p
  }

  function build(size: number): Program {
    const compile = (type: number, text: string) => {
      const shader = gl!.createShader(type)!
      gl!.shaderSource(shader, text)
      gl!.compileShader(shader)
      if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {const log = gl!.getShaderInfoLog(shader) ?? 'not compiled'; gl!.deleteShader(shader); throw Error(log)}
      return shader
    }
    const vertex = compile(gl!.VERTEX_SHADER, VERTEX)
    let fragment: WebGLShader
    try {fragment = compile(gl!.FRAGMENT_SHADER, fragmentSource(inverse, size))} catch (error) {gl!.deleteShader(vertex); throw error}
    const program = gl!.createProgram()!
    gl!.attachShader(program, vertex)
    gl!.attachShader(program, fragment)
    gl!.linkProgram(program)
    gl!.detachShader(program, vertex); gl!.detachShader(program, fragment)
    gl!.deleteShader(vertex); gl!.deleteShader(fragment)
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) {const log = gl!.getProgramInfoLog(program) ?? 'not linked'; gl!.deleteProgram(program); throw Error(log)}
    stats.programBuilds++
    const built: Program = {program, size, locations: new Map(), last: new Map()}
    use(built)
    // The sampler of slot i reads unit i, for good.
    for (let i = 0; i < size; i++) gl!.uniform1i(gl!.getUniformLocation(program, `tex${i}`), i)
    return built
  }
  // Programs for 1, 2, 4 and 8 layers (at most the batch size): a changing number of layers compiles nothing new once seen.
  function programFor(count: number) {
    let size = 1
    while (size < count) size *= 2
    size = Math.min(size, batch)
    let program = programs.get(size)
    if (!program) {program = build(size); programs.set(size, program)}
    return program
  }

  // Keep sampling with the immutable raster when reusing same-size textures.
  const sampling = ({raster}:Entry) => isPixels(raster) && raster.filter ?
    (raster.filter === 'nearest' ? gl!.NEAREST : gl!.LINEAR) : filter
  const storageKey = (entry:Entry) => [entry.width, entry.height, sampling(entry)].join('x')
  function allocate(entry: Entry) {
    const key = storageKey(entry), spare = spares.get(key)?.pop()
    if (spare) {entry.texture = spare; stats.textureReuses++; return}
    const texture = gl!.createTexture()
    if (!texture) throw new Error('Cannot allocate a GPU texture')
    entry.texture = texture
    bind(0, texture, true)
    gl!.texStorage2D(gl!.TEXTURE_2D, 1, gl!.RGBA8, entry.width, entry.height)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, sampling(entry))
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, sampling(entry))
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.REPEAT)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE)
    stats.textureAllocations++
  }
  function unpack(row: number, skipPixels: number, skipRows: number) {
    if (unpackRow !== row) {gl!.pixelStorei(gl!.UNPACK_ROW_LENGTH, row); unpackRow = row}
    if (unpackSkipPixels !== skipPixels) {gl!.pixelStorei(gl!.UNPACK_SKIP_PIXELS, skipPixels); unpackSkipPixels = skipPixels}
    if (unpackSkipRows !== skipRows) {gl!.pixelStorei(gl!.UNPACK_SKIP_ROWS, skipRows); unpackSkipRows = skipRows}
  }
  function upload({id, entry}: Layer) {
    validateRaster(id, entry.raster)
    // A texture without storage is a new raster or one the context lost: all of it is to be sent.
    if (!entry.texture) allocate(entry)
    if (!entry.full && !entry.rects.length) return
    const {raster, width, height} = entry
    // texSubImage2D targets the active unit, even if unit zero already holds this texture.
    bind(0, entry.texture, true)
    if (!isPixels(raster)) {
      unpack(0, 0, 0)
      gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, raster as TexImageSource)
      stats.uploads++; stats.uploadedBytes += width * height * 4
    } else {
      const parts = entry.full ? [{x: 0, y: 0, width, height}] : coalescePixelRects(entry.rects, width, height)
      for (const r of parts) {
        // Rows as long as the raster's (0 is the width of the rectangle itself, for a rectangle as wide as the raster).
        unpack(r.width === width ? 0 : width, r.x, r.y)
        gl!.texSubImage2D(gl!.TEXTURE_2D, 0, r.x, r.y, r.width, r.height, gl!.RGBA, gl!.UNSIGNED_BYTE, raster.data)
        stats.uploads++; stats.uploadedBytes += r.width * r.height * 4
      }
    }
    entry.full = false
    entry.rects = []
  }
  const dropTexture = (texture: WebGLTexture) => {unbound(texture); gl!.deleteTexture(texture)}

  function acquire(raster: GpuRasterSource): Entry {
    let entry = pool.get(raster)
    if (!entry) {
      const {width, height} = sourceSize(raster)
      entry = {raster, width, height, texture: null, full: true, rects: [], refs: 0}
      pool.set(raster, entry)
    }
    entry.refs++
    return entry
  }
  function release(entry: Entry) {
    if (--entry.refs > 0) return
    pool.delete(entry.raster)
    recycle(entry)
  }
  function recycle(entry: Entry) {
    if (!entry.texture) return
    // Its storage may serve a raster of the same size that arrives with this very call; `render` deletes what is left.
    const key = storageKey(entry)
    const list = spares.get(key)
    if (list) list.push(entry.texture)
    else spares.set(key, [entry.texture])
    entry.texture = null
  }
  // Deletes every GL object this module made (none on a lost context: they are gone already) and forgets the state.
  function freeResources() {
    if (!gl!.isContextLost()) {
      for (const e of pool.values()) if (e.texture) dropTexture(e.texture)
      trimSpares()
      if (blank) dropTexture(blank)
      for (const p of programs.values()) gl!.deleteProgram(p.program)
    }
    for (const e of pool.values()) {e.texture = null; e.full = true; e.rects = []}
    programs.clear(); spares.clear(); blank = null; forgetState()
  }
  function trimSpares() {
    for (const list of spares.values()) for (const texture of list) dropTexture(texture)
    spares.clear()
  }

  function validate(spec: GpuMapLayer, ids: Set<string>) {
    if (ids.has(spec.id)) throw Error(`Two layers are called "${spec.id}"`)
    ids.add(spec.id)
    const [west, south, east, north] = spec.bounds
    if (![west, south, east, north].every(Number.isFinite) || !(east > west) || east - west > 360 || !(north > south) || south < -90 || north > 90) {
      throw Error(`Layer "${spec.id}" has bounds [${spec.bounds.join(', ')}]: west < east ≤ west + 360 and -90 ≤ south < north ≤ 90 are needed`)
    }
    if (spec.opacity !== undefined && !Number.isFinite(spec.opacity)) throw Error(`Layer "${spec.id}" has invalid opacity`)
    validateRaster(spec.id, spec.raster)
  }

  function validateRaster(id: string, raster: GpuRasterSource) {
    const {width, height} = raster
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > maxSize || height > maxSize) {
      throw Error(`Layer "${id}" is ${width}×${height} pixels; a texture is 1 … ${maxSize} on this GPU`)
    }
    if (isPixels(raster) && raster.data.length < width * height * 4) throw Error(`Layer "${id}" has ${raster.data.length} bytes for ${width}×${height} RGBA pixels`)
  }

  function setLayers(specs: readonly GpuMapLayer[]) {
    if (status === 'disposed') return
    const ids = new Set<string>(), previous = new Map(layers.map(l => [l.id, l]))
    for (const spec of specs) validate(spec, ids)
    const next: Layer[] = []
    let changed = specs.length !== layers.length
    specs.forEach((spec, index) => {
      const old = previous.get(spec.id)
      const entry = old && old.entry.raster === spec.raster ? old.entry : acquire(spec.raster)
      if (entry === old?.entry) entry.refs++
      const layer: Layer = {id: spec.id, entry, bounds: [...spec.bounds], opacity: Math.max(0, Math.min(1, spec.opacity ?? 1)), visible: spec.visible ?? true, revision: spec.revision ?? 0}
      if (old && old.entry === entry && old.revision !== layer.revision) {entry.full = true; entry.rects = []}
      if (!old || old.entry !== entry || layers[index] !== old || old.opacity !== layer.opacity || old.visible !== layer.visible || old.revision !== layer.revision || old.bounds.some((v, k) => v !== layer.bounds[k])) changed = true
      next.push(layer)
    })
    for (const old of layers) release(old.entry)
    layers = next
    if (changed) epoch++
  }

  function invalidate(id: string, rect?: PixelRect) {
    const layer = layers.find(l => l.id === id)
    if (!layer || status === 'disposed') return
    const entry = layer.entry
    if (!rect || !isPixels(entry.raster)) {entry.full = true; entry.rects = []}
    else if (!entry.full) {
      entry.rects.push(rect)
      // A long run of tiny edits between two frames is one merge, not a list that keeps growing.
      if (entry.rects.length > 4 * MAX_RECTS) entry.rects = coalescePixelRects(entry.rects, entry.width, entry.height)
    }
    // What is hidden stays dirty until it is shown, and costs the frame nothing.
    if (layers.some(l => l.entry === entry && l.visible && l.opacity > 0)) epoch++
  }

  function render(camera: Camera, viewport: Viewport, call: {force?: boolean} = {}) {
    if (status !== 'ready') return false
    if (gl!.isContextLost()) return false
    const width = canvas.width, height = canvas.height
    if (!width || !height || !(viewport.width > 0 && viewport.height > 0)) return false
    for (const {entry} of layers) {
      const {raster} = entry
      if (entry.width === raster.width && entry.height === raster.height) continue
      recycle(entry)
      entry.width = raster.width
      entry.height = raster.height
      entry.full = true
      entry.rects = []
      epoch++
    }
    const key = `${camera.longitude},${camera.latitude},${camera.zoom},${viewport.width},${viewport.height},${width},${height}`
    if (keeps && !call.force && drawn === epoch && drawnKey === key) {stats.skipped++; return false}
    const visible = layers.filter(l => l.visible && l.opacity > 0)
    try {
      let uploading = false
      for (const layer of visible) if (layer.entry.full || layer.entry.rects.length || !layer.entry.texture) {
        if (!uploading) {
          gl!.bindBuffer(gl!.PIXEL_UNPACK_BUFFER, null)
          gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, 0)
          gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
          gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4)
          uploading = true
        }
        upload(layer)
      }
      trimSpares()
      if (width !== 0 && viewportKey !== `${width}x${height}`) {gl!.viewport(0, 0, width, height); viewportKey = `${width}x${height}`}
      const uniforms = inverseUniforms(inverse, camera, viewport)
      const view = [height, viewport.width / width, viewport.height / height]
      if (!visible.length) {
        gl!.clearColor(0, 0, 0, 0)
        gl!.clear(gl!.COLOR_BUFFER_BIT)
      }
      for (let start = 0; start < visible.length; start += batch) {
        const pass = visible.slice(start, start + batch), program = programFor(pass.length)
        use(program)
        // The first pass replaces the buffer (every pixel is written, outside the outline too); later passes go over it.
        const blend = start > 0
        if (blendOn !== blend) {
          if (blend) {gl!.enable(gl!.BLEND); gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA)} else gl!.disable(gl!.BLEND)
          blendOn = blend
        }
        setUniform(program, 'screen', 'uniform3fv', uniforms.screen)
        setUniform(program, 'origin', 'uniform2fv', uniforms.origin)
        setUniform(program, 'rotation', 'matrix3', uniforms.rotation)
        setUniform(program, 'view', 'uniform3fv', view)
        const box = new Array<number>(program.size * 4).fill(0), alpha = new Array<number>(program.size).fill(0)
        if (pass.length < program.size) blank ??= emptyTexture()
        pass.forEach((layer, i) => {
          const [west, south, east, north] = layer.bounds
          // A negative reciprocal marks a periodic image. A single raster can serve both frame types.
          box.splice(i * 4, 4, west, east - west === 360 ? -1 / 360 : 1 / (east - west), north, 1 / (north - south))
          alpha[i] = layer.opacity
          bind(i, layer.entry.texture)
        })
        for (let i = pass.length; i < program.size; i++) bind(i, blank)
        setUniform(program, 'box', 'uniform4fv', box)
        setUniform(program, 'alpha', 'uniform1fv', alpha)
        gl!.drawArrays(gl!.TRIANGLES, 0, 3)
        stats.draws++
      }
    } catch (error) {
      // A context lost in the middle announces itself by its event; anything else is the GPU path failing for good.
      if (!gl!.isContextLost()) fail('gpu-error', error instanceof Error ? error.message : String(error))
      return false
    }
    stats.frames++
    drawn = epoch; drawnKey = key
    return true
  }
  function emptyTexture() {
    const texture = gl!.createTexture()!
    bind(0, texture)
    gl!.texStorage2D(gl!.TEXTURE_2D, 1, gl!.RGBA8, 1, 1)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST)
    return texture
  }

  const stopObserving = observeContextLoss(canvas, {
    lost() {
      if (status === 'disposed') return
      // Every handle is dead: forget them without deleting. The rasters the layers point at are still the caller's.
      if (status === 'ready') status = 'lost'
      freeResources()
    },
    restored() {
      if (status !== 'lost') return
      readLimits()
      status = 'ready'
      epoch++
      options.onRestored?.()
    },
  })

  owners.add(canvas)
  return {
    get status() {return status},
    get stats() {return {...stats}},
    resetStats() {for (const key of Object.keys(stats) as (keyof GpuMapLayersStats)[]) stats[key] = 0},
    setLayers, invalidate, render,
    dispose() {
      if (status === 'disposed') return
      stopObserving()
      owners.delete(canvas)
      freeResources()
      status = 'disposed'
      layers = []
      pool.clear()
    },
  }
}
