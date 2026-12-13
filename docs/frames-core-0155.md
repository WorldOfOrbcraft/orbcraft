# 内置投影的边界

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

核心公式可直接构造。改变视口尺寸后重新计算拟合缩放与投影范围。

**验收方法**　分别检查宽屏、竖屏和偏心相机，确保裁剪没有依赖固定画布比例。

## 相关入口

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Frames in the core (0.15.5)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Notes from the `lib-frames-core` line, which finishes what `docs/frames-more-0155.md` left to the maintainer. Released
in 0.15.5: `docs/integration-contract.md`, "Added in 0.15.5".

## 1. Types

`ProjectionFrame` (`src/core/frames.ts`) now says what the four frames of frames-more are:

- `shape` takes `'conic' | 'transverse'` besides `'azimuthal' | 'pseudocylindrical' | 'monotone'`;
- `read?(projection)`: the `FrameReading` of the frame for a projection, or null;
- `roll?`: degrees by which the map turns the sphere about its middle beyond the third angle `rotate()` reports.

`FrameReading` and the rectangle it is given (`FrameBox`: `left`, `right`, `top`, `bottom`) are core types now. `caps.ts`
re-exports `FrameReading` as a type. The frames no longer cast through `unknown`, and `caps.ts` no longer reads them as a
private `FrameFamily`. `FrameReading` gains an optional `first` (see 3). `/projections` exports the types
`FrameReading` and `FrameBox`.

## 2. Maps that turn or clip otherwise than they say, with no frame registered

frames-more found transverse Mercator under a clip circle drawn wrong when its frame was not registered. The cause:
d3 makes it on the sphere turned by `rotate()` plus 90° on the third angle and reports `rotate()` without the 90°. The
culling took `rotate()` for the turn, so the poles it measures polygons against, the start of the clip circle and the
chords of the circle were a quarter turn off.

### Which d3 maps do so

All 91 makers of d3-geo 3.1.2 and d3-geo-projection 4.0.0 were run with no frame registered, against d3 command by
command (`.local/scan.mjs`, not committed: random rotations with a third angle, scales, clip circles on half the views,
rings and lines, each judged twice). 0.15.4 (fb961e9) at 250 views each draws wrong for eleven:

| Map | What it does | 0.15.4 | branch |
| --- | --- | --- | --- |
| d3-geo `geoTransverseMercator` | turns 90° more about the middle than `rotate()` says | wrong (polar corpus: 39 in 20 seeds) | culled on the turn d3 applies, wrong 0 |
| `geoHammerRetroazimuthal` | `rotate()` reports the second angle plus its parallel | wrong under circles | no view where the circle can be told; wrong 0 |
| `geoGilbert` | `rotate()` is that of an inner equirectangular map; its own call ignores it | wrong under circles | no view; wrong 0 |
| `geoPolyhedralButterfly`, `…Collignon`, `…Waterman` | faces cut apart, a stream of its own, `clipAngle()` 0 | wrong | no view; wrong 0 |
| `geoArmadillo`, `geoBerghaus`, `geoGingery`, `geoHealpix` | cut otherwise, a stream of their own | wrong | no view; wrong 0 |
| `geoGinzburg6`, `geoGinzburg9`, `geoVanDerGrinten4` | see "Found and not fixed" | 2–4 wrong | the same |

No other map of either library turns the sphere otherwise than `rotate()` says.

### What the culling does now (`sphereView`, `src/overlays/caps.ts`)

- **A stream of its own.** d3 keeps the stream it made for a sink and gives the same one for the same sink. A projection
  that makes a new stream each time (the polyhedral, interrupted and Gilbert maps, Armadillo, Berghaus, Gingery,
  HEALPix) clips in a way of its own and gets no view (null: everything goes to d3).
- **Transverse Mercator without its frame.** When no registered frame fits, the projection is probed with d3's
  transverse Mercator formula on the sphere turned 90° more (the ten probes of `frameOf`, `fitsFormula`). When it fits,
  the culling takes that turn for the marks, the seam, the circle's start and chords, with no frame (`frame` stays null,
  so no formula bounds are used).
