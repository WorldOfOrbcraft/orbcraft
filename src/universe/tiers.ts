// Performance tiers for universe scenes (0.51, docs/guides/universe.md#性能档位): a detector that sorts a device
// into phone, integrated GPU, discrete GPU (or software rendering), and the feature presets of each. A native shell
// (Capacitor, Tauri, Steam) knows the hardware better than a browser does: it passes its own tier or any preset
// field, and those win. The presets are authored settings, measured only on the devices named in the guide.
import type {DepthMode} from './camera'

export type PerformanceTier = 'software' | 'phone' | 'integrated' | 'discrete'

export interface UniversePreset {
  readonly tier: PerformanceTier
  /** Stars drawn at most (brightest first). */
  readonly maxStars: number
  /** Galaxy far-view particles. */
  readonly galaxyParticles: number
  /** Procedural starfield radius around the eye, pc (0: off). */
  readonly starfieldRadiusPc: number
  /** Largest star sprite radius, px. */
  readonly maxSpriteRadiusPx: number
  /** Glare halo on bright stars. */
  readonly glare: boolean
  /** Planet LOD: patches drawn at most, grid segments per patch edge, screen error in px. */
  readonly lodMaxTiles: number
  readonly lodSegments: number
  readonly lodMaxScreenError: number
  /** Atmosphere scattering on LOD patches. */
  readonly air: boolean
  /** Depth mode when the context offers clip control (reversed) and when it does not. */
  readonly depth: DepthMode
  /** Drawing-buffer scale against the CSS pixel ratio (1 = native). */
  readonly renderScale: number
  /** Multisampled colour buffer. */
  readonly msaa: boolean
  /** Terrain streamer memory budget, bytes. */
  readonly terrainBudgetBytes: number
}

export const UNIVERSE_PRESETS: Readonly<Record<PerformanceTier, UniversePreset>> = /* @__PURE__ */ Object.freeze({
  software: Object.freeze({tier: 'software', maxStars: 5_000, galaxyParticles: 5_000, starfieldRadiusPc: 0, maxSpriteRadiusPx: 12, glare: false,
    lodMaxTiles: 48, lodSegments: 8, lodMaxScreenError: 8, air: false, depth: 'logarithmic', renderScale: .5, msaa: false, terrainBudgetBytes: 32 << 20}),
  phone: Object.freeze({tier: 'phone', maxStars: 30_000, galaxyParticles: 30_000, starfieldRadiusPc: 30, maxSpriteRadiusPx: 24, glare: false,
    lodMaxTiles: 96, lodSegments: 16, lodMaxScreenError: 4, air: true, depth: 'logarithmic', renderScale: .75, msaa: false, terrainBudgetBytes: 64 << 20}),
  integrated: Object.freeze({tier: 'integrated', maxStars: 120_000, galaxyParticles: 100_000, starfieldRadiusPc: 60, maxSpriteRadiusPx: 48, glare: true,
    lodMaxTiles: 192, lodSegments: 24, lodMaxScreenError: 2, air: true, depth: 'reversed', renderScale: 1, msaa: false, terrainBudgetBytes: 128 << 20}),
  discrete: Object.freeze({tier: 'discrete', maxStars: 1_000_000, galaxyParticles: 400_000, starfieldRadiusPc: 120, maxSpriteRadiusPx: 64, glare: true,
    lodMaxTiles: 384, lodSegments: 32, lodMaxScreenError: 1.5, air: true, depth: 'reversed', renderScale: 1, msaa: true, terrainBudgetBytes: 512 << 20}),
})

export interface DeviceHints {
  /** UNMASKED_RENDERER_WEBGL (or GPUAdapterInfo `description`/`device`). */
  readonly renderer?: string
  readonly vendor?: string
  readonly userAgent?: string
  /** navigator.maxTouchPoints. */
  readonly maxTouchPoints?: number
  /** navigator.deviceMemory, GiB (Chromium only). */
  readonly deviceMemoryGiB?: number
  readonly hardwareConcurrency?: number
  /** MAX_TEXTURE_SIZE. */
  readonly maxTextureSize?: number
  /** EXT_clip_control present. */
  readonly clipControl?: boolean
}

