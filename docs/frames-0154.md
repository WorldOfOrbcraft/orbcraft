# 什么是投影视域

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

先求屏幕能看到的地理范围，再选取候选要素。旋转后的可见范围可能横跨日界线。

**验收方法**　比较完整球面和放大局部，检查视口四角不可逆时的回退。

## 相关入口

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · The view culling after 0.15.3</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Released in 0.15.4 (`docs/integration-contract.md`, "Added in 0.15.4"). Notes from the work on the
view culling of `/overlays` that followed 0.15.3: what it costs in a site's bundle, the tests that
hold each of its rules, the maps it knows by their formula, keeping the scale at the centre when a
site changes the map, and what the first views of a geometry cost.

## The bundle of the culling

Azeroth measured its map chunk (`createProjection` from `.`, `drawRegions` and `viewGeometry` from
`/overlays`) at about 3.3 kB minified more in 0.15.3 than in 0.15.2. `docs/cull-split.md` had said
that this import set would be 362 bytes gzip smaller: that was the split of the frames alone,
measured before the cost work of `docs/view-cost.md` was merged with it.

`bun tools/perf/chunk-modules.mjs [packageRoot] [--d3]` bundles such import sets with rolldown (the
bundler of Vite 8), minified, once as the one chunk a site loads and once with every module of the
package kept apart, which says what each module adds to the chunk after tree shaking. Measured on
0.15.2 (25a56b3), 0.15.3 (0fa567f) and this branch, each `bun run build:lib`; bytes minified / gzip.

| Import set | 0.15.2 | 0.15.3 | this branch | Δ vs 0.15.3 | Δ vs 0.15.2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Azeroth's map chunk, d3 external | 41,261 / 16,130 | 44,633 / 17,264 | 43,726 / 17,026 | −907 / −238 | +2,465 / +896 |
| Azeroth's map chunk, d3 bundled | 63,998 / 24,593 | 67,312 / 25,692 | 66,405 / 25,454 | −907 / −238 | +2,407 / +861 |
| `viewGeometry`, d3 external | 29,670 / 11,547 | 32,555 / 12,547 | 31,719 / 12,349 | −836 / −198 | +2,049 / +802 |
| `viewGeometry`, d3 bundled | 33,764 / 13,070 | 35,666 / 13,555 | 34,831 / 13,314 | −835 / −241 | +1,067 / +244 |
| `drawRegions`, d3 external | 28,519 / 11,504 | 29,365 / 11,617 | 28,650 / 11,446 | −715 / −171 | +131 / −58 |
| `drawRegions`, d3 bundled | 37,854 / 14,800 | 37,703 / 14,523 | 36,989 / 14,312 | −714 / −211 | −865 / −488 |

Azeroth's map chunk by module, d3 external (with d3 bundled the modules are the same within a few
bytes, and d3's own are 23,800 bytes in 0.15.3 and on this branch):

| Module | 0.15.2 | 0.15.3 | this branch |
| --- | ---: | ---: | ---: |
| `overlays/caps.js` | 19,504 | 20,348 | 19,705 |
| `overlays/viewGeometry.js` | 5,308 | 6,584 | 6,558 |
| `overlays/viewShare.js` | — | 767 | 717 |
| `core/frames.js` | — | 629 | 505 |
| `core/projection.js` | 2,883 | 3,113 | 3,113 |
| `overlays/viewRuns.js` | 56 | 78 | 78 |

What changed, with what `viewGeometry` returns the same as in 0.15.3 for every geometry:

- `beyondFrame` reads s or f three times with one body: off the grid at the side of each bracket
  that favours the cap, at the other side, and from the formula at the cap itself. 0.15.3 had the
  formula reading as a second function, `beyondFrameExact`, that repeated the whole judgement. The
  answers are those of the formula, as before: the grid readings bound it on each side.
- The grid of a pseudocylindrical map also keeps y at the middles of the 64 bands over which
  `shownShare` sums the share of the sphere a view shows; f there is the grid's own (f is even,
  and the middle of a band lies at an even number of 128ths of the sine). `shownShare` makes no
  call of the formula on such a map, where it made 128 a view, and returns the same number to the
  last bit.
- The registry of frames is one list, in the order registered; `registeredProjectionFrames()`
  still lists the azimuthal frames first.

Tried and left out: one function for the caps of runs of stretches and of groups of lines, and
arrays made per call for the groups, saved 0.7 kB more of `viewGeometry` but made the second view
of a geometry 5–15% slower in Node; the culling keeps the 0.15.3 code there.

Proof:

- `runCorpus` and `runPolarCorpus` (`tests/unit/frame-corpus.mjs`) on 20 seeds, run with this
  branch's culling and 0.15.3's (its sources, `git archive 0fa567f src`) side by side on every
  geometry: 650 views a seed with
  meridians 0.3 and crowds 0.3, lines judged on every view and again with `whole` on, and 600 polar
  views a seed (sharpness 0.3, meridians 0.3). Over 767,995 geometries, each viewed twice, the two
  return the same points; `shownShare` is the same number on all 26,000 views; `wrong` is 0.
