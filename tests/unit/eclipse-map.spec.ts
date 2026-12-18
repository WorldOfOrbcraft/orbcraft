// The eclipse-map grid (src/gpu/eclipseMap.ts) against d3's own inverse and `triaxialEllipsoid`, and its pass against
// the reference path (`projection.invert` per pixel) on the same field.
import {expect, test} from 'bun:test'
import {geoGnomonic, type GeoProjection} from 'd3-geo'
import {projectionDefinition} from '../../src/core/projection'
import {register as registerMollweide} from '../../src/projections/by-id/mollweide'
import {register as registerStereographic} from '../../src/projections/by-id/stereographic'
import {register as registerAzimuthalEquidistant} from '../../src/projections/by-id/azimuthal-equidistant'
import {triaxialEllipsoid} from '../../src/guides/triaxial'
import {createEclipseField, eclipseVisibility} from '../../src/gpu/eclipse'
import {createMapGridCache, mapGridBytes, eclipseCones, eclipseMapPass, eclipseMapPoint, GRID_TOLERANCE_DEGREES, mapGridFromInvert, mapGridKey, mapGridLonLat, mapPixelGrid, type EclipseMapShape} from '../../src/gpu/eclipseMap'

registerMollweide(); registerStereographic(); registerAzimuthalEquidistant()
const DEG = 180 / Math.PI

/** As Solar's SurfaceMap: the definition's projection, turned, fitted to the viewport. */
function map(id: string, w: number, h: number, rotate?: [number, number, number], extra?: (p: GeoProjection) => void) {
  const p = projectionDefinition(id as never)!.create()
  if (rotate) p.rotate(rotate)
  p.precision(0.3).fitExtent([[6, 6], [w - 6, h - 6]], {type: 'Sphere'})
  extra?.(p)
  return p
}
const CASES: [string, string, number, number, [number, number, number]?, ((p: GeoProjection) => void)?][] = [
  ['plate carrée', 'equirectangular', 444, 222],
  ['plate carrée zoomed beyond its outline', 'equirectangular', 300, 300, undefined, p => p.scale(p.scale() * 3).translate([-200, 400])],
  ['plate carrée turned in latitude', 'equirectangular', 444, 222, [30, -20, 10]],
  ['Mollweide', 'mollweide', 444, 222],
  ['Mollweide turned', 'mollweide', 444, 222, [120, 0, 0]],
  ['orthographic on the 2024 eclipse', 'orthographic', 432, 432, [92.3, -35.65, 0]],
  ['orthographic on a pole, angle and reflection', 'orthographic', 300, 200, [0, -90, 0], p => p.angle(17).reflectX(true)],
  ['north polar stereographic', 'stereographic', 432, 432, [0, -90, 0], p => p.clipAngle(90)],
  ['azimuthal equidistant across the antimeridian', 'azimuthal-equidistant', 432, 432, [-179.5, 10, 0]],
]

