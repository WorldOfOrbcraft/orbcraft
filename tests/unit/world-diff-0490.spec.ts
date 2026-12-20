import {describe, expect, test} from 'bun:test'
import {decodeProject, encodeProject, type WorldProject} from '../../src/editor/project'
import {diffWorldProjects, mergeWorldProjects3} from '../../src/worlds/diff'
import {runPackDiff, type PackDiffIO} from '../../tools/packs/diff'

const json = {
  version: 1, name: 'Isle', planet: {id: 'isle', name: 'Isle', radiusM: 3e6, coordinates: 'body-fixed-east-north-degrees'},
  camera: {longitude: 0, latitude: 0, zoom: 1}, notes: '', referenceUrls: [],
  terrain: {width: 2, height: 2, bounds: [-180, -90, 180, 90], values: [1, 2, null, 4]},
  layers: [
    {id: 'coast', visible: true, features: [
      {id: 'a', geometry: {type: 'LineString', coordinates: [[0, 0], [1, 1]]}, label: 'A'},
      {id: 'b', geometry: {type: 'Point', coordinates: [2, 2]}, label: 'B'},
    ]},
    {id: 'towns', visible: true, features: [{id: 't', geometry: {type: 'Point', coordinates: [5, 5]}, label: 'T'}]},
  ],
}
const project = (edit: (value: typeof json) => void = () => {}): WorldProject => {
  const value = JSON.parse(JSON.stringify(json))
  edit(value)
  return decodeProject(JSON.stringify(value))
}

describe('world project differences', () => {
  test('equal projects (NaN terrain cells included) have no difference', () => {
    expect(diffWorldProjects(project(), project()).ops).toEqual([])
  })

  test('features are told by id, inside their layer, field by field', () => {
    const b = project(v => {v.layers[0].features[1].geometry.coordinates = [2.5, 2]; v.layers[1].features.push({id: 'u', geometry: {type: 'Point', coordinates: [6, 6]}, label: 'U'})})
    const diff = diffWorldProjects(project(), b)
    expect(diff.items.map(i => [i.collection, i.key, i.change])).toEqual([['layers/coast/features', 'b', 'changed'], ['layers/towns/features', 'u', 'added']])
    expect(diff.items[0].fields).toEqual(['geometry.coordinates'])
  })

  test('the terrain grid is one value; a changed cell is one change', () => {
    const b = project(v => {v.terrain.values[3] = 5})
    const diff = diffWorldProjects(project(), b)
    expect(diff.fields).toEqual(['terrain.values'])
  })

  test('three-way merge keeps both sides and reports a clash by feature and field', () => {
    const base = project()
    const ours = project(v => {v.layers[0].features[0].label = 'Alpha'})
    const theirs = project(v => {v.layers[1].visible = false; v.layers[0].features[0].label = 'Aleph'})
    const {project: merged, conflicts} = mergeWorldProjects3(base, ours, theirs)
    expect(merged.layers[1].visible).toBe(false)
    expect(merged.layers[0].features[0].label).toBe('Alpha')
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({kind: 'both-changed', collection: 'layers/coast/features', key: 'a', field: 'label'})
    expect(merged.terrain.values).toBeInstanceOf(Float32Array)
    expect(Number.isNaN(merged.terrain.values[2])).toBe(true)
  })

  test('the CLI reads world projects and writes a merge the studio can open', () => {
    const files: Record<string, string> = {
      'base.json': encodeProject(project()),
      'ours.json': encodeProject(project(v => {v.notes = 'ours'})),
      'theirs.json': encodeProject(project(v => {v.layers[0].features.splice(1, 1)})),
    }
    const lines: string[] = []
    const io: PackDiffIO = {read: p => files[p], write: (p, t) => {files[p] = t}, exists: p => p in files, out: l => lines.push(l)}
    expect(runPackDiff(['--base', 'base.json', 'ours.json', 'theirs.json', '--out', 'merged.json'], io)).toBe(0)
    const merged = decodeProject(files['merged.json'])
    expect(merged.notes).toBe('ours')
    expect(merged.layers[0].features.map(f => f.id)).toEqual(['a'])
  })
})
