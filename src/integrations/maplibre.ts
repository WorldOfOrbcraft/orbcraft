import type {Camera} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
export async function mountMapLibre(container: HTMLElement, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend> {
  const [{Map, setWorkerUrl}, {default: mapLibreWorkerUrl}] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl-worker.mjs?url')])
  setWorkerUrl(new URL(mapLibreWorkerUrl, import.meta.url).href)
  const map = new Map({container, pixelRatio: Math.min(devicePixelRatio, resolveQuality(quality).pixelRatio), style: {version: 8, sources: {}, layers: [{id: 'background', type: 'background', paint: {'background-color': '#15354c'}}]}, center: [camera.longitude, camera.latitude], zoom: camera.zoom, attributionControl: false})
  await new Promise<void>((resolve, reject) => {map.once('load', () => resolve()); map.once('error', event => reject(event.error))})
  map.setProjection({type: 'globe'})
  map.addSource('orbcraft', {type: 'geojson', data: {type: 'FeatureCollection', features: []}})
  map.addLayer({id: 'orbcraft-fill', type: 'fill', source: 'orbcraft', filter: ['==', '$type', 'Polygon'], paint: {'fill-color': ['get', 'color'], 'fill-opacity': .45}})
  map.addLayer({id: 'orbcraft-line', type: 'line', source: 'orbcraft', filter: ['!=', '$type', 'Point'], paint: {'line-color': ['get', 'color'], 'line-width': 2}})
  map.addLayer({id: 'orbcraft-point', type: 'circle', source: 'orbcraft', filter: ['==', '$type', 'Point'], paint: {'circle-color': ['get', 'color'], 'circle-radius': 5}})
  return {setCamera(view) {map.jumpTo({center: [view.longitude, view.latitude], zoom: view.zoom})}, setVectors(layers) {
    const source = map.getSource('orbcraft') as import('maplibre-gl').GeoJSONSource
    source.setData({type: 'FeatureCollection', features: layers.filter(layer => layer.visible).flatMap(layer => layer.features.map(feature => ({type: 'Feature' as const, id: `${layer.id}:${feature.id}`, geometry: feature.geometry, properties: {color: feature.stroke ?? feature.fill ?? '#e2b465'}})))})
  }, dispose() {map.remove()}}
}
