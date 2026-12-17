import {expect, test} from 'bun:test'
import {seedPartition, type SeedPartitionOptions} from '../../src/content/seeds'

test('optional part order sorts western corners without changing rings or inputs', () => {
  const options: SeedPartitionOptions = {surface:'plane', layer:{id:'test', title:{en:'Test'}, claims:[]},
    seeds:[{id:'one',point:[0,0]}], masks:[{id:'land', geometry:{type:'MultiPolygon', coordinates:[
      [[[5,0],[7,0],[7,2],[5,2],[5,0]]],
      [[[-5,0],[-3,0],[-3,2],[-5,2],[-5,0]]],
    ]}}]}
  const source = JSON.stringify(options)
  const first = seedPartition(options), explicit = seedPartition({...options, partOrder:'input'})
  expect(JSON.stringify(first)).toBe(JSON.stringify(explicit))
  const sorted = seedPartition({...options, partOrder:'west-to-east'})
  const original = first.layer.regions[0].geometry, ordered = sorted.layer.regions[0].geometry
  expect(original.type).toBe('MultiPolygon'); expect(ordered.type).toBe('MultiPolygon')
  if (original.type !== 'MultiPolygon' || ordered.type !== 'MultiPolygon') throw Error('Expected multipart geometry')
  const west = (ring: number[][]) => Math.min(...ring.map(p => p[0]))
  expect(ordered.coordinates.map(p => west(p[0]))).toEqual([-5,5])
  expect(ordered.coordinates.map(p => JSON.stringify(p)).sort()).toEqual(original.coordinates.map(p => JSON.stringify(p)).sort())
  expect(JSON.stringify(options)).toBe(source)
  const canonical = seedPartition({...options, ringStart:'lowest-left', partOrder:'west-to-east'}).layer.regions[0].geometry
  if (canonical.type !== 'MultiPolygon') throw Error('Expected multipart geometry')
  expect(canonical.coordinates.map(p => p[0][0][0])).toEqual([-5,5])
})
