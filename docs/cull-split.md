# 按公式注册裁剪规则

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

只加载调用方选中的投影，完成注册后再计算视域。

**验收方法**　从空注册表开始切换两种公式，检查二次切回时边界是否稳定。

## 相关入口

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Map formulas registered one map at a time</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Since 0.15.0 the view culling of `/overlays` (`viewGeometry`, `drawRegions`, `warmRegionPaths`,
`createRegionPainter` and what is built on them) knows thirteen maps by their formula
(`sphereView(projection).frame`, docs/cull-exact.md): it leaves out what the formula puts beyond
one side of the clip rectangle, which is most of what lies off a map drawn at `precision(0)` and
the ring points of polygons on a map without sides. Until this change all thirteen formulas were
written into `overlays/caps.ts`, so every bundle of the culling carried them, whatever maps the
site draws. Now each formula is a unit of its own, a `ProjectionFrame`, and the culling knows the
maps whose frame has been registered. Released in 0.15.3; the contract is in
`docs/integration-contract.md`, "Added in 0.15.3".

## What a site does

Nothing, when it makes its projections with `createProjection` (directly or through
`mountMapView`): `createProjection` registers the frame of each map it makes, in the realm where
it makes it (a worker that makes its own projection registers in that worker). Every site of
2026-12-10 (Warhammer, Azeroth, Homo, Evo, Arda) makes its maps this way, so the culling and what
it gives d3 are those of 0.15.2.

A site that makes a d3 projection itself and gives it to the culling registers the frames of the
maps it draws, once, before drawing:

```ts
import {registerProjectionFrame, equalEarthFrame, orthographicFrame} from '@dajiaohuang/orbcraft'
import {mollweideFrame} from '@dajiaohuang/orbcraft/projections'

registerProjectionFrame(equalEarthFrame, orthographicFrame, mollweideFrame)
```

`registerExtendedProjections`, `register()` of an entry `/projections/<id>` (and
`registerProjection` of any definition with a `frame`) register the frames of the definitions they
register.

## Interface

- `ProjectionFrame` (`.` and `/projections`): `{shape: 'azimuthal' | 'pseudocylindrical', raw(lambda, phi)}`.
  `raw` is the map's formula as d3 writes a raw projection: turned longitude and latitude in
  radians to x and y in units of the scale, y up. `shape` is what the culling takes the formula
  to be:
  - `azimuthal`: a point whose turned unit vector is (X, Y, Z) goes to s(X)·(Y, Z), s positive
    and falling as X grows; known only under a clip circle, and only where s is positive at the
    circle (the gnomonic map under a circle narrower than a quarter turn);
  - `pseudocylindrical`: x = λ·f(φ), y = g(φ), g rising, f even and falling away from the equator.
- `registerProjectionFrame(...frames)` (`.` and `/projections`): make the culling know maps by
  these formulas. Registering a frame twice changes nothing. Registration is global to the realm
  and cannot be undone.
- `registeredProjectionFrames()` (`.` and `/projections`): the registered frames, the azimuthal
  ones first, each kind in the order registered.
- `ProjectionDefinition.frame?: ProjectionFrame`: the frame of a definition.
  `registerProjection(definition)` and `createProjection(id, ...)` register it.
