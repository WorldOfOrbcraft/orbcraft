// WebGL2 renderer of universe scenes (0.51, docs/guides/universe.md#gpu-渲染): star and galaxy point layers and
// planet LOD patches, drawn relative to the eye into an HDR target with a reversed float depth (EXT_clip_control)
// or a logarithmic depth, then tone-mapped onto the canvas. It is a separate canvas from `createPlanetDiscs`:
// `planetDiscForCamera` (./handoff) hands a planet to the disc renderer from orbit and `planetLodBlend` says when
// this renderer's patches take over near the ground.
import {atmosphereUniforms, type AtmosphereScattering} from '../atmosphereScattering'
import {logDepthGLSL, perspective, clipPlanes, type DepthMode, type UniverseCamera, type CameraBody} from '../../universe/camera'
import {eyeHighLow, type Vec3d} from '../../universe/precision'
import {physicalReferenceMagnitude, starColourFast, type StarDisplay} from '../../universe/photometry'
import {PARSEC_M} from '../../universe/units'
import type {CubePatch} from '../../terrain/cubeSphere'
import {compositeGLSL, patchFragmentGLSL, patchVertexGLSL, skyFragmentGLSL, starDisplayUniforms, starFragmentGLSL, starVertexGLSL} from './shaders'

/** Points to draw as stars: positions in the universe frame in parsecs (heliocentric ICRS for catalogues). */
export interface StarPoints {
  readonly count: number
  readonly positionsPc: Float64Array
  readonly absoluteMagnitude: Float32Array
  readonly bv: Float32Array
}

export interface UniversePlanet {
  /** Centre in the universe frame, metres (float64). */
  readonly centre: Vec3d
  readonly radiusM: number
  /** Body-fixed → universe rotation, column-major 3 × 3 (default identity). */
  readonly orientation?: ArrayLike<number>
  /** Linear albedo where no surface image is bound (default 0.3 grey). */
  readonly albedo?: readonly [number, number, number]
  /** Equirectangular sRGB colour image, north row first (uploaded once per identity). */
  readonly surfaceImage?: TexImageSource
  /** 0.49 air (single scattering). */
  readonly air?: AtmosphereScattering
}

export interface UniverseFrame {
  readonly camera: UniverseCamera
  /** Planets with the patches to draw (`CubeSphereLod.update(...).patches`), drawn opaque in order. */
  readonly planets?: readonly {readonly id: string; readonly planet: UniversePlanet; readonly patches: readonly CubePatch[]; readonly opacity?: number}[]
  /** Unit direction toward the sun in the universe frame, for the patches. */
  readonly sunDirection?: Vec3d
  /** Radiance multiplier before the tone curve (authored, default 1). */
  readonly exposure?: number
  /** Star sprite settings (authored). */
  readonly stars?: StarDisplay
  /**
   * 'authored' (default): stars use `stars.referenceMagnitude` (6.5 unless set), independent of the planets.
   * 'physical': the reference follows the Sun's irradiance in the planets' units (`physicalReferenceMagnitude`), so
   * one exposure serves both and stars vanish in daylight.
   */
  readonly starPhotometry?: 'authored' | 'physical'
  /** Layers to draw (default all). */
  readonly layers?: readonly string[]
  /** Bodies for the clip planes (default the planets). */
  readonly bodies?: readonly CameraBody[]
}

export interface UniverseRendererOptions {
  /** 'auto' (default): reversed with EXT_clip_control, else logarithmic. */
  readonly depth?: DepthMode | 'auto'
  /** Accumulate in RGBA16F when EXT_color_buffer_float is present (default true). */
  readonly hdr?: boolean
  /** Patch buffers not drawn for this many frames are freed (default 120). */
  readonly patchFrames?: number
  /** Use this context instead of creating one on the canvas (its own framebuffer state is restored after drawing). */
  readonly gl?: WebGL2RenderingContext
}

export interface UniverseRenderStats {
  readonly stars: number
  readonly patches: number
  readonly uploads: number
  readonly cpuMs: number
}

