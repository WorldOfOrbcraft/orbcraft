import * as THREE from 'three'
import {atmosphereScatteringGLSL} from '../gpu/atmosphereScattering'
import {eclipseGLSL} from '../gpu/eclipse'
import {pointLightUniformsGLSL} from '../gpu/pointLights'
import {trackEye} from './material'
import {syncAirDefines} from './airDefines'

/** Visual atmosphere shell; no atmospheric scattering or climate simulation. For a physically based limb and
 * aerial perspective use `PlanetObject.setAtmosphere` (docs/render-realism-0280.md). */
export function createAtmosphere(color = '#70b9ef', thickness = .035): THREE.Mesh {
  const material = new THREE.ShaderMaterial({uniforms: {tint: {value: new THREE.Color(color)}}, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 normalView;varying vec3 viewPosition;void main(){vec4 p=modelViewMatrix*vec4(position,1.);normalView=normalize(normalMatrix*normal);viewPosition=-p.xyz;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `uniform vec3 tint;varying vec3 normalView;varying vec3 viewPosition;void main(){float rim=pow(1.-abs(dot(normalize(normalView),normalize(viewPosition))),3.);gl_FragColor=vec4(tint,rim*.55);}`})
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1 + thickness, 64, 32), material)
  mesh.name = 'visual-atmosphere'; return mesh
}

/**
 * The sky seen beside the globe: single Rayleigh and Mie scattering along each view ray through the shell, ending at
 * the reference ellipsoid. Shares the scattering uniforms of a surface material (`ocAir*`, `inverseAxesSq`), so it
 * follows the same sun and parameters. Rendered from the back faces after the opaque globe, which hides the part
 * behind the planet; the surface material adds the same model in front of the ground. Additive, tone mapped like
 * the surface. Unit sphere in the planet's local frame; the caller scales it by the top radius.
 */
export function createScatteringShell(uniforms: Record<string, THREE.IUniform>) {
  const shared: Record<string, THREE.IUniform> = {}
  // The eclipse uniforms too: air inside a caster's shadow loses its sunlight (0.29).
  for (const name of ['ocAir', 'ocAirRayleigh', 'ocAirMie', 'ocAirSun', 'ocAirEye', 'ocAirOzone', 'ocAirLayer', 'ocAirTable', 'inverseAxesSq', 'ocFigure', 'lighting', 'solarLight',
    'ocSun', 'ocParallax', 'ocCasters', 'ocCasterCount', 'ocPointLights', 'ocPointColors', 'ocPointCount', 'ocPointLayers']) shared[name] = uniforms[name]
  const material = new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 vLocal, vToEye;
      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.);
        vToEye = (isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - world.xyz) * mat3(modelMatrix);
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      precision highp float;
      uniform vec3 ocAirEye, inverseAxesSq;
      uniform mat3 ocFigure;
      uniform float lighting, solarLight;
      varying vec3 vLocal, vToEye;
      #define OC_AIR_GROUND(n) inversesqrt(dot((ocFigure*(n))*(ocFigure*(n)),inverseAxesSq))
      ${eclipseGLSL}
      #define OC_AIR_SUN_VISIBLE(p) (ocCasterCount>0?ocVisibility(p):1.)
      // Point sources that light the layers scatter in the shell too (0.30, compiled in by syncAirDefines).
      #ifdef OC_AIR_POINT_LIGHTS
      ${pointLightUniformsGLSL}
      #endif
      ${atmosphereScatteringGLSL}
      void main() {
        if (ocAir.x <= 0. || lighting <= 0. || solarLight <= 0.) discard;
        vec3 p = vLocal * ocAir.y;
        vec3 eye, ray;
        if (isOrthographic) {ray = -normalize(vToEye); eye = p - ray * 4. * ocAir.y;}
        else {eye = ocAirEye; ray = normalize(p - eye);}
        // End the ray at the reference ellipsoid when it meets it.
        vec3 fr = ocFigure * ray, fe = ocFigure * eye;
        float a = dot(fr * fr, inverseAxesSq), b = dot(fr * fe, inverseAxesSq), c = dot(fe * fe, inverseAxesSq) - 1.;
        float disc = b * b - a * c, far = 1e9;
        if (disc > 0.) {float t = (-b - sqrt(disc)) / a; if (t > 0.) far = t;}
        vec2 seg = ocAirSegment(eye, ray, far);
        vec3 transmittance;
        gl_FragColor = vec4(ocAirScatter(eye, ray, seg.x, seg.y, 16, transmittance), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 48), material)
  mesh.name = 'scattering-atmosphere'
  mesh.raycast = () => {}
  material.onBeforeRender = (_renderer, _scene, camera) => {trackEye(uniforms.ocAirEye.value, camera, mesh.parent ?? mesh)}
  syncAirDefines(material, shared)
  return mesh
}
