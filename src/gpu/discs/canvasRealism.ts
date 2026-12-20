// Canvas fallback of the natural disc program's physical variant (0.49, docs/guides/realism.md): the same optics as
// `realismLighting` and `realismHalo` (discs/realism.ts), sample by sample on the CPU. `rasterPlanetDisc` calls this
// only for a disc with `realism`; every other disc keeps its 0.48 arithmetic.
//
// Frames, as the GPU: "view" vectors are in the disc's view axes (the eclipse axes), unit sphere at the origin;
// "world" vectors are the material frame of canvas.ts (the view axes without a lens). The display transform stays
// the Canvas fallback's own (ACES with gamma 2 rather than 2.2), so a Canvas picture matches the GPU in hue and
// structure, not to the byte.
import {eclipseVisibility, type EclipseField} from '../eclipse'
import {eclipseLight} from '../eclipseLight'
import {checkRealism, type PlanetRealism} from '../realism'
import {cpuAirScatter, cpuAirSegment, cpuAirSunTransmittance, prepareCpuAir, type CpuAir} from '../realism/airCpu'
import {cpuAirScatterGround} from '../realism/airGround'
import {fresnelDielectric, oceanGlint, oceanUniforms, WHITECAP_REFLECTANCE} from '../realism/ocean'
import {addNightEmission, nightUniforms, type EmissionMask} from '../realism/night'
import {cloudAlbedo, cloudOpticalDepth, cloudUniforms} from '../realism/clouds'
import {GLINT_ALPHA2} from '../glint'
import {clamp, mix, sampleGrid, smooth} from './canvasSample'

/** Per-disc state of the physical Canvas shading. */
export interface CanvasRealism {
  air?: CpuAir
  ocean?: ReturnType<typeof oceanUniforms>
  night?: {u: ReturnType<typeof nightUniforms>; mask: EmissionMask}
  cloud?: [number, number, number, number]
  eclipse?: EclipseField
  /** Toward the sun, view axes. */
  sun: readonly [number, number, number]
  /** Sun-visibility callback for the air under an eclipse. */
  visible?: (x: number, y: number, z: number) => number
  /** Display exposure (`PlanetRealism.exposure`). */
  exposure: number
}

export function prepareCanvasRealism(realism: PlanetRealism, sun: readonly [number, number, number], eclipse?: EclipseField): CanvasRealism {
  checkRealism(realism)
  const casters = eclipse && eclipse.count > 0 ? eclipse : undefined
  return {
    air: realism.air && prepareCpuAir(realism.air, realism.radiusM),
    ocean: realism.ocean && oceanUniforms(realism.ocean),
    night: realism.night && {u: nightUniforms(realism.night), mask: realism.night.mask},
    cloud: realism.clouds && cloudUniforms(realism.clouds, realism.radiusM),
    eclipse: casters, sun, exposure: realism.exposure ?? 1,
    visible: casters && ((x, y, z) => eclipseVisibility(casters, x, y, z)),
  }
}

/** Outer extent of the physical sky, radii (1 without air). */
export function realismExtent(realism: PlanetRealism | undefined) {
  const air = realism?.air
  return air && realism!.radiusM > 0 ? 1 + air.topM / realism!.radiusM : 1
}

const scatter = new Float64Array(6), sunT = new Float64Array(3), deckT = new Float64Array(3), shade = new Float64Array(3)
const nightAdd = new Float64Array(3), maskSample = new Float64Array(1), cloudSample = new Float64Array(4)

/**
 * The sky along one ray through the shell, ending on the sphere (as `realismHalo`): observer o, unit vector e toward
 * the observer, both in view axes. Linear radiance into out[0..2]; false when the ray misses the air.
 */
export function realismSky(S: CanvasRealism, ox: number, oy: number, oz: number, ex: number, ey: number, ez: number, out: Float64Array) {
  const a = S.air
  if (!a) return false
  const dx = -ex, dy = -ey, dz = -ez, b = ox * dx + oy * dy + oz * dz, disc = b * b - (ox * ox + oy * oy + oz * oz) + 1
  let far = 1e9
  if (disc > 0) {const t = -b - Math.sqrt(disc); if (t > 0) far = t}
  const seg = cpuAirSegment(a, ox, oy, oz, dx, dy, dz, far)
  if (!seg) return false
  cpuAirScatter(a, ox, oy, oz, dx, dy, dz, seg[0], seg[1], 16, S.sun[0], S.sun[1], S.sun[2], scatter, S.visible)
  out[0] = S.exposure * scatter[0]; out[1] = S.exposure * scatter[1]; out[2] = S.exposure * scatter[2]
  return true
}

