# Cost-bounded hex reach

`hexReach` answers "which cells can I reach with this fuel, and at what cost?" with one traversal. Import it from the existing `@dajiaohuang/orbcraft/content/hex` entry next to `hexRoute`.

```ts
import {hexLattice, hexReach} from '@dajiaohuang/orbcraft/content/hex'

const grid = hexLattice({offset: 'odd-q', size: 1})
const reach = hexReach(grid, {gx: 0, gy: 0}, {
  maxCost: 12,            // fuel, inclusive
  maxVisited: 10_000,     // required, finite
  maxRange: 20,           // optional geometric radius
  allowed: cell => !walls.has(`${cell.gx},${cell.gy}`),
  edgeCost: (_from, to) => terrain.get(`${to.gx},${to.gy}`) ?? 1,
})

for (const {gx, gy, cost} of reach.cells) paint({gx, gy}, cost)   // every reachable cell
reach.cost({gx: 4, gy: -2})    // number | undefined
reach.route({gx: 4, gy: -2})   // Hex[] from the start, built on demand | undefined
```

## API

- `hexReach(grid, start, options): HexReach`. Options are those of `hexRoute` (`maxRange`, `allowed`, `edgeCost`) plus a required `maxCost`; `maxVisited` is also required.
- `HexReach.status`: `'complete'` or `'limit'`. `visited` counts settled cells.
- `HexReach.cells`: settled cells as `{gx, gy, cost}` in nondecreasing cost order, start first. Entries are detached copies.
- `HexReach.cost(cell)`, `HexReach.route(cell)`: exact minimum cost and route for a *settled* cell; `undefined` for anything else (unreachable, over budget, beyond the cap, unsafe or non-integer coordinates). `route` returns fresh `{gx, gy}` objects each call.
- `HexReach.next` (only for `limit`): lowest cost among unsettled live candidates. Every reachable cell cheaper than `next` is already in `cells`.
- Types `HexReachOptions`, `HexReach`, `HexReachCell` are exported next to the function. `hexRoute`, its options and result types are unchanged.

## Semantics

- One Dijkstra traversal, shared with `hexRoute` (`walkHexes`). `hexRoute` stops when its goal settles; `hexReach` keeps going until the budget is exhausted. A cost equal to `maxCost` is reachable. Costs are summed in the same order as in `hexRoute`, so values are bit-identical.
- Routes and ties match `hexRoute` for the same inputs: equal costs follow lattice neighbour order and queue insertion order, and the tests compare whole paths, not just costs. Pruning over-budget candidates does not change their relative order.
- The start is admitted even when `allowed` rejects it, as in `hexRoute` and `hexPartition`.
- **Zero-cost edges** are legal. They can make the reachable set unbounded on an infinite lattice (a budget never grows), so `maxVisited` is mandatory. When it stops a search that still has a live candidate, `status` is `'limit'`, `next` says where the exact prefix ends, and `cells` holds only settled (final) cells. A search whose live candidates ran out exactly at the cap is `'complete'`. Use `maxRange` or `allowed` to bound zero-cost regions geometrically.
- **Negative, NaN, infinite or overflowing** costs on any explored edge throw `RangeError`, even when the edge leads beyond the budget. Dijkstra is not valid with negative costs, so they are rejected, not clamped. An over-budget candidate that is finite is silently pruned, so overflow is only possible when a sum within a finite budget exceeds the double range.
- `maxVisited` must be a positive safe integer, `maxRange` a nonnegative safe integer, `maxCost` finite and nonnegative, the start a safe-integer cell. Callbacks must be stable during the call.

## Verification

`rtk bun test tests/unit/hex-reach-028.spec.ts` (with `tests/unit/hex-0280.spec.ts` for the unchanged `hexRoute`):

- repeated `hexRoute` against one reach for every cell, four layouts, unit/zero/fractional/directed costs, five budgets, walls, `maxRange` and one ring beyond it: cost and complete path equal;
- an independent repeated-relaxation oracle, the blocked breadth-first partition for unit costs, inclusive budgets, zero budget;
- zero-cost regions: capped (`limit`), geometrically bounded (`complete`), zero pocket inside costly cells;
- `limit` results equal the prefix of the complete result and `next` is the following cost; cap equal to `visited` is `complete`;
- invalid options, costs and coordinates; detached copies; tree-shaking (lattice-only and routing-only bundles do not contain `hexReach`).

Multi-target timing: the last test reports it (`HEX_REACH_BENCH_RADIUS`, default 18; radius 80 takes minutes because of the repeated routes). Windows/Bun 1.4.4, odd-q lattice, walls, weighted costs ≥ 1, median of five after warm-up, all targets compared for equality:

| radius | targets | one `hexReach` | `hexReach` + route for every cell | repeated `hexRoute` |
| --- | --- | --- | --- | --- |
| 18 | 745 | 0.8 ms (budget 40, 832 cells) | +0.23 ms | 154 ms |
| 40 | 3605 | 0.7 ms (budget 40, 959 cells) | +0.67 ms | 4194 ms |

With a budget that covers the whole disc, one reach took 0.68 ms for 861 cells (radius 18) and 3.79 ms for 4073 cells (radius 40). `hexRoute` has no cost cap, so repeated calls also explore beyond the budget for unreachable targets; the comparison is the cost of answering "all targets" with the existing interface, not a claim about a single route. The existing `tools/perf/hex-0280.ts` workload is unchanged (6.25 ms unit, 7.61 ms weighted, same settled counts as before). Timings are machine-dependent and not asserted.
