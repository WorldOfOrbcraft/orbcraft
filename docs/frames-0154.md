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