/** One body sample of the physical variant. Every field is written by the caller before `realismSurface`. */
export interface RealismPixel {
  /** Linear albedo (already squared from the material colour). */
  r0: number; g0: number; b0: number
  water: number; spec: number; rough: number
  /** Cloud cover of the procedural map at this point (0 without one). */
  cloud: number
  /** Gas giant: no Lommel share. */
  gas: boolean
  /** Sample size in radii for the pixel-wide terminator. */
  px: number
  /** World frame: relief normal N, glint normal G (water-smoothed, wave-tilted), smooth normal V, light L, eye E. */
  N: Float64Array; G: Float64Array; V: Float64Array; L: Float64Array; E: Float64Array
  /** World frame: local east and north at the point. */
  east: Float64Array; north: Float64Array
  /** View axes: the surface point (= its normal) and the eye direction. */
  at: Float64Array; eye: Float64Array
  /** Eclipse axes point (the view point, or the tidal figure's). */
  q: Float64Array
  /** Body direction for map lookups (lon, lat in radians) and the deck reflectances along eye and sun (-1: none). */
  lon: number; lat: number
  deckEye: number; deckSun: number
  /** View axes: the deck points the eye's and the sun's rays cross (unit vectors). */
  capEye: Float64Array
  /** The illustrative film when no deck: cover along the eye and in the sun's direction (skyCover), or -1. */
  filmLayer: number; filmShadow: number
  /** Map clouds' tint (linear) for the illustrative cover. */
  tint: readonly number[]
}

export const createRealismPixel = (): RealismPixel => ({
  r0: 0, g0: 0, b0: 0, water: 0, spec: 0, rough: 1, cloud: 0, gas: false, px: 0,
  N: new Float64Array(3), G: new Float64Array(3), V: new Float64Array(3), L: new Float64Array(3), E: new Float64Array(3),
  east: new Float64Array(3), north: new Float64Array(3), at: new Float64Array(3), eye: new Float64Array(3), q: new Float64Array(3),
  lon: 0, lat: 0, deckEye: -1, deckSun: -1, capEye: new Float64Array(3), filmLayer: -1, filmShadow: -1, tint: [1, 1, 1],
})

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const LUMA = [.2126, .7152, .0722]

/**
 * Reflected and emitted light of a body sample into lit[0..2] (linear), up to the point lights and glow that the
 * caller adds. Returns the transmission of the cloud deck toward the eye (1 without one): the caller scales the
 * radiance it adds below the clouds by it.
 */
