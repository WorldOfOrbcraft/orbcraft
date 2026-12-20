import {afterEach, describe, expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection.ts'
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoOrthographic, geoRotation, geoStereographic} from 'd3-geo'
import {capChordFree, capOfCaps, capOfLine, capState, sphereView} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {drawn, pointsOf, runCorpus, same} from './frame-corpus.ts'
import {lcg as generator} from '../fixtures/random'

const RAD = Math.PI / 180
afterEach(() => {viewRuns.on = true})

/**
 * A coastline overview as Homo draws one (about 49,000 points): thousands of short lines of up to 31 points in
 * clusters along the coasts of a few continents, and fifteen long lines of 300 to 1,500 points.
 */
function coastline(seed: number) {
  const random = generator(seed), wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180, bound = (lat: number) => Math.max(-89.9, Math.min(89.9, lat))
  const lines = []
  const walk = (lon: number, lat: number, count: number, step: number) => {
    const out = []
    let heading = random() * 2 * Math.PI
    for (let i = 0; i < count; i++) {
      out.push([wrap(lon), bound(lat)])
      heading += (random() - 0.5) * 0.8
      lon += Math.cos(heading) * step / Math.max(0.2, Math.cos(lat * RAD)); lat += Math.sin(heading) * step
    }
    return out
  }
  for (let n = 0; n < 15; n++) lines.push(walk(random() * 360 - 180, random() * 140 - 70, 300 + Math.floor(random() * 1200), 0.02 + random() * 0.1))
  let points = lines.reduce((sum, line) => sum + line.length, 0)
  while (points < 49000) {
    const lon = random() * 360 - 180, lat = random() * 160 - 80
    for (let n = 20 + Math.floor(random() * 200); n > 0 && points < 49000; n--) {
      const line = walk(lon + (random() - 0.5) * 30, lat + (random() - 0.5) * 20, 2 + Math.floor(random() * 30), 0.01 + random() * 0.08)
      lines.splice(Math.floor(random() * (lines.length + 1)), 0, line)
      points += line.length
    }
  }
  return {type: 'MultiLineString' as const, coordinates: lines}
}

