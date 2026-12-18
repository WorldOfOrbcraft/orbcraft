import * as THREE from 'three'
import {ringLighting, ringPointLighting, ringSampling, ringWidth, type RingProfile} from '../gpu/ringProfile'
import {POINT_LIGHT_CAPACITY, pointLayerGLSL, pointLightUniformsGLSL, type PointLightField} from '../gpu/pointLights'
import type {PlanetObject} from './PlanetObject'
import {setMaterialToneMapping, type MaterialToneMapping} from './toneMapping'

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
    uniforms: {ocRingBands:{value:texture}, ocRingRange:{value:range}, sunDirection:{value:sun}, globeAxes:{value:spherical},
      ocPointLights:{value:new Float32Array(4*POINT_LIGHT_CAPACITY)}, ocPointColors:{value:new Float32Array(3*POINT_LIGHT_CAPACITY)}, ocPointCount:{value:0}, ocPointLayers:{value:0}},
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
      ${pointLightUniformsGLSL}
      ${pointLayerGLSL}
      ${ringPointLighting}
      void main() {
        vec3 axis = vec3(0.,0.,1.);
        vec3 eye = normalize(eyeLocal);
        float r = length(localRing);
        float width = max(fwidth(r), .00001);
        // Without a solar vector use the source brightness, never a made-up lit side.
        vec4 ring;
        if (dot(sunDirection,sunDirection) > .5) {
          ring = ocRingLight(localRing, axis, eye, sunDirection, width, globeAxes.y);
          // Point sources (0.30) in the ring's own frame, with the planet's shadow.
          if (ocPointLayers > 0. && ocPointCount > 0) ring.rgb += ocRingPointLight(localRing, axis, eye, width);
        }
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
  // Point sources: an explicit field in the ring's frame, else those of the globe it shadows when they light layers.
  let explicit: PointLightField | undefined
  const toRing = new THREE.Matrix4(), at = new THREE.Vector3(), u = material.uniforms
  material.onBeforeRender = () => {
    const globe = target?.surface.material.uniforms
    if (explicit) return
    if (!target || !globe || !(globe.ocPointLayers.value > 0) || !(globe.ocPointCount.value > 0)) {u.ocPointCount.value = 0; u.ocPointLayers.value = 0; return}
    // Globe-local radii to ring-local radii: both are scaled by the same equatorial display radius.
    toRing.copy(mesh.matrixWorld).invert().multiply(target.matrixWorld)
    const scale = Math.cbrt(Math.abs(toRing.determinant())) || 1, from = globe.ocPointLights.value as Float32Array
    const count = globe.ocPointCount.value as number
    for (let i = 0; i < count; i++) {
      at.set(from[4*i], from[4*i+1], from[4*i+2]).applyMatrix4(toRing)
      u.ocPointLights.value.set([at.x, at.y, at.z, from[4*i+3]*scale], 4*i)
    }
    u.ocPointColors.value.set(globe.ocPointColors.value)
    u.ocPointCount.value = count; u.ocPointLayers.value = 1
  }
  return {
    mesh, castOn,
    /**
     * Incandescent sources lighting the ring particles (0.30, docs/render-0300.md §2): `createPointLights` in the ring
     * mesh's own frame (XY the ring plane, +Z the pole, planet radii), any `layers` setting. Undefined: follow the
     * globe passed to `castOn` when its field has `layers`; otherwise none, as in 0.29.
     */
    setPointLights(field?: PointLightField) {
      explicit = field
      u.ocPointCount.value = field?.count ?? 0; u.ocPointLayers.value = field ? 1 : 0
      if (field) {u.ocPointLights.value.set(field.lights); u.ocPointColors.value.set(field.colors)}
    },
    /** The rings' own tone mapping (0.30, docs/render-0300.md §4), as `setMaterialToneMapping`; null follows the renderer. */
    setToneMapping(options: MaterialToneMapping | false | null) {setMaterialToneMapping(material, options)},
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
