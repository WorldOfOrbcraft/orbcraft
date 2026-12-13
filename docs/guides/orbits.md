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

## 适用范围

固定椭圆轨道要求 `0 ≤ e < 1`。演示将两组二体运动叠加，忽略多体摄动、光行时和自转轴进动。遮挡采用小视角下的平面圆盘相交，忽略临边昏暗、大气折射、散射和地形。画面光晕只辅助识别位置。不要用演示参数预测真实日食。

时间控制与观测方式参考 [SpaceEngine 功能介绍](https://spaceengine.org/)。轨道平面位置与旋转约定参考 [JPL 行星近似位置算法](https://ssd.jpl.nasa.gov/planets/approx_pos.html)。本例未使用其行星参数表。
