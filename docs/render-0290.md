# 星球渲染（0.29）：日食中的空气、肩部色调映射、点光源、冷却、潮汐形状与多次散射

本轮把 0.28 留下的跨线需求做成库能力，来源有 `docs/render-realism-0280.md` 和 `docs/sim-realism-0280.md`，
以及 Doomsday 的 `library-needs-0280.md`「撞击表现」和 Solar 的 `observed-light.md`。所有新选项默认关闭；关闭时，
与 0.28.0 同视角、同时刻的输出逐像素对照，差别不超过 1 个色阶，见文末「验证」。

| # | 能力 | 入口 | 默认 |
| --- | --- | --- | --- |
| 1 | 大气散射计入月球等遮挡体的本影和半影 | `PlanetObject.setEclipse` 同时作用于地面和空气 | 有遮挡体时生效，没有时与原来相同 |
| 2 | 只压高光、暗部保持线性的色调映射 | `useShoulderToneMapping(renderer)`；CPU 参考实现为 `shoulderToneMap` | 不调用时不改变着色器块 |
| 3 | 弱场的对数显示 | `LogFieldScale`、`SHAKE_LOG_SCALE`、`logFieldGLSL`（`/overlays`）；圆盘设置 `field.shake` | 未设置时使用原来的线性增益 |
| 4 | 撞击火球作为点光源 | `createPointLights` 用于 Three 的 `setPointLights`，以及圆盘和 Canvas 的 `PlanetDisc.pointLights` | 无 |
| 5 | 碎块辐射冷却 | `radiativeCooling(fragment)`（`/gpu`） | 纯函数，不直接接入渲染 |
| 6 | 潮汐拉长的形体 | `PlanetObject.setTide`、`equilibriumElongation`、`prolateTide`、`tidalFrame` | 球体 |
| 7 | 多次散射近似与臭氧层 | `EARTH_ATMOSPHERE_FULL`，或在 `AtmosphereScattering` 上加 `ozone`/`multipleScattering` | `EARTH_ATMOSPHERE` 不变 |

## 1　日食中的空气

**问题**　0.28 的散射外壳和地面空气透视按无遮挡的太阳计算。在 2024 年全食的本影中心，开着空气时，
Solar 的亮度仍有无食时的 0.62，所以 Solar 在食甚时只能关掉空气。

**模型**　单次散射的每一个积分点，都乘以该点看到的日面未被遮挡的比例 `ocVisibility(p)`。这和地面使用同一个圆盘重叠函数
（`gpu/eclipse.ts` 的 `discOverlap`，现已导出），遮挡体的位置以接收体半径为单位、在本体固定坐标中给出。
因此本影和半影同时投在地面、空气透视和球外的天光上，影锥内的空气不会再把阳光散射进本影。
宏 `OC_AIR_SUN_VISIBLE(p)` 默认为 1，只有 `ocCasterCount > 0` 时才会读取遮挡体。

**结果**　2024-04-08 18:54 UT，取中心线 92°17.6′ W、35°39.2′ N（NASA GSFC），视线朝中心线方向：

| | 修改前 | 修改后 | 目标 |
| --- | --- | --- | --- |
| 本影中心亮度 / 无食亮度（开空气） | 0.591 | 0 | ≤ 0.18 |
| 圆盘内本影像素（亮度 < 无食的 5%） | 13 | 5694 | |
| RTX 单帧 GPU / 首次编译 | 0.115 ms / 456 ms | 0.164 ms / 986 ms | |
| SwiftShader 单帧 GPU | 346 ms | 541 ms | |

SwiftShader 的结果是 0.588 降到 0。Solar 在食甚时可以保留空气。本影中心的天光还剩影锥外的多次散射，
这一项在本轮只按局部遮挡处理，见「限制」。

## 2　肩部色调映射

**问题**　Khronos PBR Neutral（2024）在 0.08 以下有一段趾部，每个通道最多减去 0.04。
在 Solar 中，这使 Titan 圆面的 19% 接近全黑，金星和水星拼图在极区缺测处的底色也看不见了。

**模型**　保留 PBR Neutral 的肩部，去掉趾部。最大通道不超过拐点 k = 0.76 时，输出等于输入乘以曝光；超过时：

