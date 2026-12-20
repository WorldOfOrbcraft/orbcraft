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

## 撤销编辑与复现模拟（next）

```ts
import {EditHistory, createSnapshotBuffer} from '@dajiaohuang/orbcraft/editor/history'
import {mulberry32Next, mulberry32Value} from '@dajiaohuang/orbcraft/core/random'

const history = new EditHistory({seed: 7}, 30)
const frames = createSnapshotBuffer<number>({limit: 60})
frames.append(history.current.seed)
history.commit({seed: mulberry32Next(history.current.seed)})
frames.append(history.current.seed)
console.log(mulberry32Value(history.current.seed), history.undo().seed, history.canRedo)
```

撤销恢复种子 `7`，此时可重做。从这个种子重新调用 `mulberry32Next` 和 `mulberry32Value` 会得到相同的首个样本。提交时传新对象，历史记录保留旧对象的引用。撤销后提交会清空重做记录。若要从保留的第一个快照分支，先 `frames.truncate(1)`，再追加新状态。

接入[天体目录、轨道碰撞与地表扰动](dynamics.md)时，把单位、步长和输入一并保存。需要天文观测和海洋物理的例子，见[轨道与物理计算](orbits.md)。

## 编辑模型、包合并与区域拓扑（0.49）

`./editor/model` 把内容包的编辑写成数据。每个编辑操作记下被替换的旧值，因此可以精确撤销。下面在一个会话里改名、补年代并标注出处，再切分一个区域。

```ts
import {createPackSession, parseEditJournal, replayPackJournal, serializeEditJournal, setLabel, setTime, splitPackRegion, withProvenance} from '@dajiaohuang/orbcraft/editor/model'

const session = createPackSession(pack)
session.transaction('Rename and date the port', () => {
  session.apply(setLabel(session.doc, {entity: 'isle:entity:port'}, '港口', 'zh'))
  session.apply(withProvenance(session.doc, setTime(session.doc, {entity: 'isle:entity:port'}, {older: 120, younger: 80, basis: 'fictional'}),
    {source: 'survey', date: '2026-12-01', confidence: 'medium'}))
})
const split = splitPackRegion(session.doc, 'shires', 'east', [[15, 0], [15, 10]], {id: 'far-east', name: {en: 'Far East'}}, {surface: 'plane'})
session.apply(split.edit, {label: 'Split the east shire'})
const text = serializeEditJournal(session.journal())
const again = replayPackJournal(pack, parseEditJournal(text))
```

撤销栈上有两步：`Rename and date the port` 和 `Split the east shire`。`split.problems` 为空，表示切分没有引入新的拓扑问题。`again.doc` 序列化后与 `session.doc` 逐字节相同。

- 构造函数（`setLabel`、`addPoint`、`setRelation`、`addTimelineEntry` 等）只读入包，返回 `EditOp`，不改动输入。`session.apply` 以写时复制生成新包，未改动的部分沿用旧对象。
- 一次拖动用 `apply(edit, {coalesce: 'drag:port'})` 合并为一步；`begin`/`commit`/`cancel` 和 `transaction` 可嵌套。`accept` 钩子可拒绝一步编辑，被拒的编辑不进历史。
- 日志（`orbcraft.edit-journal/v1`）按原值保存数字：`-0`、`NaN`、`±Infinity` 和类型化数组都写成带标签的对象，读回后逐位相同。重放内容包日志用 `replayPackJournal`，它带上实体按 `ref` 取键的规则；其他文档用 `replayEditJournal` 并传入同一 `keys`。
- 区域编辑（`splitPackRegion`、`mergePackRegions`、`reshapePackBorder`）先按包的绕向整理环，编辑后还原，所以保存后的绕向与输入相同。共享边只改一次，两侧使用同一串顶点。编辑前后各跑一次 `checkRegionTopology`，`problems` 只列编辑新增的问题；`policy: 'refuse'` 时有新问题就抛出 `RegionEditError`。声明过 `adjacency` 的图层会同步更新邻接表。
- `mergePackRegions` 默认把被并入区域的归属（`regionAssignments`）和子区域改指向保留的区域，传 `assignments: 'keep'` 则不改。
- `reshapePackBorder` 改一段边界，邻居若共享整段边界会一起改。两端可用 `snap` 吸附到已有顶点或边上；邻居只共享其中一部分时抛错，请先改到交汇点为止。球面上沿大圆弧吸附。

