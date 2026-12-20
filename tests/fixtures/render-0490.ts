// Page for tests/browser/render-0490.spec.ts (docs/guides/realism.md): synthetic planets drawn through the natural
// disc program, the Canvas fallback and the Three globe. `render0490Defaults` draws scenes without any 0.49 option and
// hashes the pixels, so the spec can hold them equal to the output of the 0.48 source; `render0490Realism` draws each
// 0.49 feature on and off and returns pixel metrics. No data packs: every image is generated here.
import * as THREE from 'three'
import * as Discs from '../../src/gpu/planetDiscs'
import {rasterPlanetDisc} from '../../src/gpu/discs/canvas'
import * as Planet from '../../src/three/PlanetObject'
import * as Eclipse from '../../src/gpu/eclipse'
import * as Realism from '../../src/gpu/realism'
import './render-0490-types'

const W = 192, H = 192
const fnv = (bytes: ArrayLike<number>) => {
  let h = 0x811c9dc5
  for (let i = 0; i < bytes.length; i++) {h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0}
  return h.toString(16).padStart(8, '0')
}

// ---------------------------------------------------------------- synthetic globe data
const MW = 256, MH = 128
function field(x: number, y: number) {
  const lon = (x + .5) / MW * 2 * Math.PI - Math.PI, lat = Math.PI / 2 - (y + .5) / MH * Math.PI
  return Math.sin(3 * lon) * Math.cos(2 * lat) + .6 * Math.sin(5 * lon + 1.3) * Math.sin(3 * lat + .4) + .25 * Math.cos(9 * lon - 2 * lat)
}
const landAt = (x: number, y: number) => field(x, y) > .35
async function bitmap(fill: (x: number, y: number, out: Uint8ClampedArray, o: number) => void) {
  const image = new ImageData(MW, MH)
  for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) fill(x, y, image.data, 4 * (x + MW * y))
  return createImageBitmap(image)
}
const surface = bitmap((x, y, d, o) => {
  const land = landAt(x, y), polar = Math.abs(y - MH / 2) > MH * .42
  const c = polar ? [235, 240, 245] : land ? [118 + 30 * Math.sin(x * .2), 104, 70] : [18, 42, 92]
  d.set([c[0], c[1], c[2], 255], o)
})
const clouds = bitmap((x, y, d, o) => {
  const v = Math.max(0, Math.sin(x * .11 + 2 * Math.sin(y * .09)) * Math.cos(y * .23 - x * .03))
  const b = Math.round(255 * Math.min(1, v * 1.4))
  d.set([b, b, b, 255], o)
})
// Night lights: towns along the coasts and in the land's interior, one byte per cell.
const lights = Realism.createEmissionMask({width: MW, height: MH, data: new Uint8Array(MW * MH).map((_, i) => {
  const x = i % MW, y = Math.floor(i / MW)
  return landAt(x, y) && Math.abs(y - MH / 2) < MH * .35 && (x * 7 + y * 13) % 5 < 2 ? 255 : 0
})})
const water = {width: MW, height: MH, data: new Uint8Array(MW * MH).map((_, i) => landAt(i % MW, Math.floor(i / MW)) || Math.abs(Math.floor(i / MW) - MH / 2) > MH * .42 ? 0 : 255)}
// ---------------------------------------------------------------- shared geometry
const light: [number, number, number] = (() => {const v = [.62, .28, .73]; const l = Math.hypot(...v); return v.map(c => c / l) as [number, number, number]})()
const crescent: [number, number, number] = (() => {const v = [.82, .12, -.56]; const l = Math.hypot(...v); return v.map(c => c / l) as [number, number, number]})()
// A moon in front of the disc toward the sun, in disc radii (the eclipse axes are the view axes).
function moonField(sun: readonly number[], options?: Parameters<typeof Eclipse.createEclipseField>[3]) {
  const at = 40, off = [.25, -.1, 0]
  return Eclipse.createEclipseField(1, {x: sun[0], y: sun[1], z: sun[2], angularRadius: .00465},
    [{x: sun[0] * at + off[0], y: sun[1] * at + off[1], z: sun[2] * at + off[2], radius: .27}], options)!
}

