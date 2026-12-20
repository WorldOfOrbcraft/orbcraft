// Disc program variants and their compile scheduling (docs/disc-async.md).
import {eclipseUniformNames} from '../eclipse'
import {pointLightUniformNames} from '../pointLights'
import {createProgramGate, type ProgramGateStats, type ProgramSources} from '../programGate'
import {naturalFragment, naturalPreviewFragment} from './natural'
import {discFragment, discVertex} from './shaders'
import {discUnits} from './textureUnits'
import {realismUniformNames, REALISM_ALL} from './realism'

export const discUniformNames = [
  ...eclipseUniformNames, ...pointLightUniformNames, 'ocRingBands', 'ocRingRange', 'surfaceImage', 'hasSurfaceImage', 'surfaceWater', 'cloudImage', 'hasCloudImage', 'discRelief', 'hasDiscRelief', 'uLens', 'uSphere', 'uAxes', 'uDisc', 'uFracture', 'uFractureEnds', 'uFigure', 'uFigureInverse', 'uTide', 'uPitch', 'uState', 'uColor', 'uAccent', 'uShadow', 'uLight',
  'uOptions', 'uBiome', 'uStrokeCount', 'uStrokeShape[0]', 'uStrokeColor[0]', 'uStrokeMode[0]',
  'uStrokeBaked', 'uBakeLayer', 'uBakeMaterial', 'uBakeSlope', 'uSlopeCode', 'uEmissive', ...realismUniformNames,
] as const

export interface DiscProgram {
  program: WebGLProgram
  uniforms: Record<(typeof discUniformNames)[number], WebGLUniformLocation | null>
}

/** Program variants: bit 0 adds strokes, bit 1 selects natural shading, bit 2 adds a force field, bit 3 omits ground hidden by an opaque map,
 * bit 4 reads open water from an explicit mask (docs/disc-water-mask.md).
 * Bits 5 to 8 hold biome + 1 for a specialised procedural program, zero for a shared one.
 * Bit 9 (512, 0.49) selects the physical variant of the natural material (docs/guides/realism.md).
 * Bits 10 to 13 (0.50) hold the physical features compiled into it (`REALISM_FEATURES` << 10); all four are the 0.49
 * physical program, whose link took about 10 s on D3D11. */
export const REALISM_VARIANT = 512
export const REALISM_SHIFT = 10
/** The physical variant with every feature: what 0.49 compiled for every disc with `realism`. */
export const REALISM_FULL = REALISM_VARIANT | REALISM_ALL << REALISM_SHIFT
function variantSources(variant: number): ProgramSources {
  const strokes = Boolean(variant & 1), water = Boolean(variant & 16)
  const realism = variant & REALISM_VARIANT ? (variant >>> REALISM_SHIFT) & REALISM_ALL : false
  let fragment = variant & 2 ? naturalFragment(strokes, Boolean(variant & 4), Boolean(variant & 8), water, realism) : discFragment(strokes, water)
  const biome = ((variant >>> 5) & 15) - 1
  if (biome >= 0) {
    // Fold material predicates only. The loop limits still need a uniform dependency
    // to keep large cellular searches rolled on ANGLE (see ndLimit and cells).
    fragment = fragment.replace(/\buBiome\s*(==|!=)\s*(\d+)\b/g,
      (_, op: string, value: string) => `(${biome} ${op} ${value})`)
  }
  return {vertex: discVertex, fragment}
}

/** Reads the uniform locations of a linked variant and binds the stroke layers' texture units. */
function prepareProgram(gl: WebGL2RenderingContext, program: WebGLProgram, variant: number): DiscProgram {
  const uniforms = Object.fromEntries(discUniformNames.map(name => [name, gl.getUniformLocation(program, name)])) as
    DiscProgram['uniforms']
  if (variant & 1) {
    gl.useProgram(program)
    gl.uniform1i(uniforms.uBakeLayer, discUnits.bakeLayer)
    gl.uniform1i(uniforms.uBakeMaterial, discUnits.bakeMaterial)
    gl.uniform1i(uniforms.uBakeSlope, discUnits.bakeSlope)
  }
  return {program, uniforms}
}

