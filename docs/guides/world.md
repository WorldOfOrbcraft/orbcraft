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

需要三维离线演化、体素破裂、碎片二次碰撞或平板 SPH 时，参见[撞击计算与回放](../impact/README.md)。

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

<a id="core"></a>

### `@dajiaohuang/orbcraft/core`

无外部运行时依赖的入口，提供角度、随机数和执行精度配置。

<!-- exports:start -->

<details><summary>展开 19 个导出名称</summary>

**运行时**

`DEG`、`RAD`、`antimeridianOffset`、`executionProfile`、`fromSkyLongitude`、`lcg`、`mulberry32`、`mulberry32Next`、`mulberry32Value`、`nearestLongitude`

`shorterTurn`、`skyLongitude`、`wrapAngle`、`wrapLongitude`、`wrapLongitudeTo`、`wrapSigned`

**仅类型**

`ExecutionProfile`、`LongitudeRange`、`LongitudeSeam`

</details>

<!-- exports:end -->

<a id="geometry-convex"></a>

### `@dajiaohuang/orbcraft/geometry/convex`

`convexTriangles` 接收不重复终点的平面 XY 数组。仅处理严格凸环，遇到孔洞、凹角或数值不确定的转角返回 `undefined`，由调用方转交通用剖分器。

<!-- exports:start -->

**运行时**

`convexTriangles`

<!-- exports:end -->

<a id="execution-profile"></a>

### `@dajiaohuang/orbcraft/execution-profile`

用 `executionProfile` 统一选择实时或离线计算策略。具体算法和误差由各模块定义。

<!-- exports:start -->

**运行时**

`executionProfile`

**仅类型**

`ExecutionProfile`

<!-- exports:end -->

<a id="simulation-kepler"></a>

### `@dajiaohuang/orbcraft/simulation/kepler`

求解偏近点角。需要检查迭代收敛时使用 `solveEccentricAnomalyPrecise`。

<!-- exports:start -->

**运行时**

`eccentricAnomaly`、`eccentricAnomalyPrecise`、`solveEccentricAnomalyPrecise`

**仅类型**

`PreciseEccentricAnomaly`、`PreciseEccentricAnomalyOptions`

<!-- exports:end -->

<a id="simulation-precise-waves"></a>

### `@dajiaohuang/orbcraft/simulation/precise-waves`

建立流体层与地震波场，用 `checkWavePrecision` 比较精度。

<!-- exports:start -->

**运行时**

`checkWavePrecision`、`createPreciseFluidLayer`、`createPreciseSeismicField`、`createWaveFluid`、`createWaveSeismic`

**仅类型**

`PreciseFluidForcing`、`PreciseFluidLayer`、`PreciseSeismicField`、`WavePrecision`

<!-- exports:end -->

<a id="simulation-planet-climate"></a>

### `@dajiaohuang/orbcraft/simulation/planet-climate`

配置行星气候与化学储库，区分情景参数和观测资料。

<!-- exports:start -->

<details><summary>展开 120 个导出名称</summary>

**运行时**

`CHEMISTRY_YEAR_S`、`CLIMATE_SCENARIO_KINDS`、`EDDINGTON_GRAY_LIMB`、`RESERVOIR_IDS`、`STELLAR_CONSTANTS`、`adiabaticGradient`、`adjustGiant`、`advanceClimate`、`advanceGiant`、`blackbodyBandFraction`

`bulkProperties`、`checkLimbLaw`、`chemistryDriver`、`climateBudget`、`climateCoordinates`、`climateScenario`、`climateScenarioProvenance`、`climateSun`、`climateSunGrid`、`climateTransport`

`createClimateChemistry`、`diffusionLuminosity`、`eddingtonBeta`、`eddingtonLuminosity`、`eddingtonModelLuminosity`、`gasRadiationTemperature`、`gaussLegendre`、`giantBudget`、`giantColumnProfile`、`giantDiagnostics`

`giantJets`、`giantModel`、`giantScenario`、`grayLimbIntensity`、`illustrativeCarbonCycle`、`ionizedMeanMolecularWeight`、`laneEmden`、`laneEmdenAt`、`limbIntensity`、`limbMean`

`meanSurfaceK`、`neutralMeanMolecularWeight`、`photosphere`、`planck`、`prepareClimateTransport`、`radiativeGradient`、`radiativeProfile`、`renderClimateGlobe`、`renderClimateGlobeDetailed`、`rotatingStar`

`spectralIrradiance`、`stellarEscapeVelocity`、`stellarIrradiance`、`stellarLightCurve`、`stellarLuminosity`、`stellarMapLuminosity`、`stellarOpacity`、`stellarScenario`、`stellarSpec`、`stellarStructure`

`stellarSurfaceGravity`、`stellarTemperatureMap`、`stellarWorld`、`stepClimate`、`stepClimateChemistry`、`stepClimateSystem`、`stepGiant`、`stepIrradiatedClimate`

**仅类型**

`AdvanceReport`、`ChemistryConcentrations`、`ChemistryConfig`、`ChemistryDiagnostics`、`ChemistryReaction`、`ChemistrySnapshot`、`ClimateChemistry`、`ClimateColumn`、`ClimateDriver`、`ClimateFlux`

`ClimateGlobeField`、`ClimateGlobeInfo`、`ClimateGlobeLegend`、`ClimateGlobeMode`、`ClimateGlobeOptions`、`ClimateGlobePalette`、`ClimateGlobeResult`、`ClimateGlobeRgb`、`ClimateLayer`、`ClimateProvenanceEntry`

`ClimateScenarioKind`、`ClimateScenarioOptions`、`ClimateScenarioProvenance`、`ClimateState`、`ClimateTransportOutput`、`ClimateTransportPlan`、`ClimateWorld`、`Condensable`、`ForcingBreakdown`、`GasForcing`

`GiantBody`、`GiantColumn`、`GiantCondensable`、`GiantGas`、`GiantModel`、`GiantState`、`GiantStep`、`GiantWorld`、`IrradianceOptions`、`LaneEmden`

`LimbLaw`、`PlanetClimate`、`RadiativeProfile`、`RateContext`、`ReservoirId`、`Reservoirs`、`StellarComposition`、`StellarSpec`、`StellarSpecInput`、`StellarSpot`

`StellarStructure`、`Substance`

</details>

<!-- exports:end -->

<a id="physics-relativity"></a>

### `@dajiaohuang/orbcraft/physics/relativity`

按需载入相对论、黑洞与辐射计算。各求解器有独立的适用条件。

<!-- exports:start -->

<details><summary>展开 863 个导出名称</summary>

**运行时**

`ATOMIC_MASS_UNIT_KG`、`AdaptiveKerrRadiation3D`、`BOHR_RADIUS_M`、`BOLTZMANN_CONSTANT_JK`、`BZ_KAPPA_PARABOLOIDAL`、`BZ_KAPPA_SPLIT_MONOPOLE`、`BZ_MAD_DIMENSIONLESS_FLUX`、`BZ_SPLIT_MONOPOLE_KAPPA`、`CLASSICAL_ELECTRON_RADIUS_M`、`CRITICAL_IMPACT`

`CoupledGrmhdRadM11D`、`CoupledKerrRadiation3D`、`CoupledSpacetime3D`、`DYNAMIC_METRIC_CAPABILITIES`、`DynamicMetricError`、`DynamicMetricGrmhd3D`、`DynamicMetricRadGrmhd3D`、`ELECTRON_MASS_KG`、`ELECTRON_REST_ENERGY_J`、`ELEMENTARY_CHARGE_C`

`EULER_MASCHERONI`、`FIELD_ALPHA`、`FIELD_AXX`、`FIELD_AXY`、`FIELD_AXZ`、`FIELD_AYY`、`FIELD_AYZ`、`FIELD_AZZ`、`FIELD_BETAX`、`FIELD_BETAY`

`FIELD_BETAZ`、`FIELD_BX`、`FIELD_BY`、`FIELD_BZ`、`FIELD_GAMMAX`、`FIELD_GAMMAY`、`FIELD_GAMMAZ`、`FIELD_GXX`、`FIELD_GXY`、`FIELD_GXZ`

`FIELD_GYY`、`FIELD_GYZ`、`FIELD_GZZ`、`FIELD_K`、`FIELD_W`、`FINE_STRUCTURE_CONSTANT`、`FREE_FREE_COEFFICIENT_SI`、`GRAVITATIONAL_CONSTANT_SI`、`GRMHD_VARIABLES`、`Grmhd1D`

`GrmhdError`、`GrmhdWork`、`HELIUM_ATOM_MASS_KG`、`HELIUM_II_IONIZATION_ENERGY_J`、`HELIUM_I_IONIZATION_ENERGY_J`、`HORIZON_IMPEDANCE_OHM`、`HYDROGEN_ATOM_MASS_KG`、`HYDROGEN_IONIZATION_ENERGY_J`、`KERR_FLUID_VARIABLES`、`KOMPANEETS_THOMSON_CROSS_SECTION_M2`

