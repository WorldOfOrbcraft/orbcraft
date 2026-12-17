import {expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {hexLattice, hexPartition, hexReach, hexRoute, type Hex} from '../../src/content/hex'

const layouts = ['odd-q', 'even-q', 'odd-r', 'even-r'] as const
const start = {gx: -3, gy: -2}
const key = (h: Hex) => `${h.gx},${h.gy}`
// Costs span zero, fractions and directed asymmetry; all are exact binary fractions, so sums compare exactly.
const mixedCost = (seed: number) => (a: Hex, b: Hex) => Math.abs((a.gx * 7 + b.gy * 17 + b.gx * 23 + seed * 31) % 13) / 4
const lumpy = ({gx, gy}: Hex) => (gx * 3 + gy * 5) % 7 !== 0

test('one reach agrees with repeated hexRoute on cost, route and tie-breaking in all four layouts', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1})
    const maxRange = 4
    // One ring beyond maxRange, so the geometric radius is exercised as a boundary.
    const targets = [...hexPartition(grid, [{hex: start, value: true}], maxRange + 1).values()].map(c => c.hex)
    const variants: Array<[string, ((a: Hex, b: Hex) => number) | undefined]> = [
      ['unit', undefined], ['zero', () => 0], ['seed 0', mixedCost(0)], ['seed 1', mixedCost(1)], ['seed 2', mixedCost(2)],
    ]
    for (const [label, edgeCost] of variants) {
      for (const maxCost of [0, 1, 2.5, 6, 100]) {
        const reach = hexReach(grid, start, {maxCost, maxVisited: 5000, maxRange, allowed: lumpy, edgeCost})
        expect(reach.status).toBe('complete')
        let reached = 0
        for (const hex of targets) {
          const route = hexRoute(grid, start, hex, {maxVisited: 5000, maxRange, allowed: lumpy, edgeCost})
          const within = route.status === 'found' && route.cost <= maxCost
          const where = `${offset} ${label} budget ${maxCost} at ${key(hex)}`
          if (route.status === 'found' && within) {
            reached++
            expect([where, reach.cost(hex)]).toEqual([where, route.cost])
            expect([where, reach.route(hex)]).toEqual([where, route.path])
          } else {
            expect([where, reach.cost(hex)]).toEqual([where, undefined])
            expect([where, reach.route(hex)]).toEqual([where, undefined])
          }
        }
        expect(reach.cells.length).toBe(reached)
        expect(reach.visited).toBe(reached)
      }
    }
  }
})

test('costs match an independent repeated-relaxation oracle and settle in nondecreasing order', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1})
    const bounds = 4, maxCost = 5
    const domain = hexPartition(grid, [{hex: start, value: true}], bounds)
    for (let seed = 0; seed < 4; seed++) {
      const edgeCost = mixedCost(seed)
      const oracle = new Map<string, number>([[key(start), 0]])
      for (let pass = 1; pass < domain.size; pass++) {
        for (const {hex} of domain.values()) {
          const cost = oracle.get(key(hex))
          if (cost === undefined) continue
          for (const other of grid.neighbours(hex)) {
            const next = key(other)
            if (!domain.has(next) || (!lumpy(other) && next !== key(start))) continue
            const candidate = cost + edgeCost(hex, other)
            if (candidate <= maxCost && candidate < (oracle.get(next) ?? Infinity)) oracle.set(next, candidate)
          }
        }
      }
      const reach = hexReach(grid, start, {maxCost, maxVisited: 1000, maxRange: bounds, allowed: lumpy, edgeCost})
      expect(new Map(reach.cells.map(c => [key(c), c.cost]))).toEqual(oracle)
      expect(reach.cells[0]).toEqual({...start, cost: 0})
      expect(reach.cells.every((c, i) => i === 0 || reach.cells[i - 1].cost <= c.cost)).toBe(true)
      for (const cell of reach.cells) {
        const path = reach.route(cell)!
        expect(path.slice(1).reduce((sum, hex, i) => sum + edgeCost(path[i], hex), 0)).toBe(cell.cost)
        expect(new Set(path.map(key)).size).toBe(path.length)
      }
    }
  }
})