- **A clip circle about another point** (`circleHolds`). Under a clip circle, d3 itself is asked of a few points
  through the projection's stream: the middle of the circle, points a ten-thousandth of a radian inside and outside it
  at sixteen bearings, and the points under 25 places of the rectangle. A point whose pixel lies inside the rectangle
  has to be drawn exactly when it lies inside the circle the culling assumes, and a drawn point has to be drawn where
  `projection(point)` puts it. Otherwise there is no view. This is a check, not a proof: where the rectangle shows no
  place that tells the two circles apart it passes; Hammer retroazimuthal under circles of 95°–175° passes it on some
  views and draws the same there (600 views, wrong 0).

### Proof

- The 20-seed corpus on this branch, all maps (`runCorpus` 650 views a seed with meridians and crowds 0.3, again with
  `whole`; Winkel tripel 100; the conic maps and transverse Mercator 130, under clip circles now and then;
  `runPolarCorpus` 600; the four as cylinders under clip circles 60), with the frames registered and again with
  none (`FRAMELESS=1`): wrong 0 and differs 0 in all twelve runs. Points given on the thirteen maps: 60,838,994 of
  178,555,598 framed, 103,921,566 frameless; on the four maps 11,735,695 of 35,927,542 framed, 21,549,853 frameless.
  The script is `.local/corpus20.mjs`, not committed.
- Polar corpus, transverse Mercator only, clip circles on every view, a third of the rings on meridians and through the
  poles of the turned sphere (`runPolarCorpus` 60 views × 20 seeds, sharpness and meridians 0.3), no frame registered:
  0.15.4 wrong 39, branch wrong 0. With the frame registered: wrong 0 both.
- All 91 makers, 250 views each, no frame: 0.15.4 wrong in eleven, the branch in three (the same three, the same counts).
- `tests/unit/frame-core-0155.spec.mjs`:
  - without its frame, transverse Mercator has the marks and the circle turn of the framed view, on three views;
  - the polar corpus above, 4 seeds, wrong 0;
  - Hammer retroazimuthal under eight circles: no view up to 100°, d3 draws the same under all;
  - an orthographic map whose own call is turned from what its stream draws gets no view;
  - Gilbert, Waterman and Berghaus make a stream each time, get no view, and draw the same; d3's own maps do not.

## 3. Definitions carry the four frames, and the first sight of a line

`/projections/conic-conformal`, `conic-equal-area`, `conic-equidistant` and `transverse-mercator` now carry
`frame` (the frames of `/overlays`, re-exported from each entry and from `/projections`). `registerProjection`,
`register()` and `createProjection` register them, so a site that makes these maps through orbcraft has them culled by
their formula without registering anything.

frames-more measured that the frames make the first frame of a view about twice as slow (13.2 against 6.7 ms) where a
view shows 0.31–0.43 of the sphere, because the culling judges the coast where 0.15.4 handed it to d3 whole. Hanging
the frames on the definitions would have done that to every site drawing these maps. So the threshold of 0.15.4's rule
(a line seen the first time goes to d3 whole and is prepared in idle time, from `LINES_WHOLE_FIRST` = 0.4 of the
sphere) was measured for these maps, and a reading now carries its own (`FrameReading.first`).

### Where judging the first time stops costing more than drawing whole

`.local/bench/time.mjs` (not committed): Homo's GSHHG overview simplified at 0.45 px, 390 × 844, `precision(0)`, three
centres, d3's path into a context that only counts. With no idle callback, so that the branch judges every first view
while 0.15.4 (no frame for these maps) gives them whole. Bun, 7 alternating rounds, median of the sum over the three
centres, first frame in ms:

| Map | share 0.31–0.43 | 0.23–0.29 | 0.16–0.21 | 0.10–0.14 | 0.07–0.09 | 0.05–0.07 | 0.04–0.05 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| conformal conic 30/60, 0.15.4 → judged | 5.12 → 7.29 | 6.50 → 8.43 | 7.88 → 9.23 | 9.84 → 10.54 | 11.61 → 11.26 | 12.55 → 11.49 | 12.44 → 12.24 |
| equal-area conic 20/50 | 2.87 → 4.98 | 3.63 → 5.81 | 4.65 → 6.86 | 6.40 → 8.24 | 7.85 → 9.80 | 8.27 → 10.23 | 8.87 → 11.62 |
| equidistant conic 20/60 | 3.03 → 5.47 | 3.86 → 6.47 | 5.30 → 8.04 | 6.55 → 9.03 | 7.69 → 10.01 | 8.84 → 11.72 | 8.60 → 10.64 |
| transverse Mercator | 6.91 → 7.72 | 8.36 → 8.75 | 10.22 → 10.12 | 13.13 → 10.03 | 15.50 → 11.50 | 17.10 → 12.17 | 17.28 → 11.66 |