- `tests/unit/view-cost.spec.mjs` holds `beyondFrame` to the formula at the cap on 156,000 caps.
- Timing on Homo's coastlines as in `docs/view-cost.md` (Node 24, 31 rounds alternating, the sum
  over three centres, ms), with a second copy of 0.15.3 to show how far two runs of the same code
  differ:

  | View | 0.15.3 first / second / steady | 0.15.3 again | this branch |
  | --- | --- | --- | --- |
  | Mercator 3.6 | 15.67 / 2.26 / 0.506 | 15.31 / 2.33 / 0.501 | 15.16 / 2.33 / 0.505 |
  | Orthographic 3.6 | 14.79 / 2.65 / 0.576 | 14.61 / 2.43 / 0.576 | 14.91 / 2.62 / 0.555 |
  | Equal Earth 3.6 | 14.47 / 2.25 / 0.586 | 14.84 / 2.31 / 0.583 | 14.76 / 2.45 / 0.592 |
  | Equal Earth 6 | 5.47 / 0.91 / 0.361 | 5.41 / 0.87 / 0.361 | 5.58 / 0.91 / 0.363 |

  The branch is within what two runs of 0.15.3 differ by.

## Every rule of the frames fails a test when it is weakened

`docs/cull-split.md` found two rules that the unit tests did not hold since 0.15.2: the relative
room `ROOM` that `beyondFrame` keeps on s and f, and the reach of an azimuthal map a millionth of a
radian beyond its clip circle. Weakening the rules again with a script found a third, the
clearance of 10⁻⁴ that a pseudocylindrical cap keeps from a pole of the turned sphere, and a fourth
once `beyondFrameExact` was gone, the millionth of a radian it keeps from the cut.

`bun tools/weakenings.mjs [name ...] [--jobs=4] [--all-tests]` makes each weakening, one text
replacement in one source file, in a copy of `src/` and `tests/` under `.local/weaken/<name>/`, and
runs the unit tests of the culling there (`SPECS`: `circle-poles`, `cull-exact`, `frame-maps`,
`frame-margins`, `frame-monotone`, `frame-split`, `paint-view`, `sphere-caps`, `view-cost`,
`view-geometry`, `view-idle`, `view-runs`; `--all-tests` runs all of `tests/unit`). The copy without a weakening has to pass, and
each weakening has to make the tests fail. A text that no longer occurs exactly once stops the
script, so that a rule moved in the sources is not silently left untested. It takes about four
minutes with six jobs.

`tests/unit/frame-margins.spec.mjs` holds the four margins to what they say, on frames made by hand:
on the maps and views the corpus makes, the clearance of a thousandth of a pixel and a billionth of
the scale round the clip rectangle covers the last digits of a formula as well, and a cap that holds
an edge d3 takes through a pole holds the pole, so the corpus cannot tell these margins from none.

- `ROOM`: a cap whose x lies beyond the right side of an equirectangular or orthographic frame by
  less than a part in 10¹² of it (f and s are 1 there) is not beyond, and one beyond by two parts is.
- Pole: under Equal Earth, caps that lie wholly right of the right side are beyond while they keep
  1.2 × 10⁻⁴ or more clear of the pole, and not when they come within 7 × 10⁻⁵ or 3 × 10⁻⁵ of it.
- Cut: such caps are beyond 2 × 10⁻⁶ from the cut, and not 5 × 10⁻⁷ from it or at it.
- Reach: under a stereographic map with a clip circle of 170°, `reach` is the cosine of the circle
  a millionth of a radian out, and a cap across the circle is not beyond a left side that lies
  between its largest y times s at the circle and times s at the reach.

The weakenings, and how many tests fail with each (all 31 caught, the copy without one passes; run on this
branch at its last commit, with `frame-monotone` and `view-idle` among `SPECS`):

