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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="core"></a>

### `@dajiaohuang/orbcraft`

定义天体与相机，构造投影，完成屏幕坐标和经纬度之间的转换。先在此明确半径与视口。

`registerProjectionFrame(...frames: ProjectionFrame[]): void`

<details><summary>展开 276 个导出名称</summary>

**运行时**

`aitoffLabel`、`aitoffName`、`antimeridianOffset`、`arcAngle`、`arcAngleOfVectors`、`augustLabel`、`augustName`、`azimuthalEqualAreaLabel`、`azimuthalEqualAreaName`、`azimuthalEquidistantLabel`

`azimuthalEquidistantName`、`bakerLabel`、`bakerName`、`behrmannLabel`、`behrmannName`、`berghausLabel`、`berghausName`、`boggsEumorphicLabel`、`boggsEumorphicName`、`bonneLabel`

`bonneName`、`bottomleyLabel`、`bottomleyName`、`bromleyLabel`、`bromleyName`、`builtInBackends`、`ByteCache`、`centralAngle`、`circularMeanLongitude`、`collignonLabel`

`collignonName`、`conicConformalLabel`、`conicConformalName`、`conicEqualAreaLabel`、`conicEqualAreaName`、`conicEquidistantLabel`、`conicEquidistantName`、`coreProjectionDefinitions`、`crasterParabolicLabel`、`crasterParabolicName`

`createProjection`、`cross3`、`DEFAULT_ZOOM_LIMITS`、`defineImageryGrid`、`definePlanet`、`DEG`、`destinationByAngle`、`dot3`、`eckert1Label`、`eckert1Name`

`eckert2Label`、`eckert2Name`、`eckert3Label`、`eckert3Name`、`eckert4Label`、`eckert4Name`、`eckert5Label`、`eckert5Name`、`eckert6Label`、`eckert6Name`

`eisenlohrLabel`、`eisenlohrName`、`equalAreaCell`、`equalEarthFrame`、`equalEarthLabel`、`equalEarthName`、`equirectangularFrame`、`equirectangularLabel`、`equirectangularName`、`faheyLabel`

`faheyName`、`fitZoom`、`foucautLabel`、`foucautName`、`foucautSinusoidalLabel`、`foucautSinusoidalName`、`FrameBudget`、`fromSkyLongitude`、`fromUnitVector`、`fromUnitVectorTo`

`gallPetersLabel`、`gallPetersName`、`gallStereographicLabel`、`gallStereographicName`、`ginzburg4Label`、`ginzburg4Name`、`ginzburg5Label`、`ginzburg5Name`、`ginzburg8Label`、`ginzburg8Name`

`gnomonicLabel`、`gnomonicName`、`greatCircleInterpolator`、`gringortenQuincuncialLabel`、`gringortenQuincuncialName`、`guyouLabel`、`guyouName`、`hammerLabel`、`hammerName`、`hillLabel`

`hillName`、`homolosineLabel`、`homolosineName`、`hufnagelLabel`、`hufnagelName`、`hyperellipticalLabel`、`hyperellipticalName`、`initialBearing`、`interpolateGreatCircle`、`interruptedBoggsLabel`

`interruptedBoggsName`、`interruptedHomolosineLabel`、`interruptedHomolosineName`、`interruptedMollweideLabel`、`interruptedMollweideName`、`interruptedSinusoidalLabel`、`interruptedSinusoidalName`、`invertPoint`、`kavrayskiy7Label`、`kavrayskiy7Name`

`lagrangeLabel`、`lagrangeName`、`lambertCylindricalEqualAreaLabel`、`lambertCylindricalEqualAreaName`、`larriveeLabel`、`larriveeName`、`laskowskiLabel`、`laskowskiName`、`LatestRequest`、`layerGrids`

`length3`、`loximuthalLabel`、`loximuthalName`、`mapDisplayDetail`、`matchZoom`、`MERCATOR_LATITUDE_LIMIT`、`mercatorFrame`、`mercatorLabel`、`mercatorName`、`millerLabel`

`millerName`、`mollweideLabel`、`mollweideName`、`mountModules`、`mtFlatPolarParabolicLabel`、`mtFlatPolarParabolicName`、`mtFlatPolarQuarticLabel`、`mtFlatPolarQuarticName`、`mtFlatPolarSinusoidalLabel`、`mtFlatPolarSinusoidalName`

