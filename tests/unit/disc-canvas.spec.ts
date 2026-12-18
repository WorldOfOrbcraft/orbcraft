import {expect, test} from 'bun:test'
import {clearPlanetCanvasCaches, drawPlanetCanvas, locateOnPlanetDisc, planPlanetRaster, planetCanvasStats,
  projectOnPlanetDisc, rasterPlanetDisc, type DiscRaster} from '../../src/gpu/discs/canvas'
import type {PlanetDisc, PlanetDiscStroke} from '../../src/gpu/planetDiscs'
import {createForceReader, createForcePublisher} from '../../src/simulation/forceFrames'
import {createAdvectedForces} from '../../src/simulation/surfaceTransport'
import {createPlanetForces} from '../../src/simulation/planetForces'

const RAD = Math.PI / 180
const base: PlanetDisc = {x: 100, y: 100, radius: 80, seed: 7, angle: 0, biome: 'desert', color: '#806040', accent: '#c0a070',
  shadow: '#201810', atmosphere: 0}

/** The hit test the game uses (doomsday src/gestures/surface.ts lonLat), restated independently. */
function gameLonLat(disc: {x: number; y: number; radius: number; angle: number; pitch?: number}, qx: number, qy: number) {
  const x = (qx - disc.x) / disc.radius, y = (disc.y - qy) / disc.radius
  if (Math.hypot(x, y) > 1) return
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
  const pitch = disc.pitch || 0, s = Math.sin(pitch), c = Math.cos(pitch)
  const north = c * y + s * z, depth = c * z - s * y
  return {lon: ((Math.atan2(x, depth) + disc.angle) * 180 / Math.PI % 360 + 540) % 360 - 180, lat: Math.asin(Math.max(-1, Math.min(1, north))) * 180 / Math.PI}
}

function rasterOf(disc: PlanetDisc, step = 1): DiscRaster {
  const r = disc.radius * 1.05
  return {left: disc.x - r, top: disc.y - r, width: Math.ceil(2 * r / step), height: Math.ceil(2 * r / step), step}
}

function render(disc: PlanetDisc, step = 1, time = 0) {
  const raster = rasterOf(disc, step)
  const out = new Uint8ClampedArray(raster.width * raster.height * 4)
  const samples = rasterPlanetDisc(disc, raster, out, {time})
  return {raster, out, samples}
}

/** Centroid of pixels close to an RGB colour. */
function centroid({raster, out}: ReturnType<typeof render>, match: (r: number, g: number, b: number) => boolean) {
  let sx = 0, sy = 0, n = 0
  for (let j = 0; j < raster.height; j++) for (let i = 0; i < raster.width; i++) {
    const o = (j * raster.width + i) * 4
    if (out[o + 3] > 200 && match(out[o], out[o + 1], out[o + 2])) {
      sx += raster.left + (i + .5) * raster.step; sy += raster.top + (j + .5) * raster.step; n++
    }
  }
  return n ? {x: sx / n, y: sy / n, n} : undefined
}

const greenish = (r: number, g: number, b: number) => g > 110 && g > r * 1.8 && g > b * 1.8

test('projection and hit test are inverse and agree with the game hit test at any spin and pitch', () => {
  for (const angle of [0, .7, -2.4, 5.9]) for (const pitch of [0, .5, -1.1, Math.PI / 2]) {
    const disc = {...base, angle, pitch}
    for (const [lon, lat] of [[0, 0], [35, 20], [-120, -45], [170, 60], [-10, 85]]) {
      const p = projectOnPlanetDisc(disc, lon, lat)
      if (p.depth < .05) continue
      const back = locateOnPlanetDisc(disc, p.x, p.y)!
      const game = gameLonLat(disc, p.x, p.y)!
      for (const hit of [back, game]) {
        expect(hit.lat).toBeCloseTo(lat, 6)
        if (Math.abs(lat) < 89) expect(((hit.lon - lon) % 360 + 540) % 360 - 180).toBeCloseTo(0, 5)
      }
    }
  }
  expect(locateOnPlanetDisc(base, base.x + 81, base.y)).toBeUndefined()
})