export interface UniverseMemory {
  readonly starBytes: number
  readonly patchBytes: number
  readonly targetBytes: number
  readonly textureBytes: number
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string, name: string) {
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`${name} shader: ${gl.getShaderInfoLog(shader)}`)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name} program: ${gl.getProgramInfoLog(program)}`)
  const uniforms = new Map<string, WebGLUniformLocation | null>()
  return {program, u: (n: string) => {if (!uniforms.has(n)) uniforms.set(n, gl.getUniformLocation(program, n)); return uniforms.get(n)!}}
}

const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\n'

/** Creates the renderer, or undefined without WebGL2. */
export function createUniverseRenderer(canvas: HTMLCanvasElement | OffscreenCanvas, options: UniverseRendererOptions = {}) {
  const context = options.gl ?? canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false}) as WebGL2RenderingContext | null
  if (!context) return undefined
  const gl: WebGL2RenderingContext = context
  const clipExt = gl.getExtension('EXT_clip_control') as {LOWER_LEFT_EXT: number; ZERO_TO_ONE_EXT: number; NEGATIVE_ONE_TO_ONE_EXT: number; clipControlEXT(origin: number, depth: number): void} | null
  const hdr = options.hdr !== false && !!gl.getExtension('EXT_color_buffer_float')
  const wanted = options.depth ?? 'auto'
  const depth: DepthMode = wanted === 'auto' ? (clipExt ? 'reversed' : 'logarithmic') : wanted === 'reversed' && !clipExt ? 'logarithmic' : wanted
  const logDefine = depth === 'logarithmic' ? '#define OC_LOG_DEPTH\n' : ''

  const star = compile(gl, `${HEAD}${starVertexGLSL}
in vec3 aHigh; in vec3 aLow; in float aAbsMag; in vec3 aColour;
uniform mat4 ocView, ocProjection;
void main() {ocStar(aHigh, aLow, aAbsMag, aColour, ocView, ocProjection);}`,
  `${HEAD}${starFragmentGLSL}
uniform float ocHdr;
out vec4 outColor;
void main() {if (vStarSize <= 0.) discard; outColor = vec4(ocStarFragment(gl_PointCoord, ocHdr > .5), 1.);}`, 'star')

  const patch = compile(gl, `${HEAD}${logDefine}${patchVertexGLSL}${logDepthGLSL.vertex}
in vec3 aPosition; in vec3 aNormal; in vec2 aUv;
uniform mat3 ocBody;
uniform vec3 ocOffset;
uniform mat4 ocView, ocProjection;
void main() {
  vec3 rel = ocPatchRelative(aPosition, aNormal, aUv, ocBody, ocOffset);
  gl_Position = ocProjection * (ocView * vec4(rel, 1.));
  ocLogDepthVertex(gl_Position);
}`, `${HEAD}${logDefine}${patchFragmentGLSL}${logDepthGLSL.fragment}
uniform vec3 ocAlbedo;
uniform sampler2D ocSurface;
uniform float ocHasSurface, ocExposure, ocOpacity;
out vec4 outColor;
void main() {
  vec3 albedo = ocHasSurface > .5 ? ocSrgbToLinear(texture(ocSurface, vPatchUv).rgb) : ocAlbedo;
  outColor = vec4(ocPatchRadiance(albedo) * ocExposure * ocOpacity, ocOpacity);
#ifdef OC_LOG_DEPTH
  gl_FragDepth = ocLogDepth();
#endif
}`, 'patch')

  const sky = compile(gl, `${HEAD}out vec2 vNdc;
void main() {vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vNdc = p; gl_Position = vec4(p, 0., 1.);}`,
  `${HEAD}${skyFragmentGLSL}
in vec2 vNdc;
uniform mat3 ocCameraAxes;
uniform vec2 ocTan;
uniform vec3 ocSkyEye;
uniform float ocExposure, ocSkyOpacity;
out vec4 outColor;
void main() {
  vec3 d = normalize(ocCameraAxes * vec3(vNdc * ocTan, -1.));
  vec3 T;
  vec3 L = ocSky(ocSkyEye, d, T);
  // Premultiplied over the stars: colour + destination · mean transmittance (faded with the patches' opacity).
  outColor = vec4(L * ocExposure * ocSkyOpacity, mix(1., (T.r + T.g + T.b) / 3., ocSkyOpacity));
}`, 'sky')

  const composite = compile(gl, `${HEAD}out vec2 vUv;
