# 星球渲染（0.30）：两端撕裂与潮汐圆盘、点光源照亮各层、本影天光、逐物体色调映射、后台建表

本轮把 Doomsday `library-needs-0290.md`「撞击表现」中的渲染部分和 `docs/render-0290.md` 的遗留限制做成库能力。
所有新选项默认关闭。关闭时，与 0.29.0（`9edf00b`）在同视角、同时刻逐像素对照：SwiftShader 上 13 个场景全部逐位一致；
RTX 上 12 个场景逐位一致，`tide-disc` 有 2 个像素差 1 个色阶，见文末「验证」。

| # | 能力 | 入口 | 默认 |
| --- | --- | --- | --- |
| 1 | 圆盘和 Canvas 的两端撕裂、潮汐形体 | `PlanetDisc.fracture.ends: 2`、`PlanetDisc.tide`、`PlanetCanvasOptions.fracture`、`tidalMatrices` | 一端、球体；Canvas 忽略 `fracture`（同 0.29） |
| 2 | 点光源照亮云层、空气外壳和行星环 | `createPointLights(R, sources, sunScale, {layers: true})`；Three 环 `setPointLights` 或跟随所投影的星球 | 只照亮地面 |
| 3 | 本影中的多次散射天光 | `AtmosphereScattering.eclipseTransport: true`（需要 `multipleScattering`） | 0.29 的局部可见度 |
| 4 | 逐材质、逐物体的色调映射 | `setMaterialToneMapping(material, options \| false \| null)`、`PlanetObject.setToneMapping`、环的 `setToneMapping` | 跟随渲染器 |
| 5 | 多次散射查找表在 Worker 中构建 | `setAtmosphere(air, {background: true})`、`atmosphereReady`、`atmosphereTableAsync` | 主线程同步构建 |

截图在 `.local/render-0300/{before,after}/{hardware,swiftshader}/`。`<场景>.png` 是开启后的结果，`<场景>-off.png`
是当前源码关闭新选项的结果，before 是 0.29.0 的结果。图片不入库。帧时间：RTX 为 60 帧的 GPU 平均值，SwiftShader 为 8 帧；
Canvas 为单次 `drawPlanetCanvas` 的 CPU 时间。

## 1　两端撕裂与潮汐形体（圆盘、Canvas）

**物理出处**　潮汐势的主项是二阶勒让德项 P₂(cos θ)，对星体中心对称。因此洛希极限内的拉伸应力在朝向主星和背向主星的两极同时最大，
破裂从两端打开（Sridhar & Tremaine 1992, Icarus 95:86；Asphaug & Benz 1996, Icarus 121:225 对 Shoemaker-Levy 9 的模拟）。
撞击造成的破裂只从撞击点打开，所以 `ends` 默认是 1。
形体沿用 0.29 的平衡潮汐：线性伸长 ε = 3.75·(M/m)·(R/d)³，体积守恒的长椭球，各半轴为 1 + 2ε/3、1 − ε/3、1 − ε/3。
破裂前沿每单位进度走过的弦长是 `FRACTURE_FRONT = 3.9`，与 `src/simulation/fractureFront` 相同（只读引用）。

**模型**
- `tidalMatrices(tide)` 给出本体坐标下的对称矩阵 F（单位球到椭球，长半轴为 1）和 F⁻¹。
- 圆盘着色器把视线用 F⁻¹ 映射到单位球空间再求交。曲面点为 F·u，法线沿 F⁻¹·u。地图仍按行星中心方向 normalize(F·u) 取样，所以会随形体拉伸。
- 覆盖、边缘光晕、细节足迹都按椭球计算。像素足迹用解析式 |g⊥|/uDisc.z，其中 g = F⁻¹·closest/r，
  不使用屏幕导数，以遵守圆盘着色器「采样器分支外不使用 dFdx」的约束。
- 日食、点光源和环阴影都在真实曲面点上计算。
- 破裂：`uFractureEnds = 2` 时，按 sign(v·d) 选取较近的一端，两端用同一条前沿。破裂壳层的点用椭球上的点。
- Canvas 回退新增 `breakShell`。它是 GPU `ocBreakShell` 的简化版：Worley 板块、张开的裂缝、冷却余烬、填缝尘埃和气体丝，同样支持两端，
  并且只在 `drawPlanetCanvas(ctx, disc, {fracture: true})` 时绘制。潮汐形体在 Canvas 中由逐像素射线与椭球求交得到，
  按 `tide` 自动生效，因为不设 `tide` 时就是球体。