```
peak' = 1 − (1 − k)² / (peak + 1 − 2k)                       在拐点处 C¹ 连续，peak → ∞ 时趋于 1
rgb'  = mix(rgb · peak'/peak, peak', 1 − 1/(d·(peak − peak') + 1))     d = 0.15
```

常数取自 PBR Neutral：压缩起点 0.8 − 0.04，去饱和度 0.15。`useShoulderToneMapping(renderer, options?)` 只替换一次
Three 的 `CustomToneMapping` 占位函数，并设置 `renderer.toneMapping = THREE.CustomToneMapping`，`toneMappingExposure` 照常生效。
同一页面用不同参数再次调用会报错；占位函数已被别的代码替换时也会报错。

**结果**　Titan 在冲日附近，相位角 5°；水星从北纬 60° 上方朝极区缺测处看，相位角 40°。表中“近黑”指最大通道小于 14 的像素占圆面的比例。

| | 不映射 | Neutral | ACES | 肩部 |
| --- | --- | --- | --- | --- |
| Titan 近黑占比 | 0.38% | 9.79% | 3.80% | 0.38% |
| Titan 拐点以下像素的最大偏移（色阶） | 0 | 32 | 20 | 0 |
| 水星近黑占比 | 0.35% | 0.56% | 0.63% | 0.35% |
| 水星拐点以下像素的最大偏移 | 0 | 32 | 22 | 0 |

拐点以下的像素，包括缺测处被照亮的底色 `#c9a66b` 和 `#8d8478`，与不映射时逐像素相同。
在本审计的曝光下，Neutral 的近黑占比是 9.8%，不是 Solar 的 19%，因为曝光与 Solar 不同；不论曝光如何，肩部映射的近黑占比都与不映射时相同。
RTX 单帧 0.025 → 0.033 ms，SwiftShader 157 → 193 ms。

## 3　弱场的对数显示

**问题**　0.28 之后，远场 `shake` 是物理量：Mw 8.5 在 40° 处约为 10⁻³ m/s。线性色标或线性起伏只能显示震中附近。

**模型**　显示值 v = log₁₀(x/floor)/decades，并截断到 [0, 1]。`SHAKE_LOG_SCALE` 取 floor = 10⁻⁵ m/s，跨 5 个量级，即 10⁻⁵ 到 1 m/s，
这是 `docs/sim-realism-0280.md` 提出的映射。`logFieldScale`、`logFieldValue` 和 `logFieldTicks` 分别给出正变换、
逆变换和整量级刻度，可用于图例和探针；`logFieldGLSL` 是对应的着色器函数。这只是显示映射，不会修改场本身。

圆盘设置 `field: {..., shake: SHAKE_LOG_SCALE}` 后，地震起伏改用对数显示值的坡度。增益为 `FORCE_DISPLAY_GAIN.seismicLog = 0.25`，
单位是每弧度、每单位显示值。它与星球半径无关：远场一个比周围高 1 个量级、侧翼宽 2° 的圆环，在限幅前把法线倾斜约 1.4。
GPU 着色器和 Canvas 回退的公式相同。

**结果**　合成岩质星球上的 Mw 8.5：源区 1 m/s，到 40° 衰减为 10⁻³ m/s，40° 处有一个面波环。度量是与无场渲染的亮度差：

| | 修改前（线性） | 修改后（对数） |
| --- | --- | --- |
| 圆盘 GPU：亮度变化超过 2 级的像素占比 / 平均变化 | 0.08% / 0.007 | 33.1% / 3.51 |
| Canvas：同上 | 54.3% / 3.01 | 63.0% / 5.29 |

Canvas 修改前的 54% 来自场对岩石材质颜色的改变，与 shake 无关。40° 的圆环只在修改后的图中可见。
RTX 单帧 0.108 → 0.113 ms，SwiftShader 201 → 225 ms；Canvas 每帧 17 → 19 ms。

## 4　撞击火球作为点光源