`naturalEarth2Label`、`naturalEarth2Name`、`naturalEarthFrame`、`naturalEarthLabel`、`naturalEarthName`、`nearestLongitude`、`nellHammerLabel`、`nellHammerName`、`normalizeCamera`、`orthographicFrame`

`orthographicLabel`、`orthographicName`、`outsideRegion`、`panCamera`、`pattersonLabel`、`pattersonName`、`peirceQuincuncialLabel`、`peirceQuincuncialName`、`polyconicLabel`、`polyconicName`

`projectionDefinition`、`projectionLabels`、`projectionNames`、`projections`、`qualityPresets`、`RAD`、`rectangularPolyconicLabel`、`rectangularPolyconicName`、`registeredProjectionFrames`、`registeredProjections`

`registerProjection`、`registerProjectionFrame`、`resolveQuality`、`rewindForD3`、`ringWinding`、`robinsonLabel`、`robinsonName`、`satelliteLabel`、`satelliteName`、`shorterTurn`

`simplifyCoast`、`sinusoidalLabel`、`sinusoidalName`、`skyLongitude`、`sphericalMapCollection`、`stereographicLabel`、`stereographicName`、`streamPointProbe`、`streamProbe`、`surfaceDistanceM`

`surfacePosition`、`temporalScalarLayer`、`timeBracket`、`timesLabel`、`timesName`、`toUnitVector`、`transverseMercatorLabel`、`transverseMercatorName`、`vanDerGrinten2Label`、`vanDerGrinten2Name`

`vanDerGrinten3Label`、`vanDerGrinten3Name`、`vanDerGrintenLabel`、`vanDerGrintenName`、`vectorAngle`、`visiblePointProjector`、`wagner4Label`、`wagner4Name`、`wagner6Label`、`wagner6Name`

`wagner7Label`、`wagner7Name`、`wagner8Label`、`wagner8Name`、`winkelTripelLabel`、`winkelTripelName`、`wrapAngle`、`wrapLongitude`、`wrapLongitudeTo`、`wrapSigned`

`zoomCamera`

**仅类型**

`BackendCapabilities`、`Bounds`、`Camera`、`ClassLayer`、`CoreProjectionId`、`ElevationGrid`、`ElevationGridView`、`ExtendedProjectionId`、`GridRegion`、`GridRun`

`ImageryGrid`、`ImageryLayer`、`LongitudeRange`、`LongitudeSeam`、`LonLat`、`MapSelection`、`ModuleContext`、`OrbModule`、`Pixel`、`Planet`

`PlanetScene`、`ProbeProjection`、`ProbeSink`、`ProjectionDefinition`、`ProjectionFamily`、`ProjectionFrame`、`ProjectionId`、`ProjectionLabel`、`ProjectionName`、`ProjectionProperty`

`QualityOptions`、`QualityPreset`、`QualitySettings`、`ScalarLayer`、`StreamProbe`、`StreamProbeOptions`、`SurfaceLayer`、`TemporalFrame`、`UnitBounds`、`Vec3`

`VectorFeature`、`VectorLayer`、`Viewport`、`ZoomLimits`、`ZoomScaled`

</details>

<a id="projections"></a>

### `@dajiaohuang/orbcraft/projections`

注册扩展投影或自定义公式。只需要一种额外投影时选择下方的独立入口。

`registerExtendedProjections(ids?: readonly ExtendedProjectionId[]): void`

<details><summary>展开 249 个导出名称</summary>

**运行时**

`aitoffLabel`、`aitoffName`、`augustLabel`、`augustName`、`azimuthalEqualAreaFrame`、`azimuthalEqualAreaLabel`、`azimuthalEqualAreaName`、`azimuthalEquidistantFrame`、`azimuthalEquidistantLabel`、`azimuthalEquidistantName`

`bakerFrame`、`bakerLabel`、`bakerName`、`behrmannLabel`、`behrmannName`、`berghausFrame`、`berghausLabel`、`berghausName`、`berghausSeams`、`berghausStar`

`boggsEumorphicFrame`、`boggsEumorphicLabel`、`boggsEumorphicName`、`bonneLabel`、`bonneName`、`bottomleyLabel`、`bottomleyName`、`bromleyFrame`、`bromleyLabel`、`bromleyName`

