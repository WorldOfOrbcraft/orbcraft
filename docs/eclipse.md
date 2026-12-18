# 天体投影与日食

在日照球面上显示月影、行星凌日或另一个球体造成的半影。颜色、云层和坡度使用同一遮光结果。自发光与撞击特效独立处理。这个模块只接收几何量，星历和照明时间由宿主提供。

## 接入

```ts
import {createEclipseField, eclipseVisibility} from '@dajiaohuang/orbcraft/three/planet'

// 三个半径和两组相对位置都用米，原点是受光球体的中心。
const field = createEclipseField(planet.planet.radiusM, localSun, localMoons)
planet.setPhotometry('solar').setLightDirection(sunDirection).setEclipse(field)
const visible = field ? eclipseVisibility(field, 0, 0, 1) : 1
```

1. 先在同一时刻和参考系中减去受光体中心的位置，再旋转坐标轴。半径与中心坐标使用同一长度单位。不要乘上画面为方便点选而放大的标记比例。
2. 光源和前景球都传 `{x,y,z,radius}`。场景只有远方平行光时，光源可传 `{x,y,z,angularRadius}`，其中方向无需归一化，角半径以弧度计。接收面上查询点的单位为受光体参考半径。
3. Three 的 `PlanetObject` 使用球体局部坐标，+X 为东经 90°，+Y 为北极，+Z 为本初子午线与赤道的交点。相机移动不会改变这组坐标。地图光照模式忽略遮光。
4. `@dajiaohuang/orbcraft/gpu/planet-discs` 提供同一接口。将 `field` 赋给 `PlanetDisc.eclipse`。它与 `disc.light` 同用相机坐标，+X 向右，+Y 向上，+Z 朝观察者。相机旋转时同步更新。视角透视与正射都以球面交点求半影。
5. 光源或前景体消失时传 `undefined`，避免保留上一帧的阴影。遇到未观测到的位置或半径时，调用者应跳过相应天体。

## 自定义地表

从 `@dajiaohuang/orbcraft/gpu` 引入 `eclipseGLSL`、`eclipseUniformNames`、`bindEclipse`。片元着色器在精度声明之后插入 `eclipseGLSL`，日光项乘上 `ocVisibility(position)`。其中 `position` 为相对球心的位置，单位为参考半径。地图使用椭球时，先把地理纬度对应的法线转换为表面点。倾斜地形的着色法线不能用于定位月影。

```ts
const locations = Object.fromEntries(eclipseUniformNames.map(name => [name, gl.getUniformLocation(program, name)])) as Record<typeof eclipseUniformNames[number], WebGLUniformLocation | null>
gl.useProgram(program)
bindEclipse(gl, locations, field)
```

切换到没有遮挡物的地表时也要执行 `bindEclipse(gl, locations, undefined)` 清除计数。Canvas 可以调用 `eclipseVisibility` 得到相同的透光比例。地图上的遮挡面积读数取一减去这个比例，与保留暗部层次的显示亮度分开计算。

## 近似与校验

先用受光球与光源球的公共外切线剔除不可能相交的球。对表面点分别求光源和遮挡物的视角半径，中心距由两方向叉积模与点积的双参数反正切计算。以均匀亮度圆盘的交叠面积得到可见比例。太阳角径较小时适合显示，贴近巨大光源时偏差会增大。没有光行时修正、引力偏折、临边昏暗、大气折射或地形投影。位置的时标、视位置修正和垂直基准由宿主决定。

每颗受光体最多保留四个候选，按最大可能视半径筛选，多余数量写入 `omitted`。同一像素被多个前景体遮挡时取遮光最多的一颗。交叠的本体、前景碎片和环不作为球形遮挡物，环影有独立的采样模型。几何结果适合场景展示，精确食甚时刻和接触点请查询星历。

`rtk proxy bun test tests/unit/eclipse.spec.ts` 在找到共享光照文件时，用 WGS84 椭球上的两组地理位置核对 [NASA 2024 年日全食中心线](https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2024Apr08Tpath.html)（18:54 UT）与 [2023 年日环食中心线](https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2023Oct14Apath.html)（17:30 UT）。可通过 `ORBCRAFT_EARTH_LIGHTING` 指定文件。另有平行光、遮挡上限、角面积、坐标轴和单位缩放测试。

设置 `ORBCRAFT_DISC_WEBGL=1` 后运行 `rtk proxy bun test tests/unit/eclipse-webgl.spec.ts`，在真实浏览器回读遮挡前后、横向过境、镜头旋转和取消时的像素。默认用 SwiftShader，Windows 硬件可另设 `ORBCRAFT_DISC_ANGLE=d3d11`。
