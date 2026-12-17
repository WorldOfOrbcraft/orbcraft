// 0.28 three: screen positions of surface points on a PlanetObject (docs/planet-028-surface.md).
import {test} from 'bun:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {PlanetObject, applyCamera, createSurfaceProjector, projectSurfacePoint, type SurfaceScreenPoint} from '../../src/three/PlanetObject.ts'
import type {ElevationGrid} from '../../src/terrain/grid.ts'
import {sampleElevation} from '../../src/terrain/grid.ts'

const body = {id: 'p', name: 'p', radiusM: 1000000, coordinates: 'body-fixed-east-north-degrees' as const}
const viewport = {width: 800, height: 600}
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`)

function perspective(position: [number, number, number], near = .001, far = 100) {
  const camera = new THREE.PerspectiveCamera(36, viewport.width / viewport.height, near, far)
  camera.position.set(...position); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); camera.updateProjectionMatrix()
  return camera
}
// A ridge of 60 km along longitude 20 to 24 E, a basin of -30 km near 60 W, flat 0 elsewhere.
function ridgeGrid(): ElevationGrid {
  const width = 361, height = 181, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = x - 180, lat = 90 - y
    values[y * width + x] = lon >= 20 && lon <= 24 && Math.abs(lat) < 40 ? 60000 : Math.hypot(lon + 60, lat) < 10 ? -30000 : 0
  }
  return {width, height, values, bounds: [-180, -90, 180, 90]}
}
// Ground truth on the CPU: the sphere mesh displaced as the vertex shader does, ray cast from the sight origin.
function displacedMesh(planet: PlanetObject, grid: ElevationGrid | undefined, exaggeration: number) {
  const geometry = new THREE.SphereGeometry(1, 128, 64), position = geometry.getAttribute('position'), v = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).normalize()
    const lon = Math.atan2(v.x, v.z) * 180 / Math.PI, lat = Math.asin(THREE.MathUtils.clamp(v.y, -1, 1)) * 180 / Math.PI
    const e = grid ? sampleElevation(grid, lon, lat) ?? 0 : 0
    v.multiplyScalar(1 + Math.max(-.2, e / body.radiusM * exaggeration)); position.setXYZ(i, v.x, v.y, v.z)
  }
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({side: THREE.DoubleSide}))
  mesh.matrixWorld.copy(planet.matrixWorld)
  return mesh
}
function meshHides(mesh: THREE.Mesh, camera: THREE.Camera, point: SurfaceScreenPoint) {
  const ndc = point.world.clone().project(camera), origin = new THREE.Vector3(ndc.x, ndc.y, -1).unproject(camera)
  const toward = point.world.clone().sub(origin), length = toward.length()
  const raycaster = new THREE.Raycaster(origin, toward.normalize(), 0, length * (1 - 1e-5))
  return raycaster.intersectObject(mesh, false).length > 0
}

test('pixels follow the camera, the viewport offset and the planet transform', () => {
  const planet = new PlanetObject(body)
  try {
    planet.position.set(.3, -.2, .1); planet.rotation.set(.4, 1.1, -.3); planet.scale.set(1.5, .8, 1.2); planet.updateMatrixWorld(true)
    const camera = perspective([0, 1, 6])
    const projector = createSurfaceProjector(planet, camera, {...viewport, x: 40, y: 25})
    for (const lonLat of [[0, 0], [37, 21], [-120, -33], [151, 48], [-12, 61]] as [number, number][]) {
      const p = projector.project(lonLat), world = planet.surfacePosition(lonLat).applyMatrix4(planet.matrixWorld), ndc = world.clone().project(camera)
      close(p.x, 40 + (ndc.x + 1) / 2 * viewport.width); close(p.y, 25 + (1 - ndc.y) / 2 * viewport.height)
      assert.ok(p.world.distanceTo(world) < 1e-9)
    }
    // A camera above (lon 0, lat 0) of the untransformed planet sees that point at the centre.
    const plain = new PlanetObject(body), view = new THREE.PerspectiveCamera(36, 4 / 3, .001, 100)
    plain.updateMatrixWorld(true); applyCamera(view, {longitude: 30, latitude: 10, zoom: 1})
    const centre = projectSurfacePoint(plain, view, viewport, [30, 10])
    close(centre.x, 400, 1e-6); close(centre.y, 300, 1e-6)
    assert.equal(centre.occlusion, 'clear'); assert.ok(centre.visible && centre.facing && centre.depth > 0 && centre.depth < 1)
    const back = projectSurfacePoint(plain, view, viewport, [-150, -10])
    assert.equal(back.occlusion, 'hidden'); assert.ok(!back.visible && !back.facing)
    plain.dispose()
  } finally {planet.dispose()}
})

test('near, far, behind the camera and depth conventions', () => {
  const planet = new PlanetObject(body); planet.updateMatrixWorld(true)
  try {
    const camera = perspective([0, 0, 3], .001, 1.5)
    const far = projectSurfacePoint(planet, camera, viewport, [0, 0])
    assert.ok(far.inFront && !far.withinDepth && !far.visible, 'beyond the far plane')
    const near = perspective([0, 0, 1.0005], .01, 10)
    const clipped = projectSurfacePoint(planet, near, viewport, [0, 0])
    assert.ok(clipped.inFront && !clipped.withinDepth, 'nearer than the near plane')
    const behind = perspective([0, 0, 1.2]); behind.lookAt(0, 0, 5); behind.updateMatrixWorld()
    const point = projectSurfacePoint(planet, behind, viewport, [0, 0])
    assert.ok(!point.inFront && !point.visible); assert.equal(point.occlusion, 'unknown')
    // Depth 0..1 from near to far whatever the projection convention.
    const depths = []
    for (const [system, reversed] of [[THREE.WebGLCoordinateSystem, false], [THREE.WebGPUCoordinateSystem, false], [THREE.WebGPUCoordinateSystem, true]] as const) {
      const c = perspective([0, 0, 4], 1, 10); c.coordinateSystem = system; (c as unknown as {_reversedDepth: boolean})._reversedDepth = reversed; c.updateProjectionMatrix()
      const p = projectSurfacePoint(planet, c, viewport, [0, 0])
      assert.ok(p.withinDepth && p.visible, `${system} ${reversed}`); depths.push(p.depth)
    }
    close(depths[0], depths[1], 1e-9); close(depths[1], depths[2], 1e-9)
    close(depths[1], (1 / 1 - 1 / 3) / (1 / 1 - 1 / 10), 1e-9)
  } finally {planet.dispose()}
})

test('orthographic cameras test the limb along the view direction', () => {
  const planet = new PlanetObject(body); planet.updateMatrixWorld(true)
  try {
    const camera = new THREE.OrthographicCamera(-1.2, 1.2, .9, -.9, .1, 20)
    camera.position.set(0, 0, 10); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()
    const projector = createSurfaceProjector(planet, camera, viewport)
    // Orthographic: the limb is at 90° from the view direction (a perspective camera sees less).
    assert.equal(projector.project([85, 0]).occlusion, 'clear')
    assert.equal(projector.project([95, 0]).occlusion, 'hidden')
    const edge = projector.project([90, 0]); close(edge.x, 400 + 1 / 1.2 * 400, 1e-6)
  } finally {planet.dispose()}
})

test('surface positions follow the shader displacement; bounds hold the mesh', () => {
  const planet = new PlanetObject(body), grid = ridgeGrid()
  try {
    planet.updateFrame(body, grid, [], null, 0, 2, true)
    close(planet.surfacePosition([22, 0]).length(), 1 + .12)
    close(planet.surfacePosition([-60, 0]).length(), 1 - .06)
    close(planet.surfacePosition([100, 0]).length(), 1)
    close(planet.surfacePosition([100, 0], {elevationM: 5000, liftM: 1000}).length(), 1 + .01 + .001)
    const bounds = planet.surfaceBounds()
    close(bounds.outer, 1.12); assert.ok(bounds.inner < .94 && bounds.inner > .939); close(bounds.cellDegrees, 1)
    planet.setLod('quadtree')
    const quad = planet.surfaceBounds(); assert.ok(quad.inner < bounds.inner && quad.inner > .93, String(quad.inner))
    planet.updateFrame(body, grid, [], null, 0, 0, true)
    close(planet.surfacePosition([22, 0]).length(), 1); assert.equal(planet.displaced, false)
  } finally {planet.dispose()}
})

test('relief: a ridge hides what lies behind it; the bounding proofs agree with a ray-cast mesh', () => {
  const planet = new PlanetObject(body), grid = ridgeGrid(), exaggeration = 2
  try {
    planet.updateFrame(body, grid, [], null, 0, exaggeration, true); planet.updateMatrixWorld(true)
    // A camera over the equator at 0 E looks east, across the ridge at 20-24 E. The unit sphere's horizon is
    // at 51°: a limb test alone would show 27 E.
    const camera = perspective([0, 0, 1.6]); camera.lookAt(new THREE.Vector3(Math.sin(.5), 0, Math.cos(.5))); camera.updateMatrixWorld()
    const projector = createSurfaceProjector(planet, camera, viewport)
    const behind = projector.project([27, 0]), before = projector.project([12, 0])
    assert.equal(behind.occlusion, 'likely-hidden'); assert.ok(!behind.visible && behind.facing)
    assert.equal(before.occlusion, 'likely-clear'); assert.ok(before.visible)
    assert.equal(createSurfaceProjector(planet, camera, viewport, {relief: false}).project([27, 0]).occlusion, 'unknown')
    // The crest: the sight line never comes inside the highest radius, a proof.
    assert.equal(projector.project([22, 0]).occlusion, 'clear')
    // The drawn ridge is the 128-segment mesh: vertices at 19.69, 22.5 and 25.31 E make it a peak at 22.5,
    // not the model's plateau. From low over 0 E (below the plateau's horizon) the mesh decides, not the model.
    const low = perspective([0, 0, 1.15]); low.lookAt(new THREE.Vector3(Math.sin(.5), 0, Math.cos(.5))); low.updateMatrixWorld()
    const lowMesh = displacedMesh(planet, grid, exaggeration), lowProjector = createSurfaceProjector(planet, low, viewport)
    for (const lon of [21, 23, 24, 26, 28]) {
      const p = lowProjector.project([lon, 0])
      assert.equal(p.occlusion === 'likely-hidden' || p.occlusion === 'hidden', meshHides(lowMesh, low, p), `${lon} ${p.occlusion}`)
    }

    // Cross-check against the CPU mesh from many cameras and points: proofs never wrong, the model nearly always right.
    const mesh = displacedMesh(planet, grid, exaggeration), counts = {clear: 0, hidden: 0, likelyRight: 0, likelyWrong: 0}
    let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let c = 0; c < 12; c++) {
      const direction = new THREE.Vector3(random() - .5, random() - .5, random() - .5).normalize()
      const cam = perspective(direction.multiplyScalar(1.3 + random() * 3).toArray() as [number, number, number])
      const p = createSurfaceProjector(planet, cam, viewport)
      for (let i = 0; i < 120; i++) {
        const point = p.project([random() * 360 - 180, random() * 160 - 80], {liftM: 2000})
        if (!point.inFront || !point.withinDepth || !point.onScreen) continue
        const hidden = meshHides(mesh, cam, point)
        if (point.occlusion === 'clear') {counts.clear++; assert.equal(hidden, false)}
        else if (point.occlusion === 'hidden') {counts.hidden++; assert.equal(hidden, true)}
        else if ((point.occlusion === 'likely-hidden') === hidden) counts.likelyRight++
        else counts.likelyWrong++
      }
    }
    console.log('planet-028 occlusion vs ray-cast mesh:', JSON.stringify(counts))
    assert.ok(counts.hidden > 50 && counts.likelyRight > 50, JSON.stringify(counts))
    // Sphere LOD: the projector intersects the same triangles, so the model is the mesh.
    assert.equal(counts.likelyWrong, 0, JSON.stringify(counts))

    // Quadtree LOD: chunks change with the view, so the bilinear model decides; it is not the drawn mesh.
    planet.setLod('quadtree')
    const quad = createSurfaceProjector(planet, camera, viewport)
    assert.equal(planet.sightBlocked(new THREE.Vector3(0, 0, 3), new THREE.Vector3(0, 0, 1)), undefined)
    assert.equal(quad.project([27, 0]).occlusion, 'likely-hidden')
    assert.equal(quad.project([12, 0]).occlusion, 'likely-clear')
  } finally {planet.dispose()}
})

test('flat bodies: proofs on both sides of a thin limb band; non-uniform scale keeps the side test', () => {
  const planet = new PlanetObject(body)
  try {
    planet.scale.set(2, 1, 1); planet.updateMatrixWorld(true)
    const camera = perspective([0, 0, 6]), projector = createSurfaceProjector(planet, camera, viewport)
    const mesh = displacedMesh(planet, undefined, 1), states = new Map<string, number>()
    for (let lon = -180; lon < 180; lon += 1.5) for (let lat = -80; lat <= 80; lat += 10) {
      const p = projector.project([lon, lat])
      states.set(p.occlusion, (states.get(p.occlusion) ?? 0) + 1)
      if (p.occlusion === 'clear') {assert.ok(p.facing && !meshHides(mesh, camera, p))}
      if (p.occlusion === 'hidden') assert.ok(!p.facing && meshHides(mesh, camera, p))
    }
    // Only the band within the chord sag of the limb (2.3° each side at 128 segments) is left to the model.
    const band = (states.get('likely-clear') ?? 0) + (states.get('likely-hidden') ?? 0)
    assert.ok(band < .05 * 240 * 17, JSON.stringify([...states]))
  } finally {planet.dispose()}
})
