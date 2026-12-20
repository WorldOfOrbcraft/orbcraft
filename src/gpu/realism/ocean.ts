// Ocean surface optics (0.49, docs/guides/realism.md): the sun glint of Cox & Munk with their anisotropic slope
// distribution, the exact unpolarised Fresnel reflectance of water, Smith shadowing for the Gaussian slopes, and
// whitecap cover. The same arithmetic in GLSL (`oceanGLSL`) and on the CPU (`oceanGlint`).
//
// Glint radiance (Cox & Munk 1954, J. Opt. Soc. Am. 44:838; in the form of Zhang & Wang 2010, Opt. Express 18:4920):
//   L = E · F(v·h) · p(z_u, z_c) · G / (4 · μ_v · cos⁴β)
// with E the solar irradiance (π in the display convention, where a white Lambert surface under the sun has
// radiance 1), h the facet normal (the half vector), β its tilt, p the Gaussian density of the upwind and crosswind
// slopes and G = 1 / (1 + Λ(μ_v) + Λ(μ_0)) the Smith shadowing of a Gaussian surface (Walter et al. 2007, EGSR,
// rational Λ). Clean-surface slope variances: σ_u² = 3.16 × 10⁻³ U, σ_c² = 0.003 + 1.92 × 10⁻³ U for a wind U (m/s,
// 12.5 m). Whitecap cover W = 2.95 × 10⁻⁶ U^3.52 (Monahan & O'Muircheartaigh 1980, J. Phys. Oceanogr. 10:2094) with an
// effective reflectance of 0.22 (Koepke 1984, Appl. Opt. 23:1816).

/** Sea-surface options. Every field has a default; `{}` is a calm-weather ocean at 7 m/s. */
export interface OceanSurface {
  /** Wind speed at 12.5 m, m/s. Default 7 (the global mean over the oceans). */
  readonly windMs?: number
  /**
   * Direction the wind blows toward, degrees clockwise from north. Omitted: an isotropic surface with the same total
   * slope variance (the wind direction varies over a whole globe).
   */
  readonly windAzimuthDeg?: number
  /** Refractive index of the water. Default 1.34 (sea water in the visible). Liquid methane on Titan: about 1.27. */
  readonly refractiveIndex?: number
  /** Add whitecap cover (Monahan & O'Muircheartaigh 1980). Default true. */
  readonly whitecaps?: boolean
}

/** Effective reflectance of whitecap-covered water (Koepke 1984). */
export const WHITECAP_REFLECTANCE = .22

/** Cox & Munk (1954) clean-surface slope variances along and across the wind. */
export function coxMunkSlopes(windMs: number) {
  if (!(windMs >= 0 && Number.isFinite(windMs))) throw new RangeError('Wind speed must be a finite number of m/s ≥ 0')
  return {upwind: .00316 * windMs, crosswind: .003 + .00192 * windMs}
}

/** Fraction of the sea covered by whitecaps, W = 2.95 × 10⁻⁶ U^3.52, at most 1. */
export function whitecapCoverage(windMs: number) {
  if (!(windMs >= 0 && Number.isFinite(windMs))) throw new RangeError('Wind speed must be a finite number of m/s ≥ 0')
  return Math.min(1, 2.95e-6 * Math.pow(windMs, 3.52))
}

/** Unpolarised Fresnel reflectance of a dielectric of relative index n at an incidence cosine c (Born & Wolf §1.5). */
export function fresnelDielectric(c: number, n: number) {
  c = Math.min(1, Math.max(0, c))
  const g2 = n * n - 1 + c * c
  if (g2 <= 0) return 1
  const g = Math.sqrt(g2), a = (g - c) / (g + c), b = (c * (g + c) - 1) / (c * (g - c) + 1)
  return .5 * a * a * (1 + b * b)
}

/** Uniform values: slopes [on, σ_u², σ_c², wind azimuth in radians], optics [refractive index, whitecap cover]. */
export function oceanUniforms(ocean: OceanSurface) {
  const wind = ocean.windMs ?? 7, n = ocean.refractiveIndex ?? 1.34
  if (!(n > 1 && Number.isFinite(n))) throw new RangeError('The refractive index of the water must be finite and above 1')
  const {upwind, crosswind} = coxMunkSlopes(wind)
  const azimuth = ocean.windAzimuthDeg
  if (azimuth !== undefined && !Number.isFinite(azimuth)) throw new RangeError('The wind azimuth must be finite')
  // Keep a floor: a glassy sea still has capillary ripples, and the density needs a positive variance.
  const isotropic = Math.max(1e-4, (upwind + crosswind) / 2)
  const slopes: [number, number, number, number] = azimuth === undefined ? [1, isotropic, isotropic, 0]
    : [1, Math.max(1e-4, upwind), Math.max(1e-4, crosswind), azimuth * Math.PI / 180]
  return {slopes, optics: [n, ocean.whitecaps === false ? 0 : whitecapCoverage(wind)] as [number, number]}
}