- On the cones, d3 draws a point about as cheaply as on Mercator, and judging the first time costs more than drawing
  whole at every share measured (conformal conic is level from about 0.08 down). Their readings say `first: 0`.
- On transverse Mercator judging is cheaper below about 0.2 of the sphere. Its reading says `first: 0.2`.
- Every other map keeps `LINES_WHOLE_FIRST` = 0.4.

As in 0.15.4 the rule needs an idle callback (`requestIdleCallback`, or `setViewIdle(sliceIdle())` in a worker);
without one every view judges, as 0.15.4 does on its known maps.

### Before and after

Every row: 0.15.4 (fb961e9, these maps unknown to it) against the branch (frames as the definitions register them),
first / second / steady frame in ms, the median of the sum over three centres over 7 alternating rounds, and the points
given to d3 on the steady frames. With a `requestIdleCallback` lent on `setTimeout` (10 ms periods) and a pause of
150 ms after the first frame, as a page has:

| View (share) | 0.15.4 | branch | points given |
| --- | --- | --- | --- |
| conformal conic 30/60, 1.2 (0.85) | 2.09 / 6.11 / 3.22 | 2.55 / 7.20 / 3.22 | 23,242 → 23,242 |
| conformal conic 30/60, 3.6 (0.31) | 6.60 / 14.69 / 7.28 | 7.71 / 16.99 / 5.36 | 70,711 → 34,455 |
| conformal conic 30/60, 5.5 (0.17) | 9.71 / 28.29 / 10.33 | 11.24 / 20.48 / 5.48 | 103,723 → 35,121 |
| conformal conic 30/60, 8.5 (0.08) | 13.03 / 32.45 / 15.24 | 12.12 / 14.41 / 4.91 | 146,037 → 27,010 |
| conformal conic 30/60, 12 (0.04) | 15.03 / 29.98 / 15.78 | 12.40 / 10.33 / 4.00 | 155,826 → 17,469 |
| equal-area conic 20/50, 1.2 (0.98) | 1.48 / 4.37 / 1.41 | 1.25 / 5.05 / 1.52 | 12,785 → 12,785 |
| equal-area conic 20/50, 3.6 (0.32) | 4.54 / 13.07 / 5.04 | 4.57 / 8.80 / 3.32 | 50,462 → 28,112 |
| equal-area conic 20/50, 5.5 (0.18) | 6.63 / 16.54 / 7.02 | 6.87 / 12.94 / 3.78 | 82,298 → 28,093 |
| equal-area conic 20/50, 8.5 (0.09) | 10.26 / 21.20 / 11.85 | 7.90 / 11.77 / 3.71 | 128,985 → 24,709 |
| equal-area conic 20/50, 12 (0.05) | 12.90 / 25.92 / 13.88 | 8.99 / 5.65 / 2.55 | 149,281 → 17,636 |
| equidistant conic 20/60, 1.2 (0.95) | 1.30 / 4.68 / 1.47 | 1.48 / 5.36 / 1.47 | 14,755 → 14,755 |
| equidistant conic 20/60, 3.6 (0.34) | 4.42 / 14.24 / 4.90 | 5.15 / 11.75 / 3.89 | 57,832 → 33,845 |
| equidistant conic 20/60, 5.5 (0.18) | 6.95 / 15.74 / 7.47 | 7.26 / 12.86 / 4.38 | 92,393 → 34,815 |
| equidistant conic 20/60, 8.5 (0.09) | 11.33 / 22.56 / 11.82 | 8.04 / 8.20 / 3.25 | 142,287 → 26,191 |
| equidistant conic 20/60, 12 (0.05) | 11.89 / 29.50 / 12.05 | 8.84 / 6.80 / 2.56 | 155,603 → 18,322 |
| transverse Mercator, 1.2 (1.00) | 2.42 / 8.65 / 3.23 | 2.67 / 11.90 / 3.83 | 18,396 → 18,396 |
| transverse Mercator, 3.6 (0.43) | 8.63 / 20.21 / 8.89 | 9.06 / 14.97 / 4.55 | 66,174 → 36,025 |
| transverse Mercator, 5.5 (0.21) | 12.62 / 27.61 / 13.25 | 11.80 / 13.13 / 5.92 | 101,681 → 38,862 |
| transverse Mercator, 8.5 (0.09) | 17.63 / 41.40 / 18.48 | 12.16 / 11.08 / 4.37 | 146,772 → 28,292 |
| transverse Mercator, 12 (0.05) | 26.21 / 40.61 / 19.60 | 13.09 / 13.74 / 3.83 | 155,879 → 17,461 |