- The thirteen frames, each a constant that a bundler leaves out where nothing reads it:
  - from `.` (and re-exported from `/projections`), carried by the core five definitions:
    `equalEarthFrame`, `mercatorFrame`, `orthographicFrame`, `equirectangularFrame`,
    `naturalEarthFrame`;
  - from `/projections`, carried by the catalogue's definitions of the same maps:
    `stereographicFrame`, `azimuthalEqualAreaFrame`, `azimuthalEquidistantFrame`,
    `gnomonicFrame`, `sinusoidalFrame`, `mollweideFrame`, `eckert4Frame`, `robinsonFrame`.

  The formulas of the core five are d3-geo's own raw projections. Those of the four azimuthal maps
  of the catalogue are the raw functions on which the catalogue writes those maps with d3's
  `geoProjection` (`src/projections/azimuthal.ts`, d3-geo 3.1.2 operation for operation, so d3's
  numbers to the bit: `tests/unit/frame-maps.spec.mjs` compares them with d3's raw projections),
  not d3's functions, so that a lazy `/projections/<id>` takes none of d3's azimuthal code into
  the importer's chunk of d3-geo; a map d3 makes itself is known by them all the same, since a
  map is known by the points it gives, not by the identity of its formula. Sinusoidal, Mollweide,
  Eckert IV and Robinson are written as d3-geo-projection 4.0.0 has them, step for step, with
  their constants written out (bit for bit the same as 0.15.2's and as d3-geo-projection's over a
  million samples each).

  Each of the eight lives with the definition that carries it, in `src/projections/by-id/<id>.ts`,
  so `register()` of `/projections/<id>` registers that map's frame and its bundle carries that
  formula and no other (`tests/unit/frame-split.spec.mjs`).

## What the culling does

`sphereView(projection).frame` is the clip rectangle under the first registered frame whose
formula the projection matches at ten points, as before: azimuthal frames are tried only under a
clip circle, and the projection's scale, translate, rotation and clipping are taken from the
projection itself, so a projection that is turned on the canvas, mirrored or made otherwise does
not match. At most one frame matches a projection, so the order of registration changes nothing
but the number of formulas tried.

A map whose frame is not registered is culled as any other map is: by its clip circle and by the
cap of what its clip rectangle shows, when that can be told (not at `precision(0)`, not when most
of the globe is shown). d3 draws the same of what is left; it is given more of what lies off the
map. With no frame registered, the corpus of the thirteen maps (below) gives d3 23.4 million of
its 35.0 million line and ring points where the frames give it 16.9 million.

Registering a frame is a statement that the formula has its shape: the culling leaves out what
the formula puts beyond the rectangle, so a frame whose formula does not have the shape (or that
another map happens to match at the ten points) can make the culling leave out what d3 draws. An
optional frame is not proof of a working integration: `tests/unit/frame-maps.spec.mjs` samples
the formulas of the thirteen library frames for their shape, and nothing checks a frame a site
writes itself.

## Proof

- `tests/unit/frame-corpus.mjs`, all thirteen frames registered, 20 seeds each, on this branch,
  on 0.15.2's source (25a56b3) and on this branch with no frame registered (`FRAMELESS=1`):

  | corpus | views | geometries | different from d3: 0.15.2 / split / no frame |
  | --- | ---: | ---: | --- |
  | `runCorpus`, 650 views a seed | 13,000 | 156,000 | 0 / 0 / 0 |
  | `runCorpus`, `meridians: 0.3` | 13,000 | 155,999 | 0 / 0 / 0 |
  | `runCorpus`, `crowd: 0.3` (31,250 crowds) | 13,000 | 155,999 | 0 / 0 / 0 |
  | `runPolarCorpus`, 400 views a seed | 8,000 | 96,000 | 0 / 0 / 0 |
  | `runPolarCorpus`, `sharpness: 0.5` | 8,000 | 96,000 | 0 / 0 / 0 |
  | `runPolarCorpus`, `meridians: 0.3` | 8,000 | 95,999 | 0 / 0 / 0 |

  Every count the corpus keeps (lines gone and parted, polygons left out and thinned, points
  given, views framed, crowds, `differs`) is the same on this branch as on 0.15.2, seed for seed.
- `tests/unit/frame-split.spec.mjs`: nothing is registered at first; `createProjection`,
  `registerProjection`, `registerExtendedProjections` and `registerProjectionFrame` register
  what they should; the corpus with no frame registered draws as d3 does; a bundle of
  `drawRegions` with the Equal Earth and orthographic frames carries no other formula, and one
  with all thirteen carries them all; every catalogue definition with a frame is the map of it.
- `tests/browser/view.spec.mjs` makes its maps with d3 and registers their frames, as a site
  that does so registers them; it gives d3 what 0.15.2 gave it (`globe, whole` 195,837 of 382,616
  positions).
- Weakened one at a time, 15 of 17 rules fail the unit tests: the shape taken from the frame, the
  azimuthal frames tried only under a clip circle, the tolerance of the ten points, the pole and
  cut clearances of a pseudocylindrical cap, the margin of the sides, the registration by
  `createProjection` and by `registerProjection`, the registry's kinds and its once only, a
  Robinson table and a Mollweide iteration off, a definition carrying another map's frame, the
  gnomonic frame declared pseudocylindrical and the Equal Earth definition without its frame. Two
  survive, as they survive on 0.15.2's sources: the relative room `ROOM` on s and f, and the
  azimuthal reach a millionth of a radian beyond the clip circle (`from = low`). Neither rule
  changed here. Since then each is held by a test, and `bun tools/weakenings.mjs` makes these
  weakenings and four more again (`docs/frames-0154.md`).

## Sizes

`bun tools/perf/entry-sizes.mjs` has three frame probes for `drawRegions` and `viewGeometry`
(docs/entry-sizes.md, "0.15.2 and the split frames"). With d3 bundled as a site bundles it, a
site that registers Equal Earth and orthographic bundles 823 bytes (385 gzip) less with
`drawRegions` than 0.15.2, one that registers equirectangular alone 860 (399) less, and one that
registers all thirteen 879 (404) more: the frame objects, the registry and the call that registers
them. `createProjection` without the culling (`/view`, `/terrain`, `/react`) grows by 108 to 125
bytes gzip with d3 bundled: the five core frames and the registry it registers them in.

These are the numbers of the split alone, on 0.15.2's culling. The split and the cost work of
`docs/view-cost.md` were merged afterwards, and the merge is larger than either: `createProjection`,
`drawRegions` and `viewGeometry` together, as Azeroth imports them, were said here to be 655 bytes
(362 gzip) smaller than 0.15.2, and are in 0.15.3 3,372 bytes (1,134 gzip) larger, which is what
Azeroth measured in its map chunk (`viewGeometry` +1,223, `caps` +993, `viewShare` 760, `frames`
336 bytes minified). The tables and the share of the sphere that the cost work added to
`viewGeometry` are most of it. `docs/frames-0154.md` measures it module by module
(`tools/perf/chunk-modules.mjs`) and takes 0.9 kB of it back.

Azeroth's map chunk measured the same way (`bun tools/perf/chunk-modules.mjs --probe='azeroth map'`, minified /
gzip bytes): 0.15.3 44,633 / 17,264, 0.15.4 45,999 / 17,891, 0.15.5 48,080 / 18,746, 0.15.8 49,345 / 19,229,
0.15.9 (lib-bundle) 49,182 / 19,132. What grew after 0.15.4 is the culling's fixes and features of each release
(transverse Mercator +549 B in 0.15.5, the canvas culling of #68 +327 B in 0.15.8); 0.15.9 takes 97 B gzip back
with the projection functions' messages written for development only (`docs/bundle-0159.md`).

## Speed

The culling tries the registered formulas only: one to three on a site, where 0.15.2 tried up to
thirteen. `sphereView` takes about 3 µs either way. Warhammer's globe (`drawRegions` of the
full-detail political layers of 2276, the 40 cameras of its `scripts/perf/globe-regions.ts`,
390×520) and Homo's GSHHG coastline overview, simplified as its worker does and drawn at
`precision(0)` through `viewGeometry` (six cameras over Equal Earth, Mercator and orthographic,
390×700), were timed under 0.15.2's dist and this branch's, each in a Bun process of its own
(unthrottled, 21 or 31 rounds a process), the two alternating, 40 pairs:

| ms a frame, median of 40 processes | 0.15.2 | split | median paired difference |
| --- | ---: | ---: | ---: |
| Warhammer globe, `drawRegions` | 2.328 | 2.358 | +0.017 (split faster in 16 of 40) |
| Homo coastline, `viewGeometry` | 1.153 | 1.152 | +0.016 (split faster in 15 of 40) |

Ten pairs of 0.15.2 against itself differ by +0.000 and +0.026 ms in the same way: the split is as
fast as 0.15.2 within what this measurement can tell.

</details>
