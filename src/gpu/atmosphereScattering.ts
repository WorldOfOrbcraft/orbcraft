// Single-scattering atmosphere for globe materials (docs/render-realism-0280.md).
//
// Model: an exponential Rayleigh and Mie atmosphere over a sphere, lit by a distant sun, single scattering only
// (Nishita et al. 1993, "Display of the Earth taking into account atmospheric scattering"; O'Neil 2005, GPU Gems 2
// ch. 16). Optical depth toward the sun uses a closed-form Chapman grazing-incidence function (see `chapman`; the
// same idea as Schüler 2012, GPU Pro 3), so one view ray needs one loop and no inner march. The Earth coefficients are Bruneton & Neyret 2008 ("Precomputed Atmospheric
// Scattering", EGSR) at 680, 550 and 440 nm. Multiple scattering, ozone absorption and aerosols other than one Mie
// layer are left out: the sky right after sunset is therefore darker and less blue than the real one.
//
// Units: the GLSL works in planet radii in the body-fixed frame. `atmosphereUniforms` converts SI parameters with
// the planet radius. Radiance is in the materials' display convention, where a white Lambert surface under the sun
// at normal incidence has radiance 1, so the solar irradiance is π.

/** SI parameters of an exponential Rayleigh plus Mie atmosphere. */
export interface AtmosphereScattering {
  /** Rayleigh scattering coefficients at sea level for red, green and blue, in m⁻¹. */
  readonly rayleigh: readonly [number, number, number]
  /** Rayleigh density scale height, m. */
  readonly rayleighHeightM: number
  /** Mie scattering coefficient at sea level, m⁻¹ (grey). */
  readonly mie: number
  /** Mie extinction over scattering (≥ 1; absorption by the aerosol). */
  readonly mieExtinction: number
  /** Mie density scale height, m. */
  readonly mieHeightM: number
  /** Henyey–Greenstein (Cornette–Shanks form) asymmetry, -1 to 1. */
  readonly mieG: number
  /** Height of the top of the drawn shell above the reference surface, m. */
  readonly topM: number
}

/** Earth, clear sky: Bruneton & Neyret 2008. The top is at 7.5 Rayleigh scale heights (density 5.5 × 10⁻⁴). */
export const EARTH_ATMOSPHERE: AtmosphereScattering = Object.freeze({
  rayleigh: Object.freeze([5.8e-6, 13.5e-6, 33.1e-6]) as unknown as readonly [number, number, number],
  rayleighHeightM: 8000,
  mie: 20e-6,
  mieExtinction: 1 / .9,
  mieHeightM: 1200,
  mieG: .76,
  topM: 60000,
})

/** Throws a RangeError unless every parameter is finite and in range. */
export function checkAtmosphere(air: AtmosphereScattering, radiusM: number) {
  const values = [...air.rayleigh, air.rayleighHeightM, air.mie, air.mieExtinction, air.mieHeightM, air.mieG, air.topM, radiusM]
  if (!values.every(Number.isFinite) || air.rayleigh.length !== 3 || air.rayleigh.some(b => b < 0) || air.mie < 0 ||
      !(air.rayleighHeightM > 0) || !(air.mieHeightM > 0) || !(air.mieExtinction >= 1) || Math.abs(air.mieG) >= 1 ||
      !(air.topM > 0) || !(radiusM > 0) || air.topM > radiusM)
    throw new RangeError('Atmosphere parameters must be finite, non-negative scattering, positive heights below the radius and |g| < 1')
}

/** Uniform values in planet radii: shape [top radius, R/H_R, R/H_M], rayleigh β·R, mie [β·R, extinction β·R, g]. */
export function atmosphereUniforms(air: AtmosphereScattering, radiusM: number) {
  checkAtmosphere(air, radiusM)
  return {
    shape: [1 + air.topM / radiusM, radiusM / air.rayleighHeightM, radiusM / air.mieHeightM] as [number, number, number],
    rayleigh: air.rayleigh.map(b => b * radiusM) as [number, number, number],
    mie: [air.mie * radiusM, air.mie * air.mieExtinction * radiusM, air.mieG] as [number, number, number],
  }
}

/**
 * Column density along a ray, in units of (sea-level density × scale height): Ch(x, χ)·exp(−h) for a ray from height
 * h (scale heights) above a sphere of radius X (scale heights) at zenith cosine `cosZ`. Above the horizon it uses
 * Chapman's large-x form Ch = √(πx/2)·erfcx(y), y = √(x/2)·cos χ (Chapman 1931; Rees 1989, "Physics and chemistry of
 * the upper atmosphere", §2.2). erfcx(y) ≈ 1/((1 − a)√π·y + a√(πy² + 1/a²)), the form of Ren & MacKenzie 2007
 * ("Closed-form approximations to the error and complementary error functions") with a = 0.344 fitted here: exact
 * at y = 0 and as y → ∞, within 0.35 % between. Below the
 * horizon the ray passes its tangent point at radius x_t = x·sin χ, and the column is twice the horizontal column
 * there less the column of the reversed ray (the planet's soft shadow). Same expression as the GLSL `ocChapman`;
 * the unit test bounds its error against numerical integration.
 */
