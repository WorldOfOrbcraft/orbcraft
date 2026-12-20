// The 0.49 optics of the Three globe (docs/guides/realism.md): the same Cox–Munk ocean, night emission, two-stream
// cloud deck and eclipse light as the natural disc program, in the surface material's body-fixed frame. Each option
// compiles its code into the fragment source only while it is on; with none of them the source is the 0.48 text to
// the byte, so the default picture cannot change (tests/unit/render-0490.spec.ts holds the hash).
import * as THREE from 'three'
import {oceanGLSL, oceanUniforms, WHITECAP_REFLECTANCE, type OceanSurface} from '../gpu/realism/ocean'
import {checkEmissionMask, nightGLSL, nightUniforms, type NightEmission} from '../gpu/realism/night'
import {cloudLayerGLSL, cloudUniforms, type CloudLayer} from '../gpu/realism/clouds'
import {eclipseLightGLSL} from '../gpu/eclipseLight'
import {airGroundGLSL} from '../gpu/realism/airGround'
import type {EclipseField} from '../gpu/eclipse'

/** Which 0.49 options the fragment is compiled with. */
export interface ThreeRealismFlags {ocean: boolean; night: boolean; clouds: boolean; eclipse: boolean}

/** Declarations after the atmosphere code: empty when every option is off. */
export function threeRealismHeader(R: ThreeRealismFlags) {
  if (!R.ocean && !R.night && !R.clouds && !R.eclipse) return ''
  return `
    // 0.49 optics (docs/guides/realism.md).
    ${R.ocean ? oceanGLSL + airGroundGLSL : ''}${R.clouds ? cloudLayerGLSL : ''}${R.eclipse ? eclipseLightGLSL : ''}${R.night ? `${nightGLSL}
    uniform sampler2D ocNightMask;
    float ocNightMaskSample(vec3 n){vec2 gx,gy;vec2 uv=ocGlobeGrad(n,dFdx(n),dFdy(n),vec2(textureSize(ocNightMask,0)),gx,gy);return textureGrad(ocNightMask,uv,gx,gy).r;}` : ''}`
}

/** Sea glint (inside the solar lighting block): Cox–Munk on the ellipsoid normal, whitecaps, the sky in the sea. */
export const THREE_OCEAN = `float foam=clamp(water,0.,1.)*ocOceanOptics.y;
        if(water>0.){
          vec3 v=normalize(cloudEye),wn=normalize(baseNormal);
          vec3 east=vec3(wn.z,0.,-wn.x)/max(length(wn.xz),1e-6),north=cross(wn,east);
          glint=sunlight*(water*(1.-foam)*ocOceanGlint(wn,v,lightDirection,east,north));
          // The sky reflected by the sea, Fresnel at the view angle, along the mirror ray through the air.
          if(ocAir.x>0.){
            vec3 p=n*(ref+radialOffset),mirror=reflect(-v,wn);
            if(dot(mirror,p)>0.){vec2 up=ocAirSegment(p,mirror,1e9);vec3 skyT;glint+=water*(1.-foam)*ocFresnel(dot(wn,v),ocOceanOptics.x)*ocAirScatterGround(p,mirror,up.x,up.y,true,skyT);}
          }
        }
        color=mix(color,vec3(${WHITECAP_REFLECTANCE}),foam);`

/** The deck's shadow where the sun's ray crosses it: (1 − R) of the light, e^{−τ/μ₀} of the direct beam for the glint. */
export const THREE_DECK_SHADOW = `float deckGround=1.,deckDirect=1.;
        if(hasCloudImage>0.){
          vec4 cs=cloudImageSample(ocCloudDeck(n,lightDirection));
          float tauS=ocCloudDepth(cs.a*dot(cs.rgb,vec3(.2126,.7152,.0722))),m0=max(dot(n,lightDirection),0.);
          deckGround=1.-ocCloudAlbedo(tauS,m0);deckDirect=exp(-tauS/max(m0,.02));
        }
        color=color*(.002+.998*flux*sunlight*deckGround)+glint*deckDirect;`