export interface TierDetection {
  readonly tier: PerformanceTier
  /** Why: the rule that decided. */
  readonly reason: string
  readonly renderer?: string
  readonly clipControl: boolean
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic render|lavapipe/i
const PHONE_GPU = /adreno|mali|powervr|apple gpu|apple a\d|xclipse|immortalis|maleoon|videocore/i
const DISCRETE = /nvidia|geforce|rtx|gtx|quadro|radeon\s*(rx|pro|vii|r9|hd\s*7\d{3})|arc\s*a\d{3}|intel\(r\)\s*arc|radeon\s*\d{3,4}m?\s*xt/i
const INTEGRATED = /intel|iris|uhd|hd graphics|radeon(\(tm\))?\s*(graphics|vega)|apple m\d|apple\s*(gpu)?$/i
const MOBILE_UA = /android|iphone|ipad|ipod|mobile/i

/** Sorts a device into a tier from what a page or shell can read. Pure: no I/O. */
export function classifyDevice(hints: DeviceHints): TierDetection {
  const renderer = hints.renderer ?? ''
  const clipControl = !!hints.clipControl
  const result = (tier: PerformanceTier, reason: string): TierDetection => ({tier, reason, renderer: hints.renderer, clipControl})
  if (SOFTWARE.test(renderer)) return result('software', 'software rasteriser')
  // Safari reports "Apple GPU" on Macs and iPads alike; an iPad also claims a Mac user agent but has touch points.
  if (/apple gpu/i.test(renderer) && /macintosh/i.test(hints.userAgent ?? '') && (hints.maxTouchPoints ?? 0) <= 1) return result('integrated', 'Apple GPU on a Mac')
  if (PHONE_GPU.test(renderer)) return result('phone', 'mobile GPU family')
  if (MOBILE_UA.test(hints.userAgent ?? '') && !/macintosh|windows nt|x11/i.test(hints.userAgent ?? '')) return result('phone', 'mobile user agent')
  if (DISCRETE.test(renderer)) return result('discrete', 'discrete GPU family')
  if (INTEGRATED.test(renderer)) return result('integrated', 'integrated GPU family')
  // Unknown renderer (masked): fall back on memory, cores and touch.
  if ((hints.maxTouchPoints ?? 0) > 1 && (hints.deviceMemoryGiB ?? 8) <= 4) return result('phone', 'touch device with little memory')
  if ((hints.deviceMemoryGiB ?? 0) >= 16 && (hints.hardwareConcurrency ?? 0) >= 12) return result('discrete', 'large memory and many cores (renderer masked)')
  return result('integrated', 'default (renderer masked or unknown)')
}

/** Reads the hints of a WebGL2 context and the navigator, then classifies. */
export function detectPerformanceTier(gl?: WebGL2RenderingContext | null): TierDetection {
  let renderer: string | undefined, vendor: string | undefined, maxTextureSize: number | undefined, clipControl = false
  if (gl) {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER))
    vendor = info ? String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR))
    maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    clipControl = !!gl.getExtension('EXT_clip_control')
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator as Navigator & {deviceMemory?: number}
  return classifyDevice({renderer, vendor, maxTextureSize, clipControl, userAgent: nav?.userAgent, maxTouchPoints: nav?.maxTouchPoints,
    deviceMemoryGiB: nav?.deviceMemory, hardwareConcurrency: nav?.hardwareConcurrency})
}

/** What a native shell may pass: a tier, preset fields, or both. Unknown keys are refused. */
export type PresetOverride = Partial<Omit<UniversePreset, 'tier'>> & {readonly tier?: PerformanceTier}

const POSITIVE = ['maxStars', 'galaxyParticles', 'maxSpriteRadiusPx', 'lodMaxTiles', 'lodSegments', 'lodMaxScreenError', 'renderScale', 'terrainBudgetBytes'] as const

/**
 * The preset for a detection, with a shell's override applied (override wins). Without clip control a 'reversed'
 * depth falls back to 'logarithmic', since reversed Z in GL's [−1, 1] clip range gains nothing.
 */
export function resolveUniversePreset(detection: TierDetection | PerformanceTier, override: PresetOverride = {}): UniversePreset {
  const known = new Set<string>([...Object.keys(UNIVERSE_PRESETS.discrete)])
  for (const key of Object.keys(override)) if (!known.has(key)) throw new RangeError(`Unknown preset field ${key}`)
  const tier = override.tier ?? (typeof detection === 'string' ? detection : detection.tier)
  if (!(tier in UNIVERSE_PRESETS)) throw new RangeError(`Unknown tier ${tier}`)
  const preset = {...UNIVERSE_PRESETS[tier], ...override, tier}
  for (const key of POSITIVE) if (!(preset[key] > 0 && Number.isFinite(preset[key]))) throw new RangeError(`${key} must be positive`)
  if (!(preset.starfieldRadiusPc >= 0)) throw new RangeError('starfieldRadiusPc must be ≥ 0')
  const clip = typeof detection === 'string' ? true : detection.clipControl
  if (preset.depth === 'reversed' && !clip && override.depth === undefined) preset.depth = 'logarithmic'
  return Object.freeze(preset)
}
