// Seeded views of the maps whose formula is known (`ViewFrame`), with lines and polygons near them, for comparing
// what d3 draws of all of a geometry with what it draws of what viewGeometry leaves. The unit tests run a few hundred
// views of it; `bun tests/unit/frame-corpus.mjs <views> <seed> [maps|polar] [sharpness] [meridians]` runs as many as asked and prints the counts.
// The thirteen maps of 0.15.3 are the default; the monotone Winkel tripel (`MONOTONE`), the three conic maps (`CONIC`,
// with standard parallels drawn for each view) and transverse Mercator (`TRANSVERSE`) are run by name, so that the
// counts of the thirteen stay those of 0.15.3.
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoEqualEarth, geoEquirectangular, geoGnomonic, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoRotation, geoStereographic, geoTransverseMercator} from 'd3-geo'
import {geoEckert4, geoMollweide, geoRobinson, geoSinusoidal, geoWinkel3} from 'd3-geo-projection'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {capOfPolygons, sphereView} from '../../src/overlays/caps.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {equalEarthFrame, equirectangularFrame, mercatorFrame, naturalEarthFrame, orthographicFrame, projectionFrames, registerProjectionFrame} from '../../src/core/frames.ts'
import {conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame} from '../../src/overlays/frames/conic.ts'
import {transverseMercatorFrame} from '../../src/overlays/frames/transverse.ts'
import {azimuthalEqualAreaFrame, azimuthalEquidistantFrame, eckert4Frame, gnomonicFrame, mollweideFrame, robinsonFrame, sinusoidalFrame, stereographicFrame, winkelTripelFrame} from '../../src/projections/frames.ts'

const RAD = Math.PI / 180

export const PSEUDOCYLINDRICAL = {geoEqualEarth, geoNaturalEarth1, geoMollweide, geoSinusoidal, geoEckert4, geoRobinson, geoMercator, geoEquirectangular}
export const AZIMUTHAL = {geoOrthographic, geoStereographic, geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoGnomonic}
export const MONOTONE = {geoWinkel3}
export const CONIC = {geoConicConformal, geoConicEqualArea, geoConicEquidistant}
export const TRANSVERSE = {geoTransverseMercator}
/** The frames of the fourteen maps, by the names above; the corpus registers them all (`registerProjectionFrame`). */
export const FRAMES = {
  geoEqualEarth: equalEarthFrame, geoNaturalEarth1: naturalEarthFrame, geoMollweide: mollweideFrame, geoSinusoidal: sinusoidalFrame, geoEckert4: eckert4Frame,
  geoRobinson: robinsonFrame, geoMercator: mercatorFrame, geoEquirectangular: equirectangularFrame, geoOrthographic: orthographicFrame,
  geoStereographic: stereographicFrame, geoAzimuthalEqualArea: azimuthalEqualAreaFrame, geoAzimuthalEquidistant: azimuthalEquidistantFrame, geoGnomonic: gnomonicFrame,
  geoWinkel3: winkelTripelFrame,
}
/**
 * The frames that read their own bounds (`FrameReading`), of the conic maps and transverse Mercator. They are registered
 * only while a corpus of those maps runs (`withReading`): Bun runs the unit tests in one realm, and other tests take
 * these maps for maps whose formula is not known.
 */
export const READING = {geoConicConformal: conicConformalFrame, geoConicEqualArea: conicEqualAreaFrame, geoConicEquidistant: conicEquidistantFrame, geoTransverseMercator: transverseMercatorFrame}
// FRAMELESS=1 runs the corpus with no frame registered: every map is culled without its formula.
if (!process.env.FRAMELESS) registerProjectionFrame(...Object.values(FRAMES))
/** Registers the frames of READING (unless FRAMELESS), runs `run`, and takes them out of the registry again. */
export function withReading(run) {
  const added = process.env.FRAMELESS ? [] : Object.values(READING).filter(frame => !projectionFrames.includes(frame))
  registerProjectionFrame(...added)
  try {return run()} finally {for (const frame of added) projectionFrames.splice(projectionFrames.indexOf(frame), 1)}
}

/**
 * Runs `run` with the frames of READING out of the registry, and puts back those it took: since 0.15.5 the definitions
 * of `/projections` carry them, so a test that registers the catalogue registers them for the realm.
 */
