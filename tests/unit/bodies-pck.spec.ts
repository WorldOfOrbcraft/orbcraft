import {describe,expect,test} from 'bun:test'
import {bodyPreset,bodyPresets} from '../../src/geodesy/bodies'

describe('PCK body coverage',()=>{
 test('IDs unique, source data are retained, and distinct Europa bodies resolve',()=>{
  const rows=bodyPresets()
  expect(rows).toHaveLength(95)
  expect(new Set(rows.map(x=>x.id)).size).toBe(95)
  expect(new Set(rows.map(x=>x.naif)).size).toBe(95)
  expect(bodyPreset('europa')?.naif).toBe(502)
  expect(bodyPreset('52 europa')?.naif).toBe(2000052)
  expect(bodyPreset(2431010)?.id).toBe('ida')
  expect(bodyPreset(9511010)?.id).toBe('gaspra')
  expect(bodyPreset('67P/Churyumov-Gerasimenko')?.kind).toBe('comet')
  expect(bodyPreset(1000041)).toBeUndefined()
  expect(bodyPreset(807)?.radii).toEqual([96000,96000,96000])
  expect(bodyPreset(901)?.radii).toEqual([606000,606000,606000])
 })
})