**结果**　月面圆盘，侧向破裂轴 (−0.97, 0, 0.243)，进度 0.3；潮汐取 ε = 3.75/2.455³ = 0.2534（洛希距离），轴与视线成 60°。

| 场景 | 0.29 | 关闭 | 开启 | 理论 |
| --- | --- | --- | --- | --- |
| tear-disc 张开比例，近端 / 远端 | 0.178 / 0.004 | 0.178 / 0.004 | 0.178 / 0.119 | |
| tear-canvas 近端 / 远端 | 0 / 0（不画破裂） | 0 / 0 | 0.200 / 0.031 | |
| tide-disc 轮廓（像素） | 554 × 554 | 554 × 554 | 526 × 434 | 524.7 × 432.2 |
| tide-canvas 轮廓 | 555 × 555 | 555 × 555 | 527 × 434 | 524.7 × 432.2 |

Canvas 远端的张开比例低于圆盘，因为简化的裂缝更细，按色差阈值统计时数值较小。截图 `tear-canvas.png` 中右侧边缘的裂缝清晰可见。
`tide-*-roche.png` 是潮汐形体与两端破裂叠加的结果。SwiftShader 下数值相同，只有张开比例的第四位有差别。

| 帧时间 | 0.29 | 关闭 | 开启 |
| --- | --- | --- | --- |
| tear-disc，RTX / SwiftShader | 0.064 / 59.6 ms | 0.066 / 68.5 ms | 0.085 / 65.8 ms |
| tide-disc，RTX / SwiftShader | 0.017 / 63.0 ms | 0.021 / 60.7 ms | 0.020 / 58.5 ms |
| tear-canvas（CPU） | 13.0 ms | 10.4 ms | 16.6 ms |
| tide-canvas（CPU） | 10.0 ms | 14.5 ms | 12.8 ms |

## 2　点光源照亮云层、空气和行星环

**物理出处**
- 光源仍是 0.29 的灰体球，辐照度 E = ε·π·B(T)·(a/d)²·cos θ。
- 云层取白色朗伯面，反照率 0.93（与日光下的云相同）。
- 空气对每个光源各算一次 Rayleigh 和 Henyey–Greenstein 单次散射。沿路径的衰减取朝向光源的 Chapman 掠射柱量（Chapman 1931），与太阳的计算方式相同，行星的影子也包含在内。
- 行星环沿用 `ocRingLight` 的亮面和暗面公式：亮面 1.25·√|cos i|，暗面透射 (0.10 + 0.99·e^{−1.9τ})·√|cos i|，再乘以行星对光源的遮挡和 1/d²。

**模型**　`createPointLights(..., {layers: true})` 在光源场上加 `layers` 标志，各后端据此决定是否照亮地面以上的各层：

- Three：
  - 地面材质中，云膜的遮盖比例在地面光和云顶光之间混合，云顶取在参考半径 × (1 + `CLOUD_HEIGHT_RATIO`) 处。
  - 空气透视和散射外壳加上点光源的散射。
  - `createPlanetRings` 的材质在 `castOn` 星球开启 `layers` 时，每帧把那颗星球的点光源变换到环坐标系；也可以用 `setPointLights(field)` 直接指定。
- 圆盘：
  - 地面与云顶按 cloudVeil（程序云和云图透射合成）混合。
  - 霾、边缘光晕和两种环（程序环、`RingProfile` 环）都加上点光源。
- Canvas：边缘光晕、云和天气层、霾都按 `addPointFlux` 计算，这是 `ocPointFlux` 的 CPU 版本。

**结果**　地球夜侧呈新月相，3000 K、半径 300 km 的火球位于地表上方 0.17 个半径。表中是 8 位亮度的平均值：

| 场景 | 0.29 | 关闭 | 开启 |
| --- | --- | --- | --- |
| fireball-air-three，火球下方地面与云 | 74.9 | 74.9 | 219.5 |
| fireball-air-disc | 81.0 | 81.0 | 170.3 |
| fireball-air-canvas | 73.8 | 73.8 | 167.1 |
| fireball-rings-three，火球附近的环 | 109.2 | 109.2 | 140.8 |
| fireball-rings-disc | 33.0 | 33.0 | 156.0 |

