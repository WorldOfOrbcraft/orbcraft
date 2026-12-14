# 轨道与地表光照 · 开发版

[模拟入口](world.md#simulation) · [地图辅助线](map.md#guides)

在仓库中执行 `bun run dev`，打开 `/orbits.html`。中心对齐时，赤道站的恒星光盘完全被遮住。将纬度调整到北纬 15°，卫星因视差偏离光盘中心，直射辐照度随之上升。时间轴可以跳转 24 小时内的任一秒。J 切换方向，K 减速，L 加速，空格暂停或继续。输入控件聚焦时保留其原有键盘操作。

## 在同一时刻观测两颗天体

以下代码使用虚构参数。先在当前源码执行 `bun run build:lib`，再从仓库运行示例。0.22.0 发布包不含这些函数。

```ts
import { ellipticOrbit, surfaceObserver, stellarOccultation, groundIrradiance } from '@dajiaohuang/orbcraft/simulation'

const orbit = ellipticOrbit({ semiMajorAxisM: 3.7e8, eccentricity: 0, mu: 4e14 })
const t = 0
const observe = surfaceObserver({ periodS: 86400, tiltDeg: 23 }, t, [0, 0], 6.4e6)
const star = observe([1.47e11, 0, 0])
const satellite = observe(orbit.at(t).positionM)
const { fraction } = stellarOccultation(star, 7e8, satellite, 1.9e6)
console.log(fraction, groundIrradiance(star, 3.8e26, fraction)) // 1, 0
```

- **轨道**。`mu` 为引力常数乘以两体质量之和，单位 m³/s²。长度用米，速度用米每秒。用同一历元的有符号秒数查询状态，倒放和跳转不需要保存每一帧。倾角、升交点经度、近心点幅角和历元平近点角均用度，缺省为零。
- **参考系**。右手系以 XY 为参考平面，+Z 指北。先绕 X 倾斜自转轴，零时刻本初子午线默认为朝向 +X。负自转周期表示逆转。传给 `observe` 的向量由行星中心指向目标。若已知行星相对恒星的位置，先取反。示例页随时间更新这两个天体的相对位置。
- **地图**。`star.subpoint` 是球面直射点，可传给 `guides` 下的 `terminator`。`star.altitudeDeg` 使用地表观测者到恒星的方向，包含有限距离视差。两者在近距离下对应不同的观察原点。
- **光照**。`fraction` 是均匀星盘被遮挡的面积比例，独立于地平线。水平直射辐照度以 W/m² 表示，按距离平方反比、太阳高度正弦和未遮挡比例计算。恒星中心落到地平线以下时输出零。

## 比较引力模型、潮位和大气

1. 在赤道点击「近黄昏」。切换「三体引力」与「独立二体」，比较同一时刻的卫星位置。位置差是两条行星中心相对位置向量之差的长度，包含积分误差。零时刻两种模型共用初始状态。
2. 拖动时间查看「平衡潮位」。赤道站随行星自转，恒星与卫星产生的二阶潮位相加。移到其他纬度后，地表法线和两颗天体的夹角都会变化。
3. 点击「大气开启」可暂停并关闭散射和消光，再点一次恢复。对照同一时刻的绿光透过率，观测站到卫星中心的距离应保持不变。该值只反映大气路径，日食遮挡单独计算。真空水平直射辐照度不含大气衰减。画面采用归一化 RGB 和显示曝光，不能从画面颜色推算绝对辐照度。

### 从模拟入口独立调用

```ts
import { advanceGravity, equilibriumTideM, skyScattering } from '@dajiaohuang/orbcraft/simulation'

const [planet, satellite] = advanceGravity([
  { mu: 3.95e14, positionM: [0,0,0], velocityMps: [0,0,0] },
  { mu: 5e12, positionM: [3.7e8,0,0], velocityMps: [0,1040,0] }
], 60, 10)
const [x,y,z] = satellite.positionM.map((v,i) => v - planet.positionM[i])
const tide = equilibriumTideM(6.4e6, 9.64, [1,0,0], [
  { mu: satellite.mu, positionM: [x,y,z] }
])
const sky = skyScattering({
  radiusM: 6.4e6, heightM: 80000,
  rayleighScaleM: 8000, aerosolScaleM: 1500,
  rayleighRGB: [5.8e-6,13.5e-6,33.1e-6], aerosolPerM: 1.4e-5, asymmetry: 0.76
}, 5, 30, 90)
console.log(tide, sky.radiance, sky.transmittance)
```

- **引力**。每个物体的 `mu` 为自身的 Gm，设为零可表示无反作用的示踪粒子。采用固定步长 velocity Verlet，负步长可倒推。每步的配对计算量与天体数平方成正比。示例按正负两个方向每 120 秒缓存一次状态，跳转时从靠近历元的一端补足余下秒数。近距离飞越需减小步长并比较收敛性。未处理碰撞、合并及相对论效应。参见 [REBOUND 积分器分类](https://rebound.hanno-rein.de/)。
- **潮汐**。`equilibriumTideM` 接收天体半径、表面重力、地表外法线和同一坐标系下的引潮天体相对位置。每项为 GmR²(3cos²ψ−1)/(2gd³)，单位米，零点为球面平均值。假定刚性天体上的全球平衡海洋，忽略海岸、海深、相位延迟、耗散与固体响应。参见[平衡潮推导](https://courses.seas.harvard.edu/climate/eli/Courses/EPS131/Sources/more/Tides/equilibrium-tides.pdf)。
- **天空**。`skyScattering` 的三个角依次为恒星高度、视线高度和相对方位角，单位度。沿视线和入射路径分别积分指数密度，包含行星遮光、瑞利散射与 Henyey–Greenstein 气溶胶相函数。返回每单位入射辐照度的线性 RGB 辐亮度及视线透过率。默认两条路径各 24 个中点样本，可选 1–256。接近地平线时可提高采样数比较结果。参见 [Bruneton 大气散射计算](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl.html)。

## 从引潮力到海流

观测页中的「平衡潮位」给出引潮势对应的全球平衡高度。「海盆中心潮位」则来自局部海水的运动。封闭海盆内只有引潮势的空间差异能驱动水流。两项读数的参考面和响应时间不同。

```ts
import { createOcean } from '@dajiaohuang/orbcraft/simulation'

const ocean = createOcean({
  width: 3, height: 2, cellM: 1000, gravityMps2: 9.8,
  depthM: [30, 25, 0, 30, 25, 20],
  coriolisPerS: 0.0001, dragPerS: 1 / 18000
})
const dt = Math.min(10, ocean.maxStepS)
for (let i = 0; i < 60; i++) {
  const force = 0.1 * Math.cos(2 * Math.PI * (i + 0.5) * dt / 43200)
  ocean.step(dt, [0, force, 0, 0, force, 2 * force])
}
const { levelM, eastMps, northMps } = ocean.snapshot()
console.log(levelM[0], eastMps[0], northMps[0])
```

- **网格**。局部平面正方形网格，行从南向北，列从西向东。与北行在前的高程栅格对接时要翻转行序。水深为正，0 表示陆地。外边及陆地禁止通流。可在第二个参数传入初始水位，默认静水、零流速。
- **推进**。在格心保存水位，在东边和北边保存法向速度。每步使用中间时刻的平衡潮场，按四阶 Runge–Kutta 推进线性浅水方程。步长单位为秒，不超过 `maxStepS`。外部强迫变化快时还需缩短步长。快照是副本。交错网格原理见 [MITgcm 连续性方程](https://mitgcm.readthedocs.io/_/downloads/en/latest/pdf/#page=71)。
- **回放**。示例用 15 × 9 个虚构水格与陆格，每格 60 km，从时间轴起点前 12 小时起算，每 240 秒保存状态。倒放和跳转按相邻快照插值。换纬度或引力模型时重算历史。初始静水产生的暂态可能仍然存在。
- **边界**。该模型只求深度平均的水平速度和小振幅水位变化。固定海岸、固定科里奥利参数、线性底摩擦。未模拟三维分层、风应力、非线性平流、干湿转换或开放海域边界。

## 三维海洋环流

观测页默认使用三层海洋。暂停后，从表层切到 200–300 米，箭头切换到深层水平速度，底色仍表示海面变化。白框中的垂直速度取自所选层的上界面。三维模式使用阶梯海底、南北变化的东西向风应力和稳定分层。二维模式沿用原始水深与潮汐驱动，因此两种模式的差值同时包含地形与强迫的变化。

```ts
import { createCirculation } from '@dajiaohuang/orbcraft/simulation'

const ocean = createCirculation({
  width: 3, height: 2, layers: 3, wetLayers: [3, 3, 2, 3, 2, 0],
  cellM: 1000, layerM: 10, gravityMps2: 9.81, coriolisPerS: 1e-4,
  stabilityPerS2: 1e-4, viscosityM2ps: 0.02, bottomDragPerS: 0.001
})
const wind = { eastStressM2ps2: [0.0001, 0.0001, 0, 0.0001, 0, 0] }
for (let i = 0; i < 60; i++) ocean.step(Math.min(10, ocean.maxStepS), wind)
const s = ocean.snapshot()
console.log(s.levelM[0], s.eastMps[0], s.eastMps[6], s.upMps[6])
```

- **布局**。每列从海面向下有 `wetLayers[i]` 个等厚水格，0 为陆地。层号从 0 开始，数组下标为 `层号 × width × height + 行号 × width + 列号`。行号由南向北递增。只有 `levelM` 使用二维布局。水平速度位于东面和北面，`upMps` 向上为正，底部不透水。
- **强迫**。可传入初始水位和三维浮力扰动（m/s²）。每步的 `tideM` 和两项风应力均为二维场。风应力须先除以参考密度。稳定度为背景浮力频率的平方。垂向黏性传递水平动量，底摩擦作用在各水柱的底部。
- **范围**。这是局地、线性、静力平衡的 Boussinesq 模型。由连续性方程从底向上诊断垂直流速，浮力扰动通过静力压力梯度反馈到水平流速。使用固定海岸和科里奥利参数，未包含非线性平流、独立温盐输运、对流调整与全球球面海网。方程背景见 [MITgcm 海洋运动方程](https://mitgcm.readthedocs.io/en/latest/overview/eqn_motion_ocn.html)。

## 球面多次散射

观测页默认沿球面光路反向追踪，每通道 128 条路径，地表反照率 0.1。切换「分层近似」可使用下节的低成本模型。两者对地表反射的处理也不同。以下示例从距地面 400 km 的轨道看向切点高度约 10 km 的大气边缘。

```ts
import { sphericalScattering } from '@dajiaohuang/orbcraft/simulation'

const radiusM = 6.4e6, observerAltitudeM = 400000
const view = -Math.acos((radiusM + 10000) / (radiusM + observerAltitudeM)) * 180 / Math.PI
const sky = sphericalScattering({
  radiusM, heightM: 80000, rayleighScaleM: 8000, aerosolScaleM: 1500,
  rayleighRGB: [5.8e-6, 13.5e-6, 33.1e-6], aerosolPerM: 1.4e-5, asymmetry: 0.76
}, 20, view, 0, {
  observerAltitudeM, groundAlbedo: [0.12, 0.15, 0.09],
  orders: 6, samples: 48, paths: 1024, seed: 7
})
console.log(sky.radiance, sky.transmittance, sky.byOrder, sky.standardError)
```

角度依次为观测者当地恒星高度、视线高度和相对方位角，单位为度。负视线高度指向地平线以下。光线可穿过大气、击中地表或直接进入太空。`transmittance` 只描述沿视线到首个边界的大气透过率。地表默认为黑色，支持逐通道漫反射。

首次散射确定性积分。后续每段重新求球面交点、光学深度和恒星可见性，按瑞利与 Henyey–Greenstein 相函数采样新方向。地表反射也计为一次相互作用。参考 [PBRT 体散射积分](https://pbr-book.org/4ed/Light_Transport_II_Volume_Rendering/Volume_Scattering_Integrators) 与 [Bruneton 球面光路](https://ebruneton.github.io/precomputed_atmospheric_scattering/atmosphere/functions.glsl.html)。

默认每通道 256 条路径，每段 24 个积分区间，最多 4 阶。固定种子可复现。增加路径数减少随机噪声，增加区间数检查光学深度离散误差，增加阶数检查截断误差。`standardError` 只估计高阶路径采样的标准误差，单路径时无法估计。大气按高度分布，采用三通道和远处点光源，忽略折射、偏振、云层与地形遮挡。球面几何不消除这些近似。

## 分层近似与逐阶输出

在「近黄昏」暂停，切换散射阶数。高阶散射增加天空漫射光，同一视线的直射透过率保持不变。绿光占比是第二阶起的辐亮度之和除以总辐亮度。无光或关闭大气时显示横线。

```ts
import { multipleScattering } from '@dajiaohuang/orbcraft/simulation'

const result = multipleScattering({
  radiusM: 6.4e6, heightM: 80000,
  rayleighScaleM: 8000, aerosolScaleM: 1500,
  rayleighRGB: [5.8e-6, 13.5e-6, 33.1e-6], aerosolPerM: 1.4e-5, asymmetry: 0.76
}, 5, 30, 90, 4, 48)
console.log(result.byOrder, result.radiance, result.transmittance)
```

前三个角的含义与 `skyScattering` 一致，随后是总阶数（1–16，默认 4）和采样数（1–256，默认 24）。`byOrder[0]` 完全沿用单次散射。高阶项采用分层大气近似，用八个方向余弦采样传播上一阶的角平均源项。入射和最终出射光路考虑球面曲率，层间漫射传播使用平行平面，按各向同性重新分配光能。地面为黑色吸收边界。结果为线性 RGB，未计地面反射和偏振。参考 [6S 逐次散射方法](https://salsa.umd.edu/files/6S_Manual_Part_2.pdf#page=78)。

## 适用范围

固定椭圆轨道要求 `0 ≤ e < 1`。独立二体模式忽略多体摄动。两种模式均忽略光行时和自转轴进动。遮挡采用小视角平面圆盘相交，忽略临边昏暗、大气折射与地形。天空背景只采样视野中心方向，用观测站的未遮挡比例近似调光，未追踪月影在大气中的空间变化。画面光晕只辅助识别位置。不要用演示参数预测真实日食或潮汐。

时间控制与观测方式参考 [SpaceEngine 功能介绍](https://spaceengine.org/)。轨道平面位置与旋转约定参考 [JPL 行星近似位置算法](https://ssd.jpl.nasa.gov/planets/approx_pos.html)。本例未使用其行星参数表。
