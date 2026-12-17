import type {CameraTransition} from '../../view/controller'
import type {Pixel, ZoomLimits} from '../../core/types'
import {MapButton, MapToolbar, type MapToolbarProps} from './MapButton'

/** What the zoom buttons move: a camera controller (`view.controller` of `useCameraView`, `mountCameraView`), or a test's stand-in. */
export interface ZoomTarget {
  zoomBy(delta: number, anchor?: Pixel): void
  animateZoom?(delta: number, anchor?: Pixel, transition?: CameraTransition): Promise<boolean>
  readonly camera?: {readonly zoom: number}
  readonly limits?: ZoomLimits
}
export interface ZoomLabels {
  group: string
  in: string
  out: string
  home: string
  whole: string
}
const DEFAULT_LABELS: ZoomLabels = {group: 'Zoom', in: 'Zoom in', out: 'Zoom out', home: 'Home view', whole: 'Whole map'}

/**
 * 0.28.0: what one click passes on. With `factor` unset it is the zoom levels (`±step`); with `factor: true` it is the scale
 * ratio of `step` levels (`2 ** step` in, `2 ** -step` out); with `factor: n` it is the ratio `n` itself (`n` in, `1 / n` out).
 * A `factor` that is not a finite number above 1 is ignored (levels).
 */
export function zoomStepAmount(direction: 1 | -1, step: number, factor?: boolean | number): number {
  if (factor === undefined || factor === false) return direction * step
  const ratio = factor === true ? 2 ** step : factor
  if (!Number.isFinite(ratio) || ratio <= 1) return direction * step
  return direction > 0 ? ratio : 1 / ratio
}

export interface ZoomControlsProps extends Pick<MapToolbarProps, 'orientation' | 'position' | 'className'> {
  /**
   * The camera controller; the buttons are disabled while it is null (the view has not mounted). May be left out when
   * `onZoom` drives the camera (0.28.0).
   */
  controller?: ZoomTarget | null | undefined
  /**
   * 0.28.0: a camera that is the page's own state (a React `useState`) and has no controller: called on each click with the
   * amount `zoomStepAmount` gives (zoom levels, or with `factor` a ratio). It takes the place of the controller's
   * `zoomBy` and `animateZoom` (`transition` does not apply); with it the buttons are enabled without a controller. Give
   * `zoom` and `limits` to disable a button at the end of the range.
   */
  onZoom?(amount: number): void
  /**
   * 0.28.0: the camera's zoom is a scale factor (1 is the whole map, 2 twice the size), not a number of levels (snaiad's
   * ×1.6 map): a click passes the ratio to `zoomBy` / `animateZoom` / `onZoom` instead of a level step, and `zoom` and
   * `limits` (and the controller's own) are read as scales too. `true`: the ratio of `step` levels (`2 ** step`, about
   * ×1.6 at the default); a number above 1: that ratio (`1.6`). Default unset: the levels, as before.
   */
  factor?: boolean | number
  /** Zoom levels a click moves (the zoom is log2 of the scale: 1 is twice the size). Default 0.7, about ×1.6 as the sites had it. */
  step?: number
  /** A click moves with an animation (`controller.animateZoom`) instead of at once; `{durationMs: 0}` at once. Reduced motion is the controller's. */
  transition?: CameraTransition
  /** The ⌂ button: back to the page's first view. Not shown without it. */
  onHome?(): void
  /** The ◯ button: the whole map in view. Not shown without it. */
  onWhole?(): void
  /** The camera's zoom and its limits, to disable a button at the end of the range; default the controller's own as read when this renders. */
  zoom?: number
  limits?: ZoomLimits
  labels?: Partial<ZoomLabels>
}
/**
 * Zoom in, zoom out, and the Home and whole-map buttons when the page gives them: 44 px buttons named by `labels`,
 * with the arrow keys of a toolbar. dune, westeros, arda, azeroth, warhammer, homo and evo each wrote these.
 */
export function ZoomControls({controller, onZoom, factor, step = 0.7, transition, onHome, onWhole, zoom, limits, labels, orientation, position, className}: ZoomControlsProps) {
  const words = {...DEFAULT_LABELS, ...labels}
  const range = limits ?? controller?.limits, now = zoom ?? controller?.camera?.zoom
  const live = Boolean(onZoom || controller)
  const move = (direction: 1 | -1) => {
    const amount = zoomStepAmount(direction, step, factor)
    if (onZoom) onZoom(amount)
    else if (!controller) return
    else if (transition && controller.animateZoom) void controller.animateZoom(amount, undefined, transition)
    else controller.zoomBy(amount)
  }
  return <MapToolbar label={words.group} orientation={orientation} position={position} className={className}>
    <MapButton label={words.in} disabled={!live || (range !== undefined && now !== undefined && now >= range.max)} onClick={() => move(1)}>+</MapButton>
    <MapButton label={words.out} disabled={!live || (range !== undefined && now !== undefined && now <= range.min)} onClick={() => move(-1)}>−</MapButton>
    {onHome && <MapButton label={words.home} onClick={onHome}>⌂</MapButton>}
    {onWhole && <MapButton label={words.whole} onClick={onWhole}>◯</MapButton>}
  </MapToolbar>
}
