import * as THREE from 'three'
import {resolveQuality, type QualityOptions} from '../core/quality'
import type {StellarObjectRecipe} from './recipes'

export type {StellarObjectRecipe}

type Appearance = StellarObjectRecipe['appearance']

const surfaces = {
  photosphere: {scale: 21, banding: 0, heat: .72, glow: .66, halo: 1.42},
  giant: {scale: 7, banding: .12, heat: .53, glow: .78, halo: 1.62},
  'brown-dwarf': {scale: 12, banding: .72, heat: .22, glow: .24, halo: 1.22},
  protostar: {scale: 10, banding: .3, heat: .47, glow: .45, halo: 1.38},
  'black-hole': {scale: 1, banding: 0, heat: 0, glow: .36, halo: 1.31},
  neutron: {scale: 18, banding: .14, heat: .9, glow: .8, halo: 1.38},
  pulsar: {scale: 16, banding: .3, heat: .88, glow: .74, halo: 1.38},
  toxic: {scale: 10, banding: .42, heat: .38, glow: .63, halo: 1.47},
  rift: {scale: 5, banding: 0, heat: .24, glow: .61, halo: 1.65},
} satisfies Record<Appearance, {scale: number; banding: number; heat: number; glow: number; halo: number}>

const vertexShader = `
varying vec3 vLocal;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vLocal = position;
  vNormal = normalize(normalMatrix * normal);
  vView = -view.xyz;
  gl_Position = projectionMatrix * view;
}`

const noise = `
float hash(vec3 p) {
  p = fract(p * .3183099 + vec3(.11, .37, .71)) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float grain(vec3 p) {
  vec3 cell = floor(p);
  vec3 t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  float a = mix(hash(cell), hash(cell + vec3(1,0,0)), t.x);
  float b = mix(hash(cell + vec3(0,1,0)), hash(cell + vec3(1,1,0)), t.x);
  float c = mix(hash(cell + vec3(0,0,1)), hash(cell + vec3(1,0,1)), t.x);
  float d = mix(hash(cell + vec3(0,1,1)), hash(cell + vec3(1,1,1)), t.x);
  return mix(mix(a,b,t.y), mix(c,d,t.y), t.z);
}`

