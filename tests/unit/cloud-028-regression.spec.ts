import {expect, test} from 'bun:test'
import {cloudClusters, createPointCloud} from '../../src/overlays/cloud'

test('cluster cells do not collide outside the packed coordinate range', () => {
  const items = [[0, 65536], [1, 0], [0, 65536], [1, 0]] as const
  const cloud = createPointCloud<typeof items[number]>()
  cloud.update(items, {width: 10, height: 65536, project: p => p, order: [3, 2, 1, 0]})
  const result = cloudClusters(cloud, 1)
  expect(result.clusters.map(c => Array.from(c.indices))).toEqual([[0, 2], [1, 3]])
  expect(result.points).toEqual([])
})

test('order rejects repeated points even when projection culls them', () => {
  const cloud = createPointCloud<number>()
  const frame = {width: 10, height: 10, project: (n: number) => n === 0 ? null : [100, 100]}
  expect(() => cloud.update([0, 1], {...frame, order: [0, 0]})).toThrow(RangeError)
  expect(() => cloud.update([0, 1], {...frame, order: [1, 1]})).toThrow(RangeError)
  expect(() => cloud.update([0, 1], {...frame, order: [1, 0]})).not.toThrow()
})
