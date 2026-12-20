// Navigation of a globe canvas (2026-12-17, from worldoforbcraft.github.io src/navigation.ts): pointer, touch and wheel
// gestures that turn the camera of a view drawn by `createProjection` in the orthographic, Equal Earth or Mercator
// map, and cast Orbcraft's planet forces (`createForceGesture`). It owns no UI and no rendering: the page keeps the
// view object, calls `step(dt)` once per frame and redraws when `changed()` fires. docs/globe-navigation.md.
//
// The camera is dragged with the grabbed point held under the pointer (closed form for the orthographic and Mercator
// maps, Newton for Equal Earth), with an incremental fallback where the point cannot be held (the pole of a globe,
// the far limb, empty space). Wheel and pinch zoom keep the point under the pointer or the pinch centre. Releasing a
// fast drag coasts; `fly` follows a great circle (a straight line in Mercator), dipping out for long trips.
// Buttons: the left button pans in the `pan` tool and casts in the others; the right and middle buttons always pan;
// two fingers pinch, rotate and zoom whatever the tool.
import {geoEqualEarthRaw, type GeoProjection} from 'd3-geo'
import {DEG, RAD, wrapLongitude, wrapSigned} from '../core/angles'
import {createProjection} from '../core/projection'
import {MERCATOR_LATITUDE_LIMIT} from '../core/projectionRegistry'
import {centralAngle, greatCircleInterpolator} from '../core/sphereMath'
import {DEFAULT_ZOOM_LIMITS, type LonLat} from '../core/types'
import {createGlobeInverse, type GlobeInverse, globeLatitudeLimit, globeScale, inverseMercatorY, mercatorY, POLE_LIMIT} from './globeInverse'
import {createForceGesture, type ForceGestureEvent, type ForceGestureMode} from '../simulation/forceGesture'
import type {PlanetForceKind} from '../simulation/planetForces'

export type {ForceGestureEvent, PlanetForceKind}
export {createGlobeInverse, globeLatitudeLimit, globeScale, POLE_LIMIT}
export type {GlobeInverse, GlobeInverseProjection, GlobeInverseRegion, GlobeInverseSink, GlobeInverseView} from './globeInverse'
/** The maps this navigation knows: the rotating globe, the rotating Equal Earth and the Mercator band. */
export type GlobeNavigationProjection = 'orthographic' | 'equal-earth' | 'mercator'
/** `pan` drags with the left button; `auto` recognizes the force from the stroke; a force kind casts that force. */
export type GlobeNavigationTool = 'pan' | 'auto' | PlanetForceKind

/** What the navigation reads and writes of a view: an application's view may hold more. */
export interface GlobeNavigationView {
  /** Viewport in CSS pixels. */
  width: number
  height: number
  longitude: number
  latitude: number
  /** Orbcraft zoom: the world is 256 · 2^zoom CSS pixels wide. */
  zoom: number
  projection: GlobeNavigationProjection
}
export type GlobeNavigationGeometry = Readonly<GlobeNavigationView>

export interface GlobeNavigationHooks<V extends GlobeNavigationView = GlobeNavigationView> {
  /** The persistent, writable view: navigation writes longitude, latitude and zoom, and reads the rest. */
  view: () => V
  /** Called once after every change of the camera. */
  changed: () => void
  tool: () => GlobeNavigationTool
  /** Strength of cast events, 1 an ordinary gesture. */
  strength: () => number
  /** Footprint radius of cast events, great-circle degrees. */
  radius: () => number
  /** The surface point under a mouse or pen, or null off the globe, and the pointer in CSS pixels of the view. */
  hover: (lonLat: [number, number] | null, point: [number, number]) => void
  /** A left click or touch tap that was not a drag, in the pan tool. */
  tap: (lonLat: [number, number], point: [number, number]) => void
  cast: (event: ForceGestureEvent) => void
  /** True while a gesture is held, or a fling, flight or zoom glide is running; false once everything has settled. */
  interacting: (busy: boolean) => void
}

