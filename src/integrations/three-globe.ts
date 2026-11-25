import type {Camera, VectorLayer} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
export async function mountThreeGlobe(container: HTMLElement, view: Camera, quality?: QualityOptions): Promise<ExternalBackend> {
  const [{default: ThreeGlobe}, THREE, {applyCamera}] = await Promise.all([import('three-globe'), import('three'), import('../three/PlanetObject')])
  const q = resolveQuality(quality), globe = new ThreeGlobe({animateIn: false}).showAtmosphere(true).pointsTransitionDuration(0).polygonsTransitionDuration(0).pathTransitionDuration(0)
  const scene = new THREE.Scene(), renderer = new THREE.WebGLRenderer({antialias: q.antialias}), camera = new THREE.PerspectiveCamera(36, 1, .1, 10000)
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio))
  scene.add(globe, new THREE.AmbientLight(0xffffff, 2)); container.appendChild(renderer.domElement)
  let frame = 0, alive = true
  const invalidate = () => {if (!frame && alive) frame = requestAnimationFrame(draw)}
  const setCamera = (next: Camera) => {applyCamera(camera, next); camera.position.multiplyScalar(globe.getGlobeRadius()); camera.lookAt(0, 0, 0); invalidate()}; setCamera(view)
  const resize = () => {renderer.setSize(container.clientWidth, container.clientHeight, false); camera.aspect = container.clientWidth / container.clientHeight; camera.updateProjectionMatrix(); invalidate()}
  const observer = new ResizeObserver(resize); observer.observe(container); resize()
  function draw() {frame = 0; if (alive && !document.hidden) renderer.render(scene, camera)}
  const show = () => {if (!document.hidden) invalidate()}; document.addEventListener('visibilitychange', show)
  return {setCamera, setVectors(layers: readonly VectorLayer[]) {
    const points: object[] = [], paths: object[] = [], polygons: object[] = []
    for (const layer of layers) if (layer.visible) for (const feature of layer.features) {
      const color = feature.fill ?? feature.stroke ?? '#ffdba0'
      const visit = (geometry: import('geojson').Geometry): void => {
        if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visit)
        else if (geometry.type === 'MultiPoint') geometry.coordinates.forEach(coordinates => visit({type: 'Point', coordinates}))
        else if (geometry.type === 'MultiLineString') geometry.coordinates.forEach(coordinates => visit({type: 'LineString', coordinates}))
        else if (geometry.type === 'MultiPolygon') geometry.coordinates.forEach(coordinates => visit({type: 'Polygon', coordinates}))
        else if (geometry.type === 'Point') points.push({lat: geometry.coordinates[1], lng: geometry.coordinates[0], color})
        else if (geometry.type === 'LineString') paths.push({points: geometry.coordinates.map(p => [p[1], p[0]]), color})
        else polygons.push({geometry, color})
      }; visit(feature.geometry)
    }
    globe.pointsData(points).pointColor('color').pointRadius(.4).pathsData(paths).pathPoints('points').pathColor('color').polygonsData(polygons).polygonGeoJsonGeometry('geometry').polygonCapColor('color').polygonSideColor(() => '#32596c')
    // three-globe batches updates into its own RAF; draw after that commit.
    requestAnimationFrame(invalidate)
  }, dispose() {alive = false; cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', show); globe._destructor(); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()}}
}
