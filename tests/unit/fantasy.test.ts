import {geoContains} from 'd3-geo'
import {expect, it} from 'vitest'
import {decodeProject, encodeProject, paintTerrain} from '../../src/editor'
import {sampleElevation} from '../../src/terrain/grid'
import {worldPacks} from '../../src/worlds'

it.each(['azeroth-study', 'warhammer-study'])('%s aligns authored outlines and markers with editable relief', id => {
  const pack = worldPacks.find(pack => pack.id === id)!
  const project = pack.create()
  const [outlines, places] = project.layers
  expect(outlines.id).toBe('continental-outlines')
  expect(places.id).toBe('places')
  expect(outlines.features).toHaveLength(4)
  for (const place of places.features) {
    const outline = outlines.features.find(feature => feature.id === place.id)!
    if (place.geometry.type !== 'Point' || outline.geometry.type !== 'Polygon') throw Error('Expected a marker and a polygon')
    const [lon, lat] = place.geometry.coordinates
    const [ring] = outline.geometry.coordinates
    expect(ring.at(-1)).toEqual(ring[0])
    expect(geoContains(outline.geometry, [lon, lat])).toBe(true)
    expect(sampleElevation(project.terrain, lon, lat)).toBeGreaterThan(0)
  }
  expect(sampleElevation(project.terrain, 130, 0)).toBeLessThan(0)
  expect(sampleElevation(project.terrain, -180, 0)).toBe(sampleElevation(project.terrain, 180, 0))
  const edited = paintTerrain(project.terrain, project.planet, [130, 0], {mode: 'raise', radiusM: 600_000, strengthM: 500})
  expect(sampleElevation(edited, 130, 0)).toBeGreaterThan(sampleElevation(project.terrain, 130, 0)!)
  const restored = decodeProject(encodeProject({...project, terrain: edited}))
  expect(restored.layers).toEqual(project.layers)
  expect(restored.terrain.values).toEqual(edited.values)
  expect(restored.referenceUrls).toEqual(pack.referenceUrls)
  expect(pack.create().terrain.values).toEqual(project.terrain.values)
})
