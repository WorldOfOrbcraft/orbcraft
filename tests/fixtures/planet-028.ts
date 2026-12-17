// Page for tests/browser/planet-028.spec.ts: a real PlanetObject drawn by WebGL is the ground truth for
// createSurfaceProjector (pixel and occlusion) and for shadeSea (hillshade below sea level).
import * as THREE from 'three'
import {PlanetObject, createSurfaceProjector, type SurfaceOcclusion} from '../../src/three/PlanetObject'
import './planet-028-types'

const width = 320, height = 240
const body = {id: 'p', name: 'p', radiusM: 1000000, coordinates: 'body-fixed-east-north-degrees' as const}
const gw = 181, gh = 91, values = new Float32Array(gw * gh)
for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
  const lon = x * 2 - 180, lat = 90 - y * 2
  values[y * gw + x] = 18000 * Math.sin(lon * .09) * Math.cos(lat * .07) + (Math.abs(lon - 20) < 4 && Math.abs(lat) < 40 ? 50000 : 0)
}
const grid = {width: gw, height: gh, values, bounds: [-180, -90, 180, 90] as [number, number, number, number]}
const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer: true, antialias: false})
renderer.setPixelRatio(1); renderer.setSize(width, height, false); renderer.setClearColor(0x000000, 1)
document.body.append(renderer.domElement)
const gl = renderer.getContext()
function read(x: number, y: number) {const p = new Uint8Array(4); gl.readPixels(x, height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return [...p]}

window.planet028Points = () => {
  const scene = new THREE.Scene(), planet = new PlanetObject(body)
  // The surface is drawn black (base colour, no terrain colours, no lighting): only the markers show.
  planet.surface.setTerrainStyle({palette: [[-1e9, [0, 0, 0]], [1e9, [0, 0, 0]]]})
  planet.setBaseColor('#000000')
  planet.updateFrame(body, grid, [], null, 0, 2, false)
  planet.position.set(.1, -.05, 0); planet.rotation.set(.3, -.6, .1); planet.scale.set(1.1, .95, 1)
  scene.add(planet)
  const camera = new THREE.PerspectiveCamera(40, width / height, .01, 20)
  const marker = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
    new THREE.PointsMaterial({color: 0xff0000, size: 1, sizeAttenuation: false}))
  planet.add(marker)
  // The rasteriser decides a pixel by the ray through its centre: a point less than half a pixel from a
  // silhouette can be covered there although its own sight line is clear. Ray-cast that ray on a CPU copy.
  const pixelCovered = (mesh: THREE.Mesh, x: number, y: number, depth: number) => {
    const near = new THREE.Vector3((Math.floor(x) + .5) / width * 2 - 1, 1 - (Math.floor(y) + .5) / height * 2, -1).unproject(camera)
    const far = new THREE.Vector3((Math.floor(x) + .5) / width * 2 - 1, 1 - (Math.floor(y) + .5) / height * 2, 1).unproject(camera)
    const hit = new THREE.Raycaster(near, far.sub(near).normalize(), 0, 100).intersectObject(mesh, false)[0]
    return !!hit && (hit.point.clone().project(camera).z + 1) / 2 < depth
  }
  const cpuMesh = () => {
    const g = new THREE.SphereGeometry(1, 128, 64), pos = g.getAttribute('position'), v = new THREE.Vector3()
    for (let i = 0; i < pos.count; i++) {v.fromBufferAttribute(pos, i); v.multiplyScalar(planet.surfaceRadiusAt(v.clone()) / v.length()); pos.setXYZ(i, v.x, v.y, v.z)}
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({side: THREE.DoubleSide})); mesh.matrixWorld.copy(planet.matrixWorld)
    return mesh
  }
  const results: {occlusion: SurfaceOcclusion; drawn: boolean; offset: number; covered: boolean}[] = []
  let seed = 11; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let c = 0; c < 6; c++) {
    const direction = new THREE.Vector3(random() - .5, random() - .5, random() - .5).normalize().multiplyScalar(1.5 + random() * 2)
    camera.position.copy(direction); camera.lookAt(planet.position); camera.updateMatrixWorld()
    scene.updateMatrixWorld(true)
    const projector = createSurfaceProjector(planet, camera, {width, height}), mesh = cpuMesh()
    for (let i = 0; i < 80; i++) {
      // Lifted 1.5 km: enough to clear the depth of its own triangle, far below any relief that hides it.
      const point = projector.project([random() * 360 - 180, random() * 150 - 75], {liftM: 1500})
      if (!point.inFront || !point.withinDepth || point.x < 2 || point.y < 2 || point.x > width - 3 || point.y > height - 3) continue
      marker.position.copy(point.local); marker.updateMatrixWorld()
      renderer.render(scene, camera)
      // The marker's pixel, searched in a 5×5 window: its offset from the projected position measures the pixels.
      let drawn = false, offset = Infinity
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const px = Math.floor(point.x) + dx, py = Math.floor(point.y) + dy, [r, g] = read(px, py)
        if (r > 128 && g < 64) {drawn = true; offset = Math.min(offset, Math.hypot(px + .5 - point.x, py + .5 - point.y))}
      }
      results.push({occlusion: point.occlusion, drawn, offset, covered: pixelCovered(mesh, point.x, point.y, point.depth)})
    }
  }
  planet.dispose(); marker.geometry.dispose(); (marker.material as THREE.Material).dispose()
  return results
}

window.planet028Sea = () => {
  const scene = new THREE.Scene(), planet = new PlanetObject(body)
  scene.add(planet)
  const camera = new THREE.PerspectiveCamera(30, width / height, .01, 20)
  camera.position.set(0, 0, 3.2); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()
  const samples = Array.from({length: 24}, (_, i) => [width / 2 - 60 + (i % 6) * 24, height / 2 - 36 + Math.floor(i / 6) * 24])
  const draw = (seaLevel: number, style: Parameters<PlanetObject['surface']['setTerrainStyle']>[0]) => {
    planet.surface.setTerrainStyle(style)
    planet.updateFrame(body, grid, [], null, seaLevel, 1, false)
    renderer.render(scene, camera)
    return samples.map(([x, y]) => read(x, y).slice(0, 3))
  }
  // Sea level above everything: every pixel is sea. Land: sea level below everything.
  const land = draw(-1e6, {hillshade: true})
  const sea = {off: draw(1e6, {hillshade: true, shadeSea: false}), on: draw(1e6, {hillshade: true, shadeSea: true}), default: draw(1e6, {hillshade: true})}
  planet.dispose()
  return {land, sea}
}
document.body.dataset.ready = 'true'
