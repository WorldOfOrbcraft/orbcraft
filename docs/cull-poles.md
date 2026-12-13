# 极区与裁剪圆

[当前指南 · 视口、矢量绘制与标注](guides/interaction.md) · [手册](README.md)

先判定输入使用平面环还是球面环，再决定如何测试包含关系。

**验收方法**　构造所有顶点都在裁剪圆外、面却覆盖极点的样本，检查填充和洞的方向。

## 相关入口

[`./view`](guides/interaction.md#view) · [`./overlays`](guides/interaction.md#overlays) · [`./canvas`](guides/interaction.md#canvas)

<details>
<summary>历史资料 · Polygons round a pole under a clip circle; plane regions (after the cull line)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

This note is for merging into `docs/integration-contract.md` at release. It covers what
`viewGeometry` and `drawRegions` leave out under a clip circle beyond what `docs/cull.md`
describes.

## Polygons round a pole, or across the edge of a globe

Before, a polygon whose cap held a pole of the turned sphere, or reached the cut of the map, was
given to d3 whole under any clip circle, and so was every polygon that crossed the circle. On an
orthographic globe the two poles of the turned sphere lie on the edge of the globe, so the regions
round them were always given whole: on Warhammer's zoomed globe 35,695 of the 40,629 region points
a frame were given to d3 for regions of which d3 draws nothing.

`capState` now answers 3 under a clip circle for a polygon

- whose cap lies wholly outside the circle and holds a pole or reaches the cut;
- whose cap lies beyond one side of the clip rectangle of a known map (`ViewFrame`) and either lies
  wholly inside the circle while it holds a pole or reaches the cut, or crosses a circle that is half
  the globe (the orthographic map's default circle among them);

and `seamHeld` (which both `viewGeometry` and `drawRegions` already ask for 3) then asks
`circleHeld(view, cap, units)`, new in `caps.ts`, whether everything d3 draws of the polygon is the
map of a point of its cap. `SphereView` gains `turn` (the turned axes and the point of the circle
from which d3 clips), and a cap of polygons (`capOfPolygons`) a seventh number, the least area one
of its polygons encloses clockwise.

### Why it holds

From d3-geo's `clipCircle`, `clip` and `clipRejoin` (3.1):

- A ring wholly inside the circle is written as it is. Of a ring wholly outside it every point is
  hidden: under a circle half the globe or wider d3 writes nothing of it; under a narrower one it
  asks each edge for a passage through the circle where the great circle of the edge meets the
  circle at a longitude between those of its ends, which would be a point of the edge, held by the
  cap, so there is none (an end at a pole is excluded: its longitude says nothing).
- Under half the globe d3 cuts a crossing ring at points of its edges, sorts the crossings along the
  circle from its start (`compareIntersection`), labels them in turn from its reading of whether the
  start lies inside the polygon (`polygonContains`), and joins along the circle by the arcs from each
  crossing it labels to the next. The circle and the cap share one arc; every arc d3 may join along
  lies in the cap except the one across the gap, the stretch of circle outside the cap. d3 takes that
  arc exactly when its reading of the start, flipped for each crossing sorted before the gap, says
  inside. With no crossing at all d3 draws the whole disc when it reads the start as inside, which is
  the same rule with no crossings.
- Everything else d3 passes on is the map of a point of the cap, so `beyondFrame` (or lying outside
  the circle) tells that none of it is drawn.

`circleHeld` follows d3's reading of the start from the turned points: the rings' signed crossings
of the start's half meridian tell how often they go round the axis (d3 adds up longitudes with a sign
of its own across the antimeridian: it reads the southern pole as inside when they go round to the
east), and those below the start's latitude flip it; when they do not go round, d3's area measure
decides, and an area of more than 10⁻¹² sr plus 10⁻¹⁵ sr a point, clockwise as `capOfPolygons`
found it, is clockwise to d3 whatever the turn. Nothing is told where the last digits could change
d3's reading: a point within 10⁻⁴ rad of a pole, within 10⁻⁹ of the start's meridian or its
antimeridian, or (for a crossing ring) within 2·10⁻⁶ rad of the circle; a meridian-plane crossing
within 10⁻⁹ of a pole or 10⁻⁷ of the start's latitude; two circle crossings within 10⁻⁹ of each
other (d3 moves one of a coinciding pair); a circle crossing within 10⁻⁹ of the start's meridian;
and, under a circle that is not half the globe, an edge whose ends lie within 2·10⁻⁶ of one meridian
or of two opposite ones: d3 then asks only their latitudes, on either half of the meridian, and draws
a chord of the circle.

### Proof

- d3 draws the same path, command for command, of every polygon and of what `viewGeometry` leaves of
  it: 100,000 seeded views (`runPolarCorpus` in `tests/unit/frame-corpus.mjs`, 1.2 million polygons)
  of the five azimuthal maps (40% orthographic) and, one view in ten, a pseudocylindrical map, under
  clip circles of 5° to 170° and the default ones, with rings round the poles of the turned sphere
  and of the globe and across the circle, wound either way or twice, with holes and several parts,
  and with few-point rings that put points on a pole, on the start's meridian or its antimeridian
  (under half circles) and edges across a pole. 64,000 of the cull line's views were run again too.
  2,400 such views are a unit test (`tests/unit/circle-poles.spec.mjs`).
- Each of 23 rules, weakened in turn, fails a unit test: the pole clearance, the start's meridian,
  the clearance from the circle, a circle crossing on the start's meridian, the crossings before the
  gap, coinciding crossings, meridian edges under a circle not half the globe, a meridian-plane
  crossing at a pole, at the start's latitude, the area margin, d3's area reading, the area kept in
  the cap and its margin, the meridian-crossing parity and its side of the start's latitude, the
  direction round the axis, the half meridian of the start, the start of the circle (small or not),
  the cap wholly outside the circle, half circles only for crossing caps, `beyondFrame` for them and
  for caps inside, and `circleHeld` itself. One weakening is equivalent and so cannot fail: counting
  the crossings after the gap instead of before, since a polygon crosses the circle an even number of
  times.

### Found on the way, not changed

d3 draws a chord of the clip circle for an edge whose two ends share a meridian (or lie on opposite
ones) under a circle that is not half the globe, when the passage it computes lies on the other half
of that meridian. The rule of `docs/cull.md` that leaves out a polygon wholly outside such a circle,
or wholly inside it and beyond the rectangle, does not look at edges, so such a polygon is left out
although d3 draws the chord. Seen only with ends exactly on the turned meridian of the centre of the
circle, which happens for data on the meridian a globe is centred on (for example a border along
0° on a globe centred at 0°) under a stereographic, equal-area or equidistant map with its default
circle. `runPolarCorpus` keeps points off exact meridians under such circles for that reason. Also
from the cull line: `runCorpus` finds one Mercator view in 20,000 at seeds 3 and 7 (precision 4, no
clip circle) where what is left draws otherwise than the whole; unchanged here. Both are fixed since
(`docs/cull-exact.md`), and the corpus now puts points on exact meridians.

### Gain

Warhammer's globe (`D:/repo/warhammer-atlas/scripts/perf/globe-regions.ts`: the 40 cameras of
`draw.ts`, orthographic, 390×520, full-detail political layers of 2276), run on this branch's source
against `next`'s (Bun, unthrottled, medians of 21 alternating rounds):

