import {
  DirectionalLight, Frustum, Matrix4, Object3D, PerspectiveCamera, Scene, Sphere, SpotLight, Vector3,
  type Group, type WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import type {QualityPreset} from '../core/quality'
import {resolveGasSettings, type GasParameters, type GasPresetName, type GasSettings} from './gasSettings'
import type {GasSurfaceParameters} from './gasSurface'
import {createGasMeshes} from './gasThree'

export {gasPresetDefaults, gasPresets, parseGasSettings, serializeGasSettings} from './gasSettings'
export type {GasParameters, GasPresetName, GasSettings} from './gasSettings'

type ResolvedGasParameters = GasSurfaceParameters

export interface GasPlanet extends Object3D {
  readonly isPlanet: true
  readonly planetType: 'gas'
  readonly params: Readonly<ResolvedGasParameters>
  readonly boundingRadius: number
  readonly surfaceRadius: number
  lightSource: Object3D | Vector3 | null
  time: number
  get<Key extends keyof ResolvedGasParameters>(key: Key): ResolvedGasParameters[Key]
  set(patch: GasParameters): this
  set<Key extends keyof GasParameters>(key: Key, value: GasParameters[Key]): this
  applyPreset(name: GasPresetName, options?: {setType?: boolean}): this
  randomizeSeed(): number
  update(delta: number): void
  transition(patch: GasParameters, options?: {duration?: number}): this
  readonly transitioning: string[]
  dispose(): void
}

export interface GasRendererOptions {
  background?: 'transparent' | 'stars'
  output?: 'auto' | 'display' | 'linear'
  depthTest?: boolean
  depthWrite?: boolean
  scissor?: boolean
  autoUpdate?: boolean
  maxDelta?: number
  impostors?: boolean
  impostorPixels?: number
  impostorUpdates?: number
  impostorAngle?: number
  impostorRefresh?: number
  impostorAtlasSize?: number
}

interface GasRenderOptions {
  target?: WebGLRenderTarget | null
  delta?: number
}

interface GasPrepareOptions {
  modes?: boolean
  bake?: boolean
  target?: WebGLRenderTarget | null
  onProgress?: (progress: {
    stage: 'shaders' | 'noise' | 'weather' | 'prime'
    progress: number
    stageEnd: number
    done: number
    total: number
  }) => void
}

export interface GasRenderer {
  readonly renderer: WebGLRenderer
  readonly options: Required<GasRendererOptions>
  readonly info: {planets: number; culled: number; pending: number; impostors: number; captures: number}
  readonly pending: number
  setOptions(options: GasRendererOptions): this
  release(planet: GasPlanet): void
  render(planets: Object3D | GasPlanet[], camera: PerspectiveCamera, options?: GasRenderOptions): void
  prepare(planets: Object3D | GasPlanet[], camera?: PerspectiveCamera | null, options?: GasPrepareOptions): Promise<void>
  compile(planets: GasPlanet | GasPlanet[], camera?: PerspectiveCamera): Promise<void>
  dispose(): void
}

export const gasQuality = {
  performance: {renderResolution: 0.5, meshResolution: 32, textureSize: 256},
  balanced: {renderResolution: 0.75, meshResolution: 64, textureSize: 512},
  quality: {renderResolution: 1, meshResolution: 128, textureSize: 1024},
} as const satisfies Record<QualityPreset, object>

export interface GasBakeOptions {
  meshResolution?: number
  textureSize?: number
  atmosphere?: boolean
  rings?: boolean
  onProgress?: (message: string) => void
}

export interface BakedGasPlanet extends Group {
  dispose(): void
}

const liveTextureWidth = {performance: 128, balanced: 256, quality: 384} as const
const liveRefreshSeconds = 1 / 8

type GasValue = ResolvedGasParameters[keyof ResolvedGasParameters]
type GasKey = keyof ResolvedGasParameters

function interpolate(from: GasValue, to: GasValue, progress: number): GasValue {
  if (typeof from === 'number' && typeof to === 'number') return from + (to - from) * progress
  if (Array.isArray(from) && Array.isArray(to)) {
    return [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress,
      from[2] + (to[2] - from[2]) * progress]
  }
  return to
}

function affectsTexture(key: GasKey) {
  return key !== 'radius' && key !== 'gasTilt' && key !== 'gasLimb' &&
    !key.startsWith('gasRing') && !key.startsWith('gasAtmo')
}

class LiveGasPlanet extends Object3D implements GasPlanet {
  readonly isPlanet = true
  readonly planetType = 'gas'
  readonly meshes: ReturnType<typeof createGasMeshes>
  lightSource: GasPlanet['lightSource'] = null
  time: number
  disposed = false
  private values: GasSurfaceParameters
  private preset: GasPresetName
  private transitions = new Map<GasKey, {from: GasValue; to: GasValue; elapsed: number; duration: number}>()
  private paintedTime?: number
  private lastPaint = -Infinity
  private dirty = true
  private transitionDirty = false

  constructor(settings: GasSettings, quality: QualityPreset) {
    super()
    const {preset, params, time} = resolveGasSettings(settings)
    this.preset = preset
    this.values = params
    this.time = time
    this.meshes = createGasMeshes(gasQuality[quality].meshResolution, liveTextureWidth[quality], false)
    this.meshes.group.matrixAutoUpdate = false
    this.meshes.configure(params)
  }

  get params(): Readonly<GasSurfaceParameters> { return this.values }
  get surfaceRadius() { return this.values.radius }
  get boundingRadius() {
    const p = this.values
    const shell = p.gasAtmoStrength > 0 ? 1.012 + 0.045 * p.gasAtmoHaze : 1
    return p.radius * (p.gasRingsEnabled && p.gasRingOpacity > 0 ? Math.max(p.gasRingOuter, shell) : shell)
  }
  get transitioning() { return [...this.transitions.keys()] }
  get ready() { return this.paintedTime !== undefined }

  get<Key extends GasKey>(key: Key): GasSurfaceParameters[Key] {
    return structuredClone(this.values[key])
  }

  private apply(patch: GasParameters) {
    const defined = Object.entries(patch).filter(([, value]) => value !== undefined)
    const params = Object.fromEntries(defined) as GasParameters
    const next = resolveGasSettings({preset: this.preset, params: {...this.values, ...params}}).params
    for (const [key] of defined) this.transitions.delete(key as GasKey)
    this.values = next
    this.dirty ||= defined.some(([key]) => affectsTexture(key as GasKey))
    this.meshes.configure(next)
    return this
  }

  set<Key extends GasKey>(patch: GasParameters | Key, value?: GasParameters[Key]): this {
    return this.apply(typeof patch === 'string' ? {[patch]: value} : patch)
  }

  applyPreset(name: GasPresetName, _options?: {setType?: boolean}): this {
    const {params} = resolveGasSettings({preset: name, params: {radius: this.surfaceRadius, seed: this.values.seed}})
    this.preset = name
    this.values = params
    this.transitions.clear()
    this.dirty = true
    this.meshes.configure(params)
    return this
  }

  randomizeSeed() {
    const seed = Math.floor(Math.random() * 0x7fffffff)
    this.set('seed', seed)
    return this.values.seed
  }

  transition(patch: GasParameters, options: {duration?: number} = {}): this {
    const duration = options.duration ?? 1
    if (!Number.isFinite(duration) || duration < 0) throw new Error('Invalid gas transition duration')
    if (duration === 0) return this.set(patch)
    const target = resolveGasSettings({preset: this.preset, params: {...this.values, ...patch}}).params
    const immediate: GasParameters = {}
    for (const key of Object.keys(patch) as GasKey[]) {
      if (patch[key] === undefined) continue
      const value = target[key]
      if (typeof value === 'boolean' || key === 'seed') Object.assign(immediate, {[key]: value})
      else this.transitions.set(key, {from: this.get(key), to: value, elapsed: 0, duration})
    }
    if (Object.keys(immediate).length) this.apply(immediate)
    return this
  }

  update(delta: number) {
    if (!Number.isFinite(delta) || delta <= 0) return
    this.time += delta
    if (!this.transitions.size) return
    const next = {...this.values}
    for (const [key, transition] of this.transitions) {
      transition.elapsed += delta
      const progress = Math.min(1, transition.elapsed / transition.duration)
      Object.assign(next, {[key]: progress === 1 ? transition.to : interpolate(transition.from, transition.to, progress)})
      this.transitionDirty ||= affectsTexture(key)
      if (progress === 1) this.transitions.delete(key)
    }
    this.values = next
    this.meshes.configure(next)
  }

  private get textureTime() {
    return this.values.gasFlowSpeed === 0 || !Number.isFinite(this.time) ? 0 : this.time
  }

  needsPaint() { return this.dirty || this.transitionDirty || this.paintedTime !== this.textureTime }

  paint(now: number, force = false) {
    if (!this.needsPaint() || (!force && !this.dirty && now - this.lastPaint < liveRefreshSeconds * 1000)) return false
    this.meshes.paint(this.values, this.textureTime)
    this.paintedTime = this.textureTime
    this.lastPaint = now
    this.dirty = false
    this.transitionDirty = false
    return true
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.transitions.clear()
    this.meshes.dispose()
  }
}

/** Add the returned transform to the host scene and draw it with the gas pass. */
export function createGasPlanet(settings: GasSettings, quality: QualityPreset = 'balanced'): GasPlanet {
  return new LiveGasPlanet(settings, quality)
}

const rendererDefaults: Required<GasRendererOptions> = {
  background: 'transparent', output: 'auto', depthTest: true, depthWrite: true, autoUpdate: false, maxDelta: 0.05,
  scissor: false, impostors: false, impostorPixels: 90, impostorUpdates: 2, impostorAngle: 0.6,
  impostorRefresh: 0.5, impostorAtlasSize: 2048,
}

function collectGas(input: Object3D | GasPlanet[], output: Set<LiveGasPlanet>) {
  function visibleThroughParents(object: Object3D | null) {
    while (object?.visible) object = object.parent
    return object === null
  }
  function collect(object: Object3D) {
    if (object instanceof LiveGasPlanet && !object.disposed) output.add(object)
  }
  if (Array.isArray(input)) {
    for (const object of input) {
      if (visibleThroughParents(object)) collect(object)
    }
  } else if (visibleThroughParents(input.parent)) input.traverseVisible(collect)
}

/** Draws ordinary Three meshes over the current target after the host's opaque pass.
 * The host owns output color space, backgrounds and scissoring. Compatibility
 * options for the previous backend's starfield and impostors allocate no resources.
 */
export function createGasRenderer(renderer: WebGLRenderer, options: GasRendererOptions = {}): GasRenderer {
  const settings = {...rendererDefaults, ...options}
  const scene = new Scene()
  const planets = new Set<LiveGasPlanet>()
  const visible: LiveGasPlanet[] = []
  const frustum = new Frustum()
  const projection = new Matrix4()
  const bounds = new Sphere()
  const direction = new Vector3()
  const origin = new Vector3()
  const info = {planets: 0, culled: 0, pending: 0, impostors: 0, captures: 0}
  let previous = performance.now(), disposed = false

  function targetFor(target: WebGLRenderTarget | null | undefined, draw: () => void) {
    const prior = renderer.getRenderTarget()
    if (target === undefined || target === prior) return draw()
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel()
    renderer.setRenderTarget(target)
    try { draw() } finally { renderer.setRenderTarget(prior, face, mip) }
  }

  function place(planet: LiveGasPlanet, camera: PerspectiveCamera) {
    const light = planet.lightSource
    if (light instanceof DirectionalLight || light instanceof SpotLight) {
      light.getWorldPosition(direction).sub(light.target.getWorldPosition(origin)).normalize()
    } else if (light instanceof Object3D) {
      light.getWorldPosition(direction).sub(origin.setFromMatrixPosition(planet.matrixWorld)).normalize()
    } else if (light) direction.copy(light).normalize()
    else direction.set(-0.5, 0.6, 1).transformDirection(planet.matrixWorld)
    direction.transformDirection(camera.matrixWorldInverse)
    planet.meshes.setPass(direction, settings.depthTest, settings.depthWrite, settings.output !== 'linear')
    planet.meshes.group.matrix.copy(planet.matrixWorld)
    planet.meshes.group.matrixWorldNeedsUpdate = true
    planet.meshes.group.traverse(object => {object.layers.mask = planet.layers.mask})
    return planet.meshes.group
  }

  async function prepare(input: Object3D | GasPlanet[], camera?: PerspectiveCamera | null, options?: GasPrepareOptions) {
    if (disposed) return
    const selected = new Set<LiveGasPlanet>()
    collectGas(input, selected)
    const staging = new Scene()
    const view = camera ?? new PerspectiveCamera()
    view.updateWorldMatrix(true, false)
    for (const planet of selected) {
      planet.updateWorldMatrix(true, false)
      if (options?.bake !== false) planet.paint(performance.now(), true)
      staging.add(place(planet, view).clone())
    }
    let work: Promise<unknown> | undefined
    targetFor(options?.target, () => {work = renderer.compileAsync(staging, view)})
    await work
    options?.onProgress?.({stage: 'prime', progress: 1, stageEnd: 1, done: selected.size, total: selected.size})
  }

  return {
    renderer, options: settings, info,
    get pending() { return info.pending },
    setOptions(patch) { Object.assign(settings, patch); return this },
    release(planet) {
      if (planet instanceof LiveGasPlanet) {
        planets.delete(planet)
        planet.meshes.group.removeFromParent()
      }
    },
    render(input, camera, renderOptions = {}) {
      if (disposed) return
      const now = performance.now()
      const delta = renderOptions.delta ?? (settings.autoUpdate ? Math.min(settings.maxDelta, (now - previous) / 1000) : 0)
      previous = now
      info.planets = info.culled = info.pending = 0
      planets.clear()
      visible.length = 0
      collectGas(input, planets)
      camera.updateWorldMatrix(true, false)
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      frustum.setFromProjectionMatrix(projection)
      for (const planet of planets) {
        planet.update(delta)
        planet.updateWorldMatrix(true, false)
        bounds.center.setFromMatrixPosition(planet.matrixWorld)
        bounds.radius = planet.boundingRadius * planet.matrixWorld.getMaxScaleOnAxis()
        if (!planet.layers.test(camera.layers) || (planet.frustumCulled && !frustum.intersectsSphere(bounds))) info.culled++
        else visible.push(planet)
      }
      // Limit CPU regeneration across the pass. Prioritize bodies without an initial image.
      let remaining = 2
      for (const ready of [false, true]) {
        for (const planet of visible) {
          if (planet.ready === ready && remaining > 0 && planet.paint(now)) remaining--
        }
      }
      for (const planet of visible) {
        if (planet.needsPaint()) info.pending++
        if (!planet.ready) continue
        scene.add(place(planet, camera))
        info.planets++
      }
      planets.clear()
      visible.length = 0
      if (!info.planets) return
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      try { targetFor(renderOptions.target, () => renderer.render(scene, camera)) }
      finally { renderer.autoClear = autoClear; scene.clear() }
    },
    prepare,
    compile(input, camera) { return prepare(input, camera, {bake: false}) },
    dispose() { disposed = true; scene.clear(); info.planets = info.culled = info.pending = 0 },
  }
}

/** Bake a static visual snapshot in CPU memory. The renderer argument is retained for compatibility. */
export async function bakeGasPlanet(_renderer: WebGLRenderer, settings: GasSettings, quality: QualityPreset = 'balanced', options: GasBakeOptions = {}): Promise<BakedGasPlanet> {
  const {params, time} = resolveGasSettings(settings)
  const segments = options.meshResolution ?? gasQuality[quality].meshResolution
  const width = options.textureSize ?? gasQuality[quality].textureSize
  if (!Number.isInteger(segments) || segments < 3 || segments > 512) throw new Error('Gas mesh resolution must be an integer between 3 and 512')
  if (!Number.isInteger(width) || width < 2 || width > 4096) throw new Error('Gas texture width must be an integer between 2 and 4096')
  options.onProgress?.('Baking gas surface')
  const meshes = createGasMeshes(segments, width, true, options)
  try {
    meshes.configure(params)
    meshes.paint(params, time)
    meshes.group.userData.params = params
    options.onProgress?.('Gas bake complete')
    return Object.assign(meshes.group, {dispose: meshes.dispose})
  } catch (error) {
    meshes.dispose()
    throw error
  }
}
