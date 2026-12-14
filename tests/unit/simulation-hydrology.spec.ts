import assert from 'node:assert/strict'
import {test} from 'bun:test'
import {sphereGridGeometry} from '../../src/simulation/sphereGrid.ts'
import {analyzeDrainage, drainageBasins, extractLakes, extractRivers, fillDepressions, flowAccumulationD8, flowAccumulationDInf, flowDirectionsD8, flowDirectionsDInf, OUTLET, riverLayer} from '../../src/simulation/hydrology.ts'

const R = 6.0e6 // an authored radius, deliberately not Earth's
const rad = Math.PI / 180

function grid(width: number, height: number, bounds: [number, number, number, number], f: (lon: number, lat: number, x: number, y: number) => number) {
  const [west, south, east, north] = bounds, values = new Float32Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const lon = west + x * (east - west) / (width - 1), lat = north - y * (north - south) / (height - 1)
    values[y * width + x] = f(lon, lat, x, y)
  }
  return {width, height, bounds, values}
}
const distinct = function* (g: import('../../src/simulation/sphereGrid').SphereGridGeometry) {for (let y = 0; y < g.height; y++) for (let x = 0; x < g.columns; x++) yield y * g.width + x}
const angular = (a: number[], b: number[]) => Math.acos(Math.min(1, Math.sin(a[1] * rad) * Math.sin(b[1] * rad) + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos((a[0] - b[0]) * rad)))
// Deterministic rough terrain from a sum of sines (no random source).
const rough = (lon: number, lat: number) => 800 * Math.sin(3 * lon * rad + 1) * Math.cos(2 * lat * rad) + 400 * Math.sin(7 * lon * rad) * Math.sin(5 * lat * rad + .3) + 150 * Math.cos(13 * lon * rad + 11 * lat * rad) + 200

test('cell areas are spherical: a global grid sums to 4 pi R^2 and a regional one to R^2 dLon (sin N - sin S)', () => {
  const global = sphereGridGeometry({width: 361, height: 181, bounds: [-180, -90, 180, 90] as [number, number, number, number]}, R)
  assert.ok(global.wrap)
  assert.ok(Math.abs(global.totalAreaM2 / (4 * Math.PI * R * R) - 1) < 1e-12)
  let sum = 0
  for (const i of distinct(global)) sum += global.areaM2[i]
  assert.ok(Math.abs(sum / global.totalAreaM2 - 1) < 1e-12)
  const regional = sphereGridGeometry({width: 41, height: 31, bounds: [10, 20, 50, 50] as [number, number, number, number]}, R)
  assert.ok(!regional.wrap)
  const expected = R * R * 40 * rad * (Math.sin(50 * rad) - Math.sin(20 * rad))
  assert.ok(Math.abs(regional.totalAreaM2 / expected - 1) < 1e-12)
  assert.throws(() => sphereGridGeometry({width: 3, height: 3, bounds: [0, 0, 1, 1] as [number, number, number, number]}, 0))
})

test('D8 on a cone sends every land node away from the summit, and a tilted plane drains straight downhill', () => {
  const summit = [20, 10]
  const cone = grid(81, 81, [0, -10, 40, 30], (lon: number, lat: number) => 3000 - 400 * angular([lon, lat], summit) / rad)
  const surface = fillDepressions(cone, {radiusM: R})
  const receiver = flowDirectionsD8(surface)
  const g = surface.geometry, position = (i: number) => [g.west + (i % g.width) * g.lonStepDeg, g.latitude[Math.floor(i / g.width)]]
  let land = 0
  for (const i of distinct(g)) {
    if (surface.outlet[i]) {assert.equal(receiver[i], -1); continue}
    land++
    assert.ok(receiver[i] >= 0)
    assert.ok(angular(position(receiver[i]), summit) > angular(position(i), summit), `node ${i} flows uphill from the summit`)
  }
  assert.ok(land > 600) // about pi * 15^2 nodes inside the 7.5 degree coast
  assert.equal(Math.max(...surface.lakeDepthM), 0)

  // Plane falling westward: every interior node's receiver is its western neighbour.
  const plane = grid(30, 20, [100, -5, 115, 5], (lon: number) => 100 + 50 * (lon - 100))
  const ps = fillDepressions(plane, {radiusM: R}), pr = flowDirectionsD8(ps), inf = flowDirectionsDInf(ps)
  for (let y = 1; y < 19; y++) for (let x = 1; x < 29; x++) {
    const i = y * 30 + x
    assert.equal(pr[i], i - 1)
    assert.equal(inf.receiverA[i], i - 1)
    assert.equal(inf.fraction[i], 1)
    assert.ok(Math.abs(inf.azimuthDeg[i] - 270) < 1e-6)
  }
})