describe('runs of stretches and groups of lines under a view of a sphere', () => {
  test('a cap of caps holds every point of every member, and is null for a member without one or a spread over 80°', () => {
    const random = generator(3)
    const unit = (lon: number, lat: number) => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
    let checked = 0
    for (let trial = 0; trial < 500; trial++) {
      const lon = random() * 2 * Math.PI, lat = Math.asin(random() * 2 - 1), spread = 10 ** (random() * 4 - 5) * (random() < 0.5 ? 1 : 2000)
      const caps = [], members = []
      for (let k = 2 + Math.floor(random() * 8); k > 0; k--) {
        const [x, y, z] = unit(lon + (random() - 0.5) * spread, lat + (random() - 0.5) * spread), r = random() * spread
        members.push(caps.length)
        caps.push(Float64Array.of(x, y, z, r, Math.cos(r), Math.sin(r)))
      }
      const cap = capOfCaps(caps, members)
      if (!cap) continue
      checked++
      expect(cap[3]).toBeLessThan(80 * RAD)
      for (const member of caps) {
        // The point of the member farthest from the centre of the cap: along the great circle through both centres.
        const d = Math.max(-1, Math.min(1, member[0] * cap[0] + member[1] * cap[1] + member[2] * cap[2]))
        expect(Math.acos(d) + member[3]).toBeLessThanOrEqual(cap[3])
      }
    }
    expect(checked).toBeGreaterThan(300)
    const one = Float64Array.of(1, 0, 0, 0.1, Math.cos(0.1), Math.sin(0.1))
    expect(capOfCaps([one, null], [0, 1])).toBeNull()
    expect(capOfCaps([one, Float64Array.of(Math.cos(170 * RAD), Math.sin(170 * RAD), 0, 0.1, Math.cos(0.1), Math.sin(0.1))], [0, 1])).toBeNull()
    expect(capOfCaps([one, Float64Array.of(0, 1, 0, 0.1, Math.cos(0.1), Math.sin(0.1))], [0, 1])![3]).toBeCloseTo(Math.PI / 4 + 0.1, 8)
    expect(capOfCaps([one, one], [0, 1])![3]).toBeCloseTo(0.1, 8)
  })

  // About 8 s of d3 drawing unloaded (520 views); the limit leaves room for a loaded machine.
  test('on seeded views of 13 maps, d3 draws the same of crowds of lines as of all of them, and as when every stretch is judged by itself', () => {
    viewRuns.stretches = viewRuns.lines = 0
    const wrong: unknown[] = []
    let crowds = 0, given = 0, all = 0
    for (let seed = 1; seed <= 20; seed++) {
      const stats = runCorpus({views: 26, seed: 20261210 + seed, crowd: 0.7, onWrong: ({name}) => wrong.push(name)})
      expect(stats.differs).toBe(0)
      crowds += stats.crowds; given += stats.given; all += stats.all
    }
    expect(wrong).toEqual([])
    expect(crowds).toBeGreaterThan(2500)
    // Runs and groups are judged and leave things out: without them both counts are 0.
    expect(viewRuns.stretches).toBeGreaterThan(1000)
    expect(viewRuns.lines).toBeGreaterThan(50000)
    expect(given).toBeLessThan(all * 0.6)
  }, 60_000)

  test('a coastline of 49,000 points: the same path on Homo-like views, most of it settled by runs and groups, and the input unchanged', () => {
    const coast = coastline(11), before = JSON.stringify(coast)
    expect(pointsOf(coast)).toBeGreaterThanOrEqual(49000)
    let views = 0, settled = 0, lines = 0
    for (const kind of ['mercator', 'orthographic', 'equal-earth'] as const) for (let i = 0; i < 12; i++) {
      const projection = createProjection(kind, {longitude: -170 + i * 29, latitude: -60 + (i * 37) % 120, zoom: 2.5 + (i % 4) * 0.7}, i % 2 ? {width: 390, height: 844} : {width: 1280, height: 860})
      projection.precision(0)
      viewRuns.stretches = viewRuns.lines = 0
      const viewed = viewGeometry(projection)(coast)
      settled += viewRuns.stretches; lines += viewRuns.lines
      viewRuns.on = false
      const one = viewGeometry(projection)(coast)
      viewRuns.on = true
      const path = drawn(projection, viewed)
      expect(same(path, drawn(projection, one))).toBe(true)
      expect(same(path, drawn(projection, coast))).toBe(true)
      views++
    }
    expect(views).toBe(36)
    expect(lines / views).toBeGreaterThan(1000)
    expect(settled / views).toBeGreaterThan(100)
    expect(JSON.stringify(coast)).toBe(before)
  })

  test('under a clip circle that is not half the globe (#11): runs and groups go as one where their cap keeps clear of chords, and d3 draws the same', () => {
    const coast = coastline(5), long = {type: 'LineString' as const, coordinates: coast.coordinates.filter(line => line.length >= 300)[0]}
    let settled = 0, lines = 0
    for (const [make, angle] of [[geoOrthographic, 60], [geoStereographic, 120], [geoAzimuthalEquidistant, 170], [geoAzimuthalEqualArea, 150]] as const) {
      for (let i = 0; i < 6; i++) {
        const projection = make().rotate([150 - i * 53, 50 - i * 21]).scale(256 * 2 ** (2 + (i % 3) * 0.8) / (2 * Math.PI)).translate([450, 350]).clipExtent([[0, 0], [900, 700]]).clipAngle(angle).precision(i % 2 ? 0 : 0.7)
        expect(sphereView(projection)!.half).toBe(false)
        // The first view judges every stretch; the second one has the runs and groups.
        viewGeometry(projection)(coast); viewGeometry(projection)(long)
        viewRuns.stretches = viewRuns.lines = 0
        const viewed = viewGeometry(projection)(coast), part = viewGeometry(projection)(long)
        settled += viewRuns.stretches; lines += viewRuns.lines
        viewRuns.on = false
        const one = viewGeometry(projection)(coast)
        viewRuns.on = true
        expect(same(drawn(projection, viewed), drawn(projection, coast))).toBe(true)
        expect(same(drawn(projection, viewed), drawn(projection, one))).toBe(true)
        expect(same(drawn(projection, part), drawn(projection, long))).toBe(true)
      }
    }
    expect(lines).toBeGreaterThan(10000)
    expect(settled).toBeGreaterThan(100)
  })

  test('a run or a group on the meridian of the centre of such a circle, where d3 draws a chord of it, is still given to d3', () => {
    // Under a circle of 142° (cull-exact.spec.ts), an edge along the turned meridian of 0° whose ends lie on either side
    // of it in the last digits and whose latitudes span -38°, far below the view: d3 asks it for a passage through the
    // circle by latitude alone, finds one on the other half of the meridian, and draws a line across the view.
    const projection = geoStereographic().rotate([-20, -10]).clipAngle(142).scale(20000).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7)
    const view = sphereView(projection), turned = geoRotation([-20, -10])
    expect(view!.half).toBe(false)
    const along = (from: number, to: number, count: number, off = 0) => Array.from({length: count}, (_, i) => turned.invert([off + (i % 2 ? 1e-13 : -1e-13), from + (to - from) * i / (count - 1)]))
    const line = {type: 'LineString' as const, coordinates: along(-60, -20, 400)}
    const crowd = {type: 'MultiLineString' as const, coordinates: Array.from({length: 40}, (_, i) => along(-40 + i * 0.01, -36 - i * 0.01, 3))}
    for (const geometry of [line, crowd]) {
      const whole = drawn(projection, geometry)
      expect(whole.length).toBeGreaterThan(0)
      viewGeometry(projection)(geometry)
      // The second view: the caps of the line, of its runs and of the group lie wholly beyond the view, on that meridian.
      const viewed = viewGeometry(projection)(geometry)
      expect(same(whole, drawn(projection, viewed))).toBe(true)
    }
    const cap = capOfLine(line.coordinates.flat())
    expect(capState(view!, cap!, false)).toBe(0)
    expect(capChordFree(view!, cap!)).toBe(false)
    // Sixty degrees off that meridian, the line keeps clear of chords and goes as one, from its second view on.
    const aside = {type: 'LineString' as const, coordinates: along(-60, -20, 400, 60)}
    expect(capChordFree(view!, capOfLine(aside.coordinates.flat())!)).toBe(true)
    expect(drawn(projection, aside)).toEqual([])
    viewGeometry(projection)(aside)
    viewRuns.stretches = 0
    expect(viewGeometry(projection)(aside)).toBeNull()
    expect(viewRuns.stretches).toBeGreaterThan(0)
  })
})
