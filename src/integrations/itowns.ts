import type {Mesh, PerspectiveCamera} from 'three'
import type {Camera} from '../core/types'
import type {ExternalBackend} from './backend'
import {resolveQuality, type QualityOptions} from '../core/quality'
export async function mountITowns(container: HTMLElement, camera: Camera, planar = false, quality?: QualityOptions): Promise<ExternalBackend> {
  const [THREE, {PlanetObject}] = await Promise.all([import('three'), import('../three/PlanetObject')])
  const previousUp = THREE.Object3D.DEFAULT_UP.clone()
  // Both module evaluation and view construction can change the shared up vector.
  const restoreUp = () => { THREE.Object3D.DEFAULT_UP.copy(previousUp) }
  const I = await import('itowns').finally(restoreUp)
  const placement = (view: Camera) => ({coord: new I.Coordinates('EPSG:4326', view.longitude, view.latitude), range: 6378137 * 4 / 2 ** (view.zoom - 1), tilt: 89.5})
  const createView = () => planar ? new I.PlanarView(container as HTMLDivElement, new I.Extent('EPSG:3857', -20037508, 20037508, -20037508, 20037508)) : new I.GlobeView(container as HTMLDivElement, placement(camera))
  let view: ReturnType<typeof createView>
  try { view = createView() } finally { restoreUp() }
  const q = resolveQuality(quality); view.renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio)); view.renderer.setSize(container.clientWidth, container.clientHeight, false)
  const features = new PlanetObject({id: 'earth', name: 'Earth', radiusM: 6378137, coordinates: 'body-fixed-east-north-degrees'})
  features.setQuality(quality)
  features.matrixAutoUpdate = false; features.matrix.makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)).scale(new THREE.Vector3(6378137, 6378137, 6378137))
  features.visible = !planar; view.scene.add(features)
  const flat = new THREE.Group(); view.scene.add(flat)
  const clearFlat = () => {flat.traverse(object => {const mesh = object as Mesh; mesh.geometry?.dispose(); if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose()}); flat.clear()}
  const xy = (p: number[]) => new I.Coordinates('EPSG:4326', p[0], Math.max(-85.0511, Math.min(85.0511, p[1])), p[2] ?? 0).as('EPSG:3857').toVector3()
  const setCamera = (next: Camera) => {
    if (planar) {const target = xy([next.longitude, next.latitude]), camera = view.camera3D as PerspectiveCamera; camera.position.copy(target).add(new THREE.Vector3(0, 0, 6378137 * 4 / 2 ** (next.zoom - 1))); camera.up.set(0, 1, 0); camera.lookAt(target); camera.far = 1e9; camera.updateProjectionMatrix(); camera.updateMatrixWorld()}
    else void (view.controls as import('itowns').GlobeControls).lookAtCoordinate(placement(next), false)
    view.notifyChange()
  }; setCamera(camera)
  return {setCamera, setVectors(layers) {
    if (!planar) features.setVectors(layers)
    else {
      clearFlat()
      for (const layer of layers) if (layer.visible) for (const feature of layer.features) {
        const color = feature.fill ?? feature.stroke ?? '#e2b465'
        const visit = (geometry: import('../core/geojson').Geometry): void => {
          if (geometry.type === 'GeometryCollection') {geometry.geometries.forEach(visit); return}
          if (geometry.type === 'MultiPoint') {geometry.coordinates.forEach(coordinates => visit({type: 'Point', coordinates})); return}
          if (geometry.type === 'MultiLineString') {geometry.coordinates.forEach(coordinates => visit({type: 'LineString', coordinates})); return}
          if (geometry.type === 'MultiPolygon') {geometry.coordinates.forEach(coordinates => visit({type: 'Polygon', coordinates})); return}
          if (geometry.type === 'Point') {const object = new THREE.Points(new THREE.BufferGeometry().setFromPoints([xy(geometry.coordinates)]), new THREE.PointsMaterial({color, size: 8, sizeAttenuation: false})); flat.add(object)}
          else if (geometry.type === 'LineString') flat.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(geometry.coordinates.map(xy)), new THREE.LineBasicMaterial({color})))
          else {const rings = geometry.coordinates.map(ring => ring.map(p => {const v = xy(p); return new THREE.Vector2(v.x, v.y)})), shape = new THREE.Shape(rings[0]); for (const hole of rings.slice(1)) shape.holes.push(new THREE.Path(hole)); flat.add(new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({color, transparent: true, opacity: .6, side: THREE.DoubleSide})))}
        }; visit(feature.geometry)
      }
    }; view.notifyChange()
  }, dispose() {clearFlat(); view.scene.remove(flat, features); features.dispose(); view.dispose(); container.replaceChildren()}}
}
