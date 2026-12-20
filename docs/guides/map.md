# 坐标、投影与测地

[全库手册](../README.md) · [集成契约](../integration-contract.md)

从已知点检查相机。下面让本初经线与赤道的交点落在画面中心。只有需要 Mollweide 时才加载并注册其公式。

```ts
import { createProjection, fitZoom, visiblePointProjector } from '@dajiaohuang/orbcraft'
import { register } from '@dajiaohuang/orbcraft/projections/mollweide'
import { sphereDistance } from '@dajiaohuang/orbcraft/geodesy'

register()
const viewport = { width: 960, height: 540 }
const kind = 'mollweide'
const camera = { longitude: 0, latitude: 0, zoom: fitZoom(kind, viewport, 16) }
const project = visiblePointProjector(createProjection(kind, camera, viewport))
console.log(project([0, 0]), sphereDistance([0, 0], [90, 0], 1000))
```

中心应接近 `[480, 270]`。半径为 1,000 米的球上，四分之一圈约为 1,571 米。前者随视口变化，后者只取决于几何与半径。切换公式后重新拟合，跨日界线的线段先处理接缝。

内置 `equal-earth`、`mercator`、`orthographic`、`equirectangular`、`natural-earth` 可直接使用。扩展公式见页尾。Worker 有自己的注册表，在哪个线程构造投影就在哪个线程注册。

## 大圆线与对跖点

`greatCircleLine` 沿相邻两个路径点之间较短的大圆弧生成 GeoJSON，输入保持不变。相邻采样点相隔不超过 `precision` 度，默认 1 度，结果最多 1,000,000 个位置。路径跨过日界线或经过极点时返回 `MultiLineString`，否则返回 `LineString`。

对跖的两点之间没有唯一的弧。`greatCircleLine` 遇到这样的相邻点时抛出 `RangeError`，`greatCircleRoute` 则返回空的 `MultiLineString`。先用 `isAntipodalRoute` 判断，再在两点之间加入一个中间点。

```ts
import { greatCircleLine } from '@dajiaohuang/orbcraft/guides'

const line = greatCircleLine([[168, 18], [-174, 40], [-165, 52]], { precision: 1 })
console.log(line.type)
```

上例的路线跨过 180 度经线，输出 `MultiLineString`。地图移动时的预览由 `mapDisplayDetail` 抽稀，它按球面弧测量偏差，见[几何与区域拓扑](geometry.md)中的球面简化。

<a id="geodesy-gravity-light"></a>

## 天体的 GM 与地球上的日月位置（next）

`bodyGravity(naif)` 按 NAIF 编号返回 `gm_de440.tpc` 里对应的标准引力参数，单位为 m³/s²。地月系统质心（3）、地球（399）和月球（301）是三个不同的条目，不能把系统条目与它所含天体相加，否则重复计数。

```ts
import {bodyGravities, bodyGravity} from '@dajiaohuang/orbcraft/geodesy/gravity'

console.log(bodyGravity(399)?.gmM3S2, bodyGravity(3)?.kind, bodyGravities().length)
```

