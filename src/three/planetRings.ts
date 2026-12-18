import * as THREE from 'three'
import {ringLighting, ringSampling, ringWidth, type RingProfile} from '../gpu/ringProfile'
import type {PlanetObject} from './PlanetObject'

/** Display annulus in the local XY plane. Its +Z is the pole. Scale uniformly
 * by the same equatorial display radius as the globe and align their poles.
 * Render after the opaque globe. Owns its texture, geometry and material. */
export function createPlanetRings(profile: RingProfile) {
  const texture = new THREE.DataTexture(profile.rgba, ringWidth(profile), 1, THREE.RGBAFormat, THREE.UnsignedByteType)
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  const range = new THREE.Vector3(profile.inner, profile.outer, profile.maxDepth)
  const sun = new THREE.Vector3(), spherical = new THREE.Vector3(1,1,1)
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {ocRingBands:{value:texture}, ocRingRange:{value:range}, sunDirection:{value:sun}, globeAxes:{value:spherical}},
    vertexShader: `
      varying vec3 localRing, eyeLocal;
      void main() {
        localRing = position;
        vec4 pos = modelMatrix*vec4(position,1.);
        vec3 viewer = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - pos.xyz;
        eyeLocal = viewer * mat3(modelMatrix);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 localRing, eyeLocal;
      uniform vec3 sunDirection, globeAxes;
      ${ringSampling}
      ${ringLighting}
      void main() {
        vec3 axis = vec3(0.,0.,1.);
        vec3 eye = normalize(eyeLocal);
        float r = length(localRing);
        float width = max(fwidth(r), .00001);
        // Without a solar vector use the source brightness, never a made-up lit side.
        vec4 ring;
        if (dot(sunDirection,sunDirection) > .5) ring = ocRingLight(localRing, axis, eye, sunDirection, width, globeAxes.y);
        else {
          vec4 band = ocRingBand(r,width);
          ring = vec4(pow(band.rgb,vec3(2.2)),1.-exp(-band.a/max(.006,abs(eye.z))));
        }
        gl_FragColor = ring;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(new THREE.RingGeometry(profile.inner, profile.outer, 384), material)
  mesh.name = 'planet-rings'
  let target: PlanetObject | undefined
  let restore: unknown
  let disposed = false
  /** Attach a shadow to one Y-north globe with aligned equator. Detach when it leaves the scene. */
  function castOn(next?: PlanetObject) {
    if (target === next) return
    if (target) {
      const u = target.surface.material.uniforms
      if (u.ocRingBands.value === texture) {
        u.ocRingBands.value = restore
        u.ocRingRange.value.set(0,0,0)
      }
      material.uniforms.globeAxes.value = spherical
      target = undefined
    }
    if (next && !disposed) {
      const u = next.surface.material.uniforms
      if (u.ocRingRange.value.x > 0) throw new Error('Globe already carries a ring shadow')
      restore = u.ocRingBands.value
      u.ocRingBands.value = texture
      u.ocRingRange.value.copy(range)
      material.uniforms.globeAxes.value = u.inverseAxesSq.value
      target = next
    }
  }
  const inverse = new THREE.Quaternion()
  return {
    mesh, castOn,
    /** Supply world-space direction from planet to light after setting the mesh orientation. */
    setSun(direction: THREE.Vector3 | null) {
      if (direction) sun.copy(direction).normalize().applyQuaternion(mesh.getWorldQuaternion(inverse).invert())
      else sun.set(0,0,0)
    },
    dispose() {
      if (disposed) return
      disposed = true; castOn()
      mesh.removeFromParent()
      texture.dispose(); material.dispose(); mesh.geometry.dispose()
    },
  }
}