| Weakening | Rule | Tests failed |
| --- | --- | ---: |
| `frame-shape` | a frame is tried only in the pass of its shape | 2 |
| `azimuthal-circle` | azimuthal frames are tried only under a clip circle | 2 |
| `probe-tolerance` | the ten points match to a millionth of a pixel and a billionth of the scale | 1 |
| `side-margin` | a point is beyond a side only a thousandth of a pixel clear of it | 2 |
| `reach-margin` | the azimuthal reach lies a millionth of a radian beyond the clip circle | 4 |
| `reach-clamp` | nothing from beyond the reach counts (from = low) | 1 |
| `room` | a relative room of 1e-12 on s and f (ROOM) | 3 |
| `pole-clearance` | a pseudocylindrical cap keeps 1e-4 rad clear of the poles | 1 |
| `cut-clearance` | a pseudocylindrical cap keeps a millionth of a radian clear of the cut | 1 |
| `top-bracket` | the bracket of the top is found at the top, with room | 2 |
| `f-grid-side` | f at the farthest latitude is read at the far side of its grid cell | 7 |
| `s-grid-side` | s at the innermost x is read at the inner side of its grid cell | 9 |
| `monotone-branch` | a monotone frame is not read as an azimuthal one | 4 |
| `monotone-x-corner` | x is largest east of the middle at the latitude nearest the equator | 1 |
| `monotone-y-corner` | y is largest north of the equator at the longitude farthest from the middle | 1 |
| `monotone-longitude-cell` | x and y are read at the side of the longitude cell their bound asks | 4 |
| `monotone-latitude-cell` | x and y are read at the side of the latitude cell their bound asks | 4 |
| `idle-first` | a line is given whole before it is prepared only from LINES_WHOLE_FIRST | 1 |
| `idle-groups` | idle time makes the groups of a geometry of several | 2 |
| `idle-prepared` | a prepared geometry is judged, not given whole | 2 |
| `registry-order` | registeredProjectionFrames lists the azimuthal frames first | 1 |
| `registry-once` | a frame is registered once | 4 |
| `create-registers` | createProjection registers the frame of its map | 1 |
| `define-registers` | registerProjection registers the frame of a definition | 2 |
| `equal-earth-frame` | the Equal Earth definition carries its frame | 2 |
| `other-frame` | a definition carries the frame of its own map | 2 |
| `robinson-table` | the Robinson frame's table is d3-geo-projection's | 6 |
| `mollweide-iteration` | the Mollweide frame iterates as d3-geo-projection does | 6 |
| `winkel-formula` | the Winkel tripel frame is d3-geo-projection's formula | 1 |
| `winkel-shape` | the Winkel tripel frame is monotone | 8 |
| `gnomonic-shape` | the gnomonic frame is azimuthal | 13 |

## Winkel tripel: a third shape of frame

Azeroth and Stellaris draw Winkel tripel, which the culling did not know by its formula: its maps
were culled by the cap of what the clip rectangle shows, as any unknown map. Neither shape of 0.15.3
describes it. It is not pseudocylindrical: its parallels are curves, so y depends on the longitude as
well as the latitude, and x is not the longitude times a function of the latitude (the Aitoff half of
it is not linear in the longitude). Nor is it azimuthal: there is no middle about which a point goes
to s(X) times (Y, Z). It has a shape that the bounds of a cap can still be read from, and that Aitoff
and Hammer have too:

- **`monotone`** (`ProjectionFrame.shape`): x is odd in the turned longitude and even in the turned
  latitude, y the other way round; x rises with the longitude and its size falls away from the
  equator; y rises with the latitude and its size away from the middle meridian.

Over a cap that keeps clear of the poles and of the cut, as under a pseudocylindrical map, the turned
longitudes lie between `west` and `east` and the sines of latitude between `least` and `most`, and
in that box x is largest at `east`, at the latitude nearest the equator when `east` lies east of the
middle meridian and at the farthest when it lies west; y is largest at `most`, at the longitude
farthest from the middle when `most` lies north of the equator and at the nearest when it lies south;
the least x and y the other way round. Everything d3 passes to the clip rectangle of what the cap
holds is the map of a point of the cap, so the cap lies beyond a side when that corner does.

`beyondFrame` reads the four corners as it reads f of a pseudocylindrical map: x and y of the formula
at 65 × 65 points (the longitudes i / 64 of a half turn, the latitudes whose sines are j / 64), made on
the first call for the formula and kept by it; a value is read off the grid point on the side of its
cell that its bound asks for (the size of x rises with the longitude and falls with the latitude, the
size of y rises with both), with the relative room `ROOM`, and the answer is yes when the corners
taken on the side that favours the cap put it beyond a side, no when those on the other side do not,
and the formula's at the four corners themselves otherwise. `shownShare` sums the 64 bands of
latitude of equal area, each with the share of 129 longitudes, a 64th of a half turn apart, at which
the rectangle holds the middle of the band, off the same grid (the middles of the bands are its rows
of odd j). Under a clip circle it is NaN, as for a pseudocylindrical map.

The frame is d3-geo-projection 4.0.0's `winkel3Raw` on its `aitoffRaw`, written out step for step in
`src/projections/by-id/winkel-tripel.ts` (`winkelTripelFrame`, from `/projections` and from
`/projections/winkel-tripel`; the definition of `winkel-tripel` carries it, so `createProjection`,
`registerProjection`, `registerExtendedProjections` and `register()` register it). A map made with
d3-geo-projection's `geoWinkel3()` is known by it, turned as the sphere is turned; one turned on the
canvas or mirrored is not.

