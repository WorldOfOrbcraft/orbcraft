# 投影目录扩充、椭球测量与畸变分析

0.49 在投影目录里新增 31 种投影，覆盖瓦格纳、普特宁什、正弦级数等积族、多种标准纬线的等积圆柱、横轴圆柱，以及艾里、尼科洛西、金兹堡等。同时补上椭球上的实用测量：测地线多边形的面积与周长、恒向线、克吕格级数的横轴墨卡托与 UTM、七参数赫尔默特基准变换。另有一组畸变工具，用来量出任何投影的蒂索指示椭圆，并把面积、角度和尺度畸变画成标量图层。坐标一律是经度在前、东正北正的度，长度和高程用米。所有函数都不修改传入的坐标和投影。

## 新增的 31 种投影

每种投影都有独立入口 `@dajiaohuang/orbcraft/projections/<id>`，并在 `/projections` 和 `/projections/catalog` 中各有一项（目录从 74 种增至 105 种）。公式取自 PROJ 的球面形式及 Snyder 的《Map Projections: A Working Manual》（USGS PP 1395，1987）。tests/unit/proj-0490.spec.ts 逐一核对：

- 正反变换的往返误差在 ±85° 纬度、±175° 经度内小于 10⁻⁶°。艾里和尼科洛西只取中心 80° 以内，实测最大误差 2×10⁻¹³°。
- 等积投影的面积比在每个半球上保持常数，相对变化小于 10⁻⁷。哈塔诺投影的南北两半各自等积。韦伦斯基奥尔 I 的面积比是 5π/12，它就是放大后的 P4′。
- 带行函数的 16 种伪圆柱投影，逐行算出的结果与原始公式及其逆变换按位一致。

| 编号 | 名称 | 性质 | 相机 |
| --- | --- | --- | --- |
| `wagner-1` | 瓦格纳 I（卡夫赖斯基 VI） | 等积 | 旋转 |
| `wagner-2` · `wagner-3` | 瓦格纳 II、III | 折衷 | 旋转 |
| `putnins-p2` · `putnins-p4p` · `putnins-p6` · `putnins-p6p` | 普特宁什 P2、P4′、P6、P6′ | 等积 | 旋转 |
| `putnins-p3` · `putnins-p3p` · `putnins-p5` · `putnins-p5p` | 普特宁什 P3、P3′、P5、P5′ | 折衷 | 旋转 |
| `werenskiold-1` · `kavrayskiy-5` · `quartic-authalic` · `mcbryde-thomas-sine` | 正弦级数族 | 等积 | 旋转 |
| `hatano` | 哈塔诺非对称等积 | 等积 | 旋转 |
| `winkel-1` | 温克尔 I | 折衷 | 旋转 |
| `hobo-dyer` · `trystan-edwards` · `smyth-equal-surface` · `balthasart` · `tobler-world-in-a-square` | 标准纬线 37.5°、37.4°、37.07°、50°、55.65° 的等积圆柱 | 等积 | 经度 |
| `braun` · `gall-isographic` | 布劳恩透视圆柱、高尔等距圆柱 | 折衷、等距 | 经度 |
| `cassini` · `transverse-cylindrical-equal-area` | 卡西尼、横轴等积圆柱 | 等距、等积 | 旋转 |
| `airy` · `nicolosi` | 艾里最小误差方位、尼科洛西球状 | 折衷 | 旋转 |
| `ginzburg-6` · `ginzburg-9` · `eckert-greifendorff` | 金兹堡 VI、IX，埃克特-格赖芬多夫 | 折衷、等积 | 旋转 |

d3-geo-projection 的金兹堡 VI 在求逆时，其牛顿迭代的雅可比矩阵漏掉了 y 中的 hφ³ 项，因此只能线性收敛，结果停在离真值约 1.3×10⁻⁵° 的地方。本库在它之后用正向公式再做两步牛顿迭代，误差降到 2×10⁻¹³°。卡西尼和横轴等积圆柱的世界图高大于宽，`unitWidth` 取 2π，这样默认缩放能完整显示整张图。

```ts
import {createProjection} from '@dajiaohuang/orbcraft'
import {register} from '@dajiaohuang/orbcraft/projections/putnins-p2'

register()
const projection = createProjection('putnins-p2', {longitude: 10, latitude: 0, zoom: 1}, {width: 960, height: 540})
```

<a id="projections-row-inverse"></a>

### `@dajiaohuang/orbcraft/projections/row-inverse`