`collignonLabel`、`collignonName`、`conicConformalFrame`、`conicConformalLabel`、`conicConformalName`、`conicEqualAreaFrame`、`conicEqualAreaLabel`、`conicEqualAreaName`、`conicEquidistantFrame`、`conicEquidistantLabel`

`conicEquidistantName`、`coreProjectionDefinitions`、`crasterParabolicFrame`、`crasterParabolicLabel`、`crasterParabolicName`、`defineInterruptedProjection`、`eckert1Frame`、`eckert1Label`、`eckert1Name`、`eckert2Frame`

`eckert2Label`、`eckert2Name`、`eckert3Frame`、`eckert3Label`、`eckert3Name`、`eckert4Frame`、`eckert4Label`、`eckert4Name`、`eckert5Frame`、`eckert5Label`

`eckert5Name`、`eckert6Frame`、`eckert6Label`、`eckert6Name`、`eisenlohrLabel`、`eisenlohrName`、`equalEarthFrame`、`equalEarthLabel`、`equalEarthName`、`equirectangularFrame`

`equirectangularLabel`、`equirectangularName`、`extendedProjections`、`faheyFrame`、`faheyLabel`、`faheyName`、`fitZoom`、`foucautFrame`、`foucautLabel`、`foucautName`

`foucautSinusoidalLabel`、`foucautSinusoidalName`、`gallPetersLabel`、`gallPetersName`、`gallStereographicLabel`、`gallStereographicName`、`ginzburg4Label`、`ginzburg4Name`、`ginzburg5Label`、`ginzburg5Name`

`ginzburg8Label`、`ginzburg8Name`、`gnomonicFrame`、`gnomonicLabel`、`gnomonicName`、`gridReading`、`gringortenQuincuncialFrame`、`gringortenQuincuncialLabel`、`gringortenQuincuncialName`、`guyouLabel`

`guyouName`、`hammerLabel`、`hammerName`、`hillLabel`、`hillName`、`homolosineFrame`、`homolosineLabel`、`homolosineName`、`hufnagelLabel`、`hufnagelName`

`hyperellipticalLabel`、`hyperellipticalName`、`interruptedBoggsFrame`、`interruptedBoggsLabel`、`interruptedBoggsName`、`interruptedFrame`、`interruptedHomolosineFrame`、`interruptedHomolosineLabel`、`interruptedHomolosineName`、`interruptedMollweideFrame`

`interruptedMollweideLabel`、`interruptedMollweideName`、`interruptedRaw`、`interruptedSinusoidalFrame`、`interruptedSinusoidalLabel`、`interruptedSinusoidalName`、`kavrayskiy7Frame`、`kavrayskiy7Label`、`kavrayskiy7Name`、`lagrangeLabel`

`lagrangeName`、`lambertCylindricalEqualAreaLabel`、`lambertCylindricalEqualAreaName`、`larriveeLabel`、`larriveeName`、`laskowskiLabel`、`laskowskiName`、`lobeClip`、`lobedProjection`、`lobeOf`

`lobeReading`、`loximuthalLabel`、`loximuthalName`、`matchZoom`、`measureCentreScale`、`measuredBounds`、`measureUnitBounds`、`mercatorFrame`、`mercatorLabel`、`mercatorName`

`millerFrame`、`millerLabel`、`millerName`、`mollweideFrame`、`mollweideLabel`、`mollweideName`、`mtFlatPolarParabolicFrame`、`mtFlatPolarParabolicLabel`、`mtFlatPolarParabolicName`、`mtFlatPolarQuarticFrame`

`mtFlatPolarQuarticLabel`、`mtFlatPolarQuarticName`、`mtFlatPolarSinusoidalFrame`、`mtFlatPolarSinusoidalLabel`、`mtFlatPolarSinusoidalName`、`naturalEarth2Frame`、`naturalEarth2Label`、`naturalEarth2Name`、`naturalEarthFrame`、`naturalEarthLabel`

`naturalEarthName`、`nellHammerFrame`、`nellHammerLabel`、`nellHammerName`、`orthographicFrame`、`orthographicLabel`、`orthographicName`、`pattersonFrame`、`pattersonLabel`、`pattersonName`