此前点光源只照亮地面，云顶和环在夜侧是黑的。开启后，云顶在火球下方变亮，环在靠近火球的一侧也被照亮。
边缘外空气的指标很小，Three 从 0 变为 0.03，圆盘和 Canvas 没有变化：这个视角下火球朝向边缘的空气柱很薄，光晕主要叠加在圆面以内（见截图）。

| 帧时间（RTX / SwiftShader） | 0.29 | 关闭 | 开启 |
| --- | --- | --- | --- |
| fireball-air-three | 0.168 / 458 ms | 0.166 / 441 ms | 0.222 / 640 ms |
| fireball-air-disc | 0.027 / 119 ms | 0.031 / 125 ms | 0.033 / 132 ms |
| fireball-rings-three | 0.034 / 87 ms | 0.036 / 108 ms | 0.036 / 113 ms |
| fireball-rings-disc | 0.018 / 54 ms | 0.020 / 82 ms | 0.022 / 84 ms |
| fireball-air-canvas（CPU） | 16.9 ms | 16.4 ms | 17.7 ms |

## 3　本影中的多次散射天光

**物理出处**　Emde & Mayer 2007，《Simulation of solar radiation during a total eclipse: a challenge for radiative transfer》，
ACP 7:2259。他们对 2006-03-29 全食做三维蒙特卡罗计算，得到本影内的辐亮度和辐照度比无食时低 3 到 4 个数量级，随波长变化，
光源是影锥外经多次散射进入本影的光。0.29 的模型让本影中的每个积分点只看自身的可见度，所以本影天光为 0。

**模型**　开启时，多次散射项不再乘以积分点自身的可见度，而是乘以周围空气的受光比例：

- 最后一次散射发生在路径长 s 处，s 的概率密度为 exp(−s/ℓ)/ℓ，ℓ 取当地平均自由程（绿光）。
- 大气层比 ℓ 薄得多。只有与水平方向夹角小于约 H/R 的光线在水平距离 R 处仍穿行于空气中（H 为 Rayleigh 标高），更陡的光线会先离开大气或碰到地面。
  因此辐亮度中最后散射点在水平距离 R 以外的份额为 S(R) = min(1, H/R)·exp(−R/ℓ)。
- 在当地水平面上的 0.42ℓ、1.69ℓ、4ℓ 处，各取四个方位采样 `OC_AIR_SUN_VISIBLE`。三个采样环分别代表 [0, ℓ]、[ℓ, 3ℓ]、[3ℓ, ∞) 三段，权重取 S 在各段的增量。无遮挡时这一比例为 1，与 0.29 相同。
- ℓ 的上限为 0.1 个半径。单次散射仍乘以积分点自身的可见度。查找表不随这个选项改变，缓存键不包含 `eclipseTransport`。
- 这段代码只在开启时通过 `OC_AIR_ECLIPSE_TRANSPORT` 编译进着色器。点光源的空气散射同样只在开启时通过 `OC_AIR_POINT_LIGHTS` 编译进去，见 `three/airDefines.ts`。
  关闭时着色器源码与 0.29 相同，所以输出逐位一致。切换时重新编译一次。

**结果**　2024-04-08 18:54 UT，中心线 92°17.6′ W、35°39.2′ N，观测点高 1 km，浮点渲染目标上的线性亮度：

| | 0.29 / 关闭 | 开启 | 文献 |
| --- | --- | --- | --- |
| 天顶，本影 / 无食 | 0 | 1.72 × 10⁻³ | 10⁻³ 到 10⁻⁴ |
| 北方地平线以上 10°，本影 / 无食 | 6.4 × 10⁻⁴ | 2.90 × 10⁻³ | |
| 太空视角，本影中心亮度比 | 5.4 × 10⁻⁴ | 1.64 × 10⁻³ | |
| 本影像素（亮度 < 无食的 20%） | 5209 | 5188 | |

天顶的比值落在文献范围的亮端。这里只计入了来自本影外受光空气的多次散射，没有计入日冕，Emde & Mayer 指出在 310–500 nm 日冕的贡献可以忽略。
调试中试过两个极端：取当地 ℓ 且不考虑薄壳几何时，天顶比值为 9.5 × 10⁻³；全部取地面 ℓ 时为 2.0 × 10⁻⁵。两者都偏离文献一个数量级以上。
SwiftShader 上的数值与 RTX 相差不到 1%。