export function withoutReading(run) {
  const out = Object.values(READING).filter(frame => projectionFrames.includes(frame))
  for (const frame of out) projectionFrames.splice(projectionFrames.indexOf(frame), 1)
  try {return run()} finally {registerProjectionFrame(...out)}
}

/** The turn d3 applies to the sphere of a projection: transverse Mercator adds a quarter turn to the third angle it reports. */
export const turnOf = projection => {const r = projection.rotate(); return TRANSVERSE_MAKERS.has(projection) ? [r[0], r[1], r[2] + 90] : r}
const TRANSVERSE_MAKERS = new WeakSet()
/** Standard parallels for a conic view: d3's defaults now and then, a single one, or two in either hemisphere. */
const parallelsOf = random => {
  const pick = random(), a = random() * 170 - 85
  return pick < 0.15 ? null : pick < 0.3 ? [a, a] : [a, Math.max(-89, Math.min(89, a + (random() - 0.5) * 120))]
}

/** What d3 draws of a geometry: the calls it makes on a canvas, one after the other. */
export const drawn = (projection, geometry) => {
  const out = []
  const context = {
    moveTo(x, y) {out.push('M', x, y)}, lineTo(x, y) {out.push('L', x, y)}, closePath() {out.push('Z')},
    arc(x, y, r) {out.push('A', x, y, r)}, rect(x, y, w, h) {out.push('R', x, y, w, h)},
  }
  if (geometry) geoPath(projection, context)(geometry)
  return out
}
/** The same calls with the same numbers, to the last bit. */
export const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
export const pointsOf = geometry => !geometry ? 0 : geometry.type === 'LineString' ? geometry.coordinates.length
  : geometry.type === 'Polygon' || geometry.type === 'MultiLineString' ? geometry.coordinates.reduce((sum, line) => sum + line.length, 0)
    : geometry.coordinates.reduce((sum, polygon) => sum + polygon.reduce((total, ring) => total + ring.length, 0), 0)

/**
 * Points on exact meridians: the geographic meridian of the centre of a view and the one opposite, meridians of the
 * turned sphere (through the poles d3 measures against, the meridian of the centre of its clip circle among them) and
 * the meridians opposite, and the poles of both. `count` points, most of them on one meridian or its opposite, so
 * that many edges run along a meridian, as borders along 0° do on a globe centred on 0°.
 */
export function meridional(random, projection, count) {
  const rotation = geoRotation(turnOf(projection)), wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180
  const turned = random() < 0.6, base = turned ? [0, 180, -180, 90, -90, random() * 360 - 180][Math.floor(random() * 6)] : [-projection.rotate()[0], 0, 180, -180][Math.floor(random() * 4)]
  const latitude = () => random() < 0.3 ? (random() < 0.5 ? -1 : 1) * 90 * (1 - random() * random() * 0.2) : random() * 180 - 90
  const out = []
  for (let i = 0; i < count; i++) {
    const pick = random()
    const lon = pick < 0.7 ? base : pick < 0.85 ? base + 180 : NaN
    if (pick < 0.85) out.push(turned ? rotation.invert([wrap(lon), latitude()]) : [wrap(lon) === -180 && random() < 0.5 ? 180 : wrap(lon), latitude()])
    else if (pick < 0.95) out.push(random() < 0.5 ? [random() * 360 - 180, random() < 0.5 ? 90 : -90] : rotation.invert([random() * 360 - 180, random() < 0.5 ? 90 : -90]))
    else out.push([random() * 360 - 180, random() * 180 - 90])
  }
  return out
}

/**
 * A closed ring on exact meridians (`meridional`): half the time a sliver of two such points and a third a little off
 * the meridian of one of them, wound either way, so that an edge along a meridian is all a small polygon holds.
 */
export function meridionalRing(random, projection) {
  let out
  if (random() < 0.5) {
    const [a, b] = meridional(random, projection, 2), off = 10 ** (random() * 3 - 3) * (random() < 0.5 ? -1 : 1), by = random() < 0.5 ? b : a
    const c = [Math.max(-180, Math.min(180, by[0] + off)), random() < 0.3 ? (a[1] + b[1]) / 2 : by[1]]
    out = random() < 0.5 ? [a, b, c] : [a, c, b]
  } else out = meridional(random, projection, 3 + Math.floor(random() * (random() < 0.5 ? 6 : 40)))
  out.push(out[0])
  return out
}