test('a stroke appears where the game hit test puts its centre, at spin and pitch', () => {
  clearPlanetCanvasCaches()
  for (const [angle, pitch, lon, lat] of [[0, 0, 20, 10], [1.3, .6, 90, 40], [-2.2, -.9, -150, -30], [.4, 1.2, 60, 70]]) {
    const stroke: PlanetDiscStroke = {lon, lat, radius: .07, color: '#20ff40', strength: 1, mode: 'paint'}
    const disc = {...base, angle, pitch, strokes: [stroke]}
    const expected = projectOnPlanetDisc(disc, lon, lat)
    expect(expected.depth).toBeGreaterThan(.2)
    const found = centroid(render(disc), greenish)!
    expect(found).toBeDefined()
    // A foreshortened cap's centroid shifts slightly toward the limb; allow a few pixels on an 80 px radius.
    expect(Math.hypot(found.x - expected.x, found.y - expected.y)).toBeLessThan(4)
    const hit = gameLonLat(disc, found.x, found.y)!
    expect(Math.acos(Math.min(1, Math.sin(hit.lat * RAD) * Math.sin(lat * RAD)
      + Math.cos(hit.lat * RAD) * Math.cos(lat * RAD) * Math.cos((hit.lon - lon) * RAD))) / RAD).toBeLessThan(4)
  }
})

test('an opaque photograph skips procedural terrain and a required image cannot become an illustration', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas')
  const data = new Uint8ClampedArray(16*8*4)
  for(let i=0;i<data.length;i+=4) data.set([77+(i%80),130,170,255],i)
  const source = {width:16,height:8} as HTMLCanvasElement
  class Canvas {
    getContext(){return {drawImage(){},getImageData(){return {width:16,height:8,data}}}}
  }
  try {
    Object.defineProperty(globalThis,'OffscreenCanvas',{value:Canvas,configurable:true})
    clearPlanetCanvasCaches()
    const disc = {...base,angle:1.5,pitch:-.6,surfaceImage:source,requireSurfaceImage:true}
    const mapped = render({...disc,opaqueSurface:true})
    expect(mapped.out.some(v=>v>0)).toBe(true)
    expect(planetCanvasStats().maps).toBe(0)
    const reference = render(disc)
    expect(planetCanvasStats().maps).toBeGreaterThan(0)
    expect(Bun.hash(mapped.out)).toBe(Bun.hash(reference.out))
    expect(render({...disc,surfaceImage:undefined}).out.some(a=>a)).toBe(false)
    // The coarse thermal interpolation can cross a finer observed coastline.
    // Identical hot cells glow on an exposed bed and disappear under water.
    function centreRed(rgb: number[], scaledHeat: number) {
      clearPlanetCanvasCaches()
      for(let i=0;i<data.length;i+=4)data.set([...rgb,255],i)
      const forces = createPlanetForces({width:32,height:16,material:'ocean'})
      forces.heat.fill(scaledHeat)
      const {out,raster}=render({...disc,biome:'ocean',natural:true,light:[0,0,-1],
        field:{mode:'ocean',forces,seconds:0},opaqueSurface:true})
      return out[4*((raster.height>>1)*raster.width+(raster.width>>1))]
    }
    const sea = [12,40,115], land = [90,85,30]
    expect(centreRed(land,1)).toBeGreaterThan(centreRed(land,0)+30)
    expect(centreRed(sea,1)).toBe(centreRed(sea,0))
  } finally {
    clearPlanetCanvasCaches()
    if (original) Object.defineProperty(globalThis,'OffscreenCanvas',original)
    else Reflect.deleteProperty(globalThis,'OffscreenCanvas')
  }
})

test('far-side strokes stay hidden and a stroke rotates out of view with spin', () => {
  const stroke: PlanetDiscStroke = {lon: 180, lat: 0, radius: .08, color: '#20ff40', strength: 1, mode: 'paint'}
  expect(centroid(render({...base, strokes: [stroke]}), greenish)).toBeUndefined()
  expect(centroid(render({...base, angle: Math.PI, strokes: [stroke]}), greenish)).toBeDefined()
  // Pitched to the pole, a polar stroke faces the viewer at the disc centre.
  const polar: PlanetDiscStroke = {lon: 0, lat: 90, radius: .08, color: '#20ff40', strength: 1, mode: 'paint'}
  const top = centroid(render({...base, pitch: Math.PI / 2, strokes: [polar]}), greenish)!
  expect(Math.hypot(top.x - base.x, top.y - base.y)).toBeLessThan(2)
  expect(centroid(render({...base, pitch: -Math.PI / 2, strokes: [polar]}), greenish)).toBeUndefined()
})