void main() {vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vUv = p * .5 + .5; gl_Position = vec4(p, 0., 1.);}`,
  `${HEAD}${compositeGLSL}
in vec2 vUv;
uniform sampler2D ocColour;
uniform float ocEncoded;
out vec4 outColor;
void main() {vec3 c = texture(ocColour, vUv).rgb; outColor = vec4(ocEncoded > .5 ? c : ocComposite(c), 1.);}`, 'composite')

  // A 1 × 1 texture for samplers a program declares but a frame does not use (the air table, a missing surface).
  const blank = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, blank)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))

  // Offscreen target.
  let fbo: WebGLFramebuffer | null = null, colour: WebGLTexture | null = null, depthBuffer: WebGLRenderbuffer | null = null
  let targetWidth = 0, targetHeight = 0, targetBytes = 0
  function target(width: number, height: number) {
    if (width === targetWidth && height === targetHeight && fbo) return
    if (fbo) {gl.deleteFramebuffer(fbo); gl.deleteTexture(colour); gl.deleteRenderbuffer(depthBuffer)}
    targetWidth = width; targetHeight = height
    colour = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, colour)
    gl.texStorage2D(gl.TEXTURE_2D, 1, hdr ? gl.RGBA16F : gl.RGBA8, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    depthBuffer = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer)
    gl.renderbufferStorage(gl.RENDERBUFFER, depth === 'reversed' ? gl.DEPTH_COMPONENT32F : gl.DEPTH_COMPONENT24, width, height)
    fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colour, 0)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer)
    targetBytes = width * height * ((hdr ? 8 : 4) + 4)
  }

  // Star layers.
  type Layer = {vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; bytes: number}
  const layers = new Map<string, Layer>()
  function setStars(name: string, points: StarPoints | null) {
    const old = layers.get(name)
    if (old) {gl.deleteVertexArray(old.vao); old.buffers.forEach(b => gl.deleteBuffer(b)); layers.delete(name)}
    if (!points || !points.count) return
    const n = points.count
    // Interleaved: high xyz, low xyz, absolute magnitude, colour rgb (10 floats).
    const data = new Float32Array(n * 10), rgb = new Float32Array(3)
    for (let i = 0; i < n; i++) {
      const o = i * 10
      for (let k = 0; k < 3; k++) {
        const v = points.positionsPc[i * 3 + k], h = Math.fround(v)
        data[o + k] = h; data[o + 3 + k] = v - h
      }
      data[o + 6] = points.absoluteMagnitude[i]
      starColourFast(points.bv[i], rgb)
      data[o + 7] = rgb[0]; data[o + 8] = rgb[1]; data[o + 9] = rgb[2]
    }
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    const attribute = (name: string, size: number, offset: number) => {
      const at = gl.getAttribLocation(star.program, name)
      if (at < 0) return
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 40, offset * 4)
    }
    attribute('aHigh', 3, 0); attribute('aLow', 3, 3); attribute('aAbsMag', 1, 6); attribute('aColour', 3, 7)
    gl.bindVertexArray(null)
    layers.set(name, {vao, buffers: [buffer], count: n, bytes: data.byteLength})
  }

  // Patch buffers, per planet and patch key.
  type Gpu = {vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number; type: number; bytes: number; frame: number; patch: CubePatch}
  const patches = new Map<string, Map<string, Gpu>>()
  const surfaces = new Map<string, {image: TexImageSource; texture: WebGLTexture; bytes: number}>()
  let frameNumber = 0
  function upload(p: CubePatch): Gpu {
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const buffers: WebGLBuffer[] = []
    const attribute = (name: string, array: Float32Array, size: number) => {
      const buffer = gl.createBuffer()!
      buffers.push(buffer)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, array, gl.STATIC_DRAW)
      const at = gl.getAttribLocation(patch.program, name)
      if (at >= 0) {gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0)}
    }
    attribute('aPosition', p.positions, 3); attribute('aNormal', p.normals, 3); attribute('aUv', p.uvs, 2)
    const index = gl.createBuffer()!
    buffers.push(index)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, p.indices, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    const bytes = p.positions.byteLength + p.normals.byteLength + p.uvs.byteLength + p.indices.byteLength
    return {vao, buffers, count: p.indices.length, type: p.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bytes, frame: 0, patch: p}
  }
  const freeGpu = (g: Gpu) => {gl.deleteVertexArray(g.vao); g.buffers.forEach(b => gl.deleteBuffer(b))}

  function surfaceFor(id: string, image?: TexImageSource) {
    const known = surfaces.get(id)
    if (known && known.image === image) return known.texture
    if (known) {gl.deleteTexture(known.texture); surfaces.delete(id)}
    if (!image) return undefined
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const size = image as {width: number; height: number}
    surfaces.set(id, {image, texture, bytes: Math.round(size.width * size.height * 4 * 4 / 3)})
    return texture
  }

  const eye6 = new Float32Array(6), view = new Float32Array(16), projection = new Float32Array(16)
  const projection64 = new Float64Array(16)

  return {
    gl, depth, hdr, clipControl: !!clipExt,
    /** Replaces (or with null removes) a named point layer: a catalogue, a procedural field, galaxy particles. */
    setStars,
    /** Draws a frame into the canvas. */
    render(frame: UniverseFrame): UniverseRenderStats {
      const started = performance.now()
      frameNumber++
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
      const {camera} = frame
      const bodies = frame.bodies ?? (frame.planets ?? []).map(p => ({centre: p.planet.centre, radiusM: p.planet.radiusM}))
      const {altitudeM} = camera.scale(bodies)
      const planes = clipPlanes(altitudeM, depth)
      perspective({fovY: camera.fovY, aspect: camera.aspect, near: planes.near, far: planes.far, depth, clip: depth === 'reversed' ? 'zero-one' : 'minus-one'}, projection64)
      projection.set(projection64)
      camera.viewRotation(view)
      const previousFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      target(width, height)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.viewport(0, 0, width, height)
      if (clipExt) clipExt.clipControlEXT(clipExt.LOWER_LEFT_EXT, depth === 'reversed' ? clipExt.ZERO_TO_ONE_EXT : clipExt.NEGATIVE_ONE_TO_ONE_EXT)
      gl.clearColor(0, 0, 0, 1)
      gl.clearDepth(depth === 'reversed' ? 0 : 1)
      gl.depthMask(true)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const exposure = frame.exposure ?? 1
      // Stars first, additive and without depth: everything opaque covers them.
      let starCount = 0
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
      gl.useProgram(star.program)
      const reference = frame.starPhotometry === 'physical' ? physicalReferenceMagnitude(camera.fovY, height) : frame.stars?.referenceMagnitude
      const sd = starDisplayUniforms({...frame.stars, referenceMagnitude: reference, exposure: (frame.stars?.exposure ?? 1) * exposure})
      gl.uniform4f(star.u('ocStarDisplay'), ...sd.display)
      gl.uniform4f(star.u('ocStarShape'), ...sd.shape)
      gl.uniform2f(star.u('ocStarBeta'), ...sd.beta)
      gl.uniform1f(star.u('ocStarGlare'), sd.glare)
      gl.uniform1f(star.u('ocHdr'), hdr ? 1 : 0)
      gl.uniformMatrix4fv(star.u('ocView'), false, view)
      gl.uniformMatrix4fv(star.u('ocProjection'), false, projection)
      // The eye in parsecs: the star positions' unit.
      const pc = PARSEC_M
      eyeHighLow([camera.position[0] / pc, camera.position[1] / pc, camera.position[2] / pc], eye6)
      gl.uniform3f(star.u('ocEyeHigh'), eye6[0], eye6[1], eye6[2])
      gl.uniform3f(star.u('ocEyeLow'), eye6[3], eye6[4], eye6[5])
      for (const [name, layer] of layers) {
        if (frame.layers && !frame.layers.includes(name)) continue
        gl.bindVertexArray(layer.vao)
        gl.drawArrays(gl.POINTS, 0, layer.count)
        starCount += layer.count
      }
      // The air of each planet: sky over the stars (patches then cover the ground with their own aerial perspective).
      const sun = frame.sunDirection ?? [1, 0, 0]
      gl.useProgram(sky.program)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.SRC_ALPHA)
      const axes = new Float32Array(9)
      {
        const r = camera.right(), u = camera.up(), f = camera.forward()
        axes.set([r[0], r[1], r[2], u[0], u[1], u[2], -f[0], -f[1], -f[2]])
      }
      gl.uniformMatrix3fv(sky.u('ocCameraAxes'), false, axes)
      const tanHalf = Math.tan(camera.fovY / 2)
      gl.uniform2f(sky.u('ocTan'), tanHalf * camera.aspect, tanHalf)
      gl.uniform1f(sky.u('ocExposure'), exposure)
      gl.uniform3f(sky.u('ocAirSun'), sun[0], sun[1], sun[2])
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, blank); gl.uniform1i(sky.u('ocAirTable'), 1)
      for (const {planet, opacity = 1} of frame.planets ?? []) {
        if (!planet.air || opacity <= 0) continue
        const R = planet.radiusM, a = atmosphereUniforms(planet.air, R)
        gl.uniform1f(sky.u('ocSkyOpacity'), Math.min(1, opacity))
        gl.uniform3f(sky.u('ocSkyEye'), (camera.position[0] - planet.centre[0]) / R, (camera.position[1] - planet.centre[1]) / R, (camera.position[2] - planet.centre[2]) / R)
        gl.uniform4f(sky.u('ocAir'), 1, ...a.shape)
        gl.uniform3f(sky.u('ocAirRayleigh'), ...a.rayleigh)
        gl.uniform3f(sky.u('ocAirMie'), ...a.mie)
        gl.uniform4f(sky.u('ocAirOzone'), 0, 0, 0, 0)
        gl.uniform4f(sky.u('ocAirLayer'), 0, 0, a.layer[2], a.layer[3])
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      // Planet patches, opaque, depth-tested.
      gl.disable(gl.BLEND)
      gl.enable(gl.DEPTH_TEST)
      gl.depthFunc(depth === 'reversed' ? gl.GEQUAL : gl.LEQUAL)
      gl.useProgram(patch.program)
      gl.uniformMatrix4fv(patch.u('ocView'), false, view)
      gl.uniformMatrix4fv(patch.u('ocProjection'), false, projection)
      if (depth === 'logarithmic') gl.uniform1f(patch.u('ocLogDepthScale'), 1 / Math.log2(1 + planes.far))
      gl.uniform1f(patch.u('ocExposure'), exposure)
      gl.uniform3f(patch.u('ocAirSun'), sun[0], sun[1], sun[2])
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, blank); gl.uniform1i(patch.u('ocAirTable'), 1)
      gl.uniform1i(patch.u('ocSurface'), 0)
      let drawn = 0, uploads = 0
      const offset = new Float64Array(3)
      for (const {id, planet, patches: list, opacity = 1} of frame.planets ?? []) {
        if (opacity <= 0) continue
        let cache = patches.get(id)
        if (!cache) patches.set(id, cache = new Map())
        const m = planet.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
        gl.uniformMatrix3fv(patch.u('ocBody'), false, Float32Array.from(m))
        const R = planet.radiusM
        gl.uniform1f(patch.u('ocPatchRadius'), R)
        gl.uniform3f(patch.u('ocPatchEye'), (camera.position[0] - planet.centre[0]) / R, (camera.position[1] - planet.centre[1]) / R, (camera.position[2] - planet.centre[2]) / R)
        if (planet.air) {
          const a = atmosphereUniforms(planet.air, R)
          gl.uniform1f(patch.u('ocPatchAir'), 1)
          gl.uniform4f(patch.u('ocAir'), 1, ...a.shape)
          gl.uniform3f(patch.u('ocAirRayleigh'), ...a.rayleigh)
          gl.uniform3f(patch.u('ocAirMie'), ...a.mie)
          gl.uniform4f(patch.u('ocAirOzone'), 0, 0, 0, 0)
          gl.uniform4f(patch.u('ocAirLayer'), 0, 0, a.layer[2], a.layer[3])
        } else {gl.uniform1f(patch.u('ocPatchAir'), 0); gl.uniform4f(patch.u('ocAir'), 0, 1, 1, 1)}
        const albedo = planet.albedo ?? [.3, .3, .3]
        gl.uniform3f(patch.u('ocAlbedo'), ...albedo)
        const surface = surfaceFor(id, planet.surfaceImage)
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, surface ?? blank)
        gl.uniform1f(patch.u('ocHasSurface'), surface ? 1 : 0)
        gl.uniform1f(patch.u('ocOpacity'), Math.min(1, opacity))
        if (opacity < 1) {gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)} else gl.disable(gl.BLEND)
        for (const p of list) {
          let g = cache.get(p.key)
          if (g && g.patch !== p) {freeGpu(g); g = undefined}
          if (!g) {g = upload(p); cache.set(p.key, g); uploads++}
          g.frame = frameNumber
          // Offset = centre + B·patch.centre − eye, in float64, rounded once.
          const c = p.centre
          for (let k = 0; k < 3; k++) offset[k] = planet.centre[k] + m[k] * c[0] + m[k + 3] * c[1] + m[k + 6] * c[2] - camera.position[k]
          gl.uniform3f(patch.u('ocOffset'), offset[0], offset[1], offset[2])
          gl.bindVertexArray(g.vao)
          gl.drawElements(gl.TRIANGLES, g.count, g.type, 0)
          drawn++
        }
        const keep = options.patchFrames ?? 120
        for (const [key, g] of cache) if (frameNumber - g.frame > keep) {freeGpu(g); cache.delete(key)}
      }
      gl.bindVertexArray(null)
      // Composite onto the canvas.
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFbo)
      if (clipExt) clipExt.clipControlEXT(clipExt.LOWER_LEFT_EXT, clipExt.NEGATIVE_ONE_TO_ONE_EXT)
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND)
      gl.viewport(0, 0, width, height)
      gl.useProgram(composite.program)
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colour)
      gl.uniform1i(composite.u('ocColour'), 0)
      gl.uniform1f(composite.u('ocEncoded'), 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return {stars: starCount, patches: drawn, uploads, cpuMs: performance.now() - started}
    },
    /** GPU bytes this renderer allocated (buffers, target and textures it made). */
    memory(): UniverseMemory {
      let starBytes = 0, patchBytes = 0, textureBytes = 0
      for (const layer of layers.values()) starBytes += layer.bytes
      for (const cache of patches.values()) for (const g of cache.values()) patchBytes += g.bytes
      for (const s of surfaces.values()) textureBytes += s.bytes
      return {starBytes, patchBytes, targetBytes, textureBytes}
    },
    /** Frees a planet's patch buffers and surface. */
    forgetPlanet(id: string) {
      for (const g of patches.get(id)?.values() ?? []) freeGpu(g)
      patches.delete(id)
      const s = surfaces.get(id)
      if (s) {gl.deleteTexture(s.texture); surfaces.delete(id)}
    },
    dispose() {
      for (const name of [...layers.keys()]) setStars(name, null)
      for (const id of [...patches.keys()]) this.forgetPlanet(id)
      if (fbo) {gl.deleteFramebuffer(fbo); gl.deleteTexture(colour); gl.deleteRenderbuffer(depthBuffer); fbo = null}
      gl.deleteTexture(blank)
      for (const p of [star, sky, patch, composite]) gl.deleteProgram(p.program)
    },
  }
}

export type UniverseRenderer = NonNullable<ReturnType<typeof createUniverseRenderer>>
