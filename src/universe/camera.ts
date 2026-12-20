// A camera for scenes from 1 m above a surface to megaparsecs (0.51, docs/guides/universe.md#相机).
//
// The position is float64 metres in the host's universe frame; the orientation is a float64 quaternion. A renderer
// takes the view as a rotation only (the eye at the origin, see `precision.ts`) and a projection chosen for the
// depth buffer it has:
//
//   'reversed'     reversed Z with an infinite far plane into a float32 depth buffer through EXT_clip_control
//                  (depth in [0, 1]): window depth n/z, whose float spacing is near-constant in relative terms, about
//                  2⁻²³·z at every distance (Reed 2015, "Depth Precision Visualized"; Lapidous & Jiao 1999).
//   'logarithmic'  a fragment depth log₂(1 + w)/log₂(1 + far) (Kemen 2009, "Logarithmic Depth Buffer"; the form
//                  three.js writes with `logarithmicDepthBuffer`), for contexts without clip control. Costs early Z.
//   'standard'     the GL projection, for comparison and for scenes that span one scale.
//
// `depthStep` gives the smallest depth difference each mode resolves at a distance, so a host can pick one.
import {formatDistance, universeScale, type UniverseScale} from './units'
import type {Vec3d} from './precision'

export type DepthMode = 'standard' | 'reversed' | 'logarithmic'
/** Clip-space depth range: GL's [-1, 1], or [0, 1] under EXT_clip_control / WebGPU. */
export type ClipDepth = 'minus-one' | 'zero-one'

export interface ProjectionOptions {
  readonly fovY: number
  readonly aspect: number
  readonly near: number
  /** Far plane, metres; Infinity is allowed for 'reversed' and 'standard' (infinite projection). */
  readonly far: number
  readonly depth?: DepthMode
  /** Default 'zero-one' for 'reversed', else 'minus-one'. */
  readonly clip?: ClipDepth
}

/**
 * A column-major perspective matrix (GL convention: the camera looks along −Z). For 'logarithmic' the matrix is the
 * standard one: the fragment writes depth (`logDepthGLSL`).
 */
export function perspective(options: ProjectionOptions, out = new Float64Array(16)) {
  const {fovY, aspect, near: n, far: f} = options
  const depth = options.depth ?? 'standard'
  const clip = options.clip ?? (depth === 'reversed' ? 'zero-one' : 'minus-one')
  if (!(fovY > 0 && fovY < Math.PI) || !(aspect > 0) || !(n > 0) || !(f > n)) throw new RangeError('Invalid perspective')
  const t = 1 / Math.tan(fovY / 2)
  out.fill(0)
  out[0] = t / aspect; out[5] = t; out[11] = -1
  // z_clip = A·z + B, w = −z.
  let A: number, B: number
  const infinite = !Number.isFinite(f)
  if (depth === 'reversed') {
    if (clip === 'zero-one') {A = infinite ? 0 : n / (f - n); B = infinite ? n : n * f / (f - n)}
    else {A = infinite ? 1 : (f + n) / (f - n); B = infinite ? 2 * n : 2 * n * f / (f - n)}
  } else {
    if (clip === 'zero-one') {A = infinite ? -1 : -f / (f - n); B = infinite ? -n : -n * f / (f - n)}
    else {A = infinite ? -1 : -(f + n) / (f - n); B = infinite ? -2 * n : -2 * n * f / (f - n)}
  }
  out[10] = A; out[14] = B
  return out
}

/** Window depth in [0, 1] of a point `z` metres in front of the eye under `options` (logarithmic: the written depth). */
export function windowDepth(z: number, options: ProjectionOptions): number {
  const depth = options.depth ?? 'standard'
  if (depth === 'logarithmic') return Math.log2(1 + z) / Math.log2(1 + options.far)
  const m = perspective(options)
  const ndc = (m[10] * -z + m[14]) / z
  const clip = options.clip ?? (depth === 'reversed' ? 'zero-one' : 'minus-one')
  return clip === 'zero-one' ? ndc : (ndc + 1) / 2
}

/** Spacing of float32 values at `x` (2⁻¹⁴⁹ at zero). */
function ulp32(x: number) {
  const a = Math.abs(x)
  if (a < 2 ** -126) return 2 ** -149
  return 2 ** (Math.floor(Math.log2(a)) - 23)
}

export interface DepthStepOptions extends ProjectionOptions {
  /** Depth buffer: 'unorm24' (fixed point, the WebGL default) or 'float32' (DEPTH_COMPONENT32F). Default 'float32' for reversed, else 'unorm24'. */
  readonly buffer?: 'unorm24' | 'float32'
}

/**
 * Smallest separation in metres that the depth buffer resolves `z` metres in front of the eye: one step of the
 * stored value divided by the slope of the window depth. Two surfaces closer than this can fight.
 */
