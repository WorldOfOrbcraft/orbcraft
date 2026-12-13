# 根据用途选择投影

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

比较面积可从 Equal Earth 开始，观察单个半球可用 Orthographic，规则经纬栅格可先试 Equirectangular。

**验收方法**　先选一个熟悉的控制点，再检查极区、接缝与球背。完整导入表见当前指南。

## 相关入口

[`./projections`](guides/map.md#projections) · [`.`](guides/map.md#core) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Projection catalogue</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Every map projection `createProjection`, `normalizeCamera`, `invertPoint`, `panCamera`, `zoomCamera`, the
canvas renderer and the terrain raster take is a `ProjectionDefinition` in a registry of the core
(`src/core/projection.ts`). The core registers five; `@dajiaohuang/orbcraft/projections` holds 45 more, all with
an inverse, which a page registers when it wants them.

## Using the catalogue

```ts
import {createProjection} from '@dajiaohuang/orbcraft'
import {registerExtendedProjections, projectionCatalog} from '@dajiaohuang/orbcraft/projections'

registerExtendedProjections()                          // all 45
registerExtendedProjections(['mollweide', 'robinson']) // or only these
const projection = createProjection('mollweide', camera, viewport)
const choices = projectionCatalog.map(d => ({id: d.id, label: `${d.name.zh} · ${d.name.en}`}))
```

A page that offers only a few of them can load each from its own entry, which keeps the importer's chunk small when
they are loaded later (`docs/editor-api.md`):

```ts
const {register} = await import('@dajiaohuang/orbcraft/projections/azimuthal-equal-area')
register()
```

A menu needs only `projectionNames` (`.` and `/projections`): the names, families and properties of all 50 without
any d3 projection. `fitZoom(id, viewport, margin)` gives the zoom at which a whole world fits the viewport.

An id that is not registered makes `createProjection` and `normalizeCamera` throw an error that says to register
it. `invertPoint` keeps its old behaviour for an unknown id (the whole sphere, no latitude limit).

`PlanetCanvas` draws terrain in a worker, which has its own registry: when a frame asks for a projection of the
catalogue that the worker does not know, the worker imports `/projections` itself (one lazy chunk, fetched only by
pages that draw such a projection) and registers it. A custom projection (below) is not known to the worker, and
its terrain frames fail with the unknown-projection error; its vector layers and `renderTerrain` on the main
thread work.

`builtInBackends` lists the core five for the canvas backend: it is a constant of the core and cannot know what
a page registers. `registeredProjections()` returns what `createProjection` takes now.

`isProjectionId` of `/editor` (used by `decodeProject`) accepts every catalogue id and any `custom:<name>`, so a
project file names a projection whether or not the page that reads it has registered it.

## What a definition says

| Field | Meaning |
| --- | --- |
| `id`, `name.en`, `name.zh` | Identity and display names. |
| `family` | cylindrical, pseudocylindrical, azimuthal, conic, pseudoconic, polyconic or miscellaneous. |
| `properties` | Only commonly stated whole-map properties: equal-area, conformal, equidistant (along the lines the projection is named for), compromise. Empty means none is claimed. |
| `create()` | A fresh d3 projection with the parameters of the catalogue. |
| `camera` | `rotate`: the sphere turns so the camera point is the centre (an oblique aspect for cylinders). `longitude`: the sphere turns about the axis and the centre moves along the central meridian, keeping the normal aspect (parallels of cylinders and cones stay straight / concentric). |
| `latitudeRange` | Camera latitudes and latitudes `invertPoint` returns. Default −90 … 90. |
| `unitWidth` | Width of the world at scale 1. Only the core five give it, with the divisors of 0.14 so their pixels are unchanged. |
| `bounds()` | World at scale 1, no rotation, centre [0, 0]. The catalogue measures it (`measureUnitBounds`: every whole degree of the latitude range and the edge of the clip circle, through d3's clipping). The map is clipped to it as well as to the viewport, and the scale makes the world 256 × 2^zoom pixels wide. |
| `finish()` | Sets the clip extent itself (the Mercator band of 0.14). |

Transverse Mercator is unbounded; its world is the square of a whole turn about the centre (as Mercator's is).
The Lambert conformal conic keeps d3's standard parallels (30°, 30°) and its range stops at −60° and 85° because
the far pole lies at infinity. The other conics keep d3's default standard parallels (0°, 60°); Bonne its 45°;
satellite d3's distance of 2 radii and no tilt; the azimuthal maps d3's clip angles (stereographic 142°,
gnomonic 60°, the equal-area and equidistant ones almost 180°). Those four are written on d3's `geoProjection` with
d3-geo 3.1.2's raw functions and scales, equal to d3's own to the bit (`src/projections/azimuthal.ts`).

## Registering a custom projection

```ts
import {registerProjection} from '@dajiaohuang/orbcraft'
import {measuredBounds} from '@dajiaohuang/orbcraft/projections'
import {geoBertin1953} from 'd3-geo-projection'

const create = () => geoBertin1953()
registerProjection({id: 'custom:bertin', name: {en: 'Bertin 1953', zh: '贝尔坦 1953'}, family: 'miscellaneous',
  properties: [], create, camera: 'rotate', bounds: measuredBounds(create)})
```

Custom ids start with `custom:`. Registering a second, different definition under a taken id throws. A projection
whose `create()` has no `invert` can be drawn, but `invertPoint` returns null for it, so it cannot be picked,
panned or zoomed about a point, and its terrain raster is empty.

## Not in the catalogue

Interrupted projections (Goode homolosine, interrupted Mollweide) and polyhedral ones (butterfly, Cahill–Keyes,
AuthaGraph-like) are left out: their lobes break the assumptions of panning (the camera point under the pointer),
of the world bounds and of the raster round trip, and none of that is shown to work yet. Projections of
d3-geo-projection without an inverse are left out for the same reason.

## Catalogue

| id | English | 中文 | family | properties | camera | latitudes | entry |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `equal-earth` | Equal Earth | 等积地球 | pseudocylindrical | equal-area | rotate | -90 … 90 | core |
| `mercator` | Mercator | 墨卡托 | cylindrical | conformal | longitude | -85.0511 … 85.0511 | core |
| `orthographic` | Orthographic | 正射 | azimuthal | — | rotate | -90 … 90 | core |
| `equirectangular` | Equirectangular | 等距圆柱 | cylindrical | equidistant | rotate | -90 … 90 | core |
| `natural-earth` | Natural Earth | 自然地球 | pseudocylindrical | compromise | rotate | -90 … 90 | core |
| `azimuthal-equal-area` | Lambert azimuthal equal-area | 兰伯特方位等积 | azimuthal | equal-area | rotate | -90 … 90 | /projections |
| `azimuthal-equidistant` | Azimuthal equidistant | 方位等距 | azimuthal | equidistant | rotate | -90 … 90 | /projections |
| `stereographic` | Stereographic | 球面投影（立体） | azimuthal | conformal | rotate | -90 … 90 | /projections |
| `gnomonic` | Gnomonic | 心射 | azimuthal | — | rotate | -90 … 90 | /projections |
| `satellite` | Satellite (vertical perspective, distance 2) | 卫星（透视，距离 2 倍半径） | azimuthal | — | rotate | -90 … 90 | /projections |
| `conic-conformal` | Lambert conformal conic | 兰伯特等角圆锥 | conic | conformal | longitude | -60 … 85 | /projections |
| `conic-equal-area` | Albers equal-area conic | 阿尔伯斯等积圆锥 | conic | equal-area | longitude | -90 … 90 | /projections |
| `conic-equidistant` | Equidistant conic | 等距圆锥 | conic | equidistant | longitude | -90 … 90 | /projections |
| `transverse-mercator` | Transverse Mercator | 横轴墨卡托 | cylindrical | conformal | rotate | -90 … 90 | /projections |
| `miller` | Miller cylindrical | 米勒圆柱 | cylindrical | compromise | longitude | -90 … 90 | /projections |
| `gall-stereographic` | Gall stereographic | 高尔立体圆柱 | cylindrical | compromise | longitude | -90 … 90 | /projections |
| `lambert-cylindrical-equal-area` | Lambert cylindrical equal-area | 兰伯特等积圆柱 | cylindrical | equal-area | longitude | -90 … 90 | /projections |
| `behrmann` | Behrmann (equal-area cylindrical, 30°) | 贝尔曼等积圆柱（30°） | cylindrical | equal-area | longitude | -90 … 90 | /projections |
| `gall-peters` | Gall–Peters (equal-area cylindrical, 45°) | 高尔-彼得斯等积圆柱（45°） | cylindrical | equal-area | longitude | -90 … 90 | /projections |
| `mollweide` | Mollweide | 摩尔威德 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `robinson` | Robinson | 罗宾森 | pseudocylindrical | compromise | rotate | -90 … 90 | /projections |
| `winkel-tripel` | Winkel tripel | 温克尔三重 | miscellaneous | compromise | rotate | -90 … 90 | /projections |
| `eckert-1` | Eckert I | 埃克特 I | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `eckert-2` | Eckert II | 埃克特 II | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `eckert-3` | Eckert III | 埃克特 III | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `eckert-4` | Eckert IV | 埃克特 IV | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `eckert-5` | Eckert V | 埃克特 V | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `eckert-6` | Eckert VI | 埃克特 VI | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `hammer` | Hammer | 哈默 | miscellaneous | equal-area | rotate | -90 … 90 | /projections |
| `aitoff` | Aitoff | 艾托夫 | miscellaneous | — | rotate | -90 … 90 | /projections |
| `sinusoidal` | Sinusoidal | 正弦 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `wagner-4` | Wagner IV | 瓦格纳 IV | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `wagner-6` | Wagner VI | 瓦格纳 VI | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `wagner-7` | Wagner VII | 瓦格纳 VII | miscellaneous | equal-area | rotate | -90 … 90 | /projections |
| `wagner-8` | Wagner VIII | 瓦格纳 VIII | miscellaneous | — | rotate | -90 … 90 | /projections |
| `kavrayskiy-7` | Kavrayskiy VII | 卡夫赖斯基 VII | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `natural-earth-2` | Natural Earth II | 自然地球 II | pseudocylindrical | compromise | rotate | -90 … 90 | /projections |
| `patterson` | Patterson | 帕特森 | cylindrical | compromise | longitude | -90 … 90 | /projections |
| `times` | Times | 泰晤士 | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `craster-parabolic` | Craster parabolic | 克拉斯特抛物线 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `boggs-eumorphic` | Boggs eumorphic | 博格斯等积 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `foucaut` | Foucaut stereographic equivalent | 富科等积 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `loximuthal` | Loximuthal | 等斜航向 | pseudocylindrical | — | rotate | -90 … 90 | /projections |
| `mt-flat-polar-parabolic` | McBryde–Thomas flat-polar parabolic | 麦克布赖德-托马斯平极抛物线 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `mt-flat-polar-quartic` | McBryde–Thomas flat-polar quartic | 麦克布赖德-托马斯平极四次 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `mt-flat-polar-sinusoidal` | McBryde–Thomas flat-polar sinusoidal | 麦克布赖德-托马斯平极正弦 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `nell-hammer` | Nell–Hammer | 内尔-哈默 | pseudocylindrical | equal-area | rotate | -90 … 90 | /projections |
| `van-der-grinten` | Van der Grinten | 范德格林滕 | polyconic | — | rotate | -90 … 90 | /projections |
| `bonne` | Bonne (standard parallel 45°) | 彭纳（标准纬线 45°） | pseudoconic | equal-area | rotate | -90 … 90 | /projections |
| `polyconic` | American polyconic | 美国多圆锥 | polyconic | — | rotate | -90 … 90 | /projections |

All 50 can be inverted, so all support picking, panning, zooming about a point and terrain rasters; each has unit
tests for those and the browser test switches the demo to each and waits for its terrain frame.

## Proof

`tests/unit/projections.spec.mjs`:

- the five of 0.14.4 give the values recorded on 9dc971d (`fixtures/projection-legacy.json`: scale, rotation,
  centre, translate, clip extent and clip angle, 221 projected points, 81 inverted pixels, a pan and a zoom, under
  6 cameras and 2 viewports each);
- for every projection: the world at zoom 0 fits 256 pixels (d3's own outline of the sphere, `geoPath.bounds`,
  is no wider than 256 and, for the catalogue, at least 255.25), normalizeCamera's latitude range and longitude
  wrap, the round trip of invertPoint under 4 cameras, null off the map, a pan shorter than a step puts the point
  behind the pointer at the centre, zoomCamera keeps its anchor within half a pixel, and a terrain raster paints
  as many pixels as invert to the sphere (within 3%);
- registration, custom ids, a projection without an inverse, and project files.

`tests/browser/projections.spec.mjs` lists the demo's projections and switches to, drags and waits for the
terrain of each.

</details>