`KerrFluid3D`、`KerrFluidError`、`KerrFluidWork`、`MAD_FLUX_THRESHOLD_GAUSSIAN`、`MAD_FLUX_THRESHOLD_HL`、`MRI_TARGET_Q_PHI`、`MRI_TARGET_Q_THETA`、`MultigroupKerrRadiation3D`、`NOMINAL_SOLAR_GM`、`NR_PLAYBACK_CAPABILITIES`

`PLANCK_CONSTANT_JS`、`PROTON_MASS_KG`、`PURE_HYDROGEN_COMPOSITION`、`RADIATION_CONSTANT_JM3K4`、`RYDBERG_ENERGY_J`、`RadM11D`、`RadM1Error`、`RadM1Work`、`RadiationAmrBridge`、`RelativisticJet1D`

`SOLAR_COMPOSITION`、`SPACETIME_EVOLUTION_CAPABILITIES`、`SPACETIME_FIELD_NAMES`、`SPACETIME_NUM_FIELDS`、`SPEED_OF_LIGHT_M_S`、`SPEED_OF_LIGHT_SI`、`STEFAN_BOLTZMANN_WM2K4`、`SYM3`、`SpacetimeError`、`SpacetimeEvolution3D`

`SpacetimeWork`、`THOMSON_CROSS_SECTION_M2`、`TovError`、`VACUUM_PERMEABILITY_HM`、`VACUUM_PERMITTIVITY_FM`、`WIEN_FREQUENCY_X`、`allocateSpacetimeFields`、`analyzeStimulatedScattering`、`analyzeSustainedOutflow`、`applyPolarizedOperator`

`assertNonNegativeFinite`、`assertPositiveFinite`、`assessPlasmaOpacityValidity`、`auditAccretionConservation`、`bandThermalModel`、`beamingFluxBoost`、`beamingFluxExponent`、`bendSchwarzschild`、`bernoulliJetFromBase`、`binaryAngularMomentum`

`binaryCircularMergerTime`、`binaryOrbitalEnergy`、`binaryOrbitalPeriod`、`binaryPetersMergerTime`、`binaryRadiationRates`、`binaryTimeToCutoff`、`binaryTrackSemiMajorAxis`、`binaryValidity`、`blackHoleUnitScale`、`blandfordZnajekDiagnostics`

`bolometricMeanOpacities`、`boostSpecificIntensity`、`boundFreeThermal`、`boundFreeThresholdsHz`、`boundaryLayerWidth`、`boyerLindquistMetric`、`brightnessTemperatureK`、`brokenCollimationNozzle`、`bssnD1Centered`、`bssnPointToPhysicalMetric`

`buildJetSynchrotronInputs`、`buildPowerLawElectronBins`、`buildThinDisk`、`bzSpinCorrection`、`captureAccretionTimeSample`、`captureConservationSnapshot`、`cartesianKerrSchildMetric`、`characteristicSpeeds`、`characteristicSpeeds3D`、`cholesky3x3`

`circularFourVelocity`、`collectFinitePsi4`、`collidingShellsProfile`、`comovingPathLengthM`、`comovingRadiationForce`、`comovingToEulerianRadiation`、`composePolarizedOperators`、`comptonizeIntensity`、`computeBssnRhs`、`computePhysicalRicciBssnAt`

`computeSpacetimeDiagnostics`、`constantDensityStar`、`constantOpacityModel`、`convertKompaneetsSpectrum`、`coolSynchrotron`、`copyDynamicMetricSample`、`copyKerrFluidMetricSample`、`coupleDynamicFluidRadiation`、`coupleGrmhdRadiationSource`、`coupleKerrRadiationSource`

`covariantForceToEvolvedSource`、`createAccretionUnitScale`、`createBssnPhysicalPoint`、`createBssnSliceInterpolator`、`createCoupledSpacetime`、`createDiskScreen`、`createDynamicGridMapping`、`createDynamicMatterSource`、`createDynamicMetricSample`、`createFlrwDynamicMetric`

`createGreyPlasmaThermalModel`、`createKerrFluidMetricSample`、`createKerrTorus`、`createMetricSample`、`createNovikovThorneDisk`、`createNrPlayback`、`createNrWaveformModes`、`createPlasmaRadiationBands`、`createShadowMap`、`createSpacetimeEvolution`

`createSpacetimeGrid`、`custom3DMetric`、`customJetNozzle`、`customMetric`、`derivedQuantities`、`derivedQuantities3D`、`diagnosePlasmaOpacityRegime`、`diagnoseSphericalHorizon`、`dimensionlessHorizonFlux`、`diskEmissionCosine`

`diskRedshift`、`diskSurfaceEmitter`、`diskSurfaceIntensity`、`eddingtonLuminosityW`、`eddingtonPowerW`、`electronScatteringOpacity`、`enforceAlgebraicAndFloors`、`eulerianTau`、`eulerianTau3D`、`eulerianToComovingRadiation`

`evaluateDynamicKerrRadiation`、`evaluateGaugeWaveAt`、`evaluateGrmhd`、`evaluateJetCell`、`evaluateKerrFluid`、`evaluateKerrRadiation`、`evaluateKompaneetsTendency`、`evaluateRadM1`、`evaluateSpacetimeMatter`、`evaluateSpectralBoundary`

`evolveBinary`、`evolveKompaneetsCoupled`、`evolveKompaneetsStiff`、`evolvePeriodicM1`、`exchangeComptonEnergy`、`expandEquatorialSymmetry`、`extractVacuumPsi4Sphere`、`extrapolatePsi4`、`findDistortedHorizon`、`findNrMode`

`findScatteringAbsorptionCrossoverHz`、`findSphericalHorizon`、`flrwScaleFactor`、`fluidDynamicMetricSource3D`、`fluidIndexToSpacetimeIndex`、`fluidTimeMetricWork3D`、`freeFreeAbsorption`、`freeFreeBolometricCoolingWm3`、`freeFreeGauntFactor`、`freeFreeMedium`

`freeFreeThermal`、`functionMedium`、`gaussKronrod15`、`generateFlrwBssnSlices`、`gridCoordX`、`gridCoordY`、`gridCoordZ`、`gridIndex`、`grmhdConservedToOrthonormal`、`grmhdOrthonormalFromPrimitive`

`grmhdOrthonormalPrimitiveToConserved`、`grmhdOrthonormalToConserved`、`grmhdOrthonormalToPrimitive`、`grmhdPrimitiveFromOrthonormal`、`grmhdPrimitiveToOrthonormal`、`groupMeanOpacities`、`harmonicTable`、`helicalPerpendicularFieldT`、`hydrogenicIonizationEnergyJ`、`hydrogenicPhotoionizationCrossSectionM2`

`hydrogenicThresholdHz`、`idealGasEos`、`idealGasEos3D`、`importNrAsciiModes`、`importNrModesJson`、`initBowenYork`、`initBrillLindquist`、`initMinkowski`、`initPerturbedFlatSpace`、`initializeKerrTorus`

`initializeSpacetimeFields`、`integrateAdaptive`、`integrateJetFluxDensity`、`integratePlasmaOpticalDepth`、`integratePlasmaOpticalDepthProfile`、`integrateTransfer`、`interpolateBssnMetricAt`、`isRealizableRadiation`、`isValidDynamicMetricSample`、`isValidKerrFluidMetricSample`

`isValidMetricSample`、`jetBeaming`、`jetComovingPathLengthM`、`jetCounterJetRatio`、`jetSiScale`、`jetSiScaleFromBlackHole`、`kerrBlackHole`、`kerrCharacteristicOrbits`、`kerrCircularOrbit`、`kerrDomain`

`kerrFundamentalQnm22`、`kerrIscoRadiusM`、`kerrMarginallyBoundRadiusM`、`kerrPhotonOrbitRadiusM`、`kerrPolarPotential`、`kerrRadialPotential`、`kerrRadiationConserved`、`kerrRadiationFrame`、`kerrScales`、`kerrSchildJetNozzle`

`kerrSchildSchwarzschildMetric`、`kerrShadow`、`kerrSphericalPhotonConstants`、`kerrStaticLimitRadiusM`、`kleinNishinaCrossSectionM2`、`kleinNishinaDifferentialM2Sr`、`kleinNishinaFactor`、`kleinNishinaTransportCrossSectionM2`、`kramersOpacityModel`、`limbDarkeningFactor`

`localLaunch`、`locatePhotosphereSpectrum`、`locatePlasmaPhotosphere`、`locateRosselandPhotosphere`、`logSpacedPressures`、`lorentzBoost4Vector`、`m1EddingtonFactor`、`m1PressureCoefficients`、`m1PressureTensor`、`m1RadiationRestVelocity`

`madSaturationFluxWb`、`magneticAmr`、`magnetizedJetFromBase`、`mapRadialMatterToBssn`、`massOpacityModel`、`maxApparentSpeed`、`measureAccretionAsymmetries`、`measureAccretionEfficiency`、`measureAngularShellProfile`、`measureKerrTorusFlux`

