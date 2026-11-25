import type {Camera} from '../core/types'
/** Both existing applications store camera.center as latitude, longitude. */
export interface LegacyMapView {center: [latitude: number, longitude: number]; zoom: number}
export function fromLegacyView(view: LegacyMapView): Camera {return {longitude: view.center[1], latitude: view.center[0], zoom: view.zoom}}
export function toLegacyView(camera: Camera): LegacyMapView {return {center: [camera.latitude, camera.longitude], zoom: camera.zoom}}
export * from './thematic'
