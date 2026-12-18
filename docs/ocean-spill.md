# Static sea-water connectivity (spill levels)

`src/terrain/spill.ts` computes, for every cell of an elevation grid, the lowest uniform water level at which the cell is under water and joined to the open ocean by cells that are all under water. This is the minimax-path (priority-flood) transform from a set of ocean seeds. Inputs are never written. The module has no DOM, React or dataset dependency. It is not yet re-exported from `./terrain` or `package.json`; wiring it there belongs to the owner of those files.

## Definition

For a seed set Σ and four-connected paths P from Σ to cell c,

    spill(c) = min over P of max over p in P of height(p)        (c included)

so `spill >= height` wherever both are defined. For any level L the cells with `spill <= L` are exactly the cells a flood fill from the seeds over `height <= L` reaches. One pass therefore answers every sea level. Closed depressions that touch no seed get the height of their lowest outlet. The Dead Sea, the Caspian, Qattara and Death Valley stay dry at today's sea level even though their floors are below it.

Grids are row-major, north row first and west column first, sampled at cell centres. Heights and levels are metres on one datum.

| Option | Default | Meaning |
| --- | --- | --- |
| `seeds` | required | Cell indices of known open water. Missing, out-of-range or nodata seeds throw |
| `wrapX` | `true` | Join the first and last column (antimeridian) |
| `crossPoles` | `false` | Join each cell of the first and last row with the cell 180° of longitude away in the same row. Requires an even width |
| `nodata` | none | Height value that marks missing data (NaN is always missing). Missing cells block water |
| `seedComponentMaxM` | none | Every seed must be at or below this height. Cells joined to a seed through terrain at or below it count as seed water (`spill = height`). This equals seeding the whole deep component and changes nothing above this level |

## API

```ts
spillLevelsI16(heights: Int16Array, width, height, options): {spill: Int16Array, reached, nodata, maxLevel}
spillLevels(heights: ArrayLike<number>, width, height, options): {spill: Float64Array, reached, nodata, maxLevel}
seaMaskAtLevel(spill, level): Uint8Array            // 1 where spill <= level
globalCellIndex(lon, lat, width, height): number    // cell-centred global grid, north row first
downsampleSpillI16(heights, spill, width, height, factor): {elevation, spill, width, height}
```

`spillLevelsI16` is exact for whole-metre grids. It uses a bucket queue over the 65 536 Int16 levels in O(n) time. Memory is 4 bytes of queue link and 2 bytes of output per cell, plus the input. Missing cells return `SPILL_NODATA_I16` (-32768). Cells no seed reaches, because missing data isolates them, return `SPILL_UNREACHED_I16` (32767). Valid heights must be below 32767. `spillLevels` accepts any finite numbers through a binary heap (O(n log n)). It returns NaN for missing cells and +Infinity for unreached ones.

`downsampleSpillI16` takes the lower median of each factor × factor block, separately for each plane. Spill dominates height cell by cell, so it also dominates in every order statistic. The overview keeps `spill >= height` without clamping.

## Checks

`tests/unit/spill.spec.ts` compares both solvers with an independent multi-level reference that runs `floodFill` from `coastEstimate` at each distinct height. The comparison covers 40 random grids with and without wrap. The tests also include:

- agreement with `connectedOcean` at every level when the grid does not wrap, since `connectedOcean` itself has no `wrapX`
- an explicit-neighbour reference for pole crossing
- a closed basin behind a sill, a channel across the antimeridian, missing data that isolates cells
- the seed-component rule against seeding the component directly
- downsampling dominance, the invariant that every input stays unchanged

`bun tools/perf/spill.ts [width]` runs a synthetic global value-noise grid. On the development machine (Bun 1.4.4, 2026-12-17), a 4320 × 2160 grid gave these results:

- Int16 bucket queue: 637 ms (14.6 Mcells/s)
- Float heap: 2.83 s
- The two solvers differ in 0 cells
- Flood fill masks at -500, 0 and 800 m have 0 mismatches

## Earth use

The website repository builds Earth's 60-arc-second spill grid from NOAA ETOPO 2022 with this solver (`tools/hydro/build.ts`, documented in its `docs/hydro.md`). On the 21 600 × 10 800 grid with five abyssal anchors, the solve took 18–24 s with a peak RSS of 2.3 GiB, including the Int16 source. That repository's independent full-resolution flood fills at 12 sea levels from -1000 to +120 m found 0 mismatches.

## Limits

Connectivity is four-neighbour. A strait narrower than a cell, or one that only joins cells diagonally, is closed. Examples are the Bosporus on a 60" grid and dikes missing from a DEM. The result is static: no tides, surges, isostasy or ice-sheet change. Water levels are uniform on the grid's vertical datum.
