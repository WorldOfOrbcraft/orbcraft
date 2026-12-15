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

export interface ZoomControlsProps extends Pick<MapToolbarProps, 'orientation' | 'position' | 'className'> {
  /** The camera controller; the buttons are disabled while it is null (the view has not mounted). */
  controller: ZoomTarget | null | undefined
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
export function ZoomControls({controller, step = 0.7, transition, onHome, onWhole, zoom, limits, labels, orientation, position, className}: ZoomControlsProps) {
  const words = {...DEFAULT_LABELS, ...labels}
  const range = limits ?? controller?.limits, now = zoom ?? controller?.camera?.zoom
  const move = (delta: number) => {
    if (!controller) return
    if (transition && controller.animateZoom) void controller.animateZoom(delta, undefined, transition)
    else controller.zoomBy(delta)
  }
  return <MapToolbar label={words.group} orientation={orientation} position={position} className={className}>
    <MapButton label={words.in} disabled={!controller || (range !== undefined && now !== undefined && now >= range.max)} onClick={() => move(step)}>+</MapButton>
    <MapButton label={words.out} disabled={!controller || (range !== undefined && now !== undefined && now <= range.min)} onClick={() => move(-step)}>−</MapButton>
    {onHome && <MapButton label={words.home} onClick={onHome}>⌂</MapButton>}
    {onWhole && <MapButton label={words.whole} onClick={onWhole}>◯</MapButton>}
  </MapToolbar>
}