test('unit-cost reach with a fuel limit equals the blocked breadth-first partition', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1, yUp: true})
    const allowed = ({gx, gy}: Hex) => gx !== -2 || gy === -4
    const fuel = 5
    const reach = hexReach(grid, start, {maxCost: fuel, maxVisited: 500, allowed})
    const cells = hexPartition(grid, [{hex: start, value: true}], fuel, allowed)
    expect(reach.status).toBe('complete')
    expect(new Map(reach.cells.map(c => [key(c), c.cost]))).toEqual(new Map([...cells].map(([k, c]) => [k, c.distance])))
  }
})

test('budgets are inclusive, zero budget keeps only the start, and the start is admitted when disallowed', () => {
  const grid = hexLattice({offset: 'odd-q', size: 1})
  const origin = {gx: 0, gy: 0}
  expect(hexReach(grid, origin, {maxCost: 0, maxVisited: 9})).toMatchObject({status: 'complete', visited: 1, cells: [{gx: 0, gy: 0, cost: 0}]})
  const half = () => 0.5
  const exact = hexReach(grid, origin, {maxCost: 1.5, maxVisited: 99, edgeCost: half})
  expect(exact.cells.length).toBe(1 + 6 + 12 + 18)
  expect(Math.max(...exact.cells.map(c => c.cost))).toBe(1.5)
  const blocked = hexReach(grid, origin, {maxCost: 3, maxVisited: 99, allowed: () => false})
  expect(blocked).toMatchObject({status: 'complete', visited: 1})
  expect(blocked.route(origin)).toEqual([origin])
  expect(hexReach(grid, origin, {maxCost: 0, maxVisited: 1, maxRange: 0}).status).toBe('complete')
})

test('zero-cost regions are bounded by the visit cap and report the truncation', () => {
  const grid = hexLattice({offset: 'even-q', size: 1})
  const free = () => 0
  const capped = hexReach(grid, start, {maxCost: 0, maxVisited: 50, edgeCost: free})
  expect(capped.status).toBe('limit')
  expect(capped.visited).toBe(50)
  expect(capped.next).toBe(0)
  expect(capped.cells.length).toBe(50)
  expect(capped.cells.every(c => c.cost === 0)).toBe(true)
  expect(capped.route(capped.cells[49])!.length).toBeGreaterThan(1)
  // Bounded zero-cost regions finish: one disc of radius 3 holds 37 cells.
  const disc = hexReach(grid, start, {maxCost: 0, maxVisited: 50, maxRange: 3, edgeCost: free})
  expect(disc).toMatchObject({status: 'complete', visited: 37})
  expect('next' in disc).toBe(false)
  // Zero edges next to costly ones: the zero pocket is settled before any positive cost.
  const pocket = ({gx, gy}: Hex) => Math.abs(gx) <= 1 && Math.abs(gy) <= 1
  const mixed = hexReach(grid, {gx: 0, gy: 0}, {maxCost: 2, maxVisited: 400, edgeCost: (a, b) => pocket(a) && pocket(b) ? 0 : 1})
  const zeros = mixed.cells.filter(c => c.cost === 0).length
  expect(mixed.cells.slice(0, zeros).every(c => c.cost === 0)).toBe(true)
  expect(zeros).toBeGreaterThan(1)
  expect(mixed.status).toBe('complete')
})