export function realismSurface(S: CanvasRealism, p: RealismPixel, lit: Float64Array) {
  const {N, V, L, E, at, eye} = p
  const facing = dot(V, L), muView = Math.max(0, dot(at, eye)), air = S.air
  if (air) cpuAirSunTransmittance(air, at[0], at[1], at[2], S.sun[0], S.sun[1], S.sun[2], sunT)
  else sunT[0] = sunT[1] = sunT[2] = 1
  const mu0 = Math.max(dot(N, L), 0)
  const lommel = Math.min(2 * mu0 / (mu0 + Math.max(muView, .05)), 1.25)
  const diffuse = mix(mu0, lommel, air || p.gas ? 0 : .45) * smooth(-p.px, p.px, facing)
  const foam = S.ocean ? clamp(p.water, 0, 1) * S.ocean.optics[1] : 0
  const r = mix(p.r0, WHITECAP_REFLECTANCE, foam), g = mix(p.g0, WHITECAP_REFLECTANCE, foam), b = mix(p.b0, WHITECAP_REFLECTANCE, foam)
  // Glint: the land lobe of the natural material; over water Cox–Munk (or the 0.28 GGX lobe without `ocean`).
  let hx = L[0] + E[0] * 1.00001, hy = L[1] + E[1] * 1.00001, hz = L[2] + E[2] * 1.00001
  const hl = Math.hypot(hx, hy, hz) || 1
  hx /= hl; hy /= hl; hz /= hl
  const G = p.G, a2 = Math.pow(Math.max(p.rough, .05), 4)
  const nh = Math.max(G[0] * hx + G[1] * hy + G[2] * hz, 0)
  const q = nh * nh * (a2 - 1) + 1, distribution = a2 / (Math.PI * q * q)
  const fresnel = mix(.04, .02, p.water) + .96 * Math.pow(1 - clamp(hx * E[0] + hy * E[1] + hz * E[2], 0, 1), 5)
  const nl = Math.max(dot(G, L), 0)
  const landGlint = p.spec * distribution * fresnel * .25 * nl
  let waterGlint: number
  if (S.ocean) waterGlint = (1 - foam) * oceanGlint(S.ocean, G, E, L, p.east, p.north)
  else {
    const wa2 = Math.max(GLINT_ALPHA2, a2), wq = nh * nh * (wa2 - 1) + 1, nv = Math.max(dot(G, E), 1e-3)
    const wv = .5 / (nl * Math.sqrt(nv * nv * (1 - wa2) + wa2) + nv * Math.sqrt(nl * nl * (1 - wa2) + wa2) + 1e-6)
    waterGlint = wa2 / (wq * wq) * fresnel * wv * nl
  }
  const glint = mix(landGlint, waterGlint, p.water) * smooth(-.02, .1, facing)
  let viewT = 1
  if (S.cloud) {
    // Two-stream deck: optical depths from the map, displaced shadow, the cloud top lit where the eye's ray crosses it.
    const [, gC, h, max] = S.cloud
    const Rv = Math.max(.8 * p.cloud, p.deckEye), Rs = Math.max(.8 * p.cloud, p.deckSun)
    const tauV = cloudOpticalDepth(Rv, gC, max), tauS = cloudOpticalDepth(Rs, gC, max), mu0g = Math.max(facing, 0)
    const ground = 1 - cloudAlbedo(tauS, mu0g, gC), direct = Math.exp(-tauS / Math.max(mu0g, .02))
    viewT = 1 - cloudAlbedo(tauV, Math.max(muView, .02), gC)
    const sinDip = Math.sqrt(h * (2 + h)) / (1 + h), cap = p.capEye
    const lift = clamp((dot(cap, S.sun) + sinDip) / (1 + sinDip), 0, 1)
    if (air) cpuAirSunTransmittance(air, cap[0] * (1 + h), cap[1] * (1 + h), cap[2] * (1 + h), S.sun[0], S.sun[1], S.sun[2], deckT)
    else deckT[0] = deckT[1] = deckT[2] = 1
    const top = cloudAlbedo(tauV, Math.max(lift, 1e-3), gC) * lift
    lit[0] = sunT[0] * (r * diffuse * ground + glint * direct) * viewT + deckT[0] * top
    lit[1] = sunT[1] * (g * diffuse * ground + glint * direct) * viewT + deckT[1] * top
    lit[2] = sunT[2] * (b * diffuse * ground + glint * direct) * viewT + deckT[2] * top
  } else {
    lit[0] = sunT[0] * (r * diffuse + glint); lit[1] = sunT[1] * (g * diffuse + glint); lit[2] = sunT[2] * (b * diffuse + glint)
    // The natural material's cloud cover, lit by the transmitted sun (as `illustrativeClouds` under the physical light).
    if (p.cloud > 0) {
      const cloudLight = clamp((facing + .12) / 1.12, 0, 1) * smooth(-.12, .05, facing)
      for (let c = 0; c < 3; c++) lit[c] = mix(lit[c] * (1 - .3 * p.cloud), p.tint[c] * (sunT[c] * cloudLight * 1.15 + .025), p.cloud)
      viewT *= 1 - p.cloud
    }
    if (p.filmLayer >= 0) {
      const layer = p.filmLayer, transmittance = 1 - .54 * smooth(-.065, .05, facing) * p.filmShadow
      const amount = layer * (1 + .54 * (1 - layer) * (1 - muView))
      const direct = (.075 + .93 * Math.max(facing, 0)) * smooth(-.062, .043, facing), noon = smooth(-.02, .16, facing)
      lit[0] = mix(lit[0] * transmittance, direct + .001, amount)
      lit[1] = mix(lit[1] * transmittance, direct * mix(.69, .99, noon) + .0013, amount)
      lit[2] = mix(lit[2] * transmittance, direct * mix(.48, .98, noon) + .002, amount)
      viewT *= 1 - layer
    }
  }
  // The sky in the sea, Fresnel at the view angle, along the mirror ray.
  if (S.ocean && air && p.water > 0) {
    const k = 2 * dot(eye, at), mx = k * at[0] - eye[0], my = k * at[1] - eye[1], mz = k * at[2] - eye[2]
    if (mx * at[0] + my * at[1] + mz * at[2] > 0) {
      const up = cpuAirSegment(air, at[0], at[1], at[2], mx, my, mz, 1e9)
      if (up) {
        cpuAirScatterGround(air, at[0], at[1], at[2], mx, my, mz, up[0], up[1], true, S.sun[0], S.sun[1], S.sun[2], scatter, S.visible)
        const w = viewT * clamp(p.water, 0, 1) * (1 - foam) * fresnelDielectric(muView, S.ocean.optics[0])
        lit[0] += w * scatter[0]; lit[1] += w * scatter[1]; lit[2] += w * scatter[2]
      }
    }
  }
  if (S.eclipse && facing > -.1) {
    eclipseLight(S.eclipse, p.q[0], p.q[1], p.q[2], shade)
    lit[0] *= shade[0]; lit[1] *= shade[1]; lit[2] *= shade[2]
  }
  if (S.night) {
    const {mask} = S.night
    sampleGrid(mask.data, mask.width, mask.height, 1, p.lon, -p.lat, maskSample)
    nightAdd[0] = nightAdd[1] = nightAdd[2] = 0
    addNightEmission(S.night.u, maskSample[0] / 255, facing, nightAdd)
    lit[0] += viewT * nightAdd[0]; lit[1] += viewT * nightAdd[1]; lit[2] += viewT * nightAdd[2]
  }
  return viewT
}

