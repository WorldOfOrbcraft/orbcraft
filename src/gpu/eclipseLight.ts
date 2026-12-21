// Eclipse light beyond a uniform solar disc (0.49, docs/guides/realism.md). Two opt-in refinements of `eclipse.ts`:
//
// 1. A limb-darkened source. The penumbra of a uniform disc falls off too evenly: the centre of the solar disc is
//    brighter than its limb, I(μ)/I(1) = 1 − u(1 − μ) (linear law; u ≈ 0.6 in the visible, e.g. Cox 2000, Allen's
//    Astrophysical Quantities §14.7). The disc is split into six annuli of equal radial width; each annulus carries
//    its exact mean intensity and the covered area of each comes from the same disc-overlap function as before.
//
// 2. Light refracted into a caster's umbra by its atmosphere (Link 1956, "Die Mondfinsternisse"; the "red Moon" of a
//    total lunar eclipse). A solar ray grazing the caster at height h is bent toward the shadow axis by
//    δ(h) = (n₀ − 1)·√(2π R/H)·e^{−h/H} (the bending of a ray through an exponential atmosphere, twice the horizontal
//    refraction) and dimmed by the transmittance of that grazing path, T(h) = exp(−Σ β·√(2π R H)·e^{−h/H}) per
//    species (the Chapman column of a horizontal ray, both halves). Behind the caster at distance D it lands at
//    ρ(h) = R + h − D·δ(h) from the axis, so the ring of heights [h, h + dh] spreads over the annulus of radii
//    ρ(h)…ρ(h + dh): the irradiance relative to the open sun is (R + h)·T(h) / (|ρ|·ρ'(h)), summed over the near and
//    the far side of the ring (ρ = ±ρ_point). The solar disc's angular radius α smears the focus on the axis: |ρ| is
//    floored at D·α. Higher orders of scattering, the airglow and the ozone band are left out.
//
// The refined light replaces the uniform visibility v only where the field asks for it: v + (1 − v)·E, RGB.
import {discOverlap, type EclipseField} from './eclipse'

/** Linear limb-darkening coefficient often used for the Sun in the visible. */
export const SOLAR_LIMB_DARKENING = .6
const ANNULI = 6
// Radius-only part of the integral. Preserve the multiplication/division order for each u.
const annulusWeight = Array.from({length: ANNULI}, (_, i) => {
  const inner = i / ANNULI, outer = (i + 1) / ANNULI
  return Math.pow(1 - inner * inner, 1.5) - Math.pow(1 - outer * outer, 1.5)
})

/** Covered share of a limb-darkened disc of angular radius a by a disc of angular radius b at separation d (radians). */
export function limbDarkenedOverlap(a: number, b: number, d: number, u: number) {
  if (d >= a + b) return 0
  let covered = 0, inner = 0, innerX2 = 0
  for (let k = 1; k <= ANNULI; k++) {
    const x = k / ANNULI, x2 = x * x
    const area = discOverlap(a * x, b, d) * x2
    // Mean of 1 − u + u√(1 − x²) over the annulus [x_{k−1}, x_k], by area.
    const mean = 1 - u + u * (2 / 3) * annulusWeight[k - 1]! / (x2 - innerX2)
    covered += mean * (area - inner)
    inner = area; innerX2 = x2
  }
  return Math.min(1, covered / (1 - u / 3))
}

const AIR = 8 // floats per caster: H_R, δ₀, H_M, h_min, τ_R red, green, blue, τ_M

/** RGB share of the open sun's irradiance at q (receiver radii): limb-darkened visibility plus refracted light. */
export function eclipseLight(field: EclipseField, x: number, y: number, z: number, out: Float64Array | number[] = new Float64Array(3)) {
  const {sun, casters, parallax: p, count} = field, u = field.limb ?? 0, air = field.refraction
  const sx = sun[0] - p * x, sy = sun[1] - p * y, sz = sun[2] - p * z
  const len = Math.sqrt(sx * sx + sy * sy + sz * sz)
  let obscured = 0
  for (let j = 0; j < 4 * count; j += 4) {
    const bx = casters[j] - x, by = casters[j + 1] - y, bz = casters[j + 2] - z
    const range = Math.sqrt(bx * bx + by * by + bz * bz), dot = sx * bx + sy * by + sz * bz
    const cross2 = (sy * bz - sz * by) ** 2 + (sz * bx - sx * bz) ** 2 + (sx * by - sy * bx) ** 2
    const margin = sun[3] * range + casters[j + 3] * len
    if (dot >= 0 && cross2 > margin * margin) continue
    const a = Math.asin(Math.min(1, sun[3] / len)), b = Math.asin(Math.min(1, casters[j + 3] / range))
    const d = Math.atan2(Math.sqrt(cross2), dot)
    obscured = Math.max(obscured, u > 0 ? limbDarkenedOverlap(a, b, d, u) : discOverlap(a, b, d))
  }
  const v = 1 - obscured
  out[0] = out[1] = out[2] = v
  if (!air || v >= 1) return out
  const ux = sx / len, uy = sy / len, uz = sz / len, spread = Math.asin(Math.min(1, sun[3] / len))
  let e0 = 0, e1 = 0, e2 = 0
  for (let i = 0; i < count; i++) {
    const o = i * AIR, H = air[o]
    if (!(H > 0)) continue
    const ex = x - casters[4 * i], ey = y - casters[4 * i + 1], ez = z - casters[4 * i + 2], R = casters[4 * i + 3]
    const D = -(ex * ux + ey * uy + ez * uz)
    if (!(D > 0)) continue
    const rho = Math.hypot(ex + D * ux, ey + D * uy, ez + D * uz)
    for (const target of [rho, -rho]) {
      const f = (h: number) => R + h - D * air[o + 1] * Math.exp(-h / H) - target
      let lo = air[o + 3], hi = lo + 12 * H
      if (f(lo) > 0 || f(hi) < 0) continue
      for (let k = 0; k < 20; k++) {const mid = .5 * (lo + hi); if (f(mid) > 0) hi = mid; else lo = mid}
      const h = .5 * (lo + hi), slope = 1 + D * air[o + 1] * Math.exp(-h / H) / H
      const weight = (R + h) / (Math.max(Math.abs(target), D * spread) * slope), mie = air[o + 7] * Math.exp(-h / air[o + 2])
      e0 += weight * Math.exp(-(air[o + 4] * Math.exp(-h / H) + mie))
      e1 += weight * Math.exp(-(air[o + 5] * Math.exp(-h / H) + mie))
      e2 += weight * Math.exp(-(air[o + 6] * Math.exp(-h / H) + mie))
    }
  }
  out[0] = v + (1 - v) * Math.min(1, e0); out[1] = v + (1 - v) * Math.min(1, e1); out[2] = v + (1 - v) * Math.min(1, e2)
  return out
}