`measureKerrTorusHorizonFlux`、`measureKompaneetsMoments`、`measureMadState`、`measureMagnetizationProfile`、`measureMriQualityFactors`、`measurePlasmaBetaProfile`、`measureStrongFieldConvergence`、`measureUnboundOutflow`、`michelWindLimit`、`minkowski3DMetric`

`minkowskiMetric`、`modifiedBlackbodyFluxWm2Hz`、`modifiedBlackbodyIntensity`、`momentumSource`、`momentumSource3D`、`normalizeComposition`、`nrAngularFrequencyToHz`、`nrEquatorialSymmetryDeviation`、`nrFitRingdown`、`nrModeFrequency`

`nrModesAt`、`nrPeak`、`nrPhysicalScale`、`nrPolarizations`、`nrQuadrupoleChirpComparison`、`nrRadiatedQuantities`、`nrRemnantFromBalance`、`nrStrainAt`、`observedFromInvariant`、`oneMinusBetaCos`

`packConserved`、`packConserved3D`、`packFlux`、`packFlux3D`、`packRadM1Conserved`、`packRadM1Flux`、`pageThorneClosedFormFlux`、`parseNrAsciiSeries`、`planckBandFraction`、`planckInvariantIntensity`

`planckSpecificIntensity`、`planckSpectrumInto`、`plasmaOpacity`、`plasmaOpacityAt`、`plasmaOpacitySpectrumInto`、`plasmaState`、`plasmaTransferMedium`、`polarizedPropagationMatrix`、`polarizedSlabOperator`、`polytropicEos`

`powerLawMedium`、`powerLawNozzle`、`prepareDiskSpectrum`、`prepareNrMode`、`prepareNrRadiationWindows`、`prepareNrStrain`、`prepareWaveObserver`、`primitiveToConserved`、`primitiveToConserved3D`、`primitiveToFlux`

`primitiveToFlux3D`、`primitiveToSource`、`primitiveToSource3D`、`projectDetectorStrain`、`projectKerrFluidRadiationMatter`、`propagatePolarizedRay`、`psi4ToNews`、`psi4ToStrain`、`radConservedToOrthonormal`、`radM1CharacteristicSpeeds`

`radM1MomentumSource`、`radM1SourceFromWork`、`radM1StressEnergy`、`radM1ToFlux`、`radOrthonormalToConserved`、`radialMatterAdmDiagnostics`、`radialMatterConstraintResiduals`、`radialMatterInitialData`、`radialMatterOuterBoundary`、`radiationFourForceComoving`

`radiationFourForceCoordinate`、`radiationFourForceOrthonormal`、`reconstructRadialMatter`、`recoverPrimitive`、`recoverPrimitive3D`、`recoverPrimitive3DInto`、`redshiftFactor`、`relativisticDopplerFactor`、`resampleBssnFieldsToFluidGrid`、`resolveJetVelocity`

`retimePsi4`、`rindlerMetric`、`rosselandBandFraction`、`rotateStokesBasis`、`runBinaryConvergence`、`runSpacetimeResolutionStudy`、`sahaHydrogenHelium`、`sampleBssnDynamicMetricAtIndex`、`sampleBssnMetricDerivativesAt`、`sampleFieldAt`

`sampleRadialMatterProfile`、`sampleSpacetimeAt`、`sampleSpacetimeMatterMetric`、`scaleJetProfileToSi`、`scaleWaveStrainToSI`、`scaledBesselK0`、`schwarzschildField`、`schwarzschildMetric`、`schwarzschildScale`、`shiftNrTimes`

`solveBernoulliJet`、`solveBoseEinsteinEquilibrium`、`solveComptonTemperature`、`solveCoupledSourceCore`、`solveFixedBackgroundCore`、`solveImplicitCoupledSource`、`solveImplicitRadiationSource`、`solveKompaneetsSteadyState`、`solveMagnetizedJet`、`solveRadialMatterConstraints`

`solveRadialMatterMomentum`、`solveTov`、`sourceFromWork`、`sourceFromWork3D`、`spacetimeIndexToFluidIndex`、`spatialDet`、`spatialInverse`、`spectralShift`、`sphericalKerrSchildMetric`、`spinWeightedHarmonic`

`spinWeightedPolar`、`sqrtGamma`、`sqrtGamma3D`、`stokesDiagnostics`、`studyRadialMatterConvergence`、`symmetric3Det`、`symmetric3Invert`、`synchrotronKernel`、`synchrotronMedium`、`synthesizeWave`

`tangledPerpendicularFieldT`、`thermalComptonize`、`thermalEquilibriumTemperature`、`thermalMedium`、`thermalRosselandScatteringFactor`、`thomsonCrossSectionM2`、`tovSequence`、`traceKerr`、`traceSchwarzschild`、`transferStepInvariant`

`transformStressEnergyChart`、`twoTemperature`、`vacuumHamiltonianGrid`、`valenciaEulerianWork3D`、`validatePeriodicM1`、`validateSphericalAccretionGrid`、`verifyExpandingUniverseEvolution`、`waveAngularMomentumZFlux`、`waveEnergyFlux`、`wavespeedsFromWork`

`wavespeedsFromWork3D`、`weightRadialMatter`、`weightedQuantile`、`wrapStationaryMetric`

**仅类型**

`AccretionAsymmetryOptions`、`AccretionAsymmetryReport`、`AccretionConservationAuditReport`、`AccretionConservationSnapshot`、`AccretionEfficiencyOptions`、`AccretionEfficiencyReport`、`AccretionTimeSample`、`AccretionUnitScale`、`AccretionUnitScaleOptions`、`AdaptiveRadiationCell`

`AdaptiveRadiationOptions`、`AnalyzeStimulatedScatteringOptions`、`AngularBinSummary`、`AngularShellProfileOptions`、`AngularShellProfileReport`、`AngularShellSummary`、`AngularZoneSummary`、`AzimuthalModeEntry`、`AzimuthalSpectrumSummary`、`BernoulliJetParams`

`BernoulliJetSolution`、`BinaryConstants`、`BinaryConvergenceOptions`、`BinaryConvergenceResult`、`BinaryEvolution`、`BinaryEvolveOptions`、`BinaryMasses`、`BinaryOrbit`、`BinaryRates`、`BinarySample`

`BinaryTimeOptions`、`BinaryTimeResult`、`BinaryValidity`、`BinaryValidityLevel`、`BinaryValidityOptions`、`BinaryValidityReason`、`BlackHoleJetScaleInput`、`BlandfordZnajekDiagnostics`、`BlandfordZnajekInput`、`BoseEinsteinEquilibriumResult`

`BoundFreeOptions`、`BoundFreeResult`、`BowenYorkDiagnostic`、`BowenYorkInitialDataSpec`、`BowenYorkPuncture`、`BrokenCollimationNozzleOptions`、`BssnDerivativeOptions`、`BssnPhysicalPoint`、`BssnRhsParams`、`BssnRhsStatus`

`BssnSliceInterpolatorOptions`、`BssnSliceSnapshot`、`BzSpinModel`、`BzTopology`、`CaptureAccretionTimeSampleOptions`、`CircularFourVelocity`、`ComptonTemperatureResult`、`ConservationAuditOptions`、`ConstantDensityStar`、`ContinuousPlasmaProfile`

`ConvergenceGrid`、`ConvergenceNorm`、`ConvertKompaneetsSpectrumOptions`、`ConvertedKompaneetsSpectrum`、`CoupledGrmhdRadM1Diagnostics`、`CoupledGrmhdRadM1Options`、`CoupledSpacetimeOptions`、`CoupledSpacetimeRadiationOptions`、`Custom3DMetricInput`、`CustomBoundFreeEdge`

`CustomMetricInput`、`CustomNozzleOptions`、`DiagnosticOptions`、`DiskAtmosphere`、`DiskScreen`、`DiskSurfaceEmitterOptions`、`DistortedHorizonDiagnostic`、`DistortedHorizonOptions`、`DistortedHorizonResult`、`DominantOpacityChannel`

`DynamicFluidExternalContext`、`DynamicFluidExternalSource`、`DynamicFluidRadiationCouplingResult`、`DynamicGridMapping`、`DynamicMatterSourceOptions`、`DynamicMetricErrorCode`、`DynamicMetricGrmhd3DOptions`、`DynamicMetricGrmhdDiagnostics`、`DynamicMetricProvider`、`DynamicMetricRadGrmhdOptions`

`DynamicMetricSample`、`ElectronBin`、`ElectronScatteringResult`、`EquilibriumDistributionKind`、`EvaluateKompaneetsTendencyOptions`、`EvaluateSpectralBoundaryOptions`、`EvolveKompaneetsCoupledOptions`、`EvolveKompaneetsCoupledResult`、`EvolveKompaneetsStiffOptions`、`EvolveKompaneetsStiffResult`

`ExpandingUniverseCheckOptions`、`ExpandingUniverseVerification`、`ExteriorDomain`、`ExtrapolatedPsi4`、`FinitePsi4`、`FixedBackgroundCoreResult`、`FlrwExpansionSpec`、`FreeFreeGauntModel`、`FreeFreeMediumOptions`、`FreeFreeResult`

