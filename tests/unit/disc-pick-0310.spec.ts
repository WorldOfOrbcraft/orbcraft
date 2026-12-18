import {expect, test} from 'bun:test'
import {clearPlanetCanvasCaches, locateOnPlanetDisc, projectOnPlanetDisc, rasterPlanetDisc, type DiscRaster} from '../../src/gpu/discs/canvas'
import {tidalFrame, type TidalFigure} from '../../src/gpu/tide'
import type {PlanetDisc, PlanetDiscStroke} from '../../src/gpu/planetDiscs'

// docs/view-0310.md §5: picking on a tidal disc follows the ellipsoid that is drawn (0.30 picked on the sphere).
const RAD = Math.PI / 180
const base: PlanetDisc = {x: 120, y: 120, radius: 100, seed: 7, angle: 0, biome: 'desert', color: '#806040', accent: '#c0a070', shadow: '#201810', atmosphere: 0}
// ε = 3.75 / 2.455³ (the fluid Roche distance), as docs/render-0300.md; the axis 0° E 0° N unless stated.
const roche: TidalFigure = {axis: [0, 0, 1], elongation: 0.2534}
const angleBetween = (a: {lon: number; lat: number}, b: {lon: number; lat: number}) => Math.acos(Math.min(1, Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD) +
  Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((a.lon - b.lon) * RAD))) / RAD

/** The visible point of the figure under a screen point, in double precision and written independently: the view ray
 * turned into body axes as the game's hit test turns it (pitch about x, then the spin), and the quadric of the figure
 * from its frame (semiaxes along the rows). */
function reference(disc: PlanetDisc & {tide: TidalFigure}, qx: number, qy: number) {
  const {rows, axes} = tidalFrame(disc.tide), semi = [axes[1], axes[2], axes[0]]
  const pitch = disc.pitch ?? 0, s = Math.sin(pitch), c = Math.cos(pitch), sa = Math.sin(disc.angle), ca = Math.cos(disc.angle)
  const body = (x: number, y: number, z: number) => { const north = c * y + s * z, depth = c * z - s * y; return [x * ca + depth * sa, north, depth * ca - x * sa] }
  const o = body((qx - disc.x) / disc.radius, (disc.y - qy) / disc.radius, 0), d = body(0, 0, 1)
  // Σ_k (row_k · p / semi_k)² = 1 along p = o + t d.
  let A = 0, B = 0, C = -1
  for (let k = 0; k < 3; k++) {
    const ro = (rows[k][0] * o[0] + rows[k][1] * o[1] + rows[k][2] * o[2]) / semi[k], rd = (rows[k][0] * d[0] + rows[k][1] * d[1] + rows[k][2] * d[2]) / semi[k]
    A += rd * rd; B += 2 * ro * rd; C += ro * ro
  }
  const disc2 = B * B - 4 * A * C
  if (disc2 < 0) return undefined
  const t = (-B + Math.sqrt(disc2)) / (2 * A), p = [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]]
  return {lon: Math.atan2(p[0], p[2]) / RAD, lat: Math.asin(p[1] / Math.hypot(p[0], p[1], p[2])) / RAD, margin: disc2 / (A * A)}
}

test('a tidal disc picks the drawn ellipsoid, where the sphere was off near the long axis (0.31)', () => {
  let checked = 0, worstSphere = 0, worst = 0
  for (const angle of [0, .7, -2.4]) for (const pitch of [0, .5, -1.1]) for (const tide of [roche, {axis: [.6, .3, -.74], elongation: .4}, {axis: [1, 0, 0], ratios: [1, .51, .48], across: [0, 0, 1]}] as TidalFigure[]) {
    const disc = {...base, angle, pitch, tide}
    for (let qy = 25; qy <= 215; qy += 10) for (let qx = 25; qx <= 215; qx += 10) {
      const expected = reference(disc, qx, qy)
      const hit = locateOnPlanetDisc(disc, qx, qy)
      if (!expected || expected.margin < 1e-3) continue
      expect(hit).toBeDefined()
      worst = Math.max(worst, angleBetween(hit!, expected))
      const sphere = locateOnPlanetDisc({...disc, tide: undefined}, qx, qy)
      if (sphere) worstSphere = Math.max(worstSphere, angleBetween(sphere, expected))
      checked++
    }
  }
  if (process.env.ORBCRAFT_PICK_REPORT) console.log(JSON.stringify({checked, pickOffDegrees: {tide: worst, sphere: worstSphere}}))
  expect(checked).toBeGreaterThan(5000)
  // Single-precision matrices, as drawn: a few 10⁻⁵ degrees.
  expect(worst).toBeLessThan(2e-3)
  // The 0.30 sphere was off by tens of degrees toward the ends of the long axis.
  expect(worstSphere).toBeGreaterThan(20)
})

