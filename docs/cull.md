# 视域裁剪何时值得开启

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

保留完整几何作基线，在相同相机下只替换可见性筛选阶段。

**验收方法**　统计进入绘制的顶点和整帧耗时。若绝大部分几何可见，筛选本身也会占用时间。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas)

<details>
<summary>历史资料 · View culling on more maps (cull line, after 0.14.4)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

This note is for merging into `docs/integration-contract.md` at release. It covers what
`viewGeometry`, `drawRegions` and `paintMapGeometry` leave out of a view, beyond what 0.14.4
describes.

## Maps whose formula is known

`sphereView(projection).frame` (`ViewFrame`) now knows thirteen maps by their formula, not
three. A map is known by what it does: ten points of the turned sphere are projected and
compared with the formula, with the scale the projection reports and the place it gives the
middle of the turned sphere, to a millionth of a pixel and a billionth of the scale. A
projection turned on the canvas (`angle`), mirrored (`reflectX`, `reflectY`), made with other
parameters or with another formula is not known, and is judged as before (by the caps of the
clip rectangle when it resamples finely enough, otherwise by its clip circle alone).

| Kind | Maps | Taken when |
| --- | --- | --- |
| Azimuthal | orthographic, stereographic, azimuthal equal-area, azimuthal equidistant, gnomonic (d3-geo) | the projection has a clip circle (d3's defaults have one); the gnomonic map only under a circle narrower than a quarter turn |
| Pseudocylindrical | Mercator, equirectangular, Equal Earth, Natural Earth 1 (d3-geo); sinusoidal, Mollweide, Eckert IV, Robinson (as d3-geo-projection 4.0.0 computes them) | always |

orbcraft does not import d3-geo-projection: the four formulae are written out step for step as
that package has them, so a map made with it is known by its numbers. Not known, and so not
culled by the formula: transverse Mercator, every conic map (Lambert conformal, Albers,
equidistant conic, conic equal-area), Winkel Tripel, Aitoff, Hammer, Natural Earth 2, and any
other map.

### Why the bounds hold over a whole cap

Everything d3 passes to the clip rectangle of a line or ring whose points a cap holds is the
map of a point of that cap (the points, the points resampling puts on the great-circle arcs
between them, and the points where it cuts those arcs at a clip circle or at the cut of the
map). When the map puts every point of the cap beyond one side of the rectangle, d3 draws only
straight lines between points beyond that side, at any precision including `precision(0)`.

- Azimuthal: a point with turned unit vector (X, Y, Z) goes to s(X)·(Y, Z), with s positive
  and falling as X grows (1 for orthographic, 1/(1+X) stereographic, √(2/(1+X)) equal-area,
  c/sin c equidistant, 1/X gnomonic). Over a cap, x is at least the least Y times s at the
  cap's largest X when that Y is not negative, and times s at its smallest X otherwise; the
  most likewise, and y with Z. The smallest X that counts is that of the clip circle a
  millionth of a radian out, since d3 passes nothing from beyond it.
- Pseudocylindrical: x is the turned longitude times f(latitude) and y is g(latitude), with g
  rising and f even and falling away from the equator. Over a cap that keeps 10⁻⁴ rad clear of
  the poles of the turned sphere and clear of the cut, y lies between g of its least and most
  latitude, and x between its least and most longitude times f at the latitude nearest the
  equator or farthest from it, as the sign of the longitude asks.

The assumptions on s, f and g are checked by a unit test that samples each formula of d3-geo
and d3-geo-projection densely. A relative room of 10⁻¹² is taken on s and f, and a point
counts as beyond a side only a thousandth of a pixel (and a billionth of the scale) clear of it.

## Ring points thinned against the frame

0.14.4 left a polygon whole or out under the frame. Now, under a view without sides (for
example `precision(0)`, or a view that shows most of the globe, as Evo's Equal Earth map at
z2 does) on a known map, a polygon of 64 ring points or more is given
without the runs of ring points whose cap lies beyond one side (`thinFramed`, `capState` 4):
a run is tried from 32 edges and doubled while its cap stays beyond, and is replaced by its two
ends. The edges that enter the rectangle are kept with their ends; the stretch d3 leaves beyond
a side is replaced by another between the same points within the same half plane, so d3 cuts
and closes the outline the same way and the label point (`geoPath.centroid`) is the same. Not
done within 10° of a pole of the turned sphere, for a polygon that the cut or a pole asks
about, or when what is left would wind the other way. `drawRegions` does the same.

Under a clip circle (since 0.15.9, `docs/view-0159.md` §5) a cap the circle holds whole is
thinned too. d3 leaves out a point it takes for the one before it under a circle, and of the
points that stay only the end of a run gets another point before it (the start of the run), so
a run stays whole when its end lies within `TIGHT` of either: d3 keeps or leaves out every point
as it would have. 0.14.4 to 0.15.8 did not thin under a clip circle at all.

## `paintMapGeometry(…, cache, {view})` in `/canvas`

A ninth, optional argument: `{view?: typeof viewGeometry}`. Pass `viewGeometry` from
`/overlays` to have each shape's geometry (after the preview detail) given to d3 as
`view(projection)` gives it; the canvas module does not import `/overlays` itself, so a page
that does not pass it does not load it. A shape of which nothing is drawn is neither painted nor
returned as a hit; hits keep the index of the shape in `shapes`. The view is made once a paint,
when the first shape is not in the cache. A shared `MapGeometryPathCache` keeps that nothing
was drawn of a geometry, so pass the option on every paint that shares a cache, or on none. The
result also counts `culledPaths`. A site that wraps `paintMapGeometry` (Evo's
`mapVectorRendering.ts`) can pass `{view: viewGeometry}` instead of cutting geometries itself.

## Proof

- d3 draws the same path, command for command, of every geometry and of what `viewGeometry`
  leaves of it: 64,000 seeded views (`tests/unit/frame-corpus.mjs`; 512,000 lines and 256,000
  polygons, a third of them with holes or several parts) of all thirteen maps, turned any way,
  at precisions 0, 0.1, 0.7, √½, 2, 4 and 20, with the canvas off the map or the edge of a
  globe across it, and clip circles set by hand in one view of eight. 650 such views are a unit
  test (`tests/unit/frame-maps.spec.mjs`), with 260 more views in which no point of a cap said
  to lie beyond a side projects into the rectangle.
- Each of 21 rules of the new code, weakened in turn, fails a unit test: the probe tolerance,
  azimuthal maps only under a clip circle, the gnomonic circle under a quarter turn, the reach a
  millionth beyond the circle, s at the circle, s at the near edge, the relative room, the sign
  choice for the least and the most product, the 10⁻¹² margins, the pole clearance, the cut,
  f at the nearest and farthest latitude (two ways), g at the southern and northern latitude,
  the longitude half-width of a cap, the thousandth of a pixel, and for thinning the winding
  check, the cap of each run, no clip circle, and the 10° pole rule.
- Gain, Evo's Equal Earth view (390×700, precision 0.7, centre 10 E 30 N; medians of 31
  alternating rounds in Bun): a line of 120,001 points round the world is given to d3 with
  93,562 points at z2 (all of them before; 11.4 → 3.8 ms), 1,768 at z4 (2,016 before), none at
  z6. A disc of 40,001 ring points of 60° at z2 is given 36,687 (all before).
- Size (bun build --minify, d3-geo bundled / external): `viewGeometry` alone 32.6 → 35.0 kB
  (13.1 → 13.9 gzip) / 21.4 → 24.0 kB (8.6 → 9.7); all of `/overlays` 95.8 → 98.2 kB
  (37.2 → 38.2) / 75.6 → 78.3 kB (29.9 → 31.0); `/canvas` 22.7 → 22.9 kB (8.65 → 8.74).

</details>