for (const [name, id, w, h, rotate, extra] of CASES) test(`grid of ${name}: every pixel is d3's point`, () => {
  const p = map(id, w, h, rotate, extra)
  const grid = mapPixelGrid(p, id, {width: w, height: h, ratio: 1})
  expect(grid.method).toBe('analytic')
  const reference = mapGridFromInvert(p.invert!.bind(p), {width: w, height: h, ratio: 1})
  let worst = 0, differ = 0
  for (let i = 0; i < w * h; i++) {
    if (grid.valid[i] !== reference.valid[i]) { differ++; continue }
    if (!grid.valid[i]) continue
    const a = grid.unit, b = reference.unit, o = 3 * i
    const cx = a[o + 1] * b[o + 2] - a[o + 2] * b[o + 1], cy = a[o + 2] * b[o] - a[o] * b[o + 2], cz = a[o] * b[o + 1] - a[o + 1] * b[o]
    worst = Math.max(worst, Math.atan2(Math.hypot(cx, cy, cz), a[o] * b[o] + a[o + 1] * b[o + 1] + a[o + 2] * b[o + 2]) * DEG)
  }
  expect(differ).toBe(0)
  // Without the id: the closed form that agrees with d3 on the lattice is found.
  const found = mapPixelGrid(p, undefined, {width: w, height: h, ratio: 1})
  expect(found.method).toBe('analytic')
  expect(found.projection).toBe(id)
  expect(grid.count).toBe(reference.count)
  expect(worst).toBeLessThan(GRID_TOLERANCE_DEGREES)
  // Longitude and latitude as d3 answers them (longitude wrapped).
  const lonLat = mapGridLonLat(grid)
  for (let i = 0; i < w * h; i += 97) {
    if (!grid.valid[i]) { expect(Number.isNaN(lonLat[2 * i])).toBe(true); continue }
    const q = p.invert!([(i % w) + 0.5, Math.floor(i / w) + 0.5])!
    // At a pole (where Mollweide's inverse clamps beyond its outline) longitude means nothing.
    if (Math.abs(q[1]) < 90 - 1e-6) expect(Math.abs(((lonLat[2 * i] - q[0] + 540) % 360) - 180)).toBeLessThan(1e-9)
    expect(Math.abs(lonLat[2 * i + 1] - q[1])).toBeLessThan(1e-9)
  }
})

test('a projection without a closed form, or a recentred one, falls back to projection.invert per pixel and says why', () => {
  const p = map('orthographic', 100, 100)
  expect(mapPixelGrid(p, 'gnomonic', {width: 100, height: 100, ratio: 1})).toMatchObject({method: 'invert', fallback: 'no closed form for gnomonic'})
  p.center([10, 5])
  expect(mapPixelGrid(p, 'orthographic', {width: 100, height: 100, ratio: 1})).toMatchObject({method: 'invert', fallback: 'recentred projection'})
  // A projection that is not what its id says: the lattice check catches it.
  const lie = map('stereographic', 100, 100)
  const grid = mapPixelGrid(lie, 'orthographic', {width: 100, height: 100, ratio: 1})
  expect(grid.method).toBe('invert')
  expect(grid.fallback).toMatch(/closed form/)
  // Nor is any other closed form the gnomonic map's.
  const gnomonic = geoGnomonic().fitExtent([[6, 6], [94, 94]], {type: 'Sphere'})
  expect(mapPixelGrid(gnomonic, undefined, {width: 100, height: 100, ratio: 1})).toMatchObject({method: 'invert', fallback: 'no closed form agrees with projection.invert'})
})

test('the cache keys grids by the inverse, not by the projection object; ratio and size are part of the key', () => {
  const cache = createMapGridCache(2)
  const a = map('orthographic', 200, 200, [10, 20, 0]), b = map('orthographic', 200, 200, [10, 20, 0])
  const g = cache.grid(a, 'orthographic', {width: 200, height: 200, ratio: 1})
  expect(cache.grid(b, 'orthographic', {width: 200, height: 200, ratio: 1})).toBe(g)
  expect(cache.grid(b, 'orthographic', {width: 100, height: 100, ratio: 0.5})).not.toBe(g)
  b.rotate([10, 20.0001, 0])
  expect(mapGridKey(a, 'orthographic', g)).not.toBe(mapGridKey(b, 'orthographic', g))
  cache.grid(b, 'orthographic', g)
  expect(cache.size).toBe(2)
  // The least recently used went.
  expect(cache.grid(a, 'orthographic', {width: 200, height: 200, ratio: 1})).not.toBe(g)
  cache.clear()
  expect(cache.size).toBe(0)
  expect(() => mapPixelGrid(a, 'orthographic', {width: 0, height: 1, ratio: 1})).toThrow(RangeError)
})

