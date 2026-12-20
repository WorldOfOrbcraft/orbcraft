// Planck radiance at three display primaries (0.31, docs/sim-0310.md §5; moved from gpu/physicalSurface, which
// re-exports it). Thermal emission is blackbody radiance at red, green and blue wavelengths, as a ratio to a white
// Lambertian surface under the Sun at 1 AU (the reflected light a host draws as 1). Linear RGB. Pure arithmetic.

/** Second radiation constant hc/k, metre kelvin. */
const C2 = .014388
/** Representative sRGB primary wavelengths, metres. */
export const THERMAL_WAVELENGTHS = [612e-9, 549e-9, 465e-9] as const
const SUN_K = 5772
/** Inverse solid-angle dilution of the photosphere seen from 1 AU: (1 AU / solar radius)^2. */
const SUN_DILUTION = (1.495978707e11 / 6.957e8) ** 2
/** c2 / λ per primary, K: the Planck exponent is this over the temperature. */
function exponents(wavelengths: readonly number[]) {return Object.freeze(wavelengths.map(l => C2 / l))}
export const THERMAL_EXPONENTS: readonly number[] = /* @__PURE__ */ exponents(THERMAL_WAVELENGTHS)
/** Sunlit-white scale per primary: the Planck radiance at T is this over expm1(exponent / T). */
function sunScale(exponents: readonly number[]) {return Object.freeze(exponents.map(k => Math.expm1(k / SUN_K) * SUN_DILUTION))}
export const THERMAL_SUN_SCALE: readonly number[] = /* @__PURE__ */ sunScale(THERMAL_EXPONENTS)

/** Blackbody radiance at kelvin relative to sunlit white, per channel. */
export function thermalRadiance<T extends Float64Array | Float32Array = Float64Array>(kelvin: number, out: T = new Float64Array(3) as T): T {
  const t = Math.max(kelvin, 1)
  for (let c = 0; c < 3; c++) out[c] = THERMAL_SUN_SCALE[c] / Math.expm1(Math.min(THERMAL_EXPONENTS[c] / t, 80))
  return out
}