export const eclipseLightUniformNames = ['ocLimbU', 'ocCasterAir[0]'] as const

/** Upload the 0.49 terms of a field for a program with `eclipseLightGLSL` (zeros when the field has none). */
export function bindEclipseLight(gl: WebGL2RenderingContext, uniforms: Record<typeof eclipseLightUniformNames[number], WebGLUniformLocation | null>, field?: EclipseField) {
  gl.uniform1f(uniforms.ocLimbU, field?.limb ?? 0)
  gl.uniform4fv(uniforms['ocCasterAir[0]'], field?.refraction ?? zeros)
}
const zeros = /* @__PURE__ */ new Float32Array(4 * AIR)

/**
 * GLSL after `eclipseGLSL`: `uniform float ocLimbU`, `uniform vec4 ocCasterAir[8]` and `vec3 ocEclipseLight(vec3 q)`,
 * the CPU `eclipseLight`.
 */
export const eclipseLightGLSL = /* @__PURE__ */ eclipseLightSource()
function eclipseLightSource() {
  return `
uniform float ocLimbU;
uniform vec4 ocCasterAir[8];
float ocLimbOverlap(float a, float b, float d) {
  if (d >= a + b) return 0.;
  float covered = 0., inner = 0., innerX2 = 0., u = ocLimbU;
  for (int k = 1; k <= ${ANNULI}; ++k) {
    float x = float(k) / ${ANNULI}., x2 = x * x;
    float area = ocDiscOverlap(a * x, b, d) * x2;
    float mean = 1. - u + u * .66666667 * (pow(1. - innerX2, 1.5) - pow(max(0., 1. - x2), 1.5)) / (x2 - innerX2);
    covered += mean * (area - inner);
    inner = area; innerX2 = x2;
  }
  return min(1., covered / (1. - u / 3.));
}
vec3 ocEclipseLight(vec3 q) {
  vec3 sun = ocSun.xyz - ocParallax * q;
  float len = length(sun);
  float a = ocHalfAngle(ocSun.w / len);
  float covered = 0.;
  for (int i = 0; i < 4; ++i) {
    if (i >= ocCasterCount) break;
    vec3 delta = ocCasters[i].xyz - q;
    float b = ocHalfAngle(ocCasters[i].w / length(delta));
    float p = dot(sun, delta), s = length(cross(sun, delta));
    float d = p > 0. && s < .02 * p ? atan(s / p) : atan(s, p);
    covered = max(covered, ocLimbU > 0. ? ocLimbOverlap(a, b, d) : ocDiscOverlap(a, b, d));
  }
  float v = 1. - covered;
  if (v >= 1.) return vec3(1.);
  vec3 u = sun / len, e = vec3(0.);
  for (int i = 0; i < 4; ++i) {
    if (i >= ocCasterCount) break;
    vec4 A = ocCasterAir[2 * i], B = ocCasterAir[2 * i + 1];
    if (A.x <= 0.) continue;
    vec3 r = q - ocCasters[i].xyz;
    float D = -dot(r, u), R = ocCasters[i].w;
    if (D <= 0.) continue;
    float rho = length(r + D * u);
    for (int side = 0; side < 2; ++side) {
      float target = side == 0 ? rho : -rho, lo = A.w, hi = A.w + 12. * A.x;
      if (R + lo - D * A.y * exp(-lo / A.x) - target > 0. || R + hi - D * A.y * exp(-hi / A.x) - target < 0.) continue;
      for (int k = 0; k < 20; ++k) {
        float mid = .5 * (lo + hi);
        if (R + mid - D * A.y * exp(-mid / A.x) - target > 0.) hi = mid; else lo = mid;
      }
      float h = .5 * (lo + hi), slope = 1. + D * A.y * exp(-h / A.x) / A.x;
      float weight = (R + h) / (max(abs(target), D * a) * slope);
      e += weight * exp(-(B.xyz * exp(-h / A.x) + B.w * exp(-h / A.z)));
    }
  }
  return vec3(v) + (1. - v) * min(e, vec3(1.));
}
`
}
