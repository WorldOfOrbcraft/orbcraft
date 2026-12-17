import * as THREE from 'three'
import type {LonLat} from '../core/types'
import type {PlanetObject} from './PlanetObject'

/** The drawing rectangle in CSS pixels, top-left origin (a sub-view may start at `x`, `y`). */
export interface SurfaceViewport {width: number; height: number; x?: number; y?: number}
/** Height of the point: explicit metres (else the terrain sample) and an unexaggerated lift above it. */
export interface SurfacePointOptions {elevationM?: number; liftM?: number}
export interface SurfaceProjectorOptions {
  /**
   * Decide what the bounding spheres cannot by sampling the elevation model along the sight line (default true).
   * Off, those points are `unknown`.
   */
  relief?: boolean
  /** Most elevation samples per sight line (default 256). */
  maxSamples?: number
}
/**
 * `clear` and `hidden` are proved against the drawn mesh (its bounding radii, see `PlanetObject.surfaceBounds`).
 * `likely-*` are decided against the elevation model sampled along the sight line, which can differ from the
 * mesh between its vertices and by GPU filtering precision. `unknown`: not decided (relief sampling off, the
 * point outside the frustum, or the camera inside the relief shell with sampling off).
 */
export type SurfaceOcclusion = 'clear' | 'hidden' | 'likely-clear' | 'likely-hidden' | 'unknown'
export interface SurfaceScreenPoint {
  /** CSS pixels in the page frame of the viewport (top-left origin, y down). */
  x: number; y: number
  /** 0 at the near plane, 1 at the far plane, whatever the camera's depth convention. */
  depth: number
  /** Planet-local and world positions. */
  local: THREE.Vector3; world: THREE.Vector3
  /** In front of the camera (perspective w > 0; always for orthographic). */
  inFront: boolean
  /** Between the near and far planes. */
  withinDepth: boolean
  /** Inside the viewport rectangle. */
  onScreen: boolean
  /** The sphere normal at the point faces the camera (the near hemisphere); relief may stand out past it. */
  facing: boolean
  occlusion: SurfaceOcclusion
  /** In the frustum and `clear` or `likely-clear`. */
  visible: boolean
}
export interface SurfaceProjector {
  /** A surface point at a longitude and latitude (degrees) on the planet as currently drawn. */
  project(lonLat: LonLat, point?: SurfacePointOptions): SurfaceScreenPoint
  /** A point already in planet-local coordinates (e.g. `PlanetObject.labels`). */
  projectLocal(local: THREE.Vector3): SurfaceScreenPoint
}

const EPS = 1e-9
// Roots of |o + t d|² = r²; NaN when the line misses the sphere.
function roots(o: THREE.Vector3, d: THREE.Vector3, r: number): [number, number] {
  const a = d.lengthSq(), b = o.dot(d), c = o.lengthSq() - r * r, disc = b * b - a * c
  if (!(a > 0) || disc < 0) return [NaN, NaN]
  const s = Math.sqrt(disc)
  return [(-b - s) / a, (-b + s) / a]
}

/**
 * Screen positions of surface points of a `PlanetObject` for one camera and viewport. The planet's
 * `matrixWorld` and the camera's `matrixWorldInverse` and `projectionMatrix` are read once, here: create a
 * projector after `updateMatrixWorld` (or a render) in each frame. Works for perspective and orthographic
 * cameras, WebGL and WebGPU depth ranges, reversed depth, and any planet transform (rotation, scale,
 * non-uniform scale, parents): occlusion is tested in planet-local space, where the planet is a unit body.
 */