Proof (`tests/unit/frame-monotone.spec.mjs`, and the corpus run by name so that the counts of the
thirteen maps stay those of 0.15.3):

- the formula is `geoWinkel3Raw`'s to the bit at 20,000 points, and has the shape at 1,608,402
  points along 201 meridians and 201 parallels;
- `beyondFrame` answers as the formula does at the corners of the box on over 60,000 caps at and
  across the sides of 400 seeded views, and on 12,000 caps whose box has a corner on a grid point or
  a ten-billionth of a radian beside it, with a side through the map of that corner a
  hundred-billionth of it either way (about half of them beyond);
- no point of a cap it puts beyond a side is drawn into the rectangle (200 views, 300 points of each
  of over 2,000 caps);
- `shownShare` lies within 0.03 of the share of 40,000 points of the sphere on 200 views;
- the corpus of `frame-corpus.mjs` on Winkel tripel alone (`maps: ['geoWinkel3']`), twenty seeds of
  26 views, with crowds and lines on meridians, lines judged and given whole: d3 draws the same of
  every geometry, first and second view, command for command; and so it does under clip circles with
  polygons round the poles (`runPolarCorpus` with `cylinders: ['geoWinkel3']`, 600 views).

On a larger run (twenty seeds of 130 views, whole on and off: 5,200 views, 62,400 geometries, each
viewed twice; and 1,200 polar views) not one geometry differs, and d3 is given 40.4 million of the
115.2 million points of the lines (35 %) instead of 68.1 million (59 %) with the frame unregistered;
6,138 polygons are left out instead of 3,842, and of the polar corpus 1.34 million ring points are
given instead of 1.40 million. The corpus of the thirteen maps gives the same counts as 0.15.3, to
the point (3,000 views and 2,000 polar views of seed 7; and the twenty seeds of `view-cost`).

