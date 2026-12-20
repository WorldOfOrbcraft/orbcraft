// The natural disc program's physical variant (0.49, docs/guides/realism.md): program bit 512, compiled only for a
// disc with `realism`. Every other variant keeps its 0.48 source to the byte (tests/unit/render-0490.spec.ts).
// Geometry: the disc's view space in body radii, the unit sphere at the origin, `light` toward the sun and `ocEye`
// toward the observer, as the rest of the program; the eclipse field and point lights share these axes.
import {atmosphereScatteringGLSL, atmosphereTable, atmosphereUniforms} from '../atmosphereScattering'
import {eclipseLightGLSL, bindEclipseLight} from '../eclipseLight'
import {oceanGLSL, oceanUniforms, WHITECAP_REFLECTANCE} from '../realism/ocean'
import {nightGLSL, nightUniforms} from '../realism/night'
import {cloudLayerGLSL, cloudUniforms} from '../realism/clouds'
import {checkRealism, type PlanetRealism} from '../realism'
import {discUnits} from './textureUnits'
import {GLINT_ALPHA2} from '../glint'
import {airGroundGLSL} from '../realism/airGround'

export const realismUniformNames = ['ocRealism', 'ocAir', 'ocAirRayleigh', 'ocAirMie', 'ocAirSun', 'ocAirOzone', 'ocAirLayer', 'ocAirTable',
  'ocOcean', 'ocOceanOptics', 'ocNight', 'ocNightColor', 'ocNightMask', 'ocCloud', 'ocLimbU', 'ocCasterAir[0]', 'ocExposure'] as const

/**
 * Features of a physical variant (0.50): each one compiled into the program only when a disc uses it. A program with
 * more features still draws a disc that uses fewer, as the uniforms (`ocRealism`) switch them off at run time; with
 * `REALISM_ALL` the source is the 0.49 source to the byte.
 */
export const REALISM_FEATURES = Object.freeze({air: 1, ocean: 2, night: 4, clouds: 8})
export const REALISM_ALL = 15

/** The features a disc's options use. */
export function realismFeatures(realism: PlanetRealism): number {
  return (realism.air ? REALISM_FEATURES.air : 0) | (realism.ocean ? REALISM_FEATURES.ocean : 0) |
    (realism.night ? REALISM_FEATURES.night : 0) | (realism.clouds ? REALISM_FEATURES.clouds : 0)
}

const has = (mask: number, feature: keyof typeof REALISM_FEATURES) => Boolean(mask & REALISM_FEATURES[feature])

/** Declarations and functions of the physical variant, after the eclipse and globe sampler code. */
export function realismHeaderFor(mask: number) {
  const air = has(mask, 'air'), night = has(mask, 'night')
  return `
uniform vec4 ocRealism; // air, ocean, night emission, cloud deck
uniform float ocExposure;
#define OC_AIR_SUN_VISIBLE(p) (ocCasterCount>0?ocVisibility(p):1.)
${air ? `${atmosphereScatteringGLSL}
${airGroundGLSL}
` : ''}${eclipseLightGLSL}
${has(mask, 'ocean') ? `${oceanGLSL}
` : ''}${night ? `${nightGLSL}
` : ''}${has(mask, 'clouds') ? `${cloudLayerGLSL}
` : ''}${night ? `uniform sampler2D ocNightMask;
float ocNightMaskSample(vec3 n){
  vec2 gx,gy;
  vec2 uv=ocGlobeGrad(n,ocGlobeDx,ocGlobeDy,vec2(textureSize(ocNightMask,0)),gx,gy);
  return textureGrad(ocNightMask,uv,gx,gy).r;
}
` : ''}${air ? `// The observer for the air: the lens eye, or a point beyond the shell top on the orthographic ray.
vec3 ocAirObserver() {return ocNearest + ocEye * (uLens.z > 0. ? ocAlong : ocAir.y + 1.);}
` : ''}`
}
export const realismHeader = /* @__PURE__ */ realismHeaderFor(REALISM_ALL)

/** The sky beside and over the limb, in place of the illustrative halo. Without the air only the brace that ends the
 * corona's block remains (the branch the uniform skips). */