`GeodesicInput`、`Grmhd1DOptions`、`GrmhdBoundary`、`GrmhdConserved`、`GrmhdDerived`、`GrmhdDiagnostics`、`GrmhdEos`、`GrmhdErrorCode`、`GrmhdMetric`、`GrmhdMetricSample`

`GrmhdOrthonormalPrimitive`、`GrmhdOrthonormalState`、`GrmhdPrimitive`、`GrmhdPrimitiveInput`、`GrmhdProfileName`、`GrmhdRecovery`、`GrmhdRecoveryOptions`、`GrmhdSpeeds`、`GroupClosureMode`、`GroupMeanOpacityResult`

`GroupMeanOptions`、`HemisphericalBalance`、`HorizonCoefficients`、`HorizonFluxSummary`、`HorizonShellTarget`、`HorizonSlice`、`HydrogenicMetalSpec`、`InternalShockOptions`、`IntervalConservationAudit`、`IonSpeciesDensity`

`IonizationMode`、`JetBeamingOptions`、`JetBeamingState`、`JetCellDiagnostics`、`JetCellSi`、`JetDiagnostics`、`JetElectronNormalization`、`JetElectronPrescription`、`JetEmissionGeometry`、`JetNozzleGeometry`

`JetObserverOptions`、`JetSiScale`、`JetSiScaleInput`、`JetSynchrotronCellDiagnostics`、`JetSynchrotronTransferInputs`、`JetVelocityInput`、`KerrBlackHole`、`KerrCharacteristicOrbits`、`KerrCircularOrbit`、`KerrDomain`

`KerrFluid3DOptions`、`KerrFluidAxisBoundary`、`KerrFluidBoundary`、`KerrFluidConserved`、`KerrFluidCovariantForce`、`KerrFluidDerived`、`KerrFluidDiagnostics`、`KerrFluidDivergenceControl`、`KerrFluidEos`、`KerrFluidErrorCode`

`KerrFluidExternalSource`、`KerrFluidFieldName`、`KerrFluidMetric`、`KerrFluidMetricSample`、`KerrFluidPrimitive`、`KerrFluidPrimitiveInput`、`KerrFluidRadiationContext`、`KerrFluidRadiationMatterInput`、`KerrFluidRecovery`、`KerrFluidRecoveryOptions`

`KerrFluidRecoveryStatus`、`KerrFluidSpeeds`、`KerrOrbitStability`、`KerrScales`、`KerrSense`、`KerrTorus`、`KerrTorusOptions`、`KerrTraceCallback`、`KerrTraceEvent`、`KerrTraceInput`

`KerrTraceInterval`、`KerrTraceInvariants`、`KerrTraceKind`、`KerrTraceResult`、`KerrTraceSample`、`KerrTraceStop`、`KompaneetsGrid`、`KompaneetsMoments`、`KompaneetsSteadyStateResult`、`KompaneetsTendencyResult`

`LimbDarkening`、`LocatePhotosphereOptions`、`MadRegime`、`MadStateOptions`、`MadStateReport`、`MagnetizationOptions`、`MagnetizationRadialShellSummary`、`MagnetizationRegimeSummary`、`MagnetizationReport`、`MagnetizationStats`

`MagnetizedJetInvariants`、`MagnetizedJetSolution`、`MatterConstraintOptions`、`MatterConstraintSolution`、`MeasureKompaneetsMomentsOptions`、`MetricFieldKey3D`、`MichelWindLimit`、`ModifiedBlackbodyResult`、`MriQualityOptions`、`MriQualityReport`

`MriRadialShellSummary`、`MuellerMatrix`、`NovikovThorneDisk`、`NovikovThorneParameters`、`NrAsciiOptions`、`NrEvalOptions`、`NrMode`、`NrModeInput`、`NrModesJson`、`NrOrientation`

`NrPhysicalScale`、`NrPlayback`、`NrPlaybackSample`、`NrPlaybackStage`、`NrPlaybackStatus`、`NrPolarizationSeries`、`NrProvenance`、`NrRadiated`、`NrRingdownFit`、`NrScaleInput`

`NrSymmetry`、`NrWaveformModes`、`OutflowPersistenceClassification`、`PerSegment`、`PeriodicM1Batch`、`PhotosphereCriterion`、`PhotosphereResult`、`PlasmaBetaOptions`、`PlasmaBetaRadialShellSummary`、`PlasmaBetaReport`

`PlasmaComposition`、`PlasmaOpacityModelOptions`、`PlasmaOpacityPoint`、`PlasmaOpacityRegimeDiagnosis`、`PlasmaOpacitySpectrumBuffers`、`PlasmaOpticalDepthResult`、`PlasmaPathPoint`、`PlasmaRadiationBandsOptions`、`PlasmaState`、`PlasmaStateOptions`

`PlasmaThermalAdapterOptions`、`PlasmaTransferMediumOptions`、`PlasmaValidityReport`、`Polarization`、`PolarizedOperator`、`PolarizedPropagation`、`PolarizedRaySegment`、`PolytropicEosOptions`、`PowerLawMediumOptions`、`PowerLawNozzleOptions`

`Psi4ExtractionOptions`、`Psi4Mode`、`Psi4Sphere`、`QuadratureOptions`、`QuadratureResult`、`QuantileSummary`、`RadM11DOptions`、`RadM1BackgroundState`、`RadM1Boundary`、`RadM1Closure`

`RadM1Conserved`、`RadM1CoordinateCouplingResult`、`RadM1CoupledSourceResult`、`RadM1Diagnostics`、`RadM1ErrorCode`、`RadM1ImplicitOptions`、`RadM1ImplicitResult`、`RadM1Moments`、`RadM1Opacity`、`RadM1PressureTensor`

`RadM1ProfileName`、`RadM1Speeds`、`RadM1ThermalModel`、`RadM1Velocity`、`RadialMatterCurvature`、`RadialMatterProfile`、`RadialMatterSource`、`RadiationAdaptDecision`、`RadiationBand`、`RadiationPoint`

`RelativisticJetOptions`、`ResolvedHorizonShell`、`RetardedPsi4`、`SahaIonizationResult`、`SampledMatterProfile`、`ScalarField3D`、`ScatteringModel`、`SolveBoseEinsteinEquilibriumOptions`、`SolveComptonTemperatureOptions`、`SolveKompaneetsSteadyStateOptions`

`SpacetimeBoundaryKind`、`SpacetimeConvergenceRate`、`SpacetimeDiagnostics`、`SpacetimeErrorCode`、`SpacetimeEvolutionOptions`、`SpacetimeFieldName`、`SpacetimeGaugeOptions`、`SpacetimeGrid`、`SpacetimeGridBounds`、`SpacetimeGridSpec`

`SpacetimeGuardOptions`、`SpacetimeInitialDataSpec`、`SpacetimeInitialDataSummary`、`SpacetimeMatterPoint`、`SpacetimeMatterProjections`、`SpacetimeMatterSource`、`SpacetimeOrder`、`SpacetimePuncture`、`SpacetimePunctureDiagnostic`、`SpacetimePunctureSummary`

`SpacetimeResolutionEntry`、`SpacetimeResolutionStudy`、`SpacetimeResolutionStudyOptions`、`SpacetimeSample`、`SpacetimeShiftKind`、`SpacetimeSlicingKind`、`SpectralBoundaryEvaluation`、`SpectralBoundaryPair`、`SpectralBoundarySpec`、`SpectralRepresentation`

`SphericalAccretionDomain`、`SphericalHorizonDiagnostic`、`SphericalHorizonOptions`、`SphericalHorizonSearchOptions`、`SphericalHorizonSearchResult`、`StiffKompaneetsMethod`、`StimulatedScatteringAnalysis`、`Stokes`、`StrongFieldConvergenceReport`、`SurfaceEmitter`

`SustainedOutflowOptions`、`SustainedOutflowReport`、`ThermalComptonizationOptions`、`ThermalComptonizationResult`、`ThermalMediumOptions`、`ThinDiskOptions`、`TovEquationOfState`、`TovErrorCode`、`TovOptions`、`TovProfile`

`TovSequence`、`TovSequencePoint`、`TovSolution`、`TransferMedium`、`TransferOptions`、`TransferRays`、`TransferSummary`、`UnboundCriterionSummary`、`UnboundExtractionShellSummary`、`UnboundOutflowOptions`

`UnboundOutflowReport`、`UniformRadiationGeometry`、`UniformRadiationSource`、`UniformRadiationTransfer`、`ValidityLevel`、`WaveModes`、`WavePolarizations`、`WaveTransform`、`WeightedSample`

</details>

<!-- exports:end -->

<a id="physics-impact"></a>

### `@dajiaohuang/orbcraft/physics/impact`

碰撞计算的公共入口。只需要单项求解时可以直接使用下面的细分入口。

<!-- exports:start -->

<details><summary>展开 133 个导出名称</summary>

**运行时**

`AMBIENT_ROCK_K`、`ASPECT_MAX`、`ASPECT_MIN`、`CURVE_LIMIT`、`DEFAULT_EJECTA_SHARE`、`DEFAULT_RESOLUTION`、`DEFAULT_RESTITUTION`、`DEFAULT_TANGENTIAL_COUPLING`、`DRAPER_K`、`DRAPER_RAMP_K`

