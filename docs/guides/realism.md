# 行星写实渲染

[全库手册](../README.md) · [GPU 投影与行星绘制](gpu.md) · [Three 场景](scene.md) · [天体遮光](../eclipse.md)

0.49 给行星圆盘（`createPlanetDiscs` 的自然材质）、它的 Canvas 降级（`drawPlanetCanvas`、`rasterPlanetDisc`）和 Three 地球（`PlanetObject`）加了一组可选的物理光学：Rayleigh 与 Mie 散射的大气、Cox–Munk 海面、夜面发光、双流云层和带临边昏暗与大气折射的食。每一项都要显式打开。不传这些选项时，三条路径的着色器源码与 0.48 逐字节相同，SwiftShader 下的像素哈希也与 0.48 相同（见[默认输出](#默认输出不变)）。

物理模型、常数和出处写在各节里。作者设定（曝光、灯光增益、云顶高度等）和示意数据（测试里的灯光掩膜）会单独标明，不混作测量值。

## 最小示例

圆盘和 Canvas 共用 `PlanetDisc.realism`：

```ts
import {createPlanetDiscs, drawPlanetCanvas, type PlanetDisc} from '@dajiaohuang/orbcraft/gpu/planet-discs'
import {EARTH_ATMOSPHERE, createEmissionMask} from '@dajiaohuang/orbcraft/gpu/realism'

const lights = createEmissionMask({width: 2048, height: 1024, data: nightLightBytes}) // 宿主提供，库不附带
const disc: PlanetDisc = {
  x: 400, y: 300, radius: 240, light: [.86, .22, .46], natural: true, seed: 3, angle: 2.2,
  surfaceImage, opaqueSurface: true, surfaceWater: waterMask, cloudImage,
  realism: {
    radiusM: 6371e3,                         // 高度按此半径换算
    air: EARTH_ATMOSPHERE,                   // 1. 大气
    ocean: {windMs: 7},                      // 2. 海面（需要 surfaceWater）
    night: {mask: lights, gain: 3e5},        // 3. 夜面发光
    clouds: {topM: 4000},                    // 4. 云层（需要 cloudImage）
  },
  eclipse: field,                            // 5. 由 createEclipseField(…, {limbDarkening: .6}) 生成
}
createPlanetDiscs(canvas)?.render([disc], seconds)
drawPlanetCanvas(ctx, disc)                  // 同一模型的 CPU 版本
```

Three 地球按项设置，`null` 关闭：

```ts
import {PlanetObject} from '@dajiaohuang/orbcraft/three/planet'

planet.setPhotometry('solar').setAtmosphere()          // 0.28 起已有的散射大气
planet.setWaterMask(waterMask).setOcean({windMs: 7})
planet.setNightEmission({mask: lights, gain: 3e5})
planet.setCloudImage(clouds).setCloudLayer({topM: 4000})
planet.setEclipse(createEclipseField(1, sun, [moon], {limbDarkening: .6}))
```

设了 `realism` 的圆盘改用物理光度：太阳正射下的白色 Lambert 面辐亮度为 1，没有包裹光、夜面补光、示意光晕和雾。夜面除了发光体和被照亮的东西，都是黑的。`atmosphere` 滑杆在这种模式下不再画光晕，要用 `air`。省略某项时，这一部分仍按自然材质的画法。发光体（`emissive`）忽略 `realism`。

## 1. 大气：Rayleigh 与 Mie 单次散射

模型与 0.28–0.29 的 `atmosphereScatteringGLSL` 相同：沿视线做 Rayleigh 与 Mie 单次散射，太阳方向的光学厚度用 Chapman 函数的闭式近似，`EARTH_ATMOSPHERE_FULL` 等参数另用 64 × 32 的预计算表加入臭氧和多次散射。0.49 把它接到圆盘和 Canvas 上，并补了按气体成分生成参数的函数：

- 临边光：盘外到大气顶（`1 + topM / radiusM`）的天空沿整条视线积分 16 步，圆盘的绘制范围随之扩大。
- 日落色与晨昏带：地面上的太阳光乘以到该点的透射率（`ocAirSunTransmittance`），终止线一侧变红。终止线外还有大气散射的微光。SwiftShader 下 192 px 的圆盘上，终止线外 0.3°–3.4° 环带的显示值（0–255）为 14.7、15.3、14.8，无大气时为 5.8、4.8、4.2。终止线一侧临边的红蓝比是正午一侧临边的 1.13 倍（GPU）和 1.15 倍（Canvas）。
- 空气透视：从观察点到地面的散射光叠加，地面按透射率衰减。

`gasAtmosphere(gas, aerosol?)` 从气体性质算参数，单位均为 SI：

- 分子截面 σ(λ) = 24π³(n² − 1)² / (λ⁴ N_s² (n² + 2)²) · F_K（Bodhaine et al. 1999, J. Atmos. Oceanic Technol. 16:1854, 式 2）。空气折射率取 Ciddor 1996（Appl. Opt. 35:1566），King 因子取 Bates 1984 的拟合；CO₂ 的折射率和 King 因子取 Sneep & Ubachs 2005（JQSRT 92:293）。
- 标高 H = RT / (Mg)，光学厚度 τ = σ p N_A / (M g)。

| 量 | 本库 | 参考 |
| --- | --- | --- |
| 空气 σ(550 nm) | 4.511 × 10⁻³¹ m² | 4.513 × 10⁻³¹ m²（Bodhaine 1999 表 3） |
| 地球 τ_R(550 nm)，1013.25 hPa | 0.0969 | 0.0973（同上） |
| 地球 τ_R(440 / 680 nm) | 0.242 / 0.041 | |
| 地球 H（288.15 K） | 8.43 km | |
| 空气 n − 1（550 nm，15 °C） | 2.778 × 10⁻⁴ | 2.77 × 10⁻⁴（Ciddor 1996） |
| 火星 H（CO₂，610 Pa，210 K，g = 3.721） | 10.66 km | |
| 火星 τ_R(550 nm) | 0.0026 | |

`EARTH_ATMOSPHERE` 仍是 Bruneton & Neyret 2008 的系数（β_R = 5.8、13.5、33.1 × 10⁻⁶ m⁻¹），比上面从气体算出的值约高 15%，0.48 起的画面依赖它，所以没有改。`MARS_ATMOSPHERE` 是 CO₂ 加灰色尘埃：τ = 0.5（作者设定，晴朗季节的典型值），g = 0.7，单次散射反照率 0.937（Tomasko et al. 1999 在 965 nm 的值）。尘埃按灰色处理，所以画不出火星天空的黄褐色，这是已知的限制。

**数值误差**（`tests/unit/render-0490.spec.ts`，以 4096 步为参考，取 RGB 中最大的相对误差）：

| 用途 | 步数 | 最大误差 |
| --- | --- | --- |
| 临边，切点高 2–30 km | 16 | 2.7% |
| 太阳透射率（Chapman 闭式，太阳高度 0–90°） | 解析 | 光学厚度误差 < 2% |
| 空气透视，0.28 的均匀步长，太空俯视，太阳高 5° | 8 | 24%（斜视 80° 时 40%） |
| 空气透视，0.49 的分段积分 | 4 + 4 | 5.4% |
| 海面反射的天空，均匀步长 | 4 | 91% |
| 海面反射的天空，0.49 的分段积分 | 4 + 4 | 5.9% |

均匀步长只用一两个中点采样贴地的稠密空气，所以误差很大。0.49 的物理变体把贴地的射线在离地 0.7 个 Rayleigh 标高处分成两段，各 4 步，再按 L = L₁ + T₁L₂、T = T₁T₂ 拼接（`airGroundGLSL`、`cpuAirScatterGround`）。计算量与 8 步相同。Three 地球的空气透视是 0.28 的代码，为保持默认输出不变，没有改。

## 2. 海面：Fresnel、Cox–Munk 闪光与白浪

`ocean` 只作用于水体掩膜（`surfaceWater` 或 Three 的 `setWaterMask`）覆盖的像素。

- 闪光辐亮度 L = E · F(v·h) · p(z_u, z_c) · G / (4 μ_v cos⁴β)，E = π（显示约定）。斜率按 Cox & Munk 1954（J. Opt. Soc. Am. 44:838）的高斯分布，σ_u² = 3.16 × 10⁻³ U，σ_c² = 0.003 + 1.92 × 10⁻³ U。省略 `windAzimuthDeg` 时取总方差相同的各向同性分布。遮蔽项 G 用 Beckmann 表面的 Smith Λ（Walter et al. 2007 的有理近似）。
- Fresnel 用非偏振光的精确公式（Born & Wolf §1.5），水的折射率默认 1.34。正入射时为 0.0211，泰坦的液态甲烷可传 1.27。
- 白浪覆盖率 W = 2.95 × 10⁻⁶ U^3.52（Monahan & O'Muircheartaigh 1980），有效反射率 0.22（Koepke 1984）。7 m/s 时 W = 0.28%，15 m/s 时 4.1%。
- 有 `air` 时，海面按视角的 Fresnel 系数反射沿镜面方向积分的天空。

能量检查：太阳天顶角 30° 时，闪光的方向反照率 ∫L μ_v dΩ / (π μ₀) 在风速 2、7、15 m/s 下为 0.0224、0.0230、0.0236，与水面平均 Fresnel 反射率一致。风越小，峰值越高。SwiftShader 像素测试中，2 m/s 与 15 m/s 海面的闪光峰值（0–255）分别为：GPU 圆盘 222 与 135，Canvas 219 与 172，Three 211 与 150。

## 3. 夜面：城市灯光与热辐射

`night.mask` 是与表面影像同样配准的单字节掩膜（`createEmissionMask`，2∶1，北行在上，0–255）。库不附带任何地球夜光数据，宿主可自备，例如 NASA Black Marble（VNP46）。

- `kind: 'lights'`（默认）：每格辐亮度为 `radiance × mask × gain`，在太阳高度 +3° 到 −6° 的民用晨昏段逐渐亮起。默认 `CITY_LIGHT_RADIANCE` 取 VIIRS 日夜波段城市核心的 100 nW cm⁻² sr⁻¹（Elvidge et al. 2017），除以显示单位 1361/π W m⁻² sr⁻¹，约 2.3 × 10⁻⁶。颜色取 2700 K 黑体（作者设定）。这是量级而非定标：与日面同一曝光下看不见，和实际一样。要看夜景，可加 `exposure` 或 `gain`（约 10⁴–10⁵，作者设定）。
- `kind: 'thermal'`：掩膜值映射为 700–1450 K 的温度，辐亮度为 Planck 函数乘以发射率 0.95（玄武岩，Harris 2013），用的是熔岩热辐射同一套 `thermalRadiance`（physics/radiation）。1450 K 时红通道约为白色正午地面的 0.23，所以在昼面也能看到。

发光叠加在反射光之后，所以前方的云层和大气会照样遮挡它。

## 4. 云层：双流云顶与位移的云影

`clouds` 把云图当作一层位于 `topM`（默认 4000 m，作者设定）高度的平行平面云层。

- 反照率用 delta-Eddington 双流解（Joseph, Wiscombe & Weinman 1976；守恒散射层，Shettle & Weinman 1970，见 Liou 2002 §6.5）：R(τ, μ₀) = [(1 − g')τ' + (2/3 − μ₀)(1 − e^{−τ'/μ₀})] / [4/3 + (1 − g')τ']，其中 τ' = (1 − g²)τ，g' = g / (1 + g)。水滴取 g = 0.85（Hansen & Travis 1974）。
- 光学厚度从云图读出：把线性亮度当作太阳正射下的 R，在 μ₀ = 1 处用 4 步 Newton 法精确反解（凸函数，从厚云上界单调收敛，误差 < 10⁻⁹），上限 256。
- 云影：地面在太阳射线穿过云层的那一点取 τ。漫射光乘 1 − R，闪光的直射光乘 e^{−τ/μ₀}。云影因此偏离云本身，距离由云高决定。
- 云顶：在视线穿过云层的那一点取亮度 R(τ, μ)·μ，并乘以该高度的太阳透射率。云顶在地面已入夜后仍能看到太阳，直到下沉角 sin(dip) = √(h(2 + h)) / (1 + h)。透过云层的地面光乘以 1 − R(τ_v, μ_v)。

与 Monte Carlo 的对照（4 万光子，Henyey–Greenstein 相函数，g = 0.85）：

| τ | μ₀ | delta-Eddington | Monte Carlo |
| --- | --- | --- | --- |
| 2 | 1 | 0.097 | 0.090 |
| 8 | 1 | 0.356 | 0.359 |
| 8 | 0.5 | 0.539 | 0.559 |
| 32 | 0.7 | 0.777 | 0.779 |
| 64 | 0.3 | 0.912 | 0.916 |

## 5. 食：临边昏暗的半影与被折射进本影的光

`createEclipseField(radius, light, others, options)` 加了两个可选项。不用它们时，返回的仍是 0.48 的对象。

- `options.limbDarkening`：光源按线性定律 I(μ)/I(1) = 1 − u(1 − μ) 变暗，太阳在可见光取 `SOLAR_LIMB_DARKENING` = 0.6（Allen's Astrophysical Quantities §14.7）。日面分为 6 个等宽环带，每环用精确的平均亮度，遮挡面积用原来的圆盘重叠函数。与细网格直接积分相比，误差 < 0.01。半影边缘更暗、内侧更亮，本影不变。
- `EclipseBody.atmosphere`：遮挡体的大气把阳光折射进本影（Link 1956）。高度 h 处掠射的光线偏折 δ(h) = (n₀ − 1)√(2πR/H) e^{−h/H}，穿过的透射率为 T(h) = exp(−Σβ√(2πRH) e^{−h/H})。在距离 D 处，它落在离轴 ρ(h) = R + h − Dδ(h) 的位置。照度按 (R + h) T / (|ρ| ρ'(h)) 对环两侧求和，轴上用日面角半径 α 截断为 Dα。结果 E 与无遮挡部分合成为 v + (1 − v)E。

月全食的检查：月球位于地球后方 221 个月球半径。本影中心的 RGB 照度为 1.2 × 10⁻⁴、3.0 × 10⁻⁶、2.6 × 10⁻¹⁰（相对未遮挡的太阳），离轴 0.9 个月球半径处为 5.7 × 10⁻⁴（红）。这落在 Danjon 亮度等级 L2–L3 的量级。要看见它需要约 10³ 的曝光（`realism.exposure` 或渲染器曝光）。模型没有计入高阶散射、夜辉和臭氧 Chappuis 带，所以颜色偏红，缺少本影边缘的青蓝色。

## 曝光

`realism.exposure`（默认 1，作者设定）在色调曲线之前乘到辐亮度上。显示约定下，正午白色地面接近满幅。城市灯光的夜景约需 10⁴，月全食约需 10³–10⁴，和相机一样。Three 地球用渲染器的 `toneMappingExposure`。注意 Three 材质保留了 0.48 的夜面显示底光（0.2%），长曝光时它会盖过月食的红光。

## Canvas 降级

`rasterPlanetDisc` 和 `drawPlanetCanvas` 对设了 `realism` 的圆盘逐样本执行同一模型（`src/gpu/discs/canvasRealism.ts`，CPU 版大气 `cpuAirScatter`、`cpuAirSunTransmittance`）。显示曲线仍是 Canvas 自己的（ACES 加 2.0 伽马，GPU 是 2.2），所以两者色调和结构一致，但不逐字节相同。192 px 圆盘上，各特性 GPU 与 Canvas 的平均差为 2.7–6.0（0–255 刻度）。透镜和潮汐形体下，大气按球体处理。

## 默认输出不变

证据分三层：

1. 源码：`tests/unit/render-0490.spec.ts` 对 16 种自然材质变体、4 种预览、4 种基础圆盘、顶点着色器、Three 地表的顶点和片元、散射壳层以及三段共享 GLSL 计算 sha256，与 af893f3（0.47.0）逐一相等。Three 的物理选项只在打开时编进片元，关闭后源码回到原文。
2. 像素：`tests/browser/render-0490.spec.ts` 在 SwiftShader 下绘制自然圆盘、带食的圆盘、基础圆盘、两种 Canvas、Three 地球和带食的 Three 地球，FNV 哈希等于未改动源码的结果。Canvas 另有 4 个无图圆盘的单元测试，哈希与 .local/base 的旧源码相同。
3. 程序：物理变体是程序位 512，只有设了 `realism` 的圆盘才编译。链接完成前，圆盘先画自然材质，不等待。

## 帧开销

`tests/realism/audit-0490.ts`：地球 2048 px 影像、水体掩膜和云图，月食用月球。硬件为 RTX 5070 Ti（ANGLE D3D11），Windows 10，无头 Chromium。圆盘和 Three 为 768 × 768 的 GPU 时间（`EXT_disjoint_timer_query_webgl2`，60 帧中位数），Canvas 为 384 × 384 的 CPU 时间。“+ 大气”是物理光度加 `EARTH_ATMOSPHERE`，其余“+”行在此基础上再加一项。热辐射和月全食不带大气。“全部”为含臭氧表的大气加海面、夜面灯光、云层和食。

| 特性 | 圆盘 GPU ms | Canvas CPU ms | Three GPU ms |
| --- | --- | --- | --- |
| 0.47 源码，默认 | 0.033 | 43 | 0.174 |
| 0.49 源码，默认 | 0.034 | 34 | 0.191 |
| 物理光度，无大气 | 0.042 | 41 | 0.074 |
| + 大气 | 0.089 | 121 | 0.189 |
| + 大气（含臭氧、多次散射表） | 0.114 | 233 | 0.224 |
| + 海面 | 0.126 | 187 | 0.263 |
| + 夜面灯光 | 0.092 | 120 | 0.200 |
| 热辐射（无大气） | 0.047 | 39 | 0.085 |
| + 云层 | 0.094 | 149 | 0.212 |
| + 食（临边昏暗） | 0.129 | 161 | 0.255 |
| 月全食（折射，月球无大气） | 0.041 | 60 | 0.079 |
| 全部 | 0.239 | 469 | 0.471 |

两版默认场景在同一设备上的像素哈希相同：硬件上圆盘 `f9fae571`、Canvas `8f9e619c`、Three `e662520f`，SwiftShader 上为 `5402b640`、`8f9e619c`、`72a51846`。0.47 与 0.49 默认行的时间差在同机重复测量的波动之内。

物理变体在 D3D11 上首次链接约 10 s，自然材质约 3.5 s，编译期间圆盘画自然材质。SwiftShader 下（768 px）圆盘默认 195 ms、全部 405 ms，Three 默认 568 ms、全部 1049 ms。0.50 起按特性拆分程序，见下一节。

<a id="programs"></a>

## 按特性拆分的程序（0.50）

0.49 的物理变体只有一个程序（程序位 512），四种特性的代码都编进去，靠 uniform 分支开关。0.50 起，程序键的第 10–13 位记录圆盘实际用到的特性：大气 1、海面 2、夜面 4、云层 8。每个程序只编译用到的特性。没用到的特性，原来按 uniform 关闭时走的那条分支直接写进源码，所以像素不变。

- `realismPrograms: 'single'` 恢复 0.49 的单一程序。四种特性全开的源码与 0.49 逐字节相同：`tests/unit/render-0500.spec.ts` 对 32 种自然变体逐一比对 0.49.0 源码的 FNV 哈希。
- 圆盘自己的程序还没链接好时，如果已有一个特性更多、链接完成的程序，就先用它画，像素相同，因为多出的特性由 uniform 关闭。没有这样的程序时，先画自然材质。
- 场景中各圆盘的特性组合不同时，要编译的程序会多于 0.49。共用一种组合的圆盘仍共用一个程序。

**像素。** `tests/realism/link-0500.ts` 在 D3D11（RTX 5070 Ti）和 SwiftShader 上，对六个场景各画一颗 512 px 的地球：物理光度、加大气、大气加海面、大气加夜面、大气加云层、全部加食。`'single'` 与默认的按特性拆分在同一个上下文里绘制，像素哈希全部相同。

**链接时间。** D3D11 下，每次在全新的 Chromium 配置中链接一次（不复用程序缓存），三次取中位数，从 `linkProgram` 计到 `COMPLETION_STATUS_KHR`：

| 程序 | 无物理（自然材质） | 物理，无特性 | 大气 | 海面 | 夜面 | 云层 | 大气＋海面 | 大气＋云层 | 全部（0.49） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 贴图＋水体掩膜（地球） | 2 506 ms | 2 151 ms | 3 388 ms | 2 261 ms | 2 166 ms | 2 311 ms | 4 362 ms | 3 677 ms | 4 719 ms |
| 程序地貌（无贴图） | 10 564 ms | 9 320 ms | 12 560 ms | 10 266 ms | 9 599 ms | 9 789 ms | — | — | 15 667 ms |

**渲染器。** 用 `createPlanetDiscs({deferCompile: true})` 画一颗贴图地球，从第一次 `render` 计到没有待编译程序为止（D3D11，三次中位数）：

| 场景 | 0.49 单一程序 | 0.50 按特性 | 最长帧 |
| --- | --- | --- | --- |
| 物理光度 | 6 101 ms | 3 218 ms | 18 ms |
| 加大气 | 6 012 ms | 4 452 ms | 18 ms |
| 大气＋海面 | 5 944 ms | 5 411 ms | 18 ms |
| 大气＋夜面 | 6 071 ms | 4 467 ms | 18 ms |
| 大气＋云层 | 5 993 ms | 4 740 ms | 18 ms |
| 全部 | 6 297 ms | 6 137 ms | 18 ms |

等待期间没有长帧，两种方式都一样，因为 D3D11 有并行编译扩展。

剩下的链接时间大部分花在自然材质本身：程序地貌的自然材质单独就要约 10.5 s，四种特性只多出约 5 s；贴图材质约 2.5 s，四种特性多出约 2.2 s。曾试过阻止 FXC 展开大气 32 步积分的循环（循环上限加一个恒为 0 的 uniform 项），只开大气时 3 418 ms，与 3 388 ms 没有区别，所以没有采用。

## 限制

- 火星尘埃是灰色的，没有波长相关的单次散射反照率。
- 多次散射只在带表的参数里有（0.29 的近似）。圆盘的临边是单次加表。
- 云层是单层、平行平面、守恒散射，没有体积阴影和云的侧面。
- Three 地球的空气透视沿用 0.28 的均匀 8 步。圆盘和 Canvas 用分段积分。
- 月食折射忽略高阶散射和臭氧，颜色偏红。
- Canvas 对大气每个样本积分，384 px 圆盘约 0.2–0.3 s，适合静态图或预览，不适合动画。

## 导入参考

<a id="gpu-realism"></a>

### `@dajiaohuang/orbcraft/gpu/realism`

物理模型的参数、CPU 版本与 GLSL 片段：`PlanetRealism` 的各个字段、按气体算散射系数的 `gasAtmosphere`、海面 `oceanGlint`、发光 `addNightEmission`、云层 `cloudAlbedo`、食的 `eclipseLight`。圆盘在 `PlanetDisc.realism` 中使用它们，Three 地球通过 `setOcean`、`setNightEmission`、`setCloudLayer` 使用。

<!-- exports:start -->

<details><summary>展开 55 个导出名称</summary>

**运行时**

`AIR`、`AIR_GROUND_SPLIT`、`CITY_LIGHT_RADIANCE`、`CO2`、`EARTH_ATMOSPHERE`、`EARTH_ATMOSPHERE_FULL`、`EARTH_GAS`、`MARS_ATMOSPHERE`、`MARS_GAS`、`N2`

`SOLAR_LIMB_DARKENING`、`WHITECAP_REFLECTANCE`、`addNightEmission`、`airGroundGLSL`、`checkEmissionMask`、`checkRealism`、`cloudAlbedo`、`cloudLayerGLSL`、`cloudOpticalDepth`、`cloudUniforms`

`coxMunkSlopes`、`cpuAirScatter`、`cpuAirScatterGround`、`cpuAirSegment`、`cpuAirSunTransmittance`、`createEmissionMask`、`eclipseLight`、`eclipseLightGLSL`、`fresnelDielectric`、`gasAtmosphere`

`limbDarkenedOverlap`、`nightGLSL`、`nightUniforms`、`oceanGLSL`、`oceanGlint`、`oceanUniforms`、`prepareCpuAir`、`rayleighCrossSection`、`rayleighOpticalDepth`、`rayleighScattering`

`scaleHeightM`、`surfaceRefractivity`、`whitecapCoverage`

**仅类型**

`Aerosol`、`AtmosphereScattering`、`CasterAtmosphere`、`CloudLayer`、`CpuAir`、`EclipseOptions`、`EmissionMask`、`GasProperties`、`NightEmission`、`OceanSurface`

`PlanetGas`、`PlanetRealism`

</details>

<!-- exports:end -->
