import {interiorPoint} from '../../src/content/regions'
import {expect, test} from 'bun:test'
import earcut from 'earcut'
import {convexTriangles} from '../../src/geometry/triangulate'
import {triangulate} from '../../src/geometry/polygonMesh'

test('strict convex fan preserves index order in both windings', () => {
  for (const n of [3, 4, 5, 12, 64, 128, 2048]) {
    const ring = Array.from({length: n}, (_, i) => [Math.cos(i * 2 * Math.PI / n), Math.sin(i * 2 * Math.PI / n)])
    for (const xy of [ring.flat(), ring.reverse().flat()]) {
      expect(convexTriangles(xy)).toEqual(earcut(xy))
    }
  }
})

test('delegate holes, stars, closed rings, collinear and concave turns', () => {
  const star = [0,2,4,1,3].flatMap(i => [Math.cos(i * 2 * Math.PI / 5), Math.sin(i * 2 * Math.PI / 5)])
  for (const xy of [star, [0,0,1,0,1,1,0,0], [0,0,1,0,2,0,1,1], [0,0,2,0,1,1,2,2,0,2]]) {
    expect(convexTriangles(xy)).toBeUndefined()
    expect(triangulate(xy, [])).toEqual(earcut(xy))
  }
  const holes = [4], xy = [0,0,4,0,4,4,0,4,1,1,2,1,2,2]
  expect(convexTriangles(xy, holes)).toBeUndefined()
  expect(triangulate(xy, holes)).toEqual(earcut(xy, holes))
})

test('closed rings and holes retain anchor tie order without editing the source', () => {
  const square = [[0,0],[4,0],[4,4],[0,4],[0,0]]
  const hole = [[1,1],[1,2],[2,2],[2,1],[1,1]]
  const original = structuredClone([square, hole])
  expect(interiorPoint([square])).toEqual([4 / 3, 8 / 3])
  expect(interiorPoint([square, hole])).toEqual(interiorPoint([square.slice(0,-1), hole.slice(0,-1)]))
  expect([square, hole]).toEqual(original)
  expect(interiorPoint([])).toBeNull()
})