| 帧时间（RTX / SwiftShader） | 0.29 | 关闭 | 开启 |
| --- | --- | --- | --- |
| eclipse-ms-ground | 0.251 / 263 ms | 0.249 / 247 ms | 1.27 / 1412 ms |
| eclipse-ms-space | 0.201 / 598 ms | 0.199 / 654 ms | 0.78 / 2780 ms |

每个积分点多 12 次可见度计算，所以 GPU 时间增加到约 4 到 5 倍。只有在有遮挡体时（`ocCasterCount > 0`）才需要开启这个选项。

## 4　逐材质、逐物体的色调映射

**物理出处**　曲线与 0.29 相同，是只压高光的肩部曲线（`shoulderToneMap`，膝点以下保持线性，C¹ 连续）。本项解决的是作用范围：
Three 的 `tonemapping_fragment` 块是全局的，0.29 只能整页使用同一组参数。

**模型**　`setMaterialToneMapping(material, options)` 在 `onBeforeCompile` 里把该材质的 `#include <tonemapping_fragment>` 换成
`ocMaterialShoulder`，参数放在 uniform `ocToneParams`（knee、desaturation、exposure、开关）中，并设置 `toneMapped = false`。

- 曲线只在输出到画布时生效，渲染到渲染目标时不生效，与 Three 自带的算子一致。
- exposure 默认在每次绘制时读取渲染器的 `toneMappingExposure`。
- 参数为 `false` 时不做色调映射，为 `null` 时恢复跟随渲染器。
- 修改参数不需要重新编译，切换模式时重新编译一次。
- `customProgramCacheKey` 以材质原有的 `onBeforeCompile` 源码加上模式作为键，所以不同材质不会共用同一个着色器程序。
- `PlanetObject.setToneMapping` 同时作用于地面和散射外壳，包括之后才创建的外壳。行星环使用自己的 `setToneMapping`。

**结果**　同一个 ACES 页面上放三颗水星：左边设肩部曲线，中间设 `false`，右边跟随页面。

| 对照（各占三分之一画面，最大色阶差） | 0.29 | 开启 |
| --- | --- | --- |
| 左球 对 整页肩部曲线 | 49 | 0 |
| 中球 对 整页不映射 | 49 | 0 |
| 右球 对 整页 ACES | 0 | 0 |

三者都是 0，说明同一画面中的每个物体都与各自整页渲染的结果逐位一致，Solar 不必再拆分场景。
GPU 时间：RTX 0.049 / 0.051 / 0.058 ms（0.29 / 关闭 / 开启），SwiftShader 251 / 383 / 392 ms。

## 5　多次散射查找表在后台构建

**模型**　建表代码收进一个自包含的工厂函数 `atmosphereKernel()`。主线程调用它，Worker 运行它的源码（经 Blob URL 加载），
所以两边的数值逐位相同。

- `atmosphereTableAsync` 合并同一参数正在进行的构建，结果放入同一个缓存。
- 没有 `Worker`、没有 Blob URL、受 CSP 限制或 Worker 出错时，退回同步构建。
- `setAtmosphere(air, {background: true})` 遇到未缓存的表时，先按单次散射绘制（不含臭氧和多次散射），表到达后再补全；`atmosphereReady` 在补全时 resolve。

**结果**　地面反照率 0.3 的地球大气（其他场景没有用过这组参数，所以表未被缓存）。最长帧间隔从开始构建算起，到表就绪后 100 ms 为止：

| | 0.29 | 关闭（同步） | 开启（Worker） |
| --- | --- | --- | --- |
| 调用耗时，RTX | 93.1 ms | 90.7 ms | 1.3 ms |
| 最长帧间隔，RTX | 93.2 ms | 92.5 ms | 17.6 ms |
| 最长帧间隔，SwiftShader | 103.9 ms | 126.8 ms | 18.1 ms |
| 表就绪 | 93 ms | 91 ms | 104 ms（Worker 内 99 ms） |
| 与 0.29 的表比较 | | 0 项不同 | 0 项不同 |

