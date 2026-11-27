import {geoContains} from 'd3-geo'
import {definePlanet, type LonLat} from '../core/types'
import {draftFeature} from '../editor/brush'
import {generateTerrain} from '../terrain/procedural'
import type {WorldPack} from './index'

interface Region {
  id: string
  label: string
  position: LonLat
  outline: LonLat[]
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

function fantasyPack(pack: Omit<WorldPack, 'create'>, seed: number, regions: readonly Region[]): WorldPack {
  return {...pack, create() {
    const planet = definePlanet({id: pack.id, name: pack.title, radiusM: 4_200_000, coordinates: 'body-fixed-east-north-degrees'})
    const outlines = regions.map(region => ({...draftFeature(region.id, 'polygon', region.outline.map(([lon, lat]) => [lon, lat]), region.label), stroke: '#ceb78e', fill: '#a5834420'}))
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
      version: 1, name: pack.title, planet, camera: {longitude: 0, latitude: 10, zoom: 1.15}, terrain,
      layers: [
        {id: 'continental-outlines', visible: true, features: outlines},
        {id: 'places', visible: true, features: regions.map(({id, label, position: [lon, lat]}) => draftFeature(id, 'point', [[lon, lat]], label))},
      ],
      notes: pack.description, referenceUrls: [...pack.referenceUrls],
    }
  }}
}

export const fantasyWorldPacks: readonly WorldPack[] = [
  fantasyPack({
    id: 'azeroth-study', title: 'Azeroth Classic Study',
    description: 'Unofficial Azeroth Classic Study map with original Orbcraft coastlines, coordinates, scale, radius, and terrain. All marker positions and distances are illustrative.',
    referenceUrls: ['https://worldofwarcraft.blizzard.com/en-us/news/23156366'],
  }, 77, [
    {id: 'kalimdor', label: 'Kalimdor', position: [-80, 15], outline: [[-119, 32], [-105, 51], [-86, 46], [-74, 33], [-51, 33], [-56, 16], [-66, 5], [-61, -17], [-84, -23], [-91, -10], [-108, -4], [-101, 13]]},
    {id: 'eastern-kingdoms', label: 'Eastern Kingdoms', position: [65, 20], outline: [[35, 41], [53, 47], [69, 43], [90, 50], [103, 34], [91, 19], [101, 7], [81, -4], [69, -19], [54, -15], [48, 4], [35, 13], [45, 27]]},
    {id: 'northrend', label: 'Northrend', position: [0, 65], outline: [[-36, 67], [-21, 77], [9, 79], [32, 72], [37, 61], [15, 58], [4, 51], [-19, 55], [-31, 59]]},
    {id: 'pandaria', label: 'Pandaria', position: [10, -45], outline: [[-19, -44], [-10, -31], [10, -34], [19, -30], [37, -40], [38, -50], [22, -58], [3, -53], [-11, -57]]},
  ]),
  fantasyPack({
    id: 'warhammer-study', title: 'Warhammer: The Old World Study',
    description: 'Unofficial Warhammer: The Old World Study map with original Orbcraft coastlines, coordinates, scale, radius, and terrain. All marker positions and distances are illustrative.',
    referenceUrls: ['https://www.warhammer-community.com/en-gb/topics/warhammer-the-old-world/'],
  }, 99, [
    {id: 'old-world', label: 'Old World', position: [30, 30], outline: [[-3, 42], [13, 56], [29, 49], [46, 57], [72, 49], [91, 36], [78, 26], [92, 19], [74, 7], [49, 2], [34, -15], [14, -19], [4, -10], [10, 7], [0, 19], [13, 29]]},
    {id: 'ulthuan', label: 'Ulthuan', position: [-50, 20], outline: [[-72, 24], [-60, 37], [-46, 30], [-32, 33], [-30, 20], [-40, 14], [-44, 5], [-63, 8], [-59, 16]]},
    {id: 'lustria', label: 'Lustria', position: [-95, -30], outline: [[-137, -27], [-128, -13], [-109, -18], [-95, -8], [-78, -17], [-69, -31], [-79, -42], [-96, -45], [-104, -61], [-126, -51], [-123, -35]]},
    {id: 'naggaroth', label: 'Naggaroth', position: [-100, 55], outline: [[-140, 56], [-126, 70], [-108, 73], [-93, 67], [-76, 71], [-66, 57], [-81, 50], [-77, 43], [-95, 33], [-105, 20], [-121, 23], [-128, 39], [-116, 48]]},
  ]),
]