export interface GlobeNavigation {
  /** Multiplies the world scale (2 is one zoom level in) about the centre of the view, gliding. */
  zoom(factor: number): void
  /** Flies to a position (and an Orbcraft zoom, the current one when omitted). */
  fly(lon: number, lat: number, zoom?: number): void
  /** Advances glides by `dt` seconds; true while one is still running. Call once per frame. */
  step(dt: number): boolean
  /**
   * Abandons the force stroke being drawn, if any, without emitting its pending events (events already cast stay
   * cast); the pointer then does nothing until it is lifted. For a host whose tool key is released mid-stroke. True
   * when a stroke was abandoned.
   */
  cancel(): boolean
  /** Stop camera flights, zoom easing and inertial panning before replacing view coordinates. */
  stop(): void
  dispose(): void
}

export const ZOOM_MIN = DEFAULT_ZOOM_LIMITS.min
export const ZOOM_MAX = DEFAULT_ZOOM_LIMITS.max

type Projection = GlobeNavigationProjection

const clamp = (x: number, lo: number, hi: number) => x < lo ? lo : x > hi ? hi : x
const clampZoom = (z: number) => clamp(z, ZOOM_MIN, ZOOM_MAX)
const latLimit = globeLatitudeLimit
const ease = (s: number) => s < .5 ? 4 * s * s * s : 1 - (-2 * s + 2) ** 3 / 2
const HALF_PI = Math.PI / 2

// ── the maps, as createProjection draws them ───────────────────────────────────────────────────────────────────────
// Scale and inverse come from globeInverse.ts (shared with CPU rasters); the forward maps are d3's raw projections.
/** Pixels per radian (orthographic), per unit of the raw projection (Equal Earth) or per radian of longitude (Mercator). */
const mapScale = globeScale

/** The point in the camera's frame: east, north and toward the viewer, for a camera that keeps north up. */
function cameraFrame(lon: number, lat: number, glon: number, glat: number): [number, number, number] {
  const l = lon * RAD, p = lat * RAD, gl = glon * RAD, gp = glat * RAD
  const cp = Math.cos(gp), gx = cp * Math.cos(gl), gy = cp * Math.sin(gl), gz = Math.sin(gp)
  const sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cpp = Math.cos(p)
  return [-gx * sl + gy * cl, -gx * sp * cl - gy * sp * sl + gz * cpp, gx * cpp * cl + gy * cpp * sl + gz * sp]
}

/** Where the map puts a position, in CSS pixels of the view; the same as the d3 projection of `createProjection`. */
export function screenPoint(view: GlobeNavigationGeometry, lon: number, lat: number): {x: number, y: number, visible: boolean} {
  const k = mapScale(view.projection, view.zoom), cx = view.width / 2, cy = view.height / 2
  const camLat = clamp(view.latitude, -latLimit(view.projection), latLimit(view.projection))
  if (view.projection === 'mercator') {
    const dl = wrapSigned(lon - view.longitude) * RAD
    const phi = clamp(lat, -MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT) * RAD
    return {x: cx + k * dl, y: cy - k * (mercatorY(phi) - mercatorY(camLat * RAD)), visible: Math.abs(lat) <= MERCATOR_LATITUDE_LIMIT}
  }
  const [e, n, c] = cameraFrame(view.longitude, camLat, lon, lat)
  if (view.projection === 'orthographic') return {x: cx + k * e, y: cy - k * n, visible: c >= 0}
  const [rx, ry] = geoEqualEarthRaw(Math.atan2(e, c), Math.asin(clamp(n, -1, 1)))
  return {x: cx + k * rx, y: cy - k * ry, visible: true}
}

/**
 * The d3 projection of the view (`createProjection` with the view as camera and viewport: rotation, scale, precision
 * and clip extent), with the camera latitude held as the navigation holds it; for vectors and effects.
 */
export function projectionFor(view: GlobeNavigationGeometry): GeoProjection {
  const limit = latLimit(view.projection)
  return createProjection(view.projection, {longitude: view.longitude, latitude: clamp(view.latitude, -limit, limit), zoom: view.zoom}, view)
}

// 0.45: made on the first call, so that a bundle that imports a constant or a type of this entry carries no inverse.
let pointInverse: GlobeInverse | undefined, pointOut: Float64Array | undefined

/** The position under a pixel of the view, or null off the globe, outside the world or past the Mercator limit. */
export function unprojectPoint(view: GlobeNavigationGeometry, px: number, py: number): LonLat | null {
  if (!(Number.isFinite(px) && Number.isFinite(py))) return null
  if (px < 0 || py < 0 || px > view.width || py > view.height) return null
  const inverse = pointInverse ??= createGlobeInverse(), out = pointOut ??= new Float64Array(2)
  if (!inverse.setView(view) || !inverse.position(px, py, out)) return null
  return [out[0], out[1]]
}