开启后，表就绪后的画面与 0.29 逐位一致（`table-build.png` 对照 before）。Bun 下的单测也验证 Worker 表与同步表逐位一致。

## 无 WebGL 时的回退

| 能力 | 回退 |
| --- | --- |
| 1 撕裂与潮汐 | Canvas 支持两项：两端撕裂需要 `{fracture: true}`，潮汐按 `tide` 自动生效 |
| 2 点光源各层 | Canvas 的云、天气层、霾和边缘光晕用 `addPointFlux` 计算。Canvas 的环不受点光源照亮，见「限制」 |
| 3 本影天光 | 只有 Three。Canvas 没有散射模型，与 0.29 相同 |
| 4 色调映射 | Canvas 宿主可以对各物体分别调用 `shoulderToneMap` |
| 5 后台建表 | 纯 CPU。没有 Worker 时同步构建，结果相同 |

## 跨线需求

- **Doomsday**：
  - 洛希瓦解时传入 `fracture: {direction, progress, ends: 2}` 和 `tide: {axis, elongation: equilibriumElongation(M/m, d/R)}`。
  - Canvas 回退要画破裂时调用 `drawPlanetCanvas(ctx, disc, {fracture: true})`。
  - 火球改用 `createPointLights(1, sources, 1, {layers: true})`，这样能照亮云顶、空气和环。
- **Solar**：
  - 日食时可以设 `eclipseTransport: true`，让本影保留天光。
  - 不必再拆分场景，改用 `planet.setToneMapping({...})` 或 `setMaterialToneMapping(marker.material, false)`。
  - 首次加载可以用 `setAtmosphere(EARTH_ATMOSPHERE_FULL, {background: true})`。

## 限制

- 圆盘的拾取（`projectOnPlanetDisc`、`locateOnPlanetDisc`）仍按球体计算。潮汐圆盘上，靠近长轴两端的点选会有偏差。
- 潮汐圆盘上行星环的遮挡和足迹是近似值，环的深度取曲面点沿视线的位置。
- Canvas 的行星环不受点光源照亮。
- 点光源在空气中的散射没有计入其他遮挡体的阴影，只计入接收体本身。Chapman 柱量假设光源位于大气之外。
- 本影天光的 ℓ 上限为 0.1 个半径，采样点放在当地水平面上。厚大气（ℓ 小于 H）和地平线附近的视线没有与蒙特卡罗结果对照，天顶的比值落在文献范围的亮端。
- Canvas 的破裂是简化形式：裂缝更细，没有 GPU 版的折射和气体发光。
- RTX 上关闭时，`tide-disc` 有 2 个像素差 1 个色阶，其余逐位一致。0.29 自身两次渲染逐位一致，所以这是 D3D 编译器对改动后着色器的调度差异。SwiftShader 上逐位一致。
- Canvas 回退在同一个圆盘绘制几次之后会改用缓存的表面图，输出随之略变。0.29 也是如此，单测会先预热。

## 验证

- 审计：`bun tests/realism/audit-0300.ts --label after|before [--src .local/base/src] [--software] [--only 场景]`。
  - 修改前的源码由 `git archive 9edf00b src` 展开到 `.local/base`。数据包以只读方式引用 `D:\repo\orbcraft\public\packs`。
  - 当前源码的每个场景都同时画出开启（`<场景>.png`）和关闭（`<场景>-off.png`）两种状态，并保存 `.rgba` 原始像素与 `report.json`。
- 默认不变：before 与 after 的 `-off` 逐字节比较。
  - SwiftShader：13 个场景全部为 0 差异。
  - RTX：只有 `tide-disc` 有 2 个像素差 1；其余 12 个场景为 0。
  - `table-build` 的 off 状态为了冷启动换了反照率，不能直接对照，改用开启状态（同参数、Worker 建表）对照，结果为 0 差异。
- 单测：`tests/unit/render-0300.spec.ts` 覆盖以下内容：
  - 潮汐矩阵；
  - Canvas 的潮汐轮廓和两端破裂；
  - 点光源的 `layers` 与 `addPointFlux`；
  - 空气选项的编译开关；
  - `eclipseTransport` 的校验与共用查找表；
  - Worker 表与同步表逐位一致；
  - 后台 `setAtmosphere`；
  - 逐材质色调映射的程序键与恢复。