// Smith Λ of a Gaussian (Beckmann) surface of per-axis slope variance s2 at an incidence cosine mu (Walter et al. 2007).
function lambda(mu: number, s2: number) {
  const a = mu / Math.sqrt(2 * s2 * Math.max(1e-8, 1 - mu * mu))
  return a < 1.6 ? (1 - 1.259 * a + .396 * a * a) / (3.535 * a + 2.181 * a * a) : 0
}

type V3 = readonly [number, number, number] | Float64Array
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/**
 * Sun glint radiance for a solar irradiance of π (multiply by the sun's colour or transmittance): mean normal N, unit
 * vectors toward the viewer V and the sun L, and the local east and north (all in one frame). Same as `ocOceanGlint`.
 */
export function oceanGlint(u: ReturnType<typeof oceanUniforms>, N: V3, V: V3, L: V3, east: V3, north: V3) {
  const mu0 = dot(N, L), muv = dot(N, V)
  if (mu0 <= 0 || muv <= 0) return 0
  let hx = L[0] + V[0], hy = L[1] + V[1], hz = L[2] + V[2]
  const hl = Math.hypot(hx, hy, hz) || 1
  hx /= hl; hy /= hl; hz /= hl
  const h = [hx, hy, hz] as const, ch = dot(N, h)
  if (ch <= 0) return 0
  const ze = -dot(h, east) / ch, zn = -dot(h, north) / ch
  const [, su2, sc2, w] = u.slopes, ca = Math.cos(w), sa = Math.sin(w)
  const zu = zn * ca + ze * sa, zc = ze * ca - zn * sa
  const p = Math.exp(-.5 * (zu * zu / su2 + zc * zc / sc2)) / (2 * Math.PI * Math.sqrt(su2 * sc2))
  const F = fresnelDielectric(dot(V, h), u.optics[0]), s2 = .5 * (su2 + sc2)
  const G = 1 / (1 + lambda(muv, s2) + lambda(mu0, s2)), c2 = ch * ch
  return Math.PI * F * p * G / (4 * muv * c2 * c2)
}

/**
 * GLSL: `uniform vec4 ocOcean` (as `slopes`), `uniform vec2 ocOceanOptics` (as `optics`), `ocFresnel(c, n)` and
 * `ocOceanGlint(N, V, L, east, north)`, the CPU `oceanGlint`.
 */
export const oceanGLSL = /* @__PURE__ */ oceanSource()
function oceanSource() {
  return `
uniform vec4 ocOcean;
uniform vec2 ocOceanOptics;
float ocFresnel(float c, float n) {
  c = clamp(c, 0., 1.);
  float g2 = n * n - 1. + c * c;
  if (g2 <= 0.) return 1.;
  float g = sqrt(g2), a = (g - c) / (g + c), b = (c * (g + c) - 1.) / (c * (g - c) + 1.);
  return .5 * a * a * (1. + b * b);
}
float ocSmithLambda(float mu, float s2) {
  float a = mu * inversesqrt(2. * s2 * max(1e-8, 1. - mu * mu));
  return a < 1.6 ? (1. - 1.259 * a + .396 * a * a) / (3.535 * a + 2.181 * a * a) : 0.;
}
float ocOceanGlint(vec3 N, vec3 V, vec3 L, vec3 east, vec3 north) {
  float mu0 = dot(N, L), muv = dot(N, V);
  if (mu0 <= 0. || muv <= 0.) return 0.;
  vec3 h = normalize(L + V);
  float ch = dot(N, h);
  if (ch <= 0.) return 0.;
  float ze = -dot(h, east) / ch, zn = -dot(h, north) / ch;
  float ca = cos(ocOcean.w), sa = sin(ocOcean.w);
  float zu = zn * ca + ze * sa, zc = ze * ca - zn * sa;
  float p = exp(-.5 * (zu * zu / ocOcean.y + zc * zc / ocOcean.z)) / (6.2831853 * sqrt(ocOcean.y * ocOcean.z));
  float s2 = .5 * (ocOcean.y + ocOcean.z), c2 = ch * ch;
  float G = 1. / (1. + ocSmithLambda(muv, s2) + ocSmithLambda(mu0, s2));
  return 3.14159265 * ocFresnel(dot(V, h), ocOceanOptics.x) * p * G / (4. * muv * c2 * c2);
}
`
}