包的差异与三方合并见[内容指南](content.md#content-pack-diff)。命令行用法：

```sh
bun tools/packs/diff.ts old.json new.json                          # 按条目和字段列出差异
bun tools/packs/diff.ts --base base.json ours.json theirs.json --out merged.json --prefer provenance
```

两种调用都同时接受内容包和工作室保存的世界工程（`WorldProject`，图层和要素按 `id` 对应，地形网格整体比较）。退出码：`0` 无差异或干净合并，`1` 有差异、冲突或合并新增的校验问题，`2` 参数或读取错误。已存在的输出文件只在加 `--force` 时覆盖。

## 从撞击体算到熔融层冷却（0.49）

```ts
import {atmosphericEntry} from '@dajiaohuang/orbcraft/physics/entry'
import {craterScaling} from '@dajiaohuang/orbcraft/physics/crater'
import {meltSheetCooling} from '@dajiaohuang/orbcraft/physics/thermal-evolution'

const entry = atmosphericEntry({diameterM: 1750, densityKgM3: 2700, speedMs: 20000, angleDeg: 45})
const crater = craterScaling({impactorDiameterM: 1750, impactorDensityKgM3: 2700, speedMs: entry.groundSpeedMs,
  gravityMs2: 9.81, targetDensityKgM3: 2750})
const sheet = meltSheetCooling({thicknessM: crater.meltSheetThicknessM, temperatureK: 2000})
console.log(entry.outcome, Math.round(crater.finalDiameterM), (sheet.solidifiedS / 3.156e7).toFixed(0), sheet.error)
```

这是 Ries 规模的撞击。撞击体在约 60 km 开始碎裂，但来不及摊开，几乎不减速落地（`fragmented-impact`）。终坑为复杂坑，直径约 23.8 km，与 Collins 等 2005 年表 6 的 23.7 km 一致。熔融层约 45 m，按导热和表面辐射计算，约 19 年后完全凝固。`sheet.error` 是用一半网格重算得到的 Richardson 估计，`energyResidual` 是能量账的残差。

小天体先看 `outcome`。19 m 的 Chelyabinsk 在约 31 km 空爆（`airburst`），不形成坑。这时把 `blastEnergyJ` 和 `burstAltitudeM` 交给 `./physics/blast`，求超压和热辐射距离。空爆很高时，Collins 的拟合几乎给出零超压，所以要用 `model: 'auto'`。`./simulation/impact-effects` 的 `impactEffects` 把整条链一次算完，还给出可直接交给 `shockPlume` 的回落与喷出物毯设置。

每个模块的注释都写明了公式出处、作者设定的默认值和适用范围。闭式进入模型和数值积分在相同假设下，破碎高度相差不到 200 m，爆高相差不到 2.5 km（测试中核对）。岩浆洋模型到熔体分数 0.4 的流变转变为止。潮汐加热用的 k₂/Q 可取实测值，也可由 `maxwellLoveNumber` 从刚度和黏度算出；功率可作为 `heatingW` 传给 `magmaOceanCooling`。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="editor"></a>

### `@dajiaohuang/orbcraft/editor`

以命令更新要素，管理撤销、重做、地形笔刷和工程序列化。保存原始数据与编辑记录。

`slerp(a: LonLat, b: LonLat, t: number): LonLat`

<details><summary>展开 87 个导出名称</summary>

**运行时**

`angleBetween`、`applyCommand`、`arcsMeet`、`attachVectorEditor`、`checkPosition`、`createEditState`、`createSnapIndex`、`decodeProject`、`deleteSharedVertex`、`draftFeature`

`EditHistory`、`editorGesture`、`encodeProject`、`execute`、`fixWinding`、`insertSharedVertex`、`isProjectionId`、`joinRegions`、`joinTool`、`kindOf`

`lerp`、`moveSharedVertex`、`paintTerrain`、`partsOf`、`pickFeature`、`pointerToLonLat`、`pointerToPlane`、`redo`、`replayStroke`、`reshapeBorder`

`ringArea2`、`ringsContain`、`ringsOf`、`rotationBetween`、`segmentPath`、`segmentsMeet`、`selfIntersection`、`sharedTopology`、`sharedVertices`、`slerp`

`snapPointer`、`snapPosition`、`splitRegion`、`splitTool`、`straightOnMap`、`TerrainStroke`、`translationBetween`、`undo`、`validateFeature`、`validateGeometry`

`VectorEditor`、`vertexAt`、`withParts`

**仅类型**

`EditCheck`、`EditorGestureOptions`、`EditorProjection`、`EditProblem`、`EditSurface`、`EditTool`、`EditToolContext`、`EditTopology`、`FeatureProperties`、`FeatureVertex`

`PickResult`、`PlaneView`、`PointerDownAction`、`PointerDownOptions`、`PointerDownResult`、`ReshapeOptions`、`SegmentMode`、`SnapExclude`、`SnapIndex`、`SnapOptions`

`SnapResult`、`SplitOptions`、`SplitToolOptions`、`StudioSettings`、`TerrainBrush`、`ValidationCode`、`ValidationIssue`、`VectorCommand`、`VectorEditorOptions`、`VectorEditState`

`VectorSelection`、`VectorTool`、`VertexRef`、`WorldProject`

</details>

<a id="editor-history"></a>

### `@dajiaohuang/orbcraft/editor/history`

`EditHistory` 负责撤销和重做。`createSnapshotBuffer` 依数量和权重限制保留快照。用 `mark()` 记下位置，`revise` 可原子修订之后的条目。跨越 `clear` 或 `truncate` 后要核对 `generation`。单个快照超出权重上限时，`append` 返回 `false`，已存历史保持原样。详见[快照修订](../snapshot-revision.md)。

`createSnapshotBuffer<T>(options: SnapshotBufferOptions<T>)`

<!-- exports:start -->

**运行时**

`EditHistory`、`createSnapshotBuffer`

**仅类型**

`SnapshotBufferOptions`、`SnapshotMark`、`SnapshotReviseOptions`、`SnapshotRevision`

<!-- exports:end -->

<a id="core-random"></a>

### `@dajiaohuang/orbcraft/core/random`

需要连续样本时调用 `const next = mulberry32(7)`，每次 `next()` 返回一个 `[0, 1)` 内的数。要保存随机序列的位置，单独记录 `mulberry32Next` 返回的状态，再用 `mulberry32Value` 取样。`lcg` 使用另一种序列，重放时要保持算法一致。

`mulberry32(seed: number): () => number`

**运行时**

`lcg`、`mulberry32`、`mulberry32Next`、`mulberry32Value`

<a id="editor-check"></a>

### `@dajiaohuang/orbcraft/editor/check`

将要素转换为可检查的区域并报告拓扑问题。接受修复前检查属性与共享边。

`featuresAsRegions(features: readonly VectorFeature[], only?: (feature: VectorFeature) => boolean): RegionLayer`

**运行时**

`featuresAsRegions`、`repairFeatures`、`topologyCheck`

**仅类型**

`TopologyCheckOptions`

<a id="editor-model"></a>

### `@dajiaohuang/orbcraft/editor/model`

内容包的统一编辑模型（0.49）。编辑以数据表示（`EditOp`：set、insert、remove、move 及分组），由 `EditSession` 提供撤销、重做、分组、合并连续编辑和可重放的日志。编辑对象包括区域、线、点、名称、关系和时间线条目。区域的切分、合并和改边保持共享边，并用 `checkRegionTopology` 检查结果。日志按原精度保存。

`createPackSession(pack: ContentPack, options?): EditSession<ContentPack>`

<!-- exports:start -->

<details><summary>展开 66 个导出名称</summary>

**运行时**

`DocOpError`、`EDIT_JOURNAL_FORMAT`、`EditSession`、`PACK_KEYS`、`RegionEditError`、`addAssignment`、`addLine`、`addPoint`、`addRegion`、`addRelation`

`addTimelineEntry`、`applyDocOp`、`applyDocOps`、`createPackSession`、`editKindOf`、`editKinds`、`flattenEdit`、`formatDocPath`、`getAt`、`hasAt`

`insertOp`、`invertDocOp`、`invertDocOps`、`invertEdit`、`mergePackRegions`、`moveOp`、`movePoint`、`packLayerProblems`、`parseEditJournal`、`provenanceItemOf`

`removeOp`、`removePlace`、`removeRegion`、`removeRelation`、`removeTimelineEntry`、`replayEditJournal`、`replayPackJournal`、`reshapePackBorder`、`sameDocValue`、`serializeEditJournal`

`setLabel`、`setLineCoordinates`、`setOp`、`setPackField`、`setRegionGeometry`、`setRelation`、`setTime`、`splitPackRegion`、`withProvenance`

**仅类型**

`ApplyOptions`、`DocKey`、`DocOp`、`DocPath`、`EditChange`、`EditGroup`、`EditJournal`、`EditKind`、`EditOp`、`EditSessionOptions`

`EditStep`、`JournalEntry`、`KeyRule`、`LabelTarget`、`RegionEditOptions`、`RegionEditResult`、`TimeTarget`

</details>

<!-- exports:end -->

<a id="simulation"></a>

### `@dajiaohuang/orbcraft/simulation`

使用明确的半径、时间和网格参数推算水系、气候或板块位移。标注输出的示意性质。

0.42 起 `illustrativeClimate` 不再加载 WebAssembly：climate 内核换成了 TypeScript 移植，输出与内核逐位相同（`tests/unit/native-ports-0420.spec.ts` 对照 300 组随机场）。只引入它时首屏 gzip 从 19.0 kB 降到 6.7 kB。到海岸的距离（`distanceToSources`）改为逐行扫描，721 × 361 全球网格热身后约 6 ms，此前的移植约 61 ms，内核约 34 ms。整个 `illustrativeClimate` 约 35 ms，0.40 用内核时约 80 ms。`fillDepressions` 的优先队列也重写了，1441 × 721 网格约 67 ms，内核约 81 ms。

`sphereGridGeometry(grid: Pick<ElevationGridView, "width" | "height" | "bounds">, radiusM: number): SphereGridGeometry`

开发版新增[轨道、日食、多体引力、浅水动力、三维环流和球面多次散射](orbits.md)。以下清单包含这些新增项，0.22.0 安装包仍提供原来的 57 项。

<details><summary>展开 82 个导出名称</summary>

**运行时**

`advanceGravity`、`analyzeDrainage`、`annualMeanInsolation`、`boundaryMotion`、`createCirculation`、`createOcean`、`dailyInsolation`、`DEFAULT_WHITTAKER_THRESHOLDS`、`diffuseTerrain`、`distanceToSources`

`drainageBasins`、`ellipticOrbit`、`equilibriumTideM`、`extractLakes`、`extractRivers`、`fillDepressions`、`flowAccumulationD8`、`flowAccumulationDInf`、`flowDirectionsD8`、`flowDirectionsDInf`

`groundIrradiance`、`illustrativeClimate`、`KOPPEN_COLORS`、`KOPPEN_TYPES`、`koppenLayer`、`koppenType`、`multipleScattering`、`OUTLET`、`periodInsolation`、`reconstructLayers`

`reconstructPlateDrift`、`releaseSimulationWorkers`、`riverLayer`、`rotateGeometry`、`rotatePosition`、`runSimulation`、`skyScattering`、`solarLongitudeAt`、`sphereGridGeometry`、`sphericalScattering`

`stellarOccultation`、`surfaceObserver`、`WHITTAKER_BIOMES`、`WHITTAKER_COLORS`、`whittakerBiome`、`whittakerLayer`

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

`releaseSimulationWorkers`、`runSimulation`

**仅类型**

`SimulationJob`、`SimulationResult`

<a id="simulation-solvers"></a>

### `@dajiaohuang/orbcraft/simulation/solvers`

只含求解器的入口，不含 `runSimulation` 等 worker 运行时。它导出的模块包括 `tectonics`、`erosion`、`hydrology`、`climate`、`biomes`、`orbits`、`gravity`、`scattering`、`ocean`、`multiple`、`circulation` 与 `spherical`，名称与 `./simulation` 中的求解器导出相同。只需要直接调用求解器的宿主可以导入此入口。轨道与日食的参数见[轨道与日食](orbits.md)。

<details><summary>展开 78 个导出名称</summary>

**运行时**

`advanceGravity`、`analyzeDrainage`、`annualMeanInsolation`、`boundaryMotion`、`createCirculation`、`createOcean`、`dailyInsolation`、`DEFAULT_WHITTAKER_THRESHOLDS`、`diffuseTerrain`、`distanceToSources`

`drainageBasins`、`ellipticOrbit`、`equilibriumTideM`、`extractLakes`、`extractRivers`、`fillDepressions`、`flowAccumulationD8`、`flowAccumulationDInf`、`flowDirectionsD8`、`flowDirectionsDInf`

`groundIrradiance`、`illustrativeClimate`、`KOPPEN_COLORS`、`KOPPEN_TYPES`、`koppenLayer`、`koppenType`、`multipleScattering`、`OUTLET`、`periodInsolation`、`reconstructLayers`

`reconstructPlateDrift`、`riverLayer`、`rotateGeometry`、`rotatePosition`、`skyScattering`、`solarLongitudeAt`、`sphereGridGeometry`、`sphericalScattering`、`stellarOccultation`、`surfaceObserver`

`WHITTAKER_BIOMES`、`WHITTAKER_COLORS`、`whittakerBiome`、`whittakerLayer`

**仅类型**

`AtmosphereProfile`、`CirculationForcing`、`CirculationGrid`、`CirculationState`、`ClassLayerStyle`、`DInfinityDirections`、`DrainageAnalysis`、`DrainageBasin`、`DrainageOptions`、`EllipticOrbit`

`FilledSurface`、`GravityBody`、`HydrologyOptions`、`IllustrativeClimate`、`IllustrativeClimateOptions`、`KinematicPlate`、`KoppenOptions`、`KoppenType`、`Lake`、`ObservedSource`

`OceanBasin`、`OceanState`、`OrbitalParameters`、`OrbitVector`、`OutletKind`、`PlateDriftResult`、`PlateMotion`、`RiverSegment`、`SphereGridGeometry`、`SphericalSkyOptions`

`TideSource`、`UniformSpin`、`WhittakerBiome`、`WhittakerThresholds`

</details>

<a id="worlds"></a>

### `@dajiaohuang/orbcraft/worlds`

浏览世界包，选择与宿主兼容的图层。数据许可逐包核对。`terrainWorld` 按配方生成地形世界和表面图层；`outlineWorldPack` 由轮廓多边形生成世界包（海岸、地形网格、轮廓与地点图层）；站点用 `registerWorldPack` 加入自己的包。某部作品的数据（类别、配色、研究包）由站点自己保存，库只带原创示例（0.27.0，见 [themes-0270.md](../themes-0270.md)、[content-0270.md](../content-0270.md)）。

`terrainWorld(options: TerrainWorldOptions): TerrainWorld`

<details><summary>展开 15 个导出名称</summary>

**运行时**

`diffWorldProjects`、`mergeWorldProjects3`、`outlineWorldPack`、`registerWorldPack`、`terrainSurfaceLayer`、`terrainWorld`、`WORLD_PROJECT_ITEMS`、`WORLD_PROJECT_KEYS`、`worldPacks`

**仅类型**

`OutlineRegion`、`OutlineWorldPackOptions`、`TerrainWorld`、`TerrainWorldOptions`、`TerrainWorldRecipe`、`WorldPack`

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

<a id="physics"></a>

### `@dajiaohuang/orbcraft/physics`

[刚体和结构求解](../physics-0240.md)。搭建机器或约束系统时，显式设置单位、时间步长和材料参数，并按目标模型校验误差。

<!-- exports:start -->

<details><summary>展开 221 个导出名称</summary>

**运行时**

`AERO_LAYER`、`BACKEND_TOLERANCE`、`BASALT_COOLING`、`BASALT_MELT`、`BLAST_DAMAGE`、`BODY_IN`、`BODY_OUT`、`CONTACT_OUT`、`CRATER_TARGETS`、`EARTH_ENTRY_ATMOSPHERE`

`EDGE_IN`、`EDGE_OUT`、`FORCE_IN`、`HEAT_EDGE_IN`、`HEAT_NODE_IN`、`JOINT_IN`、`JOINT_OUT`、`KILOTON_TNT_J`、`LOADS_HEADER`、`LOVE_H2`

`MARS_ENTRY_ATMOSPHERE`、`NODE_IN`、`OP_CONTACTS`、`OP_LOADS`、`OP_MASS`、`OP_STEP`、`OP_THERMAL`、`PART_IN`、`PERIDOTITE_MELT`、`PHYSICS_UNITS`

`ROCHE_FLUID`、`SHAPE_BOX`、`SHAPE_IN`、`SHAPE_PLANE`、`SHAPE_SPHERE`、`SILICATE_PLUME`、`STEFAN_BOLTZMANN`、`STEP_DEFAULTS`、`STEP_HEADER`、`THERMAL_EXPONENTS`

`THERMAL_HEADER`、`THERMAL_SUN_SCALE`、`THERMAL_THRESHOLDS_1MT`、`THERMAL_WAVELENGTHS`、`TIDAL_RESPONSE`、`aeroForces`、`allocateField`、`allocatePower`、`angularMomentum`、`atmosphericEntry`

`ballisticFlight`、`blanketLight`、`blastOverpressurePa`、`blastWindMs`、`bolideLuminousEfficiency`、`boxInertia`、`components`、`conductance`、`connectionDemand`、`connectionStiffness`

`craterScaling`、`craterTarget`、`cyclesToFailure`、`cylinderInertia`、`detectContacts`、`ejectaDistribution`、`ejectaThicknessM`、`elasticLoveNumbers`、`entryTrajectory`、`equilibriumTide`

`exposedSurfaceK`、`fireballRadiusM`、`freeAirOverpressurePa`、`freshConnection`、`getFieldModel`、`getMaterial`、`heatCapacity`、`hingeFrom`、`impactorStrengthPa`、`kineticEnergy`

`linearMomentum`、`listFieldModels`、`listMaterials`、`magmaOceanCooling`、`massProperties`、`massPropertiesTs`、`maxwellLoveNumber`、`mcGetchinThicknessM`、`meltSheetCooling`、`nozzleDirection`

`overpressureRangeM`、`packWorld`、`parallelAxis`、`permanentShape`、`physicsBackend`、`physicsCapabilities`、`plumeLight`、`plumeSettingsFromCrater`、`pointVelocity`、`principalAxes`

`proportionalField`、`radiativeCooling`、`reachable`、`registerFieldModel`、`registerMaterial`、`rotateInertia`、`runPhysics`、`shearModulusPa`、`shiftParts`、`shockPlume`

`solveLoads`、`sphereInertia`、`splitBody`、`stepRigid`、`stepThermal`、`thermalEnergy`、`thermalExposureJm2`、`thermalRadiance`、`thermalRangeM`、`thermalThresholdJm2`

`thrusterForces`、`tidalHeating`、`tidalHeatingAt`、`ultimateAt`、`unregisterMaterial`、`updateConnections`、`worldPoint`、`wrench`、`yieldAt`

**仅类型**

`AeroSettings`、`AeroSurface`、`AtmosphericEntry`、`BallisticFlight`、`BlastModel`、`BlastOptions`、`CollisionShape`、`ConnectionLoad`、`ConnectionState`、`Contact`

`CoolingCurve`、`CoolingFragment`、`CoolingMaterial`、`CoolingState`、`Crater`、`CraterImpact`、`CraterMorphology`、`CraterRegime`、`CraterTarget`、`CraterTargetName`

`DamageEvent`、`EdgeLoad`、`EjectaDistribution`、`EjectaImpact`、`EjectaOptions`、`EntryAtmosphere`、`EntryImpactor`、`EntryOptions`、`EntryOutcome`、`EntryTrajectory`

`EquilibriumTide`、`EquilibriumTideOptions`、`FieldAllocation`、`FieldModel`、`FieldRequest`、`GraphEdge`、`HingeJoint`、`JointState`、`LoadEdge`、`LoadNode`

`LoadResult`、`MagmaOceanCooling`、`MagmaOceanOptions`、`MagmaOceanState`、`MassPart`、`MassProperties`、`Material`、`MaxwellLoveNumber`、`MeltMaterial`、`MeltSheetCooling`

`MeltSheetOptions`、`MeltSheetState`、`PhysicsBackend`、`PhysicsLayer`、`PlumeBlanket`、`PlumeBlanketOptions`、`PlumeBlanketState`、`PlumeFallback`、`PlumeLanded`、`PlumeLight`

`PlumeMaterial`、`PlumePhase`、`PlumeState`、`PointForce`、`PowerLoad`、`PowerResult`、`PowerSource`、`Quat`、`RigidBody`、`RigidMotion`

`RigidWorld`、`ShockPlume`、`ShockPlumeImpact`、`SplitPiece`、`StepOptions`、`StepResult`、`Sym3`、`ThermalLink`、`ThermalNode`、`ThermalOptions`

`ThermalThreshold`、`Thruster`、`TidalBodyState`、`TidalHeating`、`TidalOrbit`、`TideBody`、`TideRegime`、`TideSource`、`TideVector`、`TrajectoryOptions`

`TrajectorySample`、`Vec3`

</details>

<!-- exports:end -->

<a id="physics-tide"></a>

### `@dajiaohuang/orbcraft/physics/tide`

平衡潮与弹性洛夫数（`equilibriumTide`、`elasticLoveNumbers`、`LOVE_H2`、`ROCHE_FLUID`），与 `./physics` 中的同名导出相同。只需要潮汐形体时从这里导入，不加载物理内核和 WebAssembly 后端。

<!-- exports:start -->

**运行时**

`LOVE_H2`、`ROCHE_FLUID`、`elasticLoveNumbers`、`equilibriumTide`

**仅类型**

`EquilibriumTide`、`EquilibriumTideOptions`、`TideBody`、`TideRegime`、`TideSource`、`TideVector`

<!-- exports:end -->

<a id="physics-radiative-cooling"></a>

### `@dajiaohuang/orbcraft/physics/radiative-cooling`

碎片辐射冷却（`radiativeCooling`、`exposedSurfaceK`、`BASALT_COOLING`），与 `./physics` 中的同名导出相同，不加载物理内核和 WebAssembly 后端。

<!-- exports:start -->

**运行时**

`BASALT_COOLING`、`exposedSurfaceK`、`radiativeCooling`

**仅类型**

`CoolingCurve`、`CoolingFragment`、`CoolingMaterial`、`CoolingState`

<!-- exports:end -->

<a id="physics-shock-plume"></a>

### `@dajiaohuang/orbcraft/physics/shock-plume`

冲击加热羽流的发光（`shockPlume`、`plumeLight`、`SILICATE_PLUME`），与 `./physics` 中的同名导出相同。这是显示模型，不是流体动力学结果；默认参数的适用范围写在模块注释里。

带 `fallback` 时，`landedAt(t)` 给出到 t 时落地的质量、带下去的焓和落地速率。加 `blanket: true` 后，落地物作为地面上的喷出物毯继续发光：`plume.blanket.at(t)` 给出毯的体温度、结壳表面温度和光度，`blanketLight` 把它换成点光源，可与 `plumeLight` 一起交给 `createPointLights`。穹顶自身在 2u/g 熄灭，毯在随后数秒内结壳变暗，再用数小时冷到德雷珀点。

<!-- exports:start -->

<details><summary>展开 15 个导出名称</summary>

**运行时**

`SILICATE_PLUME`、`blanketLight`、`plumeLight`、`shockPlume`

**仅类型**

`PlumeBlanket`、`PlumeBlanketOptions`、`PlumeBlanketState`、`PlumeFallback`、`PlumeLanded`、`PlumeLight`、`PlumeMaterial`、`PlumePhase`、`PlumeState`、`ShockPlume`

`ShockPlumeImpact`

</details>

<!-- exports:end -->

<a id="physics-entry"></a>

### `@dajiaohuang/orbcraft/physics/entry`

撞击体穿过大气、破碎和空爆（`atmosphericEntry`、`entryTrajectory`）。`atmosphericEntry` 是地球撞击效应程序的闭式薄饼模型（Collins、Melosh 与 Marcus 2005，式 5–20），给出强度、破碎高度、空爆高度、落地速度和能量，每次调用约 0.2 µs。`entryTrajectory` 用 RK4 对同一组方程做时间积分，另计烧蚀、重力、行星曲率和任意密度剖面，并给出按高度分箱的能量沉积曲线。设 `errorEstimate: true` 时用两倍步长再算一次，给出 Richardson 误差。默认大气为 ρ₀ = 1 kg/m³、H = 8 km（`EARTH_ENTRY_ATMOSPHERE`）。适用于直径 1 km 以下的天体，只有一级破碎，不给碎片质量分布。

<!-- exports:start -->

<details><summary>展开 14 个导出名称</summary>

**运行时**

`EARTH_ENTRY_ATMOSPHERE`、`KILOTON_TNT_J`、`MARS_ENTRY_ATMOSPHERE`、`atmosphericEntry`、`entryTrajectory`、`impactorStrengthPa`

**仅类型**

`AtmosphericEntry`、`EntryAtmosphere`、`EntryImpactor`、`EntryOptions`、`EntryOutcome`、`EntryTrajectory`、`TrajectoryOptions`、`TrajectorySample`

</details>

<!-- exports:end -->

<a id="physics-blast"></a>

### `@dajiaohuang/orbcraft/physics/blast`

冲击波超压和热辐射。`blastOverpressurePa` 和 `overpressureRangeM` 默认用 Collins 等的地面爆和空爆拟合（式 54–58，按产额立方根缩放）。`model: 'free-air'` 改用 Kinney–Graham 自由空气超压，按斜距计算。`'auto'` 在缩放爆高 550 m 以内用前者，以上用后者。两者在 550 m 处相差不到 5%。`thermalExposureJm2` 和 `thermalRangeM` 分两种情况：地面火球按式 34–37（含地平线遮挡），空爆按点源，空爆的光效默认取 Brown 等 2002 年的火流星标定。`thermalThresholdJm2` 按式 39 把 1 Mt 时的阈值换算到其他能量。`BLAST_DAMAGE` 是 Glasstone–Dolan 的破坏表。

<!-- exports:start -->

<details><summary>展开 15 个导出名称</summary>

**运行时**

`BLAST_DAMAGE`、`THERMAL_THRESHOLDS_1MT`、`blastOverpressurePa`、`blastWindMs`、`bolideLuminousEfficiency`、`fireballRadiusM`、`freeAirOverpressurePa`、`overpressureRangeM`、`thermalExposureJm2`、`thermalRangeM`

`thermalThresholdJm2`

**仅类型**

`BlastModel`、`BlastOptions`、`ThermalOptions`、`ThermalThreshold`

</details>

<!-- exports:end -->

<a id="physics-crater"></a>

### `@dajiaohuang/orbcraft/physics/crater`

撞击坑标度（`craterScaling`）。瞬时坑默认按 π 群标度，同时考虑重力和强度（Holsapple 1993；Housen 与 Holsapple 2011，式 10、13），常数取自 `CRATER_TARGETS`，即后者的表 3。`model: 'collins'` 改用 Collins 等的式 21。终坑直径和深度、简单坑与复杂坑的转变（地球 3.2 km，按 1/g 缩放）、角砾岩透镜、熔体体积和熔融层厚度都按 Collins 等的式 22–31 计算。熔体超过瞬时坑容积时标出 `meltProvince`。岩石的重力常数 H₁ = 0.65 不在原表中，是为了与式 21 对齐而选取，在 0.1–10 km 撞击体范围内相差不超过 4%。

<!-- exports:start -->

**运行时**

`CRATER_TARGETS`、`craterScaling`、`craterTarget`

**仅类型**

`Crater`、`CraterImpact`、`CraterMorphology`、`CraterRegime`、`CraterTarget`、`CraterTargetName`

<!-- exports:end -->

<a id="physics-ejecta"></a>

### `@dajiaohuang/orbcraft/physics/ejecta`

喷出物（`ejectaDistribution`、`ballisticFlight`）。喷射速度和质量分布按 Housen 与 Holsapple 2011 的式 14 和式 18。射程按球面开普勒弹道计算，以 45° 发射。沉积厚度由质量随射程的分布求出，近似按 r⁻²·⁸ 衰减。`mcGetchinThicknessM` 和 `ejectaThicknessM` 是 McGetchin 1973 和 Collins 式 47 的 r⁻³ 经验律。`plumeSettingsFromCrater` 把靶的 μ 和连续喷出物毯的半径换成 `shockPlume({fallback, blanket})` 的设置。

<!-- exports:start -->

**运行时**

`ballisticFlight`、`ejectaDistribution`、`ejectaThicknessM`、`mcGetchinThicknessM`、`plumeSettingsFromCrater`

**仅类型**

`BallisticFlight`、`EjectaDistribution`、`EjectaImpact`、`EjectaOptions`

<!-- exports:end -->

<a id="physics-thermal-evolution"></a>

### `@dajiaohuang/orbcraft/physics/thermal-evolution`

撞击熔体的长期冷却。`meltSheetCooling` 用一维焓法计算熔融层及其下方岩层，显式时间步进，顶面按灰体辐射。每个结果附带半网格 Richardson 误差和能量残差。凝固前沿与 Neumann 斯特藩解相差不到 1%。`magmaOceanCooling` 是对流岩浆洋模型，用软湍流 Nusselt 律加辐射表面，时间积分是显式自适应 RK3(2)，`errorK` 累计各步的局部误差。可通过 `heatingW` 接入潮汐或放射性加热，计算到流变转变为止。不含大气。

<!-- exports:start -->

**运行时**

`BASALT_MELT`、`PERIDOTITE_MELT`、`magmaOceanCooling`、`meltSheetCooling`

**仅类型**

`MagmaOceanCooling`、`MagmaOceanOptions`、`MagmaOceanState`、`MeltMaterial`、`MeltSheetCooling`、`MeltSheetOptions`、`MeltSheetState`

<!-- exports:end -->

<a id="physics-tidal-heating"></a>

### `@dajiaohuang/orbcraft/physics/tidal-heating`

偏心和倾斜轨道上的潮汐加热（`tidalHeating`，Peale 与 Cassen 1978；Segatz 等 1988；倾角项取自 Wisdom 2004），同时给出偏心率阻尼时间。`maxwellLoveNumber` 由刚度和黏度算出均匀 Maxwell 体的复洛夫数，弹性极限与 `./physics/tide` 的 `elasticLoveNumbers` 一致。`tidalHeatingAt` 从位置和速度求出轨道根数。`TIDAL_RESPONSE` 收录 Io、月球和地球固体潮的实测 k₂/Q。用 Io 的数值算得 9.3×10¹³ W，观测值约为 10¹⁴ W。

<!-- exports:start -->

**运行时**

`TIDAL_RESPONSE`、`maxwellLoveNumber`、`tidalHeating`、`tidalHeatingAt`

**仅类型**

`MaxwellLoveNumber`、`TidalBodyState`、`TidalHeating`、`TidalOrbit`

<!-- exports:end -->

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