test('D-infinity recovers the azimuth of an oblique plane (analytic gradient direction)', () => {
  // z = a*east + b*north in metres on a small equatorial patch; flow azimuth = atan2(-a, -b).
  const a = 1e-3, b = 5e-4
  const g0 = sphereGridGeometry({width: 41, height: 41, bounds: [0, -1, 2, 1] as [number, number, number, number]}, R)
  const plane = grid(41, 41, [0, -1, 2, 1], (lon: number, lat: number, x: number, y: number) => 5000 + a * x * g0.eastM[20] + b * (20 - y) * g0.northM)
  const surface = fillDepressions(plane, {radiusM: R}), inf = flowDirectionsDInf(surface)
  const expected = (Math.atan2(-a, -b) / rad + 360) % 360
  for (let y = 5; y < 36; y++) for (let x = 5; x < 36; x++) {
    const i = y * 41 + x
    assert.ok(Math.abs(inf.azimuthDeg[i] - expected) < .05, `azimuth ${inf.azimuthDeg[i]} vs ${expected}`)
    assert.ok(inf.fraction[i] > 0 && inf.fraction[i] < 1)
  }
})

test('accumulation conserves area: outlets of D8 and D-infinity together hold the whole sphere', () => {
  const world = grid(181, 91, [-180, -90, 180, 90], rough)
  const before = Float32Array.from(world.values)
  const surface = fillDepressions(world, {radiusM: R}), g = surface.geometry
  const d8 = flowDirectionsD8(surface), inf = flowDirectionsDInf(surface)
  const accD8 = flowAccumulationD8(surface, d8), accInf = flowAccumulationDInf(surface, inf)
  let outD8 = 0, outInf = 0, outlets = 0
  for (const i of distinct(g)) if (surface.outlet[i]) {outlets++; outD8 += accD8[i]; outInf += accInf[i]}
  assert.ok(outlets > 100)
  assert.ok(Math.abs(outD8 / g.totalAreaM2 - 1) < 1e-10, `D8 ${outD8 / g.totalAreaM2}`)
  assert.ok(Math.abs(outInf / g.totalAreaM2 - 1) < 1e-10, `Dinf ${outInf / g.totalAreaM2}`)
  // Weighted runoff: a uniform 0.25 runoff ratio scales the total.
  const quarter = flowAccumulationD8(surface, d8, new Float32Array(world.values.length).fill(.25))
  let q = 0
  for (const i of distinct(g)) if (surface.outlet[i]) q += quarter[i]
  assert.ok(Math.abs(q / g.totalAreaM2 - .25) < 1e-10)
  // No interior drainage after filling: every land node reaches an outlet by strictly descending routing.
  for (const i of distinct(g)) {
    if (surface.outlet[i]) continue
    assert.ok(surface.routing[d8[i]] < surface.routing[i])
    assert.ok(surface.waterLevel.values[i] >= world.values[i])
  }
  // Inputs are untouched; the alias column repeats column 0.
  assert.deepEqual(world.values, before)
  for (let y = 0; y < g.height; y++) assert.equal(accD8[y * g.width + g.width - 1], accD8[y * g.width])
})

test('a closed bowl fills to its rim, reports one lake with a spill point, and a sink keeps it dry', () => {
  const centre = [5, 5], D = 3
  const bowl = grid(51, 51, [0, 0, 10, 10], (lon: number, lat: number) => {const d = angular([lon, lat], centre) / rad; return d < D ? 1000 * (d / D) ** 2 : 1000})
  const surface = fillDepressions(bowl, {radiusM: R, seaLevelM: -1})
  const receiver = flowDirectionsD8(surface), g = surface.geometry
  let expectedArea = 0, expectedVolume = 0, deepest = 0
  for (const i of distinct(g)) if (bowl.values[i] < 1000 && !surface.outlet[i]) {
    assert.ok(Math.abs(surface.waterLevel.values[i] - 1000) < 1e-3)
    expectedArea += g.areaM2[i]; expectedVolume += g.areaM2[i] * (1000 - bowl.values[i]); deepest = Math.max(deepest, 1000 - bowl.values[i])
  }
  const lakes = extractLakes(surface, receiver)
  assert.equal(lakes.length, 1)
  const [lake] = lakes
  assert.ok(Math.abs(lake.levelM - 1000) < 1e-3)
  assert.ok(Math.abs(lake.areaM2 / expectedArea - 1) < 1e-9)
  assert.ok(Math.abs(lake.volumeM3 / expectedVolume - 1) < 1e-5)
  assert.ok(Math.abs(lake.maxDepthM - deepest) < 1e-3)
  assert.ok(lake.spill >= 0 && surface.lakeDepthM[lake.spill] === 0)
  // The outline is one closed counterclockwise ring that contains the centre.
  assert.equal(lake.geometry.type, 'Polygon')
  const ring = lake.geometry.coordinates[0]
  assert.deepEqual(ring[0], ring[ring.length - 1])
  let area = 0
  for (let i = 1; i < ring.length; i++) area += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]
  assert.ok(area > 0)
  const lons = ring.map(p => p[0]), lats = ring.map(p => p[1])
  assert.ok(Math.min(...lons) < 5 - 2.5 && Math.max(...lons) > 5 + 2.5 && Math.min(...lats) < 2.5 && Math.max(...lats) > 7.5)

  const sinks = new Uint8Array(bowl.values.length)
  sinks[25 * 51 + 25] = 1
  const dry = fillDepressions(bowl, {radiusM: R, seaLevelM: -1, sinks})
  assert.equal(Math.max(...dry.lakeDepthM), 0)
  const {basins} = drainageBasins(dry, flowDirectionsD8(dry))
  const sinkBasin = basins.find(b => b.kind === 'sink')
  assert.ok(sinkBasin && sinkBasin.areaM2 >= expectedArea * .999)
  assert.equal(dry.outlet[25 * 51 + 25], OUTLET.sink)
})