`EJECTA_SHARE`、`E_MAX`、`GRUNEISEN`、`HUGONIOT_C`、`HUGONIOT_S`、`IMPACT_MELT`、`MAX_ENERGY_J_PER_KG`、`MAX_PAIRS`、`MAX_PIECES`、`MAX_SCAN`

`MAX_STEPS`、`MELT_ENERGY_J_PER_KG`、`MELT_K`、`MELT_START_J_PER_KG`、`MELT_STEPS`、`MU_BOUND`、`MU_ROLL`、`PASSES`、`PLUME_TABLE_LIMIT`、`REVEAL_ALLOWANCE_S`

`RHO0`、`ROLL_RES`、`SEED_DISORDER`、`SHEAR_COUPLING`、`SHOCK_DECAY`、`SHOCK_REFERENCE_PA`、`SLAB_PARTICLES`、`VAPOR_FULL_J_PER_KG`、`VAPOR_START_J_PER_KG`、`accretedScars`

`angularClosure`、`blanketEnd`、`bodyInertia`、`clearImpactFluidCache`、`clearStressCache`、`coincidentAngle`、`contactFrame`、`continuityRates`、`createFragmentCooling`、`createImpactPlumes`

`debrisAngularMomentum`、`debrisAxes`、`debrisContact`、`debrisInertia`、`debrisKineticEnergy`、`debrisMomentum`、`debrisPairs`、`domeEnd`、`energyForMeltShare`、`eos`

`escapeSpeed`、`failedBy`、`footprint`、`groundOf`、`healScars`、`heatedRock`、`impactFluid`、`impactFluidStats`、`impactLattice`、`impactLoad`

`impactMeltShare`、`impactPlume`、`impactPulse`、`inspectImpact`、`integrateImpact`、`localDamage`、`materialStrength`、`meanScar`、`normalizeScars`、`partitionBody`

`planarShock`、`plumeEnd`、`plumeTables`、`resetStressStats`、`resolveDebris`、`resolveDebrisCopy`、`restitution`、`runSlabImpact`、`scarAfterStrike`、`seedImpact`

`separateFromCores`、`shockMelt`、`solveStress`、`solveStressAt`、`specificImpactEnergy`、`splitQuota`、`stressDamage`、`stressStats`、`strikeScars`、`summarizeStress`

`validAspect`、`validScars`、`visibleShare`、`voxelImpact`、`weakestFace`

**仅类型**

`ContactFrame`、`DebrisBody`、`DebrisContactInfo`、`Direction`、`ExposedHeat`、`FragmentCoolingOptions`、`HeatPoint`、`HeatedRock`、`HotFragment`、`ImpactAggregate`

`ImpactBody`、`ImpactCheckpoint`、`ImpactFluid`、`ImpactFragment`、`ImpactHeatOptions`、`ImpactPlumesOptions`、`ImpactPulse`、`ImpactVector`、`LatticePiece`、`PlumeBody`

`PlumeContact`、`PlumeHit`、`PlumePoint`、`Scars`、`StressSolution`、`StressSummary`、`Vec3`、`VoxelImpactOptions`

</details>

<!-- exports:end -->

<a id="physics-impact-continuum"></a>

### `@dajiaohuang/orbcraft/physics/impact-continuum`

计算连续介质碰撞响应。记录网格分辨率和材料参数以复核结果。

<!-- exports:start -->

<details><summary>展开 79 个导出名称</summary>

**运行时**

`SPH_SUPPORT`、`advanceFracture`、`advanceSolidPoint`、`blastBench`、`calibration`、`checkShockJump`、`crackSurface`、`createSphPairSearch3`、`densityFromPressureEnergy`、`energyFromPressure`

`evaluateEOS`、`firstTetraImpact`、`fluidizeImpact`、`hugoniotState`、`inspectHydro`、`inspectTetra`、`integrateHydro`、`integrateTetra`、`isImpactEOS`、`isentropicProcess`

`linearUsUpState`、`mixture`、`phase`、`plasticity`、`porosity`、`radDiffusion`、`refinement`、`relaxation`、`releaseFailedFaces`、`releaseTetraFaces`

`remnants`、`resolveTetraContact`、`seedContactHydro`、`seedHydroStrata`、`seedSolidPoint`、`seedTetra`、`shockFromParticleSpeed`、`shockTube`、`soundSpeedFromPressure`、`sphCurl3`

`sphDensity3`、`sphDivergence3`、`sphGradient3`、`sphGridEligible3`、`sphInterpolate3`、`sphKernel3`、`sphLaplacian3`、`sphPairs3`、`sphPairsPacked3`、`sphSlope3`

`sphSmooth3`、`spinContact`、`stepHydro`、`stepTetra`、`stepThermalHydro`、`strata`、`surfaceFit`、`tetraBlock`、`tetraFragments`、`tetraGeometry`

`tetraGradient`、`treeGravity`、`validateEOS`

**仅类型**

`EOSState`、`FractureOptions`、`FractureState`、`HydroParticle`、`HydroState`、`HydroThermalLaw`、`HydroTreePolicy`、`ImpactEOS`、`ShockCheck`、`ShockedState`

`SolidLaw`、`SolidNode`、`SolidPoint`、`SphVec3`、`TetraInput`、`TetraState`

</details>

<!-- exports:end -->

<a id="physics-offline-impact"></a>

### `@dajiaohuang/orbcraft/physics/offline-impact`

离线运行碰撞计算。比较结果时保持初始状态和计算预算一致。

<!-- exports:start -->

**运行时**

`inspectImpact`、`integrateImpact`、`seedImpact`

**仅类型**

`ImpactAggregate`、`ImpactCheckpoint`、`ImpactVector`

<!-- exports:end -->

<a id="physics-impact-fluid"></a>

### `@dajiaohuang/orbcraft/physics/impact-fluid`

模拟冲击下的流体响应。检查时间步数和内能限值。

<!-- exports:start -->

<details><summary>展开 22 个导出名称</summary>

**运行时**

`GRUNEISEN`、`HUGONIOT_C`、`HUGONIOT_S`、`MAX_ENERGY_J_PER_KG`、`MAX_STEPS`、`MELT_ENERGY_J_PER_KG`、`MELT_START_J_PER_KG`、`RHO0`、`SEED_DISORDER`、`SHEAR_COUPLING`

`SHOCK_REFERENCE_PA`、`SLAB_PARTICLES`、`VAPOR_FULL_J_PER_KG`、`VAPOR_START_J_PER_KG`、`clearImpactFluidCache`、`continuityRates`、`eos`、`impactFluid`、`impactFluidStats`、`planarShock`

`runSlabImpact`

**仅类型**

`ImpactFluid`

</details>

<!-- exports:end -->

<a id="physics-impact-heat"></a>

### `@dajiaohuang/orbcraft/physics/impact-heat`

估算碰撞热效应。区分岩石温度与发光显示。

<!-- exports:start -->

<details><summary>展开 36 个导出名称</summary>

**运行时**

`AMBIENT_ROCK_K`、`CURVE_LIMIT`、`DRAPER_K`、`DRAPER_RAMP_K`、`EJECTA_SHARE`、`IMPACT_MELT`、`MELT_K`、`MELT_STEPS`、`PLUME_TABLE_LIMIT`、`REVEAL_ALLOWANCE_S`

`SHOCK_DECAY`、`blanketEnd`、`createFragmentCooling`、`createImpactPlumes`、`domeEnd`、`energyForMeltShare`、`groundOf`、`heatedRock`、`impactMeltShare`、`impactPlume`

`plumeEnd`、`plumeTables`、`shockMelt`、`specificImpactEnergy`、`visibleShare`

**仅类型**

`ExposedHeat`、`FragmentCoolingOptions`、`HeatPoint`、`HeatedRock`、`HotFragment`、`ImpactHeatOptions`、`ImpactPlumesOptions`、`PlumeBody`、`PlumeContact`、`PlumeHit`

`PlumePoint`

</details>

<!-- exports:end -->

<a id="physics-impact-stress"></a>

### `@dajiaohuang/orbcraft/physics/impact-stress`

用 `solveStress` 求应力，结合材料强度判断失效。

<!-- exports:start -->

**运行时**

`clearStressCache`、`failedBy`、`materialStrength`、`resetStressStats`、`solveStress`、`solveStressAt`、`stressDamage`、`stressStats`、`summarizeStress`

**仅类型**

`StressSolution`、`StressSummary`

<!-- exports:end -->

<a id="physics-voxel-impact"></a>

### `@dajiaohuang/orbcraft/physics/voxel-impact`

通过体素离散模拟碰撞，改变分辨率时检查收敛和守恒误差。

<!-- exports:start -->

<details><summary>展开 21 个导出名称</summary>

**运行时**

`DEFAULT_EJECTA_SHARE`、`DEFAULT_RESOLUTION`、`DEFAULT_RESTITUTION`、`DEFAULT_TANGENTIAL_COUPLING`、`angularClosure`、`bodyInertia`、`contactFrame`、`impactLattice`、`impactLoad`、`impactPulse`