const ERFCX_A = .344
export function chapman(X: number, h: number, cosZ: number) {
  const x = X + h
  const up = (c: number) => {
    const y = Math.sqrt(x / 2) * c
    return Math.sqrt(Math.PI * x / 2) / ((1 - ERFCX_A) * Math.sqrt(Math.PI) * y + ERFCX_A * Math.sqrt(Math.PI * y * y + 1 / ERFCX_A ** 2))
  }
  if (cosZ >= 0) return up(cosZ) * Math.exp(-h)
  const xt = Math.sqrt(1 - cosZ * cosZ) * x
  return 2 * Math.sqrt(Math.PI * xt / 2) * Math.exp(Math.min(X - xt, 80)) - up(-cosZ) * Math.exp(-h)
}

/**
 * GLSL (WebGL 2). Declares the uniforms `ocAir` (x: on, yzw as `shape`), `ocAirRayleigh`, `ocAirMie` and `ocAirSun`
 * (unit direction to the sun, body-fixed) and these functions, all in planet radii and body-fixed axes:
 *
 * - `ocAirSegment(o, d, tFar)`: the part of the ray o + t·d, t in [0, tFar], inside the shell (x > y when it misses).
 * - `ocAirScatter(o, d, t0, t1, steps, out transmittance)`: radiance scattered toward o along the segment.
 * - `ocAirSunTransmittance(p)`: transmittance from p toward the sun, red, green and blue.
 *
 * Define `OC_AIR_GROUND(n)` before inserting to give the reference radius under the unit direction n (default 1).
 */
export const atmosphereScatteringGLSL = `
uniform vec4 ocAir;
uniform vec3 ocAirRayleigh, ocAirMie, ocAirSun;
#ifndef OC_AIR_GROUND
#define OC_AIR_GROUND(n) 1.
#endif
float ocChapmanUp(float x, float c) {
  float y = sqrt(.5 * x) * c;
  return 1.2533141 * sqrt(x) / (1.1627298 * y + .344 * sqrt(3.1415927 * y * y + 8.4505137));
}
float ocChapman(float X, float h, float c) {
  float x = X + h;
  if (c >= 0.) return ocChapmanUp(x, c) * exp(-h);
  float xt = sqrt(max(0., 1. - c * c)) * x;
  return 2.5066283 * sqrt(.5 * xt) * exp(min(X - xt, 80.)) - ocChapmanUp(x, -c) * exp(-h);
}
vec2 ocAirSegment(vec3 o, vec3 d, float tFar) {
  float b = dot(o, d), c = dot(o, o) - ocAir.y * ocAir.y;
  float disc = b * b - c;
  if (disc <= 0.) return vec2(1., 0.);
  float root = sqrt(disc);
  return vec2(max(0., -b - root), min(tFar, -b + root));
}
// Optical depth toward the sun, (Rayleigh, Mie), in units of β·R.
vec2 ocAirSunDepth(vec3 p, out float height) {
  float r = length(p);
  vec3 up = p / r;
  float ground = OC_AIR_GROUND(up);
  height = r - ground;
  float c = dot(up, ocAirSun);
  return vec2(ocChapman(ground * ocAir.z, height * ocAir.z, c) / ocAir.z,
              ocChapman(ground * ocAir.w, height * ocAir.w, c) / ocAir.w);
}
vec3 ocAirSunTransmittance(vec3 p) {
  float height;
  vec2 depth = ocAirSunDepth(p, height);
  return exp(-(ocAirRayleigh * depth.x + ocAirMie.y * depth.y));
}
vec3 ocAirScatter(vec3 o, vec3 d, float t0, float t1, int steps, out vec3 transmittance) {
  transmittance = vec3(1.);
  if (t1 <= t0) return vec3(0.);
  float ds = (t1 - t0) / float(steps);
  float mu = dot(d, ocAirSun), g = ocAirMie.z, g2 = g * g;
  // Rayleigh and Cornette–Shanks phase functions, per steradian.
  float phaseR = .0596831 * (1. + mu * mu);
  float phaseM = .1193662 * (1. - g2) * (1. + mu * mu) / ((2. + g2) * pow(max(1e-4, 1. + g2 - 2. * g * mu), 1.5));
  vec3 sum = vec3(0.);
  for (int i = 0; i < 32; i++) {
    if (i >= steps) break;
    vec3 p = o + d * (t0 + (float(i) + .5) * ds);
    float height;
    vec2 sun = ocAirSunDepth(p, height);
    vec2 density = exp(-max(height, -.02) * ocAir.zw);
    vec3 step = (ocAirRayleigh * density.x + ocAirMie.y * density.y) * ds;
    vec3 toSun = exp(-(ocAirRayleigh * sun.x + ocAirMie.y * sun.y));
    // Mid-segment transmittance back to the observer.
    sum += transmittance * exp(-.5 * step) * toSun * (ocAirRayleigh * density.x * phaseR + ocAirMie.x * density.y * phaseM) * ds;
    transmittance *= exp(-step);
  }
  // Solar irradiance π in the display convention.
  return 3.14159265 * sum;
}
`
