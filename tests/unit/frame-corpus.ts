// Seeded views of the maps whose formula is known (`ViewFrame`), with lines and polygons near them, for comparing
// what d3 draws of all of a geometry with what it draws of what viewGeometry leaves. The unit tests run a few hundred
// views of it; `bun tests/unit/frame-corpus.ts <views> <seed> [maps|polar|canvas] [sharpness] [meridians]` runs as many as asked and prints the counts.
// The thirteen maps of 0.15.3 are the default; the monotone Winkel tripel (`MONOTONE`), the three conic maps (`CONIC`,
// with standard parallels drawn for each view), transverse Mercator (`TRANSVERSE`) and three maps no frame knows
// (`OUTSIDE`, #46) are run by name, so that the counts of the thirteen stay those of 0.15.3.
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoEqualEarth, geoEquirectangular, geoGnomonic, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoRotation, geoStereographic, geoTransverseMercator} from 'd3-geo'
import {geoEckert4, geoGinzburg6, geoGinzburg9, geoMollweide, geoRobinson, geoSinusoidal, geoVanDerGrinten4, geoWinkel3} from 'd3-geo-projection'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {capOfPolygons, sphereView} from '../../src/overlays/caps.ts'
import {viewRuns} from '../../src/overlays/viewRuns.ts'
import {equalEarthFrame, equirectangularFrame, mercatorFrame, naturalEarthFrame, orthographicFrame, projectionFrames as registeredFrames, registerProjectionFrame} from '../../src/core/frames.ts'
import {conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame} from '../../src/core/framesConic.ts'
import {transverseMercatorFrame} from '../../src/core/framesTransverse.ts'
import {azimuthalEqualAreaFrame, azimuthalEquidistantFrame, eckert4Frame, gnomonicFrame, mollweideFrame, robinsonFrame, sinusoidalFrame, stereographicFrame, winkelTripelFrame} from '../../src/projections/frames.ts'
import {definition as interruptedHomolosine} from '../../src/projections/by-id/interrupted-homolosine.ts'
import {definition as interruptedMollweide} from '../../src/projections/by-id/interrupted-mollweide.ts'
import {definition as interruptedBoggs} from '../../src/projections/by-id/interrupted-boggs.ts'
import {definition as interruptedSinusoidal} from '../../src/projections/by-id/interrupted-sinusoidal.ts'
import {definition as berghaus} from '../../src/projections/by-id/berghaus.ts'
import {definition as peirceQuincuncial} from '../../src/projections/by-id/peirce-quincuncial.ts'

const RAD = Math.PI / 180

export const PSEUDOCYLINDRICAL = {geoEqualEarth, geoNaturalEarth1, geoMollweide, geoSinusoidal, geoEckert4, geoRobinson, geoMercator, geoEquirectangular}
export const AZIMUTHAL = {geoOrthographic, geoStereographic, geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoGnomonic}
export const MONOTONE = {geoWinkel3}
export const CONIC = {geoConicConformal, geoConicEqualArea, geoConicEquidistant}
export const TRANSVERSE = {geoTransverseMercator}
/** Maps outside the catalogue that no frame knows, run by name: those 0.15.5 found drawn wrong without a frame (#46). */
export const OUTSIDE = {geoGinzburg6, geoGinzburg9, geoVanDerGrinten4}
/**
 * Maps cut into lobes (0.18.0, `lobeClip`), run by name: the four interrupted maps of the catalogue, culled by their
 * frames (`LOBED_FRAMES`, registered while they run), and two star maps, which no frame knows (given to d3 whole).
 */
