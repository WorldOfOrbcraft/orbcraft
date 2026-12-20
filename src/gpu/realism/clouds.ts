// Cloud layer optics (0.49, docs/guides/realism.md): a plane-parallel, conservatively scattering deck at a stated
// height. Reflectance and transmission follow the delta-Eddington two-stream solution (Joseph, Wiscombe & Weinman
// 1976, J. Atmos. Sci. 33:2452; the Eddington albedo of a non-absorbing layer over a black surface, Shettle & Weinman
// 1970, as in Liou 2002, An Introduction to Atmospheric Radiation, §6.5):
//   R(τ, μ₀) = [(1 − g')τ' + (2/3 − μ₀)(1 − e^{−τ'/μ₀})] / [4/3 + (1 − g')τ'],   T = 1 − R
// with the delta scaling f = g², τ' = (1 − f)τ, g' = g / (1 + g). Water droplets scatter with g ≈ 0.85 (Hansen &
// Travis 1974, Space Sci. Rev. 16:527). The deck's optical depth comes from the cloud map: its linear brightness is
// read as the reflectance under an overhead sun and the formula above is inverted for τ at μ₀ = 1 (four Newton steps on
// x = (1 − g)τ from the thick-cloud bound x = (4R + 1)/(3(1 − R)); the function is convex, so they converge from above
// to 10⁻⁹ in R).
// The surface beneath receives (1 − R) of the sunlight in total and e^{−τ/μ₀} of the direct beam, at the point where
// the sun's ray crosses the deck: the cloud shadow is displaced from the cloud by the deck height.

/** A cloud deck. Every field has a default. */
export interface CloudLayer {
  /** Height of the deck top above the reference surface, m. Default 4000 (an authored mid-level deck). */
  readonly topM?: number
  /** Scattering asymmetry of the cloud particles. Default 0.85 (water droplets). */
  readonly asymmetry?: number
  /** Largest optical depth read from the map. Default 256 (the brightest storm tops, about 0.96 reflectance). */
  readonly maxOpticalDepth?: number
}

/** Delta-Eddington plane albedo of a conservatively scattering layer of optical depth tau at a sun cosine mu0, in [0, 1]. */
export function cloudAlbedo(tau: number, mu0: number, g = .85) {
  if (!(tau > 0)) return 0
  const f = g * g, gp = g / (1 + g), tp = (1 - f) * tau, m = Math.max(mu0, 1e-3)
  const r = ((1 - gp) * tp + (2 / 3 - m) * (1 - Math.exp(-tp / m))) / (4 / 3 + (1 - gp) * tp)
  return Math.min(1, Math.max(0, r))
}

/** Optical depth whose `cloudAlbedo` under an overhead sun is `reflectance` (at most 0.97), at most `max`. */
export function cloudOpticalDepth(reflectance: number, g = .85, max = 256) {
  const R = Math.min(.97, Math.max(0, reflectance)), a = 1 + g
  if (!(R > 0)) return 0
  // R(τ, 1) = (x − (1 − e^{−(1+g)x})/3) / (4/3 + x) with x = (1 − g')τ' = (1 − g)τ.
  let x = (4 * R + 1) / (3 * (1 - R))
  for (let i = 0; i < 4; i++) {
    const e = Math.exp(-a * x)
    x -= (x - (1 - e) / 3 - R * (4 / 3 + x)) / (1 - a / 3 * e - R)
  }
  return Math.min(max, x / (1 - g))
}

/** Uniform values: [on, asymmetry, deck height in planet radii, largest optical depth]. */
export function cloudUniforms(clouds: CloudLayer, radiusM: number): [number, number, number, number] {
  const top = clouds.topM ?? 4000, g = clouds.asymmetry ?? .85, max = clouds.maxOpticalDepth ?? 256
  if (!(top > 0 && top < radiusM && radiusM > 0 && Number.isFinite(radiusM) && g >= 0 && g < 1 && max > 0 && Number.isFinite(max)))
    throw RangeError('A cloud deck needs 0 < top < radius, 0 ≤ g < 1 and a positive optical depth limit')
  return [1, g, top / radiusM, max]
}

/**
 * GLSL: `uniform vec4 ocCloud` (`cloudUniforms`), `ocCloudAlbedo(tau, mu0)`, `ocCloudDepth(reflectance)` and
 * `ocCloudDeck(n, ray)`, the point where a ray from the unit-sphere surface point n leaves through the deck top.
 */
export const cloudLayerGLSL = /* @__PURE__ */ cloudSource()
function cloudSource() {
  return `
uniform vec4 ocCloud;
float ocCloudAlbedo(float tau, float mu0) {
  if (tau <= 0.) return 0.;
  float g = ocCloud.y, gp = g / (1. + g), tp = (1. - g * g) * tau, m = max(mu0, 1e-3);
  return clamp(((1. - gp) * tp + (.66666667 - m) * (1. - exp(-tp / m))) / (1.33333333 + (1. - gp) * tp), 0., 1.);
}
float ocCloudDepth(float reflectance) {
  float R = clamp(reflectance, 0., .97), a = 1. + ocCloud.y;
  if (R <= 0.) return 0.;
  float x = (4. * R + 1.) / (3. * (1. - R));
  for (int i = 0; i < 4; ++i) {
    float e = exp(-a * x);
    x -= (x - (1. - e) / 3. - R * (1.33333333 + x)) / (1. - a / 3. * e - R);
  }
  return min(ocCloud.w, x / (1. - ocCloud.y));
}
vec3 ocCloudDeck(vec3 n, vec3 ray) {
  float mu = max(0., dot(n, ray)), h2 = ocCloud.z * (2. + ocCloud.z);
  return normalize(n + ray * (h2 / (sqrt(mu * mu + h2) + mu)));
}
`
}