async function earthDisc(extra: Record<string, unknown> = {}) {
  return {x: W / 2, y: H / 2, radius: W * .36, light, natural: true, seed: 3, angle: .4, pitch: .12,
    biome: 'ocean' as const, color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48,
    surfaceImage: await surface, opaqueSurface: true, surfaceWater: water, cloudImage: await clouds, ...extra}
}
const discCanvas = document.createElement('canvas')
discCanvas.width = W; discCanvas.height = H
let discs: ReturnType<typeof Discs.createPlanetDiscs>
async function discPixels(bodies: Discs.PlanetDisc[]) {
  discs ??= Discs.createPlanetDiscs(discCanvas)
  if (!discs) throw Error('no WebGL 2')
  const gl = discCanvas.getContext('webgl2')!
  let drawn = discs.render(bodies, 1)
  for (let i = 0; i < 3000 && (discs.pending() || !drawn); i++) {await new Promise(r => setTimeout(r, 10)); drawn = discs.render(bodies, 1)}
  discs.render(bodies, 1)
  const px = new Uint8Array(W * H * 4)
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px)
  return px
}
async function discTime(bodies: Discs.PlanetDisc[], frames = 6) {
  await discPixels(bodies)
  const gl = discCanvas.getContext('webgl2')!, px = new Uint8Array(4), times: number[] = []
  for (let i = 0; i < frames; i++) {const t = performance.now(); discs!.render(bodies, 1); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); times.push(performance.now() - t)}
  return median(times)
}
const median = (v: number[]) => +[...v].sort((a, b) => a - b)[v.length >> 1].toFixed(2)
function canvasPixels(disc: Discs.PlanetDisc) {
  const raster = {left: 0, top: 0, width: W, height: H, step: 1}
  const out = new Uint8ClampedArray(W * H * 4)
  rasterPlanetDisc(disc, raster, out)
  return out
}
function canvasTime(disc: Discs.PlanetDisc, frames = 4) {
  canvasPixels(disc)
  const times: number[] = []
  for (let i = 0; i < frames; i++) {const t = performance.now(); canvasPixels(disc); times.push(performance.now() - t)}
  return median(times)
}

let three: THREE.WebGLRenderer | undefined
function renderer() {
  if (!three) {
    three = new THREE.WebGLRenderer({antialias: false, preserveDrawingBuffer: true})
    three.setPixelRatio(1); three.setSize(W, H, false)
  }
  three.toneMapping = THREE.ACESFilmicToneMapping
  three.toneMappingExposure = 1
  return three
}
async function earthGlobe() {
  const planet = new Planet.PlanetObject({id: 'earth', name: 'Earth', radiusM: 6378137, coordinates: 'body-fixed-east-north-degrees'})
  planet.setStyle(0, 0, true)
  planet.setPhotometry('solar')
  planet.setSurfaceImage(await surface)
  planet.setCloudImage(await clouds)
  planet.setWaterMask(water)
  planet.setAtmosphere()
  planet.setLightDirection(new THREE.Vector3(...light))
  return planet
}
function threePixels(planet: THREE.Object3D, exposure = 1) {
  const r = renderer(), scene = new THREE.Scene()
  r.toneMappingExposure = exposure
  scene.background = new THREE.Color('#000000')
  scene.add(planet); scene.updateMatrixWorld(true)
  const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
  camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
  r.render(scene, camera)
  const gl = r.getContext(), px = new Uint8Array(W * H * 4)
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px)
  const times: number[] = [], probe = new Uint8Array(4)
  for (let i = 0; i < 4; i++) {const t = performance.now(); r.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe); times.push(performance.now() - t)}
  scene.remove(planet)
  return {px, ms: median(times)}
}

window.render0490Defaults = async () => {
  const out: Record<string, string> = {}
  out.discNatural = fnv(await discPixels([await earthDisc()]))
  out.discEclipse = fnv(await discPixels([await earthDisc({eclipse: moonField(light)})]))
  out.discBasic = fnv(await discPixels([{x: W / 2, y: H / 2, radius: W * .36, seed: 5, angle: .2, biome: 'desert', color: '#b58a5a', accent: '#e6c79a', shadow: '#4a3420', atmosphere: .3, light}]))
  out.canvasNatural = fnv(canvasPixels(await earthDisc()))
  out.canvasEclipse = fnv(canvasPixels(await earthDisc({eclipse: moonField(light)})))
  const globe = await earthGlobe()
  out.three = fnv(threePixels(globe).px)
  globe.setEclipse(moonField(light))
  out.threeEclipse = fnv(threePixels(globe).px)
  globe.dispose()
  return out
}

