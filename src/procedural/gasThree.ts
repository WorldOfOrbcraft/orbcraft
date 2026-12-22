import {
  BackSide, Color, DataTexture, DoubleSide, Group, LinearFilter, LinearMipmapLinearFilter,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, RepeatWrapping, RingGeometry, ShaderMaterial,
  SphereGeometry, SRGBColorSpace, Vector3,
} from 'three'
import {RAD} from '../core/angles'
import {renderGasSurface, type GasSurfaceParameters} from './gasSurface'

const sphereVertex = `
  varying vec2 gasUv;
  varying vec3 normalView, toEye;
  void main() {
    gasUv = uv;
    normalView = normalMatrix * normal;
    vec4 p = modelViewMatrix * vec4(position, 1.);
    toEye = -p.xyz;
    gl_Position = projectionMatrix * p;
  }`

function surfaceMaterial(map: DataTexture) {
  return new ShaderMaterial({
    uniforms: {bands: {value: map}, sun: {value: new Vector3()}, limb: {value: 0}},
    vertexShader: sphereVertex,
    fragmentShader: `
      uniform sampler2D bands;
      uniform vec3 sun;
      uniform float limb;
      varying vec2 gasUv;
      varying vec3 normalView, toEye;
      void main() {
        vec3 n = normalize(normalView);
        float diffuse = max(0., dot(n, sun));
        float facing = max(0., dot(n, normalize(toEye)));
        vec3 color = texture2D(bands, vec2(gasUv.x + .25, 1. - gasUv.y)).rgb;
        gl_FragColor = vec4(color * (.19 + .81 * diffuse) * (1. - .55 * limb * (1. - facing)), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

function atmosphereMaterial() {
  return new ShaderMaterial({
    side: BackSide, transparent: true, depthWrite: false,
    uniforms: {tint: {value: new Color()}, strength: {value: 0}},
    vertexShader: sphereVertex,
    fragmentShader: `
      uniform vec3 tint;
      uniform float strength;
      varying vec3 normalView, toEye;
      void main() {
        float rim = 1. - abs(dot(normalize(normalView), normalize(toEye)));
        gl_FragColor = vec4(tint, (1. - exp(-strength)) * rim * rim * rim);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

function ringGeometry(inner: number, outer: number, segments: number) {
  const geometry = new RingGeometry(inner, outer, segments)
  const uv = geometry.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, i <= segments ? 0 : 1, 0.5)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

function ringTexture() {
  const width = 256
  const bytes = new Uint8Array(width * 4)
  for (let i = 0; i < width; i++) {
    const t = i / (width - 1)
    const density = 0.58 + 0.18 * Math.sin(t * 24) + 0.12 * Math.cos(t * 83) + 0.07 * Math.sin(t * 205)
    const gap = 1 - 0.94 * Math.exp(-((t - 0.72) ** 2) / 0.00015)
    const taper = Math.min(1, t * 24, (1 - t) * 38)
    const shade = Math.round(255 * (0.45 + 0.55 * density))
    bytes.set([shade, shade, shade, Math.round(255 * density * gap * taper)], 4 * i)
  }
  const texture = new DataTexture(bytes, width, 1)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

export function createGasMeshes(
  segments: number, width: number, baked: boolean, layers: {atmosphere?: boolean; rings?: boolean} = {},
) {
  const group = new Group()
  const axis = new Group()
  group.add(axis)
  const height = Math.max(1, Math.floor(width / 2))
  const bytes = new Uint8Array(width * height * 4)
  const map = new DataTexture(bytes, width, height)
  map.colorSpace = SRGBColorSpace
  // SphereGeometry puts +Z at u=.25 and north at v=1. The raster puts the prime meridian at u=.5 and north in row 0.
  map.offset.x = 0.25
  map.repeat.y = -1
  map.offset.y = 1
  map.wrapS = RepeatWrapping
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.generateMipmaps = true
  const material = baked ? new MeshStandardMaterial({map, roughness: 1}) : surfaceMaterial(map)
  const sphere = new Mesh(new SphereGeometry(1, segments, Math.max(2, Math.ceil(segments / 2))), material)
  sphere.name = 'GasPlanet_Surface'
  axis.add(sphere)
  let rim: Mesh<SphereGeometry, ShaderMaterial> | undefined
  let ring: Mesh<RingGeometry, MeshBasicMaterial> | undefined
  let ringMap: DataTexture | undefined
  let inner = 0, outer = 0
  let disposed = false

  function configure(params: GasSurfaceParameters) {
    axis.scale.setScalar(params.radius)
    axis.rotation.z = params.gasTilt * RAD
    if (material instanceof ShaderMaterial) material.uniforms.limb.value = params.gasLimb
    const showRim = layers.atmosphere !== false && params.gasAtmoStrength > 0
    if (showRim && !rim) {
      rim = new Mesh(new SphereGeometry(1, Math.min(segments, 64), Math.min(Math.ceil(segments / 2), 32)), atmosphereMaterial())
      rim.name = 'GasPlanet_Atmosphere'
      axis.add(rim)
    }
    if (rim) {
      rim.visible = showRim
      rim.scale.setScalar(1.012 + 0.045 * params.gasAtmoHaze)
      rim.material.uniforms.tint.value.setRGB(...params.gasAtmoColor, SRGBColorSpace)
      rim.material.uniforms.strength.value = params.gasAtmoStrength * (0.7 + params.gasAtmoHaze)
    }
    const showRing = layers.rings !== false && params.gasRingsEnabled && params.gasRingOpacity > 0 && params.gasRingOuter > params.gasRingInner
    if (showRing) {
      if (!ring) {
        ringMap = ringTexture()
        ring = new Mesh(ringGeometry(params.gasRingInner, params.gasRingOuter, segments), new MeshBasicMaterial({
          map: ringMap, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
        }))
        ring.name = 'GasPlanet_Rings'
        axis.add(ring)
      } else if (inner !== params.gasRingInner || outer !== params.gasRingOuter) {
        ring.geometry.dispose()
        ring.geometry = ringGeometry(params.gasRingInner, params.gasRingOuter, segments)
      }
      inner = params.gasRingInner
      outer = params.gasRingOuter
      ring.material.color.setRGB(...params.gasRingColor, SRGBColorSpace)
      ring.material.opacity = params.gasRingOpacity
    }
    if (ring) ring.visible = showRing
  }

  function paint(params: GasSurfaceParameters, time: number) {
    renderGasSurface(params, time, width, height, bytes)
    map.needsUpdate = true
  }

  function dispose() {
    if (disposed) return
    disposed = true
    sphere.geometry.dispose()
    sphere.material.dispose()
    map.dispose()
    if (rim) {
      rim.geometry.dispose()
      rim.material.dispose()
    }
    if (ring) {
      ring.geometry.dispose()
      ring.material.dispose()
      ringMap?.dispose()
    }
    axis.clear()
    group.clear()
  }

  function setPass(sunView: Vector3, depthTest: boolean, depthWrite: boolean, toneMapped: boolean) {
    if (material instanceof ShaderMaterial) material.uniforms.sun.value.copy(sunView)
    material.depthWrite = depthWrite
    for (const mesh of [sphere, rim, ring]) {
      if (!mesh) continue
      mesh.material.depthTest = depthTest
      if (mesh.material.toneMapped !== toneMapped) {
        mesh.material.toneMapped = toneMapped
        mesh.material.needsUpdate = true
      }
    }
  }

  return {group, configure, paint, setPass, dispose}
}
