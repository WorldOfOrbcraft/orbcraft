# 编辑、世界包与模拟

[全库手册](../README.md) · [集成契约](../integration-contract.md)

先为编辑会话设置历史上限，再处理工具输入。下面从空图层开始。

```ts
import { createEditState } from '@dajiaohuang/orbcraft/editor'

const state = createEditState([], { historyLimit: 50 })
console.log(state.features.length)
```

初始要素数为 0。一次拖动结束后提交一次编辑，取消时恢复拖动前的要素。保存前检查闭环、洞、邻接和 ID。撤销历史有上限，另行保存可重新打开的工程。

世界包记录授权与素材出处。模拟输出另存输入版本、步长、迭代次数和随机种子。比较两次扩散时保持网格和边界条件相同。对外展示时区分实测、设定与示意推算。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="editor"></a>

### `@dajiaohuang/orbcraft/editor`

以命令更新要素，管理撤销、重做、地形笔刷和工程序列化。保存原始数据与编辑记录。

`slerp(a: LonLat, b: LonLat, t: number): LonLat`

<details><summary>展开 84 个导出名称</summary>

**运行时**

`angleBetween`、`applyCommand`、`arcsMeet`、`attachVectorEditor`、`checkPosition`、`createEditState`、`createSnapIndex`、`decodeProject`、`deleteSharedVertex`、`draftFeature`

`EditHistory`、`editorGesture`、`encodeProject`、`execute`、`fixWinding`、`insertSharedVertex`、`isProjectionId`、`joinRegions`、`joinTool`、`kindOf`

`lerp`、`moveSharedVertex`、`paintTerrain`、`partsOf`、`pickFeature`、`pointerToLonLat`、`pointerToPlane`、`redo`、`replayStroke`、`ringArea2`

`ringsContain`、`ringsOf`、`rotationBetween`、`segmentPath`、`segmentsMeet`、`selfIntersection`、`sharedTopology`、`sharedVertices`、`slerp`、`snapPointer`

`splitRegion`、`splitTool`、`straightOnMap`、`TerrainStroke`、`translationBetween`、`undo`、`validateFeature`、`validateGeometry`、`VectorEditor`、`vertexAt`

`withParts`

**仅类型**

`EditCheck`、`EditorGestureOptions`、`EditorProjection`、`EditProblem`、`EditSurface`、`EditTool`、`EditToolContext`、`EditTopology`、`FeatureProperties`、`FeatureVertex`

`PickResult`、`PlaneView`、`PointerDownAction`、`PointerDownOptions`、`PointerDownResult`、`SegmentMode`、`SnapExclude`、`SnapIndex`、`SnapOptions`、`SnapResult`

`SplitOptions`、`SplitToolOptions`、`StudioSettings`、`TerrainBrush`、`ValidationCode`、`ValidationIssue`、`VectorCommand`、`VectorEditorOptions`、`VectorEditState`、`VectorSelection`

`VectorTool`、`VertexRef`、`WorldProject`

</details>

<a id="editor-check"></a>

### `@dajiaohuang/orbcraft/editor/check`

将要素转换为可检查的区域并报告拓扑问题。接受修复前检查属性与共享边。

`featuresAsRegions(features: readonly VectorFeature[], only?: (feature: VectorFeature) => boolean): RegionLayer`

**运行时**

`featuresAsRegions`、`repairFeatures`、`topologyCheck`

**仅类型**

`TopologyCheckOptions`

<a id="simulation"></a>

### `@dajiaohuang/orbcraft/simulation`

使用明确的半径、时间和网格参数推算水系、气候或板块位移。标注输出的示意性质。

`sphereGridGeometry(grid: Pick<ElevationGridView, "width" | "height" | "bounds">, radiusM: number): SphereGridGeometry`

开发版新增[轨道、日食、多体引力、浅水动力、三维环流和球面多次散射](orbits.md)。以下清单包含这些新增项，0.22.0 安装包仍提供原来的 57 项。

<details><summary>展开 81 个导出名称</summary>

**运行时**

`analyzeDrainage`、`annualMeanInsolation`、`boundaryMotion`、`dailyInsolation`、`DEFAULT_WHITTAKER_THRESHOLDS`、`diffuseTerrain`、`distanceToSources`、`drainageBasins`、`extractLakes`、`extractRivers`

`fillDepressions`、`flowAccumulationD8`、`flowAccumulationDInf`、`flowDirectionsD8`、`flowDirectionsDInf`、`illustrativeClimate`、`KOPPEN_COLORS`、`KOPPEN_TYPES`、`koppenLayer`、`koppenType`

`OUTLET`、`periodInsolation`、`reconstructLayers`、`reconstructPlateDrift`、`riverLayer`、`rotateGeometry`、`rotatePosition`、`runSimulation`、`solarLongitudeAt`、`sphereGridGeometry`

`WHITTAKER_BIOMES`、`WHITTAKER_COLORS`、`whittakerBiome`、`whittakerLayer`

`ellipticOrbit`、`surfaceObserver`、`stellarOccultation`、`groundIrradiance`