`partitionBody`、`separateFromCores`、`splitQuota`、`voxelImpact`

**仅类型**

`ContactFrame`、`ImpactBody`、`ImpactFragment`、`ImpactPulse`、`LatticePiece`、`Vec3`、`VoxelImpactOptions`

</details>

<!-- exports:end -->

<a id="physics-debris-contacts"></a>

### `@dajiaohuang/orbcraft/physics/debris-contacts`

处理碎片接触。大规模场景需要核对碎片数和接触对上限。

<!-- exports:start -->

<details><summary>展开 25 个导出名称</summary>

**运行时**

`ASPECT_MAX`、`ASPECT_MIN`、`E_MAX`、`MAX_PAIRS`、`MAX_PIECES`、`MAX_SCAN`、`MU_BOUND`、`MU_ROLL`、`PASSES`、`ROLL_RES`

`coincidentAngle`、`debrisAngularMomentum`、`debrisAxes`、`debrisContact`、`debrisInertia`、`debrisKineticEnergy`、`debrisMomentum`、`debrisPairs`、`escapeSpeed`、`resolveDebris`

`resolveDebrisCopy`、`restitution`、`validAspect`

**仅类型**

`DebrisBody`、`DebrisContactInfo`

</details>

<!-- exports:end -->

<a id="simulation-shock-field"></a>

### `@dajiaohuang/orbcraft/simulation/shock-field`

创建冲击场与参考结果，用 `releaseShockRuns` 释放缓存。

<!-- exports:start -->

<details><summary>展开 16 个导出名称</summary>

**运行时**

`SHOCK_GRID`、`SHOCK_STEPS`、`createShockField`、`createShockReference`、`releaseShockRuns`、`shockElongation`、`shockGain`、`shockHeat`、`shockInitial`、`shockLayer`

`shockMedium`、`shockMip`、`shockMipLevel`

**仅类型**

`ShockField`、`ShockPose`、`ShockStats`

</details>

<!-- exports:end -->

<a id="simulation-impact-tracks"></a>

### `@dajiaohuang/orbcraft/simulation/impact-tracks`

生成碰撞碎片轨迹和遮挡信息，供画面合成使用。

<!-- exports:start -->

<details><summary>展开 18 个导出名称</summary>

**运行时**

`CORE_FRACTION`、`MIN_LAYER_ALPHA`、`MIN_LAYER_AREA`、`createBursts`、`createFragmentOcclusion`、`emberRect`、`footprintStretch`、`layerWorthPainting`、`outsideCanvas`、`piecesTrack`

`polygonsArea`、`salvageTiming`

**仅类型**

`FragmentOcclusion`、`OcclusionView`、`PiecesTrack`、`TrackPoint`、`TrackedPiece`、`TrackedWorld`

</details>

<!-- exports:end -->

<a id="simulation-impact-replay"></a>

### `@dajiaohuang/orbcraft/simulation/impact-replay`

用 `createImpactReplay` 建立可回放的碰撞序列。

<!-- exports:start -->

**运行时**

`createImpactReplay`

**仅类型**

`ImpactReplay`、`ReplayClipChoice`、`ReplayOptions`、`ReplayPhase`、`ReplayPhaseInfo`、`ReplayStep`、`ReplayStepRequest`、`ReplayTake`

<!-- exports:end -->

<a id="simulation-impact-mix"></a>

### `@dajiaohuang/orbcraft/simulation/impact-mix`

配置碰撞音效的优先级、限流和压低背景音量的行为。

<!-- exports:start -->

<details><summary>展开 26 个导出名称</summary>

**运行时**

`ChatterLimiter`、`DuckTracker`、`IMPACT_KINDS`、`MATERIAL_ALIASES`、`VOICE_PRIORITY`、`VoiceBudget`、`canonicalImpact`、`canonicalKind`、`canonicalMaterial`、`canonicalSeed`

`createImpactMixBus`、`duckDepth`、`duckEvents`、`maxLateFor`、`planImpactEvent`、`resolveMixVolumes`、`softCeilingCurve`、`usableMoment`

**仅类型**

`DuckEvent`、`DuckInterval`、`ImpactEventClock`、`ImpactEventPlan`、`ImpactMixBus`、`ImpactMixBusOptions`、`MixVolumes`、`VoiceReservation`

</details>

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

<details><summary>展开 273 个导出名称</summary>

**运行时**

`AEROSOL_BACKSCATTER`、`AERO_LAYER`、`BACKEND_TOLERANCE`、`BASALT_COOLING`、`BASALT_MELT`、`BLAST_DAMAGE`、`BODY_IN`、`BODY_OUT`、`BOX_CLIMATE_DEFAULTS`、`BOX_CLIMATE_READINGS`

`CO2_IMPULSE_RESPONSE`、`CONTACT_OUT`、`CRATER_TARGETS`、`EARTH_ENTRY_ATMOSPHERE`、`EDGE_IN`、`EDGE_OUT`、`FORCE_IN`、`HEAT_EDGE_IN`、`HEAT_NODE_IN`、`IMPACTOR_SULFUR`

`IMPACT_AEROSOL_OPTICS`、`IMPACT_SEISMIC_EFFICIENCY`、`JOINT_IN`、`JOINT_OUT`、`KILOTON_TNT_J`、`LOADS_HEADER`、`LOVE_H2`、`MARS_ENTRY_ATMOSPHERE`、`NODE_IN`、`OP_CONTACTS`

`OP_LOADS`、`OP_MASS`、`OP_STEP`、`OP_THERMAL`、`PART_IN`、`PERIDOTITE_MELT`、`PHOTIC_DEPTH_M`、`PHYSICS_UNITS`、`ROCHE_FLUID`、`RUNAWAY_GREENHOUSE_LIMIT_WM2`

`SEAWATER_DENSITY_KG_M3`、`SEAWATER_SULFUR`、`SEAWATER_VAPORIZATION_J_KG`、`SHAPE_BOX`、`SHAPE_IN`、`SHAPE_PLANE`、`SHAPE_SPHERE`、`SILICATE_PLUME`、`STEFAN_BOLTZMANN`、`STEP_DEFAULTS`

`STEP_HEADER`、`THERMAL_EXPONENTS`、`THERMAL_HEADER`、`THERMAL_SUN_SCALE`、`THERMAL_THRESHOLDS_1MT`、`THERMAL_WAVELENGTHS`、`TIDAL_RESPONSE`、`aeroForces`、`aerosolForcingShare`、`aerosolOpticalDepth`

`aerosolTransmission`、`allocateField`、`allocatePower`、`angularMomentum`、`atmosphericEntry`、`ballisticFlight`、`blanketLight`、`blastOverpressurePa`、`blastWindMs`、`bolideLuminousEfficiency`

`boxClimate`、`boxInertia`、`co2AirborneFraction`、`co2Response`、`co2WarmingK`、`compileEquilibriumTideField`、`components`、`conductance`、`connectionDemand`、`connectionStiffness`

`craterScaling`、`craterTarget`、`cyclesToFailure`、`cylinderInertia`、`detectContacts`、`ejectaDistribution`、`ejectaThicknessM`、`elasticLoveNumbers`、`entryTrajectory`、`equilibriumTide`

`exposedSurfaceK`、`fireballRadiusM`、`freeAirOverpressurePa`、`freshConnection`、`getFieldModel`、`getMaterial`、`globalAerosolShare`、`heatCapacity`、`hingeFrom`、`impactAerosolLoading`

`impactSeismicMagnitude`、`impactTsunami`、`impactorStrengthPa`、`kineticEnergy`、`linearMomentum`、`listFieldModels`、`listMaterials`、`magmaOceanCooling`、`massProperties`、`massPropertiesTs`

`maxwellLoveNumber`、`mcGetchinThicknessM`、`meltSheetCooling`、`nozzleDirection`、`oceanVaporization`、`overpressureRangeM`、`packWorld`、`parallelAxis`、`permanentShape`、`physicsBackend`

`physicsCapabilities`、`plumeLight`、`plumeSettingsFromCrater`、`pointVelocity`、`prepareEquilibriumTideFrame`、`principalAxes`、`proportionalField`、`radiativeCooling`、`reachable`、`registerFieldModel`

`registerMaterial`、`rotateInertia`、`runPhysics`、`seismicEnergyJ`、`shearModulusPa`、`shiftParts`、`shockPlume`、`solveLoads`、`sootEquivalentKg`、`sphereInertia`

`splitBody`、`steamRainoutS`、`stepRigid`、`stepThermal`、`thermalEnergy`、`thermalExposureJm2`、`thermalRadiance`、`thermalRangeM`、`thermalThresholdJm2`、`thrusterForces`

`tidalHeating`、`tidalHeatingAt`、`ultimateAt`、`unregisterMaterial`、`updateConnections`、`waterLayerSpeedMs`、`worldPoint`、`wrench`、`yieldAt`

**仅类型**