export function createSurfaceProjector(planet: PlanetObject, camera: THREE.Camera, viewport: SurfaceViewport, options: SurfaceProjectorOptions = {}): SurfaceProjector {
  const relief = options.relief ?? true, maxSamples = Math.max(2, options.maxSamples ?? 256)
  const toClip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(planet.matrixWorld)
  const fromClip = toClip.clone().invert()
  const reversed = (camera as {reversedDepth?: boolean}).reversedDepth === true
  const webgpu = camera.coordinateSystem === THREE.WebGPUCoordinateSystem
  const nearZ = reversed ? 1 : webgpu ? 0 : -1, farZ = reversed ? 0 : 1
  const bounds = planet.surfaceBounds()
  const vx = viewport.x ?? 0, vy = viewport.y ?? 0
  const cell = bounds.cellDegrees * Math.PI / 180, meshEdge = bounds.meshEdgeDegrees * Math.PI / 180
  const clip = new THREE.Vector4(), origin = new THREE.Vector4(), o = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Vector3()

  function occlusion(local: THREE.Vector3, inFrustum: boolean): SurfaceOcclusion {
    const outside = o.length() >= bounds.outer - EPS
    // Proof of hidden: from outside the relief shell, the sight line enters the ball the mesh encloses.
    if (outside) {
      const [t1] = roots(o, d, bounds.inner)
      if (t1 > EPS && t1 < 1 - 1e-7) return 'hidden'
      // Proof of clear: the sight line before the point never comes inside the outer radius.
      const t = THREE.MathUtils.clamp(-o.dot(d) / d.lengthSq(), 0, 1)
      if (q.copy(o).addScaledVector(d, t).length() >= bounds.outer - EPS) return 'clear'
    }
    if (!relief || !inFrustum) return 'unknown'
    // The sphere mesh is intersected exactly (its triangles, as displaced on the CPU).
    const exact = planet.sightBlocked(o, local)
    if (exact !== undefined) return exact ? 'likely-hidden' : 'likely-clear'
    // Quadtree LOD: sample the bilinear model on the part of the sight line inside the outer ball, skipping
    // the last grid cells before the point, where a sight line grazing its own slope is decided by the chunk.
    const [a, b] = roots(o, d, bounds.outer)
    const start = Math.max(0, Number.isNaN(a) ? 1 : a), end = Math.min(1, Number.isNaN(b) ? 0 : b)
    if (end <= start) return 'likely-clear'
    const span = q.copy(o).addScaledVector(d, start).angleTo(local), skip = 1.5 * cell
    const edge = Math.min(cell > 0 ? cell : Infinity, meshEdge)
    const steps = Math.min(maxSamples, Math.max(2, Math.ceil(span / (edge / 3))))
    for (let i = 0; i <= steps; i++) {
      const t = start + (end - start) * i / steps
      if (t >= 1 - 1e-6) break
      q.copy(o).addScaledVector(d, t)
      if (q.angleTo(local) < skip) continue
      if (q.length() < planet.surfaceRadiusAt(q) - 1e-7) return 'likely-hidden'
    }
    return 'likely-clear'
  }

  function projectLocal(local: THREE.Vector3): SurfaceScreenPoint {
    clip.set(local.x, local.y, local.z, 1).applyMatrix4(toClip)
    const w = clip.w, inFront = w > 0
    const nx = clip.x / w, ny = clip.y / w, nz = clip.z / w
    const withinDepth = inFront && nz >= Math.min(nearZ, farZ) - EPS && nz <= Math.max(nearZ, farZ) + EPS
    const x = vx + (nx + 1) / 2 * viewport.width, y = vy + (1 - ny) / 2 * viewport.height
    const onScreen = inFront && x >= vx && x <= vx + viewport.width && y >= vy && y <= vy + viewport.height
    const depth = (nz - nearZ) / (farZ - nearZ)
    // The sight line starts where this pixel meets the near plane: whatever is nearer is clipped away.
    if (inFront) {
      origin.set(nx, ny, nearZ, 1).applyMatrix4(fromClip)
      o.set(origin.x / origin.w, origin.y / origin.w, origin.z / origin.w)
    } else {
      // Behind a perspective camera: the eye (w = 0 direction of the inverse) still gives the side test.
      origin.set(0, 0, nearZ, 1).applyMatrix4(fromClip)
      o.set(origin.x / origin.w, origin.y / origin.w, origin.z / origin.w)
    }
    d.copy(local).sub(o)
    const facing = local.dot(d) < 0
    const inFrustum = inFront && withinDepth && onScreen
    const state = inFront ? occlusion(local, inFrustum) : 'unknown'
    return {x, y, depth, local: local.clone(), world: local.clone().applyMatrix4(planet.matrixWorld), inFront, withinDepth, onScreen, facing,
      occlusion: state, visible: inFrustum && (state === 'clear' || state === 'likely-clear')}
  }
  const scratch = new THREE.Vector3()
  return {projectLocal, project: (lonLat, point) => projectLocal(planet.surfacePosition(lonLat, point, scratch))}
}

/** One point; for many, create a projector once per frame. */
export function projectSurfacePoint(planet: PlanetObject, camera: THREE.Camera, viewport: SurfaceViewport, lonLat: LonLat, point?: SurfacePointOptions, options?: SurfaceProjectorOptions) {
  return createSurfaceProjector(planet, camera, viewport, options).project(lonLat, point)
}
