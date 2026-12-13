# 三轴最短线与切点

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

在接近对跖的位置保留多解信息，读取求解器对最短性的判定和误差。

**验收方法**　将端点互换比较长度。未达到要求的求解保留为候选结果。

## 相关入口

[`./geodesy/triaxial`](guides/map.md#geodesy-triaxial) · [`./geodesy`](guides/map.md#geodesy)

<details>
<summary>历史资料 · Triaxial geodesics: the shortest certified, and the cut point (0.15.8, #44 and #45)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

## What changed

- `triaxialGeodesicInverse(body, a, b)` now returns `shortest: boolean` with `{distance, initialAzimuth,
  finalAzimuth}`. `true` means the geodesic is **certified** the shortest: b comes no later than the cut point of the
  geodesic's start (below). `false` means it joins the points but was not shown to be the shortest. Coincident points
  give `shortest: true`. `null` is still returned where nothing converges (there was none in the tests below).
- New: `triaxialGeodesicCut(body, start, azimuth)` gives `{distance, position, kind}`, the point where the geodesic
  stops being the shortest path to its points. `kind` is `'meeting'` or `'conjugate'`. This is the criterion as an API,
  so a caller can check any geodesic, for example one from `triaxialGeodesicDirect`: it is the shortest to its end
  exactly when its length ≤ `distance`. New type `TriaxialGeodesicCut`.
- How the inverse works now: it shoots from a (as in 0.15.5) and certifies the answer. If that answer is not
  certified, it shoots from b and certifies that. If neither is, it searches: 72 geodesics from a, each followed
  coarsely to its cut point. The azimuths whose geodesics pass nearest b are refined by Newton's method and certified.
  If nothing is certified, the shorter geodesic found comes back with `shortest: false`. When the first shot is
  certified, the second shot is skipped, so the inverse is now faster (table below).
- The end tolerance of the inverse is now relative: a micrometre, or 1e-12 of the longest radius on a smaller body.
  Before, a body of radius 1 got answers only to about 1e-6.

## The criterion, and what it rests on

A geodesic from A is the shortest path to each of its points up to its cut point, and to none beyond it.

- **Itoh and Kiyohara (2004)** proved Jacobi's statement about the cut locus on a triaxial ellipsoid. For a point A
  that is not an umbilic, the cut locus is an arc of the line of curvature β = −β₁ through the point opposite A. Here β
  is Jacobi's ellipsoidal latitude with the axes sorted a ≥ b ≥ c, and the arc's ends are conjugate points of A.
- **Jacobi's solution** separates β and ω. Take the geodesic that leaves A at azimuth α₁ and its mirror, the one that
  leaves with its component across the lines of constant β reversed. Both run through the same β-integral and the same
  length until both reach β = −β₁ after one turn of β. That turn is either a turning latitude or, on a transpolar
  geodesic, the crossing of the umbilic segment where β = ±90°. The two geodesics meet there, and that is the cut
  point. Karney (2024, *Jacobi's solution for geodesics on a triaxial ellipsoid*) builds his inverse on this. His test
  set states the same thing: with β₁ + β₂ = 0, a second shortest geodesic leaves at π − α₁.
- `cutWatch` in `src/geodesy/triaxial.ts` follows sin β along the integrated geodesic. It stops at the first arrival
  at −sin β₁ after the first turn (`'meeting'`), or at the first conjugate point (`'conjugate'`), whichever comes
  first. The conjugate point is where the reduced length m of the Jacobi equation m″ + K m = 0 changes sign; m is
  integrated alongside the geodesic. The conjugate test covers what the meeting test cannot see: geodesics along a
  line of constant β, which are their own mirror, and a sphere, where β is undefined. It is also a guard, because the
  cut point never comes after the first conjugate point.
- sin β is computed from its own quadratic, without cancellation, so it keeps its relative precision near β = 0. The
  first version took it as √(1 − cos² β). Its noise made a geodesic along the major principal ellipse look cut after a
  few steps.

**What is and is not claimed.** The code checks this condition along the geodesic it computed. It does **not** prove
the theorem; it relies on Itoh–Kiyohara and Jacobi's separation as published. Where the tolerances must choose, they
choose to stop early: a geodesic is then left uncertified rather than certified wrongly, to within the integration
error. Two arrivals within one step, or a start at a turning latitude, are handled conservatively. `shortest: true`
therefore means "certified by this criterion at this resolution", not a machine-checked proof. Points on the cut
locus have two shortest geodesics; there the answer is one of them, and it may be left uncertified.

## Evidence

The independent high-precision reference is **Karney's own test set**: 500,000 shortest geodesics on Cayley's
ellipsoid a = √2, b = 1, c = 1/√2, computed by high-precision inverse calculations, with lengths accurate to 1e-20
(Zenodo record 12510796, file `Geod3Test-v1.txt`, sha256 `edc59c2d…7c579d8`). Every 1,250th line (400 lines, all of
its sections: umbilics, principal ellipses, near-umbilic, general) is committed as
`tests/fixtures/geodesy/geod3test-sample.dat`. The record is released under CC0 1.0 (checked on the Zenodo record,
2026-12-11), so the sample may be redistributed; its header credits Karney all the same. It is a test fixture and is
not in the package (`files` holds no `tests/`).

| Check | Measured | Test bound |
| --- | ---: | ---: |
| Inverse against Karney's s₁₂, 400 lines (in the test) | 9.6e-13 (radii ≈ 1) | 1e-11 |
| Same, every 100th line, 4,998 lines (run once, not in the test; 2 refused as poles) | 1.4e-12, all within | — |
| Answers not certified: 400 lines / 4,998 lines | 0 / 2 (both β₁ = ±90°, β₂ = ∓90°, i.e. β₁ + β₂ = 0, on the cut locus) | only lines with β₁ + β₂ = 0 |
| **0.15.7's inverse** on the same 4,998 lines | 6 answers were not the shortest, up to 0.164 longer (6%); 2,412 off by more than 1e-9 (its absolute 1e-6 tolerance) | — |
| Direct from Karney's α₁ (turned into the body's azimuth) to his point 2, 395 lines | 1.4e-10 (the finite differences of that turn) | 1e-9 |
| `triaxialGeodesicCut` of Karney's geodesics, compared with s₁₂ | cut − s₁₂ ≥ 1.4e-13: no shortest geodesic is past its cut point | ≥ −1e-9 |
| WGS84 cut points from 40° N, 13 azimuths, against the distance where Karney's `Ellipsoid.inverse` first finds a shorter path (bisection) | at most 0.12 µm late; up to 9 cm early (along the parallel, where the cut is a conjugate point) | 10 µm late, 0.5 m early |
| Sphere: cut at πR, `conjugate` | < 1e-6 m | 1e-6 m |
| 3:2:1 and Mimas, both latitude kinds, 32 geodesics: at 0.97 of the cut the inverse returns that geodesic; at 1.03 a shorter one (certified) | all | — |
| 0.15.5 tests (WGS84 against Karney, sphere, both ways, fan of 360, principal sections) | unchanged: 0.5 µm, 0.15 µm, 5e-12 relative | unchanged |

Times per inverse (40 random pairs, one machine, so only roughly comparable):

| Body | 0.15.7 | 0.15.8 | `triaxialGeodesicCut` |
| --- | ---: | ---: | ---: |
| WGS84 | 6.5 ms | 4.6 ms | 11.7 ms |
| 3:2:1 | 15.9 ms | 10.4 ms | 11.3 ms |
| Mimas | 8.3 ms | 4.4 ms | 8.0 ms |

The inverse is faster because a certified first shot skips the second. On the 3:2:1 body the second shot was needed
for 1 of 300 random pairs and the search for none. For 60 pairs placed just past a cut point, the second shot was
needed 13 times and the search once. The search follows 72 coarse geodesics, so it costs several times a plain
inverse.

## #45: no separate entry for the triaxial functions

Bundled sizes (`tools/perf/entry-sizes.mjs`, minified / gzip, bytes):

| Import | 0.15.7 | 0.15.8 | Δ gzip |
| --- | ---: | ---: | ---: |
| `./geodesy` (all of it) | 18,341 / 8,038 | 21,378 / 9,266 | +1,228 |
| `/geodesy Ellipsoid` | 10,247 / 5,152 | 10,247 / 5,151 | 0 |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | 4,161 / 1,726 | 6,332 / 2,632 | +906 |
| `/geodesy triaxialGeodesicDirect` alone | — | 1,999 / 1,094 | — |
| `/geodesy triaxialGeodesicCut` alone | — | 3,524 / 1,781 | — |
| `/guides`, every other entry | unchanged | unchanged | 0 |

The triaxial code is one module with no side effects. Named imports already shake it out: `Ellipsoid` is the same
size to the byte. The shaking test in `tests/unit/triaxial-0155.spec.mjs` checks `Ellipsoid, sphereDistance,
geodesicPolygonArea` and, new, `Ellipsoid, WGS84`, and finds no trace of the triaxial module.

A separate `./geodesy/triaxial` entry would help only an importer that takes all of `/geodesy`
(`import * as geodesy` or a re-export of everything). No site does that. It would cost a new public path, its types
and package-layout tests, and the bodies would still come from `/guides`. So no entry was added and `package.json` is
unchanged. If a site ever needs all of `/geodesy` without the triaxial code, the entry can be added then without
breaking anyone.

## Not done, and why

- **Karney's algorithm itself** (elliptic integrals in Jacobi's coordinates, the hybrid problem and its root
  finding). For the answers here, the certificate gives the same guarantee at a fraction of the code. Precision
  stays that of the integration, about 1e-12 of the radius.
- **Areas and lengths on a triaxial body.** Optional in the brief. Now that "shortest" is certified, a polygon's
  perimeter is a sum of inverses, which a caller can already compute. An area needs its own method: there is no
  Clairaut constant as on an ellipsoid of revolution. No site asked for it, so it was not added.
- **Proof of the theorem in code.** As above: the condition is checked, the theorem is cited.

## For sites

- No site needs to change. Of the local site checkouts, only Solar (`src/features/reference/triaxialCircles.ts`)
  imports a triaxial geodesic. It uses `triaxialGeodesicDirect` to draw circles of a given radius. Such a ring is
  the circle of that geodesic radius only while the radius is no more than `triaxialGeodesicCut(body, centre,
  azimuth).distance` in every direction; beyond that, its points are nearer the centre than the radius. Solar can
  check this or trim the ring, instead of drawing such rings unchecked. A site that prints a "not proved shortest"
  caveat for inverse geodesics can show it only when `shortest` is `false`.
- `shortest` is an added field: code that compared whole result objects (`toEqual`) must include it.
- The docs that still say "not proved to be the shortest" belong to other files and are not changed by this line:
  `docs/integration-contract.md` (the 0.15.5 paragraph), `docs/writers-triaxial-0155.md` ("What is not claimed"),
  `docs/geodesy.md` and `docs/entry-sizes.md`. Updating them is the release's job.

</details>
