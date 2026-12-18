import {test} from 'bun:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {PlanetObject, unitPosition} from '../../src/three/PlanetObject.ts'
import {createPlanetRings} from '../../src/three/planetRings.ts'
import {saturnRingProfile, saturnRingSource} from '../../src/solar/rings.ts'
import {bodyPreset} from '../../src/geodesy/bodies.ts'

const planet = () => new PlanetObject({id:'test', name:'test', radiusM:1e6, coordinates:'body-fixed-east-north-degrees'})
const near = (a:number,b:number,tol=1e-9) => assert.ok(Math.abs(a-b) < tol, [a,b].join(' ≠ '))
const v = (x:number,y:number,z:number) => new THREE.Vector3(x,y,z)

test('radial axes keep planetocentric latitudes and invalidate previously cached sphere radii', () => {
  const globe = planet()
  try {
    const north = v(0,1,0)
    near(globe.surfaceRadiusAt(north),1)
    const axes: [number,number,number] = [1,.9,.7]
    globe.setReferenceAxes(axes)
    axes[2] = 1
    near(globe.surfacePosition([0,0]).z,1)
    near(globe.surfacePosition([90,0]).x,.9)
    near(globe.surfacePosition([90,-90]).y,-.7)
    near(globe.surfaceRadiusAt(north),.7)
    const a = globe.surfacePosition([90,45])
    near(a.x,a.y)
    near(a.x**2/.81 + a.y**2/.49 + a.z**2,1)
    const b = globe.surfaceBounds()
    assert.ok(b.inner <= .7 && b.inner > .69 && b.outer === 1)
    globe.setLod('quadtree')
    near(globe.surfaceRadiusAt(v(5,5,0)),a.length())
    globe.setLod('sphere')
    globe.setReferenceAxes(null)
    near(globe.surfaceRadiusAt(north),1)
  } finally { globe.dispose() }
})

test('ray picking, line-of-sight and radial lift distinguish a flattened limb from the marker', () => {
  const globe = planet().setReferenceAxes([1,1,.8])
  try {
    const point = v(0,0,0)
    const ray = new THREE.Ray(v(0,.85,4),v(0,0,-1))
    assert.equal(globe.intersectReference(ray),null)
    assert.equal(globe.sightBlocked(ray.origin,v(0,.85,-4)),false)
    ray.origin.y = .4
    assert.equal(globe.intersectReference(ray,point),point)
    near(point.z,Math.sqrt(.75))
    assert.equal(globe.sightBlocked(ray.origin,v(0,.4,-4)),true)
    ray.origin.z = 1e7
    near(globe.intersectReference(ray)!.z,Math.sqrt(.75),1e-8)
    ray.origin.set(0,0,0)
    ray.direction.set(0,2,0)
    near(globe.intersectReference(ray)!.y,.8)
    ray.origin.set(0,2,0)
    assert.equal(globe.intersectReference(ray),null)
    globe.setStyle(0,2)
    near(globe.surfacePosition([0,90],{elevationM:1500, liftM:100}).y,.8031)
    globe.setTerrain({width:2,height:2,values:Float32Array.of(500,500,500,500),bounds:[-180,-90,180,90]})
    near(globe.surfaceRadiusAt(unitPosition([0,90])),.801)
    near(globe.surfacePosition([0,90]).y,.801)
  } finally { globe.dispose() }
})

test('bad ratios cannot partially update the surface or its sight bounds', () => {
  const globe = planet().setReferenceAxes([1,.5,.75])
  try {
    for (const axes of [[1,1,NaN],[1,1,.2],[.8,.8,.8],[1,Infinity,1],[1.1,1,.5]] as const)
      assert.throws(() => globe.setReferenceAxes(axes),RangeError)
    near(globe.surfacePosition([0,90]).y,.75)
  } finally { globe.dispose() }
})

test('Saturn profile follows the PCK equator, includes the division and has independently owned bytes', () => {
  const p = saturnRingProfile(), again = saturnRingProfile()
  const eq = bodyPreset(699)!.radii[0]
  near(eq,saturnRingSource.radiusM)
  near(p.inner,74658000/eq)
  near(p.outer,136780000/eq)
  assert.equal(p.rgba.length,2048*4)
  const tau = (km:number) => p.maxDepth*p.rgba[4*Math.floor((km*1000/eq-p.inner)/(p.outer-p.inner)*2048)+3]/255
  assert.ok(tau(110000)>tau(130000) && tau(130000)>tau(83000) && tau(83000)>tau(119000))
  assert.equal(tau(133570),0)
  assert.deepEqual(p.rgba,again.rgba)
  assert.notEqual(p.rgba.buffer,again.rgba.buffer)
})

test('attaching and detaching a ring shares its shadow parameters without retaining a disposed globe', () => {
  const ring = createPlanetRings(saturnRingProfile())
  const a = planet(), b = planet()
  const uniforms = a.surface.material.uniforms, base = uniforms.ocRingBands.value
  try {
    ring.castOn(a)
    assert.equal(uniforms.ocRingBands.value,ring.mesh.material.uniforms.ocRingBands.value)
    a.setReferenceAxes([1,1,.8])
    near(ring.mesh.material.uniforms.globeAxes.value.y,1/.64)
    ring.castOn(b)
    assert.equal(uniforms.ocRingBands.value,base)
    assert.equal(uniforms.ocRingRange.value.x,0)
    near(ring.mesh.material.uniforms.globeAxes.value.y,1)
    ring.dispose()
    assert.equal(b.surface.material.uniforms.ocRingRange.value.x,0)
    assert.throws(() => createPlanetRings({inner:1,outer:2,maxDepth:1,rgba:new Uint8Array(8)}), RangeError)
  } finally { ring.dispose(); a.dispose(); b.dispose() }
})
