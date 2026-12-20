import {HOT_ROCK_KELVIN} from '../simulation/planetForces/thermalScale'
import {smooth} from './interpolation'
import {THERMAL_EXPONENTS, THERMAL_SUN_SCALE, THERMAL_WAVELENGTHS, thermalRadiance} from '../physics/radiation'
export {HOT_ROCK_KELVIN} from '../simulation/planetForces/thermalScale'

/** Body-local material response shared by projected Earth and globe discs.
 * Provide an orthonormal tangent basis in the renderer's own coordinate convention.
 * Displacement is the accumulated inverse flow in radians, not instantaneous wind.
 * Thermal emission is blackbody radiance at red, green and blue wavelengths, as a ratio to a white
 * Lambertian surface under the Sun at 1 AU (the reflected light a host draws as 1). Linear RGB. */

// The Planck constants and thermalRadiance live in physics/radiation (0.31, docs/sim-0310.md §5).
export {THERMAL_WAVELENGTHS, thermalRadiance}
const K = THERMAL_EXPONENTS, SUN = THERMAL_SUN_SCALE
const g = (x: number) => x.toPrecision(8).replace(/^(-?\d+)$/, '$1.')

/** Retained fraction of the display-encoded ground colour. This illustrative
 * response keeps texture contrast under excavation and heating. It affects
 * reflected light only. Height change is in metres, heat is material-normalised. */
export function rockAlbedoFactor(deltaM: number, heat: number, water = 0): number {
  const moved = smooth(10, 1000, Math.abs(deltaM)), scorched = smooth(.05, .7, heat)
  return 1 - (1 - water) * (.27 * moved + .39 * scorched)
}

function makeSurfaceResponseGLSL(): string {return `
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
`}
export const surfaceResponseGLSL: string = /* @__PURE__ */ makeSurfaceResponseGLSL()

const hot = new Float64Array(3), cold = new Float64Array(3)
/** CPU counterpart of ocFThermal / ocHotRock. Adds excess radiance to linear RGB, with optional coverage. */
export function addHotRock(out: Float32Array | Float64Array, heat: number, coverage = 1,
  surfaceK: number = HOT_ROCK_KELVIN.surface, scaleK: number = HOT_ROCK_KELVIN.scale) {
  if (!(heat > 0) || !(coverage > 0)) return
  thermalRadiance(surfaceK + heat * scaleK, hot)
  thermalRadiance(surfaceK, cold)
  for (let c = 0; c < 3; c++) out[c] += Math.max(0, hot[c] - cold[c]) * coverage
}