test('long stroke histories bake in bounded passes and keep every stroke', () => {
  clearPlanetCanvasCaches()
  const strokes: PlanetDiscStroke[] = []
  for (let i = 0; i < 400; i++) strokes.push({lon: -60 + (i % 20) * 6, lat: -40 + Math.floor(i / 20) * 4, radius: .03, color: '#20ff40', strength: 1, mode: 'paint'})
  // The oldest stroke, far from the newest 32, must show once baking catches up.
  const oldest = projectOnPlanetDisc(base, strokes[0].lon, strokes[0].lat)
  let pixel = [0, 0, 0]
  for (let call = 0; call < 6; call++) {
    const r = render({...base, strokes})
    const i = Math.floor((oldest.x - r.raster.left) / r.raster.step), j = Math.floor((oldest.y - r.raster.top) / r.raster.step)
    const o = (j * r.raster.width + i) * 4
    pixel = [r.out[o], r.out[o + 1], r.out[o + 2]]
  }
  expect(greenish(pixel[0], pixel[1], pixel[2])).toBe(true)
  expect(planetCanvasStats().baked).toBeGreaterThanOrEqual(400 - 32)
  // Appending one stroke bakes nothing new until the live window fills: cost per call stays bounded.
  const before = planetCanvasStats().baked
  strokes.push({lon: 0, lat: 0, radius: .03, color: '#ff2020', strength: 1, mode: 'paint'})
  render({...base, strokes})
  expect(planetCanvasStats().baked - before).toBeLessThanOrEqual(32)
})

test('heat in the force field glows where the game hit test locates it', () => {
  const forces = createPlanetForces({width: 180, height: 90, material:'rock'})
  forces.apply({kind: 'heat', lon: -40, lat: 25, radiusDeg: 8, strength: 2})
  const disc: PlanetDisc = {...base, angle: -.5, pitch: .3, biome: 'metal', field: {forces, mode: 'rock', seconds: 0}}
  const expected = projectOnPlanetDisc(disc, -40, 25)
  // Centroid of the change the field makes, weighted by how much it brightens red.
  const plain = render({...disc, field: undefined}), hot = render(disc)
  let sx = 0, sy = 0, sw = 0
  for (let j = 0; j < hot.raster.height; j++) for (let i = 0; i < hot.raster.width; i++) {
    const o = (j * hot.raster.width + i) * 4, w = Math.max(0, hot.out[o] - plain.out[o] - 20)
    sx += w * (hot.raster.left + i + .5); sy += w * (hot.raster.top + j + .5); sw += w
  }
  expect(sw).toBeGreaterThan(0)
  expect(Math.hypot(sx / sw - expected.x, sy / sw - expected.y)).toBeLessThan(4)
})

test('materials differ: a star ignores light, gas is banded, an ocean world has a glint and water', () => {
  const dark = {light: [0, 0, -1] as [number, number, number], atmosphere: 0}
  const star = render({...base, ...dark, emissive: true, color: '#ffcc66', accent: '#fff2c0', shadow: '#aa4410'})
  const rock = render({...base, ...dark})
  const mean = (r: ReturnType<typeof render>) => {
    let sum = 0, n = 0
    for (let o = 0; o < r.out.length; o += 4) if (r.out[o + 3] > 250) { sum += r.out[o] + r.out[o + 1] + r.out[o + 2]; n++ }
    return sum / n
  }
  expect(mean(star)).toBeGreaterThan(400)
  expect(mean(rock)).toBeLessThan(80)
  // Gas: brightness varies more along latitude than along longitude near the centre.
  const gas = render({...base, biome: 'gas', color: '#c09060', accent: '#f0e0c0', shadow: '#604020', light: [0, 0, 1]})
  const at = (r: ReturnType<typeof render>, x: number, y: number) => {
    const i = Math.floor((x - r.raster.left) / r.raster.step), j = Math.floor((y - r.raster.top) / r.raster.step)
    const o = (j * r.raster.width + i) * 4
    return r.out[o] + r.out[o + 1] + r.out[o + 2]
  }
  let alongLat = 0, alongLon = 0
  for (let k = -20; k < 20; k++) {
    alongLat += Math.abs(at(gas, 100, 100 + k) - at(gas, 100, 101 + k))
    alongLon += Math.abs(at(gas, 100 + k, 100) - at(gas, 101 + k, 100))
  }
  expect(alongLat).toBeGreaterThan(alongLon)
  const ocean = render({...base, biome: 'ocean', color: '#235886', accent: '#a9e7f2', shadow: '#09131f', atmosphere: .5})
  expect(mean(ocean)).toBeGreaterThan(40)
})