export type DiscProgramStatus = 'compiling' | 'ready' | 'failed'

export interface DiscPrograms {
  readonly vao: WebGLVertexArrayObject
  /** True when every variant, including the default one, compiles without waiting on the driver. */
  readonly deferred: boolean
  /** Features of the initial material, excluding strokes. 10 is the shared opaque map. */
  readonly preview: number
  /**
   * The compiled variant, `false` when it cannot compile, or `undefined` while it compiles in the background.
   * Never reads link status or uniforms of a program the driver has not reported complete.
   */
  get(variant: number): DiscProgram | false | undefined
  /** Look up an existing fallback without starting another compilation. */
  peek(variant: number): DiscProgram | undefined
  /** Retire completed background programs, reporting a change even on a link failure. */
  poll(): boolean
  /** Status of the disc programs. The renderer also checks the baker when a visible history exceeds a batch. */
  status(): DiscProgramStatus
  /** Programs still compiling in the background. */
  compiling(): boolean
  /** Counters of the program gate (0.50). */
  stats(): ProgramGateStats
  dispose(): void
}

/**
 * Default: compiles the stroke-free program now (blocking), and natural variants in the background when the
 * driver offers KHR_parallel_shader_compile. `defer` with that extension issues every variant without waiting,
 * starting the preview pair at once. A mapped viewer only needs the shared opaque map at creation.
 * Without the extension `defer` changes nothing unless `spread` is set (0.50, `ProgramGateOptions.spread`): then the
 * links run one at a time, each read once a fence after it has signalled, so no frame waits on the driver.
 */
export function createDiscPrograms(gl: WebGL2RenderingContext, defer = false, material: 'basic' | 'natural' | 'interactive' | 'mapped' = 'basic',
  spread = false): DiscPrograms | undefined {
  // The host polls from its frame loop (render, ready), so the gate schedules nothing of its own.
  // A viewer of opaque maps needs just the shared mapped shader and, on demand, a water variant.
  const mapped = material === 'mapped'
  // In an all-natural view the two boot programs themselves provide the preview.
  // Keep the ordinary program keys and avoid compiling another pair for the fallback.
  function sources(key: number): ProgramSources {
    if (mapped && key === 0) return variantSources(10)
    if (preview && key < 2) return {vertex: discVertex, fragment: naturalPreviewFragment(key === 1, !!(preview & 4))}
    return variantSources(key)
  }
  const gate = createProgramGate<number>(gl, sources, {schedule: false, spread: defer && spread})
  const deferred = Boolean(defer && gate.background)
  const preview = mapped ? 10 : !deferred || material === 'basic' ? 0 : material === 'interactive' ? 6 : 2
  // `false` records a variant the context could not compile.
  const variants: (DiscProgram | false | undefined)[] = []
  if (!deferred) {
    const plain = gate.get(0, true)
    if (!plain) {
      gate.dispose()
      return
    }
    variants[0] = prepareProgram(gl, plain, 0)
  }
  const vao = gl.createVertexArray()
  if (!vao) {
    gate.dispose()
    return
  }
  let failed = false

  function fail() {
    // Without the default program nothing can draw: stop every compile so pending work converges.
    failed = true
    gate.cancel()
  }

  function get(variant: number): DiscProgram | false | undefined {
    if (variants[variant] !== undefined) return variants[variant]
    if (failed) return variants[variant] = false
    // Without background compile, or for the default and stroke programs outside deferred mode, this links now.
    const program = gate.get(variant, !(deferred || variant & 2))
    if (program === undefined) return
    const done = variants[variant] = program && prepareProgram(gl, program, variant)
    if (!done && variant === 0) fail()
    return done
  }

  if (deferred) {
    // A stroke history needs its own fallback. Issue both without a blocking read.
    get(0)
    if (!mapped) get(1)
  }

  return {
    vao,
    deferred,
    preview,
    get,
    peek: variant => variants[variant] || undefined,
    poll() {
      const finished = gate.poll()
      for (const variant of finished) get(variant)
      return finished.length > 0
    },
    status() {
      if (failed) return 'failed'
      if (!deferred) return 'ready'
      return variants[0] && (mapped || variants[1] !== undefined) ? 'ready' : 'compiling'
    },
    compiling: () => gate.pending(),
    stats: () => gate.stats(),
    dispose() {
      gl.deleteVertexArray(vao)
      variants.length = 0
      gate.dispose(true)
    },
  }
}