/**
 * Aerial perspective from the observer o (view axes) down to the ground at `depth` along the eye ray from the
 * observer: lit = lit·T + in-scatter. Returns the luminance of T (1 without air).
 */
export function realismAerial(S: CanvasRealism, ox: number, oy: number, oz: number, ex: number, ey: number, ez: number, far: number, lit: Float64Array) {
  const a = S.air
  if (!a) return 1
  const seg = cpuAirSegment(a, ox, oy, oz, -ex, -ey, -ez, far)
  if (!seg) return 1
  cpuAirScatterGround(a, ox, oy, oz, -ex, -ey, -ez, seg[0], seg[1], false, S.sun[0], S.sun[1], S.sun[2], scatter, S.visible)
  for (let c = 0; c < 3; c++) lit[c] = lit[c] * scatter[3 + c] + scatter[c]
  return LUMA[0] * scatter[3] + LUMA[1] * scatter[4] + LUMA[2] * scatter[5]
}

/**
 * Reflectance of a cloud image where a ray from the body direction n (body frame, unit) leaves through a deck at
 * height h (radii): linear luminance × alpha, as the GPU reads `cloudImageSample`. Writes the deck point into cap.
 */
export function deckReflectance(image: ImageData, nx: number, ny: number, nz: number, rx: number, ry: number, rz: number, h: number, cap: Float64Array) {
  const mu = Math.max(0, nx * rx + ny * ry + nz * rz), h2 = h * (2 + h), t = h2 / (Math.sqrt(mu * mu + h2) + mu)
  let x = nx + rx * t, y = ny + ry * t, z = nz + rz * t
  const l = Math.hypot(x, y, z) || 1
  x /= l; y /= l; z /= l
  cap[0] = x; cap[1] = y; cap[2] = z
  sampleGrid(image.data, image.width, image.height, 4, Math.atan2(x, z), -Math.atan2(y, Math.sqrt(x * x + z * z)), cloudSample)
  let luma = 0
  for (let c = 0; c < 3; c++) {
    const v = cloudSample[c] / 255
    luma += LUMA[c] * (v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4))
  }
  return luma * cloudSample[3] / 255
}
