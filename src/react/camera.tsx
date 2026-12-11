import {useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode} from 'react'
import type {CameraModel} from '../view/planeCamera'
import {mountCameraView, type CameraViewFrame, type CameraViewOptions} from '../view/interact'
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
}

export interface UseCameraView<E extends HTMLElement> {
  /** Put it on the host element (a callback ref). The view is mounted when the element is there, and disposed with it. */
  ref(element: E | null): void
  /** The latest frame drawn (`frameState`), or null before the first. */
  frame: CameraViewFrame | null
  /** The mounted view (its `controller` moves the camera), or null before it is mounted. */
  view: CameraView | null
}

/**
 * A camera view on the element `ref` is put on. Read once, when it mounts: `camera`, `gestures`, `inertia`,
 * `reducedMotion`, `frames`, `input`, `pick`. Followed as they change: `model` (`controller.setModel`, which keeps the
 * camera; memoize it, as a new model every render would set it every render), `limits` (by value), and the callbacks
 * (`render`, `onPick`, `onHover`, `onCameraChange`, `onCameraCommit`, `onInteractionChange`, `pixelRatio`), which are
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
  useEffect(() => {
    if (!host) return
    const at = latest.current
    // Callbacks read `latest` when they are called, so a page's new closures take effect without a remount.
    const mounted = mountCameraView(host, {
      model: at.model, camera: at.camera, limits: at.limits, input: at.input, gestures: at.gestures, inertia: at.inertia,
      reducedMotion: at.reducedMotion, frames: at.frames, precision: at.precision, pick: at.pick,
      pixelRatio: () => latest.current.pixelRatio?.() ?? window.devicePixelRatio,
      render(next) {
        latest.current.render?.(next)
        if (latest.current.frameState !== false) setFrame(next)
      },
      onCameraChange: (camera, source) => latest.current.onCameraChange?.(camera, source),
      onCameraCommit: camera => latest.current.onCameraCommit?.(camera),
      onInteractionChange: active => latest.current.onInteractionChange?.(active),
      onPick: at.onPick ? (pixel, event) => latest.current.onPick?.(pixel, event) : undefined,
      onHover: at.onHover ? (pixel, event) => latest.current.onHover?.(pixel, event) : undefined,
    })
    applied.current = at.model
    setView(mounted)
    return () => {
      mounted.dispose()
      setView(null)
    }
  }, [host])
  // A model or limits given anew take effect on the mounted controller.
  const model = options.model, min = options.limits?.min, max = options.limits?.max
  useEffect(() => {
    if (!view || applied.current === model) {churn.current = 0; return}
    applied.current = model
    view.controller.setModel(model)
    if (++churn.current === 3 && (typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production')
      console.warn('useCameraView: a new camera model on every render (memoize it with useMemo): the camera is set again each time.')
  }, [view, model])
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
  'onCameraChange', 'onCameraCommit', 'onInteractionChange', 'onPick', 'onHover', 'frameState'] as const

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