test('raster plans respect the sample budget, the visible area and device pixels', () => {
  const ctx = {canvas: {width: 800, height: 600}, getTransform: () => new DOMMatrixish(2, 0, 0, 2, 0, 0)}
  const huge = {...base, x: 200, y: 150, radius: 5000}
  const plan = planPlanetRaster(huge, ctx as never, 20000)!
  expect(plan.width * plan.height).toBeLessThanOrEqual(20000 * 1.05)
  expect(plan.left).toBeGreaterThanOrEqual(0)
  expect(plan.left + plan.width * plan.step).toBeLessThanOrEqual(400 + plan.step)
  const tiny = planPlanetRaster({...base, radius: 10}, ctx as never, 20000)!
  expect(tiny.step).toBeCloseTo(.5, 6)
  expect(planPlanetRaster({...base, x: -500}, ctx as never)).toBeUndefined()
  // A full-screen zoomed planet costs the same bounded number of samples as a small one.
  const r = rasterPlanetDisc(huge, plan, new Uint8ClampedArray(plan.width * plan.height * 4))
  expect(r).toBeLessThanOrEqual(20000 * 1.05)
})

class DOMMatrixish {
  constructor(public a: number, public b: number, public c: number, public d: number, public e: number, public f: number) {}
}

test('drawPlanetCanvas preserves the caller context and never mutates its input', () => {
  const calls: string[] = []
  let depth = 0
  const fakeImage = (w: number, h: number) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)})
  class FakeOffscreen {
    constructor(public width: number, public height: number) {}
    getContext() { return {createImageData: fakeImage, putImageData: () => calls.push('put'), clearRect() {}} }
  }
  const previous = (globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas
  ;(globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas = FakeOffscreen
  const gradient = {addColorStop() {}}
  const ctx = {
    canvas: {width: 300, height: 300}, globalAlpha: .5, imageSmoothingEnabled: false,
    getTransform: () => new DOMMatrixish(1, 0, 0, 1, 0, 0),
    stack: [] as [number, boolean][],
    save() { depth++; calls.push('save'); this.stack.push([this.globalAlpha, this.imageSmoothingEnabled]) },
    restore() { depth--; calls.push('restore'); [this.globalAlpha, this.imageSmoothingEnabled] = this.stack.pop()! },
    translate() {}, rotate() {}, scale() {}, beginPath() {}, arc() {}, closePath() {}, fill() {},
    createRadialGradient: () => gradient,
    drawImage: (...args: unknown[]) => calls.push(`draw:${args.length}`),
    fillStyle: '',
  }
  try {
    const strokes = Object.freeze([Object.freeze({lon: 0, lat: 0, radius: .05, color: '#ff0000', strength: 1, mode: 'paint' as const})])
    const disc = Object.freeze({...base, rings: true, emissive: false, opacity: .5, strokes})
    drawPlanetCanvas(ctx as never, disc)
    expect(depth).toBe(0)
    expect(calls.filter(c => c === 'save').length).toBe(calls.filter(c => c === 'restore').length)
    expect(calls).toContain('draw:9')
    expect(ctx.globalAlpha).toBe(.5)
    expect(ctx.imageSmoothingEnabled).toBe(false)
    expect(disc.strokes![0].lon).toBe(0)
    // Non-finite input draws nothing and leaves the context alone.
    calls.length = 0
    drawPlanetCanvas(ctx as never, {...base, radius: Number.NaN})
    expect(calls).toEqual([])
  } finally {
    ;(globalThis as {OffscreenCanvas?: unknown}).OffscreenCanvas = previous
  }
})

test('the Canvas fallback reads whole and incremental solver frames with identical colour, relief and weather',()=>{
  for(const mode of ['rock','ocean','gas'] as const) {
    const field=createAdvectedForces({width:64,height:32,material:mode})
    const publish=createForcePublisher(), receiver=createForceReader()
    // Keep the procedural material at the first tier. Larger discs refine across draw calls.
    const disc:PlanetDisc={...base,radius:32,biome:mode==='gas'?'gas':mode==='ocean'?'ocean':'metal',angle:.12,pitch:.27}
    const draw=(forces:NonNullable<PlanetDisc['field']>['forces'])=>Buffer.from(render({...disc,field:{forces,mode,seconds:.4}}).out)
    const still=draw(field)
    expect(draw(receiver.read(publish(field))).equals(still)).toBe(true)
    field.apply({kind:mode==='rock'?'impact':'storm',lon:10,lat:18,radiusDeg:15,strength:2,spin:1})
    if(mode==='ocean')field.apply({kind:'tsunami',lon:0,lat:10,radiusDeg:10,strength:1,bearingDeg:45})
    for(let i=0;i<4;i++)field.step(.04)
    const moved=draw(field)
    expect(moved.equals(still)).toBe(false)
    expect(draw(receiver.read(publish(field,receiver.recycle()))).equals(moved)).toBe(true)
    field.reset()
    expect(draw(receiver.read(publish(field,receiver.recycle()))).equals(still)).toBe(true)
  }
})
