# 选择距离与面积模型

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

球面计算给定半径。椭球计算给定长半轴和扁率。三轴天体还要记录主轴顺序。

**验收方法**　以赤道四分之一圈校验单位，再用跨日界线样本校验路径方向。

## 相关入口

[`./geodesy`](guides/map.md#geodesy) · [`./geodesy/triaxial`](guides/map.md#geodesy-triaxial) · [`./guides`](guides/map.md#guides)

<details>
<summary>历史资料 · Geodesy and map guides</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Two entries, both with no dependency beyond `d3-geo` and both independent of the Earth: every function takes the
body explicitly (a sphere by its radius in metres, an ellipsoid by its equatorial radius and flattening).
Positions are `[longitude, latitude]` in degrees, east and north positive; bearings are degrees clockwise from
north; distances in metres, areas in square metres. Nothing changes its inputs.

## `@dajiaohuang/orbcraft/geodesy`

### Sphere

| Function | Purpose | Method and accuracy |
| --- | --- | --- |
| `centralAngle(a, b)` | Angle at the centre, radians | atan2 of cross and dot products (Vincenty's form for a sphere); full precision for points 1e-12° apart and to the spacing of doubles near π for near-antipodes |
| `sphereDistance(a, b, radius)` | Great-circle distance | as above; agrees with the ellipsoid code at f = 0 to 1 µm on 2,000 pairs |
| `initialBearing(a, b)`, `finalBearing(a, b)` | Bearings in [0, 360) | spherical trigonometry; agree with Karney at f = 0 to 1e-8° |
| `sphereDestination(start, bearing, distance, radius)` | Direct problem | agrees with Karney at f = 0 to 1 µm |
| `interpolateGreatCircle(a, b, t)` | Position along the shorter arc | slerp of unit vectors; NaN for antipodal ends |
| `greatCircleLatitudeAt(a, b, lon)`, `greatCircleLongitudesAt(a, b, lat)` | Crossings with a meridian (its half at `lon`) or a parallel | plane of the circle intersected with the meridian plane or the cone of the parallel; checked against tan φ = tan φ2 sin(λ − λ1) / sin(λ2 − λ1) |
| `rhumbDistance`, `rhumbBearing`, `rhumbDestination` | Loxodromes, the shorter way round in longitude | isometric latitude ψ = ln tan(π/4 + φ/2), with the cos φ limit along a parallel; a destination past a pole stops at the pole |
| `sphereArea(object, radius)` | Area of GeoJSON polygons | `d3.geoArea` × R²; agrees with the ellipsoid code at f = 0 to 1e-9 for 300 polygons round poles and across the antimeridian |
| `sphereLength`, `sphereContains`, `sphereCentroid`, `sphereBounds` | Length, containment, centroid, lon/lat box | d3-geo (`geoLength`, `geoContains`, `geoCentroid`, `geoBounds`); a box across the antimeridian has west > east; since 0.15.9 `sphereLength` adds the closing edge of each polygon ring, which `geoLength` leaves out |
| `geodesicCircle(center, radiusMetres, radius, {steps})` | Circle as a polygon | `d3.geoCircle`; every vertex at the radius to 1 mm |
| `wrapLongitude(lon)` | Longitude into [-180, 180) (180 stays 180) | |

**Ring orientation** is d3's throughout, for the sphere and the ellipsoid alike: an exterior ring runs clockwise as
seen from outside the body with north up, holes anticlockwise; a ring the other way encloses the rest of the body.

### Ellipsoid (Karney)

`new Ellipsoid(a, f)` (0 <= f < 1; prolate bodies throw rather than give untested answers), with

- `inverse(from, to) -> {distance, initialBearing, finalBearing, arc}`
- `direct(start, bearing, distance) -> {position, finalBearing, arc}`
- `edgeArea(from, to)`: Karney's S12
- `ringArea(ring)`: geodesic-edged ring, d3 orientation, in [0, 4π c2)
- `c2`: authalic radius squared (surface area 4π c2)

and `geodesicPolygonArea(ellipsoid, polygon | multiPolygon | feature)`, which sums rings as d3 does. `WGS84` is
exported as a plain `{a, f}` for convenience; nothing defaults to it.

Source: C. F. F. Karney, *Algorithms for geodesics*, J. Geodesy 87 (2013) 43–55, doi:10.1007/s00190-012-0578-z,
ported from the structure of GeographicLib (MIT) with sixth-order series in the third flattening; good to round-off
for |f| up to about 1/50.

Measured against 1,000 lines (every tenth) of GeographicLib's `GeodTest-short.dat`
(https://sourceforge.net/projects/geographiclib/files/testdata/, doi:10.5281/zenodo.32156) in
`tests/fixtures/geodesy/geodtest-sample.dat`; the whole 10,000-line file gave the same bounds during development:

- direct: latitude and longitude to 1e-12° (about 0.1 µm), final bearing to 1e-8°;
- inverse: distance to 20 nm (7.5 nm worst on the full file); the bearings it returns lead back to the target to 20
  nm (9 nm worst). Bearings themselves are ill-conditioned near antipodes and not unique at conjugate points, where
  they may differ from the file's by up to 4e-4° for a geodesic of the same length;
- edge areas S12 to 2e-13 × (|S12| + 1e10 m²) for edges shorter than 179° of arc; nearer antipodal they follow the
  bearing's ill-conditioning;
- `c2` matches a 20,000-strip Simpson integral of the ellipsoid's area to 1e-12; an octant is one eighth of it.

## `@dajiaohuang/orbcraft/geodesy/triaxial` (0.15.9)

The triaxial geodesy for the body `triaxialEllipsoid({a, b, c, latitude})` of `/guides` (the one `nightHemisphere`,
`scaleBar` and `triaxialDistortion` take), in one entry; `/geodesy` keeps its three triaxial geodesic functions, and
what is new in 0.15.9 is only here, so importing all of `/geodesy` carries none of it. Method, sources and measured errors:
[geodesy-0159.md](geodesy-0159.md).

| Function | Purpose | Method and accuracy |
| --- | --- | --- |
| `triaxialGeodesicDirect`, `triaxialGeodesicInverse`, `triaxialGeodesicCut` | Geodesics (as in `/geodesy`) | integrated; the inverse certified shortest by the cut point ([geodesy-0158.md](geodesy-0158.md)) |
| `triaxialPolygonArea(body, polygon)` | Area of geodesic polygons, d3 orientation | Gauss map, closed form per radian of the normal's longitude, Green's theorem along the integrated geodesics; 1e-13 against d3 on a sphere, 1e-12 against Karney on spheroids, Legendre's formula for the whole surface |
| `triaxialLength(body, geojson)` | Length along inverse geodesics | sum of the inverse; Karney's triaxial test set to 1e-13 |
| `triaxialSurfaceArea(body)` | Whole surface | trapezoidal rule on the closed form; Legendre's formula to 2e-16 |
| `triaxialGeodesicLine(body, a, b, {steps})` | The inverse geodesic as a LineString | |
| `triaxialGeodesicCircle(body, center, radius, {steps})` | Geodesic circle | correct beyond the cut locus: every vertex at the radius by the shortest path |
| `triaxialRhumbDestination`, `triaxialRhumbInverse` | Rhumb lines: constant azimuth to the body's meridians | Runge-Kutta on the direction field, Newton for the inverse; the ellipsoid's loxodrome on a spheroid to µm; not a straight line on any map of a triaxial body |

## `@dajiaohuang/orbcraft/guides`

| Function | Purpose |
| --- | --- |
| `graticule({step, extent, precision, poleGap})` | Meridians and parallels as GeoJSON `LineString` features with `{kind, value}`, densified to `precision` degrees; extents across the antimeridian (west > east) work |
| `graticuleLabels(lines, {meridianLatitude, parallelLongitude, minSpacingPx, projection})`, `graticuleText(kind, value)` | Label anchors on the sphere and their text (`30°E`, `15°S`, `0°`, `180°`); with `minSpacingPx`, labels whose projected anchors crowd are left out, roundest kept (see [misc-apis.md](misc-apis.md#graticule-labels-thinned-by-spacing-graticulelabels-guides)) |
| `distortion(projection, at)` | Tissot's indicatrix at a position: `h`, `k`, `a`, `b`, `areaScale`, `angularDistortion` (2ω, degrees) and the drawn `ellipse` in pixels; null where the projection does not show the point (clipped, far side of a globe, poles) |
| `localFrame(projection, at)` | Pixels per radian of arc east and north |
| `scaleBar(projection, at, planetRadius \| body, {maxPixels, direction})` | A round distance (1, 2, 5 × 10ⁿ m) and its length in pixels at the position; `isotropic` says whether it holds in every direction; a `triaxialEllipsoid` in place of the radius |
| `tissotIndicatrices(projection, centers, {radius, steps})` | Small circles as polygons, carrying `distortion` at their centres |
| `nightHemisphere(subsolar, {depression, precision, body})`, `terminator(...)`, `solarAltitude(subsolar, at, body)` | Night (or twilight beyond `depression` degrees) for any body from its subsolar point; the body is a sphere or a `triaxialEllipsoid`, the star a point at infinity, no refraction |
| `triaxialEllipsoid({a, b, c, latitude})` | A triaxial body with the caller's radii, planetocentric or planetographic; see [misc-apis.md](misc-apis.md#night-and-scale-bars-on-a-triaxial-ellipsoid-guides) for the method and its error |
| `greatCircleRoute(a, b, {precision})`, `rhumbRoute(a, b, {precision})` | Routes as `MultiLineString`, cut at the antimeridian at the exact crossing latitude, for consumers that draw plain lon/lat (d3 itself needs no cut) |

Distortion is taken numerically: central differences of the full projection (rotation and translation included) with
a step of 1e-5 rad, relative to `projection.scale()`. Tested against closed forms (Snyder, *Map Projections: A
Working Manual*, USGS PP 1395, 1987): Mercator h = k = sec φ, area sec² φ, conformal; Equal Earth area scale 1 and k
from the formulas of Šavrič, Patterson and Jenny (2018) differentiated by hand; orthographic h = cos c, k = 1 and area
cos c on the central meridian; to 1e-6.

## Not supported

- Prolate ellipsoids (f < 0) in `Ellipsoid`; rhumb lines and geodesic circles on an ellipsoid of revolution go through the
  triaxial entry (a = b), not `Ellipsoid`.
- `distortion` and `tissotIndicatrices` measure against a sphere; for a triaxial body (oblate and prolate spheroids
  among them) use `triaxialDistortion` and `groundFrame`, and for indicatrices `triaxialGeodesicCircle` with them (recipe in
  [geodesy-0159.md](geodesy-0159.md)). Scale bars and night take the
  body directly. Geodesics on a triaxial body are integrated, not Karney's elliptic solution; since 0.15.8 the inverse
  is **certified the shortest by the cut-point criterion** (Itoh–Kiyohara 2004, Jacobi): the code checks the criterion
  along the geodesic it computed; the theorem is cited, not proved in code. Where it cannot certify, the answer has
  `shortest: false` (docs/geodesy-0158.md). Containment, centroid and bounds have no triaxial version
  (docs/geodesy-0159.md).
- Placing graticule labels on the edge of a projected frame: labels are anchors on the sphere.

</details>
