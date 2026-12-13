# 三轴测量入口

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

从 `geodesy/triaxial` 导入三轴计算，统一轴长和输出长度的单位。

**验收方法**　把三个半轴设成相同值，与同半径球面结果对照，再逐步增加轴差。

## 相关入口

[`./geodesy/triaxial`](guides/map.md#geodesy-triaxial) · [`./geodesy`](guides/map.md#geodesy)

<details>
<summary>历史资料 · Triaxial measures and their entry (0.15.9: #44, #39, #45; #43 and #18 checked)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

## What changed

- **New entry `@dajiaohuang/orbcraft/geodesy/triaxial`** (#45; `src/geodesy/triaxialEntry.ts`, `dist/geodesy-triaxial.js`).
  It holds the triaxial geodesy: the geodesics of 0.15.5–0.15.8 (`triaxialGeodesicDirect`, `triaxialGeodesicInverse`,
  `triaxialGeodesicCut`, the same function objects as `/geodesy`'s) and the new measures below. `/geodesy` keeps
  exporting what it had; **what is new is only in the new entry**, so an import of all of `/geodesy` carries none of
  it (sizes below). The body is still `triaxialEllipsoid` from `/guides`, the one `nightHemisphere`, `scaleBar`,
  `groundFrame` and `triaxialDistortion` take: as all of `/geodesy`, the entry rests on d3-geo and the core types alone
  (`tests/unit/geodesy.spec.mjs` checks that every module of `src/geodesy` imports nothing else, and
  `tests/unit/guides.spec.mjs` that `/guides` takes nothing of `/geodesy` but the sphere).
- New in that entry (#44):

| Function | Returns |
| --- | --- |
| `triaxialPolygonArea(body, polygon \| multiPolygon \| feature)` | `{value, shortest}`: square metres; d3 orientation and ring summing, as `geodesicPolygonArea`; null where an edge has no geodesic |
| `triaxialLength(body, geojson)` | `{value, shortest}`: metres along the inverse geodesic of every segment, polygon rings included |
| `triaxialSurfaceArea(body)` | the whole surface, square metres |
| `triaxialGeodesicLine(body, a, b, {steps})` | `{line, distance, shortest}`: the inverse geodesic as a LineString of `steps` + 1 equally spaced positions |
| `triaxialGeodesicCircle(body, center, radius, {steps})` | a Polygon of the points at the radius by the shortest path, correct beyond the cut locus; null when the disc covers the whole body |
| `triaxialRhumbDestination(body, start, azimuth, distance)` | the end of a rhumb line (stops at a pole, as `rhumbDestination`) |
| `triaxialRhumbInverse(body, a, b)` | `{distance, azimuth}` of the rhumb line from a to b; null where Newton's method does not converge |

  `shortest` is true when every edge's geodesic was certified shortest by `triaxialGeodesicInverse` (0.15.8's
  cut-point criterion); the measure is then that of the polygon with shortest edges. False means the edges are
  geodesics joining the vertices that were not shown to be shortest.
- **Change of behaviour, `sphereLength`** (found by the new tests): d3's `geoLength` leaves out the closing edge of
  every ring of a polygon (it streams a ring without its last position: `geoLength` of the 10° square is 3 sides).
  `sphereLength` said "the perimeters of polygons included"; it now adds the closing edges, so a polygon measures as
  its closed LineString. LineStrings are unchanged. A site that measured polygon perimeters with `sphereLength` gets
  larger, correct numbers.
- `aim` in `src/geodesy/triaxial.ts` takes the curve to shoot as a function (the rhumb inverse shoots with it too);
  the internal helpers of that module are exported for the new modules (not from any entry).

## Methods and their sources

**Area** (`src/geodesy/triaxialMeasure.ts`). Gauss's map sends a surface point to its unit normal n. On a convex body
it is one-to-one, keeps the orientation and shrinks area by the Gaussian curvature, dΩ = K dA. With p = E n / √(nᵀEn),
E = diag(a², b², c²), K = (nᵀEn)² / (a²b²c²) (the curvature of the ellipsoid, e.g. do Carmo, *Differential Geometry of
Curves and Surfaces*, §3.3, written in the normal), so area = ∫∫ a²b²c² / (nᵀEn)² dΩ over the normals. In the normal's
longitude λ and s = sin φ, nᵀEn = P − Q s² with P = a² cos² λ + b² sin² λ, Q = P − c², and the area from the south pole
of the normals to s per radian of λ is elementary:

  A(λ, s) = a²b²c² [F(s) + F(1)], F(s) = (s / (P − Q s²) + (s / P) h(Q s² / P)) / (2P),

with h(t) = atanh(√t)/√t (t > 0), atan(√−t)/√−t (t < 0), 1 at 0 (∫ ds / (P − Q s²)² by parts). On a sphere this is
R²(1 + s). By Green's theorem a ring clockwise as seen from outside (d3's orientation) encloses ∮ A dλ, modulo the
whole surface, which also settles rings round a pole (as `Ellipsoid.ringArea` brings its sum into [0, total)).

- Along an edge, λ and s are those of the normal at the geodesic's point; the geodesic is the one
  `triaxialGeodesicInverse` finds, integrated as `triaxialGeodesicDirect` integrates it, and ∫ A λ′ dt is summed by
  Boole's rule over 4k steps of at most 1/1024 of the least radius. λ′ is from the velocity: n ∝ Dx, so
  λ′ = (gᵢ g′ⱼ − gⱼ g′ᵢ)/(gᵢ² + gⱼ²) with g = Dx, g′ = Dv.
- λ′ grows as the inverse of the distance from the axis of the normals' poles. The z axis is not special: x and y are
  principal axes too, so the same closed form holds with the radii turned cyclically. Each ring is measured in the
  gauge (x, y or z) whose poles it passes farthest from. An edge that still passes within 0.1 rad of them is integrated
  again by Boole's rule on pieces halved until Boole and Simpson agree. The inverse leaves up to a micrometre between an
  edge's computed end and the next vertex; near a pole that gap turns λ a lot, so A·Δλ across it is added at every
  vertex. Without it, a triangle 10⁻⁵° from all three axes erred by 5e-8; with it, 3e-13.
- The whole surface: ∫₀^2π A(λ, 1) dλ by the compensated trapezoidal rule, which converges geometrically for this
  periodic analytic integrand (doubled from 32 points until it settles, at most 4,096).

**Length** is the sum of the inverse's distances. **`triaxialGeodesicLine`** integrates the inverse geodesic in
`steps` pieces.

**Circles.** The points at geodesic distance r from a centre are the ends of the geodesics of length r that are still
shortest there: the cut point in that direction (`triaxialGeodesicCut`, 0.15.8) comes no sooner than r. The circle is
sampled at `steps` azimuths with the cut-point watch of 0.15.8. Where the cut point comes sooner, no point of the circle
lies in that direction. The ring leaves those azimuths out and goes on from the points where the circle meets the cut
locus, found by bisection on the azimuth. The geodesics on the two sides of the excluded azimuths end there at the same
point: they are mirror geodesics meeting on the cut locus (Itoh–Kiyohara 2004; Jacobi; as in docs/geodesy-0158.md).
The arcs are joined into rings by matching those end points. If the far side of the disc splits in two, there is one
ring per piece. d3's `geoArea` sums rings as separate areas, so it does not give such a disc's area; none of the tested
cases split. Limits: azimuth sampling can miss an excluded range narrower than the spacing, or a reached one.

**Rhumb lines** (`src/geodesy/triaxialRhumb.ts`). *Definition:* a curve that crosses every meridian of the body's
coordinates at the same angle. Its direction is everywhere the azimuth α, measured clockwise from north (the direction
in which latitude grows along the meridian) in the tangent plane, as the geodesic functions measure azimuths. On an
ellipsoid of revolution this is the ordinary loxodrome. On a triaxial body it is well defined, but three properties of
the sphere's rhumb line do not carry over:

- The parallels are not at right angles to the meridians, so azimuth 90° gives the orthogonal trajectory of the
  meridians, not a parallel.
- No map draws every rhumb line straight: there is no conformal map with straight meridians and parallels.
- The curve depends on the kind of latitude (planetocentric meridians are plane sections, planetographic ones are not).

**Substitutes:** for a line straight on a map of the body's coordinates, `rhumbRoute` of /guides on the longitudes and
latitudes; for the shortest path, the geodesic.

*Method:* fourth-order Runge-Kutta on the direction field, with steps of at most 1/1024 of the least radius and every
stage put back on the surface. Near a pole the steps shrink to a quarter of the distance from the axis; a line that
reaches the pole stops there. The inverse is Newton's method on azimuth and length (the `aim` of the geodesic inverse),
started from the sphere's rhumb line between the same coordinates (the shorter way round in longitude).

## Evidence (`tests/unit/geodesy-triaxial-0159.spec.mjs`)

| Check | Measured | Test bound |
| --- | ---: | ---: |
| Area, unit sphere, both latitude kinds, 60 random polygons (3–7 vertices, up to 40°, across the antimeridian), against d3's `geoArea` | 2.4e-13 relative | 1e-9 |
| Area, WGS84 and an f = 1/50 spheroid (planetographic), 40 random polygons plus a hole, a polar cap, its complement and a MultiPolygon, against Karney's `geodesicPolygonArea` | 2.7e-14 (WGS84), 1.0e-12 (f = 1/50) | 1e-9 |
| Whole surface of 3:2:1, Cayley, Mimas, Miranda against Legendre's elliptic-integral formula (Carlson R_F, R_D in the test) | ≤ 2.2e-16 | 1e-13 |
| Halves by the three principal sections (geodesics), each body, both latitude kinds | ≤ 1e-13 | 1e-11 |
| Additivity (a quadrilateral split by a diagonal), a ring and its reverse summing to the whole | ≤ 1e-12, ≤ 1e-13 | 1e-11, 1e-12 |
| A triangle d = 1°, 0.01°, 0.001°, 10⁻⁵° from +x, +y and +z on the unit sphere, against d3 | ≤ 3e-13 | 1e-11 |
| A polar cap on 3:2:1 and its halves along the xz plane | 2e-14 | 1e-11 |
| Length of 40 of Karney's shortest geodesics (Zenodo 12510796, the 0.15.8 sample) as one MultiLineString, against Σ s12 | 2.1e-14 (radii ≈ 1) | 4e-10 |
| Length on a sphere (`sphereLength`) and WGS84 (sums of Karney's inverse), 10 three-segment lines each | 0.25 µm, 0.23 µm | 10 µm, 0.1 mm |
| `triaxialGeodesicLine` points against `triaxialGeodesicDirect` at the fractions | < 1e-10 | 1e-10 |
| Circle on a sphere: every vertex at the radius (`sphereDistance`), radii 1 km – 19,000 km; null at 21,000 km | < 1 µm | 1 µm |
| Circle on 3:2:1 from (20°, 30°) at 0.999 × the least cut distance, between the least and greatest, and at 0.995 × the greatest: every vertex at the radius by the inverse, certified shortest | 1e-12 (1e-8 at the points on the cut locus) | 1e-7 |
| The same radii, a ring of plain `triaxialGeodesicDirect` ends | falls short of the radius by up to 2.16 (radii ≈ 1–3) | > 0.1 |
| Rhumb, sphere, 20 random pairs: `rhumbDistance`, `rhumbBearing`, `rhumbDestination` | 4.3e-13 relative, 5e-13°, 2.4 µm | 1e-9, 1e-7°, 1 mm |
| Rhumb, WGS84 geodetic: Δλ = tan α Δψ (ψ the ellipsoid's isometric latitude), s = ΔM / cos α (ΔM by Karney's inverse along the meridian) | 1.2 µm, 1e-11° | 10 µm, 1e-9° |
| Rhumb, 3:2:1 and Mimas, both kinds: an independent integration in latitude of dλ/dφ = \|T_φ\| sin α / (α_λ cos α − β_λ sin α) and ds/dφ; the destination at that length, and the inverse back | < 1e-9 of a | 1e-9 relative, 1e-7° |
| Indicatrices composed (recipe below) on Mimas, equirectangular: the drawn circle's width against `triaxialDistortion`'s k | 0.18% (the 2.5° circle is not infinitesimal) | 2% |

Times (one machine, rough): an area of a random polygon with 3–7 vertices takes 5–10 ms, mostly in the inverses. A
64-vertex circle with no cut locus takes about 13 ms; a circle beyond the cut locus takes 0.25–0.5 s (bisections). A
rhumb inverse takes 24 ms on WGS84, 38 ms on Mimas and 115 ms on 3:2:1.

## #45: sizes

Bun, minified / gzip (zlib 9), d3 external, against 0.15.8 (`b15097e`, `bun run build:lib`), bytes:

| Import | 0.15.8 | 0.15.9 | Δ gzip |
| --- | ---: | ---: | ---: |
| `./geodesy` (all of it) | 21,378 / 9,266 | 21,741 / 9,419 | +153 |
| `./guides` (all of it) | 12,556 / 5,360 | 12,556 / 5,360 | 0 |
| `/geodesy sphereLength` | 331 / 255 | 679 / 410 | +155 |
| `/geodesy Ellipsoid`, `sphereDistance`, `triaxialGeodesicDirect`, `triaxialGeodesicCut` | 10,247 / 5,151; 530 / 355; 1,999 / 1,094; 3,524 / 1,781 | 10,247 / 5,151; 530 / 355; 1,999 / 1,093; 3,524 / 1,780 | 0, 0, −1, −1 |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | 6,332 / 2,632 | 6,345 / 2,641 | +9 |
| `/guides distortion`, `tissotIndicatrices`, `scaleBar, nightHemisphere`, `triaxialDistortion, groundFrame` | 973 / 569; 1,553 / 900; 1,578 / 888; 1,609 / 850 | 973 / 569; 1,553 / 901; 1,578 / 888; 1,609 / 850 | 0, +1, 0, 0 |
| `./geodesy/triaxial` (all of it) | — | 14,883 / 6,111 | new |
| `/geodesy/triaxial triaxialGeodesicDirect` | — | 1,999 / 1,094 | new |
| `/geodesy/triaxial triaxialGeodesicInverse` | — | 6,055 / 2,537 | new |
| `/geodesy/triaxial triaxialPolygonArea` | — | 9,514 / 4,079 | new |
| `/geodesy/triaxial triaxialLength` | — | 6,685 / 2,796 | new |
| `/geodesy/triaxial triaxialSurfaceArea` | — | 544 / 344 | new |
| `/geodesy/triaxial triaxialRhumbDestination, triaxialRhumbInverse` | — | 3,770 / 1,585 | new |
| `/geodesy/triaxial triaxialGeodesicCircle` | — | 3,905 / 1,971 | new |

- All of `/geodesy` grows by 153 B gzip: the `sphereLength` fix (+155 B for an import of `sphereLength` alone, the walk
  over the polygons' rings) and the `aim` change below, compressed together. None of the new triaxial code is in it.
- The geodesic inverse grows by 9 B: `aim` now takes the curve to shoot as a function, which the rhumb inverse shares
  instead of carrying a copy (about 0.4 kB).
- `tissotIndicatrices` +1 B is gzip noise: its bundle holds the same functions.
- Every other import is the same size, within 1 B.

The shaking tests (`bundles (dist)` in the spec) bundle `dist` as a site's bundler does. All of `/geodesy` and all of
`/guides` hold no trace of the area or circle code. Each named import from the new entry leaves out the others
(`triaxialGeodesicDirect` carries neither area, circle nor rhumb; the rhumbs carry no area or circle; the area no
circle or rhumb; the circle no area or rhumb). The entry's three geodesic functions are the same function objects as
`/geodesy`'s (`toBe`), and it exports nothing else but the new functions.

## Checked, already done

- **#43 `measureUnitBounds` refinement:** done in 0.15.6 (`lib-proj-0156`, merge `3078a59`, commit `6cead7c`). Since
  then `src/projections/bounds.ts` climbs from the four farthest whole-degree points by steps from 0.5° down to 10⁻⁹°
  (see its comment: "before, the whole degrees alone fell short by up to 3.7 · 10⁻⁵ of the extent (Bonne's southern
  edge)"). The definitions in `src/projections/by-id/*.ts` carry the refined numbers, and a unit test measures them
  again (docs/proj-0156.md). Nothing to do.
- **#18 `nightHemisphere`, `scaleBar` on a triaxial body:** done in 0.15.4–0.15.5. Both take a `triaxialEllipsoid`
  (`options.body` in `src/guides/terminator.ts`; the second argument of `scaleBar` in `src/guides/scaleBar.ts`), as do
  `terminator` and `solarAltitude`, tested in `tests/unit/guides-triaxial.spec.mjs` (docs/misc-apis.md). The same body
  object is the one every function of the new entry takes (#39: "the same ellipsoid"). Nothing to do.
- **#39** was half done in 0.15.5 (`groundFrame`, `triaxialDistortion` for `localFrame` and `distortion`,
  docs/writers-triaxial-0155.md). This line adds the rest of `/geodesy`'s functions that have a meaning on a triaxial
  body: distance, destination and bearings were the 0.15.5 inverse and direct problems; now also length, area, the
  interpolated line, rhumb lines and the circle. Tissot's indicatrices of a map of the body are composed from the circle
  and `triaxialDistortion` (recipe below): a `/guides` function for them would make `/guides` depend on the triaxial
  geodesy, which its layering test forbids, and growing all of `/guides` by the circle code for it was not worth it.

## Not done, and why

- **`sphereContains`, `sphereCentroid`, `sphereBounds`, `greatCircleLatitudeAt` / `LongitudesAt` on a triaxial body.**
  - Containment and bounds: a polygon with geodesic edges contains a point when its normal (or direction) lies inside
    the image of the ring. `geoContains` and `geoBounds` on the ring densified by `triaxialGeodesicLine` give the
    answer to the densification. An exact version needs a crossing test against each geodesic, which no site asked
    for.
  - Centroid: there is no agreed definition on a non-spherical body (the mean of the surface points is inside the
    body).
  - The crossings: these are closed forms of the great circle with no triaxial counterpart.
- **Karney's elliptic-integral algorithm (2024)** is still not implemented. The integration with the cut-point
  certificate gives the same guarantee for the answers here (docs/geodesy-0158.md).
- **d3's area of a disc whose boundary splits** (two rings): d3 sums rings as separate areas.
  `triaxialPolygonArea` measures each ring the same way. A split circle is returned honestly as two rings.

## Recipe: indicatrices of a map of a triaxial body

```js
import {triaxialDistortion, triaxialEllipsoid} from '@dajiaohuang/orbcraft/guides'
import {triaxialGeodesicCircle} from '@dajiaohuang/orbcraft/geodesy/triaxial'

const indicatrices = centers.map(center => ({type: 'Feature',
  properties: {center, distortion: triaxialDistortion(projection, center, body, radius)},
  geometry: triaxialGeodesicCircle(body, center, radius * 2.5 * Math.PI / 180, {steps: 48})}))
```

## For sites

- **Solar** (`src/features/reference/triaxialCircles.ts`) draws circles with `triaxialGeodesicDirect` and can replace
  that code with `triaxialGeodesicCircle` from `@dajiaohuang/orbcraft/geodesy/triaxial`. That makes rings beyond a cut
  point correct (no vertex nearer than the radius), and the local cut check and ring-trimming code can be deleted.
  Indicatrices of Mimas or Miranda: the recipe above. Nothing changes for code that keeps importing from `/geodesy`.
- A site that measures polygon perimeters with `sphereLength` now gets the closing edges (see above). LineStrings are
  unchanged.
- No other site imports triaxial code.

## Files outside this line

None. `package.json` gains the export `./geodesy/triaxial`; `src/guides` is unchanged.

</details>
