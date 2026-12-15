// 0.27.0: a thin ring far from the equator is wound by the globe, not the plane (evo's flat green map at 66 Ma).
import {describe, expect, test} from 'bun:test'
import {geoArea} from 'd3-geo'
import {lcg} from '../fixtures/random'
import {windPolygonForD3, windingOf} from '../../src/geodesy/sphereWinding'
import {sphericalMapCollection} from '../../src/geometry/projectionGeometry'
import {woundForSphere} from '../../src/overlays/regions'
import {fixWinding} from '../../src/editor/validate'

const FULL = 4 * Math.PI
const ring = [[-147.4009, -80.4936], [-149.6864, -80.4203], [-150.7962, -80.3802], [-147.4009, -80.4936]]
const polygon = (r: number[][]) => ({type: 'Polygon' as const, coordinates: [r]})

describe('winding of thin rings on the sphere', () => {
  test('the sliver at -80° from evo is the small side, not the complement', () => {
    const wound = sphericalMapCollection({type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: polygon(ring)}]}).features[0]
    expect(geoArea(wound as never) / FULL).toBeLessThan(1e-6)
    expect(geoArea(wound as never) / FULL).toBeGreaterThan(0)
    expect(geoArea(woundForSphere(polygon(ring))) / FULL).toBeLessThan(1e-6)
    expect(geoArea(fixWinding(polygon(ring))) / FULL).toBeLessThan(1e-6)
    expect(geoArea({type: 'Polygon', coordinates: windPolygonForD3([ring])}) / FULL).toBeLessThan(1e-6)
  })
  test('either direction in, the same winding out', () => {
    const a = windPolygonForD3([ring]), b = windPolygonForD3([ring.slice().reverse()])
    expect(geoArea({type: 'Polygon', coordinates: a}) / FULL).toBeLessThan(1e-6)
    expect(geoArea({type: 'Polygon', coordinates: b}) / FULL).toBeLessThan(1e-6)
  })
  test('random few-point rings: an exterior ring is never wound to more than a hemisphere', () => {
    const next = lcg(27)
    let flipped = 0
    for (let i = 0; i < 4000; i++) {
      const lat = (next() - 0.5) * 170, lon = (next() - 0.5) * 340, w = next() * 8
      const r = [[lon, lat], [lon + w, lat + (next() - 0.5) * w * 0.2], [lon + next() * w * 2, lat + (next() - 0.5) * w * 0.2], [lon, lat]]
      const wound = windPolygonForD3([r])
      const area = geoArea({type: 'Polygon', coordinates: wound})
      expect(area).toBeLessThan(2 * Math.PI)
      if (wound[0] !== r) flipped++
    }
    expect(flipped).toBeGreaterThan(0)
  })
  test('rings that the plane reads rightly are unchanged', () => {
    const square = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]
    expect(windPolygonForD3([square])[0]).toBe(square)
    expect(windingOf(square)).toBe(-1)
    expect(windingOf(square.slice().reverse())).toBe(1)
  })
})
