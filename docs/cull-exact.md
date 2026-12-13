# 对照完整路径定位漏绘

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

用同一投影、精度和裁剪范围分别画完整路径与候选路径。

**验收方法**　逐项比较外环、洞和轮廓边缘。保守保留不确定的要素，再缩小差异范围。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas)

<details>
<summary>历史资料 · Culled geometry drawn as d3 draws the whole (after the poles line)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

This note is for merging into `docs/integration-contract.md` at release. It closes the cases that
`docs/cull-poles.md` lists under "Found on the way, not changed", and one found since. In each, what
`viewGeometry`, `drawRegions` or `createRegionPainter` gave d3 drew otherwise than the whole.

## A line cut at a point on the cut of a map (0.14.4)

`runCorpus` found one Mercator view in 20,000 at seeds 3 and 7 (precision 4, no clip circle). Both are
a line that runs from a point to the south pole and on to the north pole, where the south pole lies on
the antimeridian of the turned sphere. The rule is `cutLine` in `viewGeometry.ts`, unchanged since
0.14.4 (9dc971d draws the same two views wrong).

From d3-geo's `clipAntimeridianLine` (3.1): when an edge crosses the antimeridian, d3 moves an end that
lies within 10⁻⁶ rad of it off it (`lambda1 -= sign1 * epsilon`) and keeps that moved longitude as
`lambda0` for the next edge. In the whole line the edge to the south pole crosses the cut, the pole is
moved to 179.99994°, and the edge on to the north pole crosses nothing. Cut at the pole, the part starts
there unmoved: the next edge has longitudes exactly 180° apart, d3 reads it as passing a pole
(`abs(delta - pi) < epsilon`) and draws a line down the map.

Now a part never starts at a point that d3 may take for one on the cut of a map without a clip circle:
within 2·10⁻⁶ rad of the turned antimeridian, or of a pole of the turned sphere, where the turned
longitude says nothing (`onCut`). The stretch before it is kept instead.

## Edges along the meridian of the centre of a clip circle

Under a clip circle that is not half the globe, d3's `clipCircle` asks an edge whose two ends lie on the
same side of the circle for a passage through it, unless the codes of the two ends share a bit. On the
great circle through the centre of the circle and the poles of the turned sphere (turned longitude 0
or 180°), the last digits put the two ends on either side of it, their codes share none, and d3 reads
the edge by the latitudes of its ends alone (`meridian`), or by longitudes that run the other way
round: it draws a chord of the circle that need not be the map of any point of the edge. On any other
meridian the ends share a bit, or the passage lies on their own half and is a point of the edge. This
is data on the meridian a globe is centred on, such as a border along 0° on a globe centred at 0°,
under a stereographic, equal-area or equidistant map with its default circle.

`chordFree(view, units)` and `lineChordFree(view, unit, first, last)` (in `caps.ts`) are false when
both ends of an edge lie within 2·10⁻⁶ rad of that great circle. Before anything is left out under
such a circle:

- `cutLine` keeps a stretch that has such an edge;
- a polygon that the cap would leave out (`capState` 0) is given whole when its rings have one, in
  `viewGeometry` and in `drawRegions` (`sphereGeometry`, and `sphereSeen` for `createRegionPainter`);
- a thinned polygon is given whole when thinning would make one (it joins two points on that
  meridian); `thinPolygons` leaves points within 10° of a pole, so edges across a pole are never made;
- `createRegionPainter` keeps a border arc that has one.

An edge across a pole, between opposite meridians, is left to the rules for poles: a polygon whose cap
holds a pole of the turned sphere goes to `circleHeld`, which already declines edges along a meridian,
and a line that comes within 10⁻⁴ rad of such a pole is always given to d3.

## A point on a clip circle a hair wider than half the globe (poles line)

`circleHeld` (new in the poles line) took a circle within 5·10⁻⁷ of a cosine of 0 as half the globe,
and asked a ring for clearance from the circle only at a crossing. d3 shows what lies within the cosine
of the angle: under `clipAngle(90.000001)` (cosine −1.7·10⁻⁸) a point at 90° to the last digit is shown,
so the ring crosses there although no edge crosses the plane. Now, under half the globe, every point of
a ring must lie more than 2·10⁻⁶ rad from the circle.

## Proof

- d3 draws the same path, command for command, of every geometry and of what `viewGeometry` leaves of
  it, at 0 differences: `runCorpus` 20 seeds × 64,000 views (1.28 million views, 10 million lines,
  5 million polygons), `runPolarCorpus` 20 seeds × 100,000 views plain and 20 × 100,000 with
  sharpness 0.6 (48 million polygons), each with a fifth of the geometries on exact meridians and
  poles; and the plane corpus of `plane-regions.spec.mjs` 20 seeds × 30,000 views (`PLANE_SEED`).
- The corpora no longer keep points off exact meridians. `meridional` and `meridionalRing` in
  `frame-corpus.mjs` make lines and rings on the geographic meridian of the centre of a view and the
  one opposite, on meridians of the turned sphere (0, 180, ±90 and others) and the ones opposite, and
  on the poles of both, with slivers whose only long edges run along a meridian. `runCorpus` and
  `runPolarCorpus` take `meridians`, the share of such geometries (0 by default, so the seeded tests
  that came before keep their numbers).
- `tests/unit/cull-exact.spec.mjs` holds each case and 2,500 views with half the geometries on exact
  meridians. Each of 15 weakenings fails it: `onCut`, its pole clause and its tolerance; the stretch
  check in `cutLine`; the polygon check in `viewGeometry` and its early return; the thinning check in
  `viewGeometry`; the same three in `drawRegions` and the one in `sphereSeen`; the border arcs of
  `createRegionPainter`; `chordEdge` and its tolerance; the clearance of every point in `circleHeld`.

## Cost

Without a clip circle and under half the globe nothing new is asked but `onCut` of a point where a
part of a line would start. Under other circles the rings of a polygon are read once more where it
would be left out or thinned.

</details>
