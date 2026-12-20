// Bakes older planet disc strokes into body-fixed equirectangular textures so a disc samples its history once per
// pixel instead of looping over every stroke. Each pass reads the stored history, writes a scratch copy over a
// scissored rectangle and blits that rectangle back, which keeps in-order compositing exact.
// The bake program compiles through the shared program gate: at creation by default, or in the background when the
// host asks and the context offers KHR_parallel_shader_compile (docs/disc-stroke-async.md).
import type {PlanetDiscStroke} from '../planetDiscs'
import {createProgramGate} from '../programGate'
import {bakeFragment, discVertex} from './shaders'
import {StrokeHistory, StrokeUniforms, strokePasses, type StrokeHistoryOptions} from './strokes'

/** Three textures, layer (albedo and coverage), material (specular, glow scale and floor) and slope, with their framebuffer. */
export interface StrokeTextures {
  readonly textures: readonly [WebGLTexture, WebGLTexture, WebGLTexture]
  readonly framebuffer: WebGLFramebuffer
}

/** `compiling`: the bake program is in flight in the background; `ready`: it linked; `failed`: it cannot (or disposed). */
export type StrokeBakerStatus = 'compiling' | 'ready' | 'failed'

export interface StrokeBakerOptions extends Partial<StrokeHistoryOptions> {
  /** Texture width in texels (height is half), capped by MAX_TEXTURE_SIZE. Default 1024. */
  size?: number
  /**
   * Compile the bake program in the background when the context offers KHR_parallel_shader_compile (default
   * false). The baker then returns while the program is in flight: call `prepare` once `status()` is `ready`.
   * Without the extension the program links at creation, as without the option, unless `spread` is set.
   */
  background?: boolean
  /** With `background`, link in the background without the extension too (0.50, `ProgramGateOptions.spread`). */
  spread?: boolean
}

export interface StrokeBaker {
  readonly history: StrokeHistory<StrokeTextures>
  /** Scale, offset and clamp applied to stored slopes. */
  readonly slopeCode: readonly [number, number, number]
  readonly width: number
  readonly height: number
  /**
   * Non-blocking: asks the driver whether a background compile finished, and settles it when it did. A baker
   * created without `background` is `ready` until disposed (a failed program makes creation return undefined).
   */
  status(): StrokeBakerStatus
  /**
   * Bakes what the list needs, then returns the textures to sample (if any) and the first live stroke.
   * Changes the framebuffer, viewport, scissor, program, texture units 0 to 2 and blending.
   * Unless `status()` is `ready` it bakes nothing and returns only the newest strokes: check first.
   */
  prepare(strokes: readonly PlanetDiscStroke[]): {textures?: StrokeTextures; live: number}
  /** Releases entries unused for the configured number of renders, and the scratch set with the last of them. */
  end(): void
  /** Deletes textures and the program, including one in flight. After context loss it only forgets them. */
  dispose(): void
}

const uniformNames = ['uPrevLayer', 'uPrevMaterial', 'uPrevSlope', 'uSlopeCode',
  'uStrokeCount', 'uStrokeShape[0]', 'uStrokeColor[0]', 'uStrokeMode[0]'] as const
const bakeSources = {vertex: discVertex, fragment: bakeFragment}

/**
 * Returns undefined when the context cannot render to the needed textures; callers then keep drawing only the
 * newest strokes. A background baker whose program later fails reports `failed`, with the same meaning.
 * `options` tunes the history policy, mainly for tests.
 */
