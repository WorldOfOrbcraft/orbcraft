import type {Camera, Planet} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
export async function mountOpenGlobus(container: HTMLElement, planet: Planet, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend> {
  const O = await import('@openglobus/og')
  type GeometryOptions = Extract<NonNullable<NonNullable<ConstructorParameters<typeof O.Entity>[0]>['geometry']>, {coordinates?: unknown}>
  const globe = new O.Globe({target: container, dpi: Math.min(devicePixelRatio, resolveQuality(quality).pixelRatio), ellipsoid: new O.Ellipsoid(planet.radiusM, planet.radiusM), terrain: new O.EmptyTerrain(), layers: [], controls: [], atmosphereEnabled: false, nightTextureSrc: null, specularTextureSrc: null, sun: {active: false}, autoActivate: true})
  const vector = new O.layer.Vector('Orbcraft', {entities: []}); globe.planet.addLayer(vector)
  const setCamera = (view: Camera) => globe.planet.camera.setLonLat(new O.LonLat(view.longitude, view.latitude, planet.radiusM * 4 / 2 ** (view.zoom - 1)))
  setCamera(camera)
  return {setCamera, setVectors(layers) {vector.setEntities(layers.filter(layer => layer.visible).flatMap(layer => layer.features.map(feature => {
    if (feature.geometry.type === 'GeometryCollection' || feature.geometry.type === 'MultiPoint') throw Error(`Split ${feature.geometry.type} before the OpenGlobus bridge`)
    return new O.Entity({name: feature.label ?? feature.id, geometry: {type: feature.geometry.type.toUpperCase() as 'POINT' | 'POLYGON' | 'MULTIPOLYGON' | 'LINESTRING' | 'MULTILINESTRING', coordinates: feature.geometry.coordinates as GeometryOptions['coordinates'], style: {fillColor: feature.fill ?? '#e2b465', lineColor: feature.stroke ?? '#e2b465'}}})
  })))}, dispose() {globe.destroy()}}
}
