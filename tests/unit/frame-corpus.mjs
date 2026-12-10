// Seeded views of the maps whose formula is known (`ViewFrame`), with lines and polygons near them, for comparing
// what d3 draws of all of a geometry with what it draws of what viewGeometry leaves. The unit tests run a few hundred
// views of it; `bun tests/unit/frame-corpus.mjs <views> <seed>` runs as many as asked and prints the counts.
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoEqualEarth, geoEquirectangular, geoGnomonic, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoStereographic} from 'd3-geo'
import {geoEckert4, geoMollweide, geoRobinson, geoSinusoidal} from 'd3-geo-projection'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {sphereView} from '../../src/overlays/caps.ts'

const RAD = Math.PI / 180

export const PSEUDOCYLINDRICAL = {geoEqualEarth, geoNaturalEarth1, geoMollweide, geoSinusoidal, geoEckert4, geoRobinson, geoMercator, geoEquirectangular}
export const AZIMUTHAL = {geoOrthographic, geoStereographic, geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoGnomonic}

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
 * Runs `views` seeded views, cycling through `maps` (names of PSEUDOCYLINDRICAL and AZIMUTHAL), 12 geometries a
 * view, a third of them polygons, and counts what is left out. `wrong` counts geometries of which d3 draws another
 * path than of the whole.
 */
export function runCorpus({views, seed = 1, maps = [...Object.keys(PSEUDOCYLINDRICAL), ...Object.keys(AZIMUTHAL)], perView = 12, onWrong}) {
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
  const stats = {views: 0, lines: 0, gone: 0, parted: 0, polygons: 0, left: 0, thinned: 0, wrong: 0, given: 0, all: 0, ringGiven: 0, ringAll: 0, framed: 0}
  for (let v = 0; v < views; v++) {
    const name = maps[v % maps.length], azimuthal = name in AZIMUTHAL, make = PSEUDOCYLINDRICAL[name] ?? AZIMUTHAL[name]
    const w = 200 + Math.floor(random() * 1200), h = 200 + Math.floor(random() * 900)
    const lon = random() * 360 - 180, lat = azimuthal ? random() * 180 - 90 : random() * 170 - 85
    const precision = [0, 0, Math.SQRT1_2, 0.7, 2, 4, 20, 0.1][Math.floor(random() * 8)]
    const projection = azimuthal ? make().rotate([-lon, -lat, random() < 0.2 ? random() * 360 : 0]).scale(Math.min(w, h) * 2 ** (random() * 10 - 2))
      : make().rotate([-lon, random() < 0.2 ? random() * 60 - 30 : 0, random() < 0.1 ? random() * 40 : 0]).center([0, random() < 0.5 ? lat * 0.9 : 0]).scale(40 * 2 ** (random() * 13))
    projection.translate([w / 2 + (random() < 0.3 ? (random() - 0.5) * w : 0), h / 2 + (random() < 0.3 ? (random() - 0.5) * h : 0)])
    const inset = random() < 0.3 ? Math.floor(random() * 60) : 0
    projection.clipExtent([[inset, inset], [w - inset, h - inset]]).precision(precision)
    if (random() < 0.12) projection.clipAngle(name === 'geoGnomonic' ? 20 + random() * 69 : 30 + random() * 130)
    const inView = viewGeometry(projection), centre = projection.invert([w / 2, h / 2])
    const near = centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1]) ? centre : [lon, lat]
    stats.views++
    if (sphereView(projection)?.frame) stats.framed++
    for (let k = 0; k < perView; k++) {
      const several = random() < 0.3, polygon = k % 3 === 2
      const geometry = polygon ? several ? {type: 'MultiPolygon', coordinates: [[ring(near)], holed(near), [ring(near)]]} : {type: 'Polygon', coordinates: random() < 0.3 ? holed(near) : [ring(near)]}
        : several ? {type: 'MultiLineString', coordinates: [line(near), line(near), line(near)]} : {type: 'LineString', coordinates: line(near)}
      let whole
      // d3 itself fails on a few lines under a wide clip circle.
      try {whole = drawn(projection, geometry)} catch {continue}
      const viewed = inView(geometry)
      if (!same(whole, drawn(projection, viewed))) {stats.wrong++; onWrong?.({projection, geometry, viewed, name})}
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

if (import.meta.main) {
  const views = Number(process.argv[2] ?? 1000), seed = Number(process.argv[3] ?? 1)
  const only = process.argv[4] ? process.argv[4].split(',') : undefined
  const started = performance.now()
  const stats = runCorpus({views, seed, maps: only, onWrong: ({name, projection}) => console.log('wrong', name, projection.rotate(), projection.scale(), projection.precision(), projection.clipAngle(), projection.clipExtent())})
  console.log(JSON.stringify({...stats, seconds: Math.round((performance.now() - started) / 1000)}))
}