- First frames: within 0.25–1.5 ms of 0.15.4 where a view shows a fifth of the sphere or more (frames-more measured
  13.2 against 6.7 ms at conformal 3.6, now 7.7 against 6.6), and faster below a tenth, where 0.15.4 hands d3 the
  whole coast. The 0.2–1.5 ms is the recognition of the frame and the share, three views summed; rounds of one version
  differ by about 1 ms.
- Steady frames: 26–80% faster from 3.6 on; level at 1.2, where the lines go whole.
- Second frames after the pause are noisy in Bun for both (the first frame after a timer wait runs slow); the branch's
  are lower from 3.6 on.

With no idle callback (Node, Bun, a worker without `setViewIdle`), the branch judges the first view, as 0.15.4 does on
its known maps:

| View | 0.15.4 | branch |
| --- | --- | --- |
| conformal conic 30/60, 3.6 / 5.5 / 8.5 / 12 | 5.11, 7.56, 12.66, 11.90 / steady 5.02, 7.64, 11.04, 12.06 | 7.17, 9.49, 11.83, 11.48 / steady 3.43, 3.70, 3.35, 2.48 |
| equal-area conic 20/50, same | 2.82, 4.51, 7.30, 8.86 / 2.75, 4.54, 7.29, 8.66 | 5.80, 6.79, 10.13, 10.26 / 2.18, 2.25, 2.29, 1.85 |
| equidistant conic 20/60, same | 2.92, 4.75, 7.88, 8.51 / 2.93, 4.80, 7.64, 8.47 | 5.44, 7.33, 10.35, 10.79 / 2.29, 2.47, 2.23, 1.81 |
| transverse Mercator, same | 6.85, 10.19, 15.62, 16.40 / 6.67, 10.42, 15.66, 16.57 | 7.82, 9.94, 11.83, 11.22 / 4.13, 4.33, 3.43, 2.21 |

A worker that draws these maps should call `setViewIdle(sliceIdle())` to have the first frames of the first table.

### Why the frames are hung on the definitions

With idle time (a page), the first frame is no slower than 0.15.4 beyond the noise and the steady frames are faster.
Without it, the first frame of a cone costs 1.5–3 ms more, as on Mercator and Equal Earth since 0.15.1, and the frames
after it cost a third to a fifth. That is the trade 0.15.4 makes on its own maps, so the frames are hung on.

## Size