test('a limit result is the exact settled prefix of the complete result and states the next cost', () => {
  for (const offset of layouts) {
    const grid = hexLattice({offset, size: 1})
    const options = {maxCost: 6, maxRange: 6, allowed: lumpy, edgeCost: mixedCost(3)}
    const full = hexReach(grid, start, {...options, maxVisited: 5000})
    expect(full.status).toBe('complete')
    const exactCap = hexReach(grid, start, {...options, maxVisited: full.visited})
    expect(exactCap.status).toBe('complete')
    expect(exactCap.cells).toEqual(full.cells)
    for (const cap of [1, 2, 7, full.visited - 1]) {
      const cut = hexReach(grid, start, {...options, maxVisited: cap})
      expect(cut.status).toBe('limit')
      expect(cut.visited).toBe(cap)
      expect(cut.cells).toEqual(full.cells.slice(0, cap))
      expect(cut.next).toBe(full.cells[cap].cost)
      // Everything strictly cheaper than `next` is already present with its final cost.
      expect(cut.cells.filter(c => c.cost < cut.next!).length).toBe(full.cells.filter(c => c.cost < cut.next!).length)
      // Cells that were only queued, not settled, are not exposed.
      const unsettled = full.cells[cap]
      expect(cut.cost(unsettled)).toBeUndefined()
      expect(cut.route(unsettled)).toBeUndefined()
      expect(cut.route(full.cells[cap - 1])).toEqual(full.route(full.cells[cap - 1]))
    }
  }
})

test('invalid inputs and costs fail explicitly; lookups of unknown or invalid cells return undefined', () => {
  const grid = hexLattice({offset: 'odd-r', size: 1})
  const base = {maxCost: 3, maxVisited: 100}
  for (const maxVisited of [0, -1, 1.5, Infinity, NaN]) expect(() => hexReach(grid, start, {...base, maxVisited})).toThrow(RangeError)
  for (const maxCost of [-1, -0.001, NaN, Infinity, undefined as unknown as number]) expect(() => hexReach(grid, start, {...base, maxCost})).toThrow(RangeError)
  expect(() => hexReach(grid, start, {...base, maxRange: -1})).toThrow(RangeError)
  expect(() => hexReach(grid, start, {...base, maxRange: 1.5})).toThrow(RangeError)
  expect(() => hexReach(grid, {gx: NaN, gy: 0}, base)).toThrow(RangeError)
  expect(() => hexReach(grid, {gx: 0, gy: 2 ** 53}, base)).toThrow(RangeError)
  for (const cost of [-1, -0, NaN, Infinity, Number.MAX_VALUE]) {
    const run = () => hexReach(grid, start, {...base, maxCost: Number.MAX_VALUE, edgeCost: () => cost})
    if (Object.is(cost, -0)) expect(run).not.toThrow()
    else expect(run).toThrow(RangeError)
  }
  // Negative costs are rejected even when the edge leads beyond the budget.
  expect(() => hexReach(grid, start, {...base, edgeCost: (_a, b) => b.gx === start.gx && b.gy === start.gy ? 1 : -0.5})).toThrow(RangeError)
  const reach = hexReach(grid, start, base)
  expect(reach.cost({gx: 99, gy: 99})).toBeUndefined()
  expect(reach.cost({gx: NaN, gy: 1})).toBeUndefined()
  expect(reach.route({gx: 1.5, gy: 0})).toBeUndefined()
})

test('results are detached copies and hexRoute ignores a budget it does not declare', () => {
  const grid = hexLattice({offset: 'odd-q', size: 1})
  const reach = hexReach(grid, start, {maxCost: 2, maxVisited: 100})
  const target = reach.cells.at(-1)!
  const first = reach.route(target)!
  first[0].gx = 999
  first.pop()
  expect(reach.route(target)![0]).toEqual(start)
  expect(reach.route(target)!.at(-1)).toEqual({gx: target.gx, gy: target.gy})
  const startArg = {gx: start.gx, gy: start.gy}
  reach.cells[0].gx = 7
  expect(startArg).toEqual(start)
  const goal = {gx: 3, gy: 3}
  const plain = hexRoute(grid, start, goal, {maxVisited: 500})
  const extra = hexRoute(grid, start, goal, {maxVisited: 500, maxCost: 0} as unknown as Parameters<typeof hexRoute>[3])
  expect(extra).toEqual(plain)
})