interface MaterialChoice {
  variant: number
  compiled: DiscProgram | false | undefined
}

export function canDrawMaterial(wanted: number, choice: MaterialChoice) {
  // A pen-free fallback would silently erase the painted layer.
  return !!choice.compiled && (!(wanted & 1) || !!(choice.variant & 1))
}

/** Keep the requested layers on a fallback when available. A host can require a field-capable program. */
export function programFor(programs: DiscPrograms, wanted: number, specialization: number, requireFields: boolean): MaterialChoice {
  // In a mapped-only viewer, the ordinary map already occupies the initial slot.
  if ((programs.preview & 8) && !(wanted & (16 | REALISM_VARIANT))) return {variant: programs.preview, compiled: programs.get(0)}
  // Compile the force-aware version from first use. Its disabled clock costs no grid or texture.
  wanted |= programs.preview
  // Mapped surfaces share a short shader. Its fallback still needs the right procedural material.
  const key = (wanted & 2) && !(wanted & 8) ? wanted | specialization : wanted
  let compiled = programs.get(key)
  if (compiled === false && key !== wanted) return programFor(programs, wanted, 0, requireFields)
  if (compiled) return {variant: wanted, compiled}
  if (wanted & REALISM_VARIANT) {
    // Until the physical program links (or if it cannot): a linked physical program with more features draws the
    // same picture (its extra features are off in the uniforms, 0.50); otherwise the natural material. Never wait.
    const features = (wanted >>> REALISM_SHIFT) & REALISM_ALL, rest = key & ~(REALISM_ALL << REALISM_SHIFT)
    if (compiled === undefined) for (let more = features + 1; more <= REALISM_ALL; more++) {
      if ((more & features) !== features) continue
      const wider = programs.peek(rest | more << REALISM_SHIFT)
      if (wider) return {variant: (wanted & ~(REALISM_ALL << REALISM_SHIFT)) | more << REALISM_SHIFT, compiled: wider}
    }
    const plain = wanted & ~(REALISM_VARIANT | REALISM_ALL << REALISM_SHIFT)
    const existing = compiled === undefined && programs.peek(key & ~(REALISM_VARIANT | REALISM_ALL << REALISM_SHIFT))
    return existing ? {variant: plain, compiled: existing} : programFor(programs, plain, specialization, requireFields)
  }
  if (wanted & 16) {
    // Until the mask program links, keep drawing with the colour rule; never wait for it.
    const plain = wanted & ~16
    const existing = compiled === undefined && programs.peek(key & ~16)
    return existing ? {variant: plain, compiled: existing} : programFor(programs, plain, specialization, requireFields)
  }
  if (wanted & 8) {
    // Continue the previous natural view if already available. Do not compile the expensive
    // procedural material just to wait for a simpler program. Retry it only on a link failure.
    const full = wanted & ~8
    if (compiled === false) return programFor(programs, full, specialization, requireFields)
    const existing = programs.peek(full | specialization)
    if (existing) return {variant: full, compiled: existing}
  }
  if ((wanted & 4) && !(programs.preview & 4)) {
    if (requireFields) return {variant: wanted, compiled}
    if ((compiled = programs.get(key & ~4))) return {variant: wanted & ~4, compiled}
  }
  if (wanted & 2 && (compiled = programs.get(wanted & 1))) return {variant: programs.preview | (wanted & 1), compiled}
  return {variant: programs.preview, compiled: programs.get(0)}
}
