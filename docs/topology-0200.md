# 分区拓扑验收

[当前指南 · 区域拓扑与离散网格](guides/geometry.md) · [手册](README.md)

对输入检查交叉、洞和共享边，再做合并、简化与编码。每一步保留可比较的副本。

**验收方法**　用外环、洞中岛和一对共边区域回读验证，检查面积差和裂缝。

## 相关入口

[`./content/repair`](guides/geometry.md#content-repair) · [`./content/union`](guides/geometry.md#content-union) · [`./content/levels`](guides/geometry.md#content-levels)

<details>
<summary>历史资料 · lib-topology-0200: topology and partition correctness</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Branch `lib-topology-0200` from `next` (e1c9717). Tests: `tests/unit/topology-0200.spec.mjs` (15). Site comparisons
and benchmarks: `bun tools/perf/topology-0200.mjs` (reads the sites' built region files, writes nothing).

| Need | Change | Evidence |
| --- | --- | --- |
| #161 arcs depend on ring starts | `buildRegionTopology` and `encodeRegionLayers` default `ringStarts: false`: arcs break only at junctions. `ringStarts: true` is the old behaviour (exact ring starts on decode). | Site files, every ring turned to another start (default / `ringStarts: true`), arcs: toril 259 / 259 vs 284 / 380; megacity 69 / 69 vs 69 / 100; continent 105 / 105 vs 116 / 166; lands-between 115 / 115 vs 121 / 170; lovecraft 4,913 / 4,913 vs 5,785 / 6,599 |
| #166 a fixed block takes ground of an earlier mask | A block owns only ground its own mask owns (the first mask that holds a face owns it; then that mask's blocks; then its cells). | A sea block drawn as the whole extent (land mask first) leaves both land seeds their 36 units², the sea 64; same rings as lands-between's `[{add: extent}, {subtract: land}]` |
| #155 roundingGuard per layer, no baseline | `roundingGuardWith({parents: 'topology' (default) \| 'layer', baseline})`: a `parent` problem about a region of another layer of the topology is dropped; `baseline: true` checks the exact source (every level) first and counts only problems it does not have (same layer, level, kind, regions). | lovecraft New England (1,676 regions, 3 layers, 4 levels), 5 digits, no repair: per layer 8,354 problems (8,350 parent, 3 overlap, 1 self-intersection) as the site reported; across layers 4 (the Census source's own); with baseline it passes |
| #175 typed guard error | `EncodingCheckError` (a `RangeError`) and `isEncodingCheckError` from `/content`: `found: {problem, layer, level}[]`, `problems` (the old property), `digits`, `repaired`. | Tests: `instanceof RangeError`, layers and levels of each problem |
| #181 hydrology lake holes | `extractLakes` outlines go through `nestRings` (smallest ring round a hole, any depth); on a wrapping grid a hole is moved by ±360° into its outline's unwrapped longitudes first. | A lake round an island at 177° E: before, the hole lay a turn west of its outline (outside the polygon in the plane); now inside. Lakes without holes are written as before. |
| #172 ring hugging a pole | `SplitOptions.poleSnap` (degrees, default 0) and `onPoleSnap`: of two rings round the pole axis, one wholly within `poleSnap` of a pole is that pole; the land reaches -90° along a seam. `splitLayerAtAntimeridian` adds the region id. | world-atlas-style Antarctica (rim at -89.999°): lowest latitude -89.999 off, -90 with `poleSnap: 1e-2`, one report |
| #165 topologyBounds | `topologyBounds(topology, layers?)` from `/content`: `{bounds, layers: box[][]}`, each arc's box once, from exterior arcs. | Same boxes as `topologyToLayers` + `regionBounds` on all five sites; median of 9: toril 0.12 vs 0.63 ms, megacity 0.02 vs 0.14, continent 0.07 vs 0.42, lands-between 0.03 vs 0.17, lovecraft 0.44 vs 2.44 (4.9–6.0×) |
| #164 maxSegment optional | `transformRegionLayer(layer, transform, options?)`: no `maxSegment` = no densification (as `Infinity`). | Test: equal to `maxSegment: Infinity` |
| #180 types from the main entry | `/content` re-exports, type-only, the types of `/content/seeds`, `/content/seed-distance`, `/content/antimeridian` (`SplitOptions` as `AntimeridianSplitOptions`, `split.ts` has its own), `/content/transform`, `/content/repair`, `/content/union`, and `EncodingCheck`, `EncodingProblem`. | `bun run check`; no bytes (types) |

## What changes for existing callers (#161)

- Bytes: a topology built or encoded with the default has fewer arcs and is smaller whenever a ring started where no
  junction is (toril −336 B as shipped, −1,662 B with turned rings; lovecraft −12.3 KB). Files already written decode
  as before; nothing in the format changed.
- Decoded rings are the same rings with the same vertices, order and direction, but may start at another vertex (a
  junction). Code that compares decoded geometry to its source point for point should pass `ringStarts: true`.
- The arc *set* no longer depends on ring starts. Byte length can still differ by a few bytes between two starts when a
  closed loop without junctions (an island) is involved: such a loop starts at its first-seen vertex (continent 40,112
  vs 40,110 B; lands-between 20,541 vs 19,757 B because more of its rings are free loops).
- Simplification: a degree-2 corner (a map extent's corner) is no longer an arc end unless a ring starts there, so a
  coarse level may cut it within its tolerance, as it always could for corners that were not ring starts. The #104
  test (`geometry-0170`) now bounds a coarse level's area by tolerance × perimeter; the full level stays exact. Sites
  that want corners kept at every level pass `ringStarts: true` or lock them in refinement.
- Library tests that check exact round trips of the format (`content-0140`, `region-encoding`, the 0.15.9 byte hashes
  of `region-encoding-inputs`) now ask for `ringStarts: true`; the hashes are unchanged.

## Extension points

- The guard's `check` (any check, any problem type), `parents` and `baseline`; a third party's `EncodingCheck` throws
  `EncodingCheckError` to be read by the same code. Baseline keys use `kind`/`region`/`other` for `TopologyProblem`s
  and JSON otherwise.
- `onPoleSnap` reports every snap; `poleSnap` is a plain tolerance.

## Sizes (`tools/perf/entry-sizes.mjs`, minified bytes before → after)

Only probes that import a changed function moved: `/content` (export *) 157,807 → 158,992; `encodeRegionLayers,
decodeRegionLayers` 13,645 → 13,673; `seedPartition` 19,917 → 19,931; `splitAtAntimeridian` 4,137 → 4,564;
`roundingGuard` 38,168 → 39,108; `transform` 1,185 → 1,212; `/simulation` 75,308 → 77,084 (`nestRings` from
`/content/union`). New probes: `topologyBounds` 793, `isEncodingCheckError` 353, `analyzeDrainage` 10,963. Every other
probe is byte-identical.

## Not done

- weakenings and frame-corpus: not run; this line did not touch view filtering, `drawRegions`, `featurePaths` or
  projection recognition.
- No shaking spec for the new symbols (entry-sizes shows other importers unchanged); no hydrology timing benchmark
  (one nesting call per lake with holes). The coordinator asked to stop extra benchmarks this round.
- #164's second half (a year's slots from a day calendar) is outside this line's files.
- A corner-keeping option for simplification (see above) is left to the simplify owner.

## Site code that can go

- toril-atlas `scripts/build-map.ts`: the lowest-left ring reordering (`fromLowestLeft`, `startLowestLeft`), and
  `maxSegment: Infinity` in `transformRegionLayer`.
- megacity-atlas: `ringStarts: false` in `scripts/build-map.ts`; in `MapPage.tsx` `topologyToLayers` + `regionBounds`
  for camera bounds → `topologyBounds`.
- lands-between-atlas: the `[{add: extent}, {subtract: land}]` sea block can be the extent.
- lovecraft-atlas: can use `roundingGuard` (with `baseline: true` for the Census source's own 4 problems) instead of
  the plain encoding plus `--check`.
- scp-atlas: the `RangeError` cast for `problems` → `isEncodingCheckError`; Antarctica with `poleSnap`.
- paradox-atlas: `PartitionShape` from `@dajiaohuang/orbcraft/content`.

</details>
