// Star photometry for display (0.51, docs/guides/universe.md#星点): magnitudes, B−V colour, temperature, the colour
// of a black body on a display and a point-spread function for star sprites.
//
// Physical relations (with their sources) are kept apart from display choices: `StarDisplay` holds the authored
// settings (exposure, sprite width, glare), which are not measurements.
import {PARSEC_M} from './units'

/** Flux ratio of magnitude `m` to magnitude 0 (Pogson 1856: five magnitudes are a factor 100). */
export function magnitudeFlux(m: number): number {return 10 ** (-.4 * m)}
/** Magnitude of a flux ratio to magnitude 0. */
export function fluxMagnitude(ratio: number): number {return -2.5 * Math.log10(ratio)}

/** Combined magnitude of several sources. */
export function combineMagnitudes(magnitudes: Iterable<number>): number {
  let flux = 0
  for (const m of magnitudes) flux += magnitudeFlux(m)
  return fluxMagnitude(flux)
}

/**
 * Illuminance at the observer of a star of visual magnitude `m`, lux: 2.54×10⁻⁶ lux at V = 0 (Allen's Astrophysical
 * Quantities, 4th ed., §15.2), i.e. m_V = −13.99 − 2.5 log₁₀ E.
 */
export function magnitudeIlluminanceLux(m: number): number {return 2.54e-6 * 10 ** (-.4 * m)}

/** Apparent magnitude of absolute magnitude `M` at `distanceM` metres (distance modulus, extinction-free). */
export function apparentMagnitude(M: number, distanceM: number): number {
  return M + 5 * Math.log10(Math.max(distanceM, 1e-3) / (10 * PARSEC_M))
}
/** Absolute magnitude of a star seen at magnitude `m` from `distanceM` metres. */
export function absoluteMagnitude(m: number, distanceM: number): number {
  return m - 5 * Math.log10(distanceM / (10 * PARSEC_M))
}

/**
 * Effective temperature of a star of colour index B−V, K (Ballesteros 2012, EPL 97, 34008, eq. 14: a black body
 * through Johnson B and V filters; within about 3 % of main-sequence tables between 3 500 and 10 000 K).
 */
export function bvTemperature(bv: number): number {
  return 4600 * (1 / (.92 * bv + 1.7) + 1 / (.92 * bv + .62))
}

/** Inverse of `bvTemperature` (the positive root of its quadratic in B−V). */
export function temperatureBv(temperatureK: number): number {
  // T/4600 = (2x + 2.32)/((x + 1.7)(x + .62)) with x = .92·(B−V).
  const k = temperatureK / 4600
  const a = k, b = 2.32 * k - 2, c = 1.054 * k - 2.32
  const x = (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a)
  return x / .92
}

/**
 * Johnson V from Gaia G and G_BP − G_RP (Riello et al. 2021, A&A 649, A3, Table C.2: G − V = −0.02704 + 0.01424x −
 * 0.2156x² + 0.01426x³, σ = 0.030 mag, for −0.5 < x < 5.0). Outside that range the colour is clamped.
 */
export function gaiaGToV(g: number, bpRp: number): number {
  const x = Math.min(5, Math.max(-.5, bpRp))
  return g - (-.02704 + .01424 * x - .2156 * x * x + .01426 * x * x * x)
}

// CIE 1931 2° colour-matching functions as Wyman, Sloan & Shirley 2013 ("Simple analytic approximations to the CIE
// XYZ color matching functions", JCGT 2(2)), multi-lobe piecewise Gaussian fit, λ in nm.
function lobe(x: number, mu: number, s1: number, s2: number) {const t = (x - mu) / (x < mu ? s1 : s2); return Math.exp(-.5 * t * t)}
export function cieMatching(lambdaNm: number): [number, number, number] {
  const l = lambdaNm
  return [
    1.056 * lobe(l, 599.8, 37.9, 31) + .362 * lobe(l, 442, 16, 26.7) - .065 * lobe(l, 501.1, 20.4, 26.2),
    .821 * lobe(l, 568.8, 46.9, 40.5) + .286 * lobe(l, 530.9, 16.3, 31.1),
    1.217 * lobe(l, 437, 11.8, 36) + .681 * lobe(l, 459, 26, 13.8),
  ]
}

const PLANCK = 6.626_070_15e-34, BOLTZMANN = 1.380_649e-23, LIGHT = 299_792_458 // SI 2019, exact
/** Planck spectral radiance B_λ(T), W sr⁻¹ m⁻³. */
export function planckRadiance(lambdaM: number, temperatureK: number): number {
  return 2 * PLANCK * LIGHT * LIGHT / lambdaM ** 5 / Math.expm1(PLANCK * LIGHT / (lambdaM * BOLTZMANN * temperatureK))
}