// ---------------------------------------------------------------- 0.49 realism scenes and metrics
const EARTH_R = 6371e3, MOON_R = 1737.4e3
const air = Realism.EARTH_ATMOSPHERE
const LIGHTS_GAIN = 2e5 // an authored exposure for the night side (the physical level is ~2 × 10⁻⁶)
type Pixels = ArrayLike<number>
/** Facing toward the sun of the pixel's sphere point (orthographic), or NaN outside the body. flip: rows from the bottom. */
function facingAt(i: number, j: number, radiusPx: number, flip: boolean, sun = light) {
  const x = (i + .5 - W / 2) / radiusPx, y = flip ? (j + .5 - H / 2) / radiusPx : (H / 2 - j - .5) / radiusPx, d2 = x * x + y * y
  if (d2 > .97 * .97) return NaN
  return x * sun[0] + y * sun[1] + Math.sqrt(1 - d2) * sun[2]
}
const luma = (p: Pixels, o: number) => .2126 * p[o] + .7152 * p[o + 1] + .0722 * p[o + 2]
/** Mean RGB over the pixels whose sphere point satisfies `keep(facing)`. */
function meanWhere(p: Pixels, radiusPx: number, flip: boolean, keep: (facing: number) => boolean, sun = light) {
  let r = 0, g = 0, b = 0, n = 0
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const f = facingAt(i, j, radiusPx, flip, sun)
    if (Number.isNaN(f) || !keep(f)) continue
    const o = 4 * (j * W + i)
    r += p[o]; g += p[o + 1]; b += p[o + 2]; n++
  }
  return n ? [r / n, g / n, b / n].map(v => +v.toFixed(2)) : [0, 0, 0]
}
/** Mean RGB over the ring just outside the body on the sunlit side (the limb glow), and its pixel count. */
function limbRing(p: Pixels, radiusPx: number, flip: boolean, sun = light) {
  let r = 0, g = 0, b = 0, n = 0, lit = 0
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i + .5 - W / 2) / radiusPx, y = flip ? (j + .5 - H / 2) / radiusPx : (H / 2 - j - .5) / radiusPx, d = Math.hypot(x, y)
    if (d < 1.02 || d > 1.06 || (x * sun[0] + y * sun[1]) / d < .2) continue
    const o = 4 * (j * W + i)
    r += p[o]; g += p[o + 1]; b += p[o + 2]; n++
    if (p[o] + p[o + 1] + p[o + 2] > 6) lit++
  }
  return {rgb: n ? [r / n, g / n, b / n].map(v => +v.toFixed(2)) : [0, 0, 0], lit}
}
/** Mean RGB of the limb ring (1.003–1.08 radii) where the outward direction meets the sun within [lo, hi] (cosine). */
function limbArc(p: Pixels, radiusPx: number, flip: boolean, sun: readonly number[], lo: number, hi: number) {
  let r = 0, g = 0, b = 0, n = 0
  const sl = Math.hypot(sun[0], sun[1]) || 1
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i + .5 - W / 2) / radiusPx, y = flip ? (j + .5 - H / 2) / radiusPx : (H / 2 - j - .5) / radiusPx, d = Math.hypot(x, y)
    const c = (x * sun[0] + y * sun[1]) / (d * sl)
    if (d < 1.003 || d > 1.08 || c < lo || c > hi) continue
    const o = 4 * (j * W + i)
    r += p[o]; g += p[o + 1]; b += p[o + 2]; n++
  }
  return n ? [r / n, g / n, b / n].map(v => +v.toFixed(2)) : [0, 0, 0]
}
/** Count of pixels that differ, and the mean brightness change where the reference is dark (luma < 8). */
function compare(a: Pixels, b: Pixels) {
  let changed = 0, darkSum = 0, dark = 0
  for (let o = 0; o < a.length; o += 4) {
    if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2]) changed++
    if (luma(a, o) < 8) {darkSum += luma(b, o) - luma(a, o); dark++}
  }
  return {changed, darkGain: dark ? +(darkSum / dark).toFixed(3) : 0}
}
/** Brightest body pixel (luma). */
function peak(p: Pixels) {
  let best = 0
  for (let o = 0; o < p.length; o += 4) best = Math.max(best, luma(p, o))
  return +best.toFixed(1)
}
const ratio = ([r, , b]: number[]) => +(r / Math.max(b, 1e-3)).toFixed(3)

