// Vertex jitter of the precision strategies (0.51, docs/guides/universe.md#精度测量). The GPU's vertex stage is
// emulated in float32, one rounding per operation as an IEEE GPU does without fused multiply-add, and compared with
// the float64 projection of the same point. The browser measurement (tests/universe/measure-0510.ts) reads the same
// quantity back from real GPUs.
import {UniverseCamera, quatMatrix} from './camera'
import type {Vec3d} from './precision'

/**
 *   absolute          float32 world positions and a float32 model-view translation (what a renderer without any
 *                     remedy does, e.g. three.js with world-space metres)
 *   floating-origin   positions relative to an origin that follows the eye (`FloatingOrigin`), rebased within
 *                     `rebaseDistanceM`
 *   relative-to-eye   high/low halves and the eye's halves subtracted on the GPU (`relativeToEyeGLSL`)
 *   object-offset     vertices relative to the object's centre, the centre − eye offset formed in float64 on the CPU
 */
export type PrecisionStrategy = 'absolute' | 'floating-origin' | 'relative-to-eye' | 'object-offset'

const f = Math.fround

export interface JitterScene {
  readonly camera: UniverseCamera
  readonly width: number
  readonly height: number
  /** Centre of the object the point belongs to (object-offset), float64. */
  readonly objectCentre?: Vec3d
  /** Floating origin (floating-origin), float64. Default: the eye rounded to `rebaseDistanceM` cells. */
  readonly origin?: Vec3d
  readonly rebaseDistanceM?: number
}

/** Screen position (px) of `point` as the float32 pipeline of `strategy` computes it, or undefined behind the eye. */
export function float32Project(point: Vec3d, strategy: PrecisionStrategy, scene: JitterScene): [number, number] | undefined {
  const {camera} = scene, eye = camera.position
  const r = quatMatrix(camera.orientation)
  // World → camera rows (transpose of camera → world), rounded to float32 as uploaded.
  const R = [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]].map(f)
  const row = (i: number, x: number, y: number, z: number) => f(f(f(R[i * 3] * x) + f(R[i * 3 + 1] * y)) + f(R[i * 3 + 2] * z))
  let c: [number, number, number]
  if (strategy === 'absolute' || strategy === 'floating-origin') {
    let o: Vec3d = [0, 0, 0]
    if (strategy === 'floating-origin') {
      const cell = scene.rebaseDistanceM ?? 1e4
      o = scene.origin ?? [Math.round(eye[0] / cell) * cell, Math.round(eye[1] / cell) * cell, Math.round(eye[2] / cell) * cell]
    }
    const v = [f(point[0] - o[0]), f(point[1] - o[1]), f(point[2] - o[2])]
    // Translation −R·(eye − o), formed in float64 on the CPU and uploaded as float32.
    const e = [eye[0] - o[0], eye[1] - o[1], eye[2] - o[2]]
    const t = [0, 1, 2].map(i => f(-(r[i * 3] * e[0] + r[i * 3 + 1] * e[1] + r[i * 3 + 2] * e[2])))
    c = [f(row(0, v[0], v[1], v[2]) + t[0]), f(row(1, v[0], v[1], v[2]) + t[1]), f(row(2, v[0], v[1], v[2]) + t[2])]
  } else if (strategy === 'relative-to-eye') {
    const d = [0, 1, 2].map(i => {
      const ph = f(point[i]), pl = f(point[i] - ph), eh = f(eye[i]), el = f(eye[i] - eh)
      return f(f(ph - eh) + f(pl - el))
    })
    c = [row(0, d[0], d[1], d[2]), row(1, d[0], d[1], d[2]), row(2, d[0], d[1], d[2])]
  } else {
    const centre = scene.objectCentre ?? point
    const local = [0, 1, 2].map(i => f(point[i] - centre[i]))
    const offset = [0, 1, 2].map(i => f(centre[i] - eye[i]))
    const d = [0, 1, 2].map(i => f(local[i] + offset[i]))
    c = [row(0, d[0], d[1], d[2]), row(1, d[0], d[1], d[2]), row(2, d[0], d[1], d[2])]
  }
  if (c[2] >= 0) return undefined
  const t = f(1 / Math.tan(camera.fovY / 2))
  const x = f(f(f(c[0] * f(t / camera.aspect)) / f(-c[2])))
  const y = f(f(c[1] * t) / f(-c[2]))
  return [(x + 1) / 2 * scene.width, (1 - y) / 2 * scene.height]
}

export interface JitterResult {
  readonly strategy: PrecisionStrategy
  /** Largest distance between the float32 and float64 screen positions, px. */
  readonly maxErrorPx: number
  /** RMS of the frame-to-frame change of that error, px: what the eye sees as shaking. */
  readonly jitterPx: number
  readonly samples: number
  /** Samples the float64 projection sees but the float32 one puts behind the eye (counted as an infinite error). */
  readonly lost: number
}

/**
 * Error and jitter of `points` over a camera path: for each eye position the float32 projection is compared with
 * the float64 one. `move(camera, step)` places the camera for each step.
 */
export function measureJitter(strategy: PrecisionStrategy, scene: JitterScene, points: readonly Vec3d[], steps: number,
  move: (camera: UniverseCamera, step: number) => void): JitterResult {
  let maxError = 0, sumSquares = 0, count = 0, samples = 0, lost = 0
  const previous: ([number, number] | undefined)[] = points.map(() => undefined)
  for (let s = 0; s < steps; s++) {
    move(scene.camera, s)
    points.forEach((p, i) => {
      const exact = scene.camera.project(p, scene.width, scene.height)
      const approx = float32Project(p, strategy, scene)
      if (exact && !approx) {lost++; samples++; maxError = Number.POSITIVE_INFINITY}
      if (!exact || !approx) {previous[i] = undefined; return}
      const ex = approx[0] - exact.x, ey = approx[1] - exact.y
      maxError = Math.max(maxError, Math.hypot(ex, ey))
      samples++
      const last = previous[i]
      if (last) {sumSquares += (ex - last[0]) ** 2 + (ey - last[1]) ** 2; count++}
      previous[i] = [ex, ey]
    })
  }
  return {strategy, maxErrorPx: maxError, jitterPx: count ? Math.sqrt(sumSquares / count) : 0, samples, lost}
}
