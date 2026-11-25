import {GAS_PRESETS, PARAM_DOCS, Planet, PlanetRenderer, bakePlanet, normalizeParam} from 'procedural-planets'
import type {Color, Group, Object3D, PerspectiveCamera, Vector3, WebGLRenderer, WebGLRenderTarget} from 'three'
import type {QualityPreset} from '../core/quality'

export const gasPresets = ['gasGiant', 'ringed', 'iceGiant', 'toxic', 'nebular'] as const
export type GasPresetName = (typeof gasPresets)[number]

type GasColor = [number, number, number] | string | number | Color

// Keep the public declarations usable in strict NodeNext projects.
// The renderer dependency supplies the runtime; its declarations stay private.
export interface GasParameters {
  seed?: number
  radius?: number
  gasBandCount?: number
  gasContrast?: number
  gasBandWarp?: number
  gasWarp?: number
  gasScale?: number
  gasFlowSpeed?: number
  gasPolarHaze?: number
  gasLimb?: number
  gasTilt?: number
  gasStormsEnabled?: boolean
  gasGreatSpot?: number
  gasStorms?: number
  gasStormScale?: number
  gasColorZone?: GasColor
  gasColorBelt?: GasColor
  gasColorAccent?: GasColor
  gasColorStorm?: GasColor
  gasColorPolar?: GasColor
  gasAtmoColor?: GasColor
  gasAtmoStrength?: number
  gasAtmoHaze?: number
  gasRingsEnabled?: boolean
  gasRingInner?: number
  gasRingOuter?: number
  gasRingOpacity?: number
  gasRingColor?: GasColor
}

type ResolvedGasParameters = {
  [Key in keyof GasParameters]-?: Key extends `gasColor${string}` | `gas${string}Color`
    ? [number, number, number]
    : NonNullable<GasParameters[Key]>
}

export interface GasSettings {
  preset: GasPresetName
  params?: GasParameters
  time?: number
}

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

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeSettings(value: unknown): Required<GasSettings> {
  if (!record(value) || !gasPresets.some(preset => preset === value.preset)) throw Error('Unknown gas preset')
  const preset = value.preset as GasPresetName
  const time = value.time === undefined ? 0 : value.time
  if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) throw Error('Invalid gas time')
  const input = value.params === undefined ? {} : value.params
  if (!record(input)) throw Error('Invalid gas parameters')
  const params: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined) continue
    if (!(key === 'radius' || key === 'seed' || (key.startsWith('gas') && Object.hasOwn(PARAM_DOCS, key)))) {
      throw Error(`Unsupported gas parameter ${key}`)
    }
    if (key === 'radius') {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) throw Error('Invalid gas parameter radius')
      params.radius = raw
      continue
    }
    const normalized = normalizeParam(key, raw)
    if (!normalized.ok) throw Error(`Invalid gas parameter ${key}`)
    params[key] = normalized.value
  }
  return {preset, params, time}
}

export function serializeGasSettings(settings: GasSettings): string {
  return JSON.stringify({version: 1, ...normalizeSettings(settings)})
}

export function parseGasSettings(json: string): Required<GasSettings> {
  const value: unknown = JSON.parse(json)
  if (!record(value) || value.version !== 1) throw Error('Unsupported gas settings version')
  return normalizeSettings(value)
}

function createPlanet(settings: GasSettings, quality: QualityPreset): Planet {
  const {preset, params, time} = normalizeSettings(settings)
  const planet = new Planet({type: 'gas', preset, params, radius: params.radius ?? 1, renderResolution: gasQuality[quality].renderResolution})
  planet.time = time
  return planet
}

/** Add the returned object to the host scene. The host owns its transform and lifetime. */
export function createGasPlanet(settings: GasSettings, quality: QualityPreset = 'balanced'): GasPlanet {
  return createPlanet(settings, quality) as unknown as GasPlanet
}

export function gasPresetDefaults(preset: GasPresetName): Readonly<GasParameters> {
  return structuredClone(GAS_PRESETS[preset].patch)
}

/** Create once per host renderer. Render after the ordinary scene pass. */
export function createGasRenderer(renderer: WebGLRenderer, options: GasRendererOptions = {}): GasRenderer {
  return new PlanetRenderer(renderer, {autoUpdate: false, ...options}) as unknown as GasRenderer
}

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

/** The caller owns the returned group. Its lifetime is independent of live bodies. */
export async function bakeGasPlanet(renderer: WebGLRenderer, settings: GasSettings, quality: QualityPreset = 'balanced', options: GasBakeOptions = {}): Promise<BakedGasPlanet> {
  const planet = createPlanet(settings, quality)
  const {meshResolution, textureSize} = gasQuality[quality]
  try {
    return await bakePlanet(renderer, {meshResolution, textureSize, ...options, planet})
  } finally {
    planet.dispose()
  }
}
