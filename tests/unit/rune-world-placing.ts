// A reproduction of rune-world-atlas scripts/placing.ts (0.17.0 adoption, about 120 lines), kept only to compare
// `/content/placing` against the site's own results (tests/unit/content-model-0190.spec.ts, tools/perf/model-0190.ts).
// Same algorithm: tenths of the region's extent, beside a place (8 compass points, km / unitKm), stacked; a point
// outside its region is pulled 15 % towards the label point up to 40 times; positions rounded to 2 decimals.
import {regionLabelPoint} from '../../src/content/spatial.ts'

const DIRS = {
  n: [0, 1], ne: [Math.SQRT1_2, Math.SQRT1_2], e: [1, 0], se: [Math.SQRT1_2, -Math.SQRT1_2],
  s: [0, -1], sw: [-Math.SQRT1_2, -Math.SQRT1_2], w: [-1, 0], nw: [-Math.SQRT1_2, Math.SQRT1_2],
}
type Region = import('../../src/content/types').Region
type Shape = Region['geometry']
type Place = {id: string; region: string; where: 'centre' | {stacked: string} | {beside: string; side: keyof typeof DIRS; km: number} | {across: number; up: number}}
type Placement = {position: [number, number]; level?: number; pulledIn: boolean}

const polygonsOf = (geometry: Shape) => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
function extentOf(geometry: Shape) {
  const e = [Infinity, Infinity, -Infinity, -Infinity]
  for (const polygon of polygonsOf(geometry)) for (const [x, y] of polygon[0]) {
    e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x); e[3] = Math.max(e[3], y)
  }
  return e
}
function inside(geometry: Shape, [x, y]: [number, number]) {
  let count = 0
  for (const polygon of polygonsOf(geometry)) for (const ring of polygon) for (let i = 0; i < ring.length - 1; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[i + 1]
    if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) count++
  }
  return count % 2 === 1
}
export function placeAll(places: Place[], regions: Region[], unitKm: number) {
  const regionById = new Map(regions.map(region => [region.id, region]))
  const centre = new Map()
  const centreOf = (id: string) => {
    let c = centre.get(id)
    if (!c) {
      const region = regionById.get(id)
      if (!region) throw Error(`placing: no region ${id}`)
      const p = regionLabelPoint(region)!.point
      centre.set(id, c = [p[0], p[1]])
    }
    return c
  }
  const byId = new Map(places.map(place => [place.id, place]))
  const out = new Map<string, Placement>()
  const visiting = new Set()
  const place = (id: string): Placement => {
    const done = out.get(id)
    if (done) return done
    const item = byId.get(id)
    if (!item) throw Error(`placing: no place ${id}`)
    if (visiting.has(id)) throw Error(`placing: ${id} is described through itself`)
    visiting.add(id)
    const region = regionById.get(item.region)
    if (!region) throw Error(`placing: no region ${item.region} for ${id}`)
    const where = item.where
    let result: Placement
    if (typeof where === 'object' && 'stacked' in where) {
      const base = place(where.stacked)
      result = {position: base.position, level: (base.level ?? 0) + 1, pulledIn: false}
    } else {
      let point: [number, number]
      if (where === 'centre') {
        const c = centreOf(item.region)
        point = [c[0], c[1]]
      } else if ('beside' in where) {
        const [x, y] = place(where.beside).position, d = DIRS[where.side], r = where.km / unitKm
        point = [x + d[0] * r, y + d[1] * r]
      } else {
        const [x0, y0, x1, y1] = extentOf(region.geometry)
        point = [x0 + (x1 - x0) * where.across / 10, y0 + (y1 - y0) * where.up / 10]
      }
      let pulledIn = false
      const c = centreOf(item.region)
      for (let k = 0; k < 40 && !inside(region.geometry, point); k++) {
        point = [point[0] + (c[0] - point[0]) * 0.15, point[1] + (c[1] - point[1]) * 0.15]
        pulledIn = true
      }
      if (!inside(region.geometry, point)) throw Error(`placing: ${id} does not come out inside ${item.region}`)
      result = {position: [Number(point[0].toFixed(2)), Number(point[1].toFixed(2))], pulledIn}
    }
    visiting.delete(id)
    out.set(id, result)
    return result
  }
  for (const item of places) place(item.id)
  return out
}

/** The same descriptions in `/content/placing` form. */
export const toDescribed = (places: Place[]) => places.map(p => ({
  id: p.id, region: p.region,
  where: p.where === 'centre' ? {kind: 'centre'} : 'stacked' in p.where ? {kind: 'stacked', on: p.where.stacked}
    : 'beside' in p.where ? {kind: 'beside', of: p.where.beside, bearing: p.where.side, distanceM: p.where.km * 1000} : {kind: 'tenths', across: p.where.across, up: p.where.up},
}))

/** A plane partition of irregular cells and a few thousand described places, deterministic. */
export function syntheticWorld(cells = 12, perRegion = 25, seed = 3) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  const regions = []
  const size = 100
  // Wobbly quadrilaterals with a notch, so some described points fall outside and get pulled in.
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
    const x = i * size, y = j * size, n = 10 + rnd() * 30
    regions.push({id: `r${i}-${j}`, name: {en: `Region ${i}-${j}`, zh: `区${i}-${j}`}, geometry: {type: 'Polygon' as const, coordinates: [[
      [x, y], [x + size, y], [x + size, y + size / 2 - n / 2], [x + size - n, y + size / 2], [x + size, y + size / 2 + n / 2], [x + size, y + size], [x, y + size], [x, y],
    ]]}})
  }
  const places: Place[] = []
  const sides: (keyof typeof DIRS)[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']
  for (const region of regions) {
    const first = `${region.id}:0`
    places.push({id: first, region: region.id, where: 'centre'})
    for (let k = 1; k < perRegion; k++) {
      const id = `${region.id}:${k}`, roll = rnd()
      if (roll < 0.5) places.push({id, region: region.id, where: {across: Math.floor(rnd() * 11), up: Math.floor(rnd() * 11)}})
      else if (roll < 0.95) places.push({id, region: region.id, where: {beside: `${region.id}:${Math.floor(rnd() * k)}`, side: sides[Math.floor(rnd() * 8)], km: Math.round(5 + rnd() * 60)}})
      else places.push({id, region: region.id, where: {stacked: `${region.id}:${Math.floor(rnd() * k)}`}})
    }
  }
  return {regions, places, unitKm: 1}
}
