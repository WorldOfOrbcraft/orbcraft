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
  /**
   * 0.27.0 (azeroth): where the link goes, in place of `history.replaceState` / `pushState` (and then `push` and `history`
   * are not used): the page's own router, which keeps its other parameters and tells its subscribers. Called with the
   * page's URL as it is at the time of the write (the `location`'s href) with the camera set in it, and nothing else
   * changed; not called when the URL already holds the camera. `camera` is undefined for the switch of a map
   * (`createMapCameraUrl().setMap`), which writes a link with no camera. A router that writes the URL itself is given the new
   * URL as it is:
   *
   * ```ts
   * createCameraUrl({key: 'at', commit: url => replaceRoute(url.pathname + url.search + url.hash)})
   * ```
   */
  commit?(url: URL, camera: Camera | undefined): void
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

const browserTimers: NonNullable<CameraUrlOptions['timers']> = {set: (callback, ms) => setTimeout(callback, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>)}
const pageLocation = (options: CameraUrlOptions) => options.location ?? (typeof location === 'object' ? location : undefined)

/** A write that waits `delayMs` for a newer one (the one debounce of `createCameraUrl` and `createMapCameraUrl`). */
function delayed<T>(options: CameraUrlOptions, write: (item: T) => void) {
  const delay = options.delayMs ?? 400, timers = options.timers ?? browserTimers
  let waiting: {item: T} | undefined, handle: unknown
  const take = () => {
    if (handle !== undefined) timers.clear(handle)
    handle = undefined
    const found = waiting
    waiting = undefined
    return found
  }
  const flush = () => {const found = take(); if (found) write(found.item)}
  return {
    flush,
    cancel() {take()},
    set(item: T) {
      waiting = {item}
      if (handle !== undefined) timers.clear(handle)
      if (delay <= 0) flush()
      else handle = timers.set(flush, delay)
    },
  }
}

/** Puts a URL where options say: their `commit`, else the history (state kept, `push` or not). Nothing where there is none. */
function commitUrl(options: CameraUrlOptions, next: URL, camera?: Camera) {
  if (options.commit) return options.commit(next, camera)
  const past = options.history ?? (typeof history === 'object' ? history : undefined)
  if (!past) return
  if (options.push) past.pushState(past.state, '', next)
  else past.replaceState(past.state, '', next)
}

/**
 * The camera of the page's URL, read and written by `history.replaceState` (the history is not filled; the entry's
 * `state` is kept): the one implementation of the `?view=` that arda, azeroth and others wrote each for itself. It reads
 * and writes its own parameter and nothing else: the URL is read again at each write, so what the page changed in the
 * meantime (another parameter, its path) stays. 0.27.0: a page with a router gives `commit` and the history is not touched.
 *
 * ```ts
 * const url = createCameraUrl({key: 'view', limits: {min: -0.4, max: 6.4}})
 * const view = mountCameraView(host, {camera: url.read() ?? home, url, ...})   // written when the camera comes to rest
 * ```
 */
export function createCameraUrl(options: CameraUrlOptions = {}): CameraUrl {
  const key = options.key ?? 'view'
  const write = delayed<Camera>(options, camera => {
    const here = pageLocation(options)
    if (!here) return
    const text = formatCamera(camera, options), next = new URL(here.href)
    if (next.searchParams.get(key) === text) return
    next.searchParams.set(key, text)
    commitUrl(options, next, camera)
  })
  return {
    read() {const here = pageLocation(options); return here ? cameraFromQuery(new URL(here.href).search, options) : undefined},
    write: write.set, flush: write.flush, cancel: write.cancel,
    href: camera => withCameraQuery(pageLocation(options)?.href ?? '', camera, options).href,
    dispose: write.flush,
  }
}

// 0.27.0 (dune, westeros): a page whose map changes the camera's meaning. The chart is a plane in its own units and the
// sphere is longitude and latitude; one `?view=` could not say which, and a camera read for the other map is wrong, not
// merely far. The link names the map in a parameter of its own and the camera is read with that map's rules:
// `?map=sphere&view=12.5,-3,2` and `?map=chart&view=120,40,1.5`.

/** The maps of a link and the rules of each one's camera (`bounds`, `limits`, `digits`, `clamp`, `bearing`: `CameraQueryOptions`). */
export interface MapCameraUrlOptions<K extends string> extends Omit<CameraUrlOptions, keyof CameraQueryOptions> {
  maps: Readonly<Record<K, CameraQueryOptions>>
  /** The parameter that names the map. Default 'map'. */
  mapKey?: string
  /** The parameter of the camera. Default 'view'. */
  key?: string
  /** The map a link with no map parameter means; it is left out of the link when it is the map. Default the first of `maps`. */
  defaultMap?: K
}

/** A map and, when the link has a valid one, its camera. */
export interface MapCameraLink<K extends string> {
  map: K
  camera?: Camera
}

const mapOf = <K extends string>(options: MapCameraUrlOptions<K>) => ({ids: Object.keys(options.maps) as K[], key: options.key ?? 'view', mapKey: options.mapKey ?? 'map'})
const defaultOf = <K extends string>(options: MapCameraUrlOptions<K>) => options.defaultMap ?? (Object.keys(options.maps)[0] as K)

