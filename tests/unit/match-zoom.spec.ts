import {describe, expect, test} from 'bun:test'
import {createProjection, matchZoom} from '../../src/index.ts'
import {projectionCatalog, registerExtendedProjections, matchZoom as fromCatalogue} from '../../src/projections/index.ts'

// matchZoom keeps the scale at the middle of the viewport when a site changes the map (docs/frames-0154.md). The
// expected zooms are derived from the formulas: at zoom z a unit of a projection is 256 · 2^z / width pixels, and the
// scale of a map at a point, as the root of the product of its two principal scales, is 1 where it is equal-area and
// the scale itself where it is conformal.
registerExtendedProjections()
const log2 = Math.log2, RAD = Math.PI / 180, TAU = 2 * Math.PI
const widthOf = (id: string) => {
  const definition = projectionCatalog.find(d => d.id === id)
  if (definition!.unitWidth) return definition!.unitWidth
  const [[x0], [x1]] = definition!.bounds!()
  return x1 - x0
}

describe('matchZoom', () => {
  test('the core five, from their closed forms', () => {
    // Mercator is conformal and its scale is sec φ at the camera's latitude; equirectangular keeps the scale at the
    // middle of the map (the camera turns the sphere there), and both are 2π wide.
    for (const latitude of [0, 30, 60, 80, -45]) {
      expect(matchZoom('mercator', 'equirectangular', {longitude: 20, latitude, zoom: 3})).toBeCloseTo(3 + log2(1 / Math.cos(latitude * RAD)), 12)
      expect(matchZoom('equirectangular', 'mercator', {longitude: 20, latitude, zoom: 3})).toBeCloseTo(3 - log2(1 / Math.cos(latitude * RAD)), 12)
    }
    // At 60° Mercator shows twice the scale of the equator: a whole zoom more on the other map.
    expect(matchZoom('mercator', 'equirectangular', {longitude: 0, latitude: 60, zoom: 2})).toBeCloseTo(3, 12)
    // Mercator's latitude is taken as normalizeCamera takes it: within 85.0511°.
    expect(matchZoom('mercator', 'equirectangular', {longitude: 0, latitude: 89, zoom: 0})).toBeCloseTo(log2(1 / Math.cos(85.0511287798066 * RAD)), 9)
    // The orthographic map keeps the scale at its middle and is π wide: half the width, a zoom less.
    expect(matchZoom('equirectangular', 'orthographic', {longitude: 0, latitude: 40, zoom: 4})).toBeCloseTo(3, 12)
    // Equal Earth is equal-area: only the widths count.
    expect(matchZoom('equirectangular', 'equal-earth', {longitude: 0, latitude: 0, zoom: 1})).toBeCloseTo(1 + log2(5.413259967393 / TAU), 12)
    // Natural Earth: 0.8707 along the equator and 1.007226 along the meridian at its middle, 5.471 wide.
    expect(matchZoom('equirectangular', 'natural-earth', {longitude: 0, latitude: 0, zoom: 1})).toBeCloseTo(1 + log2(5.471 / (TAU * Math.sqrt(0.8707 * 1.007226))), 12)
    // From a map to itself nothing changes; there and back again neither.
    expect(matchZoom('equal-earth', 'equal-earth', {longitude: 0, latitude: 10, zoom: 2.5})).toBe(2.5)
    const there = matchZoom('mercator', 'natural-earth', {longitude: 0, latitude: 50, zoom: 2.5})
    expect(matchZoom('natural-earth', 'mercator', {longitude: 0, latitude: 50, zoom: there})).toBeCloseTo(2.5, 12)
  })

  test('the catalogue, measured on its d3 projections, against the formulas', () => {
    // The Lambert azimuthal equal-area disc is 4 wide (radius 2, to its clip angle of 180° − 0.001°; its bounds are
    // measured through d3's clipping, to a few parts in 10⁸): Arda's zoom out of log2(π / 2) from an equirectangular map.
    expect(widthOf('azimuthal-equal-area')).toBeCloseTo(4, 7)
    expect(matchZoom('equirectangular', 'azimuthal-equal-area', {longitude: 0, latitude: 0, zoom: 3})).toBeCloseTo(3 + log2(widthOf('azimuthal-equal-area') / TAU), 9)
    expect(matchZoom('equirectangular', 'azimuthal-equal-area', {longitude: 0, latitude: 0, zoom: 3})).toBeCloseTo(3 - log2(Math.PI / 2), 7)
    // Mollweide is equal-area and 4√2 wide.
    expect(matchZoom('equirectangular', 'mollweide', {longitude: 0, latitude: 0, zoom: 3})).toBeCloseTo(3 + log2(4 * Math.SQRT2 / TAU), 9)
    // The stereographic map halves the scale at its middle (x = cos φ sin λ / (1 + cos φ cos λ)): a zoom more for the
    // same width.
    expect(matchZoom('orthographic', 'stereographic', {longitude: 0, latitude: 0, zoom: 3})).toBeCloseTo(3 + log2(widthOf('stereographic') / (Math.PI / 2)), 9)
    // Lambert's conformal conic with d3's one standard parallel, 30°: n = sin 30° = 1/2, ρ = cos 30° tan(60°)^n /
    // (n tan(45° + φ/2)^n), and the scale n ρ / cos φ, 1 on the standard parallel. The camera keeps the normal aspect.
    const n = 0.5, conic = (phi: number) => Math.cos(30 * RAD) * (Math.tan(60 * RAD) / Math.tan(Math.PI / 4 + phi * RAD / 2)) ** n / Math.cos(phi * RAD)
    expect(conic(30)).toBeCloseTo(1, 12)
    for (const latitude of [0, 30, 60, 75]) {
      expect(matchZoom('equirectangular', 'conic-conformal', {longitude: 10, latitude, zoom: 2})).toBeCloseTo(2 + log2(widthOf('conic-conformal') / TAU / conic(latitude)), 9)
      // And against Mercator, conformal both: the ratio of their scales sec φ and n ρ / cos φ.
      expect(matchZoom('mercator', 'conic-conformal', {longitude: 10, latitude, zoom: 2})).toBeCloseTo(2 + log2(widthOf('conic-conformal') / TAU / (conic(latitude) * Math.cos(latitude * RAD))), 9)
    }
    // Winkel tripel at its middle: x = (λ + 2λ/π) / 2 and y = φ, so the scale is √((1 + 2/π) / 2).
    expect(matchZoom('equirectangular', 'winkel-tripel', {longitude: 0, latitude: 0, zoom: 3})).toBeCloseTo(3 + log2(widthOf('winkel-tripel') / TAU / Math.sqrt((1 + 2 / Math.PI) / 2)), 9)
    expect(fromCatalogue).toBe(matchZoom)
  })

  test.each(['mercator', 'equal-earth', 'orthographic', 'stereographic', 'azimuthal-equal-area', 'conic-conformal', 'conic-equal-area', 'mollweide', 'winkel-tripel', 'transverse-mercator', 'miller'])('%s: createProjection then draws a small square at the middle as large as the equirectangular map does', id => {
    // A square of a ten-thousandth of a degree round the camera's point, as an area in pixels on each map.
    for (const [longitude, latitude] of [[0, 0], [30, 45], [-100, -20]] as const) {
      const camera = {longitude, latitude, zoom: 3}, viewport = {width: 800, height: 600}
      const area = (kind: import('../../src/core/types').ProjectionId, zoom: number) => {
        const projection = createProjection(kind, {...camera, zoom}, viewport), h = 1e-4
        const at = projection([longitude, latitude]), e = projection([longitude + h, latitude]), n = projection([longitude, latitude + h])
        return Math.abs((e![0] - at![0]) * (n![1] - at![1]) - (e![1] - at![1]) * (n![0] - at![0])) / Math.cos(latitude * RAD)
      }
      const ratio = area(id, matchZoom('equirectangular', id, camera)) / area('equirectangular', 3)
      expect([id, longitude, Math.abs(ratio - 1) < 1e-3]).toEqual([id, longitude, true])
    }
  })

  test('refuses an unknown projection', () => {
    expect(() => matchZoom('custom:nowhere', 'mercator', {longitude: 0, latitude: 0, zoom: 1})).toThrow('Unknown projection custom:nowhere')
  })
})
