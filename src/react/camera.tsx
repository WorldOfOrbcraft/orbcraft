import {useEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode} from 'react'
import type {CameraModel} from '../view/planeCamera'
import type {Camera} from '../core/types'
import type {CameraTransition} from '../view/controller'
import {mountCameraView, type CameraViewFrame, type CameraViewOptions} from '../view/interact'
import {createCameraUrl, createMapCameraUrl, type CameraUrl, type CameraUrlOptions, type MapCameraUrl, type MapCameraUrlOptions} from '../view/cameraQuery'
import {nodeEnvWritten} from '../overlays/nodeEnv'

// `./react/camera` (0.19.0, #127): `mountCameraView` for React, so a page does not write the mount-once effect, the
// ref of the latest props and the frame state itself. Its own entry: pages that do not use it do not load it, and
// `./react` is as it was.

/** What `mountCameraView` returns: the viewport's functions, the controller and `dispose`. */
export type CameraView = ReturnType<typeof mountCameraView>

export interface UseCameraViewOptions extends Omit<CameraViewOptions, 'render'> {
  /**
   * Draws a frame outside React (a canvas, a GPU layer): called for every frame, with the latest props. Optional:
   * a page that draws with React reads `frame` instead.
   */
  render?(frame: CameraViewFrame): void
  /**
   * Keep the latest frame in React state, so the component renders once for each frame drawn (several camera changes
   * before a frame are one render). Default true. False for a page that draws in `render` only: the component then
   * does not render again as the camera moves.
   */
  frameState?: boolean
  /**
   * 0.25.0: a controlled camera (orions-arm). True: `camera` is followed by value after the mount, as `model` is: a page
   * that keeps the camera in its state (the URL, a search, buttons that switch views) passes it back from
   * `onCameraChange`, and the view moves when it differs from where the view is. The cameras the view has reported
   * are known again by value, so passing them back (late, during a drag) moves nothing; a new `model` with a new
   * `camera` in one render switches both at once (`controller.setModel(model, camera)`). Default false: `camera` is
   * read once.
   */
  controlled?: boolean
  /** 0.25.0: how a controlled camera moves to a new value (`controller.animateTo`). Default: at once. */
  cameraTransition?: CameraTransition
}

/** Two cameras alike, field by field. */
const sameCamera = (a: Camera, b: Camera) => a.longitude === b.longitude && a.latitude === b.latitude && a.zoom === b.zoom && (a.bearing ?? 0) === (b.bearing ?? 0)
/** How many of the latest cameras a view reported are known again when a controlled camera brings them back. */
const ECHOES = 64

export interface UseCameraView<E extends HTMLElement> {
  /** Put it on the host element (a callback ref). The view is mounted when the element is there, and disposed with it. */
  ref(element: E | null): void
  /** The latest frame drawn (`frameState`), or null before the first. */
  frame: CameraViewFrame | null
  /** The mounted view (its `controller` moves the camera), or null before it is mounted. */
  view: CameraView | null
}

/**
 * A camera view on the element `ref` is put on. Read once, when it mounts: `camera` (followed by value when
 * `controlled`, 0.25.0), `gestures`, `inertia`,
 * `reducedMotion`, `frames`, `input`, `pick`, `captureAfter`, `url` (0.26.0, `useCameraUrl`), and whether `home` and `onCameraFrame` are given. Followed as they change: `model` (`controller.setModel`, which keeps the
 * camera; memoize it, as a new model every render would set it every render), `limits` (by value), and the callbacks
 * (`render`, `onPick`, `onHover`, `onCameraChange`, `onCameraCommit`, `onInteractionChange`, `pixelRatio`, `insets`), which are
 * called as given in the latest render. To move the camera, call `view.controller` (`animateTo`, `fit`, `zoomBy`).
 */
