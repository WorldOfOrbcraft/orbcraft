import {HOT_ROCK_KELVIN} from '../simulation/planetForces/thermalScale'
import {smooth} from './interpolation'
export {HOT_ROCK_KELVIN} from '../simulation/planetForces/thermalScale'

/** Body-local material response shared by projected Earth and globe discs.
 * Provide an orthonormal tangent basis in the renderer's own coordinate convention.
 * Displacement is the accumulated inverse flow in radians, not instantaneous wind.
 * Thermal emission is blackbody radiance at red, green and blue wavelengths, as a ratio to a white
 * Lambertian surface under the Sun at 1 AU (the reflected light a host draws as 1). Linear RGB. */

/** Second radiation constant hc/k, metre kelvin. */
const C2 = .014388
/** Representative sRGB primary wavelengths, metres. */
export const THERMAL_WAVELENGTHS = [612e-9, 549e-9, 465e-9] as const
const SUN_K = 5772
/** Inverse solid-angle dilution of the photosphere seen from 1 AU: (1 AU / solar radius)^2. */
const SUN_DILUTION = (1.495978707e11 / 6.957e8) ** 2
const K = THERMAL_WAVELENGTHS.map(l => C2 / l)
const SUN = K.map(k => Math.expm1(k / SUN_K) * SUN_DILUTION)
const g = (x: number) => x.toPrecision(8).replace(/^(-?\d+)$/, '$1.')

/** Retained fraction of the display-encoded ground colour. This illustrative
 * response keeps texture contrast under excavation and heating. It affects
 * reflected light only. Height change is in metres, heat is material-normalised. */
export function rockAlbedoFactor(deltaM: number, heat: number, water = 0): number {
  const moved = smooth(10, 1000, Math.abs(deltaM)), scorched = smooth(.05, .7, heat)
  return 1 - (1 - water) * (.27 * moved + .39 * scorched)
}

export const surfaceResponseGLSL = `
float ocRockAlbedoFactor(float deltaM, float heat, float water) {
  float moved = smoothstep(10.,1000.,abs(deltaM)), scorched = smoothstep(.05,.7,heat);
  return 1. - (1. - water) * (.27 * moved + .39 * scorched);
}

vec3 ocAdvectedRay(vec3 n, vec3 east, vec3 north, vec2 back) {
  float d2 = dot(back, back);
  if (!(d2 > 0.0)) return n;
  float d = sqrt(d2);
  return normalize(n * cos(d) + (east * back.x + north * back.y) * (sin(d) / d));
}

vec3 ocFPlanck(float kelvin) {
  vec3 x = min(vec3(${K.map(g).join(',')}) / max(kelvin, 1.), vec3(80.));
  return vec3(${SUN.map(g).join(',')}) / (exp(x) - 1.);
}

// Excess emission of a surface at kelvin over its undisturbed temperature.
vec3 ocFThermal(float kelvin, float surfaceK) {
  return max(ocFPlanck(kelvin) - ocFPlanck(surfaceK), vec3(0.));
}

vec3 ocHotRock(float heat) {
  return ocFThermal(${g(HOT_ROCK_KELVIN.surface)} + max(heat, 0.) * ${g(HOT_ROCK_KELVIN.scale)}, ${g(HOT_ROCK_KELVIN.surface)});
}
`

/** Blackbody radiance at kelvin relative to sunlit white, per channel. */
export function thermalRadiance<T extends Float64Array | Float32Array = Float64Array>(kelvin: number, out: T = new Float64Array(3) as T): T {
  const t = Math.max(kelvin, 1)
  for (let c = 0; c < 3; c++) out[c] = SUN[c] / Math.expm1(Math.min(K[c] / t, 80))
  return out
}

const hot = new Float64Array(3), cold = new Float64Array(3)
/** CPU counterpart of ocFThermal / ocHotRock. Adds excess radiance to linear RGB, with optional coverage. */
export function addHotRock(out: Float32Array | Float64Array, heat: number, coverage = 1,
  surfaceK: number = HOT_ROCK_KELVIN.surface, scaleK: number = HOT_ROCK_KELVIN.scale) {
  if (!(heat > 0) || !(coverage > 0)) return
  thermalRadiance(surfaceK + heat * scaleK, hot)
  thermalRadiance(surfaceK, cold)
  for (let c = 0; c < 3; c++) out[c] += Math.max(0, hot[c] - cold[c]) * coverage
}