export const LOBED = {interruptedHomolosine: interruptedHomolosine.create, interruptedMollweide: interruptedMollweide.create, interruptedBoggs: interruptedBoggs.create, interruptedSinusoidal: interruptedSinusoidal.create, berghaus: berghaus.create, peirceQuincuncial: peirceQuincuncial.create}
export const LOBED_FRAMES = [interruptedHomolosine.frame, interruptedMollweide.frame, interruptedBoggs.frame, interruptedSinusoidal.frame]
/** The pseudocylindrical maps that have a frame since 0.18.0 (#9), by id, run by name with their frames registered. */
type Projection = import('d3-geo').GeoProjection
type Frame = import('../../src/core/frames').ProjectionFrame
type Region = import('../../src/content/types').Region
type Sample = import('geojson').LineString | import('geojson').MultiLineString | Region['geometry']
type CorpusOptions = {
  views: number; seed?: number; maps?: readonly string[]; perView?: number; meridians?: number; crowd?: number; whole?: boolean
  between?: () => void; sharpness?: number; cylinders?: readonly string[]; cylinderShare?: number
  onWrong?: (failure: {name: string; projection: Projection; geometry: Sample; viewed: import('geojson').Geometry | null}) => void
}
type CanvasOptions = Omit<CorpusOptions, 'onWrong'> & {
  circles?: number; draw: typeof import('../../src/overlays/regions').drawRegions
  onWrong?: (failure: {name: string; projection: Projection; region: Region; rect: number[]; kind: string}) => void
}
// Tests restore the registration list after each temporary catalogue change.
const projectionFrames = registeredFrames as Frame[]
export const FRAMED_0180: Record<string, () => Projection> = {}
const FRAMED_0180_FRAMES: import('../../src/core/frames').ProjectionFrame[] = []
for (const id of ['eckert-1', 'eckert-2', 'eckert-3', 'eckert-5', 'eckert-6', 'wagner-4', 'wagner-6', 'kavrayskiy-7', 'natural-earth-2', 'patterson', 'times', 'craster-parabolic', 'boggs-eumorphic', 'foucaut', 'mt-flat-polar-parabolic', 'mt-flat-polar-quartic', 'mt-flat-polar-sinusoidal', 'nell-hammer', 'miller', 'baker', 'bromley', 'fahey', 'homolosine']) {
  const {definition} = await import(`../../src/projections/by-id/${id}.ts`)
  FRAMED_0180[id] = definition.create; FRAMED_0180_FRAMES.push(definition.frame)
}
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
export function withReading<T>(run: () => T) {
  const added = process.env.FRAMELESS ? [] : Object.values(READING).filter(frame => !projectionFrames.includes(frame))
  registerProjectionFrame(...added)
  try {return run()} finally {for (const frame of added) projectionFrames.splice(projectionFrames.indexOf(frame), 1)}
}

/**
 * Runs `run` with the frames of READING out of the registry, and puts back those it took: since 0.15.5 the definitions
 * of `/projections` carry them, so a test that registers the catalogue registers them for the realm.
 */
export function withoutReading<T>(run: () => T) {
  const out = Object.values(READING).filter(frame => projectionFrames.includes(frame))
  for (const frame of out) projectionFrames.splice(projectionFrames.indexOf(frame), 1)
  try {return run()} finally {registerProjectionFrame(...out)}
}

/** The turn d3 applies to the sphere of a projection: transverse Mercator adds a quarter turn to the third angle it reports. */
export const turnOf = (projection: import('d3-geo').GeoProjection) => {const r = projection.rotate(); return TRANSVERSE_MAKERS.has(projection) ? [r[0], r[1], r[2] + 90] as [number, number, number] : r}
const TRANSVERSE_MAKERS = new WeakSet()
/** Standard parallels for a conic view: d3's defaults now and then, a single one, or two in either hemisphere. */
const parallelsOf = (random: () => number) => {
  const pick = random(), a = random() * 170 - 85
  return pick < 0.15 ? null : pick < 0.3 ? [a, a] : [a, Math.max(-89, Math.min(89, a + (random() - 0.5) * 120))]
}

