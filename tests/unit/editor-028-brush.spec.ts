import {expect, test} from 'bun:test'
import {paintTerrain, TerrainStroke} from '../../src/editor/brush'

const planet = {id:'p', name:'P', radiusM:10000, coordinates:'body-fixed-east-north-degrees' as const}
const grid = () => ({width:3, height:3, bounds:[-180,-90,180,90] as [number,number,number,number], values:new Float32Array(9).fill(100)})
const brush = {radiusM:100, strengthM:10, mode:'raise' as const}

test('invalid brush values fail before changing a grid or stroke preview', () => {
  const source = grid(), stroke = new TerrainStroke(source)
  const preview = stroke.paint(planet, [0,0], brush), before = Array.from(preview.values)
  for (const invalid of [NaN, Infinity, -Infinity]) {
    expect(() => paintTerrain(source, planet, [0,0], {...brush, strengthM:invalid})).toThrow('Invalid terrain brush')
    expect(() => stroke.paint(planet, [0,0], {...brush, mode:'flatten', targetM:invalid})).toThrow('Invalid terrain brush')
    expect(Array.from(preview.values)).toEqual(before)
  }
  expect(source.values.every(v => v === 100)).toBe(true)
  expect(stroke.finish().length).toBeGreaterThan(0)
})

test('zero strength and default flatten target remain valid', () => {
  const source = grid()
  expect(paintTerrain(source, planet, [0,0], {...brush, strengthM:0})).toBe(source)
  expect(paintTerrain(source, planet, [0,0], {...brush, mode:'flatten'}).values[4]).toBe(90)
})