为新增的圆柱和伪圆柱投影提供行逆变换，供 `/terrain/fast-inverse` 使用。这些投影中，像素的纬度只由所在行决定，经度在行内随 x 线性变化，所以每行只需解一次方程。带行函数的 16 种伪圆柱投影走 `rows` 模式，逐步重复 d3-geo 3.1 的逆变换，结果与 `projection.invert` 按位一致；每一行先用中点像素与 d3 核对，不一致时该行改走精确逆变换。哈塔诺投影、5 种等积圆柱、布劳恩和高尔等距走 `affine` 模式：只在相机不倾斜时启用，取行两端的精确逆变换后线性插值，误差在 10⁻⁹° 以内。旋转、镜像或倾斜的地图不返回行计划。

这个模块不引入 `/terrain` 的代码，注册函数由宿主传入：

```ts
import {fastInverse, registerRowInverse} from '@dajiaohuang/orbcraft/terrain/fast-inverse'
import {registerCylinderRowInverses} from '@dajiaohuang/orbcraft/projections/row-inverse'

const remove = registerCylinderRowInverses(registerRowInverse)
renderTerrain(grid, {...frame, projection: 'putnins-p2', inverse: fastInverse}, layers)
remove()
```

在 i9-14900KF、Bun 1.4.4 上，1280×720 的帧铺满地图（缩放 4）时，取 7 次中位数，精确逆变换与快速逆变换的耗时对比如下：

| 投影 | 精确 ms | 快速 ms | 加速 |
| --- | --- | --- | --- |
| `putnins-p2` | 189.5 | 41.6 | 4.6× |
| `putnins-p6` | 360.5 | 104.5 | 3.5× |
| `kavrayskiy-5` | 436.4 | 93.0 | 4.7× |
| `wagner-2` | 280.2 | 73.4 | 3.8× |
| `hatano`（纬度 0） | 193.6 | 14.2 | 13.6× |
| `hobo-dyer` | 112.4 | 32.6 | 3.4× |
| `braun` | 116.2 | 34.2 | 3.4× |
| `gall-isographic` | 89.3 | 34.0 | 2.6× |
| `winkel-1` | 177.2 | 67.8 | 2.6× |

整张地图都在视口内时（缩放 1.2），地图外的像素仍逐个经过 `invertPoint` 判定，宿主注册的行计划没有办法跳过它们，所以加速只有 1.0 到 1.2 倍。

0.50 起行计划可以给出每行地图轮廓外的像素范围（`skipLo`、`skipHi`）和地图的上下边（`top`、`bottom`），扫描直接跳过这些像素，不再逐个调用 `invertPoint`。
`cylinderRowInverse` 默认这样做；`cylinderRowInverseWith({skipOutside: false})` 得到 0.49 的计划。轮廓外各留 1 像素余量，访问到的像素与坐标与 0.49 逐位相同（`tests/unit/terrain-0500.spec.ts`）。
同一台机器上 1280×720，3 次取最小（`bun tests/perf/row-inverse-0500.ts`）：

| 投影 | 缩放 | 精确 ms | 0.49 快速 ms | 0.50 快速 ms | 0.49 → 0.50 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `putnins-p2` | 1.2 | 131.9 | 120.8 | 8.6 | 14.02× |
| `putnins-p2` | 1.6 | 145.1 | 108.1 | 6.2 | 17.29× |
| `putnins-p6` | 1.2 | 177.2 | 168.2 | 4.2 | 40.28× |
| `putnins-p6` | 1.6 | 200.1 | 151.1 | 4.2 | 35.96× |
| `kavrayskiy-5` | 1.2 | 64.4 | 53.3 | 2.7 | 19.39× |
| `kavrayskiy-5` | 1.6 | 80.2 | 61.2 | 4.3 | 14.35× |
| `wagner-2` | 1.2 | 81.3 | 80.9 | 3.0 | 27.24× |
| `wagner-2` | 1.6 | 80.8 | 54.3 | 4.5 | 12.09× |
| `hatano` | 1.2 | 154.3 | 161.5 | 8.7 | 18.62× |
| `hatano` | 1.6 | 173.8 | 149.9 | 12.5 | 11.95× |
| `hobo-dyer` | 1.2 | 63.7 | 67.4 | 9.0 | 7.49× |
| `hobo-dyer` | 1.6 | 73.7 | 56.5 | 4.5 | 12.65× |
| `braun` | 1.2 | 53.2 | 37.4 | 2.4 | 15.71× |
| `braun` | 1.6 | 78.3 | 36.4 | 3.4 | 10.58× |
| `gall-isographic` | 1.2 | 50.8 | 31.8 | 2.5 | 12.46× |
| `gall-isographic` | 1.6 | 52.5 | 27.7 | 3.8 | 7.38× |
| `winkel-1` | 1.2 | 61.9 | 61.1 | 11.6 | 5.29× |
| `winkel-1` | 1.6 | 70.6 | 64.6 | 16.3 | 3.97× |

缩放 4 时地图铺满视口，没有可跳过的像素，两者在 0.97× 到 1.23× 之间，属测量波动。

<!-- exports:start -->

**运行时**