test('projection and picking are inverse on a tidal disc, with and without a lens (0.31)', () => {
  const lens = {center: [.3, -.2, -4.2] as [number, number, number], x: 120, y: 120, focal: 300, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [[number, number, number], [number, number, number], [number, number, number]]}
  let checked = 0
  for (const withLens of [false, true]) for (const angle of [0, 1.3, -2.2]) for (const pitch of [0, .6, -.9]) for (const tide of [roche, {axis: [.2, .9, .4], elongation: .35}] as TidalFigure[]) {
    const disc = {...base, angle, pitch, tide, ...withLens && {lens}}
    for (let lat = -80; lat <= 80; lat += 10) for (let lon = -180; lon < 180; lon += 15) {
      const p = projectOnPlanetDisc(disc, lon, lat)
      if (p.depth < .05) continue
      const back = locateOnPlanetDisc(disc, p.x, p.y)!
      expect(back).toBeDefined()
      expect({withLens, lon, lat, off: angleBetween(back, {lon, lat}) < 1e-4}).toEqual({withLens, lon, lat, off: true})
      checked++
    }
    // Of two antipodes on the figure (opposite normals) at most one faces the eye.
    const a = projectOnPlanetDisc(disc, 0, 0), b = projectOnPlanetDisc(disc, 180, 0)
    expect(a.depth > 0 && b.depth > 0).toBe(false)
  }
  expect(checked).toBeGreaterThan(1500)
})

test('the outline: picked inside the ellipse, not outside it unless pinned to the limb (0.31)', () => {
  // Long axis across the screen (the middle of the disc is 90° W at spin −90°, so 0° E is the right-hand limb), short
  // axes along the view and up the screen.
  const disc = {...base, angle: -Math.PI / 2, tide: roche}
  const short = (1 - .2534 / 3) / (1 + 2 * .2534 / 3)
  expect(locateOnPlanetDisc(disc, 120 + 99.5, 120)).toBeDefined()
  expect(locateOnPlanetDisc(disc, 120, 120 - 100 * short + .5)).toBeDefined()
  expect(locateOnPlanetDisc(disc, 120, 120 - 100 * short - .5)).toBeUndefined()
  // The sphere of 0.30 took this point (inside the circle, outside the figure).
  expect(locateOnPlanetDisc({...disc, tide: undefined}, 120, 120 - 100 * short - .5)).toBeDefined()
  const pinned = locateOnPlanetDisc(disc, 120, 120 - 100 * short - 30, true)!
  expect(pinned.lat).toBeGreaterThan(80)
  // The tip of the long axis projects onto the long semiaxis.
  const tip = projectOnPlanetDisc(disc, 0, 0)
  expect(Math.abs(tip.x - (120 + 100)) + Math.abs(tip.y - 120)).toBeLessThan(1e-3)
  expect(Math.abs(tip.depth)).toBeLessThan(1e-6)
})

test('a stroke on a tidal disc is drawn where projectOnPlanetDisc puts it (0.31)', () => {
  clearPlanetCanvasCaches()
  const raster = (disc: PlanetDisc): DiscRaster => { const r = disc.radius * 1.05; return {left: disc.x - r, top: disc.y - r, width: Math.ceil(2 * r), height: Math.ceil(2 * r), step: 1} }
  let worst = 0, worstSphere = 0
  // The middle of the disc is at longitude `angle`; strokes between it and the end of the long axis (0° E).
  for (const [angle, pitch, lon, lat] of [[-1.0, 0, -10, 10], [-.9, .3, -5, -20], [1.1, -.2, 15, 15], [-1.2, .4, -20, 25]]) {
    const stroke: PlanetDiscStroke = {lon, lat, radius: .06, color: '#20ff40', strength: 1, mode: 'paint'}
    const disc: PlanetDisc = {...base, angle, pitch, tide: roche, strokes: [stroke]}
    const r = raster(disc), out = new Uint8ClampedArray(r.width * r.height * 4)
    rasterPlanetDisc(disc, r, out, {time: 0})
    let sx = 0, sy = 0, n = 0
    for (let j = 0; j < r.height; j++) for (let i = 0; i < r.width; i++) {
      const o = (j * r.width + i) * 4
      if (out[o + 3] > 200 && out[o + 1] > 25 && out[o + 1] > out[o] * 1.8 && out[o + 1] > out[o + 2] * 1.8) { sx += r.left + i + .5; sy += r.top + j + .5; n++ }
    }
    expect(n).toBeGreaterThan(10)
    const found = {x: sx / n, y: sy / n}, expected = projectOnPlanetDisc(disc, lon, lat), sphere = projectOnPlanetDisc({...disc, tide: undefined}, lon, lat)
    expect(expected.depth).toBeGreaterThan(.1)
    worst = Math.max(worst, Math.hypot(found.x - expected.x, found.y - expected.y))
    worstSphere = Math.max(worstSphere, Math.hypot(found.x - sphere.x, found.y - sphere.y))
  }
  // A foreshortened cap's centroid shifts a little toward the limb.
  if (process.env.ORBCRAFT_PICK_REPORT) console.log(JSON.stringify({strokeCentroidOff: {tide: worst, sphere: worstSphere}}))
  expect(worst).toBeLessThan(3)
  expect(worstSphere).toBeGreaterThan(5)
})

test('without a tide, or with an invalid one, picking is the sphere of 0.30 (0.31)', () => {
  const disc = {...base, angle: .7, pitch: .4}
  for (const [x, y] of [[120, 120], [150, 90], [60, 170], [219, 120]]) {
    const sphere = locateOnPlanetDisc(disc, x, y)
    expect(locateOnPlanetDisc({...disc, tide: undefined}, x, y)).toEqual(sphere)
    expect(locateOnPlanetDisc({...disc, tide: {axis: [0, 0, 0], elongation: .2}}, x, y)).toEqual(sphere)
  }
  expect(projectOnPlanetDisc({...disc, tide: {axis: [1, 0, 0], elongation: 5}}, 30, 20)).toEqual(projectOnPlanetDisc(disc, 30, 20))
})