**模型**　每个光源是半径 a、温度 T 的灰体球。它在距离 d 处给表面的辐照度为 E = ε·π·B(T)·(a/d)²·cos θ
（均匀亮球加 Lambert 定律；Modest 2013，《Radiative Heat Transfer》§4.5）。颜色取 `thermalRadiance` 三个原色波长处的 Planck 辐亮度，
标度与显示约定相同：白色 Lambert 面在 1 AU 阳光下的辐亮度为 1。
光源跨过地平线时，用 (n·l + s)²/(4s) 的过渡带（Snyder 1996；Lagarde 2014）。遮挡体按圆盘重叠遮挡点光源，与遮挡太阳的方式相同。
最多 4 个光源，按在接收体上的峰值辐照度排序，超出容量的计入 `omitted`。包住接收体中心的光源和非有限值会被跳过。
3000 K 熔体在三个火球半径外的红光辐照度约为 1 AU 阳光的 370 倍（σT⁴ = 4.6 MW/m²，对比 1361 W/m²），显示效果由宿主的色调映射或曝光决定。

```ts
const lights = createPointLights(1, [{x: -.55, y: -.25, z: 1.2, radius: .047, temperatureK: 3000}])  // 位置以接收体半径为单位
planet.setPointLights(lights)                       // Three，太阳光度模式
renderer.render(... [{...disc, pointLights: lights}])   // 圆盘；Canvas 的 drawPlanetCanvas 使用同一字段
```

**结果**　地球夜面，3000 K、半径 300 km 的火球，距离 1.3 个地球半径，新月相。表中为夜面平均亮度（8 位）：

| | 修改前 | 修改后 | RTX 单帧 | SwiftShader 单帧 |
| --- | --- | --- | --- | --- |
| Three | 0 | 25.2 | 0.133 → 0.148 ms | 224 → 367 ms |
| 圆盘 | 18.3（游戏补光） | 48.3 | 0.020 → 0.022 ms | 88 → 86 ms |
| Canvas | 14.1（游戏补光） | 36.5 | 每帧 10.1 → 11.3 ms | 11.8 → 11.6 ms |

点光源不照亮云层和空气，见「限制」。

## 5　碎块辐射冷却

**模型**　碎块（半径 a、密度 ρ、比热 c、潜热 L、熔融比例 f）只通过表面的灰体辐射 εσT_s⁴ 散热，比焓满足 dH/dt = −3εσT_s⁴/(ρa)，
在固相线处有凝固平台。背景辐射与日照忽略不计（T ≫ 300 K），因此只适用于白炽阶段。表面有两种模型：

- `lumped`：表面温度等于体温度（Biot 数 4εσT³a/k ≪ 1，适用于玄武岩在 1500 K 时约 0.1 m 以下的溅射物）。
  f = 0 时有闭式解 T = T₀(1 + 9εσT₀³t/(ρca))^(−1/3)，单测与闭式解对照。
- `crust`：导热外壳包着充分对流的内部。表面平衡为 εσT_s⁴ = k(T_b − T_s)/√(πκt)（Carslaw 与 Jaeger 1959 §2.5，准稳态辐射边界）。
  表面在几分钟到几小时内变暗，大块内部则保持熔融数年（Harris 2013 第 4 章）。

玄武岩参数为 ρ = 2800 kg/m³，c = 1200 J/(kg·K)，L = 4×10⁵ J/kg，k = 2 W/(m·K)，固相线 1350 K，ε = 0.95
（Lesher 与 Spera 2015；发射率取自 Harris 2013）。积分在比焓上进行，从 1 ms 到 3×10¹³ s 取 2400 个对数间隔的中点步。
`at(t)` 返回 {体温度, 表面温度, 剩余熔融比例, 辐射通量}；`glow(t, out)` 返回显示单位的线性 RGB，与 §4 的标度相同。

| 碎块 | 1 s | 1 min | 10 min | 1 h | 1 d | 1 a |
| --- | --- | --- | --- | --- | --- | --- |
| lumped，5 cm，1500 K | 1495 K | 1287 K | 790 K | 454 K | | |
| crust，100 km，2000 K，全熔：表面 | 1696 K | | | 849 K | 600 K | 301 K |
| crust，100 km：内部 | 2000 K | | | 2000 K | 2000 K | 2000 K |

审计图 `cooling-strip.png` 是四种碎块的发光随时间变化的色条。本函数不接入模拟：碎块的生成在 `src/simulation` 中，不在本轮范围内，见「跨线需求」。

