import {describe, expect, test} from 'bun:test'
import {geoEqualEarthRaw, geoEquirectangularRaw, geoOrthographicRaw, geoStereographic} from 'd3-geo'
import {beyondFrame, sphereView} from '../../src/overlays/caps.ts'
import {registerProjectionFrame} from '../../src/core/frames.ts'
import {stereographicFrame} from '../../src/projections/frames.ts'

// The margins that `beyondFrame` keeps against the last digits of a formula and against what d3 does near a pole or
// a clip circle. On the maps and views the corpus makes, the margin of a thousandth of a pixel round the clip
// rectangle covers the last digits as well, and a cap that holds an edge d3 takes through a pole holds the pole: the
// corpus cannot tell these margins from none. Each is held here to what it says, on frames made by hand.

const RAD = Math.PI / 180
const identity = Float64Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1)
/** A cap round a unit vector, of the given radius in radians. */
const capOf = (x: number, y: number, z: number, r: number) => Float64Array.of(x, y, z, r, Math.cos(r), Math.sin(r))
/** A frame by hand: the turned sphere is the sphere, and the sides are in units of the scale. */
const frameOf = (raw: import('d3-geo').GeoRawProjection, cylindrical: boolean, sides: Partial<import('../../src/overlays/caps').ViewFrame>, reach = cylindrical ? -1 : Math.cos(Math.PI / 2 + 1e-6)) =>
  ({rows: identity, monotone: false, cylindrical, raw, reach, left: -10, right: 10, top: 10, bottom: -10, ...sides})

describe('the room beyondFrame keeps on s and f (ROOM)', () => {
  // Under a relative 10⁻¹² of the formula's own value, the last digits decide on which side of a side a point lies.
  test('pseudocylindrical: a cap whose x lies beyond the right side by less than a part in 10¹² of it is not beyond', () => {
    // On the equirectangular map f is 1, and the westmost x of a cap on the equator is its westmost longitude.
    const cap = capOf(Math.cos(1), Math.sin(1), 0, 0.1), west = Math.atan2(Math.sin(1), Math.cos(1)) - Math.asin(Math.sin(0.1)) - 1e-9
    expect(beyondFrame(frameOf(geoEquirectangularRaw, true, {right: west * (1 - 0.5e-12) - 1e-12}), cap)).toBe(false)
    expect(beyondFrame(frameOf(geoEquirectangularRaw, true, {right: west * (1 - 2e-12) - 1e-12}), cap)).toBe(true)
    // The other way: the eastmost x short of the left side.
    const east = 1 + Math.asin(Math.sin(0.1)) + 1e-9
    expect(beyondFrame(frameOf(geoEquirectangularRaw, true, {left: east * (1 + 0.5e-12) + 1e-12}), cap)).toBe(false)
    expect(beyondFrame(frameOf(geoEquirectangularRaw, true, {left: east * (1 + 2e-12) + 1e-12}), cap)).toBe(true)
  })
  test('azimuthal: a cap whose x lies beyond the right side by less than a part in 10¹² of it is not beyond', () => {
    // On the orthographic map s is 1, and x is the turned y.
    const a = 0.5, r = 0.05, cap = capOf(Math.cos(a), Math.sin(a), 0, r), west = Math.sin(a) * Math.cos(r) - Math.cos(a) * Math.sin(r)
    expect(beyondFrame(frameOf(geoOrthographicRaw, false, {right: west * (1 - 0.5e-12) - 1e-12}), cap)).toBe(false)
    expect(beyondFrame(frameOf(geoOrthographicRaw, false, {right: west * (1 - 2e-12) - 1e-12}), cap)).toBe(true)
  })
})

describe('the clearance of a pole of the turned sphere under a pseudocylindrical map', () => {
  // d3 puts the pole itself on an edge whose ends lie on opposite meridians to a millionth of a radian, and draws it
  // where the map puts the pole: a cap that comes within 10⁻⁴ of a pole is left to d3, whatever the formula says.
  const near = (colatitude: number, radius: number) => capOf(Math.sin(colatitude) * Math.cos(1), Math.sin(colatitude) * Math.sin(1), Math.cos(colatitude), radius)
  test('a cap that keeps clear of the pole by less than 10⁻⁴ is never beyond', () => {
    // Everything of these caps lies right of the right side, at x = 0.1: their longitudes are 0.4 or more.
    const frame = frameOf(geoEqualEarthRaw, true, {right: 0.1})
    expect(beyondFrame(frame, near(1e-3, 2e-4))).toBe(true)
    expect(beyondFrame(frame, near(1.5e-4, 3e-5))).toBe(true)
    expect(beyondFrame(frame, near(9e-5, 3e-5))).toBe(false)
    expect(beyondFrame(frame, near(5e-5, 2e-5))).toBe(false)
    // And below the bottom: the northern pole is the farthest point of a cap round it.
    const below = frameOf(geoEqualEarthRaw, true, {bottom: 2})
    expect(beyondFrame(below, near(1e-3, 2e-4))).toBe(true)
    expect(beyondFrame(below, near(5e-5, 2e-5))).toBe(false)
  })
})

describe('the clearance of the cut under a pseudocylindrical map', () => {
  // d3 may take a point within a millionth of a radian of the turned antimeridian for one on the other side of it,
  // and draw it at the other edge of the map: a cap that comes that near the cut is left to d3.
  const by = (gap: number, r = 0.01) => {const lon = Math.PI - gap - Math.asin(Math.sin(r)) - 1e-9; return capOf(Math.cos(lon), Math.sin(lon), 0, r)}
  test('a cap that keeps clear of the cut by less than a millionth of a radian is never beyond', () => {
    // Everything of these caps lies right of the right side, at x = 1.
    const frame = frameOf(geoEqualEarthRaw, true, {right: 1})
    expect(beyondFrame(frame, by(1e-4))).toBe(true)
    expect(beyondFrame(frame, by(2e-6))).toBe(true)
    expect(beyondFrame(frame, by(5e-7))).toBe(false)
    expect(beyondFrame(frame, by(0))).toBe(false)
  })
})

describe('the reach of an azimuthal map beyond its clip circle', () => {
  // d3 passes nothing of a line from beyond its clip circle; the culling counts a millionth of a radian more.
  test('a cap is taken to reach no farther in than s at the circle a millionth of a radian out', () => {
    registerProjectionFrame(stereographicFrame)
    const angle = 170, frame = sphereView(geoStereographic().clipAngle(angle).scale(100).translate([0, 0]).clipExtent([[-1e4, -1e4], [1e4, 1e4]]))!.frame
    expect(frame!.reach).toBe(Math.cos(angle * RAD + 1e-6))
    // A cap across the circle: x of it is at most its largest turned y, which it has nearest the middle of the map,
    // times s at the least turned x that counts, which is the reach.
    const r = 1e-5, c = capOf(Math.cos(angle * RAD), Math.sin(angle * RAD), 0, r)
    const s = (x: number) => 1 / (1 + x), y = Math.sin(angle * RAD - r), atCircle = y * s(Math.cos(angle * RAD)), atReach = y * s(frame!.reach)
    expect(atReach).toBeGreaterThan(atCircle * (1 + 1e-6))
    // A left side between the two: the cap is not beyond it.
    expect(beyondFrame({...frame!, bounds: undefined, left: (atCircle + atReach) / 2, right: 1e9, top: 1e9, bottom: -1e9}, c)).toBe(false)
    expect(beyondFrame({...frame!, bounds: undefined, left: atReach * (1 + 1e-6), right: 1e9, top: 1e9, bottom: -1e9}, c)).toBe(true)
  })
})
