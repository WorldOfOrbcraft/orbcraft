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

export const SHOULDER_TONE_MAPPING: ShoulderToneMapping = /* @__PURE__ */ Object.freeze({knee: .76, desaturation: .15})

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

/**
 * Tone mapping of one material (0.30, docs/render-0300.md §4). The shoulder curve's parameters, or no curve, per
 * material instead of per page: three's tone-mapping chunk is global, so a page that wants a globe on the shoulder
 * curve and its markers in exact colour, or two bodies with different knees, otherwise splits its own scene.
 *
 * - `exposure`: multiplies the colour before the curve. Default: the renderer's `toneMappingExposure`, read per draw.
 * - `knee`, `desaturation`: as `ShoulderToneMapping`, defaults `SHOULDER_TONE_MAPPING`.
 */
export interface MaterialToneMapping extends Partial<ShoulderToneMapping> {
  readonly exposure?: number
}

interface MaterialToneState {
  params: THREE.Vector4
  exposure?: number
  compile: THREE.Material['onBeforeCompile']
  key: THREE.Material['customProgramCacheKey']
  render: THREE.Material['onBeforeRender']
}
const materialTone = new WeakMap<THREE.Material, MaterialToneState>()

/** GLSL of the per-material curve, with `ocToneParams` = (knee, desaturation, exposure, on). */
const materialToneGLSL = `
uniform vec4 ocToneParams;
vec3 ocMaterialShoulder(vec3 color) {
  color *= ocToneParams.z;
  float peak = max(color.r, max(color.g, color.b)), knee = ocToneParams.x;
  if (peak <= knee) return color;
  float d = 1. - knee;
  float next = 1. - d * d / (peak + d - knee);
  color *= next / peak;
  return mix(color, vec3(next), 1. - 1. / (ocToneParams.y * (peak - next) + 1.));
}
`

/**
 * Give `material` its own tone mapping (0.30): `options` selects the shoulder curve with those parameters, `false`
 * draws it without tone mapping (linear, clipped, as `toneMapped = false`), and `null` returns it to the renderer's
 * operator, the default. Works on three's built-in materials and on `ShaderMaterial`s that include
 * `<tonemapping_fragment>`, by rewriting that include at compile time; the curve applies, as three's own operators
 * do, only when drawing to the canvas (no render target). Changing the parameters later needs no recompile; switching
 * between modes does (the material's version is bumped). Returns the material.
 */
export function setMaterialToneMapping<M extends THREE.Material>(material: M, options: MaterialToneMapping | false | null): M {
  let state = materialTone.get(material)
  if (options === null) {
    if (state) {
      material.onBeforeCompile = state.compile; material.customProgramCacheKey = state.key; material.onBeforeRender = state.render
      materialTone.delete(material)
      material.toneMapped = true
      material.needsUpdate = true
    }
    return material
  }
  const curve = options === false ? undefined : {knee: options.knee ?? SHOULDER_TONE_MAPPING.knee, desaturation: options.desaturation ?? SHOULDER_TONE_MAPPING.desaturation}
  if (curve) checkShoulder(curve)
  const exposure = options === false ? undefined : options.exposure
  if (exposure !== undefined && !(exposure > 0 && Number.isFinite(exposure))) throw new RangeError('Tone-mapping exposure must be positive and finite')
  const mode = curve ? 'shoulder' : 'off'
  if (!state) {
    const created: MaterialToneState = {params: new THREE.Vector4(), compile: material.onBeforeCompile, key: material.customProgramCacheKey, render: material.onBeforeRender}
    state = created
    materialTone.set(material, created)
    material.onBeforeCompile = function (shader, renderer) {
      created.compile.call(this, shader, renderer)
      if (!(created.params.w >= 0)) return
      shader.uniforms.ocToneParams = {value: created.params}
      shader.fragmentShader = materialToneGLSL + shader.fragmentShader.replace('#include <tonemapping_fragment>',
        'if (ocToneParams.w > .5) gl_FragColor.rgb = ocMaterialShoulder(gl_FragColor.rgb);')
    }
    material.onBeforeRender = function (renderer, scene, camera, geometry, object, group) {
      created.render.call(this, renderer, scene, camera, geometry, object, group)
      // As three's operators: only on the canvas, never into a render target.
      if (created.params.w >= 0) created.params.set(created.params.x, created.params.y, created.exposure ?? renderer.toneMappingExposure, renderer.getRenderTarget() === null ? 1 : 0)
    }
  }
  const previous = state.params.w >= 0 ? 'shoulder' : 'off', first = !material.customProgramCacheKey || material.customProgramCacheKey === state.key
  state.exposure = exposure
  if (curve) state.params.set(curve.knee, curve.desaturation, exposure ?? 1, 0)
  else state.params.set(0, 0, 1, -1)
  // Three's default key is the hook's source, now the wrapper's for every material: key on the original hook instead.
  const original = state.key, source = state.compile.toString()
  material.customProgramCacheKey = function () {return (original === THREE.Material.prototype.customProgramCacheKey ? source : original.call(this)) + '|oc-tone-' + mode}
  material.toneMapped = false
  if (first || previous !== mode) material.needsUpdate = true
  return material
}
