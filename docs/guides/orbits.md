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

## 适用范围

固定椭圆轨道要求 `0 ≤ e < 1`。独立二体模式忽略多体摄动。两种模式均忽略光行时和自转轴进动。遮挡采用小视角平面圆盘相交，忽略临边昏暗、大气折射与地形。天空背景只采样视野中心方向，用观测站的未遮挡比例近似调光，未追踪月影在大气中的空间变化，也没有多次散射。画面光晕只辅助识别位置。不要用演示参数预测真实日食或潮汐。

时间控制与观测方式参考 [SpaceEngine 功能介绍](https://spaceengine.org/)。轨道平面位置与旋转约定参考 [JPL 行星近似位置算法](https://ssd.jpl.nasa.gov/planets/approx_pos.html)。本例未使用其行星参数表。