// ── holding a point under the pointer ──────────────────────────────────────────────────────────────────────────────
function normalizedCamera(projection: Projection, lon: number, lat: number): LonLat {
  const limit = latLimit(projection)
  return [wrapLongitude(lon), clamp(lat, -limit, limit)]
}

function anchorMercator(view: GlobeNavigationGeometry, grab: LonLat, px: number, py: number): LonLat {
  const k = mapScale('mercator', view.zoom)
  const lon = grab[0] - (px - view.width / 2) / k * DEG
  const gp = clamp(grab[1], -MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT) * RAD
  const lat = inverseMercatorY(mercatorY(gp) - (view.height / 2 - py) / k) * DEG
  return normalizedCamera('mercator', lon, lat)
}

/** The camera that puts `grab` at the pixel, exactly where one exists; else the nearest to the current camera. */
function anchorOrthographic(view: GlobeNavigationGeometry, grab: LonLat, px: number, py: number): LonLat | null {
  const k = mapScale('orthographic', view.zoom)
  let X = (px - view.width / 2) / k, Y = (view.height / 2 - py) / k
  const r = Math.hypot(X, Y)
  if (r > .9995) { X *= .9995 / r; Y *= .9995 / r }
  const p = grab[1] * RAD, gl = grab[0] * RAD
  const gx = Math.cos(p) * Math.cos(gl), gy = Math.cos(p) * Math.sin(gl), gz = Math.sin(p)
  const gh = Math.hypot(gx, gy), gamma = Math.atan2(gy, gx)
  const a = gh < 1e-12 ? 0 : Math.asin(clamp(X / gh, -1, 1))
  const current: LonLat = [view.longitude, view.latitude]
  let best: LonLat | undefined, bestCost = Infinity
  for (const lambda of [gamma - a, gamma - Math.PI + a]) {
    const P = gh * Math.cos(gamma - lambda), B = Math.hypot(gz, P)
    if (B < 1e-12) continue
    const delta = Math.atan2(P, gz), acos = Math.acos(clamp(Y / B, -1, 1))
    for (const raw of [acos - delta, -acos - delta]) {
      const phi = ((raw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
      if (Math.abs(phi) > HALF_PI + 1e-9) continue
      if (Math.cos(phi) * P + gz * Math.sin(phi) < -1e-9) continue
      const candidate: LonLat = [lambda * DEG, phi * DEG]
      const cost = centralAngle(current, candidate)
      if (cost < bestCost) { bestCost = cost; best = candidate }
    }
  }
  return best ? normalizedCamera('orthographic', best[0], best[1]) : null
}

/** Newton from the current camera, with a halving line search; null when it does not settle within half a pixel. */
function anchorEqualEarth(view: GlobeNavigationGeometry, grab: LonLat, px: number, py: number): LonLat | null {
  const k = mapScale('equal-earth', view.zoom), cx = view.width / 2, cy = view.height / 2
  const residual = (lon: number, lat: number): [number, number] => {
    const [e, n, c] = cameraFrame(lon * DEG, lat * DEG, grab[0], grab[1])
    const [rx, ry] = geoEqualEarthRaw(Math.atan2(e, c), Math.asin(clamp(n, -1, 1)))
    return [cx + k * rx - px, cy - k * ry - py]
  }
  let lon = view.longitude * RAD, lat = clamp(view.latitude, -POLE_LIMIT, POLE_LIMIT) * RAD
  let [fx, fy] = residual(lon, lat), error = Math.hypot(fx, fy)
  const h = 1e-6
  for (let i = 0; i < 24 && error > .05; i++) {
    const [ax, ay] = residual(lon + h, lat), [bx, by] = residual(lon - h, lat)
    const [cx2, cy2] = residual(lon, lat + h), [dx, dy] = residual(lon, lat - h)
    const j11 = (ax - bx) / (2 * h), j21 = (ay - by) / (2 * h), j12 = (cx2 - dx) / (2 * h), j22 = (cy2 - dy) / (2 * h)
    const det = j11 * j22 - j12 * j21
    if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null
    let dLon = -(j22 * fx - j12 * fy) / det, dLat = -(-j21 * fx + j11 * fy) / det
    const size = Math.hypot(dLon, dLat)
    if (size > .5) { dLon *= .5 / size; dLat *= .5 / size }
    let accepted = false
    for (let scale = 1, tries = 0; tries < 6; tries++, scale /= 2) {
      const nl = lon + dLon * scale, np = clamp(lat + dLat * scale, -POLE_LIMIT * RAD, POLE_LIMIT * RAD)
      const [nx, ny] = residual(nl, np), e = Math.hypot(nx, ny)
      if (e < error) { lon = nl; lat = np; fx = nx; fy = ny; error = e; accepted = true; break }
    }
    if (!accepted) break
  }
  return error <= .5 ? normalizedCamera('equal-earth', lon * DEG, lat * DEG) : null
}

/** The camera that holds `grab` under the pixel, or null where it cannot be held. */
export function anchorCamera(view: GlobeNavigationGeometry, grab: readonly number[], px: number, py: number): LonLat | null {
  if (!(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(grab[0]) && Number.isFinite(grab[1]))) return null
  const point: LonLat = [grab[0], grab[1]]
  if (view.projection === 'mercator') return anchorMercator(view, point, px, py)
  const camera = view.projection === 'orthographic' ? anchorOrthographic(view, point, px, py) : anchorEqualEarth(view, point, px, py)
  if (!camera) return null
  // Grabbed near a pole the constraint cannot be met; only accept a camera that holds the point or moves toward it.
  const reached = screenPoint({...view, longitude: camera[0], latitude: camera[1]}, point[0], point[1])
  const before = screenPoint(view, point[0], point[1])
  const miss = Math.hypot(reached.x - px, reached.y - py), start = Math.hypot(before.x - px, before.y - py)
  return reached.visible && Number.isFinite(miss) && (miss <= 1 || miss < start) ? camera : null
}

/** Moves the camera by a pointer displacement (CSS pixels) where no point can be held. */
function nudge(view: GlobeNavigationGeometry, dx: number, dy: number): LonLat {
  const k = mapScale(view.projection, view.zoom), phi = view.latitude * RAD
  if (view.projection === 'mercator') {
    const lat = inverseMercatorY(mercatorY(clamp(view.latitude, -MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT) * RAD) + dy / k) * DEG
    return normalizedCamera('mercator', view.longitude - dx / k * DEG, lat)
  }
  const along = Math.max(.05, Math.cos(phi))
  return normalizedCamera(view.projection, view.longitude - dx / (k * along) * DEG, view.latitude + dy / k * DEG)
}

// ── the navigation ─────────────────────────────────────────────────────────────────────────────────────────────────
const MOUSE_SLOP = 4, TOUCH_SLOP = 9, TAP_MS = 800
const INERTIA_TAU = .45, INERTIA_MIN_PX = 12, INERTIA_START_PX = 60, INERTIA_MAX_PX = 3200
const ZOOM_RATE = 16

interface Sample {t: number, lon: number, lat: number}
interface Pan {
  kind: 'pan', id: number, button: number, touch: boolean, grab: LonLat | null
  startX: number, startY: number, startT: number, lastX: number, lastY: number
  /** Whether a click may still become a tap, and whether the pointer has moved past the slop. */
  tappable: boolean, moved: boolean
  unwrapped: number, samples: Sample[]
}
interface Cast {kind: 'cast', id: number, gesture: ReturnType<typeof createForceGesture>}
interface Pinch {
  kind: 'pinch', ids: [number, number], zoom0: number, dist0: number, grab: LonLat | null, lastX: number, lastY: number
}
type Mode = Pan | Cast | Pinch

interface Fly {to: LonLat, z0: number, z1: number, t: number, duration: number, peak: number, path: (s: number) => LonLat}
interface ZoomGlide {target: number, anchor?: {ll: LonLat, x: number, y: number}}

/** Pointer, touch and wheel navigation of a globe view drawn on `element` (a canvas, or any element over it). */
export function createGlobeNavigation<V extends GlobeNavigationView>(element: HTMLElement, hooks: GlobeNavigationHooks<V>): GlobeNavigation {
  let disposed = false, busy = false
  let mode: Mode | undefined
  let fly: Fly | undefined, glide: ZoomGlide | undefined, inertia: {lon: number, lat: number} | undefined
  const pointers = new Map<number, {x: number, y: number}>()
  const priorTouchAction = element.style.touchAction
  element.style.touchAction = 'none'

  const view = () => hooks.view()
  const motion = () => Boolean(fly || glide || inertia)
  function refreshBusy() {
    const now = mode !== undefined || motion()
    if (now !== busy) { busy = now; hooks.interacting(now) }
  }
  function stopMotion() { fly = glide = inertia = undefined }

  function local(e: {clientX: number, clientY: number}, v: V): LonLat {
    const rect = element.getBoundingClientRect()
    const sx = rect.width > 0 ? v.width / rect.width : 1, sy = rect.height > 0 ? v.height / rect.height : 1
    return [(e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy]
  }
  function pick(v: V, x: number, y: number): LonLat | null {
    if (!(v.width > 0 && v.height > 0)) return null
    const hit = unprojectPoint(v, x, y)
    return hit && Number.isFinite(hit[0]) && Number.isFinite(hit[1]) ? hit : null
  }
  /** Writes the camera; true when it moved. */
  function place(v: V, lon: number, lat: number, zoom = v.zoom): boolean {
    const [l, p] = normalizedCamera(v.projection, lon, lat), z = clampZoom(zoom)
    if (!(Number.isFinite(l) && Number.isFinite(p) && Number.isFinite(z))) return false
    const moved = l !== v.longitude || p !== v.latitude || z !== v.zoom
    v.longitude = l; v.latitude = p; v.zoom = z
    return moved
  }
  /** Zooms to `zoom`, then holds `ll` under the pixel where possible, else keeps the centre. */
  function zoomAbout(v: V, zoom: number, anchor?: {ll: LonLat, x: number, y: number}): boolean {
    const z = clampZoom(zoom)
    if (!anchor) return place(v, v.longitude, v.latitude, z)
    const camera = anchorCamera({...v, zoom: z}, anchor.ll, anchor.x, anchor.y)
    return camera ? place(v, camera[0], camera[1], z) : place(v, v.longitude, v.latitude, z)
  }
  function emit(events: readonly ForceGestureEvent[]) { for (const event of events) hooks.cast(event) }

  function newGesture() {
    const radius = hooks.radius(), strength = hooks.strength()
    const tool = hooks.tool()
    return createForceGesture({
      mode: (tool === 'pan' ? 'auto' : tool) as ForceGestureMode,
      radiusDeg: Number.isFinite(radius) && radius > 0 ? Math.min(180, radius) : 5,
      strength: Number.isFinite(strength) && strength >= 0 ? strength : 1,
    })
  }

  function startPan(id: number, button: number, touch: boolean, x: number, y: number, t: number, tappable: boolean) {
    const v = view()
    mode = {
      kind: 'pan', id, button, touch, grab: pick(v, x, y), startX: x, startY: y, startT: t, lastX: x, lastY: y,
      tappable, moved: !tappable, unwrapped: v.longitude, samples: [{t, lon: v.longitude, lat: v.latitude}],
    }
  }
  function movePan(m: Pan, x: number, y: number, t: number) {
    const v = view()
    if (!m.moved) {
      if (Math.hypot(x - m.startX, y - m.startY) < (m.touch ? TOUCH_SLOP : MOUSE_SLOP)) return
      m.moved = true
    }
    const camera = (m.grab && anchorCamera(v, m.grab, x, y)) ?? nudge(v, x - m.lastX, y - m.lastY)
    m.lastX = x; m.lastY = y
    const before = v.longitude
    if (place(v, camera[0], camera[1])) {
      m.unwrapped += wrapSigned(v.longitude - before)
      m.samples.push({t, lon: m.unwrapped, lat: v.latitude})
      while (m.samples.length > 2 && t - m.samples[0].t > 150) m.samples.shift()
      hooks.changed()
    }
  }
  /** The coasting velocity of the last 100 ms of a drag, degrees per second, or undefined when it paused or crawls. */
  function fling(m: Pan, t: number): {lon: number, lat: number} | undefined {
    const last = m.samples[m.samples.length - 1]
    if (!last || t - last.t > 90) return undefined
    const first = m.samples.find(s => last.t - s.t <= 100)!
    const dt = (last.t - first.t) / 1000
    if (!(dt >= .012)) return undefined
    const v = view()
    let vLon = (last.lon - first.lon) / dt, vLat = (last.lat - first.lat) / dt
    const speed = pixelSpeed(v, vLon, vLat)
    if (!(speed >= INERTIA_START_PX)) return undefined
    if (speed > INERTIA_MAX_PX) { vLon *= INERTIA_MAX_PX / speed; vLat *= INERTIA_MAX_PX / speed }
    return {lon: vLon, lat: vLat}
  }
  function pixelSpeed(v: GlobeNavigationGeometry, vLon: number, vLat: number): number {
    const k = mapScale(v.projection, v.zoom), along = Math.max(.05, Math.cos(v.latitude * RAD))
    return v.projection === 'mercator' ? k * Math.hypot(vLon * RAD, vLat * RAD / along) : k * Math.hypot(vLon * RAD * along, vLat * RAD)
  }

  function startPinch(a: number, b: number) {
    const v = view(), pa = pointers.get(a)!, pb = pointers.get(b)!
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2
    mode = {kind: 'pinch', ids: [a, b], zoom0: v.zoom, dist0: Math.max(10, Math.hypot(pa.x - pb.x, pa.y - pb.y)), grab: pick(v, mx, my), lastX: mx, lastY: my}
  }
  function movePinch(m: Pinch) {
    const pa = pointers.get(m.ids[0]), pb = pointers.get(m.ids[1])
    if (!pa || !pb) return
    const v = view(), mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2
    const zoom = clampZoom(m.zoom0 + Math.log2(Math.max(10, Math.hypot(pa.x - pb.x, pa.y - pb.y)) / m.dist0))
    const camera = m.grab ? anchorCamera({...v, zoom}, m.grab, mx, my) : null
    const [lon, lat] = camera ?? nudge({...v, zoom}, mx - m.lastX, my - m.lastY)
    m.lastX = mx; m.lastY = my
    if (place(v, lon, lat, zoom)) hooks.changed()
  }

  /** Ends the current gesture without effect; with `keep`, a pointer that remains goes on panning. */
  function dropMode(keepPointer?: number, t = 0) {
    const m = mode
    if (m?.kind === 'cast') m.gesture.cancel()
    mode = undefined
    const rest = keepPointer === undefined ? undefined : pointers.get(keepPointer)
    if (rest && keepPointer !== undefined) startPan(keepPointer, 0, true, rest.x, rest.y, t, false)
  }

  function onDown(e: PointerEvent) {
    if (disposed) return
    if (e.pointerType === 'mouse' && e.button > 2) return
    const v = view()
    if (e.button === 1) e.preventDefault()
    if (pointers.has(e.pointerId)) { dropMode(); pointers.delete(e.pointerId) }
    if (pointers.size >= 2) return
    const [x, y] = local(e, v)
    stopMotion()
    pointers.set(e.pointerId, {x, y})
    try { element.setPointerCapture(e.pointerId) } catch { /* A synthetic or already released pointer. */ }
    if (pointers.size === 2) {
      const [a, b] = [...pointers.keys()]
      dropMode()
      startPinch(a, b)
    } else {
      const tool = hooks.tool(), left = e.button === 0
      if (left && tool !== 'pan') {
        const ll = pick(v, x, y)
        if (ll) {
          const gesture = newGesture()
          mode = {kind: 'cast', id: e.pointerId, gesture}
          emit(gesture.start({x, y, lon: ll[0], lat: ll[1], t: e.timeStamp}))
        } else mode = undefined
      } else startPan(e.pointerId, e.button, e.pointerType !== 'mouse', x, y, e.timeStamp, left && tool === 'pan')
    }
    refreshBusy()
  }

  function onMove(e: PointerEvent) {
    if (disposed) return
    const v = view(), [x, y] = local(e, v)
    const known = pointers.get(e.pointerId)
    if (!known) {
      if (e.pointerType !== 'touch') hooks.hover(pick(v, x, y), [x, y])
      return
    }
    known.x = x; known.y = y
    const m = mode
    if (!m) return
    if (m.kind === 'pinch') { if (m.ids.includes(e.pointerId)) movePinch(m); return }
    if (m.id !== e.pointerId) return
    if (m.kind === 'pan') {
      movePan(m, x, y, e.timeStamp)
      if (e.pointerType !== 'touch') hooks.hover(m.moved ? m.grab : pick(view(), x, y), [x, y])
      return
    }
    // Cast: every coalesced sample follows the bends of the stroke.
    const samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const list = samples.length ? samples : [e]
    for (const s of list) {
      const [sx, sy] = local(s, v), ll = pick(v, sx, sy)
      if (ll) emit(m.gesture.move({x: sx, y: sy, lon: ll[0], lat: ll[1], t: s.timeStamp || e.timeStamp}))
    }
    if (e.pointerType !== 'touch') hooks.hover(pick(v, x, y), [x, y])
  }

  function release(e: PointerEvent) {
    try { if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId) } catch { /* Already gone. */ }
  }

  function onUp(e: PointerEvent) {
    if (disposed || !pointers.has(e.pointerId)) return
    const v = view(), [x, y] = local(e, v)
    const m = mode
    pointers.delete(e.pointerId)
    release(e)
    mode = undefined
    if (m?.kind === 'pinch') {
      const [rest] = [...pointers.keys()]
      if (rest !== undefined) dropMode(rest, e.timeStamp)
    } else if (m?.kind === 'cast' && m.id === e.pointerId) {
      const ll = pick(v, x, y)
      emit(m.gesture.end(ll ? {x, y, lon: ll[0], lat: ll[1], t: e.timeStamp} : undefined))
    } else if (m?.kind === 'pan' && m.id === e.pointerId) {
      if (m.moved) {
        const velocity = fling(m, e.timeStamp)
        if (velocity) inertia = velocity
      } else if (m.tappable && e.timeStamp - m.startT <= TAP_MS && m.grab) {
        hooks.tap([m.grab[0], m.grab[1]], [m.startX, m.startY])
      }
    }
    if (e.pointerType !== 'mouse') hooks.hover(null, [x, y])
    refreshBusy()
  }

  function onCancel(e: PointerEvent) {
    if (disposed || !pointers.has(e.pointerId)) return
    pointers.delete(e.pointerId)
    release(e)
    const rest = mode?.kind === 'pinch' ? [...pointers.keys()][0] : undefined
    dropMode(rest, e.timeStamp)
    if (e.pointerType !== 'mouse') hooks.hover(null, [e.clientX, e.clientY])
    refreshBusy()
  }

  function onLeave(e: PointerEvent) {
    if (disposed || e.pointerType === 'touch' || pointers.has(e.pointerId)) return
    const v = view(), [x, y] = local(e, v)
    hooks.hover(null, [x, y])
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault()
    if (disposed) return
    const v = view()
    let dy = e.deltaY
    if (e.deltaMode === 1) dy *= 16
    else if (e.deltaMode === 2) dy *= v.height || 600
    if (!dy || !Number.isFinite(dy)) return
    const step = clamp(-dy * (e.ctrlKey ? .011 : .0028), -1.5, 1.5)
    const [x, y] = local(e, v), ll = pick(v, x, y)
    fly = undefined; inertia = undefined
    glide = {target: clampZoom((glide?.target ?? v.zoom) + step), anchor: ll ? {ll, x, y} : undefined}
    refreshBusy()
  }

  const block = (e: Event) => e.preventDefault()
  const auxiliary = (e: MouseEvent) => { if (e.button === 1) e.preventDefault() }
  const listeners: Array<[string, (e: never) => void, AddEventListenerOptions?]> = [
    ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onCancel],
    ['pointerleave', onLeave], ['lostpointercapture', onCancel], ['wheel', onWheel, {passive: false}],
    ['contextmenu', block], ['mousedown', auxiliary], ['auxclick', auxiliary],
  ]
  for (const [type, fn, options] of listeners) element.addEventListener(type, fn as EventListener, options)

  function beginFly(lon: number, lat: number, zoom?: number) {
    const v = view()
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return
    const [tl, tp] = normalizedCamera(v.projection, lon, lat)
    const z1 = clampZoom(zoom !== undefined && Number.isFinite(zoom) ? zoom : v.zoom), z0 = clampZoom(v.zoom)
    const from: LonLat = [v.longitude, clamp(v.latitude, -latLimit(v.projection), latLimit(v.projection))], to: LonLat = [tl, tp]
    stopMotion()
    const angle = centralAngle(from, to)
    if (angle < 1e-7 && Math.abs(z1 - z0) < 1e-6) {
      if (place(v, tl, tp, z1)) hooks.changed()
      refreshBusy()
      return
    }
    // Both ends stay in view: zoom out until the arc spans about 80 % of the short side, but never zoom in for it,
    // and not at all where the arc already fits at the lower of the two zooms.
    const side = Math.max(1, Math.min(v.width, v.height)), lowest = Math.min(z0, z1)
    const span = 2 * mapScale(v.projection, lowest) * Math.sin(Math.min(HALF_PI, angle / 2))
    const along = v.projection === 'orthographic' ? Math.PI : 2 * Math.PI
    const zFit = Math.log2(.8 * side / (2 * Math.sin(Math.min(HALF_PI, Math.max(angle, 1e-3) / 2))) * along / 256)
    const peak = span <= .8 * side ? lowest : Math.min(lowest, Math.max(ZOOM_MIN, zFit))
    // Antipodal ends go by way of the pole from low latitudes, by way of the equator from high ones.
    const path = v.projection === 'mercator'
      ? (s: number): LonLat => [from[0] + wrapSigned(to[0] - from[0]) * s, from[1] + (to[1] - from[1]) * s]
      : greatCircleInterpolator(from, to, Math.abs(from[1]) < 45 ? [0, 90] : [0, 0])
    const dip = lowest - peak
    fly = {
      to, z0, z1, t: 0, peak, path,
      duration: clamp(.55 + .85 * Math.sqrt(angle / Math.PI) + .2 * dip + .12 * Math.abs(z1 - z0), .5, 2.6),
    }
    refreshBusy()
  }

  function stepFly(v: V, f: Fly, dt: number): boolean {
    f.t = Math.min(1, f.t + dt / f.duration)
    const s = ease(f.t), w = Math.sin(Math.PI * f.t) ** 2, base = f.z0 + (f.z1 - f.z0) * s
    const done = f.t >= 1
    let ll = done ? f.to : f.path(s)
    if (!(Number.isFinite(ll[0]) && Number.isFinite(ll[1]))) ll = f.to
    const zoom = done ? f.z1 : f.peak < Math.min(f.z0, f.z1) ? base * (1 - w) + f.peak * w : base
    if (done) fly = undefined
    return place(v, ll[0], ll[1], zoom)
  }

  function step(dt: number): boolean {
    if (disposed) return false
    const v = view()
    let moved = false
    if (Number.isFinite(dt) && dt > 0) {
      dt = Math.min(dt, .1)
      // A projection switch can leave the camera outside the new map's latitude range.
      const [l, p] = normalizedCamera(v.projection, v.longitude, v.latitude)
      if (l !== v.longitude || p !== v.latitude) { v.longitude = l; v.latitude = p; moved = true }
      if (fly) {
        moved = stepFly(v, fly, dt) || moved
      } else {
        if (glide) {
          const g = glide
          const remaining = g.target - v.zoom
          const z = Math.abs(remaining) < .002 ? g.target : v.zoom + remaining * (1 - Math.exp(-ZOOM_RATE * dt))
          if (zoomAbout(v, z, g.anchor)) moved = true
          if (z === g.target) glide = undefined
        }
        if (inertia) {
          const i = inertia, decay = Math.exp(-dt / INERTIA_TAU)
          i.lon *= decay; i.lat *= decay
          const limit = latLimit(v.projection)
          if (place(v, v.longitude + i.lon * dt, v.latitude + i.lat * dt)) moved = true
          if (Math.abs(v.latitude) >= limit) i.lat = 0
          if (pixelSpeed(v, i.lon, i.lat) < INERTIA_MIN_PX) inertia = undefined
        }
      }
    }
    if (moved) hooks.changed()
    refreshBusy()
    return motion()
  }

  return {
    zoom(factor) {
      if (disposed || !(factor > 0) || !Number.isFinite(factor)) return
      const v = view()
      fly = undefined; inertia = undefined
      glide = {target: clampZoom((glide?.target ?? v.zoom) + Math.log2(factor))}
      refreshBusy()
    },
    fly(lon, lat, zoom) { if (!disposed) beginFly(lon, lat, zoom) },
    step,
    stop() {
      if (!disposed) { stopMotion(); refreshBusy() }
    },
    cancel() {
      if (disposed || mode?.kind !== 'cast') return false
      mode.gesture.cancel()
      mode = undefined
      refreshBusy()
      return true
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (mode?.kind === 'cast') mode.gesture.cancel()
      for (const id of pointers.keys()) {
        try { if (element.hasPointerCapture(id)) element.releasePointerCapture(id) } catch { /* Already gone. */ }
      }
      pointers.clear()
      mode = undefined
      stopMotion()
      for (const [type, fn] of listeners) element.removeEventListener(type, fn as EventListener)
      element.style.touchAction = priorTouchAction
      if (busy) { busy = false; hooks.interacting(false) }
    },
  }
}
