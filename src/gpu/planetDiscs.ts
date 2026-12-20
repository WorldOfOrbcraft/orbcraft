import {bindEclipse, type EclipseField} from './eclipse'
import {bindPointLights, type PointLightField} from './pointLights'
import type {LogFieldScale} from '../core/fieldScale'
export {SHAKE_LOG_SCALE, logFieldScale, logFieldValue, logFieldTicks, logFieldGLSL, type LogFieldScale} from '../core/fieldScale'
export {createEclipseField, eclipseVisibility, type EclipseField, type EclipseBody, type DistantSun} from './eclipse'
export {createPointLights, addPointIrradiance, POINT_LIGHT_CAPACITY, type PointLightField, type PointLightSource} from './pointLights'
export {radiativeCooling, BASALT_COOLING, STEFAN_BOLTZMANN, type CoolingCurve, type CoolingFragment, type CoolingMaterial, type CoolingState} from './radiativeCooling'
import type {SphereLens} from '../simulation/impactCamera'
import type {DiscTidalFigure} from './tide'
import {tidalMatricesOnPlanetDisc} from './discs/coordinates'
export {equilibriumElongation, isViewTide, prolateTide, tidalFrame, tidalMatrices, type DiscTidalFigure, type TidalFigure, type ViewTidalFigure} from './tide'
import type {SurfaceImageSource} from './surfaceImage'
import {createRingBands} from './discs/ringBands'
import {discNoiseSeed} from './discs/terrainNoise'
export * from './discs/generatedBed'
import type {RingProfile} from './ringProfile'
export type {RingProfile} from './ringProfile'
export {planetPortraitRadius, planetPortrait, planetPortraitReach, type PortraitSubject, type PortraitOptions, type PortraitFrame} from './discs/portrait'
import type {DiscRelief} from './discs/relief'
export {createDiscRelief, discReliefKernelLoaded, loadDiscReliefKernel, type DiscRelief, type DiscReliefInput} from './discs/relief'
import {createDiscImages} from './discs/images'
import {waterMaskFits, type DiscWaterMask} from './discs/waterMask'
export {createDiscWaterMask, checkDiscWaterMask, type DiscWaterMask, type DiscWaterMaskInput} from './discs/waterMask'
import {sphereBounds} from './discs/lens'
import {discUnits} from './discs/textureUnits'
import {createStrokeBaker, type StrokeBaker, type StrokeTextures} from './discs/strokeBake'
import {createForceFieldBinding, type ForceFieldBinding, type ForceMaterial} from './discs/forceField'
import type {ForceFrame} from '../simulation/forceFrames'
export type {ForceMaterial} from './discs/forceField'
import {canDrawMaterial, createDiscPrograms, programFor, REALISM_SHIFT, REALISM_VARIANT, type DiscProgram, type DiscPrograms, type DiscProgramStatus} from './discs/programs'
import {createRealismBinding, realismFeatures, REALISM_ALL, type RealismBinding} from './discs/realism'
import type {ProgramGateStats} from './programGate'
import type {PlanetRealism} from './realism'
export type {PlanetRealism} from './realism'
import {StrokeUniforms, rgb, strokeBatch} from './discs/strokes'

export {projectOnPlanetDisc, locateOnPlanetDisc, planetDiscFrame, viewToBodyOnPlanetDisc, bodyTidalFigure, tidalMatricesOnPlanetDisc, type TidePose} from './discs/coordinates'
export {drawPlanetCanvas, clearPlanetCanvasCaches, planetCanvasStats, type PlanetCanvasOptions} from './discs/canvas'
// 0.50: the CPU raster and the temporary software fallback's frame budget (docs/guides/gpu.md#planet-canvas-cpu).
export {rasterPlanetDisc, planPlanetRaster, planetFallbackSamples, drawPlanetsCanvas, type DiscRaster, type PlanetCanvasStats,
  type PlanetFallbackBudget} from './discs/canvas'

export interface PlanetDiscStroke {
  lon: number
  lat: number
  radius: number
  color: string
  strength: number
  mode: 'raise' | 'lower' | 'paint' | 'ice' | 'lava'
}