`peirceQuincuncialFrame`、`peirceQuincuncialLabel`、`peirceQuincuncialName`、`polyconicLabel`、`polyconicName`、`projectionCatalog`、`projectionDefinition`、`projectionLabels`、`projectionNames`、`quincuncialSeams`

`quincuncialStar`、`rectangularPolyconicLabel`、`rectangularPolyconicName`、`registeredProjectionFrames`、`registeredProjections`、`registerExtendedProjections`、`registerProjection`、`registerProjectionFrame`、`robinsonFrame`、`robinsonLabel`

`robinsonName`、`satelliteLabel`、`satelliteName`、`seamsOfLobes`、`sinusoidalFrame`、`sinusoidalLabel`、`sinusoidalName`、`stereographicFrame`、`stereographicLabel`、`stereographicName`

`timesFrame`、`timesLabel`、`timesName`、`transverseMercatorFrame`、`transverseMercatorLabel`、`transverseMercatorName`、`vanDerGrinten2Label`、`vanDerGrinten2Name`、`vanDerGrinten3Label`、`vanDerGrinten3Name`

`vanDerGrintenLabel`、`vanDerGrintenName`、`wagner4Frame`、`wagner4Label`、`wagner4Name`、`wagner6Frame`、`wagner6Label`、`wagner6Name`、`wagner7Label`、`wagner7Name`

`wagner8Label`、`wagner8Name`、`winkelTripelFrame`、`winkelTripelLabel`、`winkelTripelName`

**仅类型**

`FrameBox`、`FrameReading`、`InterruptedOptions`、`Lobe`、`LobeClip`、`Lobes`、`ProjectionDefinition`、`ProjectionFamily`、`ProjectionFrame`、`ProjectionLabel`

`ProjectionName`、`ProjectionProperty`、`SeamLayout`、`UnitBounds`

</details>

<a id="geodesy"></a>

### `@dajiaohuang/orbcraft/geodesy`

按指定半径计算球面距离和方位，或明确选择椭球。比较结果前核对轴长和角度制。

`triaxialGeodesicCut(body: TriaxialBody, start: LonLat, azimuth: number): TriaxialGeodesicCut`

<details><summary>展开 40 个导出名称</summary>

**运行时**

`centralAngle`、`Ellipsoid`、`finalBearing`、`geodesicCircle`、`geodesicPolygonArea`、`greatCircleLatitudeAt`、`greatCircleLongitudesAt`、`initialBearing`、`interpolateGreatCircle`、`polarCap`

`rhumbBearing`、`rhumbDestination`、`rhumbDistance`、`sphereArea`、`sphereBounds`、`sphereCentroid`、`sphereContains`、`sphereDestination`、`sphereDistance`、`sphereInsideBy`

`sphereLength`、`sphereSignedDistance`、`triaxialGeodesicCut`、`triaxialGeodesicDirect`、`triaxialGeodesicInverse`、`WGS84`、`windForSphere`、`windPolygonForD3`、`wrapLongitude`

**仅类型**

`EllipsoidShape`、`GeodesicDirect`、`GeodesicInverse`、`PolarCap`、`PolarCapOptions`、`PolarEdge`、`TriaxialBody`、`TriaxialGeodesicCut`、`TriaxialGeodesicDirect`、`TriaxialGeodesicInverse`

`WindForSphereOptions`

</details>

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

<details><summary>展开 87 个导出名称</summary>

**运行时**

`aitoffChoice`、`augustChoice`、`azimuthalEqualAreaChoice`、`azimuthalEquidistantChoice`、`bakerChoice`、`behrmannChoice`、`berghausChoice`、`boggsEumorphicChoice`、`bonneChoice`、`bottomleyChoice`

`bromleyChoice`、`collignonChoice`、`conicConformalChoice`、`conicEqualAreaChoice`、`conicEquidistantChoice`、`crasterParabolicChoice`、`eckert1Choice`、`eckert2Choice`、`eckert3Choice`、`eckert4Choice`

`eckert5Choice`、`eckert6Choice`、`eisenlohrChoice`、`equalEarthChoice`、`equirectangularChoice`、`faheyChoice`、`foucautChoice`、`foucautSinusoidalChoice`、`gallPetersChoice`、`gallStereographicChoice`

