import {afterEach, describe, expect, test} from 'bun:test'
import {createProjection} from '../../src/core/projection.ts'
import {capOfCaps} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {drawn, pointsOf, runCorpus, same} from './frame-corpus.mjs'

const RAD = Math.PI / 180
const generator = seed => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
afterEach(() => {viewRuns.on = true})

/**
 * A coastline overview as Homo draws one (about 49,000 points): thousands of short lines of up to 31 points in
 * clusters along the coasts of a few continents, and fifteen long lines of 300 to 1,500 points.
 */
function coastline(seed) {
  const random = generator(seed), wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180, bound = lat => Math.max(-89.9, Math.min(89.9, lat))
  const lines = []
  const walk = (lon, lat, count, step) => {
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
  return {type: 'MultiLineString', coordinates: lines}
}

describe('runs of stretches and groups of lines under a view of a sphere', () => {
  test('a cap of caps holds every point of every member, and is null for a member without one or a spread over 80°', () => {
    const random = generator(3)
    const unit = (lon, lat) => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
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
    expect(capOfCaps([one, Float64Array.of(0, 1, 0, 0.1, Math.cos(0.1), Math.sin(0.1))], [0, 1])[3]).toBeCloseTo(Math.PI / 4 + 0.1, 8)
    expect(capOfCaps([one, one], [0, 1])[3]).toBeCloseTo(0.1, 8)
  })

  test('on seeded views of 13 maps, d3 draws the same of crowds of lines as of all of them, and as when every stretch is judged by itself', () => {
    viewRuns.stretches = viewRuns.lines = 0
    const wrong = []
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
  })

  test('a coastline of 49,000 points: the same path on Homo-like views, most of it settled by runs and groups, and the input unchanged', () => {
    const coast = coastline(11), before = JSON.stringify(coast)
    expect(pointsOf(coast)).toBeGreaterThanOrEqual(49000)
    let views = 0, settled = 0, lines = 0
    for (const kind of ['mercator', 'orthographic', 'equal-earth']) for (let i = 0; i < 12; i++) {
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

  test('under a clip circle that is not half the globe, every stretch is judged by itself', () => {
    const coast = coastline(5)
    const projection = createProjection('orthographic', {longitude: 20, latitude: 30, zoom: 3}, {width: 800, height: 600}).clipAngle(60).precision(0)
    viewRuns.stretches = viewRuns.lines = 0
    const viewed = viewGeometry(projection)(coast)
    expect(viewRuns.stretches + viewRuns.lines).toBe(0)
    expect(same(drawn(projection, viewed), drawn(projection, coast))).toBe(true)
  })
})
