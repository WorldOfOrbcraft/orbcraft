// three.js adapter of the universe modules (0.51, docs/guides/universe.md#three-适配): the multi-scale camera as a
// floating origin (the three camera stays at the origin and every object is placed at its float64 position minus
// the eye), star sprites with relative-to-eye positions, and planet LOD patches with the 0.49 air. Depth: create the
// renderer with `reversedDepthBuffer: true` (EXT_clip_control) or `logarithmicDepthBuffer: true`; the materials
// include three's depth chunks, so either works.
import * as THREE from 'three'
import {atmosphereUniforms} from '../gpu/atmosphereScattering'
import {patchFragmentGLSL, patchVertexGLSL, starDisplayUniforms, starFragmentGLSL, starVertexGLSL} from '../gpu/universe/shaders'
import type {StarPoints, UniversePlanet} from '../gpu/universe/renderer'
import {clipPlanes, type CameraBody, type DepthMode, type UniverseCamera} from '../universe/camera'
import {eyeHighLow, type Vec3d} from '../universe/precision'
import {starColourFast, type StarDisplay} from '../universe/photometry'
import {PARSEC_M} from '../universe/units'
import type {CubePatch} from '../terrain/cubeSphere'

/**
 * Puts a three camera at the origin with the universe camera's orientation, field of view and clip planes (from the
 * altitude over the nearest body). Objects are then placed with `placeRelativeToEye`. `depth` picks the planes:
 * 'reversed' for a renderer made with `reversedDepthBuffer`, 'logarithmic' for `logarithmicDepthBuffer`.
 */
export function applyUniverseCamera(target: THREE.PerspectiveCamera, camera: UniverseCamera, bodies: readonly CameraBody[] = [], depth: DepthMode = 'logarithmic') {
  const {altitudeM} = camera.scale(bodies)
  const planes = clipPlanes(altitudeM, depth)
  target.position.set(0, 0, 0)
  const q = camera.orientation
  target.quaternion.set(q[0], q[1], q[2], q[3])
  target.fov = camera.fovY * 180 / Math.PI
  target.aspect = camera.aspect
  target.near = planes.near
  // three needs a finite far plane; 10²⁷ m (beyond the observable universe) for an infinite one.
  target.far = Number.isFinite(planes.far) ? planes.far : 1e27
  target.updateProjectionMatrix()
  target.updateMatrixWorld(true)
  return planes
}

/** Places `object` at a float64 universe position relative to the eye (the floating origin). */
export function placeRelativeToEye(object: THREE.Object3D, position: Vec3d, camera: UniverseCamera) {
  object.position.set(position[0] - camera.position[0], position[1] - camera.position[1], position[2] - camera.position[2])
  return object
}