// Total lunar eclipse: Earth (3.67 lunar radii at 221) between the Moon and the Sun, with and without its air.
function lunarField(sun: readonly number[], withAir: boolean) {
  const at = 221
  return Eclipse.createEclipseField(1, {x: sun[0] * 1e5, y: sun[1] * 1e5, z: sun[2] * 1e5, radius: 1e5 * .00465},
    [{x: sun[0] * at, y: sun[1] * at, z: sun[2] * at, radius: 6371 / 1737.4,
      atmosphere: withAir ? {scattering: air, radiusM: EARTH_R, refractivity: Realism.surfaceRefractivity(Realism.EARTH_GAS)} : undefined}],
    {limbDarkening: Realism.SOLAR_LIMB_DARKENING})!
}
const moonDisc = (eclipse: Eclipse.EclipseField): Discs.PlanetDisc => ({x: W / 2, y: H / 2, radius: W * .36, light, natural: true, seed: 9, angle: .1,
  biome: 'desert', color: '#8d8a84', accent: '#b9b4aa', shadow: '#3b3935', atmosphere: 0, eclipse, realism: {radiusM: MOON_R}})

// The realism scenes are lit from the side, so that the terminator, the twilight band and the night side are wide.
const side: [number, number, number] = (() => {const v = [.97, .15, -.19]; const l = Math.hypot(...v); return v.map(c => c / l) as [number, number, number]})()
type Variant = {name: string; realism?: Realism.PlanetRealism; eclipse?: Eclipse.EclipseField; clear?: boolean}
const variants = (sun: readonly number[] = side): Variant[] => [
  {name: 'physical', realism: {radiusM: EARTH_R}},
  {name: 'air', realism: {radiusM: EARTH_R, air}},
  {name: 'airFull', realism: {radiusM: EARTH_R, air: Realism.EARTH_ATMOSPHERE_FULL}},
  // Earth's air on a body ten times smaller: a shell wide enough to measure the limb at 192 px.
  {name: 'airThick', realism: {radiusM: EARTH_R / 10, air}},
  // Without the cloud image, so that the glint is the brightest thing near the specular point.
  {name: 'clear', realism: {radiusM: EARTH_R, air}, clear: true},
  {name: 'oceanCalm', realism: {radiusM: EARTH_R, air, ocean: {windMs: 2}}, clear: true},
  {name: 'oceanWindy', realism: {radiusM: EARTH_R, air, ocean: {windMs: 15}}, clear: true},
  {name: 'night', realism: {radiusM: EARTH_R, air, night: {mask: lights, gain: LIGHTS_GAIN}}},
  {name: 'thermal', realism: {radiusM: EARTH_R, night: {mask: lights, kind: 'thermal'}}},
  {name: 'clouds', realism: {radiusM: EARTH_R, air, clouds: {}}},
  {name: 'eclipse', realism: {radiusM: EARTH_R, air}, eclipse: moonField(sun)},
  {name: 'eclipseLimb', realism: {radiusM: EARTH_R, air}, eclipse: moonField(sun, {limbDarkening: Realism.SOLAR_LIMB_DARKENING})},
  {name: 'all', realism: {radiusM: EARTH_R, air, ocean: {}, night: {mask: lights, gain: LIGHTS_GAIN}, clouds: {}}, eclipse: moonField(sun, {limbDarkening: .6})},
]
const sideDisc = (v: Variant) => earthDisc({light: side, realism: v.realism, eclipse: v.eclipse, ...(v.clear ? {cloudImage: undefined} : {})})
// A grey, cloudless body for the colour of the light itself (sunset reddening).
const greyDisc = (realism: Realism.PlanetRealism): Discs.PlanetDisc => ({x: W / 2, y: H / 2, radius: W * .36, light: side, natural: true, seed: 4,
  angle: .3, biome: 'desert', color: '#9a9a9a', accent: '#a4a4a4', shadow: '#8c8c8c', atmosphere: 0, realism})
const lunar = (withAir: boolean) => ({...moonDisc(lunarField(side, withAir)), light: side})