应输出 `398600435507022.7`、`system-barycenter` 和 `114`。缺条目时返回 `undefined`，不会用半径或别的天体的值推算。小行星保留内核里的原始编号，例如七位的 2000001 是谷神星，较新的 20000001 写法不在这份文件里，也没有别名。`status` 为 `kernel-zero` 的条目是模型采用的显式零，`system-assigned` 的条目由系统值指定，二者都不是对该天体质量的测量。表来自 2022-12-14 的内核，不含统一的不确定度模型，数字位数不代表精度。太阳系目录以这张表为 GM 的首选来源，见[太阳系目录](dynamics.md#solar-catalog)。内核来源与例外见[天体引力](../body-gravity.md)。

`createEarthLighting(pack)` 把 UTC 时刻换成日月在地球上的位置，返回一个函数。数据包 `earth.bin` 约 0.8 MB，由 `tools/solar/lighting/` 构建，不在 npm 包里，宿主自行托管。

```ts
import {createEarthLighting, lightingRange} from '@dajiaohuang/orbcraft/geodesy/earth-lighting'

const light = createEarthLighting(await (await fetch('/assets/lighting/earth.bin')).arrayBuffer())
const {sun, moon, illuminated} = light(Date.now())
console.log(sun, moon, illuminated, lightingRange)
```

`sun` 与 `moon` 是 `[东经, 地心纬度]`，单位度，从地心指向日月的视位置，已含光行时和周年光行差，不含大气折射、周日光行差和观测者视差。月球可因视差偏移约 1°，近地平线时折射把日月抬高约 0.5°，需要时在观测者处自己加上。要标出太阳直射点，给 `./guides` 的 `subsolarPoint(sun, body)` 传入目标椭球及其纬度约定，得到该椭球上法线指向太阳的点。`illuminated` 是月盘受照比例，0 到 1。输入是 UTC 的 Unix 毫秒，已处理闰秒。`lightingRange` 是 `[946688400000, 2556140400000]`，即 2000-01-01T01:00Z 至 2050-12-31T23:00Z，范围外与非有限值抛出 `RangeError`。地球自转用 IERS 的 UT1，预测只到 2027-12-17，之后保持最后一个预测值，精度目标只在预测窗口内成立。在 2 万个随机时刻上对照 CSPICE 与 ERFA 链，太阳方向最大误差 2.8×10⁻⁶°、月球 3.8×10⁻⁶°，工作量、独立复核和限制见[地球光照](../earth-lighting.md)。在其他数据包和范围外不能沿用。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="core"></a>

### `@dajiaohuang/orbcraft`

定义天体与相机，构造投影，完成屏幕坐标和经纬度之间的转换。先在此明确半径与视口。

`registerProjectionFrame(...frames: ProjectionFrame[]): void`

<!-- exports:start -->

<details><summary>展开 341 个导出名称</summary>

**运行时**

`ByteCache`、`DEFAULT_ZOOM_LIMITS`、`DEG`、`FrameBudget`、`LatestRequest`、`MERCATOR_LATITUDE_LIMIT`、`RAD`、`airyLabel`、`airyName`、`aitoffLabel`

`aitoffName`、`antimeridianOffset`、`arcAngle`、`arcAngleOfVectors`、`augustLabel`、`augustName`、`azimuthalEqualAreaLabel`、`azimuthalEqualAreaName`、`azimuthalEquidistantLabel`、`azimuthalEquidistantName`

`bakerLabel`、`bakerName`、`balthasartLabel`、`balthasartName`、`behrmannLabel`、`behrmannName`、`berghausLabel`、`berghausName`、`boggsEumorphicLabel`、`boggsEumorphicName`

`bonneLabel`、`bonneName`、`bottomleyLabel`、`bottomleyName`、`braunLabel`、`braunName`、`bromleyLabel`、`bromleyName`、`builtInBackends`、`cassiniLabel`

`cassiniName`、`centralAngle`、`circularMeanLongitude`、`collignonLabel`、`collignonName`、`conicConformalLabel`、`conicConformalName`、`conicEqualAreaLabel`、`conicEqualAreaName`、`conicEquidistantLabel`

`conicEquidistantName`、`coreProjectionDefinitions`、`crasterParabolicLabel`、`crasterParabolicName`、`createProjection`、`cross3`、`defineImageryGrid`、`definePlanet`、`destinationByAngle`、`dot3`

`eckert1Label`、`eckert1Name`、`eckert2Label`、`eckert2Name`、`eckert3Label`、`eckert3Name`、`eckert4Label`、`eckert4Name`、`eckert5Label`、`eckert5Name`

`eckert6Label`、`eckert6Name`、`eckertGreifendorffLabel`、`eckertGreifendorffName`、`eisenlohrLabel`、`eisenlohrName`、`equalAreaCell`、`equalEarthFrame`、`equalEarthLabel`、`equalEarthName`

`equirectangularFrame`、`equirectangularLabel`、`equirectangularName`、`faheyLabel`、`faheyName`、`fitZoom`、`foucautLabel`、`foucautName`、`foucautSinusoidalLabel`、`foucautSinusoidalName`

`fromSkyLongitude`、`fromUnitVector`、`fromUnitVectorTo`、`gallIsographicLabel`、`gallIsographicName`、`gallPetersLabel`、`gallPetersName`、`gallStereographicLabel`、`gallStereographicName`、`ginzburg4Label`

`ginzburg4Name`、`ginzburg5Label`、`ginzburg5Name`、`ginzburg6Label`、`ginzburg6Name`、`ginzburg8Label`、`ginzburg8Name`、`ginzburg9Label`、`ginzburg9Name`、`gnomonicLabel`

`gnomonicName`、`greatCircleInterpolator`、`gringortenQuincuncialLabel`、`gringortenQuincuncialName`、`guyouLabel`、`guyouName`、`hammerLabel`、`hammerName`、`hatanoLabel`、`hatanoName`

`hillLabel`、`hillName`、`hoboDyerLabel`、`hoboDyerName`、`homolosineLabel`、`homolosineName`、`hufnagelLabel`、`hufnagelName`、`hyperellipticalLabel`、`hyperellipticalName`

`initialBearing`、`interpolateGreatCircle`、`interruptedBoggsLabel`、`interruptedBoggsName`、`interruptedHomolosineLabel`、`interruptedHomolosineName`、`interruptedMollweideLabel`、`interruptedMollweideName`、`interruptedSinusoidalLabel`、`interruptedSinusoidalName`

`invertPoint`、`kavrayskiy5Label`、`kavrayskiy5Name`、`kavrayskiy7Label`、`kavrayskiy7Name`、`lagrangeLabel`、`lagrangeName`、`lambertCylindricalEqualAreaLabel`、`lambertCylindricalEqualAreaName`、`larriveeLabel`

`larriveeName`、`laskowskiLabel`、`laskowskiName`、`layerGrids`、`length3`、`loximuthalLabel`、`loximuthalName`、`mapDisplayDetail`、`matchZoom`、`mcbrydeThomasSineLabel`

`mcbrydeThomasSineName`、`mercatorFrame`、`mercatorLabel`、`mercatorName`、`millerLabel`、`millerName`、`mollweideLabel`、`mollweideName`、`mountModules`、`mtFlatPolarParabolicLabel`

`mtFlatPolarParabolicName`、`mtFlatPolarQuarticLabel`、`mtFlatPolarQuarticName`、`mtFlatPolarSinusoidalLabel`、`mtFlatPolarSinusoidalName`、`naturalEarth2Label`、`naturalEarth2Name`、`naturalEarthFrame`、`naturalEarthLabel`、`naturalEarthName`

`nearestLongitude`、`nellHammerLabel`、`nellHammerName`、`nicolosiLabel`、`nicolosiName`、`normalizeCamera`、`orthographicFrame`、`orthographicLabel`、`orthographicName`、`outsideRegion`

`panCamera`、`pattersonLabel`、`pattersonName`、`peirceQuincuncialLabel`、`peirceQuincuncialName`、`polyconicLabel`、`polyconicName`、`projectionDefinition`、`projectionLabels`、`projectionNames`

`projections`、`putninsP2Label`、`putninsP2Name`、`putninsP3Label`、`putninsP3Name`、`putninsP3pLabel`、`putninsP3pName`、`putninsP4pLabel`、`putninsP4pName`、`putninsP5Label`

`putninsP5Name`、`putninsP5pLabel`、`putninsP5pName`、`putninsP6Label`、`putninsP6Name`、`putninsP6pLabel`、`putninsP6pName`、`qualityPresets`、`quarticAuthalicLabel`、`quarticAuthalicName`

`rectangularPolyconicLabel`、`rectangularPolyconicName`、`registerProjection`、`registerProjectionFrame`、`registeredProjectionFrames`、`registeredProjections`、`resolveQuality`、`rewindForD3`、`ringWinding`、`robinsonLabel`

`robinsonName`、`satelliteLabel`、`satelliteName`、`shorterTurn`、`simplifyCoast`、`sinusoidalLabel`、`sinusoidalName`、`skyLongitude`、`smythEqualSurfaceLabel`、`smythEqualSurfaceName`

`sphericalMapCollection`、`stereographicLabel`、`stereographicName`、`streamPointProbe`、`streamProbe`、`surfaceDistanceM`、`surfacePosition`、`temporalScalarLayer`、`timeBracket`、`timesLabel`

`timesName`、`toUnitVector`、`toblerWorldInASquareLabel`、`toblerWorldInASquareName`、`transverseCylindricalEqualAreaLabel`、`transverseCylindricalEqualAreaName`、`transverseMercatorLabel`、`transverseMercatorName`、`trystanEdwardsLabel`、`trystanEdwardsName`

`vanDerGrinten2Label`、`vanDerGrinten2Name`、`vanDerGrinten3Label`、`vanDerGrinten3Name`、`vanDerGrintenLabel`、`vanDerGrintenName`、`vectorAngle`、`visiblePointProjector`、`wagner1Label`、`wagner1Name`

`wagner2Label`、`wagner2Name`、`wagner3Label`、`wagner3Name`、`wagner4Label`、`wagner4Name`、`wagner6Label`、`wagner6Name`、`wagner7Label`、`wagner7Name`

`wagner8Label`、`wagner8Name`、`werenskiold1Label`、`werenskiold1Name`、`winkel1Label`、`winkel1Name`、`winkelTripelLabel`、`winkelTripelName`、`withPrecision`、`wrapAngle`

`wrapLongitude`、`wrapLongitudeTo`、`wrapSigned`、`zoomCamera`

**仅类型**

`BackendCapabilities`、`Bounds`、`Camera`、`ClassLayer`、`CoreProjectionId`、`ElevationGrid`、`ElevationGridView`、`ExtendedProjectionId`、`GridRegion`、`GridRun`

`ImageryGrid`、`ImageryLayer`、`InterruptedLayout`、`LonLat`、`LongitudeRange`、`LongitudeSeam`、`MapSelection`、`ModuleContext`、`OrbModule`、`Pixel`

`Planet`、`PlanetScene`、`ProbeProjection`、`ProbeSink`、`ProjectionDefinition`、`ProjectionFamily`、`ProjectionFrame`、`ProjectionId`、`ProjectionLabel`、`ProjectionName`

`ProjectionProperty`、`QualityOptions`、`QualityPreset`、`QualitySettings`、`RawRows`、`ScalarLayer`、`StreamProbe`、`StreamProbeOptions`、`SurfaceLayer`、`TemporalFrame`

`UnitBounds`、`Vec3`、`VectorFeature`、`VectorLayer`、`Viewport`、`ZoomLimits`、`ZoomScaled`

</details>

<!-- exports:end -->

<a id="projections"></a>

### `@dajiaohuang/orbcraft/projections`

注册扩展投影或自定义公式。只需要一种额外投影时选择下方的独立入口。

`registerExtendedProjections(ids?: readonly ExtendedProjectionId[]): void`

<!-- exports:start -->

<details><summary>展开 330 个导出名称</summary>

**运行时**

`airyLabel`、`airyName`、`aitoffLabel`、`aitoffName`、`augustLabel`、`augustName`、`azimuthalEqualAreaFrame`、`azimuthalEqualAreaLabel`、`azimuthalEqualAreaName`、`azimuthalEquidistantFrame`

`azimuthalEquidistantLabel`、`azimuthalEquidistantName`、`bakerFrame`、`bakerLabel`、`bakerName`、`balthasartLabel`、`balthasartName`、`behrmannLabel`、`behrmannName`、`berghausFrame`

`berghausLabel`、`berghausName`、`berghausSeams`、`berghausStar`、`boggsEumorphicFrame`、`boggsEumorphicLabel`、`boggsEumorphicName`、`bonneLabel`、`bonneName`、`bottomleyLabel`

`bottomleyName`、`braunLabel`、`braunName`、`bromleyFrame`、`bromleyLabel`、`bromleyName`、`cassiniLabel`、`cassiniName`、`collignonLabel`、`collignonName`

`conicConformalFrame`、`conicConformalLabel`、`conicConformalName`、`conicEqualAreaFrame`、`conicEqualAreaLabel`、`conicEqualAreaName`、`conicEquidistantFrame`、`conicEquidistantLabel`、`conicEquidistantName`、`coreProjectionDefinitions`

`crasterParabolicFrame`、`crasterParabolicLabel`、`crasterParabolicName`、`defineInterruptedProjection`、`eckert1Frame`、`eckert1Label`、`eckert1Name`、`eckert2Frame`、`eckert2Label`、`eckert2Name`

`eckert3Frame`、`eckert3Label`、`eckert3Name`、`eckert4Frame`、`eckert4Label`、`eckert4Name`、`eckert5Frame`、`eckert5Label`、`eckert5Name`、`eckert6Frame`

`eckert6Label`、`eckert6Name`、`eckertGreifendorffLabel`、`eckertGreifendorffName`、`eisenlohrLabel`、`eisenlohrName`、`equalEarthFrame`、`equalEarthLabel`、`equalEarthName`、`equirectangularFrame`

`equirectangularLabel`、`equirectangularName`、`extendedProjections`、`faheyFrame`、`faheyLabel`、`faheyName`、`fitZoom`、`foucautFrame`、`foucautLabel`、`foucautName`

`foucautSinusoidalLabel`、`foucautSinusoidalName`、`gallIsographicFrame`、`gallIsographicLabel`、`gallIsographicName`、`gallPetersLabel`、`gallPetersName`、`gallStereographicLabel`、`gallStereographicName`、`ginzburg4Label`

`ginzburg4Name`、`ginzburg5Label`、`ginzburg5Name`、`ginzburg6Label`、`ginzburg6Name`、`ginzburg8Label`、`ginzburg8Name`、`ginzburg9Label`、`ginzburg9Name`、`gnomonicFrame`

`gnomonicLabel`、`gnomonicName`、`gridReading`、`gringortenQuincuncialFrame`、`gringortenQuincuncialLabel`、`gringortenQuincuncialName`、`guyouLabel`、`guyouName`、`hammerLabel`、`hammerName`

`hatanoLabel`、`hatanoName`、`hillLabel`、`hillName`、`hoboDyerLabel`、`hoboDyerName`、`homolosineFrame`、`homolosineLabel`、`homolosineName`、`hufnagelLabel`

`hufnagelName`、`hyperellipticalLabel`、`hyperellipticalName`、`interruptedBoggsFrame`、`interruptedBoggsLabel`、`interruptedBoggsName`、`interruptedFrame`、`interruptedHomolosineFrame`、`interruptedHomolosineLabel`、`interruptedHomolosineName`

`interruptedMollweideFrame`、`interruptedMollweideLabel`、`interruptedMollweideName`、`interruptedRaw`、`interruptedSinusoidalFrame`、`interruptedSinusoidalLabel`、`interruptedSinusoidalName`、`kavrayskiy5Frame`、`kavrayskiy5Label`、`kavrayskiy5Name`

`kavrayskiy7Frame`、`kavrayskiy7Label`、`kavrayskiy7Name`、`lagrangeLabel`、`lagrangeName`、`lambertCylindricalEqualAreaLabel`、`lambertCylindricalEqualAreaName`、`larriveeLabel`、`larriveeName`、`laskowskiLabel`

`laskowskiName`、`lobeClip`、`lobeOf`、`lobeReading`、`lobedProjection`、`loximuthalLabel`、`loximuthalName`、`matchZoom`、`mcbrydeThomasSineFrame`、`mcbrydeThomasSineLabel`

`mcbrydeThomasSineName`、`measureCentreScale`、`measureUnitBounds`、`measuredBounds`、`mercatorFrame`、`mercatorLabel`、`mercatorName`、`millerFrame`、`millerLabel`、`millerName`

`mollweideFrame`、`mollweideLabel`、`mollweideName`、`mtFlatPolarParabolicFrame`、`mtFlatPolarParabolicLabel`、`mtFlatPolarParabolicName`、`mtFlatPolarQuarticFrame`、`mtFlatPolarQuarticLabel`、`mtFlatPolarQuarticName`、`mtFlatPolarSinusoidalFrame`

`mtFlatPolarSinusoidalLabel`、`mtFlatPolarSinusoidalName`、`naturalEarth2Frame`、`naturalEarth2Label`、`naturalEarth2Name`、`naturalEarthFrame`、`naturalEarthLabel`、`naturalEarthName`、`nellHammerFrame`、`nellHammerLabel`

`nellHammerName`、`nicolosiLabel`、`nicolosiName`、`orthographicFrame`、`orthographicLabel`、`orthographicName`、`pattersonFrame`、`pattersonLabel`、`pattersonName`、`peirceQuincuncialFrame`

`peirceQuincuncialLabel`、`peirceQuincuncialName`、`polyconicLabel`、`polyconicName`、`projectionCatalog`、`projectionDefinition`、`projectionLabels`、`projectionNames`、`putninsP2Frame`、`putninsP2Label`

`putninsP2Name`、`putninsP3Frame`、`putninsP3Label`、`putninsP3Name`、`putninsP3pFrame`、`putninsP3pLabel`、`putninsP3pName`、`putninsP4pFrame`、`putninsP4pLabel`、`putninsP4pName`

`putninsP5Frame`、`putninsP5Label`、`putninsP5Name`、`putninsP5pFrame`、`putninsP5pLabel`、`putninsP5pName`、`putninsP6Frame`、`putninsP6Label`、`putninsP6Name`、`putninsP6pFrame`

`putninsP6pLabel`、`putninsP6pName`、`quarticAuthalicFrame`、`quarticAuthalicLabel`、`quarticAuthalicName`、`quincuncialSeams`、`quincuncialStar`、`rectangularPolyconicLabel`、`rectangularPolyconicName`、`registerExtendedProjections`

`registerProjection`、`registerProjectionFrame`、`registeredProjectionFrames`、`registeredProjections`、`robinsonFrame`、`robinsonLabel`、`robinsonName`、`satelliteLabel`、`satelliteName`、`seamsOfLobes`

`sinusoidalFrame`、`sinusoidalLabel`、`sinusoidalName`、`smythEqualSurfaceLabel`、`smythEqualSurfaceName`、`stereographicFrame`、`stereographicLabel`、`stereographicName`、`timesFrame`、`timesLabel`

`timesName`、`toblerWorldInASquareLabel`、`toblerWorldInASquareName`、`transverseCylindricalEqualAreaLabel`、`transverseCylindricalEqualAreaName`、`transverseMercatorFrame`、`transverseMercatorLabel`、`transverseMercatorName`、`trystanEdwardsLabel`、`trystanEdwardsName`

`vanDerGrinten2Label`、`vanDerGrinten2Name`、`vanDerGrinten3Label`、`vanDerGrinten3Name`、`vanDerGrintenLabel`、`vanDerGrintenName`、`wagner1Frame`、`wagner1Label`、`wagner1Name`、`wagner2Frame`

`wagner2Label`、`wagner2Name`、`wagner3Frame`、`wagner3Label`、`wagner3Name`、`wagner4Frame`、`wagner4Label`、`wagner4Name`、`wagner6Frame`、`wagner6Label`

`wagner6Name`、`wagner7Label`、`wagner7Name`、`wagner8Label`、`wagner8Name`、`werenskiold1Frame`、`werenskiold1Label`、`werenskiold1Name`、`winkel1Frame`、`winkel1Label`

`winkel1Name`、`winkelTripelFrame`、`winkelTripelLabel`、`winkelTripelName`

**仅类型**

`FrameBox`、`FrameReading`、`InterruptedLayout`、`InterruptedOptions`、`Lobe`、`LobeClip`、`Lobes`、`ProjectionDefinition`、`ProjectionFamily`、`ProjectionFrame`

`ProjectionLabel`、`ProjectionName`、`ProjectionProperty`、`RawRows`、`SeamLayout`、`UnitBounds`

</details>

<!-- exports:end -->

<a id="geodesy"></a>

### `@dajiaohuang/orbcraft/geodesy`

按指定半径计算球面距离和方位，或明确选择椭球。比较结果前核对轴长和角度制。

`triaxialGeodesicCut(body: TriaxialBody, start: LonLat, azimuth: number): TriaxialGeodesicCut`

<details><summary>展开 50 个导出名称</summary>

**运行时**

`centralAngle`、`Ellipsoid`、`finalBearing`、`geodesicCircle`、`geodesicLine`、`geodesicPath`、`geodesicPathLength`、`geodesicPolygonArea`、`geodesicPolygonPerimeter`、`geodesicRingMeasure`

`geodesicRingPerimeter`、`greatCircleLatitudeAt`、`greatCircleLongitudesAt`、`initialBearing`、`interpolateGreatCircle`、`polarCap`、`rhumbBearing`、`rhumbDestination`、`rhumbDistance`、`sphereArea`

`sphereBounds`、`sphereCentroid`、`sphereContains`、`sphereDestination`、`sphereDistance`、`sphereInsideBy`、`sphereLength`、`sphereSignedDistance`、`triaxialGeodesicCut`、`triaxialGeodesicDirect`

`triaxialGeodesicInverse`、`WGS84`、`windForSphere`、`windPolygonForD3`、`wrapLongitude`

**仅类型**

`EllipsoidShape`、`GeodesicDirect`、`GeodesicInverse`、`GeodesicLeg`、`GeodesicLineOptions`、`GeodesicPath`、`GeodesicRingMeasure`、`PolarCap`、`PolarCapOptions`、`PolarEdge`

`TriaxialBody`、`TriaxialGeodesicCut`、`TriaxialGeodesicDirect`、`TriaxialGeodesicInverse`、`WindForSphereOptions`

</details>

0.35 起椭球上的多点路径有现成函数：`geodesicPath(ellipsoid, points)` 给出相邻点间每段测地线的长度（米）和两端方位，加上总长；`geodesicPathLength(ellipsoid, points)` 只要总长；`geodesicLine(ellipsoid, points, {step, maxParts})` 把每段按不超过 `step` 米（默认 50 000）切开，返回一条 `LineString`，球面地图画出的是椭球上的路径，不是两端之间的大圆（每段最多 `maxParts` 份，默认 512）。输入点原样保留，新切出的点经度在 [-180, 180]；跨日界线的段在球面上由 d3 画成短的那一边，平面上要先自行在日界线处切开。点不足两个时没有分段，总长为 0。坐标不是有限数或纬度超过 ±90° 时抛 RangeError。

```ts
import {Ellipsoid, WGS84, geodesicLine, geodesicPath} from '@dajiaohuang/orbcraft/geodesy'

const wgs84 = new Ellipsoid(WGS84.a, WGS84.f)
const {legs, total} = geodesicPath(wgs84, [[0, 0], [10, 20], [-170, 60]])
const line = geodesicLine(wgs84, [[0, 0], [10, 20]], {step: 25_000})
```

<a id="geodesy-triaxial"></a>

### `@dajiaohuang/orbcraft/geodesy/triaxial`

给定三个半轴求测地线、切点与长度。保留求解器的精度和收敛信息。

`triaxialGeodesicCut(body: TriaxialBody, start: LonLat, azimuth: number): TriaxialGeodesicCut`

<details><summary>展开 16 个导出名称</summary>

**运行时**

`triaxialGeodesicCircle`、`triaxialGeodesicCut`、`triaxialGeodesicDirect`、`triaxialGeodesicInverse`、`triaxialGeodesicLine`、`triaxialLength`、`triaxialPolygonArea`、`triaxialRhumbDestination`、`triaxialRhumbInverse`、`triaxialSurfaceArea`

**仅类型**

`TriaxialBody`、`TriaxialGeodesicCut`、`TriaxialGeodesicDirect`、`TriaxialGeodesicInverse`、`TriaxialMeasure`、`TriaxialRhumb`

</details>

<a id="geodesy-locate"></a>

### `@dajiaohuang/orbcraft/geodesy/locate`

从带距离或方位的约束估计球面位置。保存残差，以便发现相互矛盾的约束。

`locateOnSphere(constraints: readonly LocateConstraint[], options: LocateOptions): LocateResult`

**运行时**

`locateOnSphere`

**仅类型**

`LocateConstraint`、`LocateOptions`、`LocateResidual`、`LocateResult`

<a id="geodesy-bodies"></a>

### `@dajiaohuang/orbcraft/geodesy/bodies`

按标识读取天体预设和形状。记录参数来源及半径选取方式，未知 ID 要处理空值。

`bodyPresets(): readonly BodyPreset[]`

**运行时**

`bodyPreset`、`bodyPresets`、`bodyShape`、`PCK00011`、`volumetricRadius`

**仅类型**

`BodyPreset`、`BodyRadii`

<a id="geodesy-gravity"></a>

### `@dajiaohuang/orbcraft/geodesy/gravity`

按 NAIF 编号读取 `gm_de440` 的引力参数，单位 m³/s²。缺条目返回 `undefined`，不推算。

`bodyGravity(naif: number): BodyGravity | undefined`

**运行时**

`bodyGravities`、`bodyGravity`、`GM_DE440`

**仅类型**

`BodyGravity`、`BodyGravityKind`、`BodyGravityStatus`

<a id="geodesy-earth-lighting"></a>

### `@dajiaohuang/orbcraft/geodesy/earth-lighting`

由预计算数据包给出 2000 至 2050 年任一 UTC 时刻的日月位置。读取器不修改输入缓冲区，数据包由宿主提供。

`createEarthLighting(data: ArrayBuffer): (utcMs: number) => EarthLighting`

**运行时**

`createEarthLighting`、`lightingRange`、`readEarthLightingHeader`

**仅类型**

`EarthLighting`、`EarthLightingHeader`

<a id="guides"></a>

### `@dajiaohuang/orbcraft/guides`

生成经纬网、比例尺、变形指示和昼夜分界。比例尺使用当前投影的局部尺度。

`triaxialEllipsoid(shape: TriaxialShape): TriaxialEllipsoid`

<details><summary>展开 35 个导出名称</summary>

**运行时**

`distortion`、`graticule`、`graticuleLabelBoxes`、`graticuleLabels`、`graticuleText`、`greatCircleLine`、`greatCircleRoute`、`groundFrame`、`isAntipodalRoute`、`localFrame`、`nightHemisphere`、`rhumbRoute`

`scaleBar`、`solarAltitude`、`solarDeclination`、`starDirection`、`subsolarPoint`、`terminator`、`tissotIndicatrices`、`triaxialDistortion`、`triaxialEllipsoid`、`viewGraticule`

**仅类型**

`Distortion`、`GraticuleLabel`、`GraticuleLabelBox`、`GraticuleLabelOptions`、`GraticuleLine`、`GraticuleOptions`、`NightOptions`、`RouteOptions`、`ScaleBar`、`TriaxialEllipsoid`

`TriaxialShape`、`ViewGraticule`、`ViewGraticuleOptions`

</details>

<a id="projections-catalog"></a>

### `@dajiaohuang/orbcraft/projections/catalog`

投影选择器使用的选项和目录。按需启用公式时参阅下方独立投影模块。

<details><summary>展开 121 个导出名称</summary>

**运行时**

`airyChoice`、`aitoffChoice`、`augustChoice`、`azimuthalEqualAreaChoice`、`azimuthalEquidistantChoice`、`bakerChoice`、`balthasartChoice`、`behrmannChoice`、`berghausChoice`、`boggsEumorphicChoice`

`bonneChoice`、`bottomleyChoice`、`braunChoice`、`bromleyChoice`、`cassiniChoice`、`collignonChoice`、`conicConformalChoice`、`conicEqualAreaChoice`、`conicEquidistantChoice`、`crasterParabolicChoice`

`eckert1Choice`、`eckert2Choice`、`eckert3Choice`、`eckert4Choice`、`eckert5Choice`、`eckert6Choice`、`eckertGreifendorffChoice`、`eisenlohrChoice`、`equalEarthChoice`、`equirectangularChoice`

`faheyChoice`、`findProjectionChoice`、`foucautChoice`、`foucautSinusoidalChoice`、`gallIsographicChoice`、`gallPetersChoice`、`gallStereographicChoice`、`ginzburg4Choice`、`ginzburg5Choice`、`ginzburg6Choice`

`ginzburg8Choice`、`ginzburg9Choice`、`gnomonicChoice`、`gringortenQuincuncialChoice`、`groupProjectionChoices`、`guyouChoice`、`hammerChoice`、`hatanoChoice`、`hillChoice`、`hoboDyerChoice`

`homolosineChoice`、`hufnagelChoice`、`hyperellipticalChoice`、`interruptedBoggsChoice`、`interruptedHomolosineChoice`、`interruptedMollweideChoice`、`interruptedSinusoidalChoice`、`kavrayskiy5Choice`、`kavrayskiy7Choice`、`lagrangeChoice`

`lambertCylindricalEqualAreaChoice`、`larriveeChoice`、`laskowskiChoice`、`loadProjectionChoice`、`loximuthalChoice`、`mcbrydeThomasSineChoice`、`mercatorChoice`、`millerChoice`、`mollweideChoice`、`mtFlatPolarParabolicChoice`

`mtFlatPolarQuarticChoice`、`mtFlatPolarSinusoidalChoice`、`naturalEarth2Choice`、`naturalEarthChoice`、`nellHammerChoice`、`nicolosiChoice`、`orthographicChoice`、`pattersonChoice`、`peirceQuincuncialChoice`、`polyconicChoice`

`projectionChoice`、`projectionChoices`、`projectionGroupOf`、`projectionGroups`、`projectionReady`、`putninsP2Choice`、`putninsP3Choice`、`putninsP3pChoice`、`putninsP4pChoice`、`putninsP5Choice`

`putninsP5pChoice`、`putninsP6Choice`、`putninsP6pChoice`、`quarticAuthalicChoice`、`readProjectionChoice`、`rectangularPolyconicChoice`、`robinsonChoice`、`satelliteChoice`、`sinusoidalChoice`、`smythEqualSurfaceChoice`

`stereographicChoice`、`timesChoice`、`toblerWorldInASquareChoice`、`transverseCylindricalEqualAreaChoice`、`transverseMercatorChoice`、`trystanEdwardsChoice`、`vanDerGrinten2Choice`、`vanDerGrinten3Choice`、`vanDerGrintenChoice`、`wagner1Choice`

`wagner2Choice`、`wagner3Choice`、`wagner4Choice`、`wagner6Choice`、`wagner7Choice`、`wagner8Choice`、`werenskiold1Choice`、`winkel1Choice`、`winkelTripelChoice`

**仅类型**

`ProjectionChoice`、`ProjectionGroup`

</details>

0.35 起目录按 id 查找、读取和加载的函数都在这里。列表是页面自己的（`[equalEarthChoice, mollweideChoice, …]`），所以页面只带它点名的加载器。`findProjectionChoice(list, id)` 返回列表中的选项或 undefined；`readProjectionChoice(list, value, fallback?)` 读 URL 或存储里的值，找不到就取回退 id 的选项（默认列表第一项），列表为空或回退不在列表里时抛 RangeError；`loadProjectionChoice(list, id)` 对 `createProjection` 已认识的地图（核心地图或已注册的）立即完成，对列表里的加载其模块，对既不在列表也未注册的 id 拒绝。

0.37.0 起，每个选项单独成一个模块（名称取自 `core/names/<id>`，同样每个投影一个模块）。`projectionChoices`、菜单分组（`projectionGroups`、`groupProjectionChoices`）以及查找函数各在不同的模块里，这个入口只负责汇总，导出名不变。打包器把一个模块整体放进一个块，块里包含所有页面用到的该模块语句。此前，如果地图路由点名了四个选项，而后来的块读取 `projectionNames` 或 `projectionChoices`，79 个名称都会落到路由上。evo-neon 的地图路由因此比站点自写的表多 3.0 KiB gzip，现在多 0.5 KiB，多出的是四个名称和查找函数。测量工具是 `bun tools/perf/catalog-0370.ts [packageRoot]`。

```ts
import {equalEarthChoice, mollweideChoice, readProjectionChoice, loadProjectionChoice} from '@dajiaohuang/orbcraft/projections/catalog'

const choices = [equalEarthChoice, mollweideChoice]
const id = readProjectionChoice(choices, new URLSearchParams(location.search).get('map'), 'equal-earth').id
await loadProjectionChoice(choices, id)
```

<a id="geodesy-obliquity"></a>

### `@dajiaohuang/orbcraft/geodesy/obliquity`

黄赤交角和黄道、赤道坐标之间的转换。调用前确认所用的历元、角度单位和模型。

<details><summary>展开 17 个导出名称</summary>

**运行时**

`ARCSECOND`、`centuriesSinceJ2000`、`eclipticToEquatorial`、`equatorialToEcliptic`、`J2000_JULIAN_DATE`、`JULIAN_CENTURY_DAYS`、`meanObliquity`、`meanObliquityArcseconds`、`meanObliquityDegrees`、`OBLIQUITY_IAU1976`

`OBLIQUITY_IAU2006`、`OBLIQUITY_J2000_ARCSECONDS`、`OBLIQUITY_J2000_RADIANS`、`OBLIQUITY_MODELS`

**仅类型**

`ConstantSource`、`ObliquityModel`、`Vector3`

</details>

## 独立投影模块

| 导入路径 | 导出 |
| --- | --- |
| `@dajiaohuang/orbcraft/projections/airy` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/aitoff` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/august` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/azimuthal-equal-area` | `register`、`azimuthalEqualAreaFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/azimuthal-equidistant` | `register`、`azimuthalEquidistantFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/baker` | `register`、`bakerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/balthasart` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/behrmann` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/berghaus` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/boggs-eumorphic` | `register`、`boggsEumorphicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/bonne` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/bottomley` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/braun` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/bromley` | `register`、`bromleyFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/cassini` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/collignon` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/conic-conformal` | `register`、`conicConformalFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/conic-equal-area` | `register`、`conicEqualAreaFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/conic-equidistant` | `register`、`conicEquidistantFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/craster-parabolic` | `register`、`crasterParabolicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-1` | `register`、`eckert1Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-2` | `register`、`eckert2Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-3` | `register`、`eckert3Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-4` | `register`、`eckert4Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-5` | `register`、`eckert5Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-6` | `register`、`eckert6Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/eckert-greifendorff` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/eisenlohr` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/fahey` | `register`、`faheyFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/foucaut` | `register`、`foucautFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/foucaut-sinusoidal` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gall-isographic` | `register`、`gallIsographicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/gall-peters` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gall-stereographic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-4` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-5` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-6` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-8` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-9` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gnomonic` | `register`、`gnomonicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/gringorten-quincuncial` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/guyou` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hammer` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hatano` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hill` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hobo-dyer` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/homolosine` | `register`、`homolosineFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/hufnagel` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hyperelliptical` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/interrupted-boggs` | `register`、`definition`、`interruptedBoggsFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-homolosine` | `register`、`definition`、`interruptedHomolosineFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-mollweide` | `register`、`definition`、`interruptedMollweideFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-sinusoidal` | `register`、`definition`、`interruptedSinusoidalFrame` |
| `@dajiaohuang/orbcraft/projections/kavrayskiy-5` | `register`、`kavrayskiy5Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/kavrayskiy-7` | `register`、`kavrayskiy7Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/lagrange` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/larrivee` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/laskowski` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/loximuthal` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/mcbryde-thomas-sine` | `register`、`mcbrydeThomasSineFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/miller` | `register`、`millerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mollweide` | `register`、`mollweideFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-parabolic` | `register`、`mtFlatPolarParabolicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-quartic` | `register`、`mtFlatPolarQuarticFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-sinusoidal` | `register`、`mtFlatPolarSinusoidalFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/natural-earth-2` | `register`、`naturalEarth2Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/nell-hammer` | `register`、`nellHammerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/nicolosi` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/patterson` | `register`、`pattersonFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/peirce-quincuncial` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/polyconic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p2` | `register`、`putninsP2Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p3` | `register`、`putninsP3Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p3p` | `register`、`putninsP3pFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p4p` | `register`、`putninsP4pFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p5` | `register`、`putninsP5Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p5p` | `register`、`putninsP5pFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p6` | `register`、`putninsP6Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/putnins-p6p` | `register`、`putninsP6pFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/quartic-authalic` | `register`、`quarticAuthalicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/rectangular-polyconic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/robinson` | `register`、`robinsonFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/satellite` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/sinusoidal` | `register`、`sinusoidalFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/smyth-equal-surface` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/stereographic` | `register`、`stereographicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/times` | `register`、`timesFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/tobler-world-in-a-square` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/transverse-cylindrical-equal-area` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/transverse-mercator` | `register`、`transverseMercatorFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/trystan-edwards` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten-2` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten-3` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-1` | `register`、`wagner1Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-2` | `register`、`wagner2Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-3` | `register`、`wagner3Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-4` | `register`、`wagner4Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-6` | `register`、`wagner6Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-7` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-8` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/werenskiold-1` | `register`、`werenskiold1Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/winkel-1` | `register`、`winkel1Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/winkel-tripel` | `register`、`winkelTripelFrame`、`definition` |

## 专题与历史资料

- [天体与球面分区](../bodies-0180.md)
- [按公式注册裁剪规则](../cull-split.md)
- [什么是投影视域](../frames-0154.md)
- [内置投影的边界](../frames-core-0155.md)
- [扩展投影的边界](../frames-more-0155.md)
- [选择距离与面积模型](../geodesy.md)
- [三轴最短线与切点](../geodesy-0158.md)
- [三轴测量入口](../geodesy-0159.md)
- [迁移既有地图](../migration.md)
- [切换投影保持比例](../proj-0156.md)
- [分瓣地图与星图](../proj-0180.md)
- [根据用途选择投影](../projections.md)
- [缩放状态与显示名称](../zoom-names-0155.md)