`ginzburg4Choice`、`ginzburg5Choice`、`ginzburg8Choice`、`gnomonicChoice`、`gringortenQuincuncialChoice`、`groupProjectionChoices`、`guyouChoice`、`hammerChoice`、`hillChoice`、`homolosineChoice`

`hufnagelChoice`、`hyperellipticalChoice`、`interruptedBoggsChoice`、`interruptedHomolosineChoice`、`interruptedMollweideChoice`、`interruptedSinusoidalChoice`、`kavrayskiy7Choice`、`lagrangeChoice`、`lambertCylindricalEqualAreaChoice`、`larriveeChoice`

`laskowskiChoice`、`loximuthalChoice`、`mercatorChoice`、`millerChoice`、`mollweideChoice`、`mtFlatPolarParabolicChoice`、`mtFlatPolarQuarticChoice`、`mtFlatPolarSinusoidalChoice`、`naturalEarth2Choice`、`naturalEarthChoice`

`nellHammerChoice`、`orthographicChoice`、`pattersonChoice`、`peirceQuincuncialChoice`、`polyconicChoice`、`projectionChoice`、`projectionChoices`、`projectionGroupOf`、`projectionGroups`、`projectionReady`

`rectangularPolyconicChoice`、`robinsonChoice`、`satelliteChoice`、`sinusoidalChoice`、`stereographicChoice`、`timesChoice`、`transverseMercatorChoice`、`vanDerGrinten2Choice`、`vanDerGrinten3Choice`、`vanDerGrintenChoice`

`wagner4Choice`、`wagner6Choice`、`wagner7Choice`、`wagner8Choice`、`winkelTripelChoice`

**仅类型**

`ProjectionChoice`、`ProjectionGroup`

</details>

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
| `@dajiaohuang/orbcraft/projections/aitoff` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/august` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/azimuthal-equal-area` | `register`、`azimuthalEqualAreaFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/azimuthal-equidistant` | `register`、`azimuthalEquidistantFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/baker` | `register`、`bakerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/behrmann` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/berghaus` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/boggs-eumorphic` | `register`、`boggsEumorphicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/bonne` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/bottomley` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/bromley` | `register`、`bromleyFrame`、`definition` |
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
| `@dajiaohuang/orbcraft/projections/eisenlohr` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/fahey` | `register`、`faheyFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/foucaut` | `register`、`foucautFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/foucaut-sinusoidal` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gall-peters` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gall-stereographic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-4` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-5` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/ginzburg-8` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/gnomonic` | `register`、`gnomonicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/gringorten-quincuncial` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/guyou` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hammer` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hill` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/homolosine` | `register`、`homolosineFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/hufnagel` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/hyperelliptical` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/interrupted-boggs` | `register`、`definition`、`interruptedBoggsFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-homolosine` | `register`、`definition`、`interruptedHomolosineFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-mollweide` | `register`、`definition`、`interruptedMollweideFrame` |
| `@dajiaohuang/orbcraft/projections/interrupted-sinusoidal` | `register`、`definition`、`interruptedSinusoidalFrame` |
| `@dajiaohuang/orbcraft/projections/kavrayskiy-7` | `register`、`kavrayskiy7Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/lagrange` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/lambert-cylindrical-equal-area` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/larrivee` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/laskowski` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/loximuthal` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/miller` | `register`、`millerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mollweide` | `register`、`mollweideFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-parabolic` | `register`、`mtFlatPolarParabolicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-quartic` | `register`、`mtFlatPolarQuarticFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/mt-flat-polar-sinusoidal` | `register`、`mtFlatPolarSinusoidalFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/natural-earth-2` | `register`、`naturalEarth2Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/nell-hammer` | `register`、`nellHammerFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/patterson` | `register`、`pattersonFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/peirce-quincuncial` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/polyconic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/rectangular-polyconic` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/robinson` | `register`、`robinsonFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/satellite` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/sinusoidal` | `register`、`sinusoidalFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/stereographic` | `register`、`stereographicFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/times` | `register`、`timesFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/transverse-mercator` | `register`、`transverseMercatorFrame`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten-2` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/van-der-grinten-3` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-4` | `register`、`wagner4Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-6` | `register`、`wagner6Frame`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-7` | `register`、`definition` |
| `@dajiaohuang/orbcraft/projections/wagner-8` | `register`、`definition` |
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
