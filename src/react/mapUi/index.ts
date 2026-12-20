// `@dajiaohuang/orbcraft/react/map-ui` (0.27.0): the controls round a map, which more than twenty sites wrote again and
// again with class names of their own: zoom buttons and a toolbar, the projection picker, layer toggles, a legend of
// areas, lines and points, a scale bar, a full-screen button, and the card and drawer that hold what a click opens. Each
// component is its own export; a site pays for the ones it imports. They know no map: the zoom buttons take a camera
// controller, the scale bar a bar the library computed, the picker the choices of `./projections/catalog`. The words are
// `labels`, the look `oc-map-*` classes over the `--oc-*` tokens (`styles/ui.css`).
export {MapButton, MapToolbar, type MapButtonProps, type MapToolbarProps} from './MapButton'
export {ZoomControls, zoomStepAmount, type ZoomControlsProps, type ZoomLabels, type ZoomTarget} from './ZoomControls'
export {ProjectionSelect, type ProjectionSelectProps, type ProjectionSelectLabels, type ProjectionOption} from './ProjectionSelect'
export {LayerToggles, type LayerTogglesProps, type LayerToggle} from './LayerToggles'
export {Legend, Swatch, type LegendProps, type LegendItem} from './Legend'
export {ScaleBar, type ScaleBarProps, type ScaleBarValue} from './ScaleBar'
export {FullscreenButton, type FullscreenButtonProps, type FullscreenTarget} from './FullscreenButton'
export {MapCard, Drawer, type MapCardProps, type DrawerProps} from './MapCard'

export {PaleoButton, type PaleoButtonProps} from './PaleoButton'
// 0.49: a slider through time (a year, an age, a journey) with step and play buttons and named marks.
export {TimeSlider, type TimeSliderProps, type TimeSliderLabels, type TimeMark} from './TimeSlider'