export const realismHaloFor = (mask: number) => has(mask, 'air') ? realismHalo : '  }\n'
export const realismHalo = `  } else if (!star && ocRealism.x > 0. && r > 1. - 2. * px && r < ocAir.y) {
    // Single (and with the table, multiple) scattering along the whole ray through the shell, ending on the sphere.
    vec3 o = ocAirObserver(), d = -ocEye;
    float b = dot(o, d), disc = b * b - dot(o, o) + 1., far = 1e9;
    if (disc > 0.) {float t = -b - sqrt(disc); if (t > 0.) far = t;}
    vec2 seg = ocAirSegment(o, d, far);
    vec3 skyT;
    vec3 halo = toDisplay(ocExposure * ocAirScatter(o, d, seg.x, seg.y, 16, skyT)) * ocLimb;
    color = over(vec4(halo, max(halo.r, max(halo.g, halo.b))), color);
  }
`

/**
 * Physical photometry of the lit body, in place of the natural material's illustrative lighting block. A feature
 * left out of `mask` takes the branch its uniform takes when it is off, written out without the code it skips.
 */
export const realismLightingFor = (field: boolean, cloudFilm: string, mask: number) => {
  const air = has(mask, 'air'), ocean = has(mask, 'ocean'), night = has(mask, 'night'), clouds = has(mask, 'clouds')
  const illustrativeDeck = `        lit = sunT * (sunlit + glint);
${cloudFilm}
        // What the illustrative cover hides of the light added below it (night emission, point sources).
        viewT = 1. - cloud;
        if (hasCloudImage > 0.) viewT *= 1. - ocCloudCover(ocCloudRay(cloudAt, ocBodyRay(ocWorld(ocEye),c,s)));
`
  const plainGlint = `        float wa2 = max(${GLINT_ALPHA2.toFixed(6)}, pow(max(rough, .05), 4.0)), wq = nh * nh * (wa2 - 1.0) + 1.0;
        float nv = max(dot(specNormal, ocEye), 1e-3);
        float wv = .5 / (nl * sqrt(nv * nv * (1.0 - wa2) + wa2) + nv * sqrt(nl * nl * (1.0 - wa2) + wa2) + 1e-6);
        waterGlint = wa2 / (wq * wq) * fresnel * wv * nl;
`
  return `    if (!star) {
      vec3 normal = ocReliefNormal(n,slope,c,s);
      float facing = dot(view, light);
      bool air = ${air ? 'ocRealism.x > 0.' : 'false'};
      // Sunlight at the ground through the air: reddened toward the terminator, gone in the planet's shadow.
      vec3 sunT = ${air ? 'air ? ocAirSunTransmittance(at) : vec3(1.)' : 'vec3(1.)'};
      vec3 sunColor = sunT;
      float mu0 = max(dot(normal, light), 0.0);
      // A pixel-wide terminator; airless regolith keeps the natural material's Lommel–Seeliger share.
      float lommel = min(2.0 * mu0 / (mu0 + max(muView, .05)), 1.25);
      float diffuse = mix(mu0, lommel, (air ? 0. : .45) * (uBiome == 6 ? 0.0 : 1.0)) * smoothstep(-px, px, facing);
      vec3 base = toLinear(albedo);
      if (uBiome == 6) base *= mix(1.0, pow(max(muView, .0), .3), .45);
      // Whitecaps (Monahan & O'Muircheartaigh 1980) whiten that share of the open water (Koepke 1984: 0.22).
      float foam = ${ocean ? 'ocRealism.y > 0. ? clamp(water, 0., 1.) * ocOceanOptics.y : 0.' : '0.'};
      base = mix(base, vec3(${WHITECAP_REFLECTANCE}), foam);
      vec3 halfway = normalize(light + ocEye * 1.00001);
      vec3 glintNormal = normal, waveSlope = vec3(0.);
      ${field ? `if (ocFWave.w > 0.) {
        glintNormal = ocReliefNormal(n,slope-ocFWave.xyz,c,s);
        waveSlope = ocBodyToView(ocFWave.xyz,c,s) * ocFWave.w;
      }` : ''}
      vec3 specNormal = normalize(mix(glintNormal, view, water * .85) - waveSlope);
      float a2 = pow(max(rough, .05), 4.0);
      float nh = max(dot(specNormal, halfway), 0.0);
      float distribution = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
      float fresnel = mix(.04, .02, water) + .96 * pow(1.0 - clamp(dot(halfway,ocEye), 0.0, 1.0), 5.0);
      float nl = max(dot(specNormal, light), 0.0);
      float landGlint = spec * distribution * fresnel * .25 * nl;
      float waterGlint;
${ocean ? `      if (ocRealism.y > 0.) {
        // Cox–Munk slopes along and across the wind in the local east–north frame.
        vec3 eastBody = vec3(n.z, 0., -n.x) / max(length(n.xz), 1e-6);
        vec3 east = ocBodyToView(eastBody, c, s), north = ocBodyToView(cross(n, eastBody), c, s);
        waterGlint = (1. - foam) * ocOceanGlint(specNormal, ocEye, light, east, north);
      } else {
${plainGlint}      }
` : `      {
${plainGlint}      }
`}      float glint = mix(landGlint, waterGlint, water) * smoothstep(-.02, .1, facing);
      vec3 sunlit = base * diffuse;
      float cloudVeil = 0., viewT = 1.;
${clouds ? `      if (ocRealism.w > 0.) {
        // Two-stream deck (docs/guides/realism.md §4): optical depth from the map's brightness, the shadow where the
        // sun's ray crosses the deck, the cloud top lit at the deck point the eye's ray crosses.
        vec3 eyeLocal = ocBodyRay(ocWorld(ocEye),c,s), sunLocal = ocBodyRay(ocWorld(light),c,s);
        vec3 capBody = ocCloudDeck(cloudAt, eyeLocal);
        float Rv = .8 * cloud, Rs = .8 * cloud;
        if (hasCloudImage > 0.) {
          vec4 cv = cloudImageSample(capBody), cs = cloudImageSample(ocCloudDeck(cloudAt, sunLocal));
          Rv = max(Rv, cv.a * dot(cv.rgb, vec3(.2126,.7152,.0722)));
          Rs = max(Rs, cs.a * dot(cs.rgb, vec3(.2126,.7152,.0722)));
        }
        float tauV = ocCloudDepth(Rv), tauS = ocCloudDepth(Rs), mu0g = max(facing, 0.);
        lit = sunT * (sunlit * (1. - ocCloudAlbedo(tauS, mu0g)) + glint * exp(-tauS / max(mu0g, .02)));
        viewT = 1. - ocCloudAlbedo(tauV, max(muView, .02));
        vec3 capView = ocBodyToView(capBody, c, s);
        // A deck at height h sees the sun until it dips sin(dip) = √(h(2 + h))/(1 + h) below the local horizon.
        float sinDip = sqrt(ocCloud.z * (2. + ocCloud.z)) / (1. + ocCloud.z);
        float lift = clamp((dot(capView, light) + sinDip) / (1. + sinDip), 0., 1.);
        vec3 deckSun = ${air ? 'air ? ocAirSunTransmittance(capView * (1. + ocCloud.z)) : vec3(1.)' : 'vec3(1.)'};
        lit = lit * viewT + deckSun * (ocCloudAlbedo(tauV, max(lift, 1e-3)) * lift);
        cloudVeil = 1. - viewT;
        ${field ? 'groundTransmission *= viewT;' : ''}
      } else {
${illustrativeDeck}      }
` : `      {
${illustrativeDeck}      }
`}${ocean && air ? `      // The sky reflected by the sea, Fresnel at the view angle, along the mirror ray through the air.
      if (ocRealism.y > 0. && air && water > 0.) {
        vec3 mirror = reflect(-ocEye, view);
        if (dot(mirror, at) > 0.) {
          vec2 up = ocAirSegment(at, mirror, 1e9);
          vec3 skyT;
          lit += viewT * clamp(water, 0., 1.) * (1. - foam) * ocFresnel(muView, ocOceanOptics.x) * ocAirScatterGround(at, mirror, up.x, up.y, true, skyT);
        }
      }
` : ''}      if (uOptions.z > .5) lit *= ringShadow(at, light);
      // Limb-darkened penumbra and light refracted into the umbra by a caster's air (docs/guides/realism.md §5).
      if (ocCasterCount>0 && facing>-.1) lit *= ocEclipseLight(at);
${night ? `      if (ocRealism.z > 0.) lit += viewT * ocNightEmission(ocNightMaskSample(sampleAt), facing);
` : ''}      if (ocPointCount>0) lit += viewT * base * ocPointIrradiance(at, normal);
      lit += uBiome == 7 && glow < .5 ? toLinear(uAccent) * glow * .9 : lavaRamp(glow);
${air ? `      if (air) {
        // Aerial perspective from the observer to the ground.
        vec3 o = ocAirObserver();
        float far = (uLens.z > 0. ? ocAlong : ocAir.y + 1.) - depthView;
        vec2 seg = ocAirSegment(o, -ocEye, far);
        vec3 airT;
        vec3 inscatter = ocAirScatterGround(o, -ocEye, seg.x, seg.y, false, airT);
        lit = lit * airT + inscatter;
        ${field ? 'groundTransmission *= dot(airT, vec3(.2126,.7152,.0722));' : ''}
      }
` : ''}      lit *= ocExposure;
    }
`
}
/** The 0.49 lighting block: every feature. */
export const realismLighting = (field: boolean, cloudFilm: string) => realismLightingFor(field, cloudFilm, REALISM_ALL)