async function discRealism() {
  const px: Record<string, Uint8Array> = {}, ms: Record<string, number> = {}
  const plain = await earthDisc({light: side})
  px.natural = await discPixels([plain]); ms.natural = await discTime([plain])
  for (const v of variants()) {
    const disc = await sideDisc(v)
    px[v.name] = await discPixels([disc]); ms[v.name] = await discTime([disc])
  }
  px.lunarOff = await discPixels([lunar(false)]); px.lunarOn = await discPixels([lunar(true)]); ms.lunar = await discTime([lunar(true)])
  px.greyPhysical = await discPixels([greyDisc({radiusM: EARTH_R})]); px.greyAir = await discPixels([greyDisc({radiusM: EARTH_R, air})])
  return {...metrics(px, W * .36, true), ms, px}
}
async function canvasRealism() {
  const px: Record<string, Uint8ClampedArray> = {}, ms: Record<string, number> = {}
  const plain = await earthDisc({light: side})
  px.natural = canvasPixels(plain); ms.natural = canvasTime(plain, 2)
  for (const v of variants()) {
    const disc = await sideDisc(v)
    px[v.name] = canvasPixels(disc); ms[v.name] = canvasTime(disc, 2)
  }
  px.lunarOff = canvasPixels(lunar(false)); px.lunarOn = canvasPixels(lunar(true)); ms.lunar = canvasTime(lunar(true), 2)
  px.greyPhysical = canvasPixels(greyDisc({radiusM: EARTH_R})); px.greyAir = canvasPixels(greyDisc({radiusM: EARTH_R, air}))
  return {...metrics(px, W * .36, false), ms, px}
}
/** Brightest pixel within 18 px of the specular point (the glint), orthographic disc. */
function glintPeak(p: Pixels, radiusPx: number, flip: boolean) {
  const hx = side[0], hy = side[1], hz = side[2] + 1, hl = Math.hypot(hx, hy, hz)
  const ci = W / 2 + hx / hl * radiusPx, cj = flip ? H / 2 + hy / hl * radiusPx : H / 2 - hy / hl * radiusPx
  let best = 0
  for (let j = Math.max(0, Math.floor(cj - 18)); j < Math.min(H, cj + 18); j++)
    for (let i = Math.max(0, Math.floor(ci - 18)); i < Math.min(W, ci + 18); i++) best = Math.max(best, luma(p, 4 * (j * W + i)))
  return +best.toFixed(1)
}
function metrics(px: Record<string, Pixels>, radiusPx: number, flip: boolean) {
  const day = (f: number) => f > .75, dusk = (f: number) => f > .02 && f < .14, night = (f: number) => f < -.15
  const twilight = (f: number) => f > -.06 && f < -.005
  const at = (name: string, keep: (f: number) => boolean) => meanWhere(px[name], radiusPx, flip, keep, side)
  return {
    limbNatural: limbRing(px.natural, radiusPx, flip, side), limbThick: limbRing(px.airThick, radiusPx, flip, side), limbPhysical: limbRing(px.physical, radiusPx, flip, side),
    // Red over blue at dusk relative to noon, on the grey body: above 1 where the sunlight reddens.
    reddeningPhysical: +(ratio(at('greyPhysical', dusk)) / ratio(at('greyPhysical', day))).toFixed(3),
    reddeningAir: +(ratio(at('greyAir', dusk)) / ratio(at('greyAir', day))).toFixed(3),
    // The limb over the terminator against the limb under the sun: the reddened sunlight that lights the air there.
    limbTerminator: limbArc(px.airThick, radiusPx, flip, side, -.15, .25), limbNoon: limbArc(px.airThick, radiusPx, flip, side, .85, 1),
    twilightAir: at('air', twilight), twilightPhysical: at('physical', twilight),
    nightPhysical: at('physical', night), nightNatural: at('natural', night), nightLights: at('night', night), nightThermal: at('thermal', night),
    tableChanged: compare(px.air, px.airFull).changed,
    glintCalm: glintPeak(px.oceanCalm, radiusPx, flip), glintWindy: glintPeak(px.oceanWindy, radiusPx, flip), glintClear: glintPeak(px.clear, radiusPx, flip),
    oceanChanged: compare(px.clear, px.oceanCalm).changed,
    clouds: compare(px.air, px.clouds), cloudsDay: at('clouds', day), cloudsNight: at('clouds', night),
    eclipseLimbChanged: compare(px.eclipse, px.eclipseLimb).changed,
    lunarOff: meanWhere(px.lunarOff, radiusPx, flip, () => true), lunarOn: meanWhere(px.lunarOn, radiusPx, flip, () => true),
    allChanged: compare(px.air, px.all).changed,
    hashes: Object.fromEntries(Object.entries(px).map(([k, v]) => [k, fnv(v)])),
  }
}
async function threeRealism() {
  const px: Record<string, Uint8Array> = {}, ms: Record<string, number> = {}
  const shot = (name: string, planet: THREE.Object3D, exposure = 1) => {const r = threePixels(planet, exposure); px[name] = r.px; ms[name] = r.ms}
  const globe = await earthGlobe()
  shot('default', globe)
  globe.setLightDirection(new THREE.Vector3(...side))
  shot('air', globe)
  globe.setCloudImage(null); shot('clear', globe)
  globe.setOcean({windMs: 2}); shot('oceanCalm', globe)
  globe.setOcean({windMs: 15}); shot('oceanWindy', globe)
  globe.setOcean(null); globe.setCloudImage(await clouds)
  globe.setNightEmission({mask: lights, gain: LIGHTS_GAIN}); shot('night', globe)
  globe.setNightEmission({mask: lights, kind: 'thermal'}); shot('thermal', globe)
  globe.setNightEmission(null)
  globe.setCloudLayer({}); shot('clouds', globe)
  globe.setCloudLayer(null)
  globe.setEclipse(moonField(side)); shot('eclipse', globe)
  globe.setEclipse(moonField(side, {limbDarkening: .6})); shot('eclipseLimb', globe)
  // A total lunar eclipse seen at a long exposure: the refracted light is ~10⁻⁴ of the open sun.
  globe.setEclipse(lunarField(side, false)); shot('lunarOff', globe, 300)
  globe.setEclipse(lunarField(side, true)); shot('lunarOn', globe, 300)
  globe.setEclipse(undefined)
  globe.setOcean({}); globe.setNightEmission({mask: lights, gain: LIGHTS_GAIN}); globe.setCloudLayer({}); globe.setEclipse(moonField(side, {limbDarkening: .6}))
  shot('all', globe)
  // Every option off again: the 0.48 program and picture.
  globe.setOcean(null); globe.setNightEmission(null); globe.setCloudLayer(null); globe.setEclipse(undefined)
  globe.setLightDirection(new THREE.Vector3(...light))
  shot('reset', globe)
  globe.dispose()
  // Apparent radius of the unit sphere at 4.6 with a 30° field: tan(asin(1/4.6)) / tan(15°) of the half height.
  const radiusPx = Math.tan(Math.asin(1 / 4.6)) / Math.tan(Math.PI / 12) * H / 2
  const night = (f: number) => f < -.15, day = (f: number) => f > .75, lit = (f: number) => f > .2
  const at = (name: string, keep: (f: number) => boolean) => meanWhere(px[name], radiusPx, true, keep, side)
  return {
    resetHash: fnv(px.reset), defaultHash: fnv(px.default),
    glintCalm: peak(px.oceanCalm), glintWindy: peak(px.oceanWindy), glintClear: peak(px.clear), oceanChanged: compare(px.clear, px.oceanCalm).changed,
    nightAir: at('air', night), nightLights: at('night', night), nightThermal: at('thermal', night),
    clouds: compare(px.air, px.clouds), cloudsDay: at('clouds', day), airDay: at('air', day),
    eclipseLimbChanged: compare(px.eclipse, px.eclipseLimb).changed,
    lunarOff: at('lunarOff', lit), lunarOn: at('lunarOn', lit), allChanged: compare(px.air, px.all).changed,
    ms, hashes: Object.fromEntries(Object.entries(px).map(([k, v]) => [k, fnv(v)])),
  }
}
/** Mean absolute difference (0–255) of the GPU and Canvas pictures over the body, per channel. */
function agreement(gpu: Pixels, cpu: Pixels) {
  let sum = 0, n = 0
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (Number.isNaN(facingAt(i, j, W * .36, false))) continue
    const c = 4 * (j * W + i), g = 4 * ((H - 1 - j) * W + i)
    for (let k = 0; k < 3; k++) sum += Math.abs(gpu[g + k] - cpu[c + k])
    n += 3
  }
  return +(sum / n).toFixed(2)
}
window.render0490Realism = async () => {
  const {px: gpu, ...disc} = await discRealism(), {px: cpu, ...canvas} = await canvasRealism()
  const agree = Object.fromEntries(['natural', 'physical', 'air', 'oceanCalm', 'night', 'clouds', 'eclipseLimb', 'all'].map(k => [k, agreement(gpu[k], cpu[k])]))
  return {disc, canvas, three: await threeRealism(), agree}
}

document.body.dataset.ready = 'true'
export {lights, lunarField, moonDisc, variants, side, W, H, fnv, earthDisc, discPixels, discTime, canvasPixels, canvasTime, earthGlobe, threePixels, moonField, light, crescent, water, renderer, field, landAt, MW, MH, median}