export function depthStep(z: number, options: DepthStepOptions): number {
  const depth = options.depth ?? 'standard'
  const buffer = options.buffer ?? (depth === 'reversed' ? 'float32' : 'unorm24')
  const d = windowDepth(z, options)
  const h = Math.max(z * 1e-6, 1e-9)
  const slope = Math.abs(windowDepth(z + h, options) - windowDepth(z - h, options)) / (2 * h)
  const step = buffer === 'unorm24' ? 2 ** -24 : ulp32(d)
  return slope > 0 ? step / slope : Number.POSITIVE_INFINITY
}

/** GLSL: logarithmic depth. Vertex: `ocLogDepthVertex(gl_Position)`; fragment: `gl_FragDepth = ocLogDepth();` with `uniform float ocLogDepthScale` = 1/log₂(1 + far). */
export const logDepthGLSL = {
  vertex: `
out float ocLogW;
void ocLogDepthVertex(vec4 clip) {ocLogW = 1. + clip.w;}
`,
  fragment: `
in float ocLogW;
uniform float ocLogDepthScale;
float ocLogDepth() {return log2(ocLogW) * ocLogDepthScale;}
`,
}

/** Near and far planes for the eye `altitudeM` above the nearest surface (metres). */
export function clipPlanes(altitudeM: number, depth: DepthMode, farM = Number.POSITIVE_INFINITY): {near: number; far: number} {
  const a = Math.max(0, altitudeM)
  if (depth === 'standard') {
    // A fixed-point buffer holds about 2²⁴ steps between near and far; keep far/near within it at the altitude.
    const near = Math.max(1e-3, a * .5)
    return {near, far: Math.min(Number.isFinite(farM) ? farM : near * 1e6, near * 1e6)}
  }
  // A logarithmic depth needs a finite far; reversed float depth takes infinity.
  const near = Math.min(Math.max(1e-3, a * .5), 1e3)
  return {near, far: depth === 'logarithmic' && !Number.isFinite(farM) ? 1e27 : farM}
}

// Quaternions (x, y, z, w), float64.
export type Quat = Float64Array

export function quatMultiply(a: ArrayLike<number>, b: ArrayLike<number>, out: Quat = new Float64Array(4)) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3]
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
  return out
}

export function quatFromAxisAngle(axis: Vec3d, angle: number, out: Quat = new Float64Array(4)) {
  const l = Math.hypot(axis[0], axis[1], axis[2]) || 1, s = Math.sin(angle / 2) / l
  out[0] = axis[0] * s; out[1] = axis[1] * s; out[2] = axis[2] * s; out[3] = Math.cos(angle / 2)
  return out
}

export function quatRotate(q: ArrayLike<number>, v: Vec3d, out = new Float64Array(3)) {
  const x = q[0], y = q[1], z = q[2], w = q[3], vx = v[0], vy = v[1], vz = v[2]
  // t = 2·(q.xyz × v); v' = v + w·t + q.xyz × t
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx)
  out[0] = vx + w * tx + y * tz - z * ty
  out[1] = vy + w * ty + z * tx - x * tz
  out[2] = vz + w * tz + x * ty - y * tx
  return out
}

/** Rotation matrix (column-major 3 × 3) of a unit quaternion. */
export function quatMatrix(q: ArrayLike<number>, out = new Float64Array(9)) {
  const x = q[0], y = q[1], z = q[2], w = q[3]
  out[0] = 1 - 2 * (y * y + z * z); out[1] = 2 * (x * y + z * w); out[2] = 2 * (x * z - y * w)
  out[3] = 2 * (x * y - z * w); out[4] = 1 - 2 * (x * x + z * z); out[5] = 2 * (y * z + x * w)
  out[6] = 2 * (x * z + y * w); out[7] = 2 * (y * z - x * w); out[8] = 1 - 2 * (x * x + y * y)
  return out
}

/** Unit quaternion of a rotation matrix (column-major 3 × 3), Shepperd's method. */
export function quatFromMatrix(m: ArrayLike<number>, out: Quat = new Float64Array(4)) {
  const m00 = m[0], m11 = m[4], m22 = m[8], trace = m00 + m11 + m22
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    out[3] = s / 4; out[0] = (m[5] - m[7]) / s; out[1] = (m[6] - m[2]) / s; out[2] = (m[1] - m[3]) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22)
    out[3] = (m[5] - m[7]) / s; out[0] = s / 4; out[1] = (m[3] + m[1]) / s; out[2] = (m[6] + m[2]) / s
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22)
    out[3] = (m[6] - m[2]) / s; out[0] = (m[3] + m[1]) / s; out[1] = s / 4; out[2] = (m[7] + m[5]) / s
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11)
    out[3] = (m[1] - m[3]) / s; out[0] = (m[6] + m[2]) / s; out[1] = (m[7] + m[5]) / s; out[2] = s / 4
  }
  const l = Math.hypot(out[0], out[1], out[2], out[3])
  for (let i = 0; i < 4; i++) out[i] /= l
  return out
}