/** A unit-radius local object. The host controls world scale and positioning. */
export function createStellarObject(recipe: StellarObjectRecipe, seed: number, quality?: QualityOptions) {
  const group = new THREE.Group()
  group.name = `stellar:${recipe.appearance}`
  const segments = resolveQuality(quality).sphereSegments
  const phase = (Math.imul(seed, 0x9e3779b1) >>> 0) / 4294967296
  const tint = new THREE.Color(recipe.color)
  const {scale, banding, heat, glow, halo} = surfaces[recipe.appearance]
  const materials = new Set<THREE.Material>()
  const geometries = new Set<THREE.BufferGeometry>()

  function mesh(name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
    const object = new THREE.Mesh(geometry, material)
    object.name = name
    // Halos, discs and beams can extend beyond the body's pickable surface.
    if (name !== 'photosphere') object.raycast = () => {}
    group.add(object)
    geometries.add(geometry)
    materials.add(material)
    return object
  }

  function shader(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, transparent = false) {
    return new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms, transparent, depthWrite: !transparent,
      blending: transparent ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
    })
  }

  const surface = recipe.appearance === 'black-hole'
    ? new THREE.MeshBasicMaterial({color: '#010103', toneMapped: false})
    : shader(`
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vView;
      uniform vec3 tint;
      uniform float scale, banding, heat, phase, rift;
      ${noise}
      void main() {
        vec3 direction = normalize(vLocal);
        vec3 seedOffset = vec3(phase * 91.0, phase * 53.0, phase * 31.0);
        float broad = grain(direction * scale * .28 + seedOffset);
        vec3 p = direction * scale + seedOffset + broad * 1.8;
        float convection = grain(p) * .66 + grain(p * 2.27) * .25 + grain(p * 4.8) * .09;
        float belts = .5 + .5 * sin(direction.y * 42.0 + broad * 5.2);
        float cells = mix(convection, belts, banding);
        float facing = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        vec3 colour = tint * (.22 + cells * (.94 + heat) + facing * .29);
        colour = mix(colour, vec3(1.0, .96, .90), heat * smoothstep(.50, .86, cells));
        float fracture = 1.0 - smoothstep(.012, .15, abs(convection - .49));
        colour = mix(colour, tint * (.045 + fracture * (1.1 + broad)), rift);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
      {tint: {value: tint}, scale: {value: scale}, banding: {value: banding}, heat: {value: heat},
        phase: {value: phase}, rift: {value: +(recipe.appearance === 'rift')}})
  mesh('photosphere', new THREE.SphereGeometry(1, segments, Math.ceil(segments / 2)), surface)

  const haloMaterial = shader(`
    varying vec3 vLocal;
    varying vec3 vNormal;
    varying vec3 vView;
    uniform vec3 tint;
    uniform float glow, phase;
    void main() {
      float facing = max(-dot(normalize(vNormal), normalize(vView)), 0.0);
      vec3 p = normalize(vLocal);
      float filaments = .82 + .18 * sin(32.0 * p.y + 9.0 * sin(p.x * 6.0 + phase * 8.0));
      gl_FragColor = vec4(tint, glow * filaments * pow(facing, 3.6));
      #include <colorspace_fragment>
    }`, {tint: {value: tint}, glow: {value: glow}, phase: {value: phase}}, true)
  haloMaterial.side = THREE.BackSide
  mesh('corona', new THREE.SphereGeometry(halo, segments, Math.ceil(segments / 4)), haloMaterial)

  if (recipe.appearance === 'protostar' || recipe.appearance === 'black-hole' || recipe.appearance === 'rift') {
    const isRift = recipe.appearance === 'rift'
    const inner = recipe.appearance === 'black-hole' ? 1.07 : 1.15
    const outer = isRift ? 2.2 : 2.8
    const discMaterial = shader(`
      varying vec3 vLocal;
      uniform vec3 tint;
      uniform float inner, outer, phase, rift;
      void main() {
        float distanceFromCenter = length(vLocal.xy);
        float radial = (distanceFromCenter - inner) / (outer - inner);
        float angle = atan(vLocal.y, vLocal.x);
        float wave = sin(radial * 74.0 - 3.0 * angle + phase * 6.283 + sin(angle * 7.0) * .42);
        float streams = .32 + .68 * smoothstep(-.8, 1.0, wave);
        float edge = smoothstep(0.0, .07, radial) * (1.0 - smoothstep(.30, 1.0, radial));
        float sweep = mix(.72 + .28 * cos(angle * 2.0), pow(abs(sin(angle * 2.0 + radial * 3.0)), 3.0), rift);
        vec3 colour = mix(tint, vec3(1.0, .83, .67), (1.0 - radial) * .38 * (1.0 - rift));
        gl_FragColor = vec4(colour, edge * streams * sweep);
        #include <colorspace_fragment>
      }`, {tint: {value: tint}, inner: {value: inner}, outer: {value: outer}, phase: {value: phase},
      rift: {value: +isRift}}, true)
    discMaterial.side = THREE.DoubleSide
    discMaterial.forceSinglePass = true
    const disc = mesh(isRift ? 'rift arcs' : 'accretion disc', new THREE.RingGeometry(inner, outer, segments, 1), discMaterial)
    disc.rotation.set(isRift ? .66 : 1.12, -.24 + phase * .48, isRift ? .56 : .08)
  }

  if (recipe.appearance === 'pulsar') {
    const length = 2.25
    const beamMaterial = shader(`
      varying vec3 vLocal;
      varying vec3 vNormal;
      varying vec3 vView;
      uniform vec3 tint;
      uniform float extent;
      void main() {
        float along = vLocal.y / extent + .5;
        float axis = abs(dot(normalize(vNormal), normalize(vView)));
        float fade = smoothstep(0.0, .12, along) * (1.0 - smoothstep(.62, 1.0, along));
        gl_FragColor = vec4(mix(tint, vec3(.82, .92, 1.0), pow(axis, 4.0)), fade * (.2 + .56 * axis));
        #include <colorspace_fragment>
      }`, {tint: {value: tint}, extent: {value: length}}, true)
    const geometry = new THREE.CylinderGeometry(.27, .065, length, Math.max(8, Math.ceil(segments / 8)), 1, true)
    const axis = new THREE.Vector3(.25 + phase * .22, 1, .12).normalize()
    for (const pole of [-1, 1]) {
      const beam = mesh('polar beam', geometry, beamMaterial)
      beam.position.copy(axis).multiplyScalar(pole * (.83 + length / 2))
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().multiplyScalar(pole))
    }
  }

  return Object.assign(group, {dispose() {
    group.removeFromParent()
    group.clear()
    for (const geometry of geometries) geometry.dispose()
    for (const material of materials) material.dispose()
    geometries.clear()
    materials.clear()
  }})
}
