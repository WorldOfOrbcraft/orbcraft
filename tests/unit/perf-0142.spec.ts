import {describe, expect, test} from 'bun:test'
import {geoEquirectangular, geoMercator, geoNaturalEarth1, geoOrthographic, geoStereographic} from 'd3-geo'
import {invertPoint, MERCATOR_LATITUDE_LIMIT, visiblePointProjector} from '../../src/core/projection.ts'
import {cubeDirection, selectCubeLod} from '../../src/terrain/lod.ts'

const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}

// The selection as it was before 0.14.2: every node scored again before every split.
function selectReference(camera: number[], viewportHeight: number, maxLevel = 6, maxChunks = 96, targetPixels = 190) {
  const nodes = Array.from({length: 6}, (_, face) => ({face, level: 0, x: 0, y: 0}))
  const score = (node: { face: number; level: number; x: number; y: number; }) => {
    const size = 2 ** -node.level, p = cubeDirection(node.face, (node.x + .5) * size, (node.y + .5) * size)
    return viewportHeight * size / Math.max(.01, Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]))
  }
  while (nodes.length + 3 <= maxChunks) {
    let best = -1, maximum = targetPixels
    for (let i = 0; i < nodes.length; i++) {const value = score(nodes[i]); if (nodes[i].level < maxLevel && value > maximum) {maximum = value; best = i}}
    if (best < 0) break
    const node = nodes.splice(best, 1)[0]
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) nodes.push({face: node.face, level: node.level + 1, x: 2 * node.x + x, y: 2 * node.y + y})
  }
  return nodes
}

describe('0.14.2 fast paths match the reference', () => {
  test('selectCubeLod picks the nodes it picked when every node was scored before every split, in the same order', () => {
    const random = generator(20261209)
    // Cameras on axes and diagonals make scores tie: the first of equals is still the one split.
    const cameras: [number, number, number][] = [[1.5, 0, 0], [0, 2, 0], [0, 0, 1.01], [1, 1, 1], [-1, 1, 0], [0, 0, 0], [1, 0, 0]]
    for (let k = 0; k < 300; k++) {
      const r = 1.001 + random() ** 3 * 6, u = random() * 2 - 1, t = random() * Math.PI * 2, s = Math.sqrt(1 - u * u)
      cameras.push([r * s * Math.cos(t), r * s * Math.sin(t), r * u])
    }
    let most = 0
    for (const camera of cameras) {
      for (const [level, chunks, target, height] of [[6, 96, 190, 900], [8, 192, 120, 1440], [10, 384, 60, 2160], [3, 24, 190, 400], [6, 7, 190, 900], [0, 96, 190, 900]] as const) {
        const nodes = selectCubeLod(camera, height, level, chunks, target)
        expect(nodes).toEqual(selectReference(camera, height, level, chunks, target))
        expect(nodes.length).toBeLessThanOrEqual(Math.max(6, chunks))
        // The six faces stay covered once: the areas of the nodes add up to six faces.
        expect(nodes.reduce((sum, node) => sum + 4 ** -node.level, 0)).toBeCloseTo(6, 9)
        most = Math.max(most, nodes.length)
      }
    }
    expect(most).toBeGreaterThan(300)
  })

  test('invertPoint keeps the pixels it kept when the round trip was measured with Math.hypot', () => {
    const random = generator(20261210)
    const kinds: [import('../../src/core/types').ProjectionId, () => import('d3-geo').GeoProjection][] = [
      ['orthographic', () => geoOrthographic().clipAngle(90)], ['equirectangular', () => geoEquirectangular()], ['mercator', () => geoMercator()],
      ['natural-earth', () => geoNaturalEarth1()], ['stereographic', () => geoStereographic().clipAngle(120)],
    ]
    let pixels = 0, kept = 0, dropped = 0
    for (const [kind, make] of kinds) {
      for (let v = 0; v < 4; v++) {
        const projection = make().rotate([random() * 360 - 180, random() * 140 - 70, v % 2 ? 0 : random() * 60 - 30]).scale(60 + random() ** 2 * 900).translate([160, 120])
        const visible = visiblePointProjector(projection), pixel: [number,number] = [0, 0]
        for (let y = 0; y < 240; y += 2) {
          pixel[1] = y + .5
          for (let x = 0; x < 320; x += 2) {
            pixel[0] = x + .5
            const now = invertPoint(projection, kind, pixel, visible)
            let was = false
            const point = projection.invert!(pixel)
            if (point && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90 && !(kind === 'mercator' && Math.abs(point[1]) > MERCATOR_LATITUDE_LIMIT)) {
              const at = visible(point)
              was = !!at && !(Math.hypot(at[0] - pixel[0], at[1] - pixel[1]) > .1)
            }
            pixels++
            if (was) kept++; else dropped++
            if (!!now !== was) throw new Error(`${kind} view ${v}, pixel ${pixel}: kept ${!!now}, was ${was}`)
          }
        }
      }
    }
    // Both answers occur: views that leave part of the canvas empty are among them.
    expect(kept).toBeGreaterThan(pixels * .3)
    expect(dropped).toBeGreaterThan(pixels * .05)
  })
})