`cylinderRowInverse`、`cylinderRowInverseIds`、`cylinderRowInverseWith`、`registerCylinderRowInverses`

**仅类型**

`CylinderRowInverseOptions`、`RowInverseRegistrar`、`RowSpan`、`RowSpanFactory`、`RowSpanPlan`

<!-- exports:end -->

<a id="geodesy-auxiliary"></a>

### `@dajiaohuang/orbcraft/geodesy/auxiliary`

旋转椭球的辅助纬度：子午线弧长及其反解、子午圈和卯酉圈曲率半径、保角纬度、等量纬度。弧长用赫尔默特级数，展开到第三扁率 n 的六次方；反解先用级数给初值，再做三步牛顿迭代。在 WGS 84 上，弧长与 Karney 测地线沿子午线的长度相差不到 10⁻⁶ m，四分之一子午线长为 10001965.7293 m。角度参数用弧度，长度单位与传入的长半轴一致。

```ts
import {auxiliary, meridianArc} from '@dajiaohuang/orbcraft/geodesy/auxiliary'
import {WGS84} from '@dajiaohuang/orbcraft/geodesy'

const m45 = meridianArc(auxiliary(WGS84), Math.PI / 4)   // 4984944.378 m
```

<!-- exports:start -->

**运行时**

`auxiliary`、`conformalTan`、`geodeticTan`、`isometricInverse`、`isometricLatitude`、`meridianArc`、`meridianLatitude`、`meridianRadius`、`primeVerticalRadius`

**仅类型**

`Auxiliary`

<!-- exports:end -->

<a id="geodesy-rhumb"></a>

### `@dajiaohuang/orbcraft/geodesy/rhumb`

椭球上的恒向线，即方位角保持不变的航线（Karney，《The accuracy of rhumb lines》）。`EllipsoidRhumb` 提供 `inverse`、`direct` 和 `line`；方位角按正北顺时针，范围 [0, 360)。两点纬度差小于 0.01 rad 时，改用 8 点高斯-勒让德积分求比值，以免差分相减丢失有效数字。扁率为 0 时，结果与 `/geodesy` 中的 `rhumbDistance` 等球面函数在 10⁻¹¹ 的相对误差内一致。用 GeographicLib RhumbSolve 手册中的算例核对：JFK 到新加坡樟宜的方位角为 103°34′58.2″、距离 18523563 m；沿同一方位走 20000 km 到达 01°46′36.0″S、116°52′59.7″E。

```ts
import {EllipsoidRhumb} from '@dajiaohuang/orbcraft/geodesy/rhumb'
import {WGS84} from '@dajiaohuang/orbcraft/geodesy'

const rhumb = new EllipsoidRhumb(WGS84)
const {distance, bearing} = rhumb.inverse([-73.78, 40.64], [103.99, 1.36])
const route = rhumb.line([-73.78, 40.64], [103.99, 1.36], 64)
```

<!-- exports:start -->

**运行时**

`EllipsoidRhumb`

**仅类型**

`RhumbSolution`

<!-- exports:end -->

<a id="geodesy-transverse-mercator"></a>

### `@dajiaohuang/orbcraft/geodesy/transverse-mercator`

椭球上的横轴墨卡托投影，用克吕格级数展开到 n⁶（Karney 2011，式 35、36），同时返回子午线收敛角和点比例尺。Karney 报告在 WGS 84 上、离中央经线 3900 km 以内误差小于 5 nm；更远处截断误差逐渐增大，离中央经线超过 90° 的经度会抛出 RangeError。本库测试中，离中央经线 3900 km 以内的正反往返误差小于 10⁻⁸ m；比例尺与收敛角和有限差分的结果分别相差不到 10⁻⁸ 和 2×10⁻⁶°。Snyder 的算例（克拉克 1866 椭球，北纬 40°30′、西经 73°30′，中央经线 75°W，k₀ = 0.9996）复现为 x = 127106.5 m、y = 4484124.4 m、k = 0.9997989。`utmZone` 处理了挪威南部和斯瓦尔巴的分带例外；UTM 只覆盖南纬 80° 到北纬 84°。

```ts
import {toUtm, fromUtm} from '@dajiaohuang/orbcraft/geodesy/transverse-mercator'
import {WGS84} from '@dajiaohuang/orbcraft/geodesy'

const sydney = toUtm(WGS84, [151.21, -33.87])          // {zone: 56, hemisphere: 'S', easting, northing, …}
const back = fromUtm(WGS84, sydney).position
```

<!-- exports:start -->

**运行时**

`TransverseMercator`、`UTM_FALSE_EASTING`、`UTM_FALSE_NORTHING_SOUTH`、`UTM_SCALE`、`fromUtm`、`toUtm`、`utmZone`

**仅类型**

`TransverseMercatorInverse`、`TransverseMercatorOptions`、`TransverseMercatorPoint`、`UtmPoint`、`UtmZone`