/** What d3 draws of a geometry: the calls it makes on a canvas, one after the other. */
export const drawn = (projection: import('d3-geo').GeoProjection, geometry: import('geojson').Geometry | null) => {
  const out: (string | number)[] = []
  const context = {
    beginPath() {},
    moveTo(x: number, y: number) {out.push('M', x, y)}, lineTo(x: number, y: number) {out.push('L', x, y)}, closePath() {out.push('Z')},
    arc(x: number, y: number, r: number) {out.push('A', x, y, r)}, rect(x: number, y: number, w: number, h: number) {out.push('R', x, y, w, h)},
  }
  if (geometry) geoPath(projection, context)(geometry)
  return out
}
/** The same calls with the same numbers, to the last bit. */
export const same = (a: readonly (string | number)[], b: readonly (string | number)[]) => a.length === b.length && a.every((v, i: number) => Object.is(v, b[i]))
export const pointsOf = (geometry: Sample | null) => !geometry ? 0 : geometry.type === 'LineString' ? geometry.coordinates.length
  : geometry.type === 'Polygon' || geometry.type === 'MultiLineString' ? geometry.coordinates.reduce((sum, line) => sum + line.length, 0)
    : geometry.coordinates.reduce((sum, polygon) => sum + polygon.reduce((total, ring: number[][]) => total + ring.length, 0), 0)

/**
 * Points on exact meridians: the geographic meridian of the centre of a view and the one opposite, meridians of the
 * turned sphere (through the poles d3 measures against, the meridian of the centre of its clip circle among them) and
 * the meridians opposite, and the poles of both. `count` points, most of them on one meridian or its opposite, so
 * that many edges run along a meridian, as borders along 0° do on a globe centred on 0°.
 */