/**
 * The map and camera of a query string, a URL, a `Location` or `URLSearchParams`: the map the link names (or the default
 * one), and its camera read by that map's rules. A map the link names that is not one of `maps` is the default map with
 * no camera (a camera cannot be read for a map not known). Undefined only where `maps` is empty.
 */
export function mapCameraFromQuery<K extends string>(from: Searchable, options: MapCameraUrlOptions<K>): MapCameraLink<K> | undefined {
  const {ids, key, mapKey} = mapOf(options), params = paramsOf(from), named = params.get(mapKey)
  const fallback = defaultOf(options)
  if (fallback === undefined) return undefined
  if (named === null) return withCamera(fallback)
  if (!(ids as string[]).includes(named)) return {map: fallback}
  return withCamera(named as K)
  function withCamera(map: K): MapCameraLink<K> {
    const camera = parseCamera(params.get(key), options.maps[map])
    return camera ? {map, camera} : {map}
  }
}

/** A copy of a URL with the map and its camera in the query (the map left out when it is the default); the rest as it was. */
export function withMapCameraQuery<K extends string>(url: string | URL, map: K, camera: Camera | undefined, options: MapCameraUrlOptions<K>): URL {
  const next = new URL(url, typeof location === 'object' ? location.href : 'http://localhost/'), {key, mapKey} = mapOf(options)
  if (map === defaultOf(options)) next.searchParams.delete(mapKey)
  else next.searchParams.set(mapKey, map)
  if (camera) next.searchParams.set(key, formatCamera(camera, options.maps[map]))
  else next.searchParams.delete(key)
  return next
}

/** A map and its camera mirrored into the URL (`createMapCameraUrl`). */
export interface MapCameraUrl<K extends string> {
  /** The map and camera of the page's URL now. Read it before the map mounts, to choose the map and its first camera. */
  read(): MapCameraLink<K> | undefined
  /** Writes a map and its camera after `delayMs` (a newer one before then replaces it); nothing is written when the URL already holds both. */
  write(map: K, camera: Camera): void
  /**
   * The map was switched: writes it at once, without a camera (the old map's camera is no camera of the new one; the
   * parameter is dropped), and drops a write that waits for the old map. The new map's camera is written when it settles.
   */
  setMap(map: K): void
  /** The link of `mountCameraView({url})` for one map (call `setMap` before the old map's view is disposed): reads the camera only while the URL names this map, and writes it with the map. */
  forMap(map: K): CameraUrl
  flush(): void
  cancel(): void
  /** The link to a map and camera: the page's URL with them. */
  href(map: K, camera?: Camera): string
  dispose(): void
}

/**
 * The map and the camera of a page with more than one camera model (a chart in plane units and a sphere in degrees)
 * in the page's URL: `read()` gives the map the link names and its camera read by that map's rules (`maps[map]`:
 * bounds, limits and digits of its own), `forMap(map)` is the `url` of the view of that map, and `setMap` writes a switch.
 *
 * ```ts
 * const link = createMapCameraUrl({maps: {chart: {bounds: [0, 0, 1000, 500], limits: {min: 0, max: 5}}, sphere: {limits: {min: 0, max: 8}}}})
 * const first = link.read()                                   // {map: 'sphere', camera: {...}} for ?map=sphere&view=12.5,-3,2
 * const view = mountCameraView(host, {model: models[map], camera: first?.map === map && first.camera || home[map], url: link.forMap(map), ...})
 * onMapChange(next => link.setMap(next))                      // ?map=chart, no view until its camera has settled
 * ```
 */
export function createMapCameraUrl<K extends string>(options: MapCameraUrlOptions<K>): MapCameraUrl<K> {
  const {ids, key, mapKey} = mapOf(options)
  if (ids.length === 0) throw new RangeError('createMapCameraUrl needs at least one map')
  if (options.defaultMap !== undefined && !ids.includes(options.defaultMap)) throw new RangeError(`createMapCameraUrl: the default map ${options.defaultMap} is not one of the maps`)
  const write = delayed<{map: K; camera: Camera}>(options, ({map, camera}) => {
    const here = pageLocation(options)
    if (!here) return
    const next = withMapCameraQuery(here.href, map, camera, options), now = new URL(here.href)
    if (next.searchParams.get(key) === now.searchParams.get(key) && next.searchParams.get(mapKey) === now.searchParams.get(mapKey)) return
    commitUrl(options, next, camera)
  })
  const read = (): MapCameraLink<K> | undefined => {const here = pageLocation(options); return here ? mapCameraFromQuery(new URL(here.href).search, options) : undefined}
  const href = (map: K, camera?: Camera) => withMapCameraQuery(pageLocation(options)?.href ?? '', map, camera, options).href
  return {
    read, href,
    write: (map, camera) => write.set({map, camera}),
    setMap(map) {
      write.cancel()
      const here = pageLocation(options)
      if (!here) return
      const now = new URL(here.href), next = withMapCameraQuery(now, map, undefined, options)
      if (next.href !== now.href) commitUrl(options, next)
    },
    forMap: map => ({
      read: () => {const link = read(); return link?.map === map ? link.camera : undefined},
      write: camera => write.set({map, camera}),
      flush: write.flush, cancel: write.cancel, dispose: write.flush,
      href: camera => href(map, camera),
    }),
    flush: write.flush, cancel: write.cancel, dispose: write.flush,
  }
}