`advanceGravity`、`equilibriumTideM`、`skyScattering`、`createOcean`、`multipleScattering`

`createCirculation`、`sphericalScattering`

**仅类型**

`EllipticOrbit`、`OrbitVector`、`UniformSpin`、`ObservedSource`

`GravityBody`、`TideSource`、`AtmosphereProfile`、`OceanBasin`、`OceanState`

`CirculationGrid`、`CirculationForcing`、`CirculationState`、`SphericalSkyOptions`

`ClassLayerStyle`、`DInfinityDirections`、`DrainageAnalysis`、`DrainageBasin`、`DrainageOptions`、`FilledSurface`、`HydrologyOptions`、`IllustrativeClimate`、`IllustrativeClimateOptions`、`KinematicPlate`

`KoppenOptions`、`KoppenType`、`Lake`、`OrbitalParameters`、`OutletKind`、`PlateDriftResult`、`PlateMotion`、`RiverSegment`、`SimulationJob`、`SimulationResult`

`SphereGridGeometry`、`WhittakerBiome`、`WhittakerThresholds`

</details>

<a id="simulation-worker"></a>

### `@dajiaohuang/orbcraft/simulation/worker`

将耗时模拟移至独立任务，切换输入时取消过期任务。

`runSimulation<J extends SimulationJob>(job: J, signal?: AbortSignal): Promise<Results[J["kind"]]>`

**运行时**

`runSimulation`

**仅类型**

`SimulationJob`、`SimulationResult`

<a id="worlds"></a>

### `@dajiaohuang/orbcraft/worlds`

浏览世界包和类别定义，选择与宿主兼容的图层。数据许可逐包核对。`outlineWorldPack` 由轮廓多边形生成世界包（海岸、地形网格、轮廓与地点图层）；某部作品的研究包由站点自己保存，库只带原创示例（0.27.0，见 [content-0270.md](../content-0270.md)）。

`stellarisSurfaceLayer(id: StellarisClassId, grid: ElevationGrid): ScalarLayer`

<details><summary>展开 25 个导出名称</summary>

**运行时**

`createStellarisWorld`、`stellarisClasses`、`stellarisCoverage`、`stellarisDisplayName`、`stellarisLocales`、`stellarisNameSource`、`stellarisSource`、`outlineWorldPack`、`stellarisSurfaceLayer`、`stellarisWorldPacks`、`worldPacks`

**仅类型**

`StellarisClass`、`StellarisClassId`、`StellarisGasRecipe`、`StellarisGeometryRecipe`、`StellarisGroup`、`StellarisLocale`、`StellarisRecipe`、`StellarisStellarRecipe`、`StellarisTerrainRecipe`、`StellarisWorld`

`OutlineRegion`、`OutlineWorldPackOptions`、`StellarisWorldOptions`、`WorldPack`

</details>

<a id="worlds-stellaris"></a>

### `@dajiaohuang/orbcraft/worlds/stellaris`

创建类别预览、查询覆盖和来源。宿主自行提供有权使用的素材。

`stellarisSurfaceLayer(id: StellarisClassId, grid: ElevationGrid): ScalarLayer`

<details><summary>展开 20 个导出名称</summary>

**运行时**

`createStellarisWorld`、`stellarisClasses`、`stellarisCoverage`、`stellarisDisplayName`、`stellarisLocales`、`stellarisNameSource`、`stellarisSource`、`stellarisSurfaceLayer`、`stellarisWorldPacks`

**仅类型**

`StellarisClass`、`StellarisClassId`、`StellarisGasRecipe`、`StellarisGeometryRecipe`、`StellarisGroup`、`StellarisLocale`、`StellarisRecipe`、`StellarisStellarRecipe`、`StellarisTerrainRecipe`、`StellarisWorld`

`StellarisWorldOptions`

</details>

<a id="procedural"></a>

### `@dajiaohuang/orbcraft/procedural`

保存或恢复气态行星的生成参数。固定预设和种子以复现外观。

`serializeGasSettings(settings: GasSettings): string`

<details><summary>展开 16 个导出名称</summary>

**运行时**

`bakeGasPlanet`、`createGasPlanet`、`createGasRenderer`、`gasPresetDefaults`、`gasPresets`、`gasQuality`、`parseGasSettings`、`serializeGasSettings`

**仅类型**

`BakedGasPlanet`、`GasBakeOptions`、`GasParameters`、`GasPlanet`、`GasPresetName`、`GasRenderer`、`GasRendererOptions`、`GasSettings`

</details>

## 专题与历史资料

- [手势与编辑会话](../edit-0180.md)
- [区分工具按下与文字命中](../edit-labels-0155.md)
- [矢量编辑与保存](../editing.md)
- [编辑器如何连接投影](../editor-api.md)
- [复现气态行星外观](../gas-giants.md)
- [如何解释模拟结果](../simulation.md)
- [类别预览与素材边界](../stellaris.md)
- [设定站点的数据边界](../worlds-0160.md)
- [在多个世界间共享组件](../worlds2-0160.md)
