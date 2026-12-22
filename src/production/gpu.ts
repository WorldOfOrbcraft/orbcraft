import type {Production, Recipe} from './scene'
import {shotAt} from './timeline'
import {glslLight} from './light'
import {compactSurface, glslOct} from './gpuVertices'

// Low subpixel precision (e.g. SwiftShader's 4 bits) snaps triangle vertices
// before interpolation. With w=1 the lighting varies linearly across a face.
// Interpolate the original window coordinates to recover the displacement and
// use the local colour gradient to correct it. Coverage and depth stay native.
const vertex = (compact: boolean, refine: boolean) => `#version 300 es
${refine ? 'uniform vec2 halfViewport; out vec2 screen;' : ''}
layout(location=0) in vec3 position;
layout(location=1) in ${compact ? 'vec2' : 'vec3'} normal;
layout(location=2) in vec3 color;
uniform mat3 view;
uniform vec4 scale;
out vec3 lit;
${glslLight}${compact ? glslOct : ''}
void main() {
  vec3 xyz = (view * position) * scale.z;
  gl_Position = vec4(xyz.xy * scale.xy * vec2(1., scale.w), -0.99 * xyz.z, 1.);
  ${refine ? 'screen = (gl_Position.xy + 1.) * halfViewport;' : ''}
  lit = orbcraftLight(view * ${compact ? 'orbcraftOctDecode(normal)' : 'normal'}, color, xyz.z);
}`
const fragment = (refine: boolean) => `#version 300 es
precision highp float;
${refine ? 'in vec2 screen;' : ''}
in vec3 lit;
out vec4 pixel;
void main() {
  ${refine ? `vec2 offset = gl_FragCoord.xy - screen;
  pixel = vec4(lit + dFdx(lit)*offset.x + dFdy(lit)*offset.y,1.);` : 'pixel = vec4(lit,1.);'}
}`
const fullscreen = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(corner,0.,1.);
}`
const space = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 viewport;
uniform uint seed;
out vec4 pixel;
${glslLight}
void main() {
  vec2 p = vec2(gl_FragCoord.x, viewport.w > 0. ? viewport.y-gl_FragCoord.y : gl_FragCoord.y)-.5;
  pixel = vec4(orbcraftSpace(p, viewport.xyz, seed),1.);
}`

function link(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const program = gl.createProgram()
  if (!program) throw Error('Cannot allocate shader program')
  try {
    for (const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]] as const) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('Cannot allocate shader')
      try {
        gl.shaderSource(shader,source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader) ?? 'Shader compile failed')
        gl.attachShader(program,shader)
      } finally {gl.deleteShader(shader)}
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) ?? 'Shader link failed')
    return program
  } catch (error) {gl.deleteProgram(program); throw error}
}

export interface GpuRendererOptions {
  /**
   * Keep the drawing buffer between frames (the 0.22 behaviour). Off by default since 0.23: a frame is read in the
   * task that drew it (`read`, `stream`, `new VideoFrame(canvas)`), and the compositor no longer copies it.
   */
  preserveDrawingBuffer?: boolean
  /**
   * Vertex layout. 'float' (default): exact, 27 bytes a vertex and uint32 indices. 'compact': 16 bytes a vertex (snorm16
   * position over the extent, octahedral normal) and uint16 indices when they fit, 22–45 % less GPU memory for a few
   * milliseconds of packing on the CPU and a position error of at most extent / 65534 (docs/gpu-0230.md).
   */
  vertices?: 'compact' | 'float'
  /** Multisampling of the canvas. Default true. */
  antialias?: boolean
}
export interface DrawOptions {
  /** Draw upside down, so that `readPixels` returns rows top to bottom. */
  flipY?: boolean
}
export interface StreamOptions {
  signal?: AbortSignal
  settings?: Recipe
}
export interface GpuRenderer {
  readonly backend: 'webgl2'
  readonly width: number
  readonly height: number
  /** GPU memory of the surface buffers, bytes. */
  readonly surfaceBytes: number
  draw(frame?: number, settings?: Recipe, options?: DrawOptions): void
  /** Draw a frame and copy it synchronously, rows top to bottom (RGBA, straight alpha). */
  read(frame?: number, out?: Uint8Array, settings?: Recipe): Uint8Array
  /**
   * Draw `frames` in order and hand each to `onFrame`, rows top to bottom, yielding between frames. The array passed to
   * `onFrame` is reused once its promise settles. (Pixel-pack buffers with fences were measured slower in Chromium:
   * docs/gpu-0230.md.)
   */
  stream(frames: Iterable<number>, onFrame: (pixels: Uint8Array, frame: number) => void | Promise<void>, options?: StreamOptions): Promise<void>
  dispose(): void
}

