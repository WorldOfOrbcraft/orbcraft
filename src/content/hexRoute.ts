import type {Hex, hexLattice} from './hex'

export interface HexRouteOptions {
  /** Maximum number of cells settled by the search, including both endpoints. */
  maxVisited: number
  /** Optional geometric radius around the start, in lattice steps. */
  maxRange?: number
  /** Whether a cell can be entered. As with hexPartition, the start is admitted. */
  allowed?: (cell: Hex) => boolean
  /** Directed cost per adjacent step. The default is 1. Costs must be finite and nonnegative. */
  edgeCost?: (from: Hex, to: Hex) => number
}

export type HexRouteResult =
  | {status: 'found'; path: Hex[]; cost: number; visited: number}
  | {status: 'unreachable' | 'limit'; visited: number}

export interface HexReachOptions extends Omit<HexRouteOptions, 'maxVisited'> {
  /** Fuel or cost budget, inclusive. Must be finite and nonnegative. */
  maxCost: number
  /** Required finite cap on settled cells. It bounds zero-cost regions, which the cost budget cannot. */
  maxVisited: number
}

/** A settled cell with its exact minimum cost from the start. */
export interface HexReachCell extends Hex { cost: number }

export interface HexReach {
  /** `complete`: every cell reachable within `maxCost` is settled. `limit`: the visit cap stopped
   * the search while a live candidate remained, so `cells` is only the exact settled prefix. */
  status: 'complete' | 'limit'
  visited: number
  /** Present for `limit`: the lowest cost among unsettled live candidates. Every reachable cell cheaper than this is already listed. */
  next?: number
  /** Settled cells in nondecreasing cost order; the start is first. Equal costs follow settle order. */
  cells: HexReachCell[]
  /** Minimum cost to a settled cell, or undefined if it is not settled (unreachable, over budget, or beyond the cap). */
  cost(cell: Hex): number | undefined
  /** Route from the start to a settled cell, identical to `hexRoute` for the same inputs, or undefined. Built on demand. */
  route(cell: Hex): Hex[] | undefined
}

type RouteCell = {hex: Hex; key: string; cost: number; previous?: RouteCell; order: number; done: boolean}
type Walk = {status: 'stopped' | 'limit' | 'exhausted'; visited: number; next?: number; best: Map<string, RouteCell>}
interface WalkOptions {
  maxVisited: number
  maxRange?: number
  maxCost?: number
  allowed?: (cell: Hex) => boolean
  edgeCost?: (from: Hex, to: Hex) => number
  /** A cell already checked against `allowed` by the caller. */
  goalKey?: string
}

const keyOf = ({gx, gy}: Hex) => `${gx},${gy}`
const validCell = ({gx, gy}: Hex) => Number.isSafeInteger(gx) && Number.isSafeInteger(gy)
const before = (a: RouteCell, b: RouteCell) => a.cost < b.cost || a.cost === b.cost && a.order < b.order

/** Minimum-cost route in the allowed part of an offset lattice, via Dijkstra's
 * algorithm. Equal costs follow insertion order and `grid.neighbours` order.
 * `unreachable` means the domain was exhausted or excludes the goal. `limit`
 * means another cell could be settled but the visit budget was exhausted.
 * Callbacks must be stable during the search. Only explored edge costs are checked. */
export function hexRoute(grid: Pick<ReturnType<typeof hexLattice>, 'neighbours' | 'distance'>,
  start: Hex, goal: Hex, options: HexRouteOptions): HexRouteResult {
  const {maxVisited, maxRange, allowed, edgeCost} = options
  checkBounds(maxVisited, maxRange)
  if (!validCell(start) || !validCell(goal)) throw new RangeError('Expected safe-integer hex route endpoints')
  const startHex = {gx: start.gx, gy: start.gy}, goalHex = {gx: goal.gx, gy: goal.gy}
  const startKey = keyOf(startHex), goalKey = keyOf(goalHex)
  if (startKey === goalKey) return {status: 'found', path: [startHex], cost: 0, visited: 1}
  if ((maxRange !== undefined && grid.distance(startHex, goalHex) > maxRange) || (allowed && !allowed(goalHex))) {
    return {status: 'unreachable', visited: 0}
  }
  let goalCell: RouteCell | undefined
  const walk = walkHexes(grid, startHex, startKey, {maxVisited, maxRange, allowed, edgeCost, goalKey}, cell => {
    if (cell.key !== goalKey) return false
    goalCell = cell
    return true
  })
  if (!goalCell) return {status: walk.status === 'limit' ? 'limit' : 'unreachable', visited: walk.visited}
  return {status: 'found', cost: goalCell.cost, path: pathTo(goalCell), visited: walk.visited}
}