/** CIE XYZ of a black body, normalised to Y = 1 (380–780 nm in 5 nm steps). */
export function blackbodyXyz(temperatureK: number): [number, number, number] {
  let X = 0, Y = 0, Z = 0
  for (let l = 380; l <= 780; l += 5) {
    const b = planckRadiance(l * 1e-9, temperatureK), [x, y, z] = cieMatching(l)
    X += b * x; Y += b * y; Z += b * z
  }
  return [X / Y, 1, Z / Y]
}

/** CIE XYZ (D65) → linear sRGB (IEC 61966-2-1:1999). */
export function xyzToLinearSrgb([X, Y, Z]: readonly number[]): [number, number, number] {
  return [3.2406 * X - 1.5372 * Y - .4986 * Z, -.9689 * X + 1.8758 * Y + .0415 * Z, .0557 * X - .204 * Y + 1.057 * Z]
}

/**
 * Display colour of a black body: linear sRGB with luminance 1, negative channels (outside the sRGB gamut) clipped
 * and the rest scaled back to luminance 1, so a colour carries no brightness of its own.
 */
export function blackbodyColour(temperatureK: number): [number, number, number] {
  const rgb = xyzToLinearSrgb(blackbodyXyz(temperatureK)).map(c => Math.max(0, c)) as [number, number, number]
  const y = .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]
  return [rgb[0] / y, rgb[1] / y, rgb[2] / y]
}

/** Display colour of a star of colour index B−V (`bvTemperature` then `blackbodyColour`); NaN gives D65 white. */
export function starColour(bv: number): [number, number, number] {
  if (!Number.isFinite(bv)) return [1, 1, 1]
  return blackbodyColour(bvTemperature(Math.min(2.5, Math.max(-.4, bv))))
}

const TABLE_MIN = -.4, TABLE_MAX = 2.5, TABLE_SIZE = 64
let colourTable: Float32Array | undefined
/** `starColour` sampled at 64 B−V values from −0.4 to 2.5 (RGB triples), for shaders and bulk conversion. */
export function starColourTable(): Float32Array {
  if (colourTable) return colourTable
  const table = new Float32Array(TABLE_SIZE * 3)
  for (let i = 0; i < TABLE_SIZE; i++) table.set(starColour(TABLE_MIN + (TABLE_MAX - TABLE_MIN) * i / (TABLE_SIZE - 1)), i * 3)
  return colourTable = table
}
/** `starColour` by linear interpolation in `starColourTable` (within 0.3 % of the direct value). */
export function starColourFast(bv: number, out = new Float32Array(3), offset = 0): Float32Array {
  const table = starColourTable()
  if (!Number.isFinite(bv)) {out[offset] = out[offset + 1] = out[offset + 2] = 1; return out}
  const x = (Math.min(TABLE_MAX, Math.max(TABLE_MIN, bv)) - TABLE_MIN) / (TABLE_MAX - TABLE_MIN) * (TABLE_SIZE - 1)
  const i = Math.min(TABLE_SIZE - 2, Math.floor(x)), f = x - i
  for (let c = 0; c < 3; c++) out[offset + c] = table[i * 3 + c] * (1 - f) + table[i * 3 + 3 + c] * f
  return out
}

/**
 * Moffat profile (Moffat 1969, A&A 3, 455) of unit peak: (1 + (r/α)²)^−β. β = 4.765 matches atmospheric seeing
 * (Trujillo et al. 2001, MNRAS 328, 977); a smaller β gives the wider wings of optics glare.
 */
export function moffat(r: number, alpha: number, beta: number): number {return (1 + (r / alpha) ** 2) ** -beta}
/** Integral of the unit-peak Moffat profile over the plane: πα²/(β − 1). */
export function moffatVolume(alpha: number, beta: number): number {return Math.PI * alpha * alpha / (beta - 1)}
/** α of a Moffat profile of full width at half maximum `fwhm`. */
export function moffatAlpha(fwhm: number, beta: number): number {return fwhm / (2 * Math.sqrt(2 ** (1 / beta) - 1))}

/** Apparent V magnitude of the Sun (Willmer 2018, ApJS 236, 47, Table 3). */
export const SUN_APPARENT_V = -26.76

/**
 * The `referenceMagnitude` that puts stars in the planets' units: the realism convention gives a white Lambert
 * surface under the Sun radiance 1, so the Sun's irradiance is π; a star of magnitude m then delivers
 * π·10^(−0.4(m − m☉)) spread over one pixel's solid angle Ω = (2 tan(θ/2)/h)². Returns m☉ + 2.5 log₁₀(π/Ω): about
 * −11 for a 50° view 720 px tall, so stars vanish in daylight at exposure 1 and need a night exposure of 10⁴–10⁶.
 */