export interface CameraBody {
  /** Centre in the universe frame, metres (float64). */
  readonly centre: Vec3d
  /** Mean radius, metres. */
  readonly radiusM: number
}

export interface UniverseCameraOptions {
  readonly position?: Vec3d
  /** Vertical field of view, radians (default 50°). */
  readonly fovY?: number
  readonly aspect?: number
}

/**
 * Float64 eye and orientation. The camera looks along its local −Z with +Y up (GL); `orientation` turns camera
 * axes into the universe frame.
 */
export class UniverseCamera {
  readonly position = new Float64Array(3)
  readonly orientation: Quat = new Float64Array([0, 0, 0, 1])
  fovY: number
  aspect: number

  constructor(options: UniverseCameraOptions = {}) {
    if (options.position) this.position.set(options.position)
    this.fovY = options.fovY ?? 50 * Math.PI / 180
    this.aspect = options.aspect ?? 16 / 9
  }

  /** Unit view direction in the universe frame. */
  forward(out = new Float64Array(3)) {return quatRotate(this.orientation, [0, 0, -1], out)}
  up(out = new Float64Array(3)) {return quatRotate(this.orientation, [0, 1, 0], out)}
  right(out = new Float64Array(3)) {return quatRotate(this.orientation, [1, 0, 0], out)}

  /** Turns to look at `target` with `up` kept as near vertical as it can be. */
  lookAt(target: Vec3d, up: Vec3d = [0, 0, 1]) {
    const f = [target[0] - this.position[0], target[1] - this.position[1], target[2] - this.position[2]]
    const fl = Math.hypot(f[0], f[1], f[2])
    if (!(fl > 0)) return this
    const z = [-f[0] / fl, -f[1] / fl, -f[2] / fl]
    let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]]
    let xl = Math.hypot(x[0], x[1], x[2])
    if (xl < 1e-12) {
      const alt = Math.abs(z[0]) < .9 ? [1, 0, 0] : [0, 1, 0]
      x = [alt[1] * z[2] - alt[2] * z[1], alt[2] * z[0] - alt[0] * z[2], alt[0] * z[1] - alt[1] * z[0]]
      xl = Math.hypot(x[0], x[1], x[2])
    }
    x = x.map(c => c / xl)
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]
    quatFromMatrix([x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]], this.orientation)
    return this
  }

  /** Rotates the camera by `q` in its own axes (yaw, pitch, roll as the host composes them). */
  rotateLocal(q: ArrayLike<number>) {
    quatMultiply(this.orientation, q, this.orientation)
    const l = Math.hypot(...this.orientation)
    for (let i = 0; i < 4; i++) this.orientation[i] /= l
    return this
  }

  /** World → camera rotation (column-major 4 × 4, no translation): the view matrix of a relative-to-eye renderer. */
  viewRotation(out: Float32Array | Float64Array = new Float32Array(16)) {
    const r = quatMatrix(this.orientation)
    // Transpose of camera → world.
    out.fill(0)
    out[0] = r[0]; out[4] = r[1]; out[8] = r[2]
    out[1] = r[3]; out[5] = r[4]; out[9] = r[5]
    out[2] = r[6]; out[6] = r[7]; out[10] = r[8]
    out[15] = 1
    return out
  }

  /** A world point in camera coordinates, computed in float64. */
  toCamera(point: Vec3d, out = new Float64Array(3)) {
    const d: Vec3d = [point[0] - this.position[0], point[1] - this.position[1], point[2] - this.position[2]]
    const q = this.orientation
    return quatRotate([-q[0], -q[1], -q[2], q[3]], d, out)
  }

  /** Float64 reference projection: pixel x (right), y (down) and camera distance along the view; undefined behind. */
  project(point: Vec3d, width: number, height: number) {
    const c = this.toCamera(point)
    if (c[2] >= 0) return undefined
    const t = 1 / Math.tan(this.fovY / 2)
    const x = c[0] * t / this.aspect / -c[2], y = c[1] * t / -c[2]
    return {x: (x + 1) / 2 * width, y: (1 - y) / 2 * height, depth: -c[2]}
  }

  /** The nearest body and the eye's altitude above its surface (Infinity with no bodies). */
  nearest(bodies: Iterable<CameraBody>): {body?: CameraBody; altitudeM: number; distanceM: number} {
    let best: CameraBody | undefined, altitude = Number.POSITIVE_INFINITY, distance = Number.POSITIVE_INFINITY
    for (const body of bodies) {
      const d = Math.hypot(this.position[0] - body.centre[0], this.position[1] - body.centre[1], this.position[2] - body.centre[2])
      if (d - body.radiusM < altitude) {altitude = d - body.radiusM; distance = d; best = body}
    }
    return {body: best, altitudeM: altitude, distanceM: distance}
  }

  /** The named scale the eye is at, from its altitude over the nearest body or else its distance from the origin. */
  scale(bodies: Iterable<CameraBody> = []): {scale: UniverseScale; label: string; altitudeM: number} {
    const {altitudeM} = this.nearest(bodies)
    const measure = Number.isFinite(altitudeM) ? altitudeM : Math.hypot(...this.position)
    return {scale: universeScale(measure), label: formatDistance(measure), altitudeM: measure}
  }

  /**
   * The projection for the frame: clip planes from the altitude over the nearest body (or the distance from the
   * origin), in the given depth mode.
   */
  projection(depth: DepthMode, bodies: Iterable<CameraBody> = [], options: {clip?: ClipDepth; far?: number} = {}, out = new Float64Array(16)) {
    const {altitudeM} = this.scale(bodies)
    const {near, far} = clipPlanes(altitudeM, depth, options.far)
    return {matrix: perspective({fovY: this.fovY, aspect: this.aspect, near, far, depth, clip: options.clip}, out), near, far}
  }
}

