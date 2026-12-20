// Shared numbers between the CUDA kernels and the TypeScript/Rust/WebGL2
// production backends. Pure data and maths, no Node imports.
//
// Light and star field: a view of src/production/light.ts, the one source every backend reads (WebGL2, WebGPU, wgpu,
// the Rust raster and these kernels). `productionLight` is an alias kept for the CUDA layout; it holds no numbers of
// its own (lib-gpu-0230, docs/gpu-0230.md).
import type {Production} from './scene'
import type {Recipe} from './recipe'
import {shotAt} from './timeline'
import {light, space, starHash} from './light'

// 0.48: made by a call marked pure (reading `light` at module level kept the table in every bundle of this module).
function makeProductionLight() {
  return Object.freeze({
    sun: light.sun,
    ambient: light.ambient,
    diffuse: light.diffuse,
    rim: light.rim.color,
    rimBase: light.rim.base,
    rimSun: light.rim.sun,
    glint: light.glint.direction,
    glintStrength: light.glint.gain,
    /** Blue channel must exceed red times this ratio for a specular glint (water). */
    glintRatio: light.glint.water,
    glintPower: light.glint.power,
    space: space.base,
    glow: space.glow,
    glowSharpness: space.falloff,
    /** Integer hash below this value draws a star of starBase + (hash & starMask). */
    starThreshold: space.star.threshold,
    starBase: space.star.base,
    starMask: space.star.mask,
  } as const)
}
export const productionLight: ReturnType<typeof makeProductionLight> = /* @__PURE__ */ makeProductionLight()

/** Flat table in the order of `struct Light` in native/cuda/kernels/production.cu. */
export function lightTable(light: typeof productionLight = productionLight) {
  return new Float64Array([...light.sun, light.ambient, light.diffuse, ...light.rim, light.rimBase, light.rimSun,
    ...light.glint, light.glintStrength, light.glintRatio, ...light.space, ...light.glow, light.glowSharpness, light.starBase,
    light.glintPower, light.starThreshold, light.starMask])
}

/** Star field reference shared by gpu.ts and the CUDA `sky` kernel. Returns RGBA bytes. */
export function spacePixel(x: number, y: number, width: number, height: number, radius: number, seed: number) {
  const L = productionLight
  const u = (x - width*.5)/radius, v = (y - height*.5)/radius
  const glow = 1/(1 + L.glowSharpness*Math.abs(u*u + v*v - 1))
  const h = starHash(seed, x + y*width)
  const star = h < L.starThreshold ? L.starBase + (h & L.starMask) : 0
  const channel = (value: number) => {
    const r = Math.round(value), tie = Math.abs(value % 1) === .5
    return Math.min(255, Math.max(0, tie && r % 2 ? r - 1 : r))
  }
  return [channel(L.space[0]+star+glow*L.glow[0]), channel(L.space[1]+star+glow*L.glow[1]), channel(L.space[2]+star+glow*L.glow[2]), 255]
}

/** Camera of render.ts: [cos lon, sin lon, cos lat, sin lat, disc radius px, px per metre]. */
export function cameraAt(scene: Production, frame: number, width: number, height: number, settings: Recipe = scene.settings, out = new Float64Array(6), at = 0) {
  const shot = shotAt(settings, frame)
  const lon = shot.longitude*Math.PI/180, lat = shot.latitude*Math.PI/180
  const radius = Math.min(width, height)*shot.fill/2
  out[at] = Math.cos(lon)
  out[at+1] = Math.sin(lon)
  out[at+2] = Math.cos(lat)
  out[at+3] = Math.sin(lat)
  out[at+4] = radius
  out[at+5] = radius/scene.extentM
  return out
}

/** sin/cos table of kernel.ts buildSurface: n longitudes from -180, then n/2+1 latitudes from 90. */
export function surfaceAngles(n: number) {
  const angles = new Float64Array(3*n+2)
  for (let i = 0; i < n; i++) {
    const angle = (i*360/n-180)*Math.PI/180
    angles[2*i] = Math.sin(angle)
    angles[2*i+1] = Math.cos(angle)
  }
  for (let j = 0; j <= n/2; j++) {
    const angle = (90-j*180/(n/2))*Math.PI/180
    angles[2*(n+j)] = Math.sin(angle)
    angles[2*(n+j)+1] = Math.cos(angle)
  }
  return angles
}

/** Brushes of scene.ts as `struct Edit` rows: x, y, z, cos(limit), radiusM, strengthM, targetM, mode. */
export function editTable(r: Recipe) {
  const table = new Float64Array(8*r.edits.length)
  r.edits.forEach((brush, k) => {
    const lat = brush.latitude*Math.PI/180, lon = brush.longitude*Math.PI/180
    table.set([Math.cos(lat)*Math.sin(lon), Math.sin(lat), Math.cos(lat)*Math.cos(lon), Math.cos(Math.min(Math.PI, brush.radiusM/r.radiusM)),
      brush.radiusM, brush.strengthM, brush.targetM ?? 0, brush.mode === 'raise' ? 0 : brush.mode === 'lower' ? 1 : 2], 8*k)
  })
  return table
}