Bun, minified, d3 external, bytes minified / gzip (`.local/sizes.mjs`, not committed, on each checkout's built `dist`).
0.15.4 is fb961e9 (the numbers of `docs/entry-sizes.md`' probes where they overlap), next is 588e25c.

| Import | 0.15.4 | next | branch | Δ over next |
| --- | ---: | ---: | ---: | ---: |
| `/overlays` `viewGeometry` | 34,630 / 13,659 | 35,035 / 13,920 | 36,664 / 14,469 | +1,629 / +549 |
| `/overlays` `drawRegions` | 30,076 / 12,228 | 30,257 / 12,391 | 31,859 / 12,951 | +1,602 / +560 |
| `/overlays` `createRegionPainter` | 56,233 / 22,816 | 56,416 / 22,977 | 58,020 / 23,523 | +1,604 / +546 |
| `/overlays` (`export *`) | 90,062 / 35,791 | 94,044 / 37,394 | 95,693 / 37,931 | +1,649 / +537 |
| `/projections` (`export *`) | 28,410 / 7,787 | 31,584 / 8,403 | 34,974 / 9,721 | +3,390 / +1,318 |
| `/projections` `registerExtendedProjections` | 17,561 / 5,322 | 16,262 / 4,932 | 19,536 / 6,294 | +3,274 / +1,362 |
| `/projections/conic-conformal` `register` | 2,109 / 1,050 | 826 / 555 | 3,396 / 1,683 | +2,570 / +1,128 |
| `/projections/conic-equal-area` `register` | 2,091 / 1,045 | 808 / 547 | 3,378 / 1,678 | +2,570 / +1,131 |
| `/projections/conic-equidistant` `register` | 2,084 / 1,014 | 801 / 520 | 3,371 / 1,642 | +2,570 / +1,122 |
| `/projections/transverse-mercator` `register` | 2,100 / 1,004 | 817 / 516 | 1,437 / 838 | +620 / +322 |
| `/projections/stereographic` `register` | 2,442 / 1,203 | 1,179 / 719 | 1,179 / 719 | 0 |
| `/projections/mollweide` `register` | 2,354 / 1,169 | 1,071 / 669 | 1,071 / 669 | 0 |
| `.` `createProjection` | 3,133 / 1,470 | 3,173 / 1,490 | 3,173 / 1,490 | 0 |

- **The culling (+1.6 kB / +0.55 kB gzip on every import that judges views):** the stream check, `fitsFormula` and the
  transverse formula, and `circleHolds`, most of it. It is the fix of 2 for every site, not a feature to opt into; it
  brings no frame code (`tests/unit/frame-shaking-0155.spec.mjs` still holds: `viewGeometry`, `drawRegions` and
  `createRegionPainter` carry no conic or transverse code).
- **The four `/projections/<id>`** now carry their frames: the cone code (+2.6 kB / +1.1 kB) for each conic entry, the
  transverse reading (+0.6 kB / +0.3 kB). An entry of another map is unchanged (stereographic, Mollweide). A site that
  imports only `createProjection` carries nothing more.
- `tests/unit/zoom-names-0155.spec.mjs` allowed `/projections/conic-conformal` `register` 650 B gzip; it now allows
  1,800 (1,683 measured).

## Weakenings

`tools/weakenings.mjs` runs under Node too now: it starts `bun test` from the PATH (`child_process.spawn`) and says so
when Bun is missing. New weakenings, each caught (`node tools/weakenings.mjs`, 57 weakenings, 57 caught, and without a weakening the tests pass; `define-registers` now names `src/core/projectionRegistry.ts`, where its line has lived since the registry split, so under `next` the script stopped there):

| Weakening | What it removes |
| --- | --- |
| unframed-roll | transverse Mercator without its frame is culled on the turn d3 applies |
| circle-holds | a map that clips to another circle than its rotation says is not culled |
| circle-inside | a point inside the rectangle is drawn exactly when it lies inside the circle |
| circle-where | a point d3 draws is drawn where the projection puts it |
| own-stream | a projection that makes a stream of its own each time is not culled |
| conic-definition | the conformal conic definition carries its frame |
| transverse-definition | the transverse Mercator definition carries its frame |
| reading-first | a frame that reads its own bounds says from what share a line goes whole first |
| conic-first | a line on a cone goes whole before it is prepared at any share |
| transverse-first | a line on transverse Mercator goes whole before it is prepared from a fifth of the sphere |

`roll-marks` now leaves an empty block in place of the line it removes, since an `else` follows it.

## Found and not fixed

- `geoGinzburg6`, `geoGinzburg9` and `geoVanDerGrinten4` of d3-geo-projection, with no frame, draw wrong in 2–4 of
  250 views, in 0.15.4 as on this branch. The views are recognised and the rectangle's cap leaves out a line that d3
  draws inside the rectangle, whose point inverts back to itself: most likely the formula folds over beyond the clip
  circle, so that the rectangle's border carried back to the sphere does not bound what it shows. None of these maps is
  in the catalogue. A fix would check that the border carried back lies inside the clip circle.
- The layering: the four definitions import their frames from `src/overlays/frames/*`, which import only types from
  the core. The modules could move under `src/core/` when `/overlays` is next reorganised.

</details>