export interface PlanetDisc {
  x: number
  y: number
  radius: number
  seed: number
  angle: number
  /** Decoded, immutable equirectangular colour image, north row first. Replace its identity to update. */
  surfaceImage?: SurfaceImageSource
  /** Skip this disc if its image or the program required for its orientation
   * is unavailable. Scientific viewers can supply an opaque, neutral no-data
   * background and switch renderer on a permanent upload failure. */
  requireSurfaceImage?: boolean
  /** All pixels of this immutable image have alpha 255. Lets natural shading skip the hidden terrain.
   * Leave unset for unknown coverage or even a single missing sample. Ignored if the texture cannot bind. */
  opaqueSurface?: boolean
  /**
   * Optional static open-water coverage paired with `surfaceImage` (same pixel size). Where present it decides water
   * (glint, waves, roughness) instead of the image colour; colour, alpha and ice are unchanged. A mask that does not
   * fit, cannot upload or whose program is not ready yet falls back to the colour rule. See docs/disc-water-mask.md.
   */
  surfaceWater?: DiscWaterMask
  /** An optional independent 2:1 cloud brightness map. Static; implies natural shading. */
  cloudImage?: SurfaceImageSource
  /** Tangent slopes from a cell-centred DEM, relit per frame. Uses the natural material. */
  relief?: DiscRelief
  /** Perspective ray geometry from orbitalCamera.sphere. Pixel fields use the drawing-buffer resolution. */
  lens?:SphereLens
  /** Observer latitude in radians. Positive values show the north pole. Nonzero values imply natural shading. */
  pitch?: number
  /** Body-fixed, illustrative surface disturbance. Implies the natural material. */
  field?: {forces: ForceFrame, mode: ForceMaterial, seconds: number,
    /** Shade ground motion on a logarithmic scale, e.g. `SHAKE_LOG_SCALE` (0.29, docs/render-0290.md §3). Default linear. */
    shake?: LogFieldScale}
  biome: 'ocean' | 'ice' | 'magma' | 'forest' | 'desert' | 'metal' | 'gas' | 'crystal'
  color: string
  accent: string
  shadow: string
  rings?: boolean
  /** Optional measured/display annulus. In natural mode it lies in the surface equator. */
  ringProfile?: RingProfile
  textureScale?: number
  atmosphere?: number
  light?: [number, number, number]
  /** Optional foreground shadows for natural discs. Same view axes as light. */
  eclipse?: EclipseField
  /**
   * Incandescent sources lighting the disc, e.g. an impact fireball (`createPointLights`, same view axes as light and
   * eclipse, disc radius as the receiver radius; docs/render-0290.md §4). Implies natural shading; also drawn by the
   * Canvas fallback.
   */
  pointLights?: PointLightField
  opacity?: number
  /**
   * Short-lived contact-front animation. Direction points from centre toward the hit, +y up, +z toward camera.
   * `ends: 2` (0.30) opens the shell from both ends of that axis, as a tidal tear does (`createImpactDebris().tear`);
   * default 1, one front from the contact.
   */
  fracture?: {direction:readonly [number,number,number],progress:number,ends?:1|2}
  /**
   * Tidally elongated figure (0.30, docs/render-0300.md §1): the same body-fixed `TidalFigure` as
   * `PlanetObject.setTide` (+X 90° E, +Y north, +Z 0° E), with `radius` the long semiaxis in pixels. The outline,
   * shading, eclipse and point-light positions, ring occlusion and the fracture follow the ellipsoid; maps stay on
   * planetocentric directions, so they stretch with it. Implies natural shading. Default: a sphere.
   *
   * 0.32: `{direction}` (`ViewTidalFigure`) gives the long axis in view coordinates instead, the axes of `fracture`
   * (+y up, +z toward the viewer; the camera axes under a `lens`), and the disc keeps it there as it spins. The figure
   * also draws on `lens` discs, with the lens sphere's radius as the long semiaxis; drawing, the Canvas fallback and
   * `locateOnPlanetDisc` / `projectOnPlanetDisc` resolve it the same way (`tidalMatricesOnPlanetDisc`).
   */
  tide?: DiscTidalFigure
  strokes?: readonly PlanetDiscStroke[]
  /**
   * Opt-in cover-quality material: linear lighting with a filmic curve, slope-derived relief, clouds, gas bands,
   * ice lineae, crystal facets, lava, ring shadows both ways. Costs more per pixel; falls back to the default
   * program when the context cannot compile it. Strokes, seeds and options behave as in the default material.
   */
  natural?: boolean
  /**
   * Draws the body as a light source (limb-darkened photosphere and corona, unaffected by `light`). Implies the
   * natural program; the corona widens the drawn extent to about two radii.
   */
  emissive?: boolean
  /**
   * Physical photometry and optics (0.49, docs/guides/realism.md): Rayleigh and Mie air, Cox–Munk ocean, night
   * emission, a two-stream cloud deck, and the limb-darkened, refracted eclipse light of `eclipse` fields made with
   * those options. Implies natural shading and compiles one more program; until it links the disc draws the natural
   * material. The Canvas fallback draws the same model. Omitted: the 0.48 picture, to the bit.
   */
  realism?: PlanetRealism
}