export interface ZoomEnd {
  /** The point looked at, float64 metres. */
  readonly focus: Vec3d
  /** Eye distance from the focus, metres (> 0). */
  readonly distanceM: number
}

export interface ZoomPath {
  /** Path length in van Wijk–Nuij units (a host can scale its duration with it). */
  readonly length: number
  /** Focus and eye distance at t ∈ [0, 1]. */
  at(t: number): {focus: Float64Array; distanceM: number}
}

/**
 * The smooth zoom-and-pan path between two views (van Wijk & Nuij 2003, "Smooth and efficient zooming and panning",
 * IEEE InfoVis, eq. 9–14), with view width ∝ eye distance. It zooms out while it travels and in when it arrives, so
 * one path carries the camera from 1 m above a planet to another galaxy at a perceptually steady rate. The
 * hyperbolic terms are rearranged (u = w₀/ρ²·sinh(ρs)/cosh(ρs + r₀), r = −asinh b) to stay exact across 30 orders
 * of magnitude. `rho` trades zoom for pan (default √2, the paper's recommendation).
 */
export function zoomPath(from: ZoomEnd, to: ZoomEnd, rho = Math.SQRT2): ZoomPath {
  const w0 = from.distanceM, w1 = to.distanceM
  if (!(w0 > 0 && w1 > 0)) throw new RangeError('Zoom distances must be positive')
  const d = [to.focus[0] - from.focus[0], to.focus[1] - from.focus[1], to.focus[2] - from.focus[2]]
  const u1 = Math.hypot(d[0], d[1], d[2])
  const r2 = rho * rho
  const lerpFocus = (k: number) => new Float64Array([from.focus[0] + d[0] * k, from.focus[1] + d[1] * k, from.focus[2] + d[2] * k])
  if (u1 < 1e-9 * Math.max(w0, w1)) {
    const length = Math.abs(Math.log(w1 / w0)) / rho
    return {length, at: t => ({focus: lerpFocus(t), distanceM: w0 * Math.exp(Math.log(w1 / w0) * t)})}
  }
  const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * u1 * u1) / (2 * w0 * r2 * u1)
  const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * u1 * u1) / (2 * w1 * r2 * u1)
  const r0 = -Math.asinh(b0), r1 = -Math.asinh(b1)
  const length = (r1 - r0) / rho
  // cosh(r0)/cosh(ρs + r0) without overflow: exp(|r0| − |x|)·(1 + e^{−2|r0|})/(1 + e^{−2|x|}).
  const coshRatio = (a: number, b: number) => Math.exp(Math.abs(a) - Math.abs(b)) * (1 + Math.exp(-2 * Math.abs(a))) / (1 + Math.exp(-2 * Math.abs(b)))
  return {
    length,
    at(t) {
      const s = Math.min(1, Math.max(0, t)) * length, x = rho * s + r0
      // sinh(ρs)/cosh(x) = (e^{ρs} − e^{−ρs})/(e^{x} + e^{−x}), formed in logs.
      const ps = rho * s
      const u = ps === 0 ? 0 : w0 / r2 * Math.exp(ps - Math.abs(x)) * (1 - Math.exp(-2 * ps)) / (1 + Math.exp(-2 * Math.abs(x)))
      const k = t >= 1 ? 1 : Math.min(1, u / u1)
      return {focus: lerpFocus(k), distanceM: t >= 1 ? w1 : w0 * coshRatio(r0, x)}
    },
  }
}