test('hexReach tree-shakes away from routing-only and lattice-only bundles', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'orbcraft-hex-reach-')), entry = join(temp, 'probe.ts')
  const source = fileURLToPath(new URL('../../src/content/hex.ts', import.meta.url)).replaceAll('\\', '/')
  async function bundle(names: string) {
    writeFileSync(entry, `export {${names}} from ${JSON.stringify(source)}`)
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'esm',
      minify: {syntax: true, whitespace: true, identifiers: false}})
    if (!result.success) throw new AggregateError(result.logs, 'hex bundle failed')
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  }
  try {
    const marker = 'Expected a finite nonnegative hex reach cost budget'
    expect(await bundle('hexLattice')).not.toContain(marker)
    expect(await bundle('hexLattice, hexRoute')).not.toContain(marker)
    const reach = await bundle('hexLattice, hexReach')
    expect(reach).toContain(marker)
    expect(reach).toContain('Hex route cost overflow')
    expect(reach).not.toContain('WebAssembly')
  } finally {
    rmSync(temp, {recursive: true, force: true})
  }
})

test('multi-target workload: one reach replaces a search per target (timings are reported, not asserted)', () => {
  const radius = Number(process.env.HEX_REACH_BENCH_RADIUS ?? 18)
  const grid = hexLattice({offset: 'odd-q', size: 1})
  const origin = {gx: 0, gy: 0}
  const walls = ({gx, gy}: Hex) => gx % 5 !== 0 || gy % 6 === 0
  const edgeCost = (_from: Hex, to: Hex) => 1 + Math.abs((to.gx * 13 + to.gy * 17) % 11) / 4
  const options = {maxRange: radius, allowed: walls, edgeCost}
  const targets = [...hexPartition(grid, [{hex: origin, value: true}], radius, walls).values()].map(c => c.hex)
  const maxCost = 40, maxVisited = 1_000_000
  const median = (run: () => unknown) => {
    run()
    const times = Array.from({length: 5}, () => { const t = performance.now(); run(); return performance.now() - t }).sort((a, b) => a - b)
    return times[2]
  }
  const reach = hexReach(grid, origin, {...options, maxCost, maxVisited})
  const reachMs = median(() => hexReach(grid, origin, {...options, maxCost, maxVisited}))
  let routes: ReturnType<typeof hexRoute>[] = []
  const routeMs = median(() => { routes = targets.map(goal => hexRoute(grid, origin, goal, {...options, maxVisited})) })
  let agreed = 0
  targets.forEach((goal, i) => {
    const route = routes[i]
    if (route.status === 'found' && route.cost <= maxCost) {
      expect(reach.cost(goal)).toBe(route.cost)
      expect(reach.route(goal)).toEqual(route.path)
      agreed++
    } else expect(reach.cost(goal)).toBeUndefined()
  })
  expect(agreed).toBe(reach.cells.filter(c => targets.some(t => t.gx === c.gx && t.gy === c.gy)).length)
  const wide = hexReach(grid, origin, {...options, maxCost: 1e9, maxVisited})
  const wideMs = median(() => hexReach(grid, origin, {...options, maxCost: 1e9, maxVisited}))
  expect(wide.status).toBe('complete')
  const lookupMs = median(() => { for (const goal of targets) reach.route(goal) })
  console.log(`hex reach, radius ${radius}: ${targets.length} targets, ${reach.cells.length} within cost ${maxCost} | `
    + `1 reach ${reachMs.toFixed(2)} ms (+ all routes ${lookupMs.toFixed(2)} ms; uncapped budget: ${wide.cells.length} cells ${wideMs.toFixed(2)} ms) vs ${targets.length} hexRoute calls ${routeMs.toFixed(2)} ms`)
})