/**
 * Runs `views` seeded views, cycling through `maps` (names of PSEUDOCYLINDRICAL and AZIMUTHAL), 12 geometries a
 * view, a third of them polygons, and counts what is left out. `wrong` counts geometries of which d3 draws another
 * path than of the whole. A share `meridians` of the geometries are made of points on exact meridians and the poles
 * (`meridional`, `meridionalRing`). A share `crowd` of the lines are crowds: a MultiLineString of many short lines
 * in a few clusters, as a coastline is, and now and then a long line (`crowdOf`). `differs` counts geometries of
 * which d3 draws another path when `viewGeometry` judges every stretch by itself (`viewRuns.on` false). Each
 * geometry is viewed twice, and both are counted in `wrong`: the first view makes no runs or groups of lines, the
 * second one judges them. Lines are judged on views that show most of the sphere too, unless `whole` is true
 * (`LINES_WHOLE_FROM`). `between` is called between the two views of each geometry (a test of the preparation in
 * idle time runs the idle callbacks there).
 */
export function runCorpus(options) {
  // Lines are judged on every view, also where the view shows most of the sphere and lines would go to d3 as they are.
  const before = viewRuns.whole
  viewRuns.whole = options.whole ?? false
  try {return options.maps?.some(name => name in READING) ? withReading(() => corpus(options)) : corpus(options)} finally {viewRuns.whole = before}
}
function corpus({views, seed = 1, maps = [...Object.keys(PSEUDOCYLINDRICAL), ...Object.keys(AZIMUTHAL)], perView = 12, meridians = 0, crowd = 0, between, onWrong}) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180, bound = lat => Math.max(-90, Math.min(90, lat))
  const line = near => {
    const count = 2 + Math.floor(random() * (random() < 0.2 ? 400 : 80)), step = 10 ** (random() * 3.5 - 2.5), out = []
    let lon = random() < 0.6 ? near[0] + (random() - 0.5) * 60 * random() : random() * 360 - 180, lat = random() < 0.6 ? near[1] + (random() - 0.5) * 40 * random() : random() * 180 - 90
    if (random() < 0.08) lat = (random() < 0.5 ? -1 : 1) * (90 - random() * 0.01)
    for (let i = 0; i < count; i++) {
      out.push([wrap(lon), bound(lat)])
      const jump = random() < 0.01 ? 60 : 1
      lon += (random() - 0.5) * step * jump * 2; lat += (random() - 0.5) * step * jump * 2
      if (random() < 0.002) lat = random() < 0.5 ? 90 : -90
    }
    return out
  }
  const ring = near => {
    const lon = random() < 0.7 ? near[0] + (random() - 0.5) * 80 * random() : random() * 360 - 180, lat = random() < 0.7 ? near[1] + (random() - 0.5) * 50 * random() : random() * 170 - 85
    const r = 10 ** (random() * 2.7 - 1.5), count = 4 + Math.floor(random() * (random() < 0.5 ? 90 : 900)), out = [], turn = random() < 0.9 ? -1 : 1
    const wobble = random() < 0.5 ? 0.4 : 0.05
    for (let i = 0; i < count; i++) {
      const a = turn * i / count * 2 * Math.PI, reach = r * (1 - wobble + wobble * random())
      out.push([wrap(lon + reach * Math.cos(a) / Math.max(0.2, Math.cos(lat * RAD))), bound(lat + reach * Math.sin(a))])
    }
    out.push(out[0])
    return out
  }
  const holed = near => {
    const outer = ring(near), [lon, lat] = outer[0]
    // A hole wound the other way, inside or near the outline.
    const hole = [], r = 0.2 + random() * 2, count = 8 + Math.floor(random() * 120)
    const cx = lon + (random() - 0.5) * 4, cy = bound(lat + (random() - 0.5) * 4)
    for (let i = 0; i < count; i++) {const a = i / count * 2 * Math.PI; hole.push([wrap(cx + r * Math.cos(a)), bound(cy + r * Math.sin(a))])}
    hole.push(hole[0])
    return [outer, hole]
  }
  // Short lines in clusters of a few degrees, some at a pole or at the antimeridian, and now and then a long line.
  const crowdOf = near => {
    const out = []
    for (let c = 1 + Math.floor(random() * 6); c > 0; c--) {
      const pick = random()
      const lon = pick < 0.6 ? near[0] + (random() - 0.5) * 60 * random() : pick < 0.7 ? (random() < 0.5 ? -1 : 1) * (180 - random() * 2) : random() * 360 - 180
      const lat = pick < 0.6 ? near[1] + (random() - 0.5) * 40 * random() : pick < 0.8 ? (random() < 0.5 ? -1 : 1) * (90 - random() * 3) : random() * 180 - 90
      const spread = 10 ** (random() * 2 - 1), step = 10 ** (random() * 2.5 - 3)
      for (let n = 5 + Math.floor(random() * 150); n > 0; n--) {
        const count = 2 + Math.floor(random() * 30), line = []
        let x = lon + (random() - 0.5) * spread * 2, y = lat + (random() - 0.5) * spread * 2
        for (let i = 0; i < count; i++) {line.push([wrap(x), bound(y)]); x += (random() - 0.5) * step * 2; y += (random() - 0.5) * step * 2}
        out.push(line)
      }
    }
    if (random() < 0.5) {
      const count = 300 + Math.floor(random() * 3000), step = 10 ** (random() * 2 - 2.5), line = []
      let x = random() < 0.7 ? near[0] + (random() - 0.5) * 40 : random() * 360 - 180, y = random() < 0.7 ? near[1] + (random() - 0.5) * 30 : random() * 180 - 90
      for (let i = 0; i < count; i++) {line.push([wrap(x), bound(y)]); x += (random() - 0.5) * step * 2; y += (random() - 0.5) * step * 2}
      out.splice(Math.floor(random() * (out.length + 1)), 0, line)
    }
    return out
  }
  const stats = {views: 0, lines: 0, gone: 0, parted: 0, polygons: 0, left: 0, thinned: 0, wrong: 0, given: 0, all: 0, ringGiven: 0, ringAll: 0, framed: 0, crowds: 0, differs: 0}
  for (let v = 0; v < views; v++) {
    const name = maps[v % maps.length], azimuthal = name in AZIMUTHAL, make = PSEUDOCYLINDRICAL[name] ?? AZIMUTHAL[name] ?? MONOTONE[name] ?? CONIC[name] ?? TRANSVERSE[name]
    const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
    const lon = random() * 360 - 180, lat = azimuthal ? random() * 180 - 90 : random() * 170 - 85
    const precision = [0, 0, Math.SQRT1_2, 0.7, 2, 4, 20, 0.1][Math.floor(random() * 8)]
    const projection = azimuthal ? make().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
      : make().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
    projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
    if (name in CONIC) {const parallels = parallelsOf(random); if (parallels) projection.parallels(parallels)}
    if (name in TRANSVERSE) TRANSVERSE_MAKERS.add(projection)
    const inset = random() < 0.3 ? Math.floor(random() * 60) : 0
    projection.clipExtent([[inset, inset], [w - inset, h - inset]]).precision(precision)
    if (random() < 0.12) projection.clipAngle(name === 'geoGnomonic' ? 20 + random() * 69 : 30 + random() * 130)
    const inView = viewGeometry(projection), centre = projection.invert([w / 2, h / 2])
    const near = centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1]) ? centre : [lon, lat]
    stats.views++
    if (sphereView(projection)?.frame) stats.framed++
    for (let k = 0; k < perView; k++) {
      const several = random() < 0.3, polygon = k % 3 === 2
      const exact = () => polygon ? meridionalRing(random, projection) : meridional(random, projection, 2 + Math.floor(random() * (random() < 0.5 ? 6 : 40)))
      const crowded = !polygon && crowd > 0 && random() < crowd
      if (crowded) stats.crowds++
      const geometry = crowded ? {type: 'MultiLineString', coordinates: crowdOf(near)} : meridians > 0 && random() < meridians ? polygon ? {type: several ? 'MultiPolygon' : 'Polygon', coordinates: several ? [[exact()], [ring(near), exact()]] : [exact()]}
        : {type: several ? 'MultiLineString' : 'LineString', coordinates: several ? [exact(), line(near), exact()] : exact()}
        : polygon ? several ? {type: 'MultiPolygon', coordinates: [[ring(near)], holed(near), [ring(near)]]} : {type: 'Polygon', coordinates: random() < 0.3 ? holed(near) : [ring(near)]}
        : several ? {type: 'MultiLineString', coordinates: [line(near), line(near), line(near)]} : {type: 'LineString', coordinates: line(near)}
      let whole
      // d3 itself fails on a few lines under a wide clip circle.
      try {whole = drawn(projection, geometry)} catch {continue}
      // The first view of a geometry judges its lines stretch by stretch; the second one also judges runs and groups.
      const first = inView(geometry)
      if (!same(whole, drawn(projection, first))) {stats.wrong++; onWrong?.({projection, geometry, viewed: first, name})}
      between?.()
      const viewed = inView(geometry)
      if (!same(whole, drawn(projection, viewed))) {stats.wrong++; onWrong?.({projection, geometry, viewed, name})}
      if (crowd > 0) {
        viewRuns.on = false
        try {if (!same(drawn(projection, viewed), drawn(projection, inView(geometry)))) stats.differs++} finally {viewRuns.on = true}
      }
      if (polygon) {
        stats.polygons++
        stats.ringAll += pointsOf(geometry); stats.ringGiven += pointsOf(viewed)
        if (viewed === null) stats.left++
        else if (viewed !== geometry && pointsOf(viewed) < pointsOf(geometry)) stats.thinned++
      } else {
        stats.lines++; stats.all += pointsOf(geometry); stats.given += pointsOf(viewed)
        if (viewed === null) stats.gone++; else if (viewed !== geometry) stats.parted++
      }
    }
  }
  return stats
}

