import {describe, expect, test} from 'bun:test'
import {areaCycles, areaEdges, publicEntries, reach, readGraph, ruleViolations} from '../../tools/audit/module-graph'

// 0.35.0 (docs/guides/tools.md "Module graph"): before this round content, data, native, overlays, physics, render,
// simulation and terrain formed one cycle of top-level areas (native → simulation for the sphere grid metrics,
// native/data → terrain for the elevation grid helpers, data → content for ring nesting, data → terrain for the global
// cell index). The shared pieces moved down (core/elevationGrid, core/sphereGrid, core/byteOrder, core/globalCell,
// geometry/nestRings) and the old paths re-export them. This keeps the area graph acyclic and the layering rules of
// tools/audit/module-graph.ts AREA_RULES (core and the geometry layers reach no UI, GPU, simulation or site code;
// gpu reaches no view or overlays) true.
const graph = readGraph()

describe('module graph', () => {
  test('the top-level areas of src form no cycle', () => {
    expect(areaCycles(areaEdges(graph))).toEqual([])
  })
  test('no module of src is part of an import cycle', () => {
    const edges = new Map([...graph.values()].map(node => [node.path, new Map(node.imports.map(target => [target, [] as string[]]))]))
    expect(areaCycles(edges)).toEqual([])
  })
  test('the layering rules hold', () => {
    expect(ruleViolations(graph)).toEqual([])
  })
  test('the moved modules keep their old paths', () => {
    for (const [old, owner] of [
      ['src/terrain/grid.ts', 'src/core/elevationGrid.ts'], ['src/simulation/sphereGrid.ts', 'src/core/sphereGrid.ts'],
      ['src/content/nestRings.ts', 'src/geometry/nestRings.ts'], ['src/data/byteOrder.ts', 'src/core/byteOrder.ts'],
      ['src/overlays/fieldScale.ts', 'src/core/fieldScale.ts'],
      // 0.50: Workers for data and terrain (data/decode-worker, terrain/shade-async).
      ['src/render/workerRpc.ts', 'src/core/workerRpc.ts'],
    ]) expect(graph.get(old)?.imports).toEqual([owner])
  })
  test('light entries stay out of heavy areas', () => {
    const entries = publicEntries()
    const areas = (subpath: string) => new Set([...reach(graph, entries.get(subpath)!).seen].map(path => path.split('/')[1]))
    expect(areas('./data')).not.toContain('terrain')
    expect(areas('./data/geotiff')).not.toContain('terrain')
    expect(areas('./react/shell')).not.toContain('content')
    expect(areas('./react/map-ui')).not.toContain('content')
    for (const area of ['view', 'overlays']) expect(areas('./gpu')).not.toContain(area)
    expect(areas('./gpu/planet-discs')).not.toContain('overlays')
    expect(areas('./data/contours')).not.toContain('content')
    expect(areas('./simulation')).not.toContain('content')
  })
})