## 6　潮汐拉长的形体

**模型**　流体天体的平衡潮为 (a − c)/R = (15/4)(M/m)(R/d)³（Love 数 h₂ = 5/2；Love 1911，Murray 与 Dermott 1999 §4.11）。
线性长椭球取 a = 1 + 2e/3、b = c = 1 − e/3。更强的潮汐（Roche 椭球，Chandrasekhar 1969 第 8 章，在 Roche 极限处约 1 : 0.51 : 0.48）通过 `ratios` 直接给出。
`setTide({axis, elongation | ratios, across?})` 把形体矩阵 `ocFigure` 写入地面、空气外壳、拾取（`intersectReference`）和 `referenceRadius`。
长轴指向 `axis`；中轴默认取与 `axis` 垂直、最接近赤道的方向。`planet.radiusM` 应取长半轴。经纬度仍是行星中心方向。

**结果**　质量与月球相同的天体，在 2.455 个半径处绕等质量天体运行（仅作示意，已超出线性理论的适用范围）：e = 0.2534。
侧视轮廓从 638×638 px 变为 603×498 px。中心视线的命中半径为 0.824，等于理论上的 c/a。RTX 单帧 0.050 → 0.041 ms，SwiftShader 162 → 132 ms。
轮廓变小，片元数也随之减少。

## 7　多次散射近似与臭氧层

**问题**　单次散射在太阳落到地平线以下后衰减得太快：太阳在 −8° 时，天顶辐亮度约为 10⁻³⁶，日落后的天空过暗。

**模型**

- 多次散射用 Hillaire 2020（EGSR，《A Scalable and Production Ready Sky and Atmosphere Rendering Technique》）的传递函数
  Ψ_ms = L₂/(1 − f_ms)：64 个 Fibonacci 方向，各向同性相函数，地面反照率 0.1 的一次反弹。
  查找表为高度 × 太阳天顶角余弦，在 CPU 上以 32×16 计算后插值到 64×32，存为 HalfFloat RGBA 纹理。
  参数化方式为 u = ½ + ½·sign(μ)·√|μ|，v = √(h/厚度)。每个积分点的散射项加上 Ψ_ms·(β_R ρ_R + β_M ρ_M)。
- 臭氧层按 Bruneton 2017 取帐篷分布，峰值在 25 km，半宽 15 km；吸收系数为 (0.650, 1.881, 0.085)×10⁻⁶ m⁻¹，
  对应 680、550、440 nm。查找表的 A 通道是沿太阳方向的臭氧柱。视线方向的臭氧用两段柱量之差 C(p, −d) − C(入口, −d) 计算，不另做积分。
- 查找表按 (参数, 半径) 缓存，最多 8 项，首次构建约 110–126 ms（CPU）。导出的 `atmosphereTableSeconds` 记录最近一次构建的耗时（秒）。

**结果**　CPU 移植的天顶线性辐亮度（单测 §7）：

| 太阳高度 | 单次 | 加多次散射 | 加多次散射与臭氧 |
| --- | --- | --- | --- |
| −4° | (3.21, 3.29, 2.71)×10⁻⁴ | (3.95, 4.63, 4.93)×10⁻⁴ | (2.98, 1.99, 4.74)×10⁻⁴ |
| −8° | 约 10⁻³⁶ | | (1.63, 1.17, 3.95)×10⁻⁶ |
| 45° | | 天顶提高 25–50% | |

渲染：站在赤道 1 km 高处向西看，太阳在地平线下 4°，曝光 400。表中为不同仰角行的平均颜色：

| 仰角 | 修改前（单次） | 仅多次散射 | 仅臭氧 | 二者都开 |
| --- | --- | --- | --- | --- |
| 60° | 亮度 162.6，灰绿 [157,165,156] | 174.5 | 116.1 | 128.9，蓝紫 [144,120,173] |
| 25° | 225.9 | 228.9 | 199.9 | 205.4 [217,200,225] |