/** Uniform state of one disc for the physical variant: values, an optional table and the night mask. */
export interface RealismBinding {
  bind(gl: WebGL2RenderingContext, uniforms: Record<(typeof realismUniformNames)[number], WebGLUniformLocation | null>,
    realism: PlanetRealism, light: readonly [number, number, number], eclipse: Parameters<typeof bindEclipseLight>[2],
    night: boolean): void
  dispose(): void
}

/** Air tables as half-float textures, cached by parameters and radius. */
export function createRealismBinding(gl: WebGL2RenderingContext): RealismBinding {
  const tables = new Map<string, {texture: WebGLTexture; air: object}>()
  function table(realism: PlanetRealism) {
    const air = realism.air!, key = JSON.stringify([air, realism.radiusM])
    let entry = tables.get(key)
    if (entry) return entry.texture
    const {width, height, data} = atmosphereTable(air, realism.radiusM)
    const texture = gl.createTexture()
    if (!texture) return
    gl.activeTexture(gl.TEXTURE0 + discUnits.airTable)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // Half floats filter linearly on every WebGL 2 context; the table's values are well inside their range.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.FLOAT, data)
    if (tables.size >= 4) {const [first] = tables; gl.deleteTexture(first[1].texture); tables.delete(first[0])}
    tables.set(key, entry = {texture, air})
    return texture
  }
  return {
    bind(gl, u, realism, light, eclipse, night) {
      checkRealism(realism)
      const air = realism.air, ocean = realism.ocean, clouds = realism.clouds
      gl.uniform4f(u.ocRealism, +!!air, +!!ocean, +(night && !!realism.night), +!!clouds)
      gl.uniform1f(u.ocExposure, realism.exposure ?? 1)
      if (air) {
        const {shape, rayleigh, mie, ozone, layer} = atmosphereUniforms(air, realism.radiusM)
        gl.uniform4f(u.ocAir, 1, ...shape)
        gl.uniform3f(u.ocAirRayleigh, ...rayleigh)
        gl.uniform3f(u.ocAirMie, ...mie)
        gl.uniform3f(u.ocAirSun, ...light)
        gl.uniform4f(u.ocAirOzone, ...ozone, 0)
        gl.uniform4f(u.ocAirLayer, ...layer)
        gl.uniform1i(u.ocAirTable, discUnits.airTable)
        if (layer[0]) {
          const texture = table(realism)
          gl.activeTexture(gl.TEXTURE0 + discUnits.airTable)
          gl.bindTexture(gl.TEXTURE_2D, texture ?? null)
          if (!texture) gl.uniform4f(u.ocAirLayer, 0, 0, layer[2], layer[3])
        }
      }
      if (ocean) {
        const {slopes, optics} = oceanUniforms(ocean)
        gl.uniform4f(u.ocOcean, ...slopes)
        gl.uniform2f(u.ocOceanOptics, ...optics)
      }
      if (night && realism.night) {
        const {night: values, color} = nightUniforms(realism.night)
        gl.uniform4f(u.ocNight, ...values)
        gl.uniform3f(u.ocNightColor, ...color)
        gl.uniform1i(u.ocNightMask, discUnits.night)
      } else gl.uniform4f(u.ocNight, 0, 0, 0, 0)
      if (clouds) gl.uniform4f(u.ocCloud, ...cloudUniforms(clouds, realism.radiusM))
      bindEclipseLight(gl, u, eclipse)
    },
    dispose() {for (const {texture} of tables.values()) gl.deleteTexture(texture); tables.clear()},
  }
}