const biomes: readonly PlanetDisc['biome'][] = ['ocean', 'ice', 'magma', 'forest', 'desert', 'metal', 'gas', 'crystal']
const defaultLight = [-0.62, 0.55, 0.78] as const
const allLive = {live: 0} as const

function shortRange(value: number | undefined, fallback: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value! : fallback))
}

function extentOf(disc: PlanetDisc, width: number, height: number) {
  const {x, y, radius, rings, angle, seed} = disc
  if (![x, y, radius, angle, seed].every(Number.isFinite) || radius <= 0) return
  if (!shortRange(disc.opacity, 1, 0, 1)) return
  const atmosphere = shortRange(disc.atmosphere, 0.48, 0, 1)
  let halo = Math.max(rings ? Math.max(1.94,disc.ringProfile?.outer??0) : atmosphere ? 1.38 : 1, disc.emissive ? 2.02 : 1)
  // The physical sky reaches the top of its shell (0.49).
  const air = disc.realism?.air
  if (air && disc.realism!.radiusM > 0) halo = Math.max(halo, 1 + air.topM / disc.realism!.radiusM)
  if(disc.lens){
    const bounds=sphereBounds(disc.lens,halo,width,height)
    if(bounds)return {...bounds,bottom:height-bounds.bottom,top:height-bounds.top}
    return
  }
  const extent = radius * halo + 2
  const left = Math.max(0, Math.floor(x - extent))
  const right = Math.min(width, Math.ceil(x + extent))
  const bottom = Math.max(0, Math.floor(height - y - extent))
  const top = Math.min(height, Math.ceil(height - y + extent))
  return left < right && bottom < top ? {left, right, bottom, top} : undefined
}

function unitLight(light: readonly [number,number,number] | undefined) {
  const vector = light ?? defaultLight
  const length = Math.hypot(...vector)
  const [x, y, z] = length > 0 && Number.isFinite(length) ? vector : defaultLight
  const norm = Math.hypot(x, y, z)
  return [x / norm, y / norm, z / norm] as const
}

function naturalOf(disc: PlanetDisc) {
  return Boolean(disc.natural || disc.eclipse || disc.pointLights || disc.cloudImage || disc.relief || disc.emissive || disc.field || disc.pitch || disc.tide || disc.realism)
}

function materialKey(disc: PlanetDisc) {
  return (Math.max(0, biomes.indexOf(disc.biome)) + 1) << 5
}

function discVariant(disc: PlanetDisc, strokes: boolean, bound: boolean, water: boolean, naturalOnly: boolean, fullRealism = false) {
  const natural = naturalOnly || naturalOf(disc)
  const mapped = natural && bound && disc.opaqueSurface === true && !disc.emissive
  return Number(strokes) | (natural ? 2 : 0) | (disc.field ? 4 : 0) | (mapped ? 8 : 0) | (bound && water && !(natural && disc.emissive) ? 16 : 0) |
    (disc.realism && !disc.emissive ? REALISM_VARIANT | (fullRealism ? REALISM_ALL : realismFeatures(disc.realism)) << REALISM_SHIFT : 0)
}

export interface PlanetDiscsOptions {
  /**
   * Issue every shader compile without waiting for the driver (KHR_parallel_shader_compile), so creation returns
   * before the default program has linked. Draw a fallback until `ready()`. Without the extension (SwiftShader, for
   * one) this changes nothing unless `spreadCompile` is set: the default program links at creation. See
   * docs/disc-async.md.
   */
  deferCompile?: boolean
  /**
   * With `deferCompile`, also compile in the background on a driver without KHR_parallel_shader_compile (0.50,
   * `ProgramGateOptions.spread`): links one program at a time and reads each only once a fence after it has signalled,
   * so no `render` waits on the driver for a link; `render` returns false and `pending()` is true until the default
   * program is in, as with the extension (docs/guides/gpu.md#planet-canvas-cpu). Ignored where the extension exists.
   * Default false: without the extension programs link when first needed, as before 0.50.
   */
  spreadCompile?: boolean
  /**
   * With deferred background compilation, compile one procedural natural shader per visible biome.
   * This can shorten first use but costs more programs across a diverse scene. Compiler rounding
   * may change individual pixels. Opaque maps still share one shader. Default false.
   */
  specializeBiomes?: boolean
  /**
   * Request natural lighting for every disc. With deferred parallel compilation, keep that same
   * lighting and body-fixed terrain in the preview while the full material links. Otherwise equivalent
   * to setting natural on every disc. Default false.
   */
  naturalOnly?: boolean
  /**
   * Only opaque, non-emitting surface maps, without strokes or solver fields. Implies natural shading.
   * Links a single map program, plus a water-mask variant on demand. A visible disc outside this contract
   * or a refused surface upload clears the whole layer and returns false for a host fallback.
   */
  mappedOnly?: boolean
  /**
   * Optional (default) allows a temporary material without the requested field. Required returns a clear
   * frame and false for the host to render in software. Interactive also uses natural shading for all discs
   * and, with deferred parallel compilation, includes force support in every preview and material from the
   * start so placing the first stroke does not require another program.
   */
  fields?: 'optional' | 'required' | 'interactive'
  /** Resident surface, cloud and slope textures including mipmaps, in bytes. Default 256 MiB. Zero disables uploads. */
  imageCacheBytes?: number
  /**
   * Programs of discs with `realism` (0.50). 'per-feature' (default): one program per set of features a disc uses
   * (air, ocean, night, clouds), so a disc with air alone links only the air code; a linked program with more
   * features stands in while a smaller one compiles, with the same pixels. 'single': every such disc uses the one
   * program with all features, as in 0.49 (fewer programs when discs toggle features often; a slower first link).
   */
  realismPrograms?: 'per-feature' | 'single'
}