臭氧吸收绿光和红光，所以晨昏天空变蓝，亮度降低，与臭氧 Chappuis 带使晨昏天空偏蓝的解释一致（Hulburt 1953）。多次散射使天空变亮。
在太空中看晨昏带（曝光 64），0..−6° 的亮度从 119.2 降到 102.8，−6..−12° 从 9.7 降到 9.5。
RTX 单帧：太空视角 0.140 → 0.180 ms，地面视角 0.134 → 0.176 ms；SwiftShader 分别为 255 → 393 ms 和 83 → 159 ms。

## 无 WebGL 时的回退

| 能力 | 回退 |
| --- | --- |
| 1 日食中的空气 | Three 路径需要 WebGL。Canvas 圆盘保留原有的地面日食衰减，散射外壳没有改动 |
| 2 色调映射 | `shoulderToneMap(rgb)` 是同一曲线的 CPU 实现，Canvas 宿主可以逐像素调用 |
| 3 对数显示 | Canvas 圆盘使用相同公式（`fieldOf` 读取 `field.shake`），图例和探针使用 `logFieldScale` |
| 4 点光源 | Canvas 圆盘通过 `addPointIrradiance` 实现，审计中的 `fireball-canvas` |
| 5 冷却 | 纯 CPU，与渲染后端无关 |
| 6 潮汐形体 | 只有 Three。圆盘和 Canvas 仍是球体，见「限制」 |
| 7 多次散射与臭氧 | 只有 Three。查找表在 CPU 上构建，不依赖 WebGL 扩展 |

## 跨线需求

- **Solar**：日食时不必再关掉空气（`setEclipse` 已经遮挡散射）。可以用 `useShoulderToneMapping(renderer)` 替换 Neutral；
  要让晨昏天空更真实，可以用 `setAtmosphere(EARTH_ATMOSPHERE_FULL)`，首次调用需在 CPU 上花约 120 ms 构建查找表。
- **Doomsday**：
  - 火球与熔融碎块用 `createPointLights` 传给圆盘的 `pointLights`。
  - 碎块发光可改用 `radiativeCooling(...).glow(t)` 代替 exp(−age/τ)。
  - 震动显示设为 `field.shake = SHAKE_LOG_SCALE`。
  - 潮汐瓦解前的拉长形体目前只有 Three 路径能画，圆盘尚不支持。
- **模拟线**：把 `radiativeCooling` 接到 `createImpactDebris` 的碎块寿命上，需要修改 `src/simulation`，不在本轮范围内。

## 限制

- 多次散射查找表按无遮挡的太阳计算。日食时只在每个积分点乘以局部可见度，没有影锥外散射进本影的光，所以本影中的天光略偏暗。
- 点光源不照亮云层、空气外壳和行星环。光源周围的空气也不发光。
- 潮汐形体只用于 Three。行星环的阴影使用形体的轴长，没有计入旋转。`radiusM` 需由宿主设为长半轴。
- 肩部色调映射的参数对整个页面固定，因为 Three 的着色器块是全局的。
- 视线方向的臭氧使用查找表的柱量之差，查找表分辨率为 64×32。靠近地平线 μ ≈ 0 的插值误差没有单独测量。
- 对数起伏是显示上的夸张，坡度不对应真实地面形变。
- 冷却模型只适用于白炽阶段，没有计入背景辐射、日照和大气对流。`crust` 模型假设内部充分对流。

## 验证

- 审计：`bun tests/realism/audit-0290.ts --label after|before [--src .local/base/src] [--software] [--only 场景]`。
  修改前的源码由 `git archive 7fcc2c7 src` 展开到 `.local/base`。数据包以只读方式引用 `D:\repo\orbcraft\public\packs`。
  RTX 5070 Ti（ANGLE D3D11）每个场景 60 帧，SwiftShader 每个场景 8 帧。GPU 时间来自 `EXT_disjoint_timer_query_webgl2`。
  截图在 `.local/render-0290/{before,after}/{hardware,swiftshader}/`，对照图在 `.local/render-0290/compare/`，均不入库。
- 默认不变：以下几组前后对照，所有像素的差别都不超过 1 个色阶，在两条路径上都成立：
  - 去掉遮挡体后的日食场景；
  - Titan 的不映射和 ACES 帧；
  - 修改后的仅单次散射帧对照修改前的晨昏帧。
- 单测：`tests/unit/render-0290.spec.ts` 覆盖上述七项，包括 CPU 移植的 `ocAirScatter`。
