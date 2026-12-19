import {expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {hexLattice, hexPartition, hexRoute, type Hex} from '../../src/content/hex'

const layouts = ['odd-q', 'even-q', 'odd-r', 'even-r'] as const
const start = {gx: -3, gy: -2}
const key = (h: Hex) => `${h.gx},${h.gy}`

test('unit-cost routes agree with blocked BFS across all four hex layouts', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1, yUp: true})
    const allowed = ({gx, gy}: Hex) => gx !== -2 || gy === -4
    const cells = hexPartition(grid, [{hex: start, value: true}], 5, allowed)
    for (const {hex, distance} of cells.values()) {
      const result = hexRoute(grid, start, hex, {maxRange: 5, maxVisited: 100, allowed})
      expect(result.status).toBe('found')
      if (result.status !== 'found') throw Error('Expected a route')
      expect(result.cost).toBe(distance)
      expect(result.path[0]).toEqual(start)
      expect(result.path.at(-1)).toEqual(hex)
      expect(result.path.slice(1).every((h, i) => allowed(h) && grid.distance(h, result.path[i]) === 1)).toBe(true)
    }
  }
})

test('directed, fractional and zero-cost links match repeated edge relaxation', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1})
    const bounds = 4
    const allowed = ({gx, gy}: Hex) => (gx * 3 + gy * 5) % 7 !== 0
    const domain = hexPartition(grid, [{hex: start, value: true}], bounds)
    for (let seed = 0; seed < 4; seed++) {
      const edgeCost = (a: Hex, b: Hex) => Math.abs((a.gx * 7 + b.gy * 17 + b.gx * 23 + seed * 31) % 13) / 4
      const oracle = new Map<string, number>([[key(start), 0]])
      for (let pass = 1; pass < domain.size; pass++) {
        for (const {hex} of domain.values()) {
          const cost = oracle.get(key(hex))
          if (cost === undefined) continue
          for (const other of grid.neighbours(hex)) {
            const next = key(other)
            if (!domain.has(next) || (!allowed(other) && next !== key(start))) continue
            const candidate = cost + edgeCost(hex, other)
            if (candidate < (oracle.get(next) ?? Infinity)) oracle.set(next, candidate)
          }
        }
      }
      for (const {hex} of domain.values()) {
        const expected = oracle.get(key(hex))
        const route = hexRoute(grid, start, hex, {maxRange: bounds, maxVisited: domain.size, allowed, edgeCost})
        if (expected === undefined) {
          expect(route.status).toBe('unreachable')
          continue
        }
        if (route.status !== 'found') throw Error('Expected a route')
        expect(route.cost).toBe(expected)
        expect(route.path.slice(1).reduce((cost, cell, i) => cost + edgeCost(route.path[i], cell), 0)).toBe(expected)
        expect(new Set(route.path.map(key)).size).toBe(route.path.length)
      }
    }
  }
})

test('ties follow neighbour order and exact visit limits distinguish exhausted domains', () => {
  const grid = hexLattice({offset: 'even-r', size: 1})
  const [first] = grid.neighbours(start)
  expect(hexRoute(grid, start, first, {maxVisited: 2})).toEqual({status: 'found', path: [start, first], cost: 1, visited: 2})
  expect(hexRoute(grid, start, first, {maxVisited: 1})).toEqual({status: 'limit', visited: 1})
  const second = grid.neighbours(start).find(candidate => grid.neighbours(candidate).some(next => grid.distance(start, next) === 2 && grid.distance(first, next) === 1))!
  const goal = grid.neighbours(second).find(next => grid.distance(start, next) === 2 && grid.distance(first, next) === 1)!
  expect(hexRoute(grid, start, goal, {maxVisited: 30})).toMatchObject({status: 'found', path: [start, first, goal]})
  expect(hexRoute(grid, start, goal, {maxVisited: 1, allowed: h => key(h) === key(goal)})).toEqual({status: 'unreachable', visited: 1})
  expect(hexRoute(grid, start, goal, {maxVisited: 10, maxRange: 1})).toEqual({status: 'unreachable', visited: 0})
  expect(hexRoute(grid, start, goal, {maxVisited: 10, allowed: () => false})).toEqual({status: 'unreachable', visited: 0})
  expect(hexRoute(grid, start, start, {maxVisited: 1, maxRange: 0, allowed: () => false})).toEqual({status: 'found', path: [start], cost: 0, visited: 1})
})

test('invalid bounds and costs fail explicitly while integer boundaries remain routable', () => {
  const grid = hexLattice({offset: 'odd-q', size: 1})
  const goal = {gx: 0, gy: 0}
  for (const maxVisited of [0, 1.5, Infinity]) expect(() => hexRoute(grid, start, goal, {maxVisited})).toThrow(RangeError)
  expect(() => hexRoute(grid, start, goal, {maxVisited: 1, maxRange: -1})).toThrow(RangeError)
  expect(() => hexRoute(grid, {gx: NaN, gy: 0}, goal, {maxVisited: 1})).toThrow(RangeError)
  for (const cost of [-1, NaN, Infinity, Number.MAX_VALUE]) {
    expect(() => hexRoute(grid, start, goal, {maxVisited: 100, edgeCost: () => cost})).toThrow(RangeError)
  }
  for (const offset of layouts) {
    const edgeGrid = hexLattice({offset, size: 1})
    for (const sign of [-1, 1]) {
      const edge = {gx: sign * Number.MAX_SAFE_INTEGER, gy: -sign * Number.MAX_SAFE_INTEGER}
      const neighbour = {gx: edge.gx - sign, gy: edge.gy}
      expect(edgeGrid.distance(edge, neighbour)).toBe(1)
      expect(hexRoute(edgeGrid, edge, neighbour, {maxVisited: 7, maxRange: 1})).toMatchObject({status: 'found', path: [edge, neighbour]})
    }
  }
})

test('unused hex routing and partition code tree-shake independently', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'orbcraft-hex-route-')), entry = join(temp, 'probe.ts')
  const source = fileURLToPath(new URL('../../src/content/hex.ts', import.meta.url)).replaceAll('\\', '/')
  async function bundle(names: string) {
    writeFileSync(entry, `export {${names}} from ${JSON.stringify(source)}`)
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'esm',
      minify: {syntax: true, whitespace: true, identifiers: false}})
    if (!result.success) throw new AggregateError(result.logs, 'hex bundle failed')
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  }
  try {
    const lattice = await bundle('hexLattice')
    expect(lattice).not.toContain('Hex route cost overflow')
    const route = await bundle('hexLattice, hexRoute')
    expect(route).toContain('Hex route cost overflow')
    expect(route).not.toContain('WebAssembly')
    // 0.43: the partition's flood is a TypeScript port of hex.rs; the entry no longer carries the kernel.
    const partition = await bundle('hexPartition')
    expect(partition).toContain('Invalid hex range')
    expect(partition).not.toContain('WebAssembly')
    expect(partition).not.toContain('Hex route cost overflow')
  } finally {
    rmSync(temp, {recursive: true, force: true})
  }
})