/** The cloud top over the ground, where the eye's ray crosses the deck (in place of the illustrative film). */
export const THREE_DECK_TOP = `    float cloudVeil=0.;
    if(hasCloudImage>0.){
      vec3 v=normalize(cloudEye),L=lighting>0.?lightDirection:n,cap=ocCloudDeck(n,v);
      vec4 cv=cloudImageSample(cap);
      float tauV=ocCloudDepth(cv.a*dot(cv.rgb,vec3(.2126,.7152,.0722)));
      viewT=1.-ocCloudAlbedo(tauV,max(dot(n,v),.02));
      float sinDip=sqrt(ocCloud.z*(2.+ocCloud.z))/(1.+ocCloud.z),lift=clamp((dot(cap,L)+sinDip)/(1.+sinDip),0.,1.);
      vec3 deckSun=ocAir.x>0.&&solarLight>0.?ocAirSunTransmittance(cap*(OC_AIR_GROUND(cap)*(1.+ocCloud.z))):vec3(1.);
      color=color*viewT+deckSun*(ocCloudAlbedo(tauV,max(lift,1e-3))*lift);
      cloudVeil=1.-viewT;
    }
`

/** Uniforms of the 0.49 options (unused by a program compiled without them). */
export function threeRealismUniforms(empty: THREE.Texture): Record<string, THREE.IUniform> {
  return {
    ocOcean: {value: new THREE.Vector4()}, ocOceanOptics: {value: new THREE.Vector2(1.34, 0)},
    ocNight: {value: new THREE.Vector4()}, ocNightColor: {value: new THREE.Vector3()}, ocNightMask: {value: empty},
    ocCloud: {value: new THREE.Vector4(0, .85, .001, 256)},
    ocLimbU: {value: 0}, ocCasterAir: {value: new Float32Array(32)},
  }
}

/** Setters for the options; each recompiles the fragment once when it switches an option on or off. */
export function createThreeRealism(material: THREE.ShaderMaterial, uniforms: Record<string, THREE.IUniform>, flags: ThreeRealismFlags,
  fragment: (flags: ThreeRealismFlags) => string, empty: THREE.Texture) {
  let night: THREE.DataTexture | undefined
  function sync() {
    const source = fragment(flags)
    if (source !== material.fragmentShader) {material.fragmentShader = source; material.needsUpdate = true}
  }
  return {
    /** Cox–Munk glint, exact Fresnel, whitecaps and (with the air) the sky in the sea over the water mask, or null. */
    setOcean(ocean: OceanSurface | null) {
      if (ocean) {
        const {slopes, optics} = oceanUniforms(ocean)
        uniforms.ocOcean.value.set(...slopes); uniforms.ocOceanOptics.value.set(...optics)
      }
      flags.ocean = !!ocean
      sync()
    },
    /** City lights or thermal glow from a mask (registered like the water mask), or null. The mask is not copied. */
    setNightEmission(emission: NightEmission | null) {
      if (emission) {
        checkEmissionMask(emission.mask)
        const {night: values, color} = nightUniforms(emission)
        uniforms.ocNight.value.set(...values); uniforms.ocNightColor.value.set(...color)
        const {mask} = emission
        if (night?.image.data !== mask.data || night.image.width !== mask.width) {
          night?.dispose()
          night = new THREE.DataTexture(mask.data, mask.width, mask.height, THREE.RedFormat, THREE.UnsignedByteType)
          night.unpackAlignment = 1
          night.wrapS = THREE.RepeatWrapping
          night.magFilter = THREE.LinearFilter; night.minFilter = THREE.LinearMipmapLinearFilter; night.generateMipmaps = true
          night.needsUpdate = true
        }
        uniforms.ocNightMask.value = night
      } else {
        night?.dispose(); night = undefined
        uniforms.ocNightMask.value = empty
      }
      flags.night = !!emission
      sync()
    },
    /** A two-stream deck over the cloud image (in place of the illustrative film), or null. */
    setCloudLayer(clouds: CloudLayer | null, radiusM: number) {
      if (clouds) uniforms.ocCloud.value.set(...cloudUniforms(clouds, radiusM))
      flags.clouds = !!clouds
      sync()
    },
    /** The limb darkening and refraction of a field made with them (`createEclipseField` options and caster air). */
    setEclipseLight(field?: EclipseField) {
      uniforms.ocLimbU.value = field?.limb ?? 0
      const air = uniforms.ocCasterAir.value as Float32Array
      air.fill(0)
      if (field?.refraction) air.set(field.refraction.subarray(0, air.length))
      flags.eclipse = !!field && (!!field.limb || !!field.refraction)
      sync()
    },
    dispose() {night?.dispose(); night = undefined},
  }
}
