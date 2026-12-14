import {describe, expect, test} from 'bun:test'
import {
  buildRegionTopology, checkRegionTopology, createEdgeRefiner, decodeRegionLayers, decodeRegionTopology, detailLevelFor, dissolveRegions,
  encodeRegionLayers, encodeRegionTopology, rankRegionTopology, refineRegionLayer, refineRegionLayers, regionAdjacency, regionBorders, regionDepths,
  regionLayerLevels, simplifyRegionLayer, simplifyRegionLayers, topologyAtLevel, topologyStats, topologyToLayers,
  REFINEMENT_RECIPE_FORMAT, REGION_ENCODING_FORMAT, REGION_TOPOLOGY_FORMAT,
  checkRelation, coreProfile, createRegistry, deepTimeProfile, journeyFrames, planarMetric, settingProfile, spaceProfile, validateContentPack,
} from '../../src/content/index.ts'
import {encodeRegionLayers as encodeLayers} from '../../src/content/index.ts'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** A jittered n×n quad mesh of cells in 3×3 parent blocks; neighbours share their vertices exactly. */
function mesh(n: number, id = 'mesh', seed = 7, size = 10, jitter = 0.3) {
  const r = rng(seed), pts: number[][][] = []
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      pts[i].push([Number((i * size + (edge ? 0 : (r() - 0.5) * size * jitter * 2)).toFixed(6)), Number((j * size + (edge ? 0 : (r() - 0.5) * size * jitter * 2)).toFixed(6))])
    }
  }
  const regions = [], block = 3
  for (let bi = 0; bi < n; bi += block) for (let bj = 0; bj < n; bj += block) {
    const ring: number[][] = [], i1 = Math.min(n, bi + block), j1 = Math.min(n, bj + block)
    for (let i = bi; i < i1; i++) ring.push(pts[i][bj])
    for (let j = bj; j < j1; j++) ring.push(pts[i1][j])
    for (let i = i1; i > bi; i--) ring.push(pts[i][j1])
    for (let j = j1; j > bj; j--) ring.push(pts[bi][j])
    ring.push(ring[0])
    regions.push({id: `b${bi}_${bj}`, name: {en: 'B'}, geometry: {type: 'Polygon' as const, coordinates: [ring]}})
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regions.push({id: `c${i}_${j}`, parent: `b${i - i % block}_${j - j % block}`, name: {en: 'C'}, kind: (i + j) % 7 === 0 ? 'water' : 'land',
    geometry: {type: 'Polygon' as const, coordinates: [[pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1], pts[i][j]]]}})
  return {id, title: {en: id}, claims: [], regions}
}
const square = (x: number, y: number, w = 1, h = w) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]]})
const layerOf = (id: string, regions: { id: string; name: { en: string; }; geometry: { type: "Polygon"; coordinates: number[][][]; }; }[]) => ({id, title: {en: id}, claims: [], regions})
const polygonsOf = (region: import('../../src/content/types').Region) => region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
const ringArea = (ring: number[][]) => {
  let a = 0
  for (let i = 0; i + 1 < ring.length; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  return Math.abs(a) / 2
}
const areaOf = (region: import('../../src/content/types').Region) => polygonsOf(region).reduce((sum, polygon) => sum + polygon.reduce((t: number, ring: number[][], h: number) => t + (h ? -ringArea(ring) : ringArea(ring)), 0), 0)
const vertexCount = (layer: import('../../src/content/types').RegionLayer) => layer.regions.reduce((s, region) => s + polygonsOf(region).reduce((t, polygon) => t + polygon.reduce((u, ring: number[][]) => u + ring.length - 1, 0), 0), 0)
const adjacency = (layer: import('../../src/content/types').RegionLayer) => JSON.stringify([...regionAdjacency(layer)])
const edgeName = (a: GeoJSON.Position, b: GeoJSON.Position) => {
  const ka = a.join(','), kb = b.join(',')
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

describe('refinement recipes and layers refined together', () => {
  test('a recipe replays a refinement exactly, with locks, per-edge roughness and softened edges', () => {
    const base = mesh(6)
    const before = JSON.stringify(base)
    const {layer, recipe, stats} = refineRegionLayer(base, {maxSegment: 0.5, seed: 'k', roughness: e => e.regions.length > 2 ? 0.1 : 0.3, lock: e => e.a[0] === 0 && e.b[0] === 0})
    expect(JSON.stringify(base)).toBe(before)
    expect(recipe.format).toBe(REFINEMENT_RECIPE_FORMAT)
    expect(stats.locked).toBeGreaterThan(0)
    expect(recipe.overrides.some(o => o[1] === -1)).toBe(true)
    expect(recipe.overrides.some(o => o.length === 3)).toBe(true)
    // The recipe is plain data: it survives JSON and replays to the same vertices.
    const replay = createEdgeRefiner(JSON.parse(JSON.stringify(recipe)))
    expect(JSON.stringify(replay.layer(base))).toBe(JSON.stringify(layer))
    expect(JSON.stringify(base)).toBe(before)
    // One region alone gets the same boundary as in the whole layer.
    const cell = base.regions.find(r => r.id === 'c2_3')
    expect(replay.geometry(cell!.geometry)).toEqual(layer.regions.find(r => r.id === 'c2_3')!.geometry as GeoJSON.Polygon)
    expect(() => Reflect.apply(createEdgeRefiner, undefined, [{...recipe, format: 'other'}])).toThrow()

    // Thin stacked regions at high roughness: detail that would cross is smoothed, and the recipe records it.
    const thin = layerOf('thin', [{id: 'a', name: {en: 'A'}, geometry: square(0, 0, 10, 0.2)}, {id: 'b', name: {en: 'B'}, geometry: square(0, 0.2, 10, 0.2)}, {id: 'c', name: {en: 'C'}, geometry: square(0, 0.4, 10, 0.2)}])
    const refined = refineRegionLayer(thin, {maxSegment: 0.02, roughness: 0.45, seed: 'x'})
    expect(refined.stats.softened).toBeGreaterThan(0)
    expect(refined.recipe.overrides.length).toBeGreaterThan(0)
    expect(checkRegionTopology(refined.layer)).toEqual([])
    expect(JSON.stringify(createEdgeRefiner(refined.recipe).layer(thin))).toBe(JSON.stringify(refined.layer))
  })

  test('layers refined together agree on every shared edge and share one recipe', () => {
    const a = mesh(6, 'a')
    // The second slice merges two cells: one border disappears, every other edge is common.
    const c0 = a.regions.find(r => r.id === 'c0_0')!.geometry.coordinates[0], c1 = a.regions.find(r => r.id === 'c0_1')!.geometry.coordinates[0]
    const merged = {id: 'c0_0', parent: 'b0_0', name: {en: 'Merged'}, geometry: {type: 'Polygon' as const, coordinates: [[c0[0], c0[1], c0[2], c1[2], c1[3], c0[3], c0[0]]]}}
    const b = {...a, id: 'b', regions: a.regions.filter(r => r.id !== 'c0_1').map(r => r.id === 'c0_0' ? merged : r)}
    expect(checkRegionTopology(b)).toEqual([])
    const [ra, rb] = refineRegionLayers([a, b], {maxSegment: 0.5, roughness: 0.3, seed: 's'})
    expect(ra.recipe).toEqual(rb.recipe)
    expect(checkRegionTopology(ra.layer)).toEqual([])
    expect(checkRegionTopology(rb.layer)).toEqual([])
    for (const region of rb.layer.regions) {
      if (region.id === 'c0_0') continue
      expect(region.geometry).toEqual(ra.layer.regions.find(r => r.id === region.id)!.geometry)
    }
    // Stored together, the second slice adds no points of its own.
    const both = topologyStats(buildRegionTopology([ra.layer, rb.layer], {ringStarts: false}))
    const first = topologyStats(buildRegionTopology(ra.layer, {ringStarts: false}))
    expect(both.points).toBeLessThanOrEqual(first.points)
    const replay = createEdgeRefiner(ra.recipe)
    expect(JSON.stringify(replay.layer(a))).toBe(JSON.stringify(ra.layer))
    expect(JSON.stringify(replay.layer(b))).toBe(JSON.stringify(rb.layer))
  })
})

describe('arc topology', () => {
  const base = mesh(9)
  const {layer} = refineRegionLayer(base, {maxSegment: 0.5, roughness: 0.22, seed: 't'})
  const leaves = {...layer, regions: layer.regions.filter(r => r.parent)}
  const blocks = {...layer, regions: layer.regions.filter(r => !r.parent)}

  test('layers round trip exactly and shared boundaries are stored once', () => {
    const before = JSON.stringify(layer)
    // Exact ring starts (0.20.0: no longer the default, #161).
    const topology = buildRegionTopology(layer, {ringStarts: true})
    expect(topology.format).toBe(REGION_TOPOLOGY_FORMAT)
    expect(JSON.stringify(layer)).toBe(before)
    expect(JSON.stringify(topologyToLayers(topology)[0])).toBe(before)
    const stats = topologyStats(topology)
    expect(stats.regions).toBe(layer.regions.length)
    expect(stats.referencedPoints).toBe(vertexCount(layer))
    // Each cell border is used by two cells and, on block borders, by blocks as well.
    expect(stats.points).toBeLessThan(stats.referencedPoints / 2)

    const maximal = buildRegionTopology(layer, {ringStarts: false})
    expect(topologyStats(maximal).arcs).toBeLessThanOrEqual(stats.arcs)
    const rebuilt = topologyToLayers(maximal)[0]
    expect(checkRegionTopology(rebuilt)).toEqual([])
    expect(adjacency(rebuilt)).toBe(adjacency(layer))
    rebuilt.regions.forEach((region, i) => expect(areaOf(region)).toBeCloseTo(areaOf(layer.regions[i]), 8))
    // Arcs are plain numbers: the topology survives structured cloning and JSON with typed arrays restored.
    const copy = structuredClone(topology)
    expect(JSON.stringify(topologyToLayers(copy))).toBe(JSON.stringify([layer]))
  })

  test('borders hold every edge once; the coast is one closed line', () => {
    const borders = regionBorders(layer)
    const distinct = new Set()
    for (const region of leaves.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) for (let i = 0; i + 1 < ring.length; i++) distinct.add(edgeName(ring[i], ring[i + 1]))
    const seen = new Set()
    let edges = 0
    for (const line of borders) for (let i = 0; i + 1 < line.length; i++) {
      const name = edgeName(line[i], line[i + 1])
      expect(seen.has(name)).toBe(false)
      expect(distinct.has(name)).toBe(true)
      seen.add(name); edges++
    }
    expect(edges).toBe(distinct.size)
    // Stroking polygon outlines would draw about twice as many segments.
    expect(edges).toBeLessThan(vertexCount(leaves) * 0.6)
    const coast = regionBorders(layer, {filter: (a, b) => !b})
    expect(coast.length).toBe(1)
    expect(coast[0][0]).toEqual(coast[0].at(-1)!)
    const inner = regionBorders(layer, {filter: (a, b) => !!b && a.parent !== b.parent})
    const top = regionBorders(layer, {depth: 0, filter: (a, b) => !!b})
    const length = (lines: GeoJSON.Position[][]) => lines.reduce((sum, line) => sum + line.length - 1, 0)
    expect(length(inner)).toBe(length(top))
  })

  test('time slices share their arcs', () => {
    const a = mesh(6, 'a'), b: import('../../src/content/types').RegionLayer = mesh(6, 'b')
    b.regions = b.regions.map((region, i) => i === 20 ? {...region, kind: 'changed'} : region)
    const refined = refineRegionLayers([a, b], {maxSegment: 0.5, roughness: 0.2, seed: 's'}).map(r => r.layer)
    const both = topologyStats(buildRegionTopology(refined, {ringStarts: true})), one = topologyStats(buildRegionTopology(refined[0], {ringStarts: true}))
    expect(both.points).toBe(one.points)
    expect(both.arcs).toBe(one.arcs)
    expect(JSON.stringify(topologyToLayers(buildRegionTopology(refined, {ringStarts: true})))).toBe(JSON.stringify(refined))
  })

  test('dissolving cells gives their blocks, one landmass, or regions by kind', () => {
    const before = JSON.stringify(leaves)
    const merged = dissolveRegions(leaves, {group: region => region.parent})
    expect(JSON.stringify(leaves)).toBe(before)
    expect(merged.regions.length).toBe(blocks.regions.length)
    for (const region of merged.regions) {
      const block = blocks.regions.find(r => r.id === region.id)
      expect(region.geometry.type).toBe('Polygon')
      expect(region.geometry.coordinates.length).toBe(1)
      expect(Math.abs(areaOf(region) - areaOf(block!))).toBeLessThan(1e-9 * areaOf(block!))
    }
    expect(checkRegionTopology(merged)).toEqual([])
    expect(adjacency(merged)).toBe(adjacency(blocks))

    const total = leaves.regions.reduce((sum, region) => sum + areaOf(region), 0)
    const one = dissolveRegions(leaves, {group: () => 'all', describe: () => ({name: {en: 'All', zh: '全部'}})})
    expect(one.regions.length).toBe(1)
    expect(one.regions[0].geometry.coordinates.length).toBe(1)
    expect(one.regions[0].name.zh).toBe('全部')
    expect(Math.abs(areaOf(one.regions[0]) - total)).toBeLessThan(1e-9 * total)

    const kinds = dissolveRegions(leaves, {group: region => region.kind})
    expect(kinds.regions.map(r => r.id).sort()).toEqual(['land', 'water'])
    expect(checkRegionTopology(kinds)).toEqual([])
    expect(Math.abs(kinds.regions.reduce((sum, region) => sum + areaOf(region), 0) - total)).toBeLessThan(1e-9 * total)
    // A group of null leaves the region out.
    const land = dissolveRegions(leaves, {group: region => region.kind === 'land' ? 'land' : null})
    expect(land.regions.length).toBe(1)
    expect(areaOf(land.regions[0])).toBeCloseTo(areaOf(kinds.regions.find(r => r.id === 'land')!), 8)
  })

  test('dissolve keeps parts that only touch at a corner apart and finds holes', () => {
    const grid = (rows: string[], kind: (c: string) => string) => {
      const regions: (Parameters<typeof layerOf>[1][number] & {kind: string})[] = []
      rows.forEach((row, j: number) => [...row].forEach((c, i) => {if (c !== ' ') regions.push({id: `g${i}_${j}`, name: {en: 'x'}, kind: kind(c), geometry: square(i, j)})}))
      return layerOf('grid', regions)
    }
    // A checkerboard: squares of one group touch only at corners.
    const board = dissolveRegions(grid(['#.#', '.#.', '#.#'], c => c === '#' ? 'on' : 'off'), {group: region => region.kind})
    const on = board.regions.find(r => r.id === 'on'), off = board.regions.find(r => r.id === 'off')
    expect(polygonsOf(on!).length).toBe(5)
    expect(polygonsOf(off!).length).toBe(4)
    expect(areaOf(on!)).toBeCloseTo(5, 12)
    expect(areaOf(off!)).toBeCloseTo(4, 12)
    expect(checkRegionTopology(board)).toEqual([])
    // A ring of land around a lake: one polygon with a hole.
    const ring = dissolveRegions(grid(['###', '#.#', '###'], c => c === '#' ? 'land' : 'lake'), {group: region => region.kind})
    const land = ring.regions.find(r => r.id === 'land')
    expect(land!.geometry.type).toBe('Polygon')
    expect(land!.geometry.coordinates.length).toBe(2)
    expect(areaOf(land!)).toBeCloseTo(8, 12)
    expect(checkRegionTopology(ring)).toEqual([])
    // Two gaps that touch at a corner are two holes.
    const gaps = dissolveRegions(grid(['####', '#.##', '##.#', '####'], c => c === '#' ? 'land' : 'gap'), {group: region => region.kind === 'land' ? 'land' : null})
    expect(gaps.regions.length).toBe(1)
    expect(gaps.regions[0].geometry.coordinates.length).toBe(3)
    expect(areaOf(gaps.regions[0])).toBeCloseTo(14, 12)
    // A gap that touches the outline at a corner is still a hole.
    const notch = dissolveRegions(grid([' ###', '#.##', '####', '####'], c => c === '#' ? 'land' : 'gap'), {group: region => region.kind === 'land' ? 'land' : null})
    expect(notch.regions[0].geometry.type).toBe('Polygon')
    expect(notch.regions[0].geometry.coordinates.length).toBe(2)
    expect(areaOf(notch.regions[0])).toBeCloseTo(14, 12)
    expect(checkRegionTopology(notch)).toEqual([])
  })

  test('depths follow parents and end at unknown parents and cycles', () => {
    expect(Array.from(regionDepths([{id: 'a'}, {id: 'b', parent: 'a'}, {id: 'c', parent: 'b'}, {id: 'x', parent: 'y'}, {id: 'y', parent: 'x'}, {id: 'z', parent: 'none'}]))).toEqual([0, 1, 2, 1, 0, 0])
    const deep = Array.from({length: 5000}, (_, i) => i ? {id: `n${i}`, parent: `n${i - 1}`} : {id: 'n0'})
    expect(regionDepths(deep.reverse())[0]).toBe(4999)
  })
})

/** Largest distance from a source arc point to the chord that replaces it. */
function deviation(source: import('../../src/content/topology').RegionTopology, simplified: import('../../src/content/topology').RegionTopology) {
  let worst = 0
  for (let a = 0; a < source.arcs.length; a++) {
    const xy = source.arcs[a], s = simplified.arcs[a]
    let seg = 0
    for (let k = 0; k < xy.length; k += 2) {
      const ax = s[seg], ay = s[seg + 1], bx = s[seg + 2], by = s[seg + 3], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
      const t = Math.max(0, Math.min(1, l2 ? ((xy[k] - ax) * dx + (xy[k + 1] - ay) * dy) / l2 : 0))
      const ex = xy[k] - ax - t * dx, ey = xy[k + 1] - ay - t * dy, d = Math.sqrt(ex * ex + ey * ey)
      if (d > worst) worst = d
      if (k > 0 && xy[k] === bx && xy[k + 1] === by && seg + 4 < s.length) seg += 2
    }
  }
  return worst
}

describe('display simplification with levels of detail', () => {
  test('every level is a valid partition with the same neighbours, within its tolerance', () => {
    const {layer} = refineRegionLayer(mesh(12), {maxSegment: 0.4, roughness: 0.3, seed: 't'})
    const before = JSON.stringify(layer)
    const topology = buildRegionTopology(layer, {ringStarts: false})
    const tolerances = [0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5]
    const detail = rankRegionTopology(topology, tolerances)
    expect(JSON.stringify(layer)).toBe(before)
    expect(detail.tolerances).toEqual([0, ...tolerances])
    const source = topologyStats(topology).points
    let previous = source
    for (let level = 1; level <= tolerances.length; level++) {
      const at = topologyAtLevel(topology, detail, level)
      const out = topologyToLayers(at)[0]
      expect(checkRegionTopology(out)).toEqual([])
      expect(adjacency(out)).toBe(adjacency(layer))
      expect(deviation(topology, at)).toBeLessThanOrEqual(tolerances[level - 1] * (1 + 1e-9))
      expect(out.simplification).toEqual({method: 'douglas-peucker', tolerance: tolerances[level - 1], source: layer.id, nature: 'display'})
      expect(out.refinement!.seed).toBe('t')
      // Levels nest: the points of a level are those ranked at it or coarser.
      const points = topologyStats(at).points
      expect(points).toBe(detail.stats[level - 1].points)
      expect(points).toBe(detail.ranks.reduce((sum, rank) => sum + rank.reduce((n, r) => n + (r >= level ? 1 : 0), 0), 0))
      expect(points).toBeLessThanOrEqual(previous)
      previous = points
    }
    expect(previous).toBeLessThan(source / 20)
    expect(JSON.stringify(topologyToLayers(topologyAtLevel(topology, detail, 0)))).toBe(JSON.stringify(topologyToLayers(topology)))
    expect(detailLevelFor(detail, 0.3)).toBe(4)
    expect(detailLevelFor(detail, 0.001)).toBe(0)
    expect(detailLevelFor(detail, 100)).toBe(8)
    // The same input gives the same ranks.
    const again = rankRegionTopology(buildRegionTopology(layer, {ringStarts: false}), tolerances)
    expect(again.ranks.every((rank, a) => rank.every((r, k) => r === detail.ranks[a][k]))).toBe(true)

    const one = simplifyRegionLayer(layer, 0.25)
    expect(checkRegionTopology(one)).toEqual([])
    expect(vertexCount(one)).toBeLessThan(vertexCount(layer) / 3)
    expect(JSON.stringify(simplifyRegionLayer(layer, 0.25))).toBe(JSON.stringify(one))
    expect(JSON.stringify(layer)).toBe(before)
    expect(() => rankRegionTopology(topology, [0.5, 0.1])).toThrow()
  })

  test('levels coarser than the cells themselves are valid partitions too', () => {
    const {layer} = refineRegionLayer(mesh(9), {maxSegment: 0.5, roughness: 0.3, seed: 'wide'})
    const topology = buildRegionTopology(layer, {ringStarts: false})
    const tolerances = [8, 25, 80, 250]
    const detail = rankRegionTopology(topology, tolerances)
    for (let level = 1; level <= tolerances.length; level++) {
      const at = topologyAtLevel(topology, detail, level)
      const out = topologyToLayers(at)[0]
      expect(checkRegionTopology(out)).toEqual([])
      expect(adjacency(out)).toBe(adjacency(layer))
      expect(deviation(topology, at)).toBeLessThanOrEqual(tolerances[level - 1] * (1 + 1e-9))
    }
    // Little more than the corners of the cells is left.
    expect(detail.stats.at(-1)!.points).toBeLessThan(topologyStats(topology).points / 10)
    // Straight-edged cells have next to nothing to thin, at any tolerance, and need no repair.
    const plain = buildRegionTopology(mesh(21), {ringStarts: false})
    const flat = rankRegionTopology(plain, [20, 60, 180])
    expect(flat.stats.map(level => level.repairs)).toEqual([0, 0, 0])
    expect(flat.stats.every(level => level.points >= topologyStats(plain).points - 8)).toBe(true)
    for (let level = 1; level <= 3; level++) expect(checkRegionTopology(topologyToLayers(topologyAtLevel(plain, flat, level))[0])).toEqual([])
  })

  test('thin regions and islands in bays stay apart at tolerances larger than the gaps', () => {
    const thin = layerOf('thin', [{id: 'a', name: {en: 'A'}, geometry: square(0, 0, 10, 0.2)}, {id: 'b', name: {en: 'B'}, geometry: square(0, 0.2, 10, 0.2)}, {id: 'c', name: {en: 'C'}, geometry: square(0, 0.4, 10, 0.2)}])
    const {layer} = refineRegionLayer(thin, {maxSegment: 0.02, roughness: 0.45, seed: 'x'})
    for (const tolerance of [0.01, 0.05, 0.2, 1, 5]) {
      const out = simplifyRegionLayer(layer, tolerance)
      expect(checkRegionTopology(out)).toEqual([])
      expect(adjacency(out)).toBe(adjacency(layer))
      expect(vertexCount(out)).toBeLessThan(vertexCount(layer))
    }
    // A zig-zag coast with islands in its bays: a straightened coast would cover them.
    const coast = []
    for (let i = 0; i <= 40; i++) coast.push([i, i % 2 ? 2 : 0.4])
    const land = {id: 'land', name: {en: 'Land'}, geometry: {type: 'Polygon' as const, coordinates: [[[0, -10], [40, -10], ...coast.slice().reverse(), [0, -10]]]}}
    const island = (id: string, x: number, y: number) => ({id, name: {en: id}, geometry: square(x, y, 0.2)})
    const isles = layerOf('isles', [land, island('i1', 1.9, 1.2), island('i2', 9.9, 1.3), island('i3', 21.9, 1.0)])
    expect(checkRegionTopology(isles)).toEqual([])
    for (const tolerance of [0.5, 1, 2, 5]) {
      const out = simplifyRegionLayer(isles, tolerance)
      expect(checkRegionTopology(out)).toEqual([])
      expect(vertexCount(out)).toBeLessThan(vertexCount(isles))
      expect(out.regions.every(region => polygonsOf(region).length === 1 && polygonsOf(region)[0][0].length >= 4)).toBe(true)
    }
  })

  test('time slices are simplified together and stay identical where they agree', () => {
    const refined = refineRegionLayers([mesh(9, 'a'), mesh(9, 'b')], {maxSegment: 0.5, roughness: 0.25, seed: 's'}).map(r => r.layer)
    const [a, b] = simplifyRegionLayers(refined, 0.3)
    expect(checkRegionTopology(a)).toEqual([])
    expect(checkRegionTopology(b)).toEqual([])
    expect(JSON.stringify(a.regions.map(r => r.geometry))).toBe(JSON.stringify(b.regions.map(r => r.geometry)))
    expect(a.simplification!.source).toBe('a')
    expect(b.simplification!.source).toBe('b')
    const levels = regionLayerLevels(refined, [0.1, 0.5, 2])
    expect(levels.length).toBe(3)
    expect(levels.every(level => level.length === 2 && level.every(out => checkRegionTopology(out).length === 0))).toBe(true)
    expect(vertexCount(levels[0][0])).toBeGreaterThan(vertexCount(levels[1][0]))
    expect(vertexCount(levels[1][0])).toBeGreaterThan(vertexCount(levels[2][0]))
  })
})

describe('compact region encoding', () => {
  // These check the format with the source's ring starts kept (#161 made junction starts the default in 0.20.0).
  const encodeRegionLayers = (layers: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], options = {}) => encodeLayers(layers, {ringStarts: true, ...options})
  const {layer} = refineRegionLayer(mesh(9), {maxSegment: 0.4, roughness: 0.22, seed: 't'})
  const json = JSON.stringify(layer)

  test('layers round trip exactly in a fraction of their JSON size', () => {
    const bytes = encodeRegionLayers(layer)
    expect(JSON.stringify(layer)).toBe(json)
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('ORBT')
    expect(JSON.stringify(decodeRegionLayers(bytes)[0])).toBe(json)
    expect(bytes.length).toBeLessThan(json.length / 3)
    // The same input gives the same bytes.
    expect(Buffer.from(encodeRegionLayers(layer)).equals(Buffer.from(bytes))).toBe(true)
    expect(REGION_ENCODING_FORMAT).toBe('orbcraft.regions/v1')
  })

  test('fewer decimal places are smaller, within half a unit of the last place', () => {
    const exact = encodeRegionLayers(layer).length
    let previous = exact
    for (const digits of [6, 4]) {
      const bytes = encodeRegionLayers(layer, {digits})
      expect(bytes.length).toBeLessThan(previous)
      previous = bytes.length
      const out = decodeRegionLayers(bytes)[0]
      expect(checkRegionTopology(out)).toEqual([])
      expect(adjacency(out)).toBe(adjacency(layer))
      let worst = 0, compared = 0
      out.regions.forEach((region, i) => {
        const a = (region.geometry as GeoJSON.Polygon).coordinates[0], b = (layer.regions[i].geometry as GeoJSON.Polygon).coordinates[0]
        if (a.length !== b.length) return
        compared++
        for (let k = 0; k < a.length; k++) worst = Math.max(worst, Math.abs(a[k][0] - b[k][0]), Math.abs(a[k][1] - b[k][1]))
      })
      expect(compared).toBeGreaterThan(out.regions.length * 0.9)
      expect(worst).toBeLessThanOrEqual(0.5 * 10 ** -digits * 1.0001)
    }
    expect(() => encodeRegionLayers(layer, {digits: 2.5})).toThrow()
  })

  test('levels of detail travel with the arcs', () => {
    const topology = buildRegionTopology(layer, {ringStarts: false})
    const detail = rankRegionTopology(topology, [0.02, 0.05, 0.1, 0.25, 0.5, 1])
    const decoded = decodeRegionTopology(encodeRegionTopology(topology, {detail}))
    expect(decoded.detail!.tolerances).toEqual(detail.tolerances)
    expect(decoded.detail!.ranks.every((rank, a) => rank.length === detail.ranks[a].length && rank.every((r, k) => r === detail.ranks[a][k]))).toBe(true)
    expect(decoded.topology.arcs.every((xy, a) => xy.length === topology.arcs[a].length && xy.every((v, k) => v === topology.arcs[a][k]))).toBe(true)
    expect(JSON.stringify(decoded.topology.layers)).toBe(JSON.stringify(topology.layers))
    for (const level of [1, 3, 6]) {
      expect(JSON.stringify(topologyToLayers(topologyAtLevel(decoded.topology, decoded.detail!, level)))).toBe(JSON.stringify(topologyToLayers(topologyAtLevel(topology, detail, level))))
    }
    expect(decodeRegionTopology(encodeRegionTopology(topology)).detail).toBeUndefined()
    // Rounded coordinates with ranks: every level is still a valid partition.
    const lossy = decodeRegionTopology(encodeRegionTopology(topology, {detail, digits: 4}))
    for (const level of [0, 2, 5]) expect(checkRegionTopology(topologyToLayers(topologyAtLevel(lossy.topology, lossy.detail!, level))[0])).toEqual([])
  })

  test('numbers without a short decimal form, empty layers and damaged input', () => {
    const tri = (x: number, y: number, s: number) => [[x, y], [x + s, y], [x, y + s], [x, y]]
    const odd = {id: 'odd', title: {en: 'Odd', zh: '怪'}, claims: [], frame: 'plane' as const, time: {older: 100, younger: 0, basis: 'fictional' as const}, regions: [
      {id: 'third', name: {en: 'Third'}, geometry: {type: 'Polygon' as const, coordinates: [tri(1 / 3, 2 / 3, 1 / 7)]}},
      {id: 'huge', name: {en: 'Huge'}, attributes: {n: 1, tags: ['a', 'b']}, geometry: {type: 'MultiPolygon' as const, coordinates: [[tri(1e15, -1e15, 1e14)], [tri(5, 5, 1), [[5.2, 5.2], [5.4, 5.2], [5.2, 5.4], [5.2, 5.2]]]]}},
      {id: 'none', name: {en: 'None'}, geometry: {type: 'Polygon' as const, coordinates: []}}]}
    const bytes = encodeRegionLayers(odd)
    expect(JSON.stringify(decodeRegionLayers(bytes)[0])).toBe(JSON.stringify(odd))
    expect(decodeRegionLayers(encodeRegionLayers([]))).toEqual([])
    expect(() => decodeRegionLayers(new Uint8Array([1, 2, 3, 4, 5, 6]))).toThrow()
    expect(() => decodeRegionLayers(bytes.subarray(0, bytes.length - 9))).toThrow()
  })

  test('time slices stored together cost little more than one', () => {
    const refined = refineRegionLayers([mesh(9, 'a'), mesh(9, 'b'), mesh(9, 'c')], {maxSegment: 0.5, roughness: 0.25, seed: 's'}).map(r => r.layer)
    const one = encodeRegionLayers(refined[0]), all = encodeRegionLayers(refined)
    expect(JSON.stringify(decodeRegionLayers(all))).toBe(JSON.stringify(refined))
    expect(all.length).toBeLessThan(one.length * 1.6)
  })
})

describe('vocabulary and journeys', () => {
  test('siblings, people in places and a space profile', () => {
    const core = createRegistry([coreProfile])
    expect(core.relationTypes.get('sibling-of')).toMatchObject({symmetric: true, from: ['person'], to: ['person']})
    expect(core.relationTypes.get('located-in')!.from).toContain('person')
    const space = createRegistry([spaceProfile])
    expect(space.profiles).toEqual(['core', 'space'])
    for (const type of ['celestial-body', 'planet', 'comet', 'spacecraft', 'mission', 'feature', 'discoverer']) expect(space.entityTypes.has(type)).toBe(true)
    expect(space.entityTypes.get('asteroid')!.extends).toBe('small-body')
    for (const kind of ['discovery', 'launch', 'arrival', 'flyby', 'landing', 'entry', 'impact', 'sample-return', 'milestone', 'observation', 'end']) expect(space.eventKinds.has(kind)).toBe(true)
    expect(space.relationTypes.get('orbits')!.inverse!.id).toBe('orbited-by')
    // Composed after deep time, the exploration sense of an impact replaces the Earth-system one; the other order keeps the latter.
    expect(createRegistry([deepTimeProfile, spaceProfile]).eventKinds.get('impact')!.group).toBe('exploration')
    expect(createRegistry([spaceProfile, deepTimeProfile]).eventKinds.get('impact')!.group).toBe('earth-system')
    expect(createRegistry([settingProfile, spaceProfile]).entityTypes.has('character')).toBe(true)
  })

  test('one relation is checked like a pack checks it', () => {
    const registry = createRegistry([coreProfile])
    const types = new Map([['x:entity:ann', 'person'], ['x:entity:bo', 'person'], ['x:entity:town', 'place']])
    const typeOf = (ref: string) => types.get(ref)
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'x:entity:bo'}, typeOf)).toEqual([])
    expect(checkRelation(registry, {type: 'located-in', from: 'x:entity:ann', to: 'x:entity:town'}, typeOf)).toEqual([])
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'x:entity:town'}, typeOf)).toEqual(['to x:entity:town is a place, expected person'])
    expect(checkRelation(registry, {type: 'befriends', from: 'x:entity:ann', to: 'x:entity:bo'}, typeOf)).toEqual(['unknown relation type befriends'])
    // An end that is not at hand is not judged, and an open registry accepts types of its own.
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'y:entity:far'}, typeOf)).toEqual([])
    // A draft can be held to more: both ends at hand, and not the same entity.
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'y:entity:far'}, typeOf, {knownEnds: true})).toEqual(['to y:entity:far is not a known entity'])
    expect(checkRelation(registry, {type: 'sibling-of', from: 'y:entity:near', to: 'x:entity:town'}, typeOf, {knownEnds: true}))
      .toEqual(['from y:entity:near is not a known entity', 'to x:entity:town is a place, expected person'])
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'x:entity:ann'}, typeOf)).toEqual([])
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'x:entity:ann'}, typeOf, {distinctEnds: true})).toEqual(['from and to are both x:entity:ann'])
    expect(checkRelation(registry, {type: 'sibling-of', from: 'x:entity:ann', to: 'x:entity:bo'}, typeOf, {knownEnds: true, distinctEnds: true})).toEqual([])
    expect(checkRelation(createRegistry([coreProfile], {open: true}), {type: 'befriends', from: 'x:entity:ann', to: 'x:entity:bo'}, typeOf)).toEqual([])
    // The same messages as validation of a pack that holds the relation.
    const entity = (id: string, type: string) => ({id, ref: `x:entity:${id}`, type, name: {en: id}, claims: []})
    const pack = {
      format: 'orbcraft.content/v1' as const, id: 'p', version: '1' as const, producer: 'x', generatedAt: 'now', sources: [], claims: [],
      entities: [entity('ann', 'person'), entity('bo', 'person'), entity('town', 'place')],
      relations: [{id: 'r1', type: 'sibling-of' as const, from: 'x:entity:ann', to: 'x:entity:town', claims: []}, {id: 'r2', type: 'befriends' as const, from: 'x:entity:ann', to: 'x:entity:bo', claims: []}],
    }
    expect(validateContentPack(pack, {registry})).toEqual([
      {path: 'relations/r1', message: 'to x:entity:town is a place, expected person'}, {path: 'relations/r2', message: 'unknown relation type befriends'},
    ])
  })

  test('a journey replays leg after leg in proportion to length', () => {
    const leg = (id: string, from: [number, number], to: [number, number], extra = {}) => ({id, frame: 'present-day' as const, from: {kind: 'place' as const, position: from}, to: {kind: 'place' as const, position: to}, time: {older: 10, younger: 0, basis: 'fictional' as const}, routeStatus: 'schematic' as const, claims: [], ...extra})
    const journey = {id: 'j', ref: 'x:dispersal:j', title: {en: 'J'}, subject: 'x:entity:s', subjectKind: 'person' as const, claims: [],
      legs: [leg('a', [0, 0], [30, 0]), leg('gate', [30, 0], [31, 0], {routeStatus: 'endpoints-only' as const}), leg('b', [30, 0], [30, 10])]}
    const at = (fraction: number) => journeyFrames(journey, fraction, {metric: planarMetric, maxStepDegrees: 1})
    expect(at(0)).toEqual([])
    const early = at(0.375)
    expect(early.map(f => f.leg.id)).toEqual(['a'])
    expect(early[0].progress).toBeCloseTo(0.5, 12)
    expect(early[0].head[0]).toBeCloseTo(15, 12)
    expect(early[0].travelled.at(-1)).toEqual(early[0].head)
    // Exactly at the end of the first leg the second has not started.
    expect(at(0.75).map(f => [f.leg.id, f.progress])).toEqual([['a', 1]])
    const late = at(0.875)
    expect(late.map(f => [f.leg.id, f.progress])).toEqual([['a', 1], ['b', 0.5]])
    expect(late[1].head).toEqual([30, 5])
    expect(at(1).map(f => [f.leg.id, f.progress])).toEqual([['a', 1], ['b', 1]])
    expect(at(7).map(f => f.progress)).toEqual([1, 1])
    expect(at(-1)).toEqual([])
    // On a sphere the head lies on the great circle.
    const globe = journeyFrames({...journey, legs: [leg('g', [0, 0], [90, 0])]}, 0.5)
    expect(globe[0].head[0]).toBeCloseTo(45, 9)
    expect(globe[0].head[1]).toBeCloseTo(0, 9)
  })
})
