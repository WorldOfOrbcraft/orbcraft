# 天体目录、轨道碰撞与地表扰动（next）

[全库手册](../README.md) · [世界包与编辑历史](world.md) · [行星圆盘](gpu.md#gpu-planet-discs)

按天体编号找物理量和来源，用 `./solar/catalog`。演示轨道时单独定义初始状态、单位和碰撞规则。相机、音效和地表笔画都属于表现层，不能从它们反推撞击能量或灾害范围。

## 用同一个编号取火星的资料与表面

```ts
import {solarBody, solarState} from '@dajiaohuang/orbcraft/solar/catalog'

const mars = solarBody(499)
const state = solarState(499)
console.log(mars?.id, mars?.radiusM, mars?.provenance.radiusM, state?.epochJd, state?.basis)
```

目录离线可查。记录中缺少的物理量为 `null`，查不到天体或状态时返回 `undefined`。`provenance` 区分来源值与推导值。几何状态是相对太阳系质心的 J2000/ICRF 快照，历元为 JD 2461041.5 TDB，位置用千米，速度用千米每秒。先检查 `basis` 是否为系统质心，再决定是否能将状态用于某颗天体。见[来源与缺值](../solar-catalog.md)和[小天体编号](../sbdb-identity.md)。

彩色贴图和高程需要另行托管[表面数据包](../../public/packs/solar/surfaces/README.md)。以下例子假定宿主在 `/packs/solar/surfaces/` 提供清单及其相对路径下的文件。

```ts
import {createSolarSurfaces, surfaceElevationGrid} from '@dajiaohuang/orbcraft/solar/surface'

const baseUrl = '/packs/solar/surfaces/'
const response = await fetch(baseUrl + 'manifest.json')
if (!response.ok) throw new Error(String(response.status))
const surfaces = createSolarSurfaces(await response.json(), {baseUrl})
try {
  console.log(surfaces.colorLevel(499, 1024, 4096)?.file)
  const dem = await surfaces.elevation(499, 1024)
  if (dem) console.log(dem.datum, dem.samples.length, surfaceElevationGrid(dem).width)
} finally {
  surfaces.dispose()
}
```

`colorLevel` 只选层。示例包为火星选出 `mars/2048.webp`。实际读图用 `await surfaces.image(499, 1024, signal, 4096)`，1024 是期望宽度，4096 是硬上限。图像可交给 [Three 表面](scene.md#surface-image)。原生高程样本按像元中心排列，北行在前，单位米，`-32768` 为缺测。测量用原始 `samples` 和该层的 `datum`，展示用 `surfaceElevationGrid` 生成带接缝列的节点网格。保持缓存中的样本只读。

## 复现一次正面反弹

用自定单位关闭引力。两球初始表面相距 2，每秒接近 4，在第 0.5 秒接触。直接在 Node 中可以检验接触时间、取景和声音方案，示例不会播放声音。

```ts
import {advanceCollisions} from '@dajiaohuang/orbcraft/simulation/collisions'
import {orbitalBarycentre} from '@dajiaohuang/orbcraft/simulation/orbitalTools'
import {impactCamera} from '@dajiaohuang/orbcraft/simulation/impact-camera'
import {impactResponse} from '@dajiaohuang/orbcraft/simulation/impact-motion'
import {createImpactOverlay} from '@dajiaohuang/orbcraft/simulation/impact-overlay'
import {planImpact} from '@dajiaohuang/orbcraft/simulation/impact-sound'

const bodies = [
  {id: 1, mass: 1, radius: 1, x: -2, y: 0, vx: 2, vy: 0},
  {id: 2, mass: 1, radius: 1, x:  2, y: 0, vx: -2, vy: 0},
]
const step = advanceCollisions(bodies, 1, {gravity: 0, captureContact: true})
const overlay = createImpactOverlay()
for (const hit of step.impacts) {
  if (!hit.incoming) continue
  const [a, b] = hit.incoming
  const camera = impactCamera({a, b, angle: 'close', width: 800, height: 450})
  const response = impactResponse(hit, 4, 24)
  const sound = planImpact({...response, kind: hit.kind, seed: 7, pan: 0, materialA: 'ice', materialB: 'rock'})
  overlay.add({...hit, ...response, vx: a.vx - b.vx, vy: a.vy - b.vy,
    radius: 1, seed: 7, colorA: '#83cefe', colorB: '#cd986b'})
  console.log(hit.kind, hit.time, camera.project(hit), sound.layers.length, overlay.active)
}
console.log(orbitalBarycentre(step.bodies).x)
```

应看到 `bounce`、接触时间 `0.5`，接触点投影在 `(400, 225)`，叠加层已激活，质心的 x 坐标仍为 0。`impactResponse` 最后两个参数是参考速度和用于表现强度的较小球视半径（CSS 像素）。`overlay.add` 的半径用场景长度单位。

- **继续计算**时沿用 `step.bodies`，并把 `step.nextId` 传给下一步的 `firstFragmentId`。碎裂时碎片单列在 `hit.fragments`，宿主决定哪些加入下一步。任何天体提供 `z` 或 `vz` 都会启用三维计算。见[碰撞规则](../collisions.md)与[空间轨道](../spatial-orbits.md)。
- **批量放置**时先用 `checkPattern({kind: 'ring', members, origin: [0, 0]})`，每个成员给出正的 `radius` 和 `mass`。核对 `layout.notes`、`conflicts.overlaps` 与 `conflicts.blocked`。用 `fitPatternSize` 尝试扩大间距后仍需检查 `resolved`。见[批量轨道预测](../orbital-batch.md)。
- **叠加动画**需要支持暂停、慢放和回看时，记录碰撞的模拟时刻，按 [drawAt](../impact-overlay.md) 传入当前模拟时间。独立播放也可传经过的秒数给 `overlay.draw(ctx, dt, view, reduced)`。需要镜头回弹时单独推进 `createImpactMotion()` 返回的时钟，只给场景施加变换。碎片可由 `createImpactRockPainter()` 按编号、种子与材质绘制。详见[撞击效果](../impact-overlay.md)与[碎片外观](../impact-rock.md)。
- **发声**前用 `impactSoundSupported(context)` 检查宿主提供的音频上下文。实时播放用 `createImpactSound(context)`，离场时调用 `dispose()`。离线渲染与测量见[撞击声音](../impact-sound.md)。

## 让手势改变地表

```ts
import {createAdvectedForces, type ForceGestureEvent} from '@dajiaohuang/orbcraft/simulation/forces'

const event: ForceGestureEvent = {kind: 'uplift', lon: 12, lat: 41, radiusDeg: 8, strength: 1}
const field = createAdvectedForces({width: 256, height: 128, radiusM: 6_371_008.8})
if (field.apply(event)) field.step(1 / 60)
console.log(field.sample(12, 41)?.heightDelta)
```

合成网格中心的抬升量为正。将[导航](interaction.md#view-navigation)发出的手势施加一次，随后按帧推进。用 `heightDelta` 叠加原始高程，按 `water` 判断干湿，按[回溯位移](../surface-transport.md)采样云层。撤销可用检查点，清除用 `field.reset()`。地表扰动直接生效，地球站与游戏都不画手势轨迹。只有独立示意动画才使用 `force-overlay`。早期预览包中的 `impactDelay`、`createForceTrails`、`TrailStyle` 已移到这个入口。

远景用[轨道工具](#simulation-orbitalTools)计算每个目标的速度变化。地表和轨道的时间与长度单位不同，参数见[手势识别](../force-gesture.md)和[行星力](../planet-forces.md)。地表模型使用分过程时间缩放，适合交互实验。

<a id="solar-epochs-usage"></a>

## 任意日期的天体状态（0.50）

`solarState` 只有 2026-01-01 TDB 一个历元。`./solar/epochs` 给 659 个有状态的天体各存一组整日历元，覆盖 2020-05-23 到 2031-08-10（原点前后各 2048 天），
历元之间插值。数据由 `tools/solar/epochs.ts` 从 Solar 仓库已有的 685 个 SPK 内核生成，不下载新数据，原点历元与 `solarState` 一致（相对差在 1e-11 以内）。

```ts
import {solarRelativeStateAt, solarStateAt, solarEpochCoverage} from '@dajiaohuang/orbcraft/solar/epochs'
import {osculatingElements} from '@dajiaohuang/orbcraft/solar/elements'
import {solarOrbitGm} from '@dajiaohuang/orbcraft/solar/systems'

const jd = 2461041.5 + 180 // 2026-06-30 TDB
const mars = solarStateAt('mars', jd)! // 太阳系质心 J2000，km 与 km/s
const moon = solarRelativeStateAt('moon', jd)! // 相对地球
const mu = solarOrbitGm('moon')!.gmM3S2 / 1e9 // m³/s² 换成 km³/s²
const elements = osculatingElements({position: moon.positionKm, velocity: moon.velocityKmS}, mu, jd * 86400)
console.log(mars.basis, moon.measuredRelativeError, elements.eccentricity, solarEpochCoverage('moon')!.lastJd)
```

每个天体按精度选两种插值之一：`elements` 对两端的密切根数线性插值（平经度按平均运动展开整圈），`hermite` 用两端位置、速度和二体加速度做五次 Hermite。
历元间隔逐段二分，直到五个非二进分点处的相对误差不超过父体距离的 1e-3，或不超过该天体 2 天间隔误差下限的三倍，每个天体最多 1024 段。
冥王星的小卫星围绕“冥王星 + w·卡戎”插值。结果的 `measuredErrorKm` 与 `measuredRelativeError` 是 64 个黄金分割错位历元上测得的最大误差，不是严格上界。
超出覆盖范围时返回 `undefined`，传 `{extrapolate: true}` 才做二体外推，结果标为 `basis: 'extrapolated'`。

与固定密切椭圆外推相比（相对父体距离，中位数 / 90 分位）：卫星 472 个，+365 天 4.34% / 61.8% 降到 0.0265% / 0.0983%；
行星 8 个，+1825 天 0.0422% / 3.92% 降到 0.000128% / 0.0609%。小行星在一个月内用二体外推更准（0.00007% 对 0.0025%），一年后两者相当，五年后历元表明显更好。
土星、木星的内卫星受内核采样限制，最大相对误差约 1–2%。

`./solar/systems` 给轨道用的 μ。Eris、Salacia、1998 WW31、2001 QW322、Kagara、1999 OJ4、2003 UN284 的 gm_de440 只给整个系统的 GM（系统质心键），
星表的 `gmM3S2` 保持为空，`solarOrbitGm` 对它们的卫星给出 `basis: 'system'` 的 μ = G(m_主 + m_卫)。Patroclus 的卫星 Menoetius 没有系统 GM 也没有状态，仍是缺口。

## 导入参考

以下名称对应开发分支构建。大小写属于路径的一部分，尤其是 `orbitalTools` 与 `orbitalPatterns`。

<a id="solar-catalog"></a>

### `@dajiaohuang/orbcraft/solar/catalog`

按包内编号或 NAIF 编号查询天体。用 `solarCatalogSources.stateGaps` 查缺失状态的原因。

`solarBody(idOrNaif: string | number): SolarBody | undefined`

**运行时**

`SOLAR_G`、`solarBodies`、`solarBody`、`solarCatalogSources`、`solarState`

**仅类型**

`SolarBody`、`SolarField`、`SolarKind`、`SolarSourceId`、`SolarState`、`SolarValueSource`

<a id="solar-surface"></a>

### `@dajiaohuang/orbcraft/solar/surface`

按清单读取整球贴图、独立云层、水面覆盖和高程，按字节数和摘要核验。`waterMask` 按宽度精确匹配。可选的[极区修正](../earth-water-display.md)只作用于显示。`earthForceWaters` 为经过核对的地形网格提供[通海分量和湖面](../earth-waters.md)。`saturnRingProfile` 使用卡西尼影像的径向色样，光学厚度只用于显示。

`createSolarSurfaces(manifest: {version: number; bodies: readonly SolarSurface[]}, options: SolarSurfaceOptions)`

<!-- exports:start -->

<details><summary>展开 13 个导出名称</summary>

**运行时**

`createSolarSurfaces`、`earthForceWaters`、`readSolarWaterMask`、`saturnRingProfile`、`saturnRingSource`、`surfaceElevationGrid`

**仅类型**

`RingProfile`、`SolarElevation`、`SolarSurface`、`SolarSurfaceOptions`、`SolarWaterMask`、`SolarWaterReadOptions`、`SurfaceLayerInfo`

</details>

<!-- exports:end -->

<a id="solar-elements"></a>

### `@dajiaohuang/orbcraft/solar/elements`

状态向量与密切根数互换，按 NAIF OSCELT 和 CONICS 的约定处理圆轨道、赤道轨道、抛物线和双曲线。长度与时间单位由 `mu` 决定。

`osculatingElements(state: StateVector, mu: number, epoch?: number): OsculatingElements`

<!-- exports:start -->

**运行时**

`meanFromTrue`、`osculatingElements`、`propagateKepler`、`stateFromElements`、`stateOnConic`、`trueFromMean`

**仅类型**

`OsculatingElements`、`StateVector`、`Vector3Tuple`

<!-- exports:end -->

<a id="solar-systems"></a>

### `@dajiaohuang/orbcraft/solar/systems`

系统 GM 与轨道 μ。系统值不会写回主天体的 `gmM3S2`。

`solarOrbitGm(idOrNaif: string | number): SolarOrbitGm | undefined`

<!-- exports:start -->

**运行时**

`solarOrbitGm`、`solarSystemGm`

**仅类型**

`SolarOrbitGm`、`SolarOrbitGmBasis`、`SolarSystemGm`

<!-- exports:end -->

<a id="solar-epochs"></a>

### `@dajiaohuang/orbcraft/solar/epochs`

2020–2031 的多历元星表状态与插值，见[任意日期的天体状态](#solar-epochs-usage)。数据约 1.2 MB（brotli），只在导入这个入口时加载。

`solarStateAt(idOrNaif: string | number, jd: number, options?: SolarStateAtOptions): SolarEpochState | undefined`

<!-- exports:start -->

<details><summary>展开 13 个导出名称</summary>

**运行时**

`epochRelativeFromRows`、`epochStateFromRows`、`epochStatesFromRows`、`solarEpochCoverage`、`solarEpochSources`、`solarEpochStates`、`solarRelativeStateAt`、`solarStateAt`

**仅类型**

`EpochTable`、`SolarEpochBasis`、`SolarEpochCoverage`、`SolarEpochState`、`SolarStateAtOptions`

</details>

<!-- exports:end -->

<a id="simulation-orbitalTools"></a>

### `@dajiaohuang/orbcraft/simulation/orbitalTools`

选择坐标系、单位和时间步长。`orbitalStepLimit` 依据局部接近与轨道时间估计步长，不能保证长期误差。按笔画选取或布置天体时参见[手势路径](../gesture-path.md)。

`orbitalUnits(metres: number, seconds: number, kilograms: number)`

<!-- exports:start -->

<details><summary>展开 53 个导出名称</summary>

**运行时**

`applyImpulses`、`brakeImpulse`、`circularPairVelocity`、`combineImpulses`、`distributedImpulse`、`dominantAttractor`、`dragImpulse`、`gesturePath`、`gesturePathLimits`、`orbitalBarycentre`

`orbitalFieldLimits`、`orbitalFieldVelocity`、`orbitalFrame`、`orbitalStepBudget`、`orbitalStepLimit`、`orbitalStepLimitReference`、`orbitalUnits`、`pairVelocityImpulse`、`pointMassImpulse`、`rankineVortex`

`shellCapFraction`、`shellImpulse`、`smoothWindow`、`spatialCircularLaunch`、`sweepImpulse`、`tetherImpulse`、`validOrbitalField`、`vortexImpulse`

**仅类型**

`BrakeImpulseOptions`、`CircularPairOptions`、`DistributedImpulseOptions`、`DragImpulseOptions`、`GestureAnalysis`、`GestureSample`、`GestureShape`、`ImpulseBody`、`ImpulseFlow`、`ImpulseOutcome`

`ImpulsePlanarOption`、`ImpulseVector`、`MassState`、`OrbitalField`、`OrbitalFieldKind`、`OrbitalPosition`、`OrbitalVector`、`PointMassImpulseOptions`、`ShellImpulseOptions`、`StepLimitOptions`

`SweepImpulseOptions`、`TetherImpulseOptions`、`VelocityChange`、`VortexFlowOptions`、`VortexImpulseOptions`

</details>

<!-- exports:end -->

<a id="simulation-orbitalPatterns"></a>

### `@dajiaohuang/orbcraft/simulation/orbitalPatterns`

按成员顺序生成初始位置和速度。已有主星若可能与新成员重叠，应加入 `obstacles` 参与检查。

`layoutPattern(spec: PatternSpec): PatternLayout`

<details><summary>展开 23 个导出名称</summary>

**运行时**

`checkPattern`、`fitPatternSize`、`layoutPattern`、`MAX_PATTERN_MEMBERS`、`PATTERN_KINDS`、`patternConflicts`、`patternOrbits`、`patternParameters`、`patternRandom`

**仅类型**

`PatternCheck`、`PatternConflicts`、`PatternFit`、`PatternGuide`、`PatternKind`、`PatternLayout`、`PatternMember`、`PatternNote`、`PatternNoteCode`、`PatternObstacle`

`PatternParameter`、`PatternPlacement`、`PatternPrimary`、`PatternSpec`

</details>

<a id="simulation-collisions"></a>

### `@dajiaohuang/orbcraft/simulation/collisions`

推进一段时间并收集接触事件。需要多条预测线时用 `predictTrajectories` 共用一次推进。

`advanceCollisions(bodies: readonly OrbitalBody[], dt: number, options?: CollisionOptions): CollisionStep`

每个子步开始时找出实体对的接触。0.35 起，32 个实体以上按扫掠盒沿 x 扫描，只计算盒子相交的对；分离重叠的对时先比距离平方。结果与逐对计算逐位相同，512 个实体的 600 步预测约快 5 倍（平面）和 3.8 倍（三维）。

0.38 起，分离重叠的对之前先沿 x 扫描一遍，没有一对会移动时整遍跳过（接触已在漂移中解出，这是常态）。扫描顺序沿用上一步的结果，用插入排序更新。平面逐对引力的累加放进局部变量。三处都与 0.37 逐位相同。512 个实体的 600 步预测在平面上从 195 ms 降到 114 ms，三维从 373 ms 降到 265 ms（`tools/perf/gravity-0380.ts`）。

0.39 起，默认路径剩下的两处逐对计算改为按格查找，结果仍与 0.38 逐位相同（`tools/perf/collisions-0390.ts` 对照 0.38 源码）：

- `run` 的步长限制（`limit: 'all'` 或 `'solid'`）。结果是各对两项限制的最小值，取最小值与顺序无关，只要不漏掉能把它压低的对。比平均质量重 8 倍以上的天体（行星系里的恒星）与所有天体逐一比较。其余天体之间，一对能压低步长 dt 的条件是 d³ < (dt / 0.04)² · 2 G m_L 或 d < 2 V dt / 0.35，其中 m_L 是其余天体的最大质量，V 是速度到速度包围盒中心的最大距离。按这个半径的 1.001 倍分格，每个天体只看相邻的格。
- 分离重叠的对。每一遍仍按 (i, j) 的槽位顺序推开，后面的对看到前面推过的位置。格宽至少 2 r_max 加舍入余量，天体被推出所在格时立即挪进新格。i 换格后，j 之后的对从新格重新取。不在相邻格里的对相距超过 r_i + r_j，逐对循环本来也不会动它们。
- 256 个实体起使用格（三维分离从 512 个起），更少时逐对循环一样快。数值非有限或量级溢出时回到逐对循环。
- 2048 个实体的 `run`（1 s，每子步都限步长）在平面上从 2.8 s 降到 0.70 s，三维从 3.1 s 降到 0.93 s。拥挤的 8192 个实体做一次分离，平面从 270 ms 降到 10.6 ms，三维从 173 ms 降到 15.9 ms。

引力默认仍逐对计算（`activeGravity: 'pairs'`），开销随实体数平方增长。实体多时可以改用 `activeGravity: {tree: θ}`，实体之间的力取自 Barnes–Hut 八叉树，平面世界视作 z = 0。遍历按格对进行（Appel 1985；Dehnen 2000）：

- 两个格互相满足 `passiveGravity: {tree}` 的开格条件时，各自的天体用对方的质心作点质量。
- 否则拆开边长较大的格。两片叶子（最多 16 个天体）之间逐对精确计算，每对只算一次。
- `{tree: 0}` 打开所有格，与逐对求和只差舍入。
- 在 `passiveGravity: 'full'` 下树包含全部活着的天体；其他模式下树只含实体，实体与被动体之间仍精确计算，被动体之间按 `passiveGravity`。

误差界（舍入之前）：一个被接受的格对一个天体造成的加速度误差不超过

  3 G B₂ / ((d − b_max)² + ε²)²

B₂ = Σ mₖ|sₖ|² 是格内质量对质心的二阶矩，b_max 是格内最远天体到质心的距离，d 是天体到质心的距离，ε 是 `softening`。一个天体的误差不超过它被接受的各格之和。推导：围绕质心展开时一阶项为零，误差是二阶泰勒余项。Plummer 势 1/√(|u|² + ε²) 是 R⁴ 中的 1/|X|，由勒让德生成函数，其三阶方向导数不超过 6/|X|⁴，对称三线性形式的范数等于单个单位向量上的最大值（Banach 1938）。ε = 0 且 b ≪ d 时界的首项是 Salmon 与 Warren（1994）的四极项 3GMb²/d⁴。

`collisionAccelerations(bodies, options)` 返回一次 `advanceCollisions` 在步首使用的加速度，带树时还有每个天体的界 `bound`。在 `gravity-0380` 的场景中，实测误差最多到界的 0.64 倍。力是单侧的，动量每单位时间的漂移不超过 Σ mᵢ boundᵢ。

```ts
const options = {gravity, softening, activeGravity: {tree: 0.7}}
const path = predictTrajectory(bodies, id, dt, 600, options)
const {ax, ay, bound} = collisionAccelerations(bodies, options) // |a − a_exact| ≤ bound，另加舍入
```

树的收益取决于实体数（600 步预测，与本版逐对求和相比）：128 个时树慢约 20%。512 个时，平面 θ = 0.5 / 0.7 / 1 快 1.09 / 1.24 / 1.40 倍，三维只有 θ = 0.7 / 1 才快（1.09 / 1.32 倍）。2048 个时平面快 2.8 / 3.7 / 4.4 倍，三维快 1.6 / 2.0 / 2.8 倍。同一场景的力的相对误差中位数在 θ = 0.5 时约 10⁻³。力几乎抵消的天体相对误差可以大得多，所以要看 `bound`，不要只看相对误差。

0.39 起可选 `activeGravity: {tree: θ, symmetric: true}`，让动量守恒。被接受的格对 A、B 取 R = c_B − c_A。A 中各天体受 B 的单极子场在 c_A 处的一阶展开 G M_B (g(R) − J(R) s)，其中 s = x − c_A，J = dg/dR。B 受 A 的场也这样展开，方向取 −R。因为 Σ mₐ sₐ = 0，A 合起来受 G M_A M_B g(R)，B 受的恰好相反。所以每个被接受的格对都和精确的对一样守恒动量，只剩舍入误差（Dehnen 2000、2002，即 falcON 的一阶相互作用）。展开先按格累加，遍历结束后沿树向下传一次，传给子格时平移到子格质心（线性场的平移是精确的），所以一个格对的代价与格内天体数无关。

误差界多了展开的余项：A 中天体到 c_A 不超过 b_A，单极子场沿 s 的二阶导数就是 ψ 的三阶导数，不超过 6/|X|⁴。于是每个被接受的格对贡献

  3 G (B₂,B / ((|R| − b_A − b_B)² + ε²)² + M_B b_A² / ((|R| − b_A)² + ε²)²)

开格条件保证两个分母里的间隔都为正。`bound` 返回这些项之和。`{tree: θ}` 不加 `symmetric` 时，力与 0.38 逐位相同。

| 场景（`collisions-0390`） | θ | 单侧：动量漂移 | 对称：动量漂移 | 单侧：误差中位数 | 对称：误差中位数 | 单侧：预测 ms | 对称：预测 ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 平面 512 | 0.5 | 1.7×10⁻⁷ | 1.5×10⁻¹⁶ | 7.2×10⁻⁴ | 1.4×10⁻³ | 198 | 184 |
| 平面 512 | 1 | 2.5×10⁻⁶ | 5.5×10⁻¹⁷ | 2.4×10⁻³ | 5.7×10⁻³ | 144 | 129 |
| 平面 2048 | 0.5 | 2.1×10⁻⁷ | 5.2×10⁻¹⁷ | 1.7×10⁻³ | 3.6×10⁻³ | 294 | 250 |
| 平面 2048 | 1 | 1.1×10⁻⁶ | 6.1×10⁻¹⁷ | 5.4×10⁻³ | 1.1×10⁻² | 190 | 156 |
| 三维 512 | 0.5 | 8.1×10⁻⁷ | 5.5×10⁻¹⁷ | 1.1×10⁻³ | 2.6×10⁻³ | 279 | 271 |
| 三维 512 | 1 | 4.4×10⁻⁶ | 8.3×10⁻¹⁷ | 6.2×10⁻³ | 1.3×10⁻² | 205 | 172 |
| 三维 2048 | 0.5 | 5.3×10⁻⁸ | 1.0×10⁻¹⁶ | 1.7×10⁻³ | 5.8×10⁻³ | 652 | 523 |
| 三维 2048 | 1 | 5.3×10⁻⁷ | 6.2×10⁻¹⁷ | 7.5×10⁻³ | 2.0×10⁻² | 357 | 284 |

动量漂移是 2 s（240 个子步，反弹守恒动量）后总动量的变化，除以 Σ m|v₀|；逐对求和在这些场景里为 6×10⁻¹⁷ 到 8×10⁻¹⁷。误差中位数是步首的力相对逐对求和的相对误差。预测是 600 步（2048 个时 150 步）的热态中位数，逐对求和在这四个场景分别是 215、838、271 和 1046 ms。所有行的实测误差最多到界的 0.48 倍。

对称模式的代价是精度：误差中位数是单侧的 2 到 3.4 倍，最大相对误差也更大（平面 2048、θ = 1 时为 1.17，单侧为 0.52），因为 A 中天体用的是 c_A 处的一阶展开，而不是各自位置上的精确单极子力。需要守恒动量的长时间积分用对称模式，需要单步力更准时用单侧模式或调小 θ。

`createCollisionStepper` 在两次推进之间保留世界，`run(seconds, options)` 按子步推进整段时间。`watch` 监视成对天体的距离，默认在第一个结束于阈值内的子步后停下。一直待在阈值内的天体（例如洛希极限内的卫星）用 `watch.inside`：每个子步结束后把阈值内的所有对和子步长度交给回调，回调返回 `true` 才停，宿主可以在回调里逐子步累计潮汐损伤。`call: 'every'` 让回调在每个子步都被调用。把一段时间切成多次运行时，把上一次的 `clock` 作为下一次的 `from`，各次运行共用一个时钟，子步与每次只推进一个子步逐位相同。

带 `passiveGravity: {every: K}` 时，`align` 让运行结束在周期边界上。0.36 起，被 `align` 切短的子步若让时钟舍入到 `seconds`，周期在这一步闭合。此前周期会留下最多 K − 1 份、每份约为区间 10⁻¹⁷ 的相位，由下一次运行的第一个子步闭合，周期边界因此比帧边界晚一个子步。

步进器保留的碎片可能再被击碎。`minFragmentMass` 规定一次击碎能产生的最轻碎块，击碎会产生更轻的碎块时，这次接触不击碎：设了 `merge` 或由定标律决定时合并，否则反弹，事件带 `fragmentFloor`。带碎裂的 N 体程序都用最小碎块质量限制天体数（Chambers 2013, Icarus 224:43）。默认值 `'lineage'` 只检查有碎片参与的接触。碎片的下限是它所在那一支的第一次击碎（双方都不是碎片）中最轻碎块的质量，接触不能产生比两者中较大下限更轻的碎块。不是碎片的天体之间的接触从不检查，所以碎片不再被击碎的场景与 0.35 逐位相同。`advanceCollisions` 和轨迹预测不保留碎片，结果也不变。给定数值时，下限适用于所有击碎；`0` 关闭下限，恢复 0.35 的行为。存档保存 `stepper.floor(id)`，读档时通过 `sync(bodies, {floors})` 交回。

```ts
const stepper = createCollisionStepper(bodies, {gravity, merge: true}) // minFragmentMass: 'lineage'
const run = stepper.run(2, {dt: 1 / 120})
const held = run.impacts.filter(e => e.fragmentFloor !== undefined)
const save = {bodies: stepper.bodies(), floors: Object.fromEntries(stepper.order().map(id => [id, stepper.floor(id)!]))}
```

```ts
const damage = new Map<number, number>()
const run = stepper.run(seconds, {dt, from: clock, watch: {ids: moons, distance: rocheLimit, reuse: true,
  inside: (pairs, dt) => {
    for (const p of pairs) damage.set(p.a, (damage.get(p.a) ?? 0) + rate(p) * dt)
    return [...damage.values()].some(v => v >= 1)
  }}})
clock = run.stopped === 'done' ? seconds : run.clock!
```

**成坑区（0.50，可选）。** 按 Leinhardt 与 Stewart 2012 的定标律，小撞击体落在部分吸积区，最大残余几乎是全部质量。例如 1 km 天体以 20 km/s 撞地球，Q_R / Q′*_RD ≈ 10⁻⁹，`disruptionOutcome` 返回 `partial`，`largestFraction` 为 1 − 5×10⁻¹⁰。这个结果符合定标律，但单看 `partial` 看不出这只是一个普通的坑。

传 `cratering: true`（或者直接给一个比值）后，若结果是 `partial` 或 `erosion`，而瞬时坑直径不超过目标半径的 `craterRatio`（默认 0.1），就改报 `'cratering'`。质量和份额不变。`largestFraction` 高于还是低于 M_t/M_tot，仍然说明净吸积还是净损失。

坑径用 Collins 等 2005 式 21 的重力区拟合（岩石靶），密度取两个天体的整体密度，g = G M_t / R_t²。式中各指数在长度上相加为 1，在时间上相加为 0，所以在调用方的单位下同样成立。0.1 是 `./physics/crater` 数据的边界（不计目标曲率），超过它就算行星尺度的撞击。不传这个选项时，结果与 0.49 逐字段相同，也不带 `craterRatio`。

```ts
// 1 km 石质天体以 20 km/s、45° 撞地球：瞬时坑约 8.7 km，{regime: 'cratering', craterRatio: 1.37e-3, …}
disruptionOutcome(G, earthMass, earthRadius, mass, 500, 20000, 20000 * Math.SQRT1_2, {cratering: true})
```

<!-- exports:start -->

<details><summary>展开 33 个导出名称</summary>

**运行时**

`advanceCollisions`、`circularLaunch`、`collisionAccelerations`、`createCollisionStepper`、`debrisShares`、`disruptionOutcome`、`largestRemnantFraction`、`orbitalField`、`orbitalField3`、`predictTrajectories`

`predictTrajectory`

**仅类型**

`CollisionAccelerations`、`CollisionBodyPatch`、`CollisionCycle`、`CollisionOptions`、`CollisionRun`、`CollisionRunEvent`、`CollisionRunOptions`、`CollisionStep`、`CollisionStepper`、`CollisionStepperOptions`

`CollisionSyncOptions`、`CollisionWatch`、`CollisionWatchHit`、`DisruptionOptions`、`DisruptionOutcome`、`DisruptionRegime`、`OrbitalBody`、`OrbitalImpact`、`OrbitalImpactKind`、`PassiveGravityRange`

`PassiveMergeRules`、`TrajectoryPrediction`

</details>

<!-- exports:end -->

<a id="simulation-impact-camera"></a>

### `@dajiaohuang/orbcraft/simulation/impact-camera`

给接触前的两球取景。`angle` 可选 `close`、`surface`、`chase`。投影结果可能为 `undefined`，绘制前先检查。

`impactCamera(options: ImpactShot): OrbitalCamera`

**运行时**

`impactCamera`、`orbitalCamera`

**仅类型**

`ImpactAngle`、`ImpactShot`、`OrbitalCamera`、`PerspectiveSetup`、`ShotSphere`、`SphereLens`

<a id="simulation-impact-motion"></a>

### `@dajiaohuang/orbcraft/simulation/impact-motion`

`createImpactMotion` 推进镜头后坐与曝光。破壳和碎块跟随模拟时间，调用 `debris.sync(time)` 即可重绘暂停帧。`impactOrigins` 根据质量和接触位置估计碎块的来源。详见[时钟与归属](../impact-motion.md)。

`impactResponse(hit: Pick<OrbitalImpact, 'kind' | 'speed' | 'normalSpeed'>, referenceSpeed: number, radius: number)`

<!-- exports:start -->

<details><summary>展开 28 个导出名称</summary>

**运行时**

`DRAPER_POINT_K`、`FRACTURE_FRONT`、`createImpactDebris`、`createImpactMotion`、`drawImpactEmbers`、`drawImpactLight`、`fractureLife`、`fragmentSeparation`、`impactDrift`、`impactOrigins`

`impactResponse`、`impactTiming`

**仅类型**

`DebrisCooling`、`DebrisCoolingCurve`、`DebrisCoolingModel`、`DebrisFireball`、`DebrisTrack`、`FireballOptions`、`FracturePose`、`FragmentOrigin`、`HotFragment`、`ImpactCamera`

`ImpactDebrisOptions`、`ImpactImpulse`、`ImpactOrigins`、`OriginFragment`、`OriginParent`、`TearOptions`

</details>

<!-- exports:end -->

<a id="simulation-impact-overlay"></a>

### `@dajiaohuang/orbcraft/simulation/impact-overlay`

收集世界坐标中的接触事件，绘制高光和粒子。`drawAt` 按模拟时刻重放，可传入[遮挡场景](../impact-visibility.md)裁切后方碎屑。切换场景时用 `clear()` 清空。

`createImpactOverlay(options?: ImpactOverlayOptions): ImpactOverlay`

<!-- exports:start -->

**运行时**

`IMPACT_LIMITS`、`createImpactOverlay`、`materialKind`

**仅类型**

`ImpactDepth`、`ImpactOverlay`、`ImpactOverlayOptions`、`ImpactOverlayStats`、`ImpactTiming`、`ImpactView`、`ImpactVisual`、`MaterialKind`

<!-- exports:end -->

<a id="simulation-impact-rock"></a>

### `@dajiaohuang/orbcraft/simulation/impact-rock`

复用一个 Canvas 碎片绘制器。`draw(ctx, body, x, y, r, pose)` 的 `pose.angle` 用弧度，`pose.heat` 取 0 到 1。切换场景后可用 `clear()` 释放缓存。

0.44 起碎片场内核（impact_rock.rs，约 26 kB gzip）放在单独的分块里按需加载。加载完成前，各次烘焙走 TypeScript，结果逐位相同。第一次大尺寸烘焙会开始加载。若想第一个近景就用内核，先 `await loadImpactRockKernel()` 一次。`impactRockKernelLoaded()` 报告分块是否已加载。加载前 `impactRockKernelStats()` 返回全零。0.45 起传 `{compile: true}` 会同时异步编译，也可以用 `preloadKernels` 在空闲时预热，见[空闲时预热按需内核](gpu.md#preload-kernels)。

`createImpactRockPainter(options?: ImpactRockOptions): ImpactRockPainter`

<!-- exports:start -->

<details><summary>展开 39 个导出名称</summary>

**运行时**

`BEARINGS`、`LIT_LIMIT`、`RIM_MAX`、`RIM_MIN`、`SPRITE_PAD`、`createImpactRockPainter`、`createOcclusionScene`、`heatPixels`、`impactRockKernelLoaded`、`impactRockKernelStats`

`litPixels`、`loadImpactRockKernel`、`projectOcclusionPoint`、`releaseImpactRockKernel`、`rockField`、`rockLevel`、`rockLook`、`rockShape`、`shellTransmittance`、`traceVisibility`

**仅类型**

`FragmentVisibility`、`ImpactRockBody`、`ImpactRockOptions`、`ImpactRockPainter`、`ImpactRockPose`、`ImpactRockStats`、`OccludedFragment`、`OccludingSphere`、`OcclusionOptions`、`OcclusionProjection`

`OcclusionScene`、`OcclusionStats`、`RockColours`、`RockFacet`、`RockField`、`RockLook`、`RockShape`、`ScreenRect`、`VisibilityLayer`

</details>

<!-- exports:end -->

<a id="simulation-impact-sound"></a>

### `@dajiaohuang/orbcraft/simulation/impact-sound`

按种子生成可重放的声音方案。`planImpact` 只返回数据，`renderImpactSound` 生成离线样本。

`planImpact(input: ImpactSoundInput, state?: ImpactPlanState): ImpactPlan`

<!-- exports:start -->

<details><summary>展开 22 个导出名称</summary>

**运行时**

`audioClockStamp`、`createImpactSound`、`impactAudioTime`、`impactSoundSupported`、`measureImpactSignal`、`planImpact`、`renderImpactSound`

**仅类型**

`AudioClockStamp`、`ImpactKind`、`ImpactLayer`、`ImpactLayerType`、`ImpactMaterial`、`ImpactMeasure`、`ImpactPlan`、`ImpactPlanState`、`ImpactRenderOptions`、`ImpactResult`

`ImpactSchedule`、`ImpactSoundEngine`、`ImpactSoundInput`、`ImpactSoundOptions`、`SimulationMoment`

</details>

<!-- exports:end -->

<a id="simulation-forces"></a>

### `@dajiaohuang/orbcraft/simulation/forces`

识别笔画、计算地表变化并生成轨迹。`createForceGesture` 读取 CSS 像素和单调递增的毫秒时间，`PlanetForces.step` 接受秒。

`createPlanetForces(options: PlanetForcesOptions): PlanetForces`

<!-- exports:start -->

<details><summary>展开 77 个导出名称</summary>

**运行时**

`EARTH_RADIUS_M`、`PLANET_FORCE_TUNING`、`PLANET_MATERIALS`、`SURFACE_TRANSPORT_TUNING`、`WET_DEPTH_M`、`advectedLonLat`、`bulkDensity`、`coastalWave`、`createAdvectedForces`、`createForceChannel`

`createForceGesture`、`createForceHistory`、`createForcePreview`、`createForcePublisher`、`createForceReader`、`createForceReplay`、`createForceTimeline`、`createPlanetForces`、`createSurfaceTransport`、`forceTransfers`

`formatForceProbe`、`materialModel`、`readForceProbe`、`reduceForceBed`、`releaseSeismicKernel`、`releaseShallowWaterKernel`、`seismicKernelStats`、`serveForceChannel`、`shallowWaterKernelStats`、`surfaceGravity`

`surfaceTransportOf`、`surfaceTransportOrigin`

**仅类型**

`AdvectedForces`、`AdvectedForcesOptions`、`CheckpointForces`、`CoastalWave`、`CoastalWaveOptions`、`ForceChannelOptions`、`ForceFrame`、`ForceGestureEvent`、`ForceGestureKind`、`ForceGestureMode`

`ForceGestureOptions`、`ForceGesturePoint`、`ForceHistory`、`ForceHistoryFactory`、`ForceHistoryOptions`、`ForceHistoryRefusal`、`ForceHistoryStats`、`ForcePacket`、`ForceProbe`、`ForceReplay`

`ForceReplayOptions`、`ForceTimeline`、`ForceTimelineMark`、`ForceTimelineOptions`、`HistorySolver`、`OceanSeeds`、`PlanetAir`、`PlanetForceEvent`、`PlanetForceKind`、`PlanetForceMotion`

`PlanetForceSample`、`PlanetForceTuning`、`PlanetForces`、`PlanetForcesOptions`、`PlanetMaterial`、`PlanetMaterialModel`、`PlanetStorm`、`ReplayableForces`、`ShoreChange`、`SurfaceTransport`

`SurfaceTransportEngine`、`SurfaceTransportOptions`、`SurfaceTransportTuning`、`WaterBasin`、`WaterPlanes`

</details>

<!-- exports:end -->

<a id="simulation-coastal-wave"></a>

### `@dajiaohuang/orbcraft/simulation/coastal-wave`

`coastalWave(amplitude, elevation, stats, options)` 从粗网格海啸场读取仍能分辨水深处的振幅，用 `cellBathymetry` 的陆架统计推到海岸。上限按格林定律（能量通量守恒，坡度缓变），下限按突变台阶的透射（部分反射），爬高按 Synolakis 公式从上限估算，`breaking` 标出公式只是上界的格。`reference` 选择推到陆架深度、最浅湿样本或固定等深线；传入的波场是含反射波的滚动峰值时，设选项 `amplitude: 'peak'`。波场本身不改，输入不被写入。这是示意估计，不替代分辨陆架的数值模拟。详见[模拟 0.30](../sim-0300.md) §7。

<!-- exports:start -->

**运行时**

`coastalWave`

**仅类型**

`CoastalWave`、`CoastalWaveOptions`

<!-- exports:end -->

<a id="simulation-impact-effects"></a>

### `@dajiaohuang/orbcraft/simulation/impact-effects`

一次撞击的整条效应链（`impactEffects`），按地球撞击效应程序（Collins 等 2005）的顺序组合 `./physics` 的模块：先算大气进入；空爆时求爆高处的超压和热辐射距离；落地时求撞击坑、喷出物、地面冲击波、火球热辐射，以及 `shockPlume` 的设置和熔融层的初始条件。冲击波默认用 `'auto'` 模型。速度低于 15 km/s 的落地撞击不算火球热辐射（与 Collins 等相同）。`planet.atmosphere: null` 表示无大气天体。本文件不引入新的物理，只传递数据，误差和适用范围以被调用的模块为准。

0.50 起结果总带 `seismicMagnitude`（`./physics/seismic`，按落地能量计算，空爆时为 `null`）。可选 `ocean: {depthM}` 表示撞入海洋（`./physics/impact-ocean`）：结果多出 `waterLayer`（海面速度和海床速度）和 `tsunami`。撞击坑和喷出物按海床速度计算，冲击波、热辐射和地震仍按海面的能量计算。海啸的其他系数可以写在同一个对象里。不传 `ocean` 时，其他字段与 0.49 相同。

<!-- exports:start -->

**运行时**

`EARTH_IMPACT_PLANET`、`impactEffects`

**仅类型**

`ImpactEffects`、`ImpactPlanet`、`ImpactScenario`

<!-- exports:end -->

<a id="simulation-force-overlay"></a>

### `@dajiaohuang/orbcraft/simulation/force-overlay`

在当前投影上画可选的短时示意效果。将 `step` 与 `draw` 分开，重绘静止帧时只调用 `draw`。要显示水位、热量和地形的物理响应，请使用[力场与材质](../disc-field.md)。

`createForceOverlay(options?: ForceOverlayOptions): ForceOverlay`

<!-- exports:start -->

**运行时**

`createForceOverlay`、`createForceTrails`、`impactDelay`

**仅类型**

`ForceOverlay`、`ForceOverlayContext`、`ForceOverlayOptions`、`ForceOverlayProjection`、`TrailStyle`

<!-- exports:end -->
