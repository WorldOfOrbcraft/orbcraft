# The view culling after 0.15.3

Notes for the contract of the next release (`docs/integration-contract.md`), from the work on the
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
`frame-margins`, `frame-split`, `paint-view`, `sphere-caps`, `view-cost`, `view-geometry`,
`view-runs`; `--all-tests` runs all of `tests/unit`). The copy without a weakening has to pass, and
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

The weakenings, and what catches each (all 21 caught, the copy without one passes; run on this
branch after the change above):

| Weakening | Rule | Tests failed | In |
| --- | --- | ---: | --- |
| `frame-shape` | a frame is tried only in the pass of its shape | 9 | frame-maps, circle-poles, cull-exact, view-cost, view-geometry, view-runs |
| `azimuthal-circle` | azimuthal frames only under a clip circle | 2 | frame-maps, view-geometry |
| `probe-tolerance` | ten points to a millionth of a pixel and a billionth of the scale | 1 | frame-maps |
| `side-margin` | beyond a side only a thousandth of a pixel clear of it | 1 | frame-maps |
| `reach-margin` | the reach a millionth of a radian beyond the circle | 4 | frame-maps, frame-margins |
| `reach-clamp` | nothing from beyond the reach counts (`from = low`); s of the gnomonic map is negative beyond a quarter turn | 1 | view-cost |
| `room` | `ROOM`, 10⁻¹² on s and f | 2 | frame-margins |
| `pole-clearance` | a pseudocylindrical cap 10⁻⁴ clear of the poles | 1 | frame-margins |
| `cut-clearance` | and 10⁻⁶ clear of the cut | 1 | frame-margins |
| `top-bracket` | the bracket of the top at the top, with room | 2 | view-cost |
| `f-grid-side` | f at the farthest latitude off the far side of its cell | 6 | view-cost, cull-exact, view-runs |
| `s-grid-side` | s at the innermost x off the inner side of its cell | 8 | frame-maps, circle-poles, cull-exact, view-cost, view-geometry, view-runs |
| `registry-order` | the azimuthal frames listed first | 1 | frame-split |
| `registry-once` | a frame registered once | 4 | frame-split |
| `create-registers` | `createProjection` registers its map's frame | 1 | frame-split |
| `define-registers` | `registerProjection` registers a definition's frame | 2 | frame-split |
| `equal-earth-frame` | the Equal Earth definition carries its frame | 2 | frame-split |
| `other-frame` | a definition carries its own map's frame | 2 | frame-split |
| `robinson-table` | the Robinson table is d3-geo-projection's | 6 | frame-maps, frame-split |
| `mollweide-iteration` | Mollweide iterates as d3-geo-projection does | 6 | frame-maps, frame-split |
| `gnomonic-shape` | the gnomonic frame is azimuthal | 12 | frame-maps, frame-split, circle-poles, cull-exact, view-cost, view-geometry, view-runs |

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