export function meridional(random: () => number, projection: import('d3-geo').GeoProjection, count: number) {
  const rotation = geoRotation(turnOf(projection)), wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180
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
export function meridionalRing(random: () => number, projection: import('d3-geo').GeoProjection) {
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
export function runCorpus(options: CorpusOptions) {
  // Lines are judged on every view, also where the view shows most of the sphere and lines would go to d3 as they are.
  const before = viewRuns.whole
  viewRuns.whole = options.whole ?? false
  const lobed = process.env.FRAMELESS ? [] : [...options.maps?.some((name: string) => name in LOBED) ? LOBED_FRAMES : [], ...options.maps?.some((name: string) => name in FRAMED_0180) ? FRAMED_0180_FRAMES : []].filter((frame): frame is Frame => !!frame && !projectionFrames.includes(frame))
  registerProjectionFrame(...lobed)
  try {return options.maps?.some((name: string) => name in READING) ? withReading(() => corpus(options)) : corpus(options)} finally {
    viewRuns.whole = before
    for (const frame of lobed) projectionFrames.splice(projectionFrames.indexOf(frame), 1)
  }
}
function corpus({views, seed = 1, maps = [...Object.keys(PSEUDOCYLINDRICAL), ...Object.keys(AZIMUTHAL)], perView = 12, meridians = 0, crowd = 0, between, onWrong}: CorpusOptions) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180, bound = (lat: number) => Math.max(-90, Math.min(90, lat))
  const line = (near: number[]) => {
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
  const ring = (near: number[]) => {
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
  const holed = (near: number[]) => {
    const outer = ring(near), [lon, lat] = outer[0]
    // A hole wound the other way, inside or near the outline.
    const hole = [], r = 0.2 + random() * 2, count = 8 + Math.floor(random() * 120)
    const cx = lon + (random() - 0.5) * 4, cy = bound(lat + (random() - 0.5) * 4)
    for (let i = 0; i < count; i++) {const a = i / count * 2 * Math.PI; hole.push([wrap(cx + r * Math.cos(a)), bound(cy + r * Math.sin(a))])}
    hole.push(hole[0])
    return [outer, hole]
  }
  // Short lines in clusters of a few degrees, some at a pole or at the antimeridian, and now and then a long line.
  const crowdOf = (near: number[]) => {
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
    const name = maps[v % maps.length], azimuthal = name in AZIMUTHAL, make = PSEUDOCYLINDRICAL[name as keyof typeof PSEUDOCYLINDRICAL] ?? AZIMUTHAL[name as keyof typeof AZIMUTHAL] ?? MONOTONE[name as keyof typeof MONOTONE] ?? CONIC[name as keyof typeof CONIC] ?? TRANSVERSE[name as keyof typeof TRANSVERSE] ?? OUTSIDE[name as keyof typeof OUTSIDE] ?? LOBED[name as keyof typeof LOBED] ?? FRAMED_0180[name]
    const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
    const lon = random() * 360 - 180, lat = azimuthal ? random() * 180 - 90 : random() * 170 - 85
    const precision = [0, 0, Math.SQRT1_2, 0.7, 2, 4, 20, 0.1][Math.floor(random() * 8)]
    const projection = azimuthal ? make().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
      : make().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
    projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
    if (name in CONIC) {const parallels = parallelsOf(random); if (parallels) (projection as import("d3-geo").GeoConicProjection).parallels(parallels as [number, number])}
    if (name in TRANSVERSE) TRANSVERSE_MAKERS.add(projection)
    const inset = random() < 0.3 ? Math.floor(random() * 60) : 0
    projection.clipExtent([[inset, inset], [w - inset, h - inset]]).precision(precision)
    if (random() < 0.12) projection.clipAngle(name === 'geoGnomonic' ? 20 + random() * 69 : 30 + random() * 130)
    const inView = viewGeometry(projection), centre = projection.invert!([w / 2, h / 2])
    const near = centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1]) ? centre : [lon, lat]
    stats.views++
    if (sphereView(projection)?.frame) stats.framed++
    for (let k = 0; k < perView; k++) {
      const several = random() < 0.3, polygon = k % 3 === 2
      const exact = () => polygon ? meridionalRing(random, projection) : meridional(random, projection, 2 + Math.floor(random() * (random() < 0.5 ? 6 : 40)))
      const crowded = !polygon && crowd > 0 && random() < crowd
      if (crowded) stats.crowds++
      const geometry = (crowded ? {type: 'MultiLineString', coordinates: crowdOf(near)} : meridians > 0 && random() < meridians ? polygon ? {type: several ? 'MultiPolygon' : 'Polygon', coordinates: several ? [[exact()], [ring(near), exact()]] : [exact()]}
        : {type: several ? 'MultiLineString' : 'LineString', coordinates: several ? [exact(), line(near), exact()] : exact()}
        : polygon ? several ? {type: 'MultiPolygon', coordinates: [[ring(near)], holed(near), [ring(near)]]} : {type: 'Polygon', coordinates: random() < 0.3 ? holed(near) : [ring(near)]}
        : several ? {type: 'MultiLineString', coordinates: [line(near), line(near), line(near)]} : {type: 'LineString', coordinates: line(near)}) as Sample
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
        stats.ringAll += pointsOf(geometry); stats.ringGiven += pointsOf(viewed as Sample | null)
        if (viewed === null) stats.left++
        else if (viewed !== geometry && pointsOf(viewed as Sample | null) < pointsOf(geometry)) stats.thinned++
      } else {
        stats.lines++; stats.all += pointsOf(geometry); stats.given += pointsOf(viewed as Sample | null)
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
export function runPolarCorpus(options: CorpusOptions) {
  return options.cylinders?.some((name: string) => name in READING) ? withReading(() => polarCorpus(options)) : polarCorpus(options)
}
function polarCorpus({views, seed = 1, perView = 12, sharpness = 0, meridians = 0, cylinders = Object.keys(PSEUDOCYLINDRICAL), cylinderShare = 0.1, onWrong}: CorpusOptions) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180
  // A point at a distance and bearing from a centre, in degrees.
  const offset = ([lon, lat]: [number, number], bearing: number, distance: number) => {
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
    const name = cylinder ?? (random() < 0.4 ? 'geoOrthographic' : names[Math.floor(random() * names.length)]), make = cylinder ? PSEUDOCYLINDRICAL[cylinder as keyof typeof PSEUDOCYLINDRICAL] ?? MONOTONE[cylinder as keyof typeof MONOTONE] ?? CONIC[cylinder as keyof typeof CONIC] ?? TRANSVERSE[cylinder as keyof typeof TRANSVERSE] ?? OUTSIDE[cylinder as keyof typeof OUTSIDE] : AZIMUTHAL[name as keyof typeof AZIMUTHAL]
    const w = 200 + Math.floor(random() * 1000), h = 200 + Math.floor(random() * 900)
    const lon = random() * 360 - 180, lat = random() * 180 - 90
    const projection = make().rotate([-lon, -lat, random() < 0.3 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 6 - 2))
    projection.translate([w / 2 + (random() - 0.5) * w * random(), h / 2 + (random() - 0.5) * h * random()])
    if (cylinder! in CONIC) {const parallels = parallelsOf(random); if (parallels) (projection as import("d3-geo").GeoConicProjection).parallels(parallels as [number, number])}
    if (cylinder! in TRANSVERSE) TRANSVERSE_MAKERS.add(projection)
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
      for (let i = 0; i < count; i++) out.push(offset(centre as [number, number], turn * twice * i / count * 360, r * (1 - wobble + wobble * random())))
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
      const geometry = random() < 0.2 ? {type: 'MultiPolygon' as const, coordinates: [coordinates, [shape()]]} : {type: 'Polygon' as const, coordinates}
      let whole
      try {whole = drawn(projection, geometry)} catch {continue}
      const viewed = inView(geometry)
      if (!same(whole, drawn(projection, viewed))) {stats.wrong++; onWrong?.({projection, geometry, viewed, name})}
      stats.polygons++
      stats.ringAll += pointsOf(geometry); stats.ringGiven += pointsOf(viewed as Sample | null)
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

/** A Path2D that keeps the calls d3 makes on it, as `drawn` keeps them. */
class Recorded {
  calls: (string | number)[]
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
}
/**
 * True when the calls of a path can leave a mark in the rectangle [x0, y0, x1, y1]: a point of it lies in the
 * rectangle, an edge passes through it, or the rectangle lies inside the area the path fills (even-odd, every
 * subpath closed). An arc or a rectangle is taken to leave one.
 */
export function marks(calls: readonly (string | number)[], [x0, y0, x1, y1]: readonly number[]) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1
  // Whether the segment from p to q meets the rectangle (Liang-Barsky).
  const meets = (px: number, py: number, qx: number, qy: number) => {
    let t0 = 0, t1 = 1
    const dx = qx - px, dy = qy - py
    for (const [p, q] of [[-dx, px - x0], [dx, x1 - px], [-dy, py - y0], [dy, y1 - py]]) {
      if (p === 0) {if (q < 0) return false; continue}
      const r = q / p
      if (p < 0) {if (r > t1) return false; if (r > t0) t0 = r} else {if (r < t0) return false; if (r < t1) t1 = r}
    }
    return true
  }
  let crossings = 0, sx = NaN, sy = NaN, px = NaN, py = NaN
  const edge = (qx: number, qy: number) => {
    if (meets(px, py, qx, qy)) return true
    if ((py > cy) !== (qy > cy) && cx < px + (cy - py) * (qx - px) / (qy - py)) crossings++
    return false
  }
  for (let k = 0; k < calls.length;) {
    const op = calls[k]
    if (op === 'A' || op === 'R') return true
    if (op === 'Z') {
      if (px === px && edge(sx, sy)) return true
      px = sx; py = sy; k++; continue
    }
    const x = calls[k + 1] as number, y = calls[k + 2] as number
    if (inside(x, y)) return true
    if (op === 'M') {
      if (px === px && sx === sx && edge(sx, sy)) return true
      sx = px = x; sy = py = y
    } else {
      if (edge(x, y)) return true
      px = x; py = y
    }
    k += 3
  }
  if (px === px && sx === sx && edge(sx, sy)) return true
  return crossings % 2 === 1
}

/** The maps of a world without a clip rectangle that the canvas corpus runs by default (#68). */
export const WORLD = ['geoEqualEarth', 'geoNaturalEarth1', 'geoMollweide', 'geoWinkel3', 'geoRobinson', 'geoEckert4', 'geoSinusoidal', 'geoEquirectangular', 'geoMercator']

/**
 * Seeded views of world maps without a clip rectangle, zoomed in so that the canvas shows a part of the map, with a
 * layer of regions near and away from the canvas, drawn with `drawRegions` (`draw`) as it culls by the canvas (#68)
 * and with `unculled`. `wrong` counts regions whose culled path is another than d3's path of all of the region while
 * it is not empty, and regions left out (an empty path where d3 draws one) whose path d3 draws can leave a mark on the
 * canvas grown by the widest stroke and two pixels; `clear` counts the regions of which d3 draws a path that leaves
 * no mark there, which could all be left out; `labels` counts views whose labels are put elsewhere. A share
 * `circles` of the views are of an azimuthal map under a clip circle. Each layer is drawn twice, the second time on a
 * canvas moved by a transform, so that regions left out are judged again.
 */
export function runCanvasCorpus({views, seed = 1, maps = WORLD, perView = 12, circles = 0.1, meridians = 0.2, draw, onWrong}: CanvasOptions) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180, bound = (lat: number) => Math.max(-90, Math.min(90, lat))
  const ring = (near: number[]) => {
    const lon = random() < 0.7 ? near[0] + (random() - 0.5) * 60 * random() : random() * 360 - 180, lat = random() < 0.7 ? near[1] + (random() - 0.5) * 40 * random() : random() * 170 - 85
    const r = 10 ** (random() * 2.7 - 1.7), count = 4 + Math.floor(random() * (random() < 0.5 ? 90 : 600)), out = [], turn = random() < 0.9 ? -1 : 1
    const wobble = random() < 0.5 ? 0.4 : 0.05
    for (let i = 0; i < count; i++) {
      const a = turn * i / count * 2 * Math.PI, reach = r * (1 - wobble + wobble * random())
      out.push([wrap(lon + reach * Math.cos(a) / Math.max(0.2, Math.cos(lat * RAD))), bound(lat + reach * Math.sin(a))])
    }
    out.push(out[0])
    return out
  }
  const before = globalThis.Path2D
  Object.assign(globalThis, {Path2D: Recorded})
  const stats = {views: 0, regions: 0, clear: 0, off: 0, wrong: 0, labels: 0}
  try {
    for (let v = 0; v < views; v++) {
      const circle = random() < circles, name = circle ? Object.keys(AZIMUTHAL)[Math.floor(random() * 4)] : maps[v % maps.length]
      const make = PSEUDOCYLINDRICAL[name as keyof typeof PSEUDOCYLINDRICAL] ?? AZIMUTHAL[name as keyof typeof AZIMUTHAL] ?? MONOTONE[name as keyof typeof MONOTONE] ?? OUTSIDE[name as keyof typeof OUTSIDE]
      const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
      // A world map fitted to the canvas, zoomed in 1 to 64 times about a point of it.
      const projection = make().rotate([random() < 0.7 ? 0 : random() * 360 - 180, circle ? random() * 180 - 90 : 0, 0]).precision([0.7, Math.SQRT1_2, 2, 0.1][Math.floor(random() * 4)])
      if (circle) projection.clipAngle(30 + random() * 120)
      projection.fitSize([w, h], {type: 'Sphere'})
      const zoom = 2 ** (random() * 6), [tx, ty] = projection.translate(), px = random() * w, py = random() * h
      projection.scale(projection.scale() * zoom).translate([px + (tx - px) * zoom, py + (ty - py) * zoom])
      const centre = projection.invert!([w / 2, h / 2])
      const near = centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1]) ? centre : [0, 0]
      const regions: Region[] = []
      for (let k = 0; k < perView; k++) {
        const exact = random() < meridians, pick = random()
        const geometry = exact ? {type: 'Polygon' as const, coordinates: [meridionalRing(random, projection)]}
          : pick < 0.6 ? {type: 'Polygon' as const, coordinates: [ring(near)]}
            : pick < 0.8 ? {type: 'MultiPolygon' as const, coordinates: [[ring(near)], [ring(near)]]}
              : {type: 'Polygon' as const, coordinates: [ring(near), ring(near).reverse()]}
        regions.push({id: `r${k}`, name: {en: `r${k}`}, geometry})
      }
      stats.views++
      const texts: (string | number)[] = []
      const context = (e = 0, f = 0) => ({
        canvas: {width: w, height: h}, font: '', lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over',
        getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e, f}),
        save() {}, restore() {}, fill() {}, stroke() {}, measureText: (text: string) => ({width: text.length * 6}), fillText(text: string, x: number, y: number) {texts.push(text, x, y)},
      })
      const style = {label: (region: Region) => region.name.en}
      const whole = draw(context() as CanvasRenderingContext2D, projection, {id: 'w', title: {en: 'w'}, claims: [], regions}, {...style, unculled: true}).map(entry => (entry.path as Path2D & Recorded).calls)
      const wholeTexts = texts.splice(0)
      const layer = {id: 'c', title: {en: 'c'}, claims: [], regions}
      // The canvas, then the canvas moved by a transform: [-e, -f] is its top left corner in the projection's output.
      for (const [e, f] of [[0, 0], [Math.round((random() - 0.5) * w), Math.round((random() - 0.5) * h)]] as const) {
        const culled = draw(context(e, f) as CanvasRenderingContext2D, projection, layer, style)
        const rect = [-e - 3.5, -f - 3.5, -e + w + 3.5, -f + h + 3.5]
        culled.forEach(({path}, i: number) => {
          stats.regions++
          const calls = (path as Path2D & Recorded).calls
          if (whole[i].length && !marks(whole[i], rect)) stats.clear++
          if (!calls.length && whole[i].length) {
            stats.off++
            if (marks(whole[i], rect)) {stats.wrong++; onWrong?.({name, projection, region: regions[i], rect, kind: 'left out'})}
          } else if (!same(calls, whole[i])) {stats.wrong++; onWrong?.({name, projection, region: regions[i], rect, kind: 'path'})}
        })
        if (!same(texts.splice(0), wholeTexts)) stats.labels++
      }
    }
  } finally {globalThis.Path2D = before}
  return stats
}

if (import.meta.main) {
  const views = Number(process.argv[2] ?? 1000), seed = Number(process.argv[3] ?? 1)
  const only = process.argv[4] && process.argv[4] !== 'polar' ? process.argv[4].split(',') : undefined
  const started = performance.now()
  if (process.argv[4] === 'canvas') {
    const {drawRegions} = await import('../../src/overlays/regions.ts')
    const stats = runCanvasCorpus({views, seed, draw: drawRegions, onWrong: ({name, kind, projection}) => console.log('wrong', kind, name, projection.rotate(), projection.scale(), projection.translate())})
    console.log(JSON.stringify({...stats, seconds: Math.round((performance.now() - started) / 1000)}))
    process.exit(stats.wrong || stats.labels ? 1 : 0)
  }
  const stats = (process.argv[4] === 'polar' ? runPolarCorpus : runCorpus)({views, seed, maps: only, sharpness: Number(process.argv[5] ?? 0), meridians: Number(process.argv[6] ?? 0), onWrong: ({name, projection}) => console.log('wrong', name, projection.rotate(), projection.scale(), projection.precision(), projection.clipAngle(), projection.clipExtent())})
  console.log(JSON.stringify({...stats, seconds: Math.round((performance.now() - started) / 1000)}))
}