const shapes: [string, EclipseMapShape][] = [
  ['sphere', {a: 6371e3, b: 6371e3, c: 6371e3, latitude: 'planetocentric'}],
  ['WGS 84, geodetic', {a: 6378137, b: 6378137, c: 6356752.314245179, latitude: 'planetographic'}],
  ['triaxial, planetocentric', {a: 1000e3, b: 900e3, c: 800e3, latitude: 'planetocentric'}],
]
for (const [name, shape] of shapes) test(`surface points of the pass on the ${name} are triaxialEllipsoid's`, () => {
  const body = triaxialEllipsoid(shape)
  const p = map('orthographic', 120, 120, [40, -30, 0])
  const grid = mapPixelGrid(p, 'orthographic', {width: 120, height: 120, ratio: 1}), lonLat = mapGridLonLat(grid)
  let worst = 0
  for (let i = 0; i < grid.valid.length; i++) {
    const mine = eclipseMapPoint(grid, shape, i, 1)
    if (!mine) continue
    const theirs = body.surfacePoint([lonLat[2 * i], lonLat[2 * i + 1]])
    worst = Math.max(worst, Math.hypot(mine[0] - theirs[0], mine[1] - theirs[1], mine[2] - theirs[2]))
  }
  // Metres: a few ulps of 6.4e6 m.
  expect(worst).toBeLessThan(1e-6)
})

// A Moon-like caster over a sphere of radius 1000 km, the Sun along −x: the axis meets the antimeridian.
const R = 1000
const light = {x: -1.496e8, y: 0, z: 0, radius: 695700}
const casters = [{x: -60 * R, y: 0.3 * R, z: -0.2 * R, radius: 0.27 * R}, {x: -40 * R, y: -0.5 * R, z: 0.4 * R, radius: 0.1 * R}]
const sphere: EclipseMapShape = {a: R * 1000, b: R * 1000, c: R * 1000, latitude: 'planetocentric'}
const field = createEclipseField(R, light, casters)!
const geometry = {receiverRadius: R, light, cones: eclipseCones(light, casters), unitMetres: 1000}

for (const [name, id, rotate] of [['plate carrée', 'equirectangular', undefined], ['orthographic', 'orthographic', [180, 0, 0]], ['Mollweide', 'mollweide', [180, 0, 0]]] as const)
  test(`pass on the ${name}: the closed-form grid draws what the reference path draws, and the cones cut no shaded pixel`, () => {
    const w = 360, h = 180
    const p = map(id, w, h, rotate as [number, number, number] | undefined)
    const fast = eclipseMapPass(field, mapPixelGrid(p, id, {width: w, height: h, ratio: 1}), sphere, geometry)
    const slow = eclipseMapPass(field, mapGridFromInvert(p.invert!.bind(p), {width: w, height: h, ratio: 1}), sphere, geometry)
    expect({...fast, scratch: 0, minimum: 0}).toEqual({...slow, scratch: 0, minimum: 0})
    expect(Math.abs(fast.minimum - slow.minimum)).toBeLessThan(1e-12)
    let worst = 0
    for (let i = 0; i < w * h; i++) worst = Math.max(worst, Math.abs(fast.scratch.visibility[i] - slow.scratch.visibility[i]))
    expect(worst).toBeLessThan(1e-6)
    expect(fast.shaded).toBeGreaterThan(100)
    // Without the cones: every shaded pixel was let through.
    const grid = mapPixelGrid(p, id, {width: w, height: h, ratio: 1})
    let missed = 0
    for (let i = 0; i < w * h; i++) {
      const q = eclipseMapPoint(grid, sphere, i, 1000)
      if (!q) continue
      const sx = light.x - q[0], sy = light.y - q[1], sz = light.z - q[2]
      const up = (q[0] * sx + q[1] * sy + q[2] * sz) / Math.hypot(...q) / Math.hypot(sx, sy, sz) >= -light.radius / Math.hypot(light.x, light.y, light.z)
      if (up && eclipseVisibility(field, q[0] / R, q[1] / R, q[2] / R) < 1 - 1e-6 && !(fast.scratch.visibility[i] < 1 - 1e-6)) missed++
    }
    expect(missed).toBe(0)
  })