/** Star sprites (catalogue, procedural field or galaxy particles) as one `THREE.Points`, drawn first and without depth. */
export function createThreeStarField(points: StarPoints, display: StarDisplay = {}) {
  const n = points.count
  const high = new Float32Array(n * 3), low = new Float32Array(n * 3), colour = new Float32Array(n * 3), magnitude = new Float32Array(n)
  for (let i = 0; i < n * 3; i++) {const v = points.positionsPc[i], h = Math.fround(v); high[i] = h; low[i] = v - h}
  for (let i = 0; i < n; i++) {starColourFast(points.bv[i], colour, i * 3); magnitude[i] = points.absoluteMagnitude[i]}
  const geometry = new THREE.BufferGeometry()
  // three needs a `position` attribute to count vertices; the shader reads aHigh/aLow.
  geometry.setAttribute('position', new THREE.BufferAttribute(high, 3))
  geometry.setAttribute('aHigh', new THREE.BufferAttribute(high, 3))
  geometry.setAttribute('aLow', new THREE.BufferAttribute(low, 3))
  geometry.setAttribute('aColour', new THREE.BufferAttribute(colour, 3))
  geometry.setAttribute('aAbsMag', new THREE.BufferAttribute(magnitude, 1))
  const d = starDisplayUniforms(display)
  const uniforms: Record<string, THREE.IUniform> = {
    ocEyeHigh: {value: new THREE.Vector3()}, ocEyeLow: {value: new THREE.Vector3()},
    ocStarDisplay: {value: new THREE.Vector4(...d.display)}, ocStarShape: {value: new THREE.Vector4(...d.shape)},
    ocStarBeta: {value: new THREE.Vector2(...d.beta)}, ocStarGlare: {value: d.glare},
  }
  const material = new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: false,
    vertexShader: `${starVertexGLSL}
in vec3 aHigh; in vec3 aLow; in float aAbsMag; in vec3 aColour;
void main() {ocStar(aHigh, aLow, aAbsMag, aColour, viewMatrix, projectionMatrix);}`,
    fragmentShader: `${starFragmentGLSL}
void main() {
  if (vStarSize <= 0.) discard;
  gl_FragColor = vec4(ocStarFragment(gl_PointCoord, false), 1.);
  #include <colorspace_fragment>
}`,
  })
  const object = new THREE.Points(geometry, material)
  object.frustumCulled = false
  object.renderOrder = -1000
  object.name = 'universe:stars'
  const eye = new Float32Array(6)
  return {
    object,
    /** Sets the eye (and optionally new display settings) for the frame. */
    update(camera: UniverseCamera, next?: StarDisplay) {
      eyeHighLow([camera.position[0] / PARSEC_M, camera.position[1] / PARSEC_M, camera.position[2] / PARSEC_M], eye)
      uniforms.ocEyeHigh.value.set(eye[0], eye[1], eye[2]); uniforms.ocEyeLow.value.set(eye[3], eye[4], eye[5])
      if (next) {
        const u = starDisplayUniforms(next)
        uniforms.ocStarDisplay.value.set(...u.display); uniforms.ocStarShape.value.set(...u.shape)
        uniforms.ocStarBeta.value.set(...u.beta); uniforms.ocStarGlare.value = u.glare
      }
    },
    /** Bytes of the attribute arrays. */
    bytes: high.byteLength * 3 + magnitude.byteLength,
    dispose() {geometry.dispose(); material.dispose()},
  }
}

/**
 * A planet's LOD patches as a `THREE.Group` of meshes, one per patch, sharing one material. Each frame, pass the
 * patches from `CubeSphereLod.update` (with the eye in the body-fixed frame) to `update`; meshes of patches no
 * longer drawn are kept for `keepFrames` frames, then freed.
 */
