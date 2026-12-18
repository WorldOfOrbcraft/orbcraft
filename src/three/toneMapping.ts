import * as THREE from 'three'

// Shoulder-only tone mapping for measured globes (docs/render-0290.md §2).
//
// Khronos PBR Neutral (Khronos 3D Formats Working Group, 2024, "Khronos PBR Neutral Tone Mapper") is an identity
// map with two departures: a toe below 0.08 that subtracts up to 0.04 from every channel, and a shoulder above 0.76
// that compresses the peak channel toward 1 and desaturates what it compresses. The toe is what turned 19 % of Titan's
// disc near-black and hid the marker colour in the polar gaps of the Venus and Mercury mosaics in Solar
// (solar docs/observed-light.md). This curve keeps the shoulder and drops the toe: every pixel whose largest
// channel is at or below the knee leaves exactly as it came in (after exposure), so a measured albedo, a no-data base
// colour and the night floor stay linear; only highlights, glint and the lit limb of the air are compressed.
//
//   peak = max(r, g, b);  peak ≤ k: unchanged
//   peak' = 1 − (1 − k)² / (peak + 1 − 2k)            (PBR Neutral's shoulder, C¹ at the knee, → 1 as peak → ∞)
//   rgb' = mix(rgb · peak' / peak, peak', 1 − 1 / (d · (peak − peak') + 1))
//
// with knee k = 0.76 and desaturation d = 0.15 (PBR Neutral's constants: its start of compression 0.8 − 0.04 and
// desaturation 0.15).

export interface ShoulderToneMapping {
  /** Largest channel value passed through unchanged, 0 < knee < 1. Default 0.76. */
  readonly knee: number
  /** Desaturation of compressed highlights, ≥ 0. Default 0.15. */
  readonly desaturation: number
}

export const SHOULDER_TONE_MAPPING: ShoulderToneMapping = Object.freeze({knee: .76, desaturation: .15})

function checkShoulder({knee, desaturation}: ShoulderToneMapping) {
  if (!(knee > 0 && knee < 1) || !(desaturation >= 0 && Number.isFinite(desaturation)))
    throw new RangeError('Shoulder tone mapping needs 0 < knee < 1 and a finite desaturation ≥ 0')
}

/** CPU reference of the curve, linear RGB in and out (exposure already applied). Writes `out` (default a copy). */
export function shoulderToneMap(rgb: ArrayLike<number>, options: ShoulderToneMapping = SHOULDER_TONE_MAPPING, out = new Float64Array(3)) {
  const {knee, desaturation} = options
  const r = rgb[0], g = rgb[1], b = rgb[2], peak = Math.max(r, g, b)
  out[0] = r; out[1] = g; out[2] = b
  if (!(peak > knee)) return out
  const d = 1 - knee, next = 1 - d * d / (peak + d - knee)
  const blend = 1 - 1 / (desaturation * (peak - next) + 1)
  for (let c = 0; c < 3; c++) out[c] = out[c] * next / peak * (1 - blend) + next * blend
  return out
}

const g = (x: number) => Number.isInteger(x) ? x + '.' : String(x)
/** GLSL body of three.js's `CustomToneMapping` for the curve (exposure included, as three's built-in operators do). */
export function shoulderToneMappingGLSL(options: ShoulderToneMapping = SHOULDER_TONE_MAPPING) {
  checkShoulder(options)
  const {knee, desaturation} = options
  return `vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure;
  float peak = max( color.r, max( color.g, color.b ) );
  if ( peak <= ${g(knee)} ) return color;
  float d = ${g(1 - knee)};
  float next = 1. - d * d / ( peak + d - ${g(knee)} );
  color *= next / peak;
  float blend = 1. - 1. / ( ${g(desaturation)} * ( peak - next ) + 1. );
  return mix( color, vec3( next ), blend );
}`
}

const PLACEHOLDER = 'vec3 CustomToneMapping( vec3 color ) { return color; }'
let installed: string | undefined

/**
 * Selects the shoulder curve for every material that includes `<tonemapping_fragment>` (the globe, its air and the
 * rings, and three's own materials): sets `renderer.toneMapping = THREE.CustomToneMapping` and, once per page,
 * writes the curve into three's `CustomToneMapping` placeholder (the extension point three's tone-mapping example
 * uses). Options are fixed at the first call, since compiled programs keep their source; a later call with other
 * options throws, and so does a page whose placeholder another module already replaced. Exposure stays
 * `renderer.toneMappingExposure`. To undo, set another `toneMapping` on the renderer. Opt-in: nothing changes
 * until it is called.
 */
export function useShoulderToneMapping(renderer: THREE.WebGLRenderer, options: ShoulderToneMapping = SHOULDER_TONE_MAPPING) {
  const body = shoulderToneMappingGLSL(options)
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment
  if (installed === undefined) {
    if (!chunk.includes(PLACEHOLDER)) throw new Error('three.js CustomToneMapping was already replaced by another module')
    THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(PLACEHOLDER, body)
    installed = body
  } else if (installed !== body) throw new RangeError('Shoulder tone mapping is already installed with other options on this page')
  renderer.toneMapping = THREE.CustomToneMapping
  return renderer
}