test('the plate carrée pass is symmetric about the antimeridian for a shadow centred on it', () => {
  const one = [{x: -20 * R, y: 0, z: 0, radius: 0.2 * R}]
  const f = createEclipseField(R, light, one)!
  const w = 720, h = 360, p = map('equirectangular', w, h)
  p.scale(w / (2 * Math.PI)).translate([w / 2, h / 2])
  const {scratch} = eclipseMapPass(f, mapPixelGrid(p, 'equirectangular', {width: w, height: h, ratio: 1}), sphere, {...geometry, cones: eclipseCones(light, one)})
  const v = (x: number, y: number) => scratch.visibility[y * w + x]
  expect(v(0, h / 2)).toBeLessThan(1)
  for (const dx of [0, 5, 20]) expect(Math.abs(v(dx, h / 2) - v(w - 1 - dx, h / 2))).toBeLessThan(1e-6)
})

test('inferred projection families with the same camera cannot return one another’s samples',()=>{
  const cache=createMapGridCache({onePerSize:true})
  const size={width:70,height:55,ratio:1}
  const a=map('orthographic',70,55).rotate([0,0,0]).scale(25).translate([35,27.5])
  const b=map('stereographic',70,55).rotate([0,0,0]).scale(25).translate([35,27.5])
  const g=cache.grid(a,undefined,size)
  expect(cache.peek(b,undefined,size)).toBeUndefined()
  const h=cache.grid(b,undefined,size)
  expect(h).not.toBe(g)
  expect(h.unit[47]).not.toBe(g.unit[47])
  expect(cache.size).toBe(1)
  expect(cache.peek(a,undefined,size)).toBeUndefined()
})

test('account for exact coordinate tables and evict over-budget views without hiding a usable result',()=>{
  const pixels=80*80, size={width:80,height:80,ratio:1}
  const p=map('orthographic',80,80)
  const cache=createMapGridCache({maxBytes:pixels*60,maxShare:.5})
  expect(cache.fits(pixels)).toBe(true)
  expect(cache.fits(pixels,true)).toBe(false)
  const g=cache.grid(p,'orthographic',size)
  expect(cache.bytes).toBe(pixels*25)
  expect(cache.lonLat(g).length).toBe(pixels*2)
  expect(mapGridBytes(g)).toBe(pixels*41)
  expect(cache.bytes).toBe(0)
  cache.setBudget(pixels*82)
  const h=cache.grid(p,'orthographic',size)
  mapGridLonLat(h)
  expect(cache.bytes).toBe(pixels*41)
  cache.setBudget(0)
  expect(cache.size).toBe(0)
  expect(cache.grid(p,undefined,size).count).toBeGreaterThan(0)
  expect(cache.size).toBe(0)
})

test('the bare inverse is called once per pixel and later edits cannot move a captured map',()=>{
  let offset=1, calls=0
  const g=mapGridFromInvert(([x,y])=>{calls++;return x<1?[x+offset,y]:null},{width:2,height:1,ratio:1})
  offset=50
  expect(Array.from(mapGridLonLat(g))).toEqual([1.5,.5,NaN,NaN])
  expect(calls).toBe(2)
  expect(mapGridBytes(g)).toBe(82)
})

test('invalid capacity and lattice sizes fail before starting any cache or sampling loop',()=>{
  for(const bad of [-1,NaN,Infinity,.4])expect(()=>createMapGridCache(bad)).toThrow(RangeError)
  const empty=createMapGridCache(0)
  const p=map('orthographic',80,80)
  const size={width:80,height:80,ratio:1}
  expect(empty.grid(p,undefined,size).count).toBeGreaterThan(0)
  expect(empty.size).toBe(0)
  expect(()=>empty.setBudget(NaN)).toThrow(RangeError)
  expect(()=>mapPixelGrid(p,undefined,size,{lattice:Infinity})).toThrow(RangeError)
  expect(mapPixelGrid(p,'toString',size).method).toBe('invert')
})