/** Single-source cost-bounded reachability: one Dijkstra traversal settles every cell within
 * `maxCost` and records its minimum cost, instead of one search per target. Routes are recovered
 * on demand from the same predecessor links and match `hexRoute` exactly, including ties.
 * The start is admitted even when `allowed` excludes it. Costs equal to `maxCost` are reachable.
 * Zero-cost edges are allowed; `maxVisited` is required because they can make the reachable set
 * unbounded, and `status: 'limit'` reports when that cap truncated the result. Negative, NaN,
 * infinite or overflowing costs on explored edges throw `RangeError`, as in `hexRoute`. */
export function hexReach(grid: Pick<ReturnType<typeof hexLattice>, 'neighbours' | 'distance'>,
  start: Hex, options: HexReachOptions): HexReach {
  const {maxVisited, maxRange, maxCost} = options
  checkBounds(maxVisited, maxRange)
  if (typeof maxCost !== 'number' || !Number.isFinite(maxCost) || maxCost < 0) throw new RangeError('Expected a finite nonnegative hex reach cost budget')
  if (!validCell(start)) throw new RangeError('Expected a safe-integer hex route start')
  const startHex = {gx: start.gx, gy: start.gy}
  const settled: RouteCell[] = []
  const walk = walkHexes(grid, startHex, keyOf(startHex), {maxVisited, maxRange, maxCost, allowed: options.allowed, edgeCost: options.edgeCost}, cell => {
    settled.push(cell)
    return false
  })
  const find = (cell: Hex) => {
    const found = validCell(cell) ? walk.best.get(keyOf(cell)) : undefined
    return found?.done ? found : undefined
  }
  const result: HexReach = {
    status: walk.status === 'limit' ? 'limit' : 'complete',
    visited: walk.visited,
    cells: settled.map(({hex, cost}) => ({gx: hex.gx, gy: hex.gy, cost})),
    cost: cell => find(cell)?.cost,
    route: cell => {
      const found = find(cell)
      return found && pathTo(found).map(({gx, gy}) => ({gx, gy}))
    },
  }
  if (walk.next !== undefined) result.next = walk.next
  return result
}

function checkBounds(maxVisited: number, maxRange: number | undefined) {
  if (!Number.isSafeInteger(maxVisited) || maxVisited < 1) throw new RangeError('Expected a positive hex route visit limit')
  if (maxRange !== undefined && (!Number.isSafeInteger(maxRange) || maxRange < 0)) throw new RangeError('Invalid hex route range')
}

function pathTo(end: RouteCell): Hex[] {
  const path: Hex[] = []
  for (let cell: RouteCell | undefined = end; cell; cell = cell.previous) path.push(cell.hex)
  return path.reverse()
}

/** Shared Dijkstra kernel. `settle` sees cells in final-cost order and returns true to stop. */
function walkHexes(grid: Pick<ReturnType<typeof hexLattice>, 'neighbours' | 'distance'>,
  startHex: Hex, startKey: string, options: WalkOptions, settle: (cell: RouteCell) => boolean): Walk {
  const {maxVisited, maxRange, maxCost, allowed, edgeCost, goalKey} = options
  const first: RouteCell = {hex: startHex, key: startKey, cost: 0, order: 0, done: false}
  const frontier: RouteCell[] = [first]
  const best = new Map<string, RouteCell>([[startKey, first]])
  let visited = 0, order = 0
  while (frontier.length) {
    const current = popRouteCell(frontier)
    if (best.get(current.key) !== current) continue
    if (visited === maxVisited) return {status: 'limit', visited, next: current.cost, best}
    visited++
    current.done = true
    if (settle(current)) return {status: 'stopped', visited, best}
    for (const hex of grid.neighbours(current.hex)) {
      if (!validCell(hex) || (maxRange !== undefined && grid.distance(startHex, hex) > maxRange)) continue
      const key = keyOf(hex)
      if (allowed && key !== startKey && key !== goalKey && !allowed(hex)) continue
      const step = edgeCost ? edgeCost(current.hex, hex) : 1
      if (!Number.isFinite(step) || step < 0) throw new RangeError('Expected a finite nonnegative hex route edge cost')
      const cost = current.cost + step
      if (!Number.isFinite(cost)) throw new RangeError('Hex route cost overflow')
      if (maxCost !== undefined && cost > maxCost) continue
      const prior = best.get(key)
      if (prior && prior.cost <= cost) continue
      const next = {hex, key, cost, order: ++order, previous: current, done: false}
      best.set(key, next)
      pushRouteCell(frontier, next)
    }
  }
  return {status: 'exhausted', visited, best}
}

function pushRouteCell(heap: RouteCell[], cell: RouteCell) {
  let index = heap.length
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2)
    if (!before(cell, heap[parent])) break
    heap[index] = heap[parent]
    index = parent
  }
  heap[index] = cell
}

function popRouteCell(heap: RouteCell[]): RouteCell {
  const first = heap[0], last = heap.pop()!
  if (heap.length) {
    let index = 0
    for (let child = 1; child < heap.length; child = 2 * index + 1) {
      if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++
      if (!before(heap[child], last)) break
      heap[index] = heap[child]
      index = child
    }
    heap[index] = last
  }
  return first
}