/** Owns a dedicated canvas. Upload the immutable surface once, then only change camera uniforms. */
export function createGpuRenderer(canvas: HTMLCanvasElement | OffscreenCanvas, scene: Production, options: GpuRendererOptions = {}): GpuRenderer | null {
  const gl = canvas.getContext('webgl2',{antialias:options.antialias ?? true,alpha:true,premultipliedAlpha:false,
    preserveDrawingBuffer:options.preserveDrawingBuffer ?? false}) as WebGL2RenderingContext | null
  if (!gl) return null
  const compact = options.vertices === 'compact'
  const buffers: WebGLBuffer[] = [], programs: WebGLProgram[] = []
  const vao = gl.createVertexArray()
  if (!vao) throw Error('Cannot allocate vertex array')
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    gl!.useProgram(null)
    gl!.bindVertexArray(null)
    gl!.deleteVertexArray(vao)
    buffers.forEach(b => gl!.deleteBuffer(b))
    programs.forEach(p => gl!.deleteProgram(p))
  }
  const allocate = (target: number, data: AllowSharedBufferSource) => {
    const buffer = gl.createBuffer()
    if (!buffer) throw Error('Cannot allocate surface buffer')
    buffers.push(buffer)
    gl.bindBuffer(target,buffer)
    gl.bufferData(target,data,gl.STATIC_DRAW)
    return data.byteLength
  }
  try {
    const refine = gl.getParameter(gl.SUBPIXEL_BITS) < 8
    const planet = link(gl,vertex(compact,refine),fragment(refine))
    const halfViewport = refine ? gl.getUniformLocation(planet,'halfViewport') : null
    programs.push(planet)
    const sky = link(gl,fullscreen,space)
    programs.push(sky)
    gl.bindVertexArray(vao)
    let surfaceBytes = 0, indexType: number, indexCount: number
    if (compact) {
      const surface = compactSurface(scene.mesh,scene.extentM)
      surfaceBytes += allocate(gl.ARRAY_BUFFER,surface.vertices)
      // Four components everywhere: D3D11 has no three-component 16- or 8-bit vertex formats, and ANGLE converts those.
      for (const [i,size,type,offset] of [[0,4,gl.SHORT,0],[1,2,gl.SHORT,8],[2,4,gl.UNSIGNED_BYTE,12]] as const) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i,size,type,true,16,offset)
      }
      surfaceBytes += allocate(gl.ELEMENT_ARRAY_BUFFER,surface.indices)
      indexType = surface.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT
      indexCount = surface.indices.length
    } else {
      const {positions,normals,colors,indices} = scene.mesh
      for (const [i,data] of [positions,normals,colors].entries()) {
        surfaceBytes += allocate(gl.ARRAY_BUFFER,data)
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i,3,i === 2 ? gl.UNSIGNED_BYTE : gl.FLOAT,i === 2,0,0)
      }
      surfaceBytes += allocate(gl.ELEMENT_ARRAY_BUFFER,indices)
      indexType = gl.UNSIGNED_INT
      indexCount = indices.length
    }
    gl.bindVertexArray(null)
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL surface upload failed')
    const view = gl.getUniformLocation(planet,'view'), scale = gl.getUniformLocation(planet,'scale')
    const viewport = gl.getUniformLocation(sky,'viewport'), seed = gl.getUniformLocation(sky,'seed')
    const matrix = new Float32Array(9)
    const draw = (frame = 0, settings: Recipe = scene.settings, drawOptions: DrawOptions = {}) => {
      if (disposed || gl.isContextLost()) throw Error('WebGL renderer unavailable')
      const shot = shotAt(settings,frame)
      const lon = shot.longitude*Math.PI/180, lat = shot.latitude*Math.PI/180
      const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, radius = Math.min(w,h)*shot.fill/2
      const flip = drawOptions.flipY ? -1 : 1
      gl.viewport(0,0,w,h)
      gl.clearColor(0,0,0,0)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      if (settings.background === 'space') {
        gl.disable(gl.DEPTH_TEST)
        gl.disable(gl.CULL_FACE)
        gl.bindVertexArray(null)
        gl.useProgram(sky)
        gl.uniform4f(viewport,w,h,radius,flip)
        gl.uniform1ui(seed,settings.seed)
        gl.drawArrays(gl.TRIANGLES,0,3)
      }
      gl.enable(gl.DEPTH_TEST)
      gl.enable(gl.CULL_FACE)
      gl.frontFace(flip > 0 ? gl.CCW : gl.CW)
      gl.bindVertexArray(vao)
      gl.useProgram(planet)
      if (halfViewport) gl.uniform2f(halfViewport,w/2,h/2)
      matrix.set([a,-b*d,b*c,0,c,d,-b,-a*d,a*c])
      gl.uniformMatrix3fv(view,false,matrix)
      gl.uniform4f(scale,2*radius/w,2*radius/h,compact ? 1 : 1/scene.extentM,flip)
      gl.drawElements(gl.TRIANGLES,indexCount,indexType,0)
      gl.bindVertexArray(null)
    }
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, size = width*height*4
    const read = (frame = 0, out = new Uint8Array(size), settings: Recipe = scene.settings) => {
      if (out.length !== size) throw RangeError('Invalid target length')
      draw(frame,settings,{flipY:true})
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,out)
      return out
    }
    const stream = async (frames: Iterable<number>, onFrame: (pixels: Uint8Array, frame: number) => void | Promise<void>, streamOptions: StreamOptions = {}) => {
      const pixels = new Uint8Array(size)
      for (const frame of frames) {
        streamOptions.signal?.throwIfAborted()
        read(frame,pixels,streamOptions.settings)
        await onFrame(pixels,frame)
      }
    }
    return {backend:'webgl2',width,height,surfaceBytes,draw,read,stream,dispose}
  } catch (error) {dispose(); throw error}
}
