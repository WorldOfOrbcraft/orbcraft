import {wrapLongitude} from '../core/angles'
import type {Camera, ZoomLimits} from '../core/types'

// The camera in a URL's query (0.26.0, solar's surface map and the `?view=` every site wrote for itself: arda,
// azeroth, orions-arm, ...): `view=<longitude>,<latitude>,<zoom>[,<bearing>]`, written and read the same way
// everywhere. Plain functions on strings and `URL`s (no React, no DOM), and `createCameraUrl`, which mirrors the camera
// into `history.replaceState` once it has settled. `mountCameraView({url})` and `useCameraView({url})` call it.

export interface CameraQueryOptions {
  /** The query parameter. Default 'view'. */
  key?: string
  /** Decimals of the longitude and latitude (or x and y of a plane frame). Default 2: 0.01°, about a kilometre on the Earth. */
  digits?: number
  /** Decimals of the zoom. Default 2. */
  zoomDigits?: number
  /** Decimals of the bearing, in degrees. Default 1. */
  bearingDigits?: number
  /**
   * The bearing, a fourth number: `'auto'` (default) writes it when the camera has one that is not 0 and reads it when it
   * is there; true always writes it; false never writes it and a link that has one is refused.
   */
  bearing?: boolean | 'auto'
  /**
   * What a camera may hold, `[west, south, east, north]` (the extent of a plane frame, for one). Default
   * `[-180, -90, 180, 90]`: a longitude and a latitude of a sphere.
   */
  bounds?: readonly [number, number, number, number]
  /** The zoom a link may hold. Default: any finite zoom. */
  limits?: ZoomLimits
  /** True to bring a camera past `bounds` or `limits` to the edge; default false: such a link is refused (`parseCamera` gives undefined). */
  clamp?: boolean
}

const WORLD = [-180, -90, 180, 90] as const
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i

/** A number written to `digits` decimals with no trailing zeros ('12.5', '0' for a small negative one). */
function written(value: number, digits: number): string {
  return String(+value.toFixed(Math.max(0, digits)))
}

/** The text of a camera: `longitude,latitude,zoom` and a bearing when it has one (see `CameraQueryOptions.bearing`). */
export function formatCamera(camera: Camera, options: CameraQueryOptions = {}): string {
  const digits = options.digits ?? 2, bearing = options.bearing ?? 'auto'
  const parts = [written(camera.longitude, digits), written(camera.latitude, digits), written(camera.zoom, options.zoomDigits ?? 2)]
  const turned = camera.bearing !== undefined && +camera.bearing.toFixed(options.bearingDigits ?? 1) !== 0
  if (bearing === true || (bearing === 'auto' && turned)) parts.push(written(camera.bearing ?? 0, options.bearingDigits ?? 1))
  return parts.join(',')
}

/**
 * The camera a text holds, or undefined when it is not one: not three numbers (four where a bearing is read), or past
 * `bounds` or `limits` (unless `clamp`). A bearing is brought to −180…180.
 */
export function parseCamera(text: string | null | undefined, options: CameraQueryOptions = {}): Camera | undefined {
  if (!text) return undefined
  const parts = text.split(','), bearing = options.bearing ?? 'auto'
  if (parts.length !== 3 && !(parts.length === 4 && bearing !== false)) return undefined
  const numbers = parts.map(part => NUMBER.test(part.trim()) ? Number(part) : NaN)
  if (!numbers.every(Number.isFinite)) return undefined
  const [west, south, east, north] = options.bounds ?? WORLD, limits = options.limits
  let [longitude, latitude, zoom] = numbers
  if (options.clamp) {
    longitude = Math.max(west, Math.min(east, longitude)); latitude = Math.max(south, Math.min(north, latitude))
    if (limits) zoom = Math.max(limits.min, Math.min(limits.max, zoom))
  } else if (longitude < west || longitude > east || latitude < south || latitude > north || (limits && (zoom < limits.min || zoom > limits.max))) return undefined
  const camera: Camera = {longitude, latitude, zoom}
  if (parts.length === 4) camera.bearing = Math.abs(numbers[3]) <= 180 ? numbers[3] : wrapLongitude(numbers[3], 'east')
  return camera
}