export function createStrokeBaker(gl: WebGL2RenderingContext, options: StrokeBakerOptions = {}): StrokeBaker | undefined {
  const float = !!gl.getExtension('EXT_color_buffer_float')
  const width = Math.min(options.size ?? 1024, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)
  const height = width / 2
  // Half floats keep summed relief from many strokes; without float targets an 8-bit code keeps [-1, 1], which
  // still saturates the shader's later clamp of 0.4.
  const slopeCode: readonly [number, number, number] = float ? [1, 0, 64] : [.5, .5, 1]
  const formats = [
    [gl.RGBA8, gl.UNSIGNED_BYTE], [gl.RGBA8, gl.UNSIGNED_BYTE], float ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE],
  ] as const
  const attachments = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]
  // The host polls through `status`, so the gate schedules nothing of its own.
  const gate = createProgramGate<0>(gl, () => bakeSources, {schedule: false, background: Boolean(options.background), spread: Boolean(options.background && options.spread)})
  const vao = gl.createVertexArray()
  if (!vao) {
    gate.dispose()
    return
  }
  let program: WebGLProgram | undefined
  let uniforms!: Record<(typeof uniformNames)[number], WebGLUniformLocation | null>
  let failed = false

  /** Settles the program: polls a background compile without waiting, or with `wait` links now. */
  function link(wait: boolean) {
    if (program || failed) return
    const linked = gate.get(0, wait)
    if (linked === undefined) return
    if (!linked) {
      failed = true
      return
    }
    program = linked
    uniforms = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(linked, name)])) as typeof uniforms
    gl.useProgram(linked)
    gl.uniform1i(uniforms.uPrevLayer, 0)
    gl.uniform1i(uniforms.uPrevMaterial, 1)
    gl.uniform1i(uniforms.uPrevSlope, 2)
    gl.uniform3f(uniforms.uSlopeCode, ...slopeCode)
  }

  if (gate.background) gate.request(0)
  else {
    link(true)
    if (!program) {
      gate.dispose()
      gl.deleteVertexArray(vao)
      return
    }
  }

  function release(set: StrokeTextures) {
    gl.deleteFramebuffer(set.framebuffer)
    for (const texture of set.textures) gl.deleteTexture(texture)
  }

  function allocate(): StrokeTextures | undefined {
    const framebuffer = gl.createFramebuffer()
    const textures = formats.map(() => gl.createTexture())
    if (!framebuffer || textures.some(texture => !texture)) {
      if (framebuffer) gl.deleteFramebuffer(framebuffer)
      for (const texture of textures) if (texture) gl.deleteTexture(texture)
      return
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    textures.forEach((texture, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, formats[i][0], width, height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      // Longitude wraps across the antimeridian; latitude clamps at the poles.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachments[i], gl.TEXTURE_2D, texture, 0)
    })
    gl.drawBuffers(attachments)
    const set = {textures: textures as unknown as StrokeTextures['textures'], framebuffer}
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      release(set)
      return
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return set
  }

  let scratch: StrokeTextures | undefined
  let disposed = false
  const history = new StrokeHistory<StrokeTextures>({create: allocate, release}, options)
  const batch = new StrokeUniforms()
  const one: number[] = [gl.NONE, gl.NONE, gl.NONE]

  function bake(target: StrokeTextures, strokes: readonly PlanetDiscStroke[], reset: boolean, from: number, to: number) {
    scratch ??= allocate()
    if (!scratch) return false
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer)
    gl.drawBuffers(attachments)
    gl.disable(gl.SCISSOR_TEST)
    if (reset) {
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0])
      gl.clearBufferfv(gl.COLOR, 1, [0, 1, 0, 1])
      gl.clearBufferfv(gl.COLOR, 2, [slopeCode[1], slopeCode[1], slopeCode[1], 1])
    }
    gl.useProgram(program!)
    gl.bindVertexArray(vao)
    gl.disable(gl.BLEND)
    gl.enable(gl.SCISSOR_TEST)
    gl.viewport(0, 0, width, height)
    target.textures.forEach((texture, i) => {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, texture)
    })
    for (const pass of strokePasses(strokes, from, to, width, height)) {
      const count = batch.fill(strokes, pass.from, pass.to)
      if (!count) continue
      const {x0, y0, x1, y1} = pass.rect
      gl.uniform1i(uniforms.uStrokeCount, count)
      gl.uniform4fv(uniforms['uStrokeShape[0]'], batch.shapes, 0, count * 4)
      gl.uniform4fv(uniforms['uStrokeColor[0]'], batch.colors, 0, count * 4)
      gl.uniform1iv(uniforms['uStrokeMode[0]'], batch.modes, 0, count)
      gl.scissor(x0, y0, x1 - x0, y1 - y0)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, scratch.framebuffer)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scratch.framebuffer)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer)
      for (let i = 0; i < 3; i++) {
        gl.readBuffer(attachments[i])
        one.fill(gl.NONE)
        one[i] = attachments[i]
        gl.drawBuffers(one)
        gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      }
      gl.drawBuffers(attachments)
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
    gl.disable(gl.SCISSOR_TEST)
    return true
  }

  function status(): StrokeBakerStatus {
    if (disposed) return 'failed'
    link(false)
    return program ? 'ready' : failed ? 'failed' : 'compiling'
  }

  return {
    history, slopeCode, width, height, status,
    prepare(strokes) {
      if (status() !== 'ready') return {live: Math.max(0, strokes.length - history.options.live)}
      const plan = history.plan(strokes)
      if (plan.bake && plan.entry) {
        const {reset, from, to} = plan.bake
        if (!bake(plan.entry.handle, strokes, reset, from, to)) {
          history.drop(plan.entry)
          return {live: Math.max(0, strokes.length - history.options.live)}
        }
        plan.entry.ledger.record(strokes, to)
      }
      return {textures: plan.entry?.handle, live: plan.live}
    },
    end() {
      history.end()
      if (!history.entries.length && scratch) {
        release(scratch)
        scratch = undefined
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      // A lost context took every object with it: forget them without calls on the dead context.
      const live = !gl.isContextLost()
      history.clear(live)
      if (scratch && live) release(scratch)
      scratch = undefined
      program = undefined
      gate.dispose(live)
      if (live) gl.deleteVertexArray(vao)
    },
  }
}