export function physicalReferenceMagnitude(fovY: number, viewportHeight: number): number {
  const pixel = 2 * Math.tan(fovY / 2) / viewportHeight
  return SUN_APPARENT_V + 2.5 * Math.log10(Math.PI / (pixel * pixel))
}

/** Authored display settings of star sprites (not measurements). */
export interface StarDisplay {
  /**
   * Magnitude whose sprite integrates to one full-white pixel (default 6.5: a dark-adapted naked-eye limit puts the
   * faintest visible stars near one display step).
   */
  readonly referenceMagnitude?: number
  /** Brightness multiplier, a camera exposure (default 1). */
  readonly exposure?: number
  /** Core full width at half maximum, pixels (default 1.6). */
  readonly fwhmPx?: number
  /** Core Moffat β (default 4.765). */
  readonly beta?: number
  /** Share of the light in the glare halo, 0–1 (default 0.04): the bloom of bright stars. */
  readonly glare?: number
  /** Halo width as a multiple of the core FWHM (default 12) and its Moffat β (default 1.6). */
  readonly glareScale?: number
  readonly glareBeta?: number
  /** Largest sprite radius, pixels (default 64). */
  readonly maxRadiusPx?: number
  /** Sprites whose peak falls below this display value are skipped (default 1/512). */
  readonly cutoff?: number
}

export const STAR_DISPLAY: Required<StarDisplay> = /* @__PURE__ */ Object.freeze({
  referenceMagnitude: 6.5, exposure: 1, fwhmPx: 1.6, beta: 4.765, glare: .04, glareScale: 12, glareBeta: 1.6, maxRadiusPx: 64, cutoff: 1 / 512,
})

/** A display with every field set: `STAR_DISPLAY` where `display` leaves a field out or sets it to `undefined`. */
export function resolveStarDisplay(display: StarDisplay = {}): Required<StarDisplay> {
  const d: Record<string, number> = {...STAR_DISPLAY}
  for (const [k, v] of Object.entries(display)) if (v !== undefined) d[k] = v
  return d as Required<StarDisplay>
}

export interface StarSprite {
  /** Light of the star in full-white pixels (the sprite's integral before saturation). */
  readonly energy: number
  /** Peak of the core profile, display units (may exceed 1; the sprite saturates). */
  readonly peak: number
  /** Peak of the glare halo, display units. */
  readonly glarePeak: number
  /** Radius out to which the sprite is drawn, pixels (0: not drawn). */
  readonly radiusPx: number
}

/**
 * The sprite of a star of apparent magnitude `m`: its light `energy` = exposure·10^(−0.4(m − m_ref)) spread over a
 * core Moffat and a glare halo; the drawn radius is where the sum falls below the cutoff. The shader saturates the
 * sum with 1 − e^(−I), so a bright star grows in size rather than in a brightness the display lacks.
 */
export function starSprite(m: number, display: StarDisplay = {}): StarSprite {
  const d = resolveStarDisplay(display)
  const energy = d.exposure * magnitudeFlux(m - d.referenceMagnitude)
  const a = moffatAlpha(d.fwhmPx, d.beta), ag = moffatAlpha(d.fwhmPx * d.glareScale, d.glareBeta)
  const peak = energy * (1 - d.glare) / moffatVolume(a, d.beta), glarePeak = energy * d.glare / moffatVolume(ag, d.glareBeta)
  if (peak + glarePeak < d.cutoff) return {energy, peak, glarePeak, radiusPx: 0}
  // Radius where each part falls to the cutoff (the larger of the two), at least a pixel.
  const reach = (p: number, alpha: number, beta: number) => p > d.cutoff ? alpha * Math.sqrt((p / d.cutoff) ** (1 / beta) - 1) : 0
  const radiusPx = Math.min(d.maxRadiusPx, Math.max(1, reach(peak, a, d.beta), reach(glarePeak, ag, d.glareBeta)))
  return {energy, peak, glarePeak, radiusPx}
}

/**
 * GLSL ES 3.00 of the sprite, for a point sprite of radius `radiusPx` centred on the star, with sprite = (peak,
 * glarePeak, core α, glare α) and the β values as uniform `ocStarBeta` (core, glare):
 * `float ocStarIntensity(float r, vec4 sprite)` is the summed profile (for HDR accumulation, saturated after the
 * sum), `float ocStarSprite(float r, vec4 sprite)` the saturated display value 1 − e^(−I) of one sprite.
 */
export const starSpriteGLSL = `
uniform vec2 ocStarBeta;
float ocStarIntensity(float r, vec4 s) {
  float core = s.x * pow(1. + (r / s.z) * (r / s.z), -ocStarBeta.x);
  float glare = s.y * pow(1. + (r / s.w) * (r / s.w), -ocStarBeta.y);
  return core + glare;
}
float ocStarSprite(float r, vec4 s) {return 1. - exp(-ocStarIntensity(r, s));}
`