`AeroSettings`、`AeroSurface`、`AerosolKind`、`AerosolLoading`、`AerosolOptics`、`AerosolTransmission`、`AtmosphericEntry`、`BallisticFlight`、`BlastModel`、`BlastOptions`

`BoxClimate`、`BoxClimateInput`、`BoxClimateParameters`、`BoxClimatePoint`、`BoxClimateReadings`、`Co2Options`、`Co2Response`、`CollisionShape`、`ConnectionLoad`、`ConnectionState`

`Contact`、`CoolingCurve`、`CoolingFragment`、`CoolingMaterial`、`CoolingState`、`Crater`、`CraterImpact`、`CraterMorphology`、`CraterRegime`、`CraterTarget`

`CraterTargetName`、`DamageEvent`、`EdgeLoad`、`EjectaDistribution`、`EjectaImpact`、`EjectaOptions`、`EntryAtmosphere`、`EntryImpactor`、`EntryOptions`、`EntryOutcome`

`EntryTrajectory`、`EquilibriumTide`、`EquilibriumTideFieldPlan`、`EquilibriumTideFieldSource`、`EquilibriumTideOptions`、`FieldAllocation`、`FieldModel`、`FieldRequest`、`GraphEdge`、`HingeJoint`

`ImpactAerosolSources`、`ImpactTsunami`、`JointState`、`LoadEdge`、`LoadNode`、`LoadResult`、`MagmaOceanCooling`、`MagmaOceanOptions`、`MagmaOceanState`、`MassPart`

`MassProperties`、`Material`、`MaxwellLoveNumber`、`MeltMaterial`、`MeltSheetCooling`、`MeltSheetOptions`、`MeltSheetState`、`OceanHeating`、`OceanVaporization`、`PhysicsBackend`

`PhysicsLayer`、`PlumeBlanket`、`PlumeBlanketOptions`、`PlumeBlanketState`、`PlumeFallback`、`PlumeLanded`、`PlumeLight`、`PlumeMaterial`、`PlumePhase`、`PlumeRange`

`PlumeState`、`PointForce`、`PowerLoad`、`PowerResult`、`PowerSource`、`Quat`、`RigidBody`、`RigidMotion`、`RigidWorld`、`ShockPlume`

`ShockPlumeImpact`、`SplitPiece`、`SteamRainout`、`StepOptions`、`StepResult`、`Sym3`、`ThermalLink`、`ThermalNode`、`ThermalOptions`、`ThermalThreshold`

`Thruster`、`TidalBodyState`、`TidalHeating`、`TidalOrbit`、`TideBody`、`TideDirection`、`TideRegime`、`TideSource`、`TideVector`、`TrajectoryOptions`

`TrajectorySample`、`TsunamiImpact`、`Vec3`、`WaterLayerImpact`

</details>

<!-- exports:end -->

<a id="physics-tide"></a>

### `@dajiaohuang/orbcraft/physics/tide`

平衡潮与弹性洛夫数（`equilibriumTide`、`elasticLoveNumbers`、`LOVE_H2`、`ROCHE_FLUID`），与 `./physics` 中的同名导出相同。只需要潮汐形体时从这里导入，不加载物理内核和 WebAssembly 后端。

<!-- exports:start -->

<details><summary>展开 15 个导出名称</summary>

**运行时**

`LOVE_H2`、`ROCHE_FLUID`、`compileEquilibriumTideField`、`elasticLoveNumbers`、`equilibriumTide`、`prepareEquilibriumTideFrame`

**仅类型**

`EquilibriumTide`、`EquilibriumTideFieldPlan`、`EquilibriumTideFieldSource`、`EquilibriumTideOptions`、`TideBody`、`TideDirection`、`TideRegime`、`TideSource`、`TideVector`

</details>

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

**高能范围（0.50）。** 在平面恒定重力下，穹顶的最大半径是 R₀ + u²/2g。能量只通过 R₀ ∝ E^(1/3) 起作用，u²/2g 只取决于速度：地球上 20 km/s 的撞击约为 5.1×10⁶ m。所以能量很大时 `maxRadiusM` 看起来不再增长。这个平面模型只在 u²/2g 远小于行星半径时成立。传入 `planetRadiusM` 后，结果多一个 `range` 字段：

- `heightRatio`：h = u²/(2gR)。
- `regime`：h ≤ 0.1 时为 `'flat'`，此时球面上的真实顶点与平面顶点相差不到 11%。u 未达到逃逸速度 √(2gR) 时为 `'curved'`，`maxRadiusM`、飞行时间和回落都偏小。达到逃逸速度时为 `'escape'`，最快的物质不再落回，带 `fallback` 时的落地时间没有物理意义。0.1 这个阈值是模型约定。
- `escapeSpeedMs`。
- `apexM`：竖直发射时最快物质的顶点高度，按球面上的能量守恒求出，即 R·h/(1 − h)，不再是 u²/(2g)。
- `globalShare`：发射速度超过环绕速度 √(gR) 的质量份额。这部分以 45° 发射时，落点至少在四分之一周长以外（反解 Collins 等 2005 式 52），会散布到全球。
- `escapeShare`：逃离行星的份额。

两个份额按 `fallback` 的发射速度分布计算（在 [w₀, u] 上 M(>w) ∝ w^(−3μ)）。没有 `fallback` 时，整个羽流都以 u 离开。不传 `planetRadiusM` 时，输出与 0.49 逐字段相同。

下表是地球上 4×10²³ J 的撞击，羽流膨胀速度 u 为撞击速度的一半。份额一栏用 `fallback: {mu: 0.55, minSpeed: 0.05}`：

| 撞击速度 | u | h | `regime` | `apexM` | `globalShare` | `escapeShare` |
| --- | --- | --- | --- | --- | --- | --- |
| 12 km/s | 6 km/s | 0.29 | `curved` | 2 577 km | 0 | 0 |
| 20 km/s | 10 km/s | 0.80 | `curved` | 25 485 km | 0.34% | 0 |
| 30 km/s | 15 km/s | 1.80 | `escape` | ∞ | 1.35% | 0.45% |
| 70 km/s | 35 km/s | 9.8 | `escape` | ∞ | 7.7% | 4.0% |

u = 3 km/s（撞击速度 6 km/s）时 h = 0.018，属于 `'flat'`。所以常见的小行星撞击地球都已经超出平面模型的范围，`maxRadiusM` 和落地时间都偏小。

<!-- exports:start -->

<details><summary>展开 16 个导出名称</summary>

**运行时**

`SILICATE_PLUME`、`blanketLight`、`plumeLight`、`shockPlume`

**仅类型**

`PlumeBlanket`、`PlumeBlanketOptions`、`PlumeBlanketState`、`PlumeFallback`、`PlumeLanded`、`PlumeLight`、`PlumeMaterial`、`PlumePhase`、`PlumeRange`、`PlumeState`

`ShockPlume`、`ShockPlumeImpact`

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

<a id="physics-seismic"></a>

### `@dajiaohuang/orbcraft/physics/seismic`

撞击的地震震级（`impactSeismicMagnitude`、`seismicEnergyJ`）。撞击能量中约 η = 10⁻⁴ 变为地震波（Schultz 与 Gault 1975）。用 Gutenberg–Richter 能量关系 log₁₀ E_s = 1.5 M + 4.8 换算成震级。默认效率下返回地球撞击效应程序的式 40，M = 0.67 log₁₀ E − 5.87（Collins、Melosh 与 Marcus 2005），系数按原文位数保留。其他 η 在此基础上加 0.67 log₁₀(η/10⁻⁴)。式 40 把 2/3 取成 0.67，所以经 `seismicEnergyJ` 往返一次，log₁₀ E_s 的偏差在 0.1 以内。4.2×10²³ J（10 km 量级的撞击体）为 9.96 级。η 本身有约一个数量级的不确定性。模块不计距离衰减和场地效应，行星尺度的碰撞也不是点源，没有这个意义上的震级。

<!-- exports:start -->

**运行时**

`IMPACT_SEISMIC_EFFICIENCY`、`impactSeismicMagnitude`、`seismicEnergyJ`

<!-- exports:end -->

<a id="physics-impact-ocean"></a>

### `@dajiaohuang/orbcraft/physics/impact-ocean`

撞入海洋的三部分，每个系数都可以改。

- **水层**（物理）。`waterLayerSpeedMs` 计算撞击体穿过深 H 的水层后的速度，v·exp(−3ρ_w C_D H / (2ρ_i L sin θ))，C_D = 0.877（Collins 等 2005）。不计烧蚀和变形。
- **海啸**（模型）。`impactTsunami` 用 Collins 等式 21 的水体形式求水中的瞬时坑。初始波高取坑深的一半，且不超过水深。传播到坑半径以外后按 (R_c/r)ⁿ 衰减，n = 1（Ward 与 Asphaug 2000）。到陆架边缘按 Green 定律增高，即 A ∝ h^(−1/4)，再按 2 倍爬高上岸。结果给出 `amplitudeAt` 和 `runupAt`（某距离处的深水波高和近岸爬高）、`reachM`（爬高降到给定值的距离，闭式解）、`arrivalS`（波前以 √(gH) 传播的到达时间）和 `maxRangeM`（πR）。Wünnemann 等 2010 发现撞击波更小、破碎更早，所以这里的波高是上限。
- **海洋吸热**（物理加模型份额）。`oceanVaporization` 按 c_p(100 °C − T₀) + L_v 计算蒸发多少海水，并与 Sleep 等 1989 的两个阈值比较：蒸发 200 m 透光层，以及蒸发整个海洋。进入海水和空气的热能份额默认 0.5。`steamRainoutS` 按失控温室极限约 282 W/m² 估算蒸汽大气降回地面的时间（Goldblatt 等 2013）。