export function createThreePlanetLod(planet: UniversePlanet, options: {keepFrames?: number} = {}) {
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  blank.needsUpdate = true
  let surface: THREE.Texture | undefined
  if (planet.surfaceImage) {
    surface = new THREE.Texture(planet.surfaceImage as HTMLImageElement)
    surface.wrapS = THREE.RepeatWrapping
    surface.colorSpace = THREE.NoColorSpace
    surface.needsUpdate = true
  }
  const R = planet.radiusM
  const air = planet.air ? atmosphereUniforms(planet.air, R) : undefined
  const uniforms: Record<string, THREE.IUniform> = {
    ocPatchEye: {value: new THREE.Vector3()}, ocPatchRadius: {value: R}, ocPatchAir: {value: air ? 1 : 0},
    ocAir: {value: air ? new THREE.Vector4(1, ...air.shape) : new THREE.Vector4(0, 1, 1, 1)},
    ocAirRayleigh: {value: new THREE.Vector3(...(air?.rayleigh ?? [0, 0, 0]))}, ocAirMie: {value: new THREE.Vector3(...(air?.mie ?? [0, 0, 0]))},
    ocAirSun: {value: new THREE.Vector3(1, 0, 0)}, ocAirOzone: {value: new THREE.Vector4()},
    ocAirLayer: {value: new THREE.Vector4(0, 0, air?.layer[2] ?? 0, air?.layer[3] ?? 0)}, ocAirTable: {value: blank},
    ocAlbedo: {value: new THREE.Vector3(...(planet.albedo ?? [.3, .3, .3]))}, ocSurface: {value: surface ?? blank},
    ocHasSurface: {value: surface ? 1 : 0}, ocExposure: {value: 1},
  }
  const material = new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide,
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${patchVertexGLSL}
in vec2 aUv;
void main() {
  ocPatchRelative(position, normal, aUv, mat3(modelMatrix), modelMatrix[3].xyz);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
${patchFragmentGLSL}
uniform vec3 ocAlbedo;
uniform sampler2D ocSurface;
uniform float ocHasSurface, ocExposure;
void main() {
  #include <logdepthbuf_fragment>
  vec3 albedo = ocHasSurface > .5 ? ocSrgbToLinear(texture(ocSurface, vPatchUv).rgb) : ocAlbedo;
  gl_FragColor = vec4(ocPatchRadiance(albedo) * ocExposure, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  })
  const group = new THREE.Group()
  group.name = 'universe:planet-lod'
  type Entry = {mesh: THREE.Mesh; patch: CubePatch; frame: number}
  const meshes = new Map<string, Entry>()
  let frame = 0
  const orientation = new THREE.Quaternion()
  {
    const m = planet.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
    orientation.setFromRotationMatrix(new THREE.Matrix4().set(m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, 0, 0, 0, 1))
  }
  const make = (p: CubePatch) => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(p.positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3))
    geometry.setAttribute('aUv', new THREE.BufferAttribute(p.uvs, 2))
    geometry.setIndex(new THREE.BufferAttribute(p.indices, 1))
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.quaternion.copy(orientation)
    return mesh
  }
  return {
    group,
    /** Places this frame's patches relative to the eye and sets the light, exposure and air. */
    update(camera: UniverseCamera, patches: readonly CubePatch[], sunDirection: Vec3d = [1, 0, 0], exposure = 1) {
      frame++
      const m = planet.orientation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]
      for (const p of patches) {
        let entry = meshes.get(p.key)
        if (entry && entry.patch !== p) {group.remove(entry.mesh); entry.mesh.geometry.dispose(); entry = undefined}
        if (!entry) {entry = {mesh: make(p), patch: p, frame}; meshes.set(p.key, entry); group.add(entry.mesh)}
        entry.frame = frame
        entry.mesh.visible = true
        const c = p.centre
        entry.mesh.position.set(
          planet.centre[0] + m[0] * c[0] + m[3] * c[1] + m[6] * c[2] - camera.position[0],
          planet.centre[1] + m[1] * c[0] + m[4] * c[1] + m[7] * c[2] - camera.position[1],
          planet.centre[2] + m[2] * c[0] + m[5] * c[1] + m[8] * c[2] - camera.position[2])
      }
      const keep = options.keepFrames ?? 120
      for (const [key, entry] of meshes) {
        if (entry.frame !== frame) entry.mesh.visible = false
        if (frame - entry.frame > keep) {group.remove(entry.mesh); entry.mesh.geometry.dispose(); meshes.delete(key)}
      }
      uniforms.ocPatchEye.value.set((camera.position[0] - planet.centre[0]) / R, (camera.position[1] - planet.centre[1]) / R, (camera.position[2] - planet.centre[2]) / R)
      uniforms.ocAirSun.value.set(sunDirection[0], sunDirection[1], sunDirection[2])
      uniforms.ocExposure.value = exposure
    },
    /** Bytes of the patch arrays currently held. */
    bytes() {
      let total = 0
      for (const {patch: p} of meshes.values()) total += p.positions.byteLength + p.normals.byteLength + p.uvs.byteLength + p.indices.byteLength
      return total
    },
    dispose() {
      for (const {mesh} of meshes.values()) mesh.geometry.dispose()
      meshes.clear(); group.clear(); material.dispose(); blank.dispose(); surface?.dispose()
    },
  }
}
