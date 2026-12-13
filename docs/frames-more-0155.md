# 扩展投影的边界

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

增加公式时同时描述有效域与边界。无法可靠估计的区域保留完整绘制路径。

**验收方法**　对照接缝、极点和轮廓附近的点，检查裁剪是否丢失可见内容。

## 相关入口

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · More frames for the view culling (after 0.15.4)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Notes from the `lib-frames-more` line on `/overlays`. It adds frames for d3's three conic maps and
transverse Mercator, lets long lines go in runs and groups on azimuthal maps under clip circles
that are not half the globe (#11), and gives a worker a scheduler for idle preparation (#35). It
also records where #12 stands. Released in 0.15.5 (`docs/integration-contract.md`, "Added in 0.15.5").

## Frames that read their own bounds

0.15.4 knows a map by its formula (`ProjectionFrame.raw`) and reads bounds of a cap off a grid of
that formula, by shape (azimuthal, pseudocylindrical, monotone). A conic map has a formula for every
pair of standard parallels, so no single formula and grid fits it. Transverse Mercator turns the
sphere differently from what `rotate()` reports. Both are handled by a frame that carries:

- `read(projection)`: a `FrameReading` for that projection, or null. A reading has
  - `raw`, the formula the culling checks the projection against with its ten probes, as for any frame;
  - `beyond(frame, west, east, least, most)`, which bounds a cap;
  - `share(frame)`, which gives `shownShare` for the frame.
- an optional `roll`: degrees added to the third rotation angle before probing.

The code of a reading lives in `src/overlays/frames/conic.ts` and `frames/transverse.ts`. It imports
only types, so a bundle carries it only when it imports the frame. `caps.ts` gains only the
dispatch: about 400 B minified for `viewGeometry` (see below).

The frames are exported from `/overlays`: `conicConformalFrame`, `conicEqualAreaFrame`,
`conicEquidistantFrame` and `transverseMercatorFrame`. A site registers them with
`registerProjectionFrame`. They are not in the core registry, because `src/core/**` and
`src/projections/**` were outside this line (see "For the projection side").

### Conic maps: why the box holds over the whole cap

d3 writes all three as x = ρ(φ) sin nλ and y = ρ0 − ρ(φ) cos nλ, with λ and φ the turned
longitude and latitude. The module copies d3-geo 3.1's `conicConformalRaw`, `conicEqualAreaRaw` and
`conicEquidistantRaw` step for step. The test checks them against d3 to the bit.

- **ρ is monotone in φ.**
  - Conformal: ρ = F / tan^n(π/4 + φ/2), with F of the sign of n.
  - Equal-area: ρ = √(C − 2n sin φ) / n.
  - Equidistant: ρ = G − φ.

  So over a cap whose sines of latitude lie in [least, most], ρ lies between ρ(asin least) and
  ρ(asin most). The test checks the fall of ρ on a dense grid for random parallels.
- **nλ stays inside the open half turn.**
  - |n| ≤ 1 for all three: n is sin φ1 (conformal/equidistant with one parallel), the mean of
    two sines (equal-area), or a ratio that the mean value theorem makes the sine of a latitude
    between the parallels.
  - The culling only asks of caps that keep clear of the cut, so |λ| < π.

  Hence |nλ| < π, and over [n·west, n·east] the cosine of nλ never reaches its trough of −1.
- **The box is a product of independent ranges.** The ranges are:
  - ρ between its two ends;
  - sin nλ between its two ends, widened to ±1 where ±π/2 lies inside;
  - cos nλ between its two ends, widened to 1 where 0 lies inside.

  x and y are products of one of each, so their extremes over the cap are among the products of
  the range ends. The box holds the map of every point of the cap.
- As for every frame, everything d3 passes to the clip rectangle for what a cap holds is the map
  of a point of the cap (`ViewFrame`), at any precision. So a cap whose box lies beyond a side
  leaves nothing drawn.
- The reading's formula is moved so that the middle of the turned sphere maps to 0, as the
  culling takes a formula (`centred`: apex at ρ(0)). x is d3's to the bit; y differs from d3's by
  the constant ρ0 − ρ(0), to the last digits.
- Room: 1e-12 relative to |ρ0| + |ρ| at the ends, plus 1e-12 absolute.

The parallels are read from `projection.parallels()`, converted with d3's own radians (π/180), and
cached per pair. The candidate formula must then pass the ten probes like any frame. So a
`parallels()` that lies about the map fails recognition, it does not lead to wrong culling.

### Transverse Mercator

d3 makes it as Mercator with x and y exchanged, on the sphere turned by `rotate()` plus 90° on the
third angle, and it hides that 90° from `rotate()`. The frame says `roll: 90`. `frameOf` probes the
formula on the rolled turn, and when the frame fits, `sphereView` uses that turn for everything:
marks, seam, poles and caps.

- x = ln tan(π/4 + φ/2) rises with the turned latitude.
- y = −λ.

So over a cap, x lies between its values at the least and most latitude, and y between −east and
−west.

### What is recognized, and what is not

The test is `tests/unit/frame-conic.spec.mjs`, "recognition".

- **Known:**
  - any rotation, scale and translate of the four maps;
  - conic maps with any parallels for which d3 makes a cone;
  - transverse Mercator with any rotation.
- **Not known:**
  - `angle()` or `reflectX/Y` on any of them;
  - a `parallels()` that does not describe the formula d3 uses;
  - a `geoProjection` of a conic raw without `parallels`;
  - parallels for which d3 makes another map (n = 0, or below its epsilon: symmetric equal-area
    parallels make the cylindrical equal-area map, which d3 hands to another raw);
  - Mercator with `angle(±90)`, which looks like transverse Mercator on paper but is a different map.

Unknown maps are not culled by a frame, as in 0.15.4.

## Long lines on azimuthal maps without a hemisphere circle (#11)

0.15.4 judged runs of stretches and groups of lines only where a stretch goes on its cap alone:
without a clip circle, or under one of half the globe. Under any other circle, d3 may join the cut
ends of a line along the great circle y = 0 of the turned sphere (its chord). A run whose stretches
are each unseen may still bring that chord into view.

`capChordFree(view, cap)` is true when every point of the cap lies more than 3e-6 rad from that
great circle. With d the absolute dot product of the cap's centre with the circle's pole, it tests
d·cos r − √(1 − d²)·sin r > 3e-6. A run, a whole line or a group now goes at once when its stretches
are unseen and its cap is chord-free (`runGone` in `viewGeometry.ts`). Lines are given runs and
groups from their second view on under such circles too.

The tests are in `tests/unit/view-runs.spec.mjs`:

- Four azimuthal makers with circles that are not half the globe, six views each: second views use
  runs and groups, and d3 draws the same.
- Stereographic `clipAngle(142)`, a line along the turned meridian whose stretches are each unseen
  while d3 draws its chord: still drawn the same, and `capChordFree` is false. A line 60° aside is
  chord-free and returns null on its second view.

## Idle preparation in a worker (#35)

The 0.4–0.55 rule of 0.15.4 (give a line seen the first time to d3 whole, and prepare it in idle
time) needs `requestIdleCallback`, which a worker lacks. Two exports from `/overlays` (through
`viewGeometry`) fill the gap:

- `setViewIdle(scheduler | null)` sets the scheduler in place of the realm's
  `requestIdleCallback`, and null reverts to it. What is queued moves to the new scheduler.
- `sliceIdle(slice = 2, delay = 0)` is a scheduler built on `setTimeout`. It gives each callback a
  period of `slice` ms (2 ms, as a busy frame gives) and asks again for the rest, so a worker's
  messages are answered between periods.

In a worker: `setViewIdle(sliceIdle())`. With no scheduler set and no `requestIdleCallback`,
nothing changes from 0.15.4.

The tests are in `tests/unit/view-idle.spec.mjs`:

- Without a scheduler nothing is queued.
- A host scheduler is used, and wins over `requestIdleCallback`.
- `sliceIdle` periods last at most their slice.
- The 20-seed corpus with `sliceIdle` over a lent `setTimeout` queue draws the same as d3 for every
  geometry (wrong 0, over 1,000 lines prepared).

## #12

Both weakenings already in `tools/weakenings.mjs` since 0.15.4 are caught by unit tests:

- `room` removes caps' ROOM;
- `reach-margin` removes the azimuthal reach beyond the clip circle.

The new readings have their own room weakenings (`conic-room`, `transverse-room`), also caught. #12
can be closed.

## Proof

- **Corpus, thirteen maps of 0.15.4, 20 seeds** (`runCorpus` 650 views a seed with meridians and
  crowds 0.3, lines judged and again with `whole`, `runPolarCorpus` 600 views), 0.15.4 (fb961e9)
  against this branch:
  - The counts are equal: 61,022,715 of 178,975,622 points given, whole 62,373,690, polar rings
    10,587,303 of 16,986,862.
  - wrong 0, differs 0.
- **Corpus, the four new maps, 20 seeds** (130 views a seed, the same mix, random parallels, polar
  60 views with the four as cylinders), with the frames registered:
  - points given: 11,464,982 of 35,185,754 (whole 11,795,255), against 24,223,084 without the frames;
  - rings given: 1,951,878 of 3,448,691, against 2,787,582;
  - wrong 0, polar wrong 0.
- **`tests/unit/frame-conic.spec.mjs`**:
  - the box test compares `beyondFrame` with a dense sampling of each cap (over 8,000 caps, over
    500 with a peak inside);
  - no point of a cap judged beyond is drawn (over 1,500 caps);
  - the room of each reading is tested;
  - `shownShare` is within 0.03 of a 40,000-point sample.
- **Weakenings**: `bun tools/weakenings.mjs`. The script uses `Bun.spawn`; under `node` it stops
  with `Bun is not defined`, as in 0.15.4. All 47 weakenings are caught (the full run caught 46; `transverse-room` was caught after its test moved to a cap where the relative room exceeds the absolute 1e-12, rerun with `conic-room` and `none`), and `none` passes.

  | Weakening | What it removes |
  | --- | --- |
  | conic-centred | the formula of a cone is moved to put the middle of the turned sphere at 0 |
  | reading-dispatch | beyondFrame asks a frame that reads its own bounds |
  | roll-turn | a frame with a roll is tried on the sphere turned by it |
  | roll-marks | the turn of a rolled map is the one d3 applies, for its marks and seam too |
  | conic-parallels | a conic frame reads the parallels of the projection |
  | conic-room | a relative room of 1e-12 on the box of a cone |
  | conic-sin-peak / conic-sin-trough | sin nλ is ±1 where ±π/2 lies inside the box |
  | conic-cos-peak | cos nλ is 1 where the middle meridian lies inside the box |
  | conic-rho-ends | ρ is read at both the least and the most latitude |
  | transverse-room | a relative room of 1e-12 on the box of transverse Mercator |
  | transverse-y | y of transverse Mercator is minus the turned longitude |
  | chord-clearance | a run or group goes as one only 3e-6 rad clear of the chord |
  | chord-runs | runs and groups ask `capChordFree` |
  | idle-host | a scheduler set by the host is used |
  | idle-slice | a period of `sliceIdle` lasts its slice |

## Gain

The coast is Homo's GSHHG overview, simplified at 0.45 px under each projection, on a 390 × 844
canvas at `precision(0)`. Each frame is judged by `viewGeometry` and drawn by d3's `geoPath` into a
context that only counts. The figures are in Node 24 over 7 alternating rounds, and each cell is
the median of the sum over three centres (110° E 35° N, 10° E 48° N, 80° W 15° N), in ms.

The script is `.local/bench/time.mjs`, not committed. 0.15.4 is fb961e9 with the same five core
frames registered; the branch also has the four new frames.

| View | 0.15.4 first / second / steady | branch first / second / steady | points given |
| --- | --- | --- | --- |
| conformal conic 30/60, 1.2 | 2.17 / 2.06 / 2.07 | 2.37 / 2.16 / 2.12 | 23,242 → 23,242 |
| conformal conic 30/60, 3.6 | 6.67 / 6.87 / 6.72 | 13.24 / 5.38 / 4.39 | 70,711 → 34,455 |
| equal-area conic 20/50, 3.6 | 3.64 / 3.56 / 3.79 | 9.21 / 3.63 / 2.84 | 50,462 → 28,112 |
| equidistant conic 20/60, 3.6 | 3.77 / 3.81 / 3.77 | 9.49 / 3.76 / 2.92 | 57,832 → 33,845 |
| transverse Mercator, 1.2 | 2.31 / 2.33 / 2.34 | 2.41 / 2.36 / 2.35 | 18,396 → 18,396 |
| transverse Mercator, 3.6 | 8.80 / 9.11 / 8.73 | 12.88 / 6.18 / 5.38 | 66,174 → 36,025 |
| gnomonic (circle 60°), 1.2 | 9.74 / 3.26 / 3.12 | 9.60 / 2.84 / 2.05 | equal |
| gnomonic (circle 60°), 3.6 | 19.56 / 7.77 / 7.41 | 19.98 / 7.20 / 5.80 | equal |
| stereographic circle 142°, 3.6 | 14.66 / 8.60 / 8.33 | 14.75 / 9.06 / 8.24 | equal |
| azimuthal equidistant circle 150°, 3.6 | 19.45 / 14.10 / 12.00 | 20.13 / 14.19 / 12.15 | equal |

Notes on the table:

- **Steady frames gain** where a view shows little of the sphere: 23–38% on the conic maps at
  3.6, and 38% on transverse Mercator.
- **The first frame of such a view costs about twice as much**, because the culling judges the
  coast in place of handing it to d3 whole. The views show 0.31–0.43 of the sphere, below the
  0.4–0.55 rule of 0.15.4, so this is the same trade 0.15.4 makes on Mercator at 3.6 (first frame
  about 15 ms).
- Node's null context does not stroke, so the d3 side here is cheaper than on a canvas. In a
  browser the first-frame cost is smaller relative to the draw.
- **Whole views (1.2)** cost 0.05–0.2 ms more: the frame is recognized and the share counted, then
  lines go whole. The first version of the conic share took 0.35 ms; it now reads a table of
  ρ and of sin/cos nλ.
- **#11** gains on gnomonic, whose 60° circle hides most of the coast: steady 34% and 22% faster.
  Under wide circles (142°, 150°) nearly every line is seen, and steady frames are within noise.
  Second views cost up to 0.5 ms more, because runs and groups are built there.

## Size

Bun, minified, d3 external, bytes minified / gzip. The base is `tools/perf/entry-sizes.mjs` on the
0.15.4 worktree; with d3 bundled the deltas are within a few bytes.

| Import set | 0.15.4 | branch | Δ |
| --- | ---: | ---: | ---: |
| `/overlays` `viewGeometry` | 34,630 / 13,659 | 35,035 / 13,920 | +405 / +261 |
| `/overlays` `drawRegions` | 30,076 / 12,228 | 30,257 / 12,391 | +181 / +163 |
| `/overlays` `createRegionPainter` | 56,233 / 22,816 | 56,416 / 22,977 | +183 / +161 |
| `/overlays` everything (`export *`) | 90,062 / 35,791 | 94,044 / 37,395 | +3,982 / +1,604 |
| `viewGeometry` + `setViewIdle`, `sliceIdle` | — | 35,295 / 14,014 | +260 / +94 over `viewGeometry` |
| `viewGeometry` + `registerProjectionFrame` | 34,720 / 13,714 | 35,125 / 13,967 | +405 / +253 |
| the same + the three conic frames registered | — | 37,698 / 14,944 | +2,573 / +977 over it |
| the same + transverse Mercator registered | — | 35,717 / 14,235 | +592 / +268 over it |

- `tests/unit/frame-shaking-0155.spec.mjs` bundles `dist/overlays.js` and checks that:
  - `viewGeometry`, `drawRegions`, `createRegionPainter`, and `viewGeometry` with the idle
    schedulers, carry no conic or transverse code;
  - each frame brings only its own code.
- The growth of `viewGeometry` itself is the dispatch to readings, the roll, `capChordFree` and
  the scheduler hooks.

## For the projection side (not changed here)

`src/core/**` and `src/projections/**` were outside this line. To have the maps known without a
site registering the frames:

- `src/core/frames.ts`: widen `ProjectionFrame.shape` to include `'conic' | 'transverse'` and add
  the optional fields `read?(projection: GeoProjection): FrameReading | null` and `roll?: number`.
  The frames now cast through `unknown`, and `caps.ts` reads them as `FrameFamily`.
- The definitions of the conic maps and of transverse Mercator in `src/projections/**` carry
  `frame: conicConformalFrame` (and so on), imported from `../../overlays/frames/conic` and
  `../../overlays/frames/transverse`, or with those modules moved under `src/core/frames/`.
- `docs/integration-contract.md` names the four frames, `setViewIdle` and `sliceIdle` when
  released.

## Found and not fixed

Transverse Mercator under a clip circle with **no** frame registered draws wrong in 0.15.4 (4
geometries in the frameless corpus). The culling takes `rotate()` for the turn of the sphere, but
d3 turns it a quarter more, so the caps and the circle disagree. Registering
`transverseMercatorFrame` fixes it (wrong 0). The unregistered case needs `sphereView` to know the
roll of the map without a frame, a change of `src/core/projection.ts` or of the culling's turn for
every unknown map. It is left for the maintainer.

## State after the merge (next, 588e25c, then lib-frames-core)

The three items left to the maintainer above were done on `lib-frames-core` (`docs/frames-core-0155.md`):

- **Types.** `ProjectionFrame.shape` takes `'conic' | 'transverse'`, and `read?` and `roll?` are fields of it;
  `FrameReading` and `FrameBox` are core types. The frames no longer cast through `unknown`, and `FrameFamily` is gone.
- **For the projection side.** The definitions of `conic-conformal`, `conic-equal-area`, `conic-equidistant` and
  `transverse-mercator` carry their frames, so `createProjection`, `registerProjection` and `register()` of
  `/projections/<id>` register them. To keep the first frame of such a view at 0.15.4's cost, each reading says from
  what share a line seen the first time goes to d3 whole and is prepared in idle time (`FrameReading.first`): 0 on the
  cones, 0.2 on transverse Mercator, measured; 0.4 (`LINES_WHOLE_FIRST`) on every other map. The 13.2 ms first frame of
  the table under "Gain" is now 7.7 ms against 0.15.4's 6.6 where idle time exists.
- **Found and not fixed (transverse Mercator under a clip circle with no frame).** Fixed: the culling knows d3's
  transverse Mercator by its formula on the sphere turned the hidden quarter turn more, with no frame registered, and
  uses that turn. Looking for other maps that turn or clip otherwise than they say found Hammer retroazimuthal, Gilbert,
  the polyhedral maps, Armadillo, Berghaus, Gingery and HEALPix of d3-geo-projection, wrong in 0.15.4 too; they are no
  longer culled. Three others (Ginzburg VI and IX, Van der Grinten IV) remain, see `docs/frames-core-0155.md`.
- **#12 and the weakenings.** `tools/weakenings.mjs` also runs under Node, starting `bun test` from the PATH.
  `define-registers` named `src/core/projection.ts`, where the line had left with the registry split
  (`src/core/projectionRegistry.ts`): under `next` the script stopped there; it names the registry now.
- **`docs/integration-contract.md`** names, since 0.15.5 ("Added in 0.15.5"), the four frames (now also exported from
  `/projections` and from each of the four `/projections/<id>`), `setViewIdle`, `sliceIdle`, `FrameReading.first`,
  and the maps that `sphereView` no longer culls.

</details>
