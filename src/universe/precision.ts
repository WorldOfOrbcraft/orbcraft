// Double-precision positions and single-precision GPUs (0.51, docs/guides/universe.md#精度).
//
// A float32 has a 24-bit significand: at 1 au from the origin its spacing is 16 km, at 1 kpc 2.7×10¹² m. A GPU that
// receives absolute positions therefore cannot place a vertex 1 m below the camera while the Sun sits at the origin.
// Two remedies, both used here:
//
//   floating origin   positions stay float64 on the CPU; each frame the renderer subtracts the eye (or an origin
//                     that follows the eye) in float64 and sends the small difference as float32. Objects carry their
//                     vertices relative to their own centre, so only one offset per object is computed per frame.
//   relative to eye   a float64 position p is sent as two float32 halves, high = fl(p) and low = fl(p − high)
//                     (48 significant bits); the shader forms (high − eyeHigh) + (low − eyeLow). The first
//                     difference is exact when the two highs are within a factor 2 of each other (Sterbenz), so
//                     what is near the eye keeps about 2⁻⁴⁸ of its distance from the origin: 0.5 mm at 1 au.
//                     (Ohlarik 2008, "Precisions, Precisions", AGI blog; Cozzi & Ring 2011, "3D Engine Design for
//                     Virtual Globes", §5.4.)
//
// Neither changes a coordinate: inputs are read, never written.

export type Vec3d = readonly [number, number, number] | Float64Array

const f32 = Math.fround

/** float64 → (high, low) float32 halves with high + low = value to about 2⁻⁴⁸ relative. */
export function splitDouble(value: number): [high: number, low: number] {
  const high = f32(value)
  return [high, f32(value - high)]
}

/**
 * Interleaved xyz float64 positions → two float32 arrays of the same layout (high and low halves), for
 * `relativeToEyeGLSL`. Writes into `high`/`low` when given.
 */
export function encodeHighLow(positions: ArrayLike<number>, high = new Float32Array(positions.length), low = new Float32Array(positions.length)) {
  if (high.length < positions.length || low.length < positions.length) throw new RangeError('Output arrays are shorter than the positions')
  for (let i = 0; i < positions.length; i++) {
    const h = f32(positions[i])
    high[i] = h
    low[i] = positions[i] - h
  }
  return {high, low}
}

/** The eye's halves as six floats `[hx, hy, hz, lx, ly, lz]`, the uniform pair of `relativeToEyeGLSL`. */
export function eyeHighLow(eye: Vec3d, out = new Float32Array(6)) {
  for (let i = 0; i < 3; i++) {
    const h = f32(eye[i])
    out[i] = h
    out[i + 3] = eye[i] - h
  }
  return out
}

/** `p − eye` in float64, rounded once to float32 (the per-object offset of the floating origin). */
export function relativeToEye(position: Vec3d, eye: Vec3d, out = new Float32Array(3)) {
  out[0] = position[0] - eye[0]; out[1] = position[1] - eye[1]; out[2] = position[2] - eye[2]
  return out
}

/**
 * Many positions relative to the eye in one pass: interleaved float64 xyz in, float32 xyz out. The same rounding as
 * `relativeToEye` for each point.
 */
export function relativeToEyeArray(positions: ArrayLike<number>, eye: Vec3d, out = new Float32Array(positions.length)) {
  const ex = eye[0], ey = eye[1], ez = eye[2]
  for (let i = 0; i + 2 < positions.length; i += 3) {
    out[i] = positions[i] - ex; out[i + 1] = positions[i + 1] - ey; out[i + 2] = positions[i + 2] - ez
  }
  return out
}

/**
 * GLSL ES 3.00: `vec3 ocRelativeToEye(vec3 high, vec3 low)` with `uniform vec3 ocEyeHigh, ocEyeLow`. The
 * subtraction is written as two differences added last so that the near-cancelling highs are taken first.
 */
export const relativeToEyeGLSL = `
uniform vec3 ocEyeHigh, ocEyeLow;
vec3 ocRelativeToEye(vec3 high, vec3 low) {
  vec3 h = high - ocEyeHigh;
  vec3 l = low - ocEyeLow;
  return h + l;
}
`

export interface FloatingOriginOptions {
  /** Rebase when the eye is farther than this from the origin, metres (default 10 km). */
  readonly rebaseDistanceM?: number
  /** Start origin (default the coordinate origin). */
  readonly origin?: Vec3d
}

/**
 * An origin that follows the eye in steps. Local coordinates (float32) are `world − origin`; the origin only moves
 * when the eye has gone `rebaseDistanceM` from it, so buffers made relative to it stay valid between rebases. After
 * `update` returns true, rebuild whatever holds local coordinates (or add `shift` to them).
 */
export class FloatingOrigin {
  readonly origin = new Float64Array(3)
  /** The last rebase's move of the origin, metres (`new − old`). */
  readonly shift = new Float64Array(3)
  readonly rebaseDistanceM: number
  /** Rebases so far. */
  rebases = 0

  constructor(options: FloatingOriginOptions = {}) {
    this.rebaseDistanceM = options.rebaseDistanceM ?? 1e4
    if (!(this.rebaseDistanceM > 0)) throw new RangeError('The rebase distance must be positive')
    if (options.origin) this.origin.set(options.origin)
  }

  /** Moves the origin to the eye when it has gone too far; true when it moved. */
  update(eye: Vec3d): boolean {
    const dx = eye[0] - this.origin[0], dy = eye[1] - this.origin[1], dz = eye[2] - this.origin[2]
    if (Math.hypot(dx, dy, dz) <= this.rebaseDistanceM) {this.shift.fill(0); return false}
    this.shift[0] = dx; this.shift[1] = dy; this.shift[2] = dz
    this.origin[0] = eye[0]; this.origin[1] = eye[1]; this.origin[2] = eye[2]
    this.rebases++
    return true
  }

  /** `world − origin` as float32. */
  toLocal(world: Vec3d, out = new Float32Array(3)) {return relativeToEye(world, this.origin, out)}

  /** `origin + local` in float64. */
  toWorld(local: ArrayLike<number>, out = new Float64Array(3)) {
    out[0] = this.origin[0] + local[0]; out[1] = this.origin[1] + local[1]; out[2] = this.origin[2] + local[2]
    return out
  }
}