test('a valley on the antimeridian drains across it, and rivers, basins and lakes wrap', () => {
  // Valley floor on longitude 180 (column 0, aliased by column 360), falling south to the sea below 60 S.
  const valley = grid(361, 181, [-180, -90, 180, 90], (lon: number, lat: number) => lat < -60 ? -500 : 100 + 20 * (180 - Math.abs(lon)) + 3 * (lat + 60))
  const result = analyzeDrainage(valley, {radiusM: R, minRiverAreaM2: 1e12})
  const g = result.surface.geometry, w = g.width
  const at = (lon: number, lat: number) => (90 - lat) * w + (lon + 180)
  // East of the antimeridian (lon -175) flows west towards -180; west of it (lon 175) flows east towards 180.
  const east = at(-175, 0), west = at(175, 0)
  assert.equal(result.receiver[east] % w, 4)
  assert.equal(result.receiver[west] % w, 356)
  // A node right next to it on the west side crosses into column 0.
  assert.equal(result.receiver[at(179, 0)] % w, 0)
  // The trunk river follows the valley floor and steps across the seam between adjacent nodes.
  const trunk = result.rivers.reduce((a, b) => b.upstreamAreaM2 > a.upstreamAreaM2 ? b : a)
  assert.equal(trunk.mouth, 'ocean')
  for (const [lon] of trunk.coordinates.slice(1, -1)) assert.ok(Math.abs(Math.abs(lon) - 180) < 1e-9)
  for (let i = 1; i < trunk.coordinates.length; i++) assert.ok(angular(trunk.coordinates[i - 1], trunk.coordinates[i]) < 1.5 * Math.SQRT2 * rad)
  // Every land node belongs to an ocean basin.
  for (const i of distinct(g)) if (!result.surface.outlet[i]) assert.equal(result.basins[result.basinLabels[i]].kind, 'ocean')
  const layer = riverLayer(result.rivers)
  assert.equal(layer.features.length, result.rivers.length)
  assert.ok(layer.features.every(f => f.geometry.type === 'LineString'))

  // A lake straddling the antimeridian is one lake with an outline that does not span the globe.
  const pit = grid(361, 181, [-180, -90, 180, 90], (lon: number, lat: number) => {
    if (lat < -60) return -500
    const d = angular([lon, lat], [180, 0]) / rad
    return d < 4 ? 400 + 100 * d : 1000 + 3 * (lat + 60)
  })
  const surface = fillDepressions(pit, {radiusM: R})
  const lakes = extractLakes(surface, flowDirectionsD8(surface))
  assert.equal(lakes.length, 1)
  const lons = (lakes[0].geometry as GeoJSON.Polygon).coordinates[0].map(p => p[0])
  assert.ok(Math.max(...lons) - Math.min(...lons) < 10)
})

test('Strahler orders grow only where two streams of the highest order meet', () => {
  const world = grid(181, 91, [-180, -90, 180, 90], rough)
  const surface = fillDepressions(world, {radiusM: R}), receiver = flowDirectionsD8(surface), acc = flowAccumulationD8(surface, receiver)
  const rivers = extractRivers(surface, receiver, acc, 2e11)
  assert.ok(rivers.length > 20)
  const key = (p: import('../../src/core/types').LonLat) => `${p[0]},${p[1]}`
  const starts = new Map(rivers.map(r => [key(r.coordinates[0]), r]))
  const inflow = new Map()
  for (const r of rivers) if (r.mouth === 'confluence') {
    const k = key(r.coordinates[r.coordinates.length - 1])
    inflow.set(k, [...inflow.get(k) ?? [], r.strahler])
  }
  let checked = 0
  for (const [k, orders] of inflow) {
    const downstream = starts.get(k)
    assert.ok(downstream, 'every confluence starts a segment')
    const max = Math.max(...orders), count = orders.filter((o: number) => o === max).length
    assert.equal(downstream.strahler, count >= 2 ? max + 1 : max)
    checked++
  }
  assert.ok(checked > 5)
  for (const r of rivers) if (!inflow.has(key(r.coordinates[0]))) assert.equal(r.strahler, 1)
})