<!-- exports:end -->

<a id="geodesy-datum"></a>

### `@dajiaohuang/orbcraft/geodesy/datum`

大地坐标与地心地固坐标之间的换算，以及七参数赫尔默特变换（IOGP 第 7-2 号指南）。大地坐标转地心坐标按 EPSG 9602 计算；反向换算用 Vermeille（2011）的闭式解，再加牛顿迭代修正，从地心附近到地球静止轨道高度，往返误差都在 10⁻⁶ m 以内。赫尔默特变换支持位置矢量（EPSG 9606）和坐标框架（EPSG 9607）两种旋转约定。默认采用 EPSG 规定的小角度矩阵；传 `exact: true` 则改用正交旋转矩阵，在角秒量级的参数下两者相差不到 1 mm。逆变换直接解原矩阵，没有采用把参数取反的近似做法。`transformDatum` 依次完成大地坐标转地心坐标、赫尔默特变换、地心坐标转回大地坐标。

本库不内置任何具体基准的参数，发布的参数集由应用或世界包自行保存，并注明来源。测试用 GN 7-2 中 WGS 72 到 WGS 84 的算例：tz = +4.5 m，rz = +0.554″（坐标框架约定下为 −0.554″），ds = +0.219 ppm，结果与公布值相差不到 6 mm。

```ts
import {helmert, transformDatum, type HelmertParameters} from '@dajiaohuang/orbcraft/geodesy/datum'
import {WGS84} from '@dajiaohuang/orbcraft/geodesy'

const wgs72ToWgs84: HelmertParameters = {tx: 0, ty: 0, tz: 4.5, rx: 0, ry: 0, rz: 0.554, ds: 0.219, convention: 'position-vector'}
const moved = transformDatum({a: 6378135, f: 1 / 298.26}, WGS84, wgs72ToWgs84, [4, 55, 120])
```

<!-- exports:start -->

**运行时**

`geocentricToGeodetic`、`geodeticToGeocentric`、`helmert`、`helmertInverse`、`transformDatum`

**仅类型**

`Geocentric`、`GeodeticPosition`、`HelmertOptions`、`HelmertParameters`

<!-- exports:end -->

<a id="overlays-distortion"></a>

### `@dajiaohuang/orbcraft/overlays/distortion`

量出任意投影在某一点的蒂索指示椭圆。输入可以是 d3 投影，也可以是普通函数：`(position) => [x, y]`。返回值包括沿经线的比例尺 h、沿纬线的比例尺 k、半轴 a ≥ b、面积比 a·b、最大角度变形 ω、经纬线交角，以及长轴在输出坐标中的方向（Snyder，式 4-9 至 4-12）。偏导数用投影本身的中心差分求得。点落在接缝或中断边缘时，两侧差分不一致，改取较小的单侧差分。若投影有 `scale()`，计算前会除去这一缩放。

`drawTissotIndicatrices` 把一组指示椭圆画进 Canvas、Path2D 或 d3-path，可以画一阶椭圆，也可以把球面上的小圆逐点投影后画出。`distortionGrid` 和 `distortionLayer` 把面积、log₂ 面积、角度、最大和最小尺度、尺度比、h、k 或 Airy–Kavrayskiy 量算成经纬网格，作为 `ScalarLayer` 交给已有的标量图层渲染器。`distortionSummary` 按 cos φ 加权，汇总平均角度变形、面积比范围和 Airy–Kavrayskiy 准则。默认配色只是中性色阶，世界专属的配色由站点提供。

```ts
import {definition as mollweide} from '@dajiaohuang/orbcraft/projections/mollweide'
import {distortionLayer, drawTissotIndicatrices, tissotIndicatrices} from '@dajiaohuang/orbcraft/overlays/distortion'

const projection = mollweide.create().fitSize([960, 480], {type: 'Sphere'})
const lattice = tissotIndicatrices(projection, {spacing: 30})
context.beginPath(); drawTissotIndicatrices(context, projection, lattice, {radius: 3}); context.stroke()
const angleLayer = distortionLayer(projection, {id: 'mollweide-angle', measure: 'angle'})
```

<!-- exports:start -->

<details><summary>展开 18 个导出名称</summary>

**运行时**

`distortionDomain`、`distortionGrid`、`distortionLayer`、`distortionSummary`、`distortionValue`、`drawTissotIndicatrices`、`tissotAt`、`tissotIndicatrices`

**仅类型**

`DistortionGridOptions`、`DistortionLayerOptions`、`DistortionMeasure`、`DistortionOptions`、`DistortionProjection`、`DistortionSummary`、`IndicatrixDrawOptions`、`IndicatrixPath`、`TissotIndicatrix`、`TissotLatticeOptions`

</details>

<!-- exports:end -->