export type PlanetDiscsStatus = DiscProgramStatus | 'lost' | 'disposed'

/** Compile progress of a disc renderer (0.50; `ProgramGateStats` of its programs, without the stroke baker). */
export interface PlanetDiscsCompileStats extends ProgramGateStats {
  status: PlanetDiscsStatus
  /** Programs in flight or queued (`pending()`). */
  pending: boolean
}

/** Renders in input order into a dedicated WebGL2 canvas. Coordinates are CSS-independent device pixels. */
export function createPlanetDiscs(canvas: HTMLCanvasElement, options: PlanetDiscsOptions = {}): {
  /**
   * Clears the canvas and draws the bodies. Returns true when it drew the whole frame; false when it drew nothing
   * because the renderer is not ready or cannot draw a required field. Even with the base programs ready, a new
   * force field can need its own link. An unready call still starts the programs these bodies need and retires
   * finished ones.
   */
  render(bodies: readonly PlanetDisc[], time: number): boolean
  /**
   * Poll the programs required by the most recent visible scene without waiting. A new scene can introduce
   * long stroke histories that need an extra program. Always check the return value of `render`.
   */
  ready(): boolean
  /** Programs compiling in the background (natural variants; in deferred mode any variant). False after failure. */
  pending(): boolean
  /**
   * Poll background links without drawing. True when an unchanged view can be refreshed, including
   * a transition to a fallback. Stays true until render. Draw input, resize and scene changes directly.
   */
  needsRedraw(): boolean
  /** `compiling` until ready, `failed` when the default program cannot link, or `lost` / `disposed`. Non-blocking. */
  status(): PlanetDiscsStatus
  /**
   * Compile progress (0.50): programs started, linked, failed and queued, how completion is learned ('parallel',
   * 'fence', 'frames' or 'blocking') and the link-status reads that could have waited on the driver. Non-blocking.
   */
  compileStats(): PlanetDiscsCompileStats
  /**
   * Resolves with the status once it is no longer `compiling` (0.50): polled once per animation frame without
   * drawing. Variants a scene asks for later (a realism disc, a force field) can still be `pending()` then.
   */
  whenReady(): Promise<PlanetDiscsStatus>
  /** GPU size limit, before the renderer's upload budget is applied. */
  readonly maxTextureSize: number
  /** Uploads of surface, cloud, slope and water maps since creation or the last context restore. */
  readonly imageUploads: number
  /** Visible discs with a drawn image whose `surfaceWater` did not apply in the most recent render (mismatched size,
   * upload refused or failed, program not ready); they used the colour rule. */
  readonly waterMaskFallbacks: number
  /** Visible discs rejected by requireSurfaceImage or mappedOnly in the most recent render. */
  readonly skippedSurfaces: number
  /** Drop one uploaded source as soon as the owner retires it. Safe after context loss. */
  releaseImage(image: SurfaceImageSource | DiscRelief | DiscWaterMask): void
  dispose(): void
} | undefined {
  const budget=options.imageCacheBytes
  if(budget!==undefined&&(!Number.isSafeInteger(budget)||budget<0))throw RangeError('Invalid image cache budget')
  const gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false,
    depth: false, stencil: false, preserveDrawingBuffer: false,
  })
  if (!gl) return
  const defer = Boolean(options.deferCompile), spread = defer && Boolean(options.spreadCompile)
  const perBiome = Boolean(options.specializeBiomes)
  const fullRealism = options.realismPrograms === 'single'
  const mappedOnly = Boolean(options.mappedOnly)
  const interactive = options.fields === 'interactive' && !mappedOnly
  const requireFields = interactive || options.fields === 'required'
  const naturalOnly = mappedOnly || interactive || Boolean(options.naturalOnly)
  const material = mappedOnly ? 'mapped' : interactive ? 'interactive' : naturalOnly ? 'natural' : 'basic'
  const initial = createDiscPrograms(gl, defer, material, spread)
  if (!initial) return
  let resources: DiscPrograms | undefined = initial
  let disposed = false, skippedSurfaces = 0, waterMaskFallbacks = 0

  const textured = new WeakSet<WebGLProgram>(), cloudy = new WeakSet<WebGLProgram>(), relieved = new WeakSet<WebGLProgram>()
  let bands: ReturnType<typeof createRingBands> | undefined
  let images: ReturnType<typeof createDiscImages> | undefined
  let surface: ForceFieldBinding | undefined
  let realism: RealismBinding | undefined
  const perspective = new WeakSet<WebGLProgram>()
  const axes=new Float32Array(9)
  const fractured = new WeakSet<WebGLProgram>(), torn = new WeakSet<WebGLProgram>(), tidal = new WeakSet<WebGLProgram>()
  const live = new StrokeUniforms()
  // Older strokes are baked into textures created on first need; `false` records a context without support.
  // In deferred mode its program compiles in the background (docs/disc-stroke-async.md).
  let baker: StrokeBaker | false | undefined
  let needsBaker = false
  // ready(), status() and the host's idle poll may observe completion in any order.
  // Retain the signal until render consumes it, including a baker that pending() retired.
  let changed = false, waiting = false
  // A mapped view can be complete before its procedural fallback. Only describes the last submitted scene.
  let earlyFrame = false
  const prepared: ({textures?: StrokeTextures; live: number} | undefined)[] = []

  /** Whether any visible body has a history longer than one stroke batch. */
  function longHistory(bodies: readonly PlanetDisc[], width: number, height: number) {
    for (const disc of bodies) if ((disc.strokes?.length ?? 0) > strokeBatch && extentOf(disc, width, height)) return true
    return false
  }

  /**
   * Creates the baker on first need and settles its program. Never waits in deferred mode. `false` on a link
   * failure or without render-target support: those bodies keep only their newest strokes, as before.
   */
  function bakerStatus(programs: DiscPrograms) {
    baker ??= createStrokeBaker(gl!, {background: programs.deferred, spread}) ?? false
    if (!baker) return 'failed'
    const state = baker.status()
    if (state === 'failed') {
      baker.dispose()
      baker = false
    }
    return state
  }

  /** A baker whose program is still in flight, without starting one. */
  function bakerCompiling() {
    return Boolean(baker && baker.status() === 'compiling')
  }

  function pollPrograms(programs: DiscPrograms) {
    if (programs.poll()) changed = true
    const state = programs.status()
    if (state === 'failed' && baker) {
      baker.dispose()
      baker = false
    }
    return state
  }

  function sceneStatus(programs: DiscPrograms) {
    const state = pollPrograms(programs)
    return earlyFrame && state === 'compiling' ? 'ready' : state
  }

  function onLost(event: Event) {
    event.preventDefault()
    surface = undefined
    images = undefined
    bands = undefined
    realism = undefined
    resources = undefined
    // The lost context took the textures and the bake program with it; history is rebaked after restoration.
    if (baker) baker.dispose()
    baker = undefined
    needsBaker = earlyFrame = changed = waiting = false
  }
  function onRestored() {
    if (!disposed) {
      resources = createDiscPrograms(gl!, defer, material, spread)
      changed = true
    }
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  // Closures rather than methods, so that destructured `status`, `pending`, `compileStats` and `whenReady` work.
  function currentStatus(): PlanetDiscsStatus {
    if (disposed) return 'disposed'
    if (!resources || gl!.isContextLost()) return 'lost'
    const state = sceneStatus(resources)
    return state === 'ready' && needsBaker && bakerCompiling() ? 'compiling' : state
  }
  function isPending() {
    return Boolean(resources && !disposed && !gl!.isContextLost() && (resources.compiling() || bakerCompiling()))
  }
  return {
    render(bodies, time) {
      skippedSurfaces = 0
      waterMaskFallbacks = 0
      if (!resources || disposed || gl.isContextLost()) return false
      const width = gl.drawingBufferWidth
      const height = gl.drawingBufferHeight
      if (width <= 0 || height <= 0) return false
      // Retire completed programs even if the last disc of that variant has left view.
      const state = pollPrograms(resources)
      changed = earlyFrame = false
      waiting = state === 'compiling'
      const specialize = perBiome && resources.deferred
      needsBaker = !mappedOnly && longHistory(bodies, width, height)
      const {vao} = resources
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, width, height)
      gl.disable(gl.SCISSOR_TEST)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (state === 'failed') return false
      if (mappedOnly) {
        for (const disc of bodies) {
          if (disc.opaqueSurface === true && disc.surfaceImage && !disc.emissive && !disc.field && !disc.strokes?.length) continue
          if (extentOf(disc, width, height)) skippedSurfaces++
        }
        if (skippedSurfaces) return false
      }
      if (state !== 'ready') {
        // Start every visible material, even when the host has to use its software path.
        // A complete scene (often just maps) need not wait on an unused preview or pen.
        let ready = naturalOnly && bodies.length > 0
        for (const disc of bodies) {
          if (!extentOf(disc, width, height)) continue
          const wanted = discVariant(disc, !!disc.strokes?.length, !!disc.surfaceImage, !!disc.surfaceWater, naturalOnly, fullRealism)
          const choice = programFor(resources, wanted, specialize ? materialKey(disc) : 0, requireFields)
          if (!canDrawMaterial(wanted, choice)) ready = false
        }
        if (resources.deferred && needsBaker) bakerStatus(resources)
        if (!ready) return false
        waiting = false
      }
      // A visible history longer than one batch waits for the bake program rather than drawing fewer strokes.
      // Outside deferred mode this links now, as before; small scenes never create the baker.
      if (needsBaker && bakerStatus(resources) === 'compiling') {
        waiting = true
        return false
      }
      // Bake before drawing: baking binds its own framebuffers, program and textures.
      if (baker) baker.history.begin()
      prepared.length = bodies.length
      for (let i = 0; i < bodies.length; i++) {
        const strokes = bodies[i].strokes
        prepared[i] = undefined
        if (!strokes) continue
        if (strokes.length <= strokeBatch && !(baker && baker.history.entries.length)) {
          prepared[i] = allLive
          continue
        }
        if (!extentOf(bodies[i], width, height)) {
          if (baker) baker.history.touch(strokes)
          continue
        }
        prepared[i] = baker ? baker.prepare(strokes) : {live: Math.max(0, strokes.length - strokeBatch)}
      }
      if (baker) baker.end()
      if (!bodies.length) return true
      gl.viewport(0, 0, width, height)
      gl.bindVertexArray(vao)
      gl.enable(gl.BLEND)
      gl.blendEquation(gl.FUNC_ADD)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.enable(gl.SCISSOR_TEST)
      let current: WebGLProgram | undefined
      let incomplete = false
      for (let i = 0; i < bodies.length; i++) {
        const disc = bodies[i]
        const bounds = extentOf(disc, width, height)
        if (!bounds) continue
        const {left, right, bottom, top} = bounds
        const {x, y, radius, rings, biome, seed, angle} = disc
        const opacity = shortRange(disc.opacity, 1, 0, 1)
        const atmosphere = shortRange(disc.atmosphere, 0.48, 0, 1)
        const plan = prepared[i]
        const count = disc.strokes && plan ? live.fill(disc.strokes, plan.live, disc.strokes.length) : 0
        const baked = plan?.textures
        // Decide only after a successful bind. Oversize, zero-budget and failed uploads still
        // need the normal untextured material, even if the source image was fully opaque.
        const ground = disc.surfaceImage && (images ??= createDiscImages(gl,budget)).bind(disc.surfaceImage)
        if ((mappedOnly || disc.requireSurfaceImage) && !ground) {
          skippedSurfaces++
          if (mappedOnly) incomplete = true
          continue
        }
        // The mask refines a drawn image only; bound on its own unit, reserving the image.
        const water = ground && disc.surfaceWater ? waterMaskFits(disc.surfaceWater, disc.surfaceImage!) &&
          images!.bind(disc.surfaceWater, images!.water, disc.surfaceImage) : false
        const wanted = discVariant(disc, !!(count || baked), !!ground, water, naturalOnly, fullRealism)
        const chosen = programFor(resources, wanted, specialize ? materialKey(disc) : 0, requireFields)
        // Preserve the complete painted layer in an all-natural preview, even if the pen shader failed.
        let {variant} = chosen
        if (((naturalOnly || state === 'compiling') && !canDrawMaterial(wanted, chosen)) || (requireFields && disc.field && !chosen.compiled)) {
          // A bind can change the required program after preflight. Start the other discs' links too.
          incomplete = true
          continue
        }
        if (!chosen.compiled) variant = 0
        // An emitting body has no surface water to decide.
        if (ground && disc.surfaceWater && !(variant & 16) && !(variant & 2 && disc.emissive)) waterMaskFallbacks++
        // The basic program cannot represent a tilted pole. A scientific
        // caller should never see an apparently measured but shifted map.
        if (disc.requireSurfaceImage && (wanted & 2) && !(variant & 2)) {skippedSurfaces++; continue}
        const compiled = chosen.compiled || resources.get(0) as DiscProgram
        const {program, uniforms} = compiled
        if (program !== current) gl.useProgram(current = program)

        gl.scissor(left, bottom, right - left, top - bottom)
        gl.uniform3f(uniforms.uDisc, x, height - y, radius)
        const lens=disc.lens
        if(lens) {
          gl.uniform3f(uniforms.uLens,lens.x,height-lens.y,lens.focal)
          gl.uniform3f(uniforms.uSphere,...lens.center)
          for(let j=0;j<3;j++)axes.set(lens.axes[j],j*3)
          gl.uniformMatrix3fv(uniforms.uAxes,false,axes)
          perspective.add(program)
        } else if(perspective.delete(program)) gl.uniform3f(uniforms.uLens,0,0,0)
        const broken=disc.fracture
        if(broken) {
          gl.uniform4f(uniforms.uFracture,...unitLight(broken.direction),shortRange(broken.progress,0,0,1))
          fractured.add(program)
        } else if(fractured.delete(program)) gl.uniform4f(uniforms.uFracture,0,0,0,0)
        if(broken?.ends===2) {
          if(!torn.has(program)) {gl.uniform1f(uniforms.uFractureEnds,2); torn.add(program)}
        } else if(torn.delete(program)) gl.uniform1f(uniforms.uFractureEnds,1)
        const pitch = shortRange(disc.pitch, 0, -Math.PI/2, Math.PI/2)
        if (variant & 2) gl.uniform2f(uniforms.uPitch, Math.cos(pitch), Math.sin(pitch))
        // Matrices keyed by the figure's identity (and, for a view direction, the pose). An invalid figure draws the
        // sphere, like other out-of-range disc options.
        const figure = variant & 2 && disc.tide ? tidalMatricesOnPlanetDisc(disc) : undefined
        if (figure) {
          gl.uniformMatrix3fv(uniforms.uFigure, false, figure.forward)
          gl.uniformMatrix3fv(uniforms.uFigureInverse, false, figure.inverse)
          gl.uniform1f(uniforms.uTide, 1)
          tidal.add(program)
        } else if (tidal.delete(program)) gl.uniform1f(uniforms.uTide, 0)
        if (variant & 4 && disc.field) {
          const {forces, mode, seconds, shake} = disc.field
          surface ??= createForceFieldBinding(gl)
          const bound = surface.bind(program, forces, mode, seconds % 62832, shake)
          if (!bound && requireFields) {
            incomplete = true
            continue
          }
        } else if (variant & 4) surface?.disable(program)
        if (rings && disc.ringProfile && uniforms.ocRingRange) bands ??= createRingBands(gl)
        bands?.bind(compiled,rings ? disc.ringProfile : undefined)
        if (variant & 16 && images) gl.uniform1i(uniforms.surfaceWater, images.water)
        if (ground && images) {
          gl.uniform1i(uniforms.surfaceImage, images.slot)
          gl.uniform1f(uniforms.hasSurfaceImage, 1)
          textured.add(program)
        } else if (textured.delete(program)) gl.uniform1f(uniforms.hasSurfaceImage, 0)
        if (disc.cloudImage && uniforms.hasCloudImage && (images ??= createDiscImages(gl,budget)).bind(disc.cloudImage,images.cloud,textured.has(program)?disc.surfaceImage:undefined,variant & 16?disc.surfaceWater:undefined)) {
          gl.uniform1i(uniforms.cloudImage, images.cloud)
          gl.uniform1f(uniforms.hasCloudImage, 1)
          cloudy.add(program)
        } else if (cloudy.delete(program)) gl.uniform1f(uniforms.hasCloudImage, 0)
        if (disc.relief && uniforms.hasDiscRelief && (images ??= createDiscImages(gl,budget)).bind(disc.relief,images.relief,
            textured.has(program)?disc.surfaceImage:undefined,cloudy.has(program)?disc.cloudImage:undefined,variant & 16?disc.surfaceWater:undefined)) {
          gl.uniform1i(uniforms.discRelief, images.relief)
          gl.uniform1f(uniforms.hasDiscRelief, 1)
          relieved.add(program)
        } else if (relieved.delete(program)) gl.uniform1f(uniforms.hasDiscRelief, 0)
        gl.uniform4f(uniforms.uState, discNoiseSeed(seed), angle % (2 * Math.PI),
          Number.isFinite(time) ? time % 62832 : 0, shortRange(disc.textureScale, 1, .1, 8))
        gl.uniform3f(uniforms.uColor, ...rgb(disc.color, 0x235886))
        gl.uniform3f(uniforms.uAccent, ...rgb(disc.accent, 0xa9e7f2))
        gl.uniform3f(uniforms.uShadow, ...rgb(disc.shadow, 0x09131f))
        gl.uniform3f(uniforms.uLight, ...unitLight(disc.light))
        if (variant & 2) {bindEclipse(gl,uniforms,disc.eclipse); bindPointLights(gl,uniforms,disc.pointLights)}
        if (variant & REALISM_VARIANT && disc.realism) {
          // The night mask binds beside the layers this draw already holds; a refused upload drops only the emission.
          const nightMask = disc.realism.night?.mask
          const night = !!nightMask && (images ??= createDiscImages(gl,budget)).bind(nightMask, discUnits.night,
            textured.has(program)?disc.surfaceImage:undefined, cloudy.has(program)?disc.cloudImage:undefined, variant & 16?disc.surfaceWater:undefined,
            relieved.has(program)?disc.relief:undefined)
          ;(realism ??= createRealismBinding(gl)).bind(gl, uniforms, disc.realism, unitLight(disc.light), disc.eclipse, night)
        }
        gl.uniform3f(uniforms.uOptions, atmosphere, opacity, Number(Boolean(rings)))
        gl.uniform1i(uniforms.uBiome, Math.max(0, biomes.indexOf(biome)))
        if (variant & 2) gl.uniform1f(uniforms.uEmissive, disc.emissive ? 1 : 0)
        if (!(variant & 1)) {
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          continue
        }
        gl.uniform1i(uniforms.uStrokeCount, count)
        if (count) {
          gl.uniform4fv(uniforms['uStrokeShape[0]'], live.shapes, 0, count * 4)
          gl.uniform4fv(uniforms['uStrokeColor[0]'], live.colors, 0, count * 4)
          gl.uniform1iv(uniforms['uStrokeMode[0]'], live.modes, 0, count)
        }
        gl.uniform1i(uniforms.uStrokeBaked, baked ? 1 : 0)
        if (baked && baker) {
          baked.textures.forEach((texture, unit) => {
            gl.activeTexture(gl.TEXTURE0 + unit)
            gl.bindTexture(gl.TEXTURE_2D, texture)
          })
          gl.uniform3f(uniforms.uSlopeCode, ...baker.slopeCode)
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      prepared.length = 0
      gl.disable(gl.SCISSOR_TEST)
      if (incomplete) {
        // Keep the whole software scene visible. A link completion will wake a stationary host.
        gl.clear(gl.COLOR_BUFFER_BIT)
        return false
      }
      earlyFrame = state === 'compiling'
      return true
    },
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
    get skippedSurfaces(){return skippedSurfaces},
    get waterMaskFallbacks(){return waterMaskFallbacks},
    get imageUploads(){return images?.uploads??0},
    releaseImage(image) { images?.release(image) },
    ready() {
      if (!resources || disposed || gl.isContextLost()) return false
      return sceneStatus(resources) === 'ready' && !(needsBaker && bakerCompiling())
    },
    pending: isPending,
    needsRedraw() {
      if (!resources || disposed || (!waiting && !changed && !resources.compiling()) || gl.isContextLost()) return false
      const state = pollPrograms(resources)
      if (needsBaker && bakerCompiling()) return false
      if (state === 'compiling') return naturalOnly && changed
      return waiting || changed
    },
    compileStats() {
      const stats = resources?.stats() ?? {mode: 'blocking', started: 0, ready: 0, failed: 0, queued: 0, blockingReads: 0, blockingMs: 0, longestBlockingMs: 0}
      return {...stats, status: currentStatus(), pending: isPending()}
    },
    whenReady() {
      return new Promise<PlanetDiscsStatus>(resolve => {
        const check = () => {
          const state = currentStatus()
          if (state !== 'compiling') return resolve(state)
          const frame = globalThis.requestAnimationFrame
          if (typeof frame === 'function') frame(check)
          else setTimeout(check, 16)
        }
        check()
      })
    },
    status: currentStatus,
    dispose() {
      if (disposed) return
      disposed = true
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      bands?.dispose()
      images?.dispose()
      images = undefined
      surface?.dispose()
      surface = undefined
      realism?.dispose()
      realism = undefined
      if (baker) baker.dispose()
      baker = undefined
      if (resources) {
        resources.dispose()
        resources = undefined
      }
    },
  }
}