export function useCameraView<E extends HTMLElement = HTMLDivElement>(options: UseCameraViewOptions): UseCameraView<E> {
  const [host, setHost] = useState<E | null>(null)
  const [frame, setFrame] = useState<CameraViewFrame | null>(null)
  const [view, setView] = useState<CameraView | null>(null)
  const latest = useRef(options)
  latest.current = options
  // The model the controller has, and how many renders in a row gave a new one.
  const applied = useRef<CameraModel | null>(null), churn = useRef(0)
  // Of a controlled camera: the value last followed, and the cameras the view reported since (newest last).
  const followed = useRef<Camera | null>(null), reported = useRef<Camera[]>([])
  useEffect(() => {
    if (!host) return
    const at = latest.current
    // Callbacks read `latest` when they are called, so a page's new closures take effect without a remount.
    const mounted = mountCameraView(host, {
      model: at.model, camera: at.camera, limits: at.limits, input: at.input, gestures: at.gestures, inertia: at.inertia,
      reducedMotion: at.reducedMotion, frames: at.frames, precision: at.precision, pick: at.pick, captureAfter: at.captureAfter,
      insets: () => latest.current.insets?.() ?? {},
      pixelRatio: () => latest.current.pixelRatio?.() ?? window.devicePixelRatio,
      render(next) {
        latest.current.render?.(next)
        if (latest.current.frameState !== false) setFrame(next)
      },
      onCameraChange(camera, source) {
        if (latest.current.controlled) {
          const echoes = reported.current
          echoes.push(camera)
          if (echoes.length > ECHOES) echoes.splice(0, echoes.length - ECHOES)
        }
        latest.current.onCameraChange?.(camera, source)
      },
      onCameraFrame: at.onCameraFrame ? (camera, time) => latest.current.onCameraFrame?.(camera, time) : undefined,
      home: at.home ? () => latest.current.home!() : undefined,
      url: at.url,
      onCameraCommit: camera => latest.current.onCameraCommit?.(camera),
      onInteractionChange: active => latest.current.onInteractionChange?.(active),
      onPick: at.onPick ? (pixel, event) => latest.current.onPick?.(pixel, event) : undefined,
      onHover: at.onHover ? (pixel, event) => latest.current.onHover?.(pixel, event) : undefined,
    })
    applied.current = at.model
    followed.current = at.camera
    reported.current = []
    setView(mounted)
    return () => {
      mounted.dispose()
      setView(null)
    }
  }, [host])
  // A model or limits given anew take effect on the mounted controller; so does a controlled camera given anew.
  const model = options.model, min = options.limits?.min, max = options.limits?.max, controlled = !!options.controlled
  const camera = options.camera, cameraKey = controlled ? `${camera.longitude},${camera.latitude},${camera.zoom},${camera.bearing ?? ''}` : ''
  useEffect(() => {
    if (!view) return
    // A controlled camera that is new: not the one followed last, nor one the view reported (an echo).
    const value = latest.current.camera
    const moved = controlled && !(followed.current && sameCamera(followed.current, value)) && !reported.current.some(seen => sameCamera(seen, value))
    if (controlled) followed.current = value
    if (applied.current === model) {
      churn.current = 0
      if (moved && !sameCamera(view.controller.camera, value)) {
        reported.current = []
        const how = latest.current.cameraTransition
        if (how && (how.durationMs ?? 400) > 0) void view.controller.animateTo(value, how)
        else view.controller.jumpTo(value)
      }
      return
    }
    applied.current = model
    if (moved) reported.current = []
    view.controller.setModel(model, moved ? value : undefined)
    if (++churn.current === 3 && (typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production')
      console.warn('useCameraView: a new camera model on every render (memoize it with useMemo): the camera is set again each time.')
  }, [view, model, controlled, cameraKey])
  useEffect(() => {
    if (!view) return
    const limits = view.controller.limits
    if (limits?.min !== min || limits?.max !== max) view.controller.setLimits(min === undefined || max === undefined ? undefined : {min, max})
  }, [view, min, max])
  return {ref: setHost, frame, view}
}

export interface CameraViewProps extends UseCameraViewOptions, Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'onPick'> {
  /** What is drawn over the frame (an SVG of it, markers, labels); called on every frame, not before the first. */
  children?(frame: CameraViewFrame, view: CameraView): ReactNode
  /** Called with the view once it is mounted, and with null when it is disposed. */
  onView?(view: CameraView | null): void
  style?: CSSProperties
}

const VIEW_KEYS = ['model', 'camera', 'limits', 'render', 'input', 'gestures', 'pick', 'inertia', 'reducedMotion', 'frames', 'pixelRatio', 'precision',
  'onCameraChange', 'onCameraFrame', 'home', 'url', 'onCameraCommit', 'onInteractionChange', 'onPick', 'onHover', 'frameState', 'controlled', 'cameraTransition', 'insets', 'captureAfter'] as const

/**
 * A `<div>` that is a camera view (`useCameraView`), with `children(frame, view)` drawn in it. Focusable (tabIndex 0)
 * so that its keys work; give it `touch-action: none` (CSS) so that touch drags reach it. The div's own props
 * (className, style, aria-label) pass through.
 */
export function CameraView(props: CameraViewProps) {
  const options = {} as UseCameraViewOptions, rest = {...props} as Record<string, unknown>
  for (const key of VIEW_KEYS) {(options as unknown as Record<string, unknown>)[key] = props[key]; delete rest[key]}
  const {children, onView} = props
  delete rest.children; delete rest.onView
  const {ref, frame, view} = useCameraView<HTMLDivElement>(options)
  const told = useRef(onView)
  told.current = onView
  useEffect(() => {
    told.current?.(view)
  }, [view])
  return <div tabIndex={0} {...rest} ref={ref}>{frame && view && children?.(frame, view)}</div>
}

/**
 * 0.26.0: the camera in the page's URL for a view (`createCameraUrl`): one object for the life of the component (a
 * change of `key` makes a new one), its waiting write flushed when the component goes. Read the first camera from it
 * and give it to the view:
 *
 * ```tsx
 * const url = useCameraUrl({key: 'view', limits: {min: -0.4, max: 6.4}})
 * const first = useMemo(() => url.read() ?? home, [url])
 * return <CameraView model={model} camera={first} url={url} render={...} />
 * ```
 */
export function useCameraUrl(options: CameraUrlOptions = {}): CameraUrl {
  const latest = useRef(options)
  latest.current = options
  const url = useMemo(() => createCameraUrl({...latest.current}), [options.key, options.push])
  useEffect(() => () => url.dispose(), [url])
  return url
}

/**
 * 0.27.0 (dune, westeros): the map and the camera in the page's URL for a page whose maps have different camera models
 * (`createMapCameraUrl`): one object for the life of the component (a change of `mapKey`, `key` or `push` makes a new
 * one), its waiting write flushed when the component goes. `maps` is read when the object is made.
 *
 * ```tsx
 * const link = useMapCameraUrl({maps: {chart: {bounds: [0, 0, 1000, 500]}, sphere: {}}})
 * const first = useMemo(() => link.read(), [link])
 * const [map, setMap] = useState(first?.map ?? 'sphere')
 * <CameraView model={models[map]} camera={first?.map === map && first.camera || home[map]} url={link.forMap(map)} .../>
 * ```
 *
 * `forMap(map)` is a new object each call: keep it in `useMemo(() => link.forMap(map), [link, map])` when the view should not see a new `url`.
 */
export function useMapCameraUrl<K extends string>(options: MapCameraUrlOptions<K>): MapCameraUrl<K> {
  const latest = useRef(options)
  latest.current = options
  const url = useMemo(() => createMapCameraUrl<K>({...latest.current}), [options.mapKey, options.key, options.push])
  useEffect(() => () => url.dispose(), [url])
  return url
}