The shape costs a bundle that does not draw Winkel tripel about 1.2 kB minified, 0.43 kB gzip
(`caps` +966 bytes, `viewShare` +289, `frames` +30, Azeroth's map chunk measured as above); the
formula itself is in the Winkel tripel entry only.

Contract:

- `ProjectionFrame.shape` is `'azimuthal' | 'pseudocylindrical' | 'monotone'`. A frame a site writes
  itself with `monotone` asserts that shape: the culling leaves out what the formula puts beyond a
  side by its corners.
- `ViewFrame` (`sphereView(projection).frame`) has `monotone: boolean`; `cylindrical` stays true for a
  pseudocylindrical map only.
- `winkelTripelFrame` from `/projections` and `/projections/winkel-tripel`; the definition of
  `winkel-tripel` carries it (`ProjectionDefinition.frame`), and `projectionCatalog` has fourteen
  definitions with a frame.
- Aitoff and Hammer have the shape (sampled as above), and are not given frames here: each would be
  its formula written out in its `by-id` module and a run of the corpus.

### Conic and transverse Mercator maps: not done

- **Transverse Mercator.** d3's `geoTransverseMercator` turns the sphere a quarter turn more about
  the axis through the middle of the map than its `rotate()` reports (it adds 90° to the third
  angle and takes it off again when asked). `sphereView` takes the turn from `rotate()`, finds that
  the projection does not bring its points back, and trusts nothing of it: such a map is not culled
  at all, frame or no frame. A frame would need `sphereView` to find the hidden quarter turn (by
  probing with it) and take its marks, its seam and its frame from the turn d3 applies, and the
  frame itself is Mercator with x and y exchanged (x of the latitude alone, y the longitude), which
  is neither shape: a fourth reading of the box, or a transposed pseudocylindrical one. That is a
  change to the trust of `sphereView`, which all of the culling stands on, and not cheap.
- **Conic maps.** A conic map puts a point at ρ(φ) times (sin nλ, cos nλ) about the apex, with n
  and ρ fixed by the standard parallels: each pair of parallels is another formula, so a frame would
  be made per pair (a `conicFrame(parallels)` that a site calls with the parallels it draws, and
  that `frameOf` can know only to the bit of d3's raw function for them). The bound of a cap is the
  box of an annular sector (the angles nλ between `west` and `east`, ρ between its values at the
  latitudes), read off the corners and the axis crossings of the sector, with the sign of n and the
  conformal map's ρ that grows without bound at a pole to be handled. Feasible, but a new shape of
  frame with parameters and its own tests and corpus, for maps that no site draws today; left for
  when one does.

## Keeping the scale when the map changes: `matchZoom`

A site that offers several maps of one world changes the projection under a camera that stays where
it is. The zoom of a camera does not mean the same scale on two maps: at zoom z a unit of a
projection is 256 · 2^z / width pixels (`unitWidth`, or the width of `bounds`), and a unit is not the
same length of the sphere on two formulas. Arda zooms out by log2(π / 2) by hand when it changes to
the Lambert azimuthal equal-area map.

`matchZoom(from, to, camera)` (`.` and `/projections`) is the zoom at which `camera` on `to` shows the
point in the middle of the viewport at the scale that `camera` shows it at on `from`:

    matchZoom(from, to, camera) = camera.zoom + log2((c_from / w_from) / (c_to / w_to))

with w the width of each map at scale 1 and c its scale at the point in the middle, in units of the
projection per radian of the sphere. Where a map is not conformal its scale is not the same in every
direction; c is the root of the product of the two principal scales, the ratio of an area on the map
to the area of the sphere it maps, which is the scale itself where the map is conformal and 1 where
it is equal-area. The point in the middle is the middle of the map (the camera turns the sphere
there), or, on a map that keeps the normal aspect (`camera: 'longitude'`: Mercator, the conics, the
cylinders of the catalogue), the point of the central meridian at the camera's latitude.

- The core five from their formulas: Equal Earth, the orthographic and the equirectangular maps 1,
  Natural Earth √(0.8707 · 1.007226) (the first terms of its polynomials), Mercator sec φ. They bring
  no d3 projection to a bundle, as `fitZoom` does not.
- A map registered beyond the core five is measured on its d3 projection at scale 1, unturned: the
  area of the map of a square a ten-thousandth of a degree wide, by central differences (good to
  about 10⁻¹⁰), over the cosine of the latitude.
- The latitude is taken as `normalizeCamera` takes it on each map (Mercator's within 85.0511°);
  `camera.zoom` as given, and the result is not clamped, as `fitZoom`'s is not. The viewport changes
  nothing, since `createProjection` scales a map by the zoom alone, so it is not an argument.

From an equirectangular map to the azimuthal equal-area one, 4 wide and keeping the scale at its
middle, the zoom changes by log2(4 / 2π), Arda's log2(π / 2) out; from Mercator at 60° to an
equirectangular map it goes one zoom in. `tests/unit/match-zoom.spec.mjs` holds it to the formulas
(Mercator's sec φ, the widths, Natural Earth's terms, Mollweide's 4√2, the stereographic map's half
scale at its middle, the conformal conic's n ρ / cos φ for d3's standard parallel of 30°, Winkel
tripel's √((1 + 2/π) / 2)), and on eleven maps at three cameras each, that a square of a
ten-thousandth of a degree at the camera's point is drawn as large, within a part in a thousand, as
on the equirectangular map at the zoom it was matched from.

Contract: `matchZoom(from: ProjectionId, to: ProjectionId, camera: Camera): number`, new; it throws
for a projection that is not registered, as `fitZoom` does.

## What the first views of a geometry cost

Two measurements from the sites asked for this:

- Homo (round 10): on a phone at 4× slowdown, Mercator at zoom 1.6, a view that shows 0.50 of the
  sphere, so below `LINES_WHOLE_FROM` = 0.55, the first frame of new coast arrays cost 17.1 ms
  with the culling against 7.2 ms drawn whole (every one of ten rounds slower, by 8.6–16.6 ms). The
  second frame was level and steady frames were faster with the culling. Homo kept its own rule for
  Mercator, drawing coasts whole there, because of this.
- Azeroth: the first pan of a mid-zoom Equal Earth view was about 15 ms slower at 4×, because the
  second view builds the runs and groups of the lines.

The first view of a line makes the unit vector of every point and the caps of its stretches. That
costs about as much per point as d3 spends drawing the point, so judging a line the first time
costs more than giving it to d3 whole, unless the view leaves most of it out. The second view makes
the caps of its runs and the groups of a MultiLineString. From the third view on, only caps are
read.

### Measured in Chromium

`.local/chromium` (not committed) takes Homo's coast frames as Homo's worker makes them, from
Homo's GSHHG files (read only). That is the overview below zoom 4 and the five-degree tiles from
zoom 4, simplified at 0.45 px, centred on 30° E, 20° N. It draws them in headless Chromium at 4×
CPU slowdown (`Emulation.setCPUThrottlingRate`), each frame timed through `viewGeometry`, d3's
path and the stroke. For each frame the arrays are fresh copies, as a worker's are. Then comes a
pause of 300 ms in which the reader looks at the map. Then a second frame half a pixel over, and
twenty steady frames. The three versions alternate, and each cell is the median of 7 rounds, in ms
(first / second / steady):

| View | share | whole | 0.15.3 | this branch |
| --- | ---: | --- | --- | --- |
| phone Mercator 1.2 | 0.663 | 4.1 / 4.5 / 4.1 | 6.2 / 4.6 / 4.2 | 4.6 / 4.5 / 4.2 |
| phone Mercator 1.4 | 0.577 | 4.7 / 5.0 / 5.0 | 5.2 / 5.3 / 5.1 | 4.6 / 5.3 / 4.8 |
| phone Mercator 1.6 | 0.503 | 6.2 / 7.3 / 5.5 | **11.2** / 5.3 / 3.8 | **5.8** / 5.0 / 3.8 |
| phone Mercator 1.8 | 0.437 | 6.3 / 7.3 / 6.5 | **13.3** / 5.7 / 3.5 | **6.7** / 4.4 / 3.5 |
| phone Mercator 2.2 | 0.326 | 8.5 / 8.9 / 8.5 | 16.1 / 5.6 / 3.3 | 16.7 / 4.9 / 3.5 |
| phone Equal Earth 1.2 | 0.750 | 5.8 / 5.9 / 5.7 | 5.9 / 6.1 / 5.8 | 6.2 / 6.5 / 5.8 |
| phone Equal Earth 1.4 | 0.655 | 7.0 / 7.0 / 6.8 | 7.3 / 7.4 / 7.0 | 7.5 / 7.1 / 7.0 |
| phone Equal Earth 1.6 | 0.570 | 8.2 / 8.1 / 8.2 | 8.2 / 8.5 / 8.3 | 8.4 / 8.6 / 8.2 |
| phone Equal Earth 1.8 | 0.496 | 10.8 / 9.5 / 9.5 | **13.8** / 7.8 / 6.9 | **11.1** / 7.9 / 6.8 |
| phone Equal Earth 2.2 | 0.376 | 13.5 / 14.3 / 13.5 | 15.6 / 9.3 / 7.7 | 16.8 / 8.6 / 7.5 |
| desktop Mercator 2.2 | 0.984 | 10.5 / 9.8 / 8.7 | 10.6 / 9.2 / 9.0 | 9.5 / 9.3 / 8.8 |
| desktop Mercator 2.6 | 0.870 | 11.3 / 11.5 / 11.4 | 11.4 / 12.5 / 11.3 | 11.4 / 11.0 / 11.2 |
| desktop Mercator 3 | 0.604 | 13.9 / 13.5 / 13.3 | 14.9 / 14.4 / 14.0 | 14.4 / 14.9 / 14.0 |
| desktop Mercator 3.4 | 0.391 | 17.8 / 17.1 / 16.4 | 27.7 / **13.3** / 8.3 | 28.8 / **10.2** / 8.3 |
| desktop Equal Earth 2.2 | 1.000 | 13.6 / 13.9 / 13.0 | 13.9 / 13.3 / 13.3 | 12.7 / 15.4 / 13.0 |
| desktop Equal Earth 2.6 | 0.974 | 17.7 / 19.1 / 18.6 | 18.8 / 17.9 / 18.0 | 18.5 / 20.1 / 18.2 |
| desktop Equal Earth 3 | 0.729 | 24.9 / 26.0 / 24.8 | 26.0 / 26.6 / 25.8 | 25.3 / 25.6 / 24.5 |
| desktop Equal Earth 3.4 | 0.422 | 32.9 / 34.5 / 33.4 | 35.7 / **21.0** / 17.5 | 33.9 / **19.4** / 18.6 |

Rounds of the same version differ by about 1 ms on the phone and 1–2 ms on the desktop; the cells
where the versions do the same work (shares of 0.55 and more, and the steady frames) show that
noise. The overview drawn at deeper zooms (0.03–0.29 of the sphere, 45,000–49,000 points) gives
where judging the first time stops costing more than drawing whole:

- On Mercator, drawing whole stays cheaper at every share measured, down to 0.04 (16.6 ms whole
  against 24.4 ms judged on the phone).
- On Equal Earth, d3 costs more per point. Judging is cheaper below a share of about 0.35 (at
  0.285, 39.5 ms whole against 37.7 ms judged; at 0.376, 13.5–14.5 against 15.4–15.6).

### What was done: the first sight given whole, and the rest prepared in idle time

Two options were weighed.

- **(b) A threshold set from the first frame and the steady frames together.** Rejected. Below
  0.55 it would give the steady frames to d3 whole as well, and those are the frames of a drag. At
  phone Mercator 1.6 that is 5.5 ms against 3.8 ms, about 45% slower, on every frame a reader
  moves the map.
- **(a) The first sight given whole near the threshold, judged from the second.** Done, together
  with preparation in idle time. Without that preparation the second view would make the stretches
  itself and only move the cost of the first frame to the start of the next drag.

What `viewGeometry` does now:

- Where the realm has `requestIdleCallback` (a page's main thread), a view that shows
  `LINES_WHOLE_FIRST` = 0.4 of the sphere or more, and less than 0.55, gives to d3 as it is a
  LineString or MultiLineString it has not prepared yet, and queues it.
- In idle time it makes, for a queued geometry, what the views after would make:
  - for a LineString, the stretches of the line and the caps of its runs;
  - for a MultiLineString, the stretches of each line, sixteen lines between looks at the clock,
    and then its groups.
- The next view judges the prepared geometry with groups and runs already made, so it costs what a
  steady view costs. A view that comes before the preparation is done gives the geometry whole
  again.
- A geometry judged on its first view (below 0.4, or with no idle callback) has its groups and runs
  made in idle time too, so its second view no longer makes them. This is the Azeroth case: the
  desktop rows of 0.391 and 0.422 above, 13.3 → 10.2 ms and 21.0 → 19.4 ms on the second frame.
- Each geometry is queued once (a `WeakSet`). The work is the same functions the views call, so a
  view after the preparation gives what a view after a judged view gives. Polygons are judged as
  before.
- Without `requestIdleCallback` (Node, Bun, a worker) nothing changes from 0.15.3.

The threshold of 0.4 lies above Equal Earth's crossover of about 0.35, so on no map measured does
giving the first sight whole cost more than judging it. Below 0.4 the first frame is judged as
before. Mercator would gain from a lower threshold (8.5 against 16.1 ms at 0.326), but one
threshold serves every map and Equal Earth would lose. A threshold per frame shape is left for
when a site asks.

In the table, the bold cells are the ones that changed beyond the noise:

| View | First frame | Second frame |
| --- | --- | --- |
| phone Mercator 1.6 | 11.2 → 5.8 ms (whole: 6.2) | 5.3 → 5.0 ms |
| phone Mercator 1.8 | 13.3 → 6.7 ms | 5.7 → 4.4 ms |
| phone Equal Earth 1.8 | 13.8 → 11.1 ms | — |

No view is slower than 0.15.3 beyond the noise. Homo can delete its Mercator exception, because
the branch's first frame at 0.50 is that of drawing whole and its steady frames are those of the
culling.

An unprepared geometry near the threshold costs what drawing it whole costs on every view until it
is prepared. The same run without the pause and with every frame in one task, so that Chromium never
idles, shows how much that is:

| View | 0.15.3 | this branch, never idle |
| --- | --- | --- |
| phone Mercator 1.6 | 11.7 / 4.8 / 3.9 ms | 7.2 / 6.0 / 5.7 ms |
| desktop Equal Earth 3.4 | 39.9 / 20.2 / 19.1 ms | 35.9 / 34.7 / 33.5 ms |

Chromium gives an idle period at the end of every frame that finishes early, so a drag at 60 fps
prepares a coast within a few frames. To bound the case of a page that leaves no idle time at all,
the callback is asked for with a timeout of 200 ms (`WAIT`). Called on that timeout, it takes 2 ms
of the busy frame (`FORCED`) and asks again.

### Proof

`tests/unit/view-idle.spec.mjs` lends Bun a `requestIdleCallback` whose callbacks run when told,
and checks four things:

- Near the rule, both kinds of line are given whole and queued once. After idle time they are
  judged with groups, and d3 draws the same command for command.
- Below 0.4, the first view judges and the groups are made in idle time.
- A period that runs out leaves the rest for the next one: 2,000 lines take 125 periods of sixteen.
  A view in between still gives the line whole.
- With no idle callback, or with `viewRuns.idle` false, every view judges as before.

It also runs the corpus on twenty seeds with `whole` on. Between the first and second views of
each geometry it gives no idle time, partial periods of 0–3 ms, or idle time until done. d3 draws
the same of every geometry, and more than a thousand geometries are prepared. Three weakenings
(`idle-first`, `idle-groups`, `idle-prepared`) are caught by it.

Contract:

- `viewGeometry` gives a line it has not prepared yet to d3 as it is, on a view that shows 0.4 to
  0.55 of the sphere, where the realm has `requestIdleCallback`. It then calls
  `requestIdleCallback` itself, to prepare lines for the views after.
- What d3 draws is the same as before, command for command; only the arguments it is given differ.

Size: this costs Azeroth's map chunk 1,025 bytes minified, 436 gzip (44,974 / 17,455 → 45,999 / 17,891, d3 external).
With d3 bundled (`bun tools/perf/chunk-modules.mjs --d3`) the chunk is 63,998 / 24,593 in 0.15.2, 67,312 / 25,692 in
0.15.3 and 68,683 / 26,325 on this branch.

## On the merged code (0.15.4)

The three lines of work were proved again after the merge, on `next` at acfba03:

- The frame of each of the fourteen definitions with one is d3's raw function to the bit (20,000 points each, and
  the inverse where the frame has one); the maps `createProjection` makes of them and those d3's own makers make
  are known by it, `sphereView(...).frame.raw === definition.frame.raw` (40 cameras each).
- `runCorpus` on 20 seeds (650 views a seed, meridians and crowds 0.3, lines judged and given whole, every geometry
  viewed twice) and `runPolarCorpus` (600 views a seed): wrong 0 and differs 0, and every count of the thirteen maps
  the same as 0.15.3's to the point (given 61,287,532 and 62,746,580 of 179,353,747 points). Winkel tripel alone on
  the same seeds (130 views a seed, whole off and on; 60 polar views a seed): wrong 0, differs 0, d3 given
  12,171,484 of 35,604,975 points judged (34%).
- `beyondFrame` against the formula at the cap on 824,673 caps of 5,600 views over 28 makers (d3's and the
  library's, Winkel tripel's among them): no mismatch.
- `bun tools/weakenings.mjs`: 31 weakenings, 31 caught; the copy without one passes.
- 914 unit tests and 34 browser tests pass.

Chromium at 4×, Homo's coast frames as above, the three versions alternating, the median of 7 rounds in ms
(first / second / steady):

| View | share | whole | 0.15.3 | 0.15.4 |
| --- | ---: | --- | --- | --- |
| phone Mercator 1.2 | 0.663 | 5.6 / 4.4 / 4.2 | 5.7 / 4.4 / 4.3 | 4.9 / 4.9 / 4.3 |
| phone Mercator 1.4 | 0.577 | 4.8 / 5.1 / 5.0 | 5.7 / 5.2 / 4.8 | 4.8 / 5.1 / 4.9 |
| phone Mercator 1.6 | 0.503 | 5.4 / 5.6 / 5.5 | **11.1** / 5.8 / 3.7 | **5.6** / 5.1 / 3.8 |
| phone Mercator 1.8 | 0.437 | 7.6 / 6.7 / 6.4 | **12.1** / 5.4 / 3.5 | **6.5** / 4.6 / 3.4 |
| phone Mercator 2.2 | 0.326 | 9.5 / 8.7 / 8.2 | 15.1 / 5.4 / 3.3 | 14.7 / 4.6 / 3.4 |
| phone Equal Earth 1.2 | 0.750 | 5.5 / 5.8 / 5.5 | 5.6 / 5.8 / 5.7 | 5.7 / 6.1 / 5.5 |
| phone Equal Earth 1.4 | 0.655 | 6.5 / 7.5 / 6.7 | 7.2 / 6.9 / 6.7 | 6.8 / 7.3 / 6.6 |
| phone Equal Earth 1.6 | 0.570 | 8.4 / 8.1 / 7.8 | 8.3 / 8.9 / 8.0 | 8.2 / 8.7 / 7.8 |
| phone Equal Earth 1.8 | 0.496 | 9.4 / 9.9 / 9.4 | **11.5** / 7.6 / 6.5 | **9.7** / 7.3 / 6.5 |
| phone Equal Earth 2.2 | 0.376 | 14.2 / 13.7 / 13.1 | 16.0 / 8.6 / 7.0 | 15.4 / 8.6 / 7.0 |
| desktop Mercator 2.2 | 0.984 | 8.5 / 8.6 / 8.5 | 9.6 / 9.1 / 8.6 | 9.3 / 9.0 / 8.5 |
| desktop Mercator 2.6 | 0.870 | 12.2 / 11.3 / 10.7 | 11.0 / 11.2 / 10.9 | 11.4 / 11.5 / 11.2 |
| desktop Mercator 3 | 0.604 | 14.3 / 14.5 / 13.4 | 13.1 / 13.5 / 13.4 | 13.7 / 13.7 / 13.1 |
| desktop Mercator 3.4 | 0.391 | 16.3 / 15.9 / 15.4 | 27.4 / **12.5** / 7.4 | 28.1 / **10.8** / 7.6 |
| desktop Equal Earth 2.2 | 1.000 | 12.6 / 14.2 / 12.8 | 13.0 / 13.5 / 13.0 | 12.7 / 13.8 / 13.2 |
| desktop Equal Earth 2.6 | 0.974 | 17.0 / 18.0 / 17.6 | 17.5 / 17.9 / 17.7 | 18.4 / 18.9 / 17.8 |
| desktop Equal Earth 3 | 0.729 | 24.2 / 24.7 / 24.2 | 24.8 / 24.6 / 24.8 | 25.0 / 25.1 / 24.1 |
| desktop Equal Earth 3.4 | 0.422 | 35.6 / 34.0 / 33.0 | 34.0 / 19.1 / 16.8 | 33.4 / 19.3 / 17.4 |

The first frames near the rule hold what the branch measured: phone Mercator 1.6 is 11.1 → 5.6 ms against 5.4 ms
whole, 1.8 is 12.1 → 6.5 ms, Equal Earth 1.8 11.5 → 9.7 ms. Of the desktop second frames, Mercator 3.4 is
12.5 → 10.8 ms; Equal Earth 3.4 is 19.1 → 19.3 ms, within the noise of 1–2 ms, where the branch's run had 21.0 →
19.4 ms against a slower 0.15.3. No view is slower than 0.15.3 beyond the noise.

</details>