| | before | after |
| --- | --- | --- |
| Naggaroth at (14°, 20°, zoom 4.15), points given / written | 7,792 / 0 | 0 / 0 |
| Region points given to d3 a frame | 40,629 | 6,690 |
| of them by regions d3 draws nothing of | 35,695 | 1,756 |
| Points d3 writes a frame | 4,754 | 4,754 |
| `drawRegions` a frame | 7.59 ms | 2.05 ms |

Not giving those regions at all takes 1.24 ms a frame; the rest is `circleHeld` reading the rings.

## Plane-only region drawing

`drawPlaneRegions` and `warmPlaneRegionPaths` (from `/overlays`) take the same
arguments as `drawRegions` and `warmRegionPaths`, but they import nothing from
`caps.ts` or the sphere view. The shared code lives in `regionDraw.ts`, which
takes an injected `RegionSphere` adapter. `drawRegions` passes the sphere
adapter. The plane functions pass `null`.

On plane frames they behave like `drawRegions`: draw calls, labels, hits and
caches were compared call for call over 30,000 seeded views
(`tests/unit/plane-regions.spec.mjs`). Under a sphere projection they draw
geometry unwound and keep their cache entries separate (`'|plain'` key).

Bundle (bun --minify, d3 bundled), with the symbol set Stellaris imports:

| build | min | gzip |
| --- | --- | --- |
| 0.14.4 | 49,284 | 19,458 |
| next before this line | 52,013 | 20,461 |
| drawRegions after both tasks | 54,750 | 21,502 |
| drawPlaneRegions | 34,897 | 13,801 |

Sphere users (`viewGeometry` + `drawRegions`) grow by about 0.1 kB gzip from
the split. Task 1's pole rules add about 1.0 kB gzip.

</details>
