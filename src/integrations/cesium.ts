import type {Geometry} from '../core/geojson'
import type {Camera, Planet, VectorFeature} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
/** Cesium assets are shared by all viewers in the page. Serve a single asset base. */
export async function mountCesium(container: HTMLElement, planet: Planet, camera: Camera, quality?: QualityOptions, assetsBaseUrl?: string | URL): Promise<ExternalBackend> {
  const C = await import('cesium'), ellipsoid = new C.Ellipsoid(planet.radiusM, planet.radiusM, planet.radiusM)
  if (assetsBaseUrl !== undefined) {
    const url = new URL(assetsBaseUrl, document.baseURI)
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    // Cesium exposes the setter on buildModuleUrl at runtime but omits it from its declarations.
    const buildModuleUrl = C.buildModuleUrl as typeof C.buildModuleUrl & {setBaseUrl(url: string): void}
    buildModuleUrl.setBaseUrl(url.href)
  }
  const q = resolveQuality(quality), viewer = new C.Viewer(container, {ellipsoid, baseLayer: false, baseLayerPicker: false, geocoder: false, animation: false, timeline: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, skyBox: false, skyAtmosphere: false, requestRenderMode: true, maximumRenderTimeChange: Infinity, contextOptions: {webgl: {antialias: q.antialias}}})
  viewer.useBrowserRecommendedResolution = true; viewer.resolutionScale = Math.min(devicePixelRatio, q.pixelRatio)
  viewer.scene.globe.baseColor = C.Color.fromCssColorString('#31546d')
  const point = (p: number[]) => C.Cartesian3.fromDegrees(p[0], p[1], p[2] ?? 0, ellipsoid)
  const setCamera = (view: Camera) => viewer.camera.setView({destination: C.Cartesian3.fromDegrees(view.longitude, view.latitude, planet.radiusM * 4 / 2 ** (view.zoom - 1), ellipsoid), orientation: {heading: 0, pitch: -Math.PI / 2, roll: 0}})
  setCamera(camera)
  let vectorRevision = 0
  return {setCamera, setVectors(layers) {
    const entities: import('cesium').Entity[] = [], featureIds = new Set<string>()
    // Cesium cancels paired remove/add events for the same ID while events are suspended.
    const revision = ++vectorRevision
    const addGeometry = (geometry: Geometry, feature: VectorFeature, idPath: readonly (string | number)[], color: import('cesium').Color) => {
      const id = JSON.stringify([revision, ...idPath])
      switch (geometry.type) {
        case 'Point':
          entities.push(new C.Entity({id, position: point(geometry.coordinates), point: {pixelSize: 7, color}, label: feature.label ? {text: feature.label, font: '12px sans-serif', pixelOffset: new C.Cartesian2(0, -16)} : undefined}))
          break
        case 'LineString':
          entities.push(new C.Entity({id, polyline: {positions: geometry.coordinates.map(point), width: 2, material: color}}))
          break
        case 'Polygon': {
          const [outer, ...holes] = geometry.coordinates
          if (outer) entities.push(new C.Entity({id, polygon: {hierarchy: new C.PolygonHierarchy(outer.map(point), holes.map(ring => new C.PolygonHierarchy(ring.map(point)))), material: color.withAlpha(.5), perPositionHeight: geometry.coordinates.some(ring => ring.some(position => position.length > 2))}}))
          break
        }
        case 'MultiPoint':
          geometry.coordinates.forEach((coordinates, i) => addGeometry({type: 'Point', coordinates}, feature, [...idPath, i], color))
          break
        case 'MultiLineString':
          geometry.coordinates.forEach((coordinates, i) => addGeometry({type: 'LineString', coordinates}, feature, [...idPath, i], color))
          break
        case 'MultiPolygon':
          geometry.coordinates.forEach((coordinates, i) => addGeometry({type: 'Polygon', coordinates}, feature, [...idPath, i], color))
          break
        case 'GeometryCollection':
          geometry.geometries.forEach((child, i) => addGeometry(child, feature, [...idPath, i], color))
          break
        default:
          throw new Error(`Unsupported Cesium vector geometry for ${id}`)
      }
    }
    for (const layer of layers) if (layer.visible) for (const feature of layer.features) {
      const idPath = [layer.id, feature.id], key = JSON.stringify(idPath)
      if (featureIds.has(key)) throw new Error(`Duplicate Cesium vector feature ${key}`)
      featureIds.add(key)
      const cssColor = feature.stroke ?? feature.fill ?? '#e2b465', color = C.Color.fromCssColorString(cssColor)
      if (!color) throw new Error(`Invalid Cesium vector color '${cssColor}'`)
      addGeometry(feature.geometry, feature, idPath, color)
    }
    viewer.entities.suspendEvents()
    try {
      viewer.entities.removeAll()
      for (const entity of entities) viewer.entities.add(entity)
    } finally {
      viewer.entities.resumeEvents()
    }
    viewer.scene.requestRender()
  }, dispose() {viewer.destroy()}}
}