模块不计海底地形、折射、对跖点聚焦和破碎。海是同一深度的平面。坑比水深大时，坑底到达海床。

`impactEffects` 的 `ocean: {depthM}` 选项会把这三部分接进效应链：撞击坑按落到海床的速度计算，冲击波、热辐射和地震按海面处的能量计算。1 km、20 km/s、45° 的石质撞击体（3 000 kg/m³）落入 3 682 m 深的海洋，穿过水层后落到海床的速度只剩 2.04 km/s。水中瞬时坑直径 18.1 km，深于海水，所以初始波高取水深的一半，1 841 m。近岸爬高 1 000 km 处约 69 m，6 910 km 处降到 10 m。这三个数与 Doomsday 0.49 的 `impactAftermath` 相差在 1 ulp 以内。

<!-- exports:start -->

<details><summary>展开 14 个导出名称</summary>

**运行时**

`PHOTIC_DEPTH_M`、`RUNAWAY_GREENHOUSE_LIMIT_WM2`、`SEAWATER_DENSITY_KG_M3`、`SEAWATER_VAPORIZATION_J_KG`、`impactTsunami`、`oceanVaporization`、`steamRainoutS`、`waterLayerSpeedMs`

**仅类型**

`ImpactTsunami`、`OceanHeating`、`OceanVaporization`、`SteamRainout`、`TsunamiImpact`、`WaterLayerImpact`

</details>

<!-- exports:end -->

<a id="physics-aerosols"></a>

### `@dajiaohuang/orbcraft/physics/aerosols`

撞击、火灾或火山喷发之后的平流层气溶胶。

- **光学厚度**。`aerosolOpticalDepth` 按 τ = k m / A 计算（物理），并按寿命 T 指数衰减。`IMPACT_AEROSOL_OPTICS` 给出质量消光系数和寿命（模型）：硫酸盐 2 500 m²/kg、1 年，以皮纳图博火山标定（McCormick 等 1995）；细尘 2 000 m²/kg、1.5 年（Senel 等 2023）；烟炱 5 000 m²/kg、4 年（Bond 与 Bergstrom 2006；Robock 等 2007）。
- **地面阳光**。`aerosolTransmission` 中，散射性气溶胶按 1/(1 + 0.15τ) 衰减，吸收性的烟炱按 e^(−τ) 衰减，地面阳光是三者的乘积。
- **气候强迫**。`aerosolForcingShare` 中，每种气溶胶只按效率 ε 扣除它挡掉的阳光：硫酸盐 ε = 0.8，尘和烟炱 0.4。
- **撞击来源**。`impactAerosolLoading` 给出：细尘为挖掘质量的 0.5%；硫来自撞击体（`IMPACTOR_SULFUR`）和蒸发的海水（`SEAWATER_SULFUR`）；烟炱为燃烧碳的 5%。尘和硫酸盐进入全球平流层的份额随 log₁₀ E 增长，10⁴ Mt 时为 0，10⁸ Mt 时为全部（`globalAerosolShare`，参照 Toon 等 1997）。
- `sootEquivalentKg` 给出单靠烟炱把地面阳光压到同样份额所需的质量，可以作为各种负荷的统一尺度。

τ = km/A 是物理，其余系数都是与 `./physics/energy-balance` 一起标定的模型，标定表见下一节。模块只有一个全球层，不分纬度和季节，不计凝并和化学。像希克苏鲁伯那样的蒸发岩靶区释放的硫没有计入。

<!-- exports:start -->

<details><summary>展开 15 个导出名称</summary>

**运行时**

`AEROSOL_BACKSCATTER`、`IMPACTOR_SULFUR`、`IMPACT_AEROSOL_OPTICS`、`SEAWATER_SULFUR`、`aerosolForcingShare`、`aerosolOpticalDepth`、`aerosolTransmission`、`globalAerosolShare`、`impactAerosolLoading`、`sootEquivalentKg`

**仅类型**

`AerosolKind`、`AerosolLoading`、`AerosolOptics`、`AerosolTransmission`、`ImpactAerosolSources`

</details>

<!-- exports:end -->

<a id="physics-energy-balance"></a>

### `@dajiaohuang/orbcraft/physics/energy-balance`

三箱全球能量平衡和碳脉冲的长期增温。

- **箱体**。陆地、海洋混合层和深海三个箱。出射长波用 Budyko 的 A + BT，B = 2.09 W/(m² K)（North 等 1981）。混合层与深海的交换系数为 γ = 0.7 W/(m² K)（Held 等 2010）。混合层比深海冷时发生翻转，γ 取 8。陆海之间的耦合为 4 W/(m² K)。
- **步进**。`boxClimate` 每箱用后向欧拉法，前两年每天一步，到三十年每十天一步，之后每季一步。返回逐步序列、最冷时刻和四个读数：`darkS`（地面阳光低于 1%）、`cropFailureS`（地面阳光低于 50%，或陆地降温 5 K 以上）、`clearSkyS`（阳光回到 90% 以上）、`recoveredS`（全球距平回到 1 K 以内）。读数阈值参照 Toon 等 1997 与 Xia 等 2022。
- **CO₂**。`co2AirborneFraction` 用 Joos 等 2013 的多模式脉冲响应，永久份额由硅酸盐风化在 10⁵ 年内移除（Archer 等 2009）。`co2WarmingK` 按 S log₂(1 + ΔC/C₀) 计算，S = 3 K（IPCC AR6），C₀ = 590 Gt C。

以下标定都取地球，海洋占 0.71，太阳常数 1361 W/m²。表中各行与 Doomsday 0.49 的 `runClimate` 在全部采样点上相差不到 7.1×10⁻¹⁵ K：

| 情景 | 本库最冷距平 | 文献 |
| --- | --- | --- |
| 皮纳图博，30 Tg 硫酸盐 | −0.33 K | 观测约 −0.3 到 −0.5 K |
| 150 Tg 烟炱 | 全球 −9.65 K，陆地 −16.8 K | Robock 等 2007：−7 到 −10 K |
| 15 000 Tg 烟炱 | 陆地 −26.8 K，海洋 −13.1 K，黑暗 13.8 年 | Bardeen 等 2017：−28 K 与 −11 K |
| 2 000 Gt 细尘 | −15.6 K | Senel 等 2023：约 −15 K |
| 100 Gt 硫 | −29.8 K | Brugger 等 2017：约 −26 K |

Budyko 定律、热容和 CO₂ 响应是物理拟合，箱体布局、翻转和耦合是模型。模块不计季节、纬度、海冰和云反馈，只适合看量级和时间尺度。

<!-- exports:start -->

<details><summary>展开 14 个导出名称</summary>

**运行时**

`BOX_CLIMATE_DEFAULTS`、`BOX_CLIMATE_READINGS`、`CO2_IMPULSE_RESPONSE`、`boxClimate`、`co2AirborneFraction`、`co2Response`、`co2WarmingK`

**仅类型**

`BoxClimate`、`BoxClimateInput`、`BoxClimateParameters`、`BoxClimatePoint`、`BoxClimateReadings`、`Co2Options`、`Co2Response`

</details>

<!-- exports:end -->

<a id="simulation-impact-climate"></a>

### `@dajiaohuang/orbcraft/simulation/impact-climate`

把平流层气溶胶负荷和碳脉冲接到三箱能量平衡上（`impactClimate`）。输入是 `world: {radiusM, insolationWm2, oceanShare}`、`aerosols`（可直接用 `impactAerosolLoading` 的结果）和 `carbonKg`。返回 `boxClimate` 的全部结果，另加 `darkest`（地面阳光的最低份额）和 `co2`（只算碳脉冲时，1 年到 10⁶ 年的增温）。默认运行 1 000 年（`years`）。本模块不新增物理。对同样的输入，它与 Doomsday 0.49 的 `runClimate` 逐样本一致，上表就是它的测试。没有空气或海洋的世界不在适用范围内。

```ts
const loading = impactAerosolLoading({energyJ, excavatedKg, impactorMassKg, impactorSulfur: IMPACTOR_SULFUR.stony, seawaterVaporKg, burnedCarbonKg, globalFires: true})
const climate = impactClimate({world: {radiusM: 6.371e6, insolationWm2: 1361, oceanShare: 0.71}, aerosols: loading, carbonKg})
console.log(climate.coolest.land, climate.darkS, climate.co2)
```

<!-- exports:start -->

**运行时**

`impactClimate`

**仅类型**

`ImpactClimate`、`ImpactClimateInput`、`ImpactClimateWorld`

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
