// Night-side emission (0.49, docs/guides/realism.md): city lights or incandescent ground from a provided mask. The
// mask is data the host supplies (for Earth, e.g. NASA Black Marble, VNP46); the library ships none. City lights are an
// emitted radiance that switches on through civil twilight; thermal glow is the Planck radiance of the mask's
// temperature, the same blackbody as the hot-rock response (`ocFThermal`, physics/radiation). Both are added after
// the reflected light, so clouds and air in front of them attenuate them like any surface radiance.
import {THERMAL_EXPONENTS, THERMAL_SUN_SCALE, thermalRadiance} from '../../physics/radiation'
import {RAD} from '../../core/angles'

/**
 * Emission coverage registered like a surface image: equirectangular 2:1, first row north, pixel centres from −180°
 * east-positive, one byte per pixel; 0 emits nothing, 255 full emission. Not copied: keep it unchanged while in use.
 */
export interface EmissionMask {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** Checks a mask (2:1, one byte per pixel) and returns it unchanged. */
export function createEmissionMask(mask: EmissionMask): EmissionMask {
  checkEmissionMask(mask)
  return mask
}
export function checkEmissionMask({width, height, data}: EmissionMask): [number, number] {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || height < 1 || width !== 2 * height)
    throw RangeError(`An emission mask must be equirectangular 2:1, got ${width} × ${height}`)
  if (!(data instanceof Uint8Array) || data.length !== width * height) throw RangeError('An emission mask needs one byte per pixel')
  return [width, height]
}

/** What the mask emits. */
export interface NightEmission {
  readonly mask: EmissionMask
  /** 'lights' (default): artificial light that switches on at dusk. 'thermal': blackbody glow of hot ground. */
  readonly kind?: 'lights' | 'thermal'
  /**
   * Lights: radiance of a cell at 255, linear RGB in the display convention (a white Lambert surface under the sun has
   * radiance 1). Default `CITY_LIGHT_RADIANCE`, the physical level, about 2 × 10⁻⁶: invisible beside daylight, as it is.
   */
  readonly radiance?: readonly [number, number, number]
  /**
   * Display gain on the emission (an authored setting, not a measurement). Default 1. A night view at the physical
   * level needs an exposure of 10⁴ or more; a host that keeps its day exposure raises this instead.
   */
  readonly gain?: number
  /** Lights: sun elevations in degrees between which they switch on, [on, full]. Default [3, −6] (civil twilight). */
  readonly twilightDeg?: readonly [number, number]
  /** Thermal: temperatures at mask values 1 and 255, kelvin. Default [700, 1450] (a cooling crust to fresh basalt). */
  readonly kelvin?: readonly [number, number]
  /** Thermal: emissivity. Default 0.95 (basalt; Harris 2013, Thermal Remote Sensing of Active Volcanoes). */
  readonly emissivity?: number
}

/**
 * Bright urban radiance of 100 nW cm⁻² sr⁻¹ (10⁻³ W m⁻² sr⁻¹; the VIIRS day–night band sees city cores from tens to
 * hundreds of nW cm⁻² sr⁻¹, Elvidge et al. 2017, Int. J. Remote Sens. 38:5860) over the display unit 1361/π W m⁻²
 * sr⁻¹, with the colour of a 2700 K blackbody standing in for the sodium and LED mix (an authored choice), luminance
 * normalised. The band radiance is taken as visible radiance, so this is an order of magnitude, not a calibration.
 */
export const CITY_LIGHT_RADIANCE: readonly [number, number, number] = /* @__PURE__ */ cityLight()
function cityLight() {
  const c = thermalRadiance(2700), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], level = 1e-3 / (1361 / Math.PI)
  return Object.freeze([c[0] / l * level, c[1] / l * level, c[2] / l * level]) as unknown as readonly [number, number, number]
}

/** Uniform values: night [kind (1 lights, 2 thermal), gain, a, b], colour (lights radiance, or [emissivity, 0, 0]). */
export function nightUniforms(night: NightEmission) {
  checkEmissionMask(night.mask)
  const gain = night.gain ?? 1
  if (!(gain >= 0 && Number.isFinite(gain))) throw RangeError('The emission gain must be finite and ≥ 0')
  if (night.kind === 'thermal') {
    const [lo, hi] = night.kelvin ?? [700, 1450], e = night.emissivity ?? .95
    if (!(lo > 0 && hi >= lo && Number.isFinite(hi) && e > 0 && e <= 1)) throw RangeError('Thermal emission needs 0 < low ≤ high kelvin and 0 < emissivity ≤ 1')
    return {night: [2, gain, lo, hi] as [number, number, number, number], color: [e, 0, 0] as [number, number, number]}
  }
  const [on, full] = night.twilightDeg ?? [3, -6], radiance = night.radiance ?? CITY_LIGHT_RADIANCE
  if (!(on > full) || !radiance.every(c => c >= 0 && Number.isFinite(c))) throw RangeError('Lights need on > full elevations and finite radiance ≥ 0')
  return {night: [1, gain, Math.sin(full * RAD), Math.sin(on * RAD)] as [number, number, number, number], color: [...radiance] as [number, number, number]}
}

const planck = new Float64Array(3)
/** Emitted radiance at a mask value m (0..1) and a sun cosine mu0 (smooth surface normal), added into out. */
export function addNightEmission(u: ReturnType<typeof nightUniforms>, m: number, mu0: number, out: Float64Array | number[]) {
  const [kind, gain, a, b] = u.night
  if (!(m > 0) || !(gain > 0)) return out
  if (kind === 2) {
    thermalRadiance(a + (b - a) * m, planck)
    for (let c = 0; c < 3; c++) out[c] += planck[c] * u.color[0] * gain
    return out
  }
  const t = Math.min(1, Math.max(0, (mu0 - a) / (b - a))), on = 1 - t * t * (3 - 2 * t)
  for (let c = 0; c < 3; c++) out[c] += u.color[c] * m * gain * on
  return out
}

const g = (x: number) => x.toPrecision(8).replace(/^(-?\d+)$/, '$1.')
/** GLSL: `uniform vec4 ocNight`, `uniform vec3 ocNightColor` (as `nightUniforms`) and `ocNightEmission(m, mu0)`. */
export const nightGLSL = /* @__PURE__ */ nightSource()
function nightSource() {
  return `
uniform vec4 ocNight;
uniform vec3 ocNightColor;
vec3 ocNightPlanck(float kelvin) {
  vec3 x = min(vec3(${THERMAL_EXPONENTS.map(g).join(',')}) / max(kelvin, 1.), vec3(80.));
  return vec3(${THERMAL_SUN_SCALE.map(g).join(',')}) / (exp(x) - 1.);
}
vec3 ocNightEmission(float m, float mu0) {
  if (ocNight.x < .5 || m <= 0.) return vec3(0.);
  if (ocNight.x > 1.5) return ocNightPlanck(mix(ocNight.z, ocNight.w, m)) * (ocNightColor.x * ocNight.y);
  return ocNightColor * (m * ocNight.y * (1. - smoothstep(ocNight.z, ocNight.w, mu0)));
}
`
}
