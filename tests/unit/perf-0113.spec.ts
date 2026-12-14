import {coordinatesOf} from './geometry-fixture'
import {describe, expect, test} from 'bun:test'
import {ByteCache} from '../../src/data/cache.ts'
import {decodeInt16Grid, unpackBitmask} from '../../src/terrain/grid.ts'
import {placeMapLabels} from '../../src/overlays/layout.ts'
import {rotateGeometry, rotatePosition} from '../../src/simulation/tectonics.ts'
import {mapDisplayDetail} from '../../src/geometry/mapDisplayDetail.ts'

// Reference implementations of the fast paths, as they were before 0.10.13.
function unpackReference(bytes: Uint8Array<ArrayBuffer>, width: number, height: number, {flipY = false, on = 255, off = 0} = {}) {
  const cells = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = (flipY ? height - 1 - y : y) * width
    for (let x = 0; x < width; x++) { const index = y * width + x; cells[row + x] = (bytes[index >> 3] & (128 >> (index & 7))) ? on : off }
  }
  return cells
}

describe('0.10.13 fast paths match the reference', () => {
  test('unpackBitmask over aligned, unaligned and flipped layouts', () => {
    for (const [width, height] of [[64, 32], [13, 7], [3, 3], [9, 1], [16, 5], [8, 1], [24, 3]]) {
      const bytes = Uint8Array.from({length: Math.ceil(width * height / 8)}, (_, i) => i % 7 === 0 ? 0 : i % 5 === 0 ? 255 : (i * 131) & 255)
      for (const options of [{}, {flipY: true}, {on: 1, off: 9}, {flipY: true, on: 3, off: 4}]) {
        expect(unpackBitmask(bytes, width, height, options)).toEqual(unpackReference(bytes, width, height, options))
      }
    }
  })

  test('decodeInt16Grid in both byte orders returns owned values', () => {
    const buffer = Uint8Array.from({length: 64}, (_, i) => (i * 29) & 255).buffer
    const view = new DataView(buffer)
    for (const littleEndian of [true, false]) {
      const values = decodeInt16Grid(buffer, 8, 4, littleEndian)
      expect(Array.from(values)).toEqual(Array.from({length: 32}, (_, i) => view.getInt16(i * 2, littleEndian)))
      expect(values.buffer).not.toBe(buffer)
    }
  })

  test('ByteCache keeps LRU order through touches, replacement, invalidation and clear', () => {
    const evicted: string[] = []
    const cache = new ByteCache(3, () => 1, {onEvict: (value, key, reason) => evicted.push(`${key}:${reason}`)})
    cache.set('a', 1); cache.set('b', 2); cache.set('c', 3)
    cache.peek('a', {touch: true})
    cache.set('d', 4)
    expect(cache.keys()).toEqual(['c', 'a', 'd'])
    cache.set('c', 30)
    expect(cache.keys()).toEqual(['a', 'd', 'c'])
    expect(cache.invalidate(key => key === 'd')).toBe(1)
    cache.set('e', 5); cache.set('f', 6)
    expect(cache.keys()).toEqual(['c', 'e', 'f'])
    cache.clear()
    expect(evicted).toEqual(['b:evict', 'c:replace', 'd:delete', 'a:evict', 'c:clear', 'e:clear', 'f:clear'])
    const fifo = new ByteCache(2, () => 1, {policy: 'fifo'})
    fifo.set('x', 1); fifo.set('y', 2); fifo.peek('x', {touch: true}); fifo.set('z', 3)
    expect(fifo.keys()).toEqual(['y', 'z'])
  })

  test('placeMapLabels tries right/left and above/below in order', () => {
    const labels = [{id: 'a', x: 100, y: 100, width: 40}, {id: 'b', x: 100, y: 100, width: 40}, {id: 'c', x: 100, y: 100, width: 40}, {id: 'd', x: 100, y: 100, width: 40}, {id: 'e', x: 100, y: 100, width: 40}]
    expect(placeMapLabels(labels, 400, 300).map(({id, x, y}) => [id, x, y])).toEqual([['a', 107, 92], ['b', 107, 110], ['c', 53, 92], ['d', 53, 110]])
  })

  test('rotateGeometry equals rotatePosition per vertex, keeping extra coordinates', () => {
    const motion = {id: 'p', pole: [40, 60] as [number, number], degreesPerMyr: 1.1}
    const line = Array.from({length: 50}, (_, i) => [i * 7 - 170, Math.sin(i) * 80, i])
    const moved = rotateGeometry({type: 'LineString', coordinates: line}, motion, 25)
    coordinatesOf(moved, 'LineString').forEach((p, i: number) => expect(p).toEqual([...rotatePosition([line[i][0], line[i][1]], motion, 25), i]))
    expect(coordinatesOf(rotateGeometry({type: 'Point', coordinates: [1, 2, 3]}, motion, 0), 'Point')).toEqual([1, 2, 3])
  })

  test('mapDisplayDetail gives the same result whether or not ring areas are cached', () => {
    const ring = Array.from({length: 2000}, (_, i) => { const a = i / 2000 * 2 * Math.PI; return [20 * Math.cos(a) + Math.sin(a * 37), 15 * Math.sin(a)] })
    ring.push(ring[0])
    const first = mapDisplayDetail({type: 'Polygon', coordinates: [ring]}, 3)
    const again = mapDisplayDetail({type: 'Polygon', coordinates: [ring]}, 3)
    const cold = mapDisplayDetail({type: 'Polygon', coordinates: [ring.slice()]}, 3)
    expect(again).toEqual(first)
    expect(cold).toEqual(first)
    expect(coordinatesOf(first as GeoJSON.Polygon, 'Polygon')[0].length).toBeLessThan(ring.length)
  })
})
