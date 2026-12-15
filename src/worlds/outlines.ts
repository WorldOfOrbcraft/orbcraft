import {geoContains} from 'd3-geo'
import {definePlanet, type LonLat} from '../core/types'
import {draftFeature} from '../editor/brush'
import {generateTerrain} from '../terrain/procedural'
import type {WorldPack} from './index'


/** One land of an outline pack: a polygon (longitude, latitude in degrees, east and north positive) and a named point. */
export interface OutlineRegion {
  id: string
  label: string
  position: LonLat
  outline: LonLat[]
}
export interface OutlineWorldPackOptions {
  id: string
  title: string
  description: string
  referenceUrls: readonly string[]
  /** Seed of the relief added inside the coasts. */
  seed: number
  /** Planet radius in metres (stated, not assumed). */
  radiusM: number
  /** The lands: great-circle polygons whose coasts decide land and sea and the distance from the coast. */
  regions: readonly OutlineRegion[]
  /** Outline colours; default those of `draftFeature` for a polygon. */
  stroke?: string
  fill?: string
}

type UnitVector = [number, number, number]

function spherePoint([longitude, latitude]: LonLat): UnitVector {
  const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
}

function dot(a: UnitVector, b: UnitVector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: UnitVector, b: UnitVector): UnitVector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function coastSegments(ring: LonLat[]) {
  const points = ring.map(spherePoint)
  return points.slice(1).map((end, index) => {
    const start = points[index], plane = cross(start, end)
    const length = Math.hypot(...plane)
    const normal: UnitVector = [plane[0] / length, plane[1] / length, plane[2] / length]
    return {start, end, normal, enter: cross(normal, start), exit: cross(normal, end)}
  })
}

/**
 * A world pack from outlines (0.27.0; it was the body of the fantasy study packs, which are the sites' now). The
 * polygons are the lands: their great-circle edges are the coast, the terrain grid is land inside and sea outside
 * (zero metres at the coast, rising and falling with the distance from it, with seeded relief added), the outlines
 * and their named points are two vector layers (`continental-outlines`, `places`). Everything is authored: the
 * coasts, the radius and the positions are the author's, not measurements.
 */
export function outlineWorldPack(options: OutlineWorldPackOptions): WorldPack {
  const {id, title, description, seed, radiusM, regions} = options
  return {id, title, description, referenceUrls: [...options.referenceUrls], create() {
    const planet = definePlanet({id, name: title, radiusM, coordinates: 'body-fixed-east-north-degrees'})
    const outlines = regions.map(region => {
      const feature = draftFeature(region.id, 'polygon', region.outline.map(([lon, lat]) => [lon, lat]), region.label)
      return {...feature, stroke: options.stroke ?? feature.stroke, fill: options.fill ?? feature.fill}
    })
    const polygons = outlines.map(({geometry}) => geometry)
    const edges = regions.flatMap(region => coastSegments([...region.outline, region.outline[0]]))
    const terrain = generateTerrain({seed, width: 257, height: 129, amplitudeM: 1, oceanBiasM: 0, frequency: 5})
    const {width, height, values} = terrain
    for (let row = 0; row < height; row++) {
      const latitude = 90 - 180 * row / (height - 1)
      for (let column = 0; column < width - 1; column++) {
        const position: LonLat = [-180 + 360 * column / (width - 1), latitude]
        const sample = spherePoint(position)
        let nearest = -1
        for (const {start, end, normal, enter, exit} of edges) {
          // The closest point is the projection onto the great circle only if it falls on this arc.
          const onArc = dot(sample, enter) >= 0 && dot(sample, exit) <= 0
          const offset = dot(sample, normal)
          const similarity = onArc ? Math.sqrt(Math.max(0, 1 - offset * offset)) : Math.max(dot(sample, start), dot(sample, end))
          nearest = Math.max(nearest, similarity)
        }
        const distance = Math.acos(Math.min(1, nearest))
        const i = row * width + column, relief = values[i]
        const land = polygons.some(polygon => geoContains(polygon, position))
        values[i] = land ? (1 - Math.exp(-distance * 4)) * (2350 + 2250 * relief) : -(1 - Math.exp(-distance * 5)) * (4200 + 900 * relief)
      }
      values[row * width + width - 1] = values[row * width]
    }
    return {
      version: 1, name: title, planet, camera: {longitude: 0, latitude: 10, zoom: 1.15}, terrain,
      layers: [
        {id: 'continental-outlines', visible: true, features: outlines},
        {id: 'places', visible: true, features: regions.map(({id, label, position: [lon, lat]}) => draftFeature(id, 'point', [[lon, lat]], label))},
      ],
      notes: description, referenceUrls: [...options.referenceUrls],
    }
  }}
}
