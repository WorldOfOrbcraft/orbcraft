// A ray through the air with one end on the ground (0.49, docs/guides/realism.md): the aerial perspective toward the
// surface and the sky seen in the sea. `ocAirScatter` takes uniform steps over the whole segment, which samples the
// dense air near the ground with one or two midpoints: from space at a low sun, 8 steps err by up to 40 %, and 4 steps
// up a mirror ray from the sea by up to 90 % (tests/unit/render-0490.spec.ts measures this against 4096 steps). Here
// the segment is split where the ray reaches 0.7 Rayleigh scale heights above the ground, 4 steps in each part, and
// joined as L = L₁ + T₁·L₂, T = T₁·T₂: the same 8 evaluations, within 6 % in every case measured.
import {cpuAirScatter, type CpuAir} from './airCpu'

/** Height of the split above the ground, in Rayleigh scale heights. */
export const AIR_GROUND_SPLIT = .7

/** Length along the ray from its ground end to the split: from the ground point g (radii) along the unit ray d. */
function splitLength(gx: number, gy: number, gz: number, dx: number, dy: number, dz: number, kR: number, length: number) {
  const r = Math.sqrt(gx * gx + gy * gy + gz * gz), mu = Math.abs(gx * dx + gy * dy + gz * dz) / r, h = AIR_GROUND_SPLIT / kR
  return Math.min(.5 * length, Math.sqrt(mu * mu + 2 * h + h * h) - mu)
}

const part = new Float64Array(6)
/** CPU form of `ocAirScatterGround`: as `cpuAirScatter`, the ground at t0 (`groundAtStart`) or at t1. */
export function cpuAirScatterGround(a: CpuAir, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t0: number, t1: number,
  groundAtStart: boolean, sx: number, sy: number, sz: number, out: Float64Array, visible?: (x: number, y: number, z: number) => number) {
  if (!(t1 > t0)) return cpuAirScatter(a, ox, oy, oz, dx, dy, dz, t0, t1, 4, sx, sy, sz, out, visible)
  const tg = groundAtStart ? t0 : t1
  const k = splitLength(ox + dx * tg, oy + dy * tg, oz + dz * tg, dx, dy, dz, a.kR, t1 - t0), m = groundAtStart ? t0 + k : t1 - k
  cpuAirScatter(a, ox, oy, oz, dx, dy, dz, t0, m, 4, sx, sy, sz, part, visible)
  const A0 = part[0], A1 = part[1], A2 = part[2], T0 = part[3], T1 = part[4], T2 = part[5]
  cpuAirScatter(a, ox, oy, oz, dx, dy, dz, m, t1, 4, sx, sy, sz, out, visible)
  out[0] = A0 + T0 * out[0]; out[1] = A1 + T1 * out[1]; out[2] = A2 + T2 * out[2]
  out[3] *= T0; out[4] *= T1; out[5] *= T2
  return out
}

/** GLSL after `atmosphereScatteringGLSL`: `vec3 ocAirScatterGround(o, d, t0, t1, groundAtStart, out T)`. */
export const airGroundGLSL = /* @__PURE__ */ airGroundSource()
function airGroundSource() {
  return `
vec3 ocAirScatterGround(vec3 o, vec3 d, float t0, float t1, bool groundAtStart, out vec3 T) {
  vec3 g = o + d * (groundAtStart ? t0 : t1);
  float mu = abs(dot(g, d)) / length(g), h = ${AIR_GROUND_SPLIT.toFixed(2)} / ocAir.z;
  float k = min(.5 * (t1 - t0), sqrt(mu * mu + 2. * h + h * h) - mu), m = groundAtStart ? t0 + k : t1 - k;
  vec3 TA, TB;
  vec3 A = ocAirScatter(o, d, t0, m, 4, TA), B = ocAirScatter(o, d, m, t1, 4, TB);
  T = TA * TB;
  return A + TA * B;
}
`
}
