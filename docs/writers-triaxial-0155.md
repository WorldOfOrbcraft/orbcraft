# 点格式与三轴参数

[当前指南 · 地理格式与瓦片](guides/formats.md) · [手册](README.md)

导出点位时明确经纬度约定。无法写入目标格式的三轴参数随数据另附说明。

**验收方法**　回读经纬值并核对主轴顺序，防止接收方默认为地球。

## 相关入口

[`./data/points`](guides/formats.md#data-points) · [`./geodesy/triaxial`](guides/map.md#geodesy-triaxial)

<details>
<summary>历史资料 · Point writers and triaxial bodies (0.15.5)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Four requests, from Homo's eleventh performance round and the 0.15.4 notes: point writers that a page writing points
only can bundle without the rest (#41), quote entities and -0 in the XML writers (#42), distortion, local frames and
geodesics on the triaxial ellipsoid of `triaxialEllipsoid` (#39), and a warning in `docs/bundling.md` about chunk
groups that match file names (#36). Sizes are against the 0.15.4 `dist` (`fb961e9`), bundled with Bun, minified;
bytes are minified / gzip (zlib 9) / brotli.

## Point writers (`/data/points`)

### `writeKmlPoints` and `writeGpxWaypoints` (#41)

They write Point features (and, for KML, Placemarks without a geometry) with the bytes of `writeKml` and `writeGpx`,
and refuse any other geometry with a TypeError that names the full writer. A bundle that imports them by name does
not carry the code of lines, polygons, Multi geometries, routes or tracks.

| Import | 0.15.4 | 0.15.5 | Δ gzip | Δ brotli |
| --- | ---: | ---: | ---: | ---: |
| Homo's: `readGpx, readKml, readPointTable, writeDelimited, writeKml, writeGpx` | 16,130 / 6,196 / 5,580 | 16,467 / 6,317 / 5,701 | +121 | +121 |
| Homo's with the point writers (`writeKmlPoints, writeGpxWaypoints`) | 16,130 / 6,196 / 5,580 | 14,774 / 5,847 / 5,289 | −349 | −291 |
| `writeDelimited, writeKml, writeGpx` | 6,785 / 2,857 / 2,568 | 7,110 / 2,982 / 2,696 | +125 | +128 |
| `writeDelimited, writeKmlPoints, writeGpxWaypoints` | 6,785 / 2,857 / 2,568 | 5,424 / 2,438 / 2,201 | −419 | −367 |
| `readGpx, readKml, readPointTable` | 9,320 / 3,768 / 3,402 | 9,320 / 3,768 / 3,403 | 0 | +1 |
| `/data/points` through `export *` | 17,479 / 6,635 / 5,967 | 18,273 / 6,876 / 6,206 | +241 | +239 |

Homo asked for 1.6 KB brotli back; the point writers give back 0.29 KB of it against 0.15.4 (0.41 KB against the
full writers of 0.15.5). The rest is what writing points takes: the checks of positions and numbers, the escaping
and the document of each format. The full writers grow by 125 B gzip: the quote option, -0, and the document code
the two kinds of writer share.

### `quoteEntities` and -0 (#42)

- `quoteEntities: true` (KML and GPX) writes `"` as `&quot;` and `'` as `&apos;` in text and attributes, as Homo's
  hand-written writers did. The readers give back the same features either way. Default off: the bytes of 0.15.4.
- **Change of behaviour:** a coordinate or height of -0 is written as `0` by `writePointTable`, `writeKml` and
  `writeGpx` (0.15.4 wrote `-0`). It reads back as 0, not -0. Property values and `writeDelimited` cells keep -0:
  they are values, not coordinates, and a site that passes coordinates to `writeDelimited` (Homo's CSV does) writes
  `r.longitude || 0` if it wants 0.

### Evidence (`tests/unit/data-points-write-0155.spec.mjs`)

- Homo's 2,000 random tables (the generator of its `.local/round11/exportcmp.mjs`) and its edge cases, through Homo's
  export code with 0.15.4's writers (`tests/unit/fixtures/pointWriters-0154.ts`, the file at `fb961e9`) and with
  these: CSV, KML and GPX are the same bytes (none of the 2,000 has a coordinate of -0; the edge case with one differs
  by exactly `-0` → `0`).
- The point writers write the same bytes as the full ones, with and without quote entities, on all of them.
- `quoteEntities` writes the bytes of Homo's hand-written writers but for the references to CR, tab and LF that the
  library has always written (`&#13;`, `&#9;`, `&#10;`); `readKml` and `readGpx` give back the same features.
- Homo's own fixture (not in this repository: 54 cases, 36 non-empty exports, 40 rows, run from Homo's checkout):
  all 36 are identical to 0.15.4, and the point writers identical to the full ones.
- The existing round trips (`data-points-write.spec.mjs`) read back -0 coordinates as 0.
- A Bun bundle of the point writers holds no `<outerBoundaryIs>`, `<MultiGeometry>`, `<trkseg>`, `<rte>` or
  `<LinearRing>` and is more than 400 B gzip and brotli smaller; the readers alone carry no writer.

`src/data/points.ts` (outside this line's files) re-exports the two new writers and `XmlWriteOptions`: two lines.

## Triaxial bodies (#39)

The body is the one `nightHemisphere`, `terminator`, `solarAltitude` and `scaleBar` take: `triaxialEllipsoid({a, b, c,
latitude})`, radii in metres and planetocentric or planetographic coordinates.

### `/guides`: `groundFrame` and `triaxialDistortion`

New functions, not parameters, so that `localFrame`, `distortion`, `scaleBar` and `tissotIndicatrices` are unchanged
(their code is that of 0.15.4; the test compares `distortion` with a copy of the 0.15.4 function on 4 projections ×
1,000 positions, equal to the bit).

- `groundFrame(projection, at, body, step?)`: `localFrame` in pixels per metre of ground, along the meridian
  (`north`) and at right angles to it in the tangent plane (`east`). On a triaxial body the parallel is not at right
  angles to the meridian, so `east` is not along it.
- `triaxialDistortion(projection, at, body, radius)`: Tissot's indicatrix of a map of the body at a nominal scale of
  `projection.scale()` pixels per `radius` metres; `h` along the meridian, `k` along the parallel, `a`, `b` the extreme
  scales over every ground direction.

Checked against (worst relative error measured; bound in the test):

| Reference | Measured | Test bound |
| --- | ---: | ---: |
| A sphere as a body, its radius nominal: `distortion` | < 1e-12 | 1e-12 |
| WGS84 in geodetic latitude on Plate Carrée: h = R/M, k = R/(N cos φ) (Snyder 1987, eqs. 4-18, 4-20) | 2.2e-10 | 1e-8 |
| Mimas and a 3:2:1 body, both latitude kinds, 4 projections: a and b as generalised eigenvalues of JᵀJ against the ground metric (surface and Jacobian computed independently), h and k | 1e-9 (equirectangular, Mercator, Robinson) – 9.7e-9 (orthographic) | 1e-6 |
| `groundFrame` applied to 2,000 small ground steps against their projected pixels | ~1e-7 (second-order terms of 1e-6° steps) | 1e-5 |

The error is that of the projection's central differences (`localFrame`, step 1e-5 rad), as on the sphere.

### `/geodesy`: `triaxialGeodesicDirect` and `triaxialGeodesicInverse`

- Direct: fourth-order Runge-Kutta on the geodesic equation of the implicit surface in body-fixed Cartesian
  coordinates (ẍ = −(ẋᵀDẋ / xᵀD²x) Dx), steps of at most 1/1024 of the least radius, each put back on the surface.
- Inverse: Newton's method on azimuth and length, carried through guides on the great ellipse of the two points
  (steps of 10°, coarse integration), from both ends; the shorter answer is taken. Null where neither converges.

| Reference | Measured | Test bound |
| --- | ---: | ---: |
| Sphere: `sphereDestination`, `sphereDistance` (up to 19,000 km) | 0.15 µm | 1 µm, 10 µm |
| WGS84: Karney's direct (`Ellipsoid.direct`, 120 cases up to 19,500 km): position, final azimuth | 0.17 µm, 7e-12° | 10 µm, 1e-8° |
| WGS84: Karney's inverse (`Ellipsoid.inverse`, 120 random pairs): length, initial azimuth | 0.7 µm, 3e-12° | 10 µm, 1e-6° |
| Principal sections of Mimas and a 3:2:1 body (both kinds): quarter and half perimeters a·E(1 − b²/a²) by the AGM | 1e-14 of the length | 1e-10 |
| Joachimsthal's invariant p·d along random geodesics | ~1e-9 | 1e-7 |
| Triaxial inverse, 120 pairs: the geodesic's end against b; the length both ways | 0.95 µm; equal | 10 µm; 1e-9 |
| Triaxial inverse, 8 pairs on the 3:2:1 body: a fan of 360 geodesics from a (an independent integrator) never passes within ε = 1.5·L·1° of b sooner than the found length − 2ε | none | — |

**Superseded in 0.15.8** (docs/geodesy-0158.md): the inverse now returns `shortest`, certified by the cut-point
criterion (Itoh–Kiyohara 2004, Jacobi; the criterion is checked by the code, the theorem is not proved in code;
`shortest: false` where it cannot certify), and `triaxialGeodesicCut` gives the cut point. On Karney's test set, 6 of
4,998 answers of this 0.15.5 inverse were not the shortest. The 0.15.5 text follows.

What is **not** claimed (0.15.5): on a triaxial body the inverse geodesic is not proved to be the shortest. The fan check finds
no shorter geodesic at its resolution, and on ellipsoids of revolution every answer equalled Karney's shortest, but
there is no proof for all pairs; before the guides on the great ellipse and the two ends, plain shooting from the
great-circle guess gave different geodesics from a to b and from b to a (so one of them was not the shortest) for 7
of 60 pairs on the 3:2:1 body and none on Mimas. Near the antipode the inverse may
return null (on a sphere any direction is an answer, and the test accepts either). Poles are refused as starts and
ends (north is not defined there). A WGS84 inverse takes about 5 ms; the direct problem about 0.3 ms.

Not done, and why:

- **Areas and lengths of polygons on a triaxial body.** The edges have no agreed meaning there (geodesics, as
  `geodesicPolygonArea` uses on an ellipsoid of revolution, have no closed form, and their area needs the inverse
  problem to be proved shortest first).
- **Rhumb lines, `geodesicCircle` and the other spherical measures.** A loxodrome of a triaxial body is not used by
  any site, and the circle needs the direct problem only, which could be added, but no site asked.
- **`tissotIndicatrices` and `scaleBar` with `triaxialDistortion`.** `scaleBar` already takes the body (0.15.4);
  `tissotIndicatrices` draws on the sphere of directions and was left as it is.
- **Karney's triaxial algorithm (2024).** It would give the shortest geodesic everywhere; it is a much larger piece of
  work than this line.

### Sizes

| Import | 0.15.4 | 0.15.5 | Δ gzip |
| --- | ---: | ---: | ---: |
| `/guides` through `export *` | 9,238 / 4,018 / 3,674 | 10,294 / 4,382 / 3,978 | +364 |
| `/guides distortion` | 973 / 569 / 535 | 973 / 569 / 532 | 0 |
| `/guides localFrame` | 573 / 371 / 337 | 573 / 371 / 333 | 0 |
| `/guides scaleBar` | 1,182 / 682 / 622 | 1,182 / 681 / 621 | −1 |
| `/guides tissotIndicatrices` | 1,553 / 900 / 818 | 1,553 / 900 / 817 | 0 |
| `/guides triaxialDistortion, groundFrame` | — | 1,609 / 850 / 776 | new |
| `/geodesy` through `export *` | 14,120 / 6,525 / 5,916 | 18,341 / 8,038 / 7,223 | +1,513 |
| `/geodesy Ellipsoid` | 10,247 / 5,154 / 4,628 | 10,247 / 5,152 / 4,647 | −2 |
| `/geodesy sphereDistance` | 530 / 354 / 331 | 530 / 356 / 331 | +2 |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | — | 4,161 / 1,726 / 1,529 | new |

`tests/unit/triaxial-0155.spec.mjs` bundles `dist` and checks that `distortion`, `localFrame`, `scaleBar`,
`tissotIndicatrices`, `Ellipsoid`, `sphereDistance` and `geodesicPolygonArea` imported by name carry none of the new
code, and that the new functions bring it.

## Chunk groups that match file names (#36)

`docs/bundling.md` has a section, "Chunk groups that match a file name": a group that tests `/points/` or `/data/`
also takes `dist/data-points.js`, so a module the site loads with `import()` lands on the first screen. It gives a
`manualChunks` that tests the module's path anchored on the owning directory, leaves the library's files alone and
judges parts of `splitModules()` by `splitSource(id)` / `isSplitPart(id)`.

</details>