type Searchable = string | URL | URLSearchParams | {search: string} | null | undefined
const paramsOf = (from: Searchable): URLSearchParams => from instanceof URLSearchParams ? from
  : typeof from === 'string' ? new URLSearchParams(from.includes('?') ? from.slice(from.indexOf('?') + 1).split('#')[0] : from)
  : new URLSearchParams(from?.search ?? '')

/** The camera of a query string, a URL, a `Location` or `URLSearchParams` (`?view=...`), or undefined when there is none or it is not valid. */
export function cameraFromQuery(from: Searchable, options: CameraQueryOptions = {}): Camera | undefined {
  return parseCamera(paramsOf(from).get(options.key ?? 'view'), options)
}

/** A copy of a URL (text or `URL`) with the camera in its query; the rest of the URL, and the other parameters, as they were. */
export function withCameraQuery(url: string | URL, camera: Camera, options: CameraQueryOptions = {}): URL {
  const next = new URL(url, typeof location === 'object' ? location.href : 'http://localhost/')
  next.searchParams.set(options.key ?? 'view', formatCamera(camera, options))
  return next
}

export interface CameraUrlOptions extends CameraQueryOptions {
  /** Milliseconds a camera waits before it is written, so that a drag of many frames writes once. Default 400. */
  delayMs?: number
  /** `history.pushState` in place of `replaceState`: a new entry for each write. Default false. */
  push?: boolean
  /** The page's `history` and `location`; default the globals (nothing is read or written where there are none). */
  history?: Pick<History, 'state' | 'replaceState' | 'pushState'>
  location?: Pick<Location, 'href'>
  /** Timers, for a test. Default the globals. */
  timers?: {set(callback: () => void, ms: number): unknown; clear(handle: unknown): void}
}

/** A camera mirrored into the URL (`createCameraUrl`). */
export interface CameraUrl {
  /** The camera in the page's URL now, or undefined. Read it before the map mounts, for its first camera. */
  read(): Camera | undefined
  /** Writes a camera after `delayMs` (a newer one before then replaces it); nothing is written when the URL already holds it. */
  write(camera: Camera): void
  /** Writes the camera waiting now, at once. */
  flush(): void
  /** Drops the camera waiting. */
  cancel(): void
  /** The link to a camera: the page's URL with it. */
  href(camera: Camera): string
  /** Writes what waits, then stops: call it when the map goes. */
  dispose(): void
}

/**
 * The camera of the page's URL, read and written by `history.replaceState` (the history is not filled; the entry's
 * `state` is kept): the one implementation of the `?view=` that arda, azeroth and others wrote each for itself.
 *
 * ```ts
 * const url = createCameraUrl({key: 'view', limits: {min: -0.4, max: 6.4}})
 * const view = mountCameraView(host, {camera: url.read() ?? home, url, ...})   // written when the camera comes to rest
 * ```
 */
export function createCameraUrl(options: CameraUrlOptions = {}): CameraUrl {
  const delay = options.delayMs ?? 400, key = options.key ?? 'view'
  const timers = options.timers ?? {set: (callback, ms) => setTimeout(callback, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>)}
  const place = () => options.location ?? (typeof location === 'object' ? location : undefined)
  const record = () => options.history ?? (typeof history === 'object' ? history : undefined)
  let waiting: Camera | undefined, handle: unknown
  const cancel = () => {if (handle !== undefined) timers.clear(handle); handle = undefined; waiting = undefined}
  function flush() {
    const camera = waiting, here = place(), past = record()
    if (handle !== undefined) timers.clear(handle)
    handle = undefined; waiting = undefined
    if (!camera || !here || !past) return
    const text = formatCamera(camera, options), next = new URL(here.href)
    if (next.searchParams.get(key) === text) return
    next.searchParams.set(key, text)
    if (options.push) past.pushState(past.state, '', next)
    else past.replaceState(past.state, '', next)
  }
  return {
    read() {const here = place(); return here ? cameraFromQuery(new URL(here.href).search, options) : undefined},
    write(camera) {
      waiting = camera
      if (handle !== undefined) timers.clear(handle)
      if (delay <= 0) flush()
      else handle = timers.set(flush, delay)
    },
    flush, cancel,
    href: camera => withCameraQuery(place()?.href ?? '', camera, options).href,
    dispose: flush,
  }
}