/**
 * Seeded views under a clip circle with polygons round the poles of the turned sphere and across the circle: rings
 * round a pole either way, wound twice, with a point on the pole or an edge across it, with holes, crossing the
 * circle or lying wholly outside or inside it. Counts as `runCorpus` does, and `held` the polygons that lie round a
 * pole and of which nothing is given to d3. A share `meridians` of the rings lie on exact meridians (`meridionalRing`).
 * A share `cylinderShare` of the views are of one of `cylinders` (names of PSEUDOCYLINDRICAL and MONOTONE) under a
 * clip circle.
 */
export function runPolarCorpus(options) {
  return options.cylinders?.some(name => name in READING) ? withReading(() => polarCorpus(options)) : polarCorpus(options)
}
function polarCorpus({views, seed = 1, perView = 12, sharpness = 0, meridians = 0, cylinders = Object.keys(PSEUDOCYLINDRICAL), cylinderShare = 0.1, onWrong}) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180
  // A point at a distance and bearing from a centre, in degrees.
  const offset = ([lon, lat], bearing, distance) => {
    const p = lat * RAD, d = distance * RAD, b = bearing * RAD
    const q = Math.asin(Math.max(-1, Math.min(1, Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b))))
    const l = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q))
    return [wrap(l / RAD), q / RAD]
  }
  const names = Object.keys(AZIMUTHAL)
  const stats = {views: 0, polygons: 0, left: 0, held: 0, poled: 0, wrong: 0, ringGiven: 0, ringAll: 0}
  for (let v = 0; v < views; v++) {
    // Now and then a pseudocylindrical map under a clip circle: what lies wholly outside the circle never reaches the map.
    const cylinder = random() < cylinderShare ? cylinders[Math.floor(random() * cylinders.length)] : null
    const name = cylinder ?? (random() < 0.4 ? 'geoOrthographic' : names[Math.floor(random() * names.length)]), make = cylinder ? PSEUDOCYLINDRICAL[cylinder] ?? MONOTONE[cylinder] ?? CONIC[cylinder] ?? TRANSVERSE[cylinder] : AZIMUTHAL[name]
    const w = 200 + Math.floor(random() * 1000), h = 200 + Math.floor(random() * 900)
    const lon = random() * 360 - 180, lat = random() * 180 - 90
    const projection = make().rotate([-lon, -lat, random() < 0.3 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 6 - 2))
    projection.translate([w / 2 + (random() - 0.5) * w * random(), h / 2 + (random() - 0.5) * h * random()])
    if (cylinder in CONIC) {const parallels = parallelsOf(random); if (parallels) projection.parallels(parallels)}
    if (cylinder in TRANSVERSE) TRANSVERSE_MAKERS.add(projection)
    projection.clipExtent([[0, 0], [w, h]]).precision([0, Math.SQRT1_2, 0.7, 2][Math.floor(random() * 4)])
    if (cylinder || random() < 0.4 + sharpness / 2) projection.clipAngle(name === 'geoGnomonic' ? 5 + random() * 84 : 5 + random() * 165)
    const rotation = geoRotation(turnOf(projection)), angle = projection.clipAngle()
    // Poles of the turned sphere, the geographic poles, and points on, inside and outside the circle.
    const centres = () => {
      const pick = random()
      if (pick < 0.35) return rotation.invert([random() * 360 - 180, (random() < 0.5 ? -1 : 1) * (90 - random() * random() * 30)])
      if (pick < 0.5) return [random() * 360 - 180, (random() < 0.5 ? -1 : 1) * (90 - random() * random() * 30)]
      return offset(rotation.invert([0, 0]), random() * 360, (angle || 90) * (0.5 + random()))
    }
    const ring = () => {
      const centre = centres(), r = 0.5 + random() * random() * 60, count = 4 + Math.floor(random() * (random() < 0.5 ? 60 : 600))
      const turn = random() < 0.85 ? 1 : -1, twice = random() < 0.04 ? 2 : 1, wobble = random() < 0.5 ? 0.3 : 0.02
      const out = []
      for (let i = 0; i < count; i++) out.push(offset(centre, turn * twice * i / count * 360, r * (1 - wobble + wobble * random())))
      // A point on a pole, or on a pole of the turned sphere.
      if (random() < 0.05) out.splice(Math.floor(random() * out.length), 0, random() < 0.5 ? [random() * 360 - 180, random() < 0.5 ? 90 : -90] : rotation.invert([random() * 360 - 180, random() < 0.5 ? 90 : -90]))
      out.push(out[0])
      return out
    }
    // A few points of the turned sphere, some of them at a pole, on the meridian d3 clips from or its antimeridian.
    const sharp = () => {
      const count = 3 + Math.floor(random() * 6), out = [], pole = random() < 0.5 ? 90 : -90
      const base = random() * 360, spread = 20 + random() * 200
      for (let i = 0; i < count; i++) {
        const pick = random()
        const exact = pick < 0.15 ? [0, 180, -180][Math.floor(random() * 3)] : pick < 0.25 ? Math.round(base / 90) * 90 + 180 : NaN
        const lon = Number.isNaN(exact) ? base - i * spread / count : exact
        const lat = pick > 0.85 ? pole : pole * (0.2 + random() * 0.8)
        out.push(rotation.invert([wrap(lon), lat]))
      }
      if (random() < 0.5) out.reverse()
      out.push(out[0])
      return out
    }
    // Rings on exact meridians and the poles (`meridionalRing`).
    const shape = () => meridians > 0 && random() < meridians ? meridionalRing(random, projection) : random() < sharpness ? sharp() : ring()
    const inView = viewGeometry(projection), view = sphereView(projection)
    stats.views++
    for (let k = 0; k < perView; k++) {
      const outer = shape(), parts = random()
      const coordinates = parts < 0.15 ? [outer, shape()] : [outer]
      const geometry = random() < 0.2 ? {type: 'MultiPolygon', coordinates: [coordinates, [shape()]]} : {type: 'Polygon', coordinates}
      let whole
      try {whole = drawn(projection, geometry)} catch {continue}
      const viewed = inView(geometry)
      if (!same(whole, drawn(projection, viewed))) {stats.wrong++; onWrong?.({projection, geometry, viewed, name})}
      stats.polygons++
      stats.ringAll += pointsOf(geometry); stats.ringGiven += pointsOf(viewed)
      const poled = view && [0, 3].some(j => {
        const c = capOfPolygons(geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)
        return c && c[0] * view.marks[j] + c[1] * view.marks[j + 1] + c[2] * view.marks[j + 2] > c[4] - 1e-9
      })
      if (poled) stats.poled++
      if (viewed === null) {stats.left++; if (poled) stats.held++}
    }
  }
  return stats
}

if (import.meta.main) {
  const views = Number(process.argv[2] ?? 1000), seed = Number(process.argv[3] ?? 1)
  const only = process.argv[4] && process.argv[4] !== 'polar' ? process.argv[4].split(',') : undefined
  const started = performance.now()
  const stats = (process.argv[4] === 'polar' ? runPolarCorpus : runCorpus)({views, seed, maps: only, sharpness: Number(process.argv[5] ?? 0), meridians: Number(process.argv[6] ?? 0), onWrong: ({name, projection}) => console.log('wrong', name, projection.rotate(), projection.scale(), projection.precision(), projection.clipAngle(), projection.clipExtent())})
  console.log(JSON.stringify({...stats, seconds: Math.round((performance.now() - started) / 1000)}))
}
