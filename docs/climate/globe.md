# 行星气候正射球面渲染器

`renderClimateGlobe` 把一个 `ClimateWorld` 和它的 `ClimateState` 画成正射投影的球面，输出 **直通 alpha（非预乘）的 RGBA** 字节，第 0 行在上，可直接做 `ImageData`。它只用 CPU，不需要 DOM、GPU 或任何地球数据集，对半径、重力、气体、液体和轨道都不设默认的地球值。

从 `@dajiaohuang/orbcraft/simulation/planet-climate` 导入。

```ts
import {renderClimateGlobe} from '@dajiaohuang/orbcraft/simulation/planet-climate'

const rgba = renderClimateGlobe(world, state, {
  width: 640, height: 640,
  longitudeDeg: 20, latitudeDeg: 15,       // 视图中心，东经为正、北纬为正
  cloud,                                   // 可选，Float64Array，0..1
  vectors: 'both', airEastMs, airNorthMs, oceanEastMs, oceanNorthMs
})
ctx.putImageData(new ImageData(rgba, 640, 640), 0, 0)
```

需要图例数据、太阳位置或缓存命中信息时用 `renderClimateGlobeDetailed`，它返回 `{rgba, info}`。反复出图时传 `out`（长度 `width*height*4` 的 `Uint8ClampedArray`），渲染器就地写入并原样返回它。

## 约定

- 网格就是 `planetClimate.ts` 的等面积网格：经度与 sin(纬度) 等距，自北向南，格心取样。经度东正，纬度北正，单位度；距离、高程用米。
- `rollDeg` 是画面绕视线的逆时针旋转，默认 0（北在上）。
- 球半径为 `radiusFraction`（默认 0.9）乘半幅短边，外圈留给临边辉光。
- 太阳方向默认由轨道、自转和 `state.timeS` 算出：太阳赤纬来自 `solarLongitudeAt` 与倾角；日下点经度为 `initialLongitudeDeg − 360·(t/solarDayS 的小数部分)`，`solarDayS` 为 `null` 时锁定在 `initialLongitudeDeg`。可用 `sunLongitudeDeg`、`sunLatitudeDeg` 覆盖。`dailyMean` 为真的世界也按这个瞬时方向打光，这只影响画面，不影响气候量。
- 输入只读。渲染器不改世界、状态和任何传入数组。

## 渲染内容

投影只算一次：每个像素的 `s=(经度+180)/360` 与 `t=(1−sin纬度)/2` 以 `Float32` 缓存，与网格尺寸无关；键是画面尺寸、球心、半径、视图经纬度和滚转，保留最近 3 组。换状态、换模式、换太阳都复用同一份投影（`info.projectionCached`）。每次调用再按格子建一次 14 通道的 `Float32` 平面，像素循环对四个相邻格子双线性取样，没有逐像素分配。

### `mode: 'surface'`（默认）

- **地形与光影**：用相邻格子的高程做中心差分得坡度（东向距离 `R·cosφ·2π/宽`，北向距离 `2R/(高·cosφ)`），按太阳在局地东、北、上方向的分量算出相对平地的明暗增量，叠到逐像素的朗伯项上。`reliefExaggeration` 默认 `'auto'`：把非水面的均方根坡度映射到约 0.4，限制在 1 到 60 倍，实际倍数在 `info.reliefExaggeration`。这是显示用的垂直夸张，不改高程。
- **陆地**：按未被水覆盖格子的 2%–98% 高程分位数取色调，线性反射率为 `column.albedo`；无气体的天体把色调去饱和到 15%，显示为灰色岩面。
- **液体**：`column.ocean` 为真且 `liquid > 0` 的格子是液面。颜色从浅到深随 `seaLevelM − elevationM` 以 `liquidDepthM`（默认 2500 m）为尺度过渡；海岸线用对水面掩膜的平滑阈值抗锯齿。太阳在视线附近时有镜面高光。
- **冰**：`clip(ice / volatile.coverKgM2)` 为覆盖度，亮度取该列 `volatile.iceAlbedo`，海冰与陆冰同样处理，冰面不加地形增量。
- **自发光**：表面温度高于 700 K 的格子按温度加红到白的发光，夜侧可见；低于 700 K 没有任何贡献。
- **云**：有 `cloud` 就用它；没有时用湿度代理（见限制）。云在大气之前合成，云面亮度由 `planet.cloudAlbedo` 决定。
- **大气与临边**：光学厚度 `τ = scatteringM2kg·p/g + 气体 shortwaveM2kg·p/g + hazeDepth`，`scatteringM2kg` 默认 1e-5 m²/kg。地表透射 `exp(−τ/cosθ)`，其余部分按 `1−透射` 加上日照可见度调制的散射光；晨昏线附近散射光偏暖。球外的临边辉光高度由 `R_gas·T/(M·g)` 的标高放大 `limbExaggeration`（默认 3）得到，`T` 取各列气温平均、`M` 默认 0.029 kg/mol。无气体（`pressurePa=0`）时没有辉光，也没有云（除非 `clouds: true`）。极厚大气（如 τ 很大）会盖住地表，这是数据本身的结果。
- **晨昏线**：平滑的朗伯项加夜侧 `ambient`（默认 0.035）。

### 标量模式

`temperature`、`airTemperature`、`iceCover`、`iceMass`、`liquid`、`vapor`、`humidity`、`elevation`、`albedo`、`insolation`（`climateSun`，随 `timeS` 变化）、`cloud`、`airSpeed`、`oceanSpeed`、`field`（调用方给的数组）。

调色板：`inferno`、`viridis`、`coolwarm`、`blues`、`gray`、`terrain`，也可传 sRGB 节点数组。调色板是对常见色标的分段线性近似，不是原版查找表。色标范围默认取数据最小值与最大值，常量场取 ±0.5；用 `range` 固定它，便于逐帧对比。无数据（非有限值）的格子用 `noDataRgb`。数据颜色上叠 `shading`（默认 0.5）比例的地形与晨昏线明暗，设 0 则只显示数据。`coastlines`（标量模式默认开）画水面掩膜的细轮廓。`temperatureUnit: 'C'` 只改图例标签。

图例用 `legend: true | 'bottom' | 'top' | 'left' | 'right'` 画进图里：色条、刻度、单位，字体是内置 3×5 点阵，只含数字、`.-+e` 和几个单位字母。需要自己排版时读 `info.legend`（范围、刻度、256 项 sRGB 查找表），并设 `legend: false`。

### 向量

`vectors: 'air' | 'ocean' | 'both'`，需要对应的东、北分量对，单位 m/s，顺序同 `world.columns`。箭头排在以球心为中心的交错网格上（`vectorSpacingPx`，默认约 R/9），按格子的东、北基向量投到屏幕再按滚转旋转，所以朝向和近临边的透视缩短都是真的；背面和近临边不画。海流箭头只画在液面格子上。长度：风速达到 `vectorScaleMs` 时为间距的 0.9 倍，超过时最多 1.25 倍；默认取该场的 95 分位，实际值在 `info.vectorScaleMs`。气和海各用各的标尺，箭头长度不可跨场比较。

## 选项一览

`width`、`height`（必需，整数，1 到 16384）、`longitudeDeg`、`latitudeDeg`、`rollDeg`、`radiusFraction`、`mode`、`field`、`fieldLabel`、`fieldUnit`、`palette`、`range`、`temperatureUnit`、`legend`、`airEastMs`、`airNorthMs`、`oceanEastMs`、`oceanNorthMs`、`cloud`、`vectors`、`vectorScaleMs`、`vectorSpacingPx`、`airVectorRgb`、`oceanVectorRgb`、`sunLongitudeDeg`、`sunLatitudeDeg`、`seaLevelM`、`reliefExaggeration`、`shading`、`ambient`、`exposure`、`atmosphere`、`clouds`、`glint`、`coastlines`、`cloudGain`、`scatteringM2kg`、`meanMolarMassKgMol`、`limbExaggeration`、`atmosphereRgb`、`liquidRgb`、`deepLiquidRgb`、`liquidDepthM`、`noDataRgb`、`background`（RGBA，alpha 0 到 1，默认透明）、`out`。类型与注释见源码。

参数不合法时抛 `RangeError`：尺寸、视图纬度超过 ±90°、数组长度不等于 `width*height`、向量缺一半、`field` 或向量模式缺数据、固定 `range` 不递增、`out` 长度不对。

## 证据

`tests/unit/climate-globe.test.ts` 用手写的合成世界（常数不对应任何真实天体）检查：

- 输出长度、确定性、输入不被修改，球盘外透明、背景合成；
- 东正、北正：日下点在 +90°/−90° 经度分别照亮右半/左半，北纬 80° 的太阳照亮上半，滚转 90° 后移到左侧；视图中心跟随经纬度，水陆位置正确；
- 地形光影随太阳方向翻转，平地不出现明暗差；
- 临边辉光只在有气体时出现，更厚的气体光学厚度更大，且只在向阳侧；
- 云场逐格生效，长度不符报错，无气体时默认忽略云；
- 海冰变亮、高温格子在夜侧发红光；
- 标量模式的色标首尾与图例范围、`°C` 换算、固定范围；图例只在要求时画进图里且不碰顶部像素；
- 向量：东向箭头的箭头端在右，西向在左，北向朝上，滚转 90° 后东向朝上，海流只出现在水面上，缺分量对时报错；
- 投影缓存命中、`out` 缓冲就地写入、太阳位置随 `timeS` 和锁定自转变化；
- 小天体（半径 200 km、重力 0.3）与气态大气（1e8 Pa）都能画到极点视角，没有非有限值。

2026-12-21 在本机用 Bun 对一个合成的 180×90 世界出图（640×640），共四次独立进程的冷启动单次测量：地表加空气向量约 153 ms，纯温度模式约 125 ms，两次不带向量的地表图约 90 ms 与 83 ms（后一次是无气体天体）。每次都含建平面与投影。这些没有重复统计，没有记录 CPU 型号，也没有和其他实现对照，不应当作基准。没有在手机、浏览器或 Worker 里测过。

## 限制

- **这是显示，不是物理求解。** 光照是朗伯加平滑晨昏线，没有多次散射、没有影子（地形、云和环都不投影）、没有折射、没有大气层内的路径积分。散射色、光学厚度的散射系数、临边高度的放大倍数都是展示参数，默认值只是分子气体量级的假设，不是对某个大气的结论。
- **云默认是代理。** 没有给 `cloud` 时，云量是 `smoothstep(0.55, 1.05, 相对湿度)`，相对湿度 = `vapor / (饱和蒸气压 / g)`，饱和蒸气压按 Clausius–Clapeyron 用 `airK` 算。它只反映水汽柱接近饱和的程度，不是云微物理，也不含云的垂直结构。`cloudOpacity ≤ 0` 或没有凝结物时代理为 0；传入 `cloud` 则以它为准，渲染器不检查它是否与状态一致。
- **液面判定很粗。** 只有 `column.ocean && liquid > 0` 才画成液面；陆地上的 `liquid`（湖、土壤水）不单独显示，只在 `liquid` 模式里能看到。液体颜色是可配置的“类水”默认，不随凝结物种类自动变化。
- **高程基准未知。** 水深色按 `seaLevelM − elevationM`（`seaLevelM` 默认 0）估计；高程基准不同的世界要自己设。
- **地形精度受网格限制。** 坡度来自格距，近极点按 `cosφ ≥ 0.03` 截断，并把坡度限制在 3；双线性取样使海岸比格子更平滑，但不会比格子多出信息。
- **分辨率相关。** 小球（`radiusFraction` 小）上海岸细线、箭头和图例会因像素太少而消失；图例太大放不进画面时直接不画。
- **字体。** 点阵字体不含完整字母表，`fieldLabel` 目前只进 `info.legend`，不画到图上；单位里不在表中的字符会被跳过。
- **投影缓存没有失效条件以外的保护。** 它与世界无关；位置以 `Float32` 存，约 1e-7 相对精度，对 16384 像素以内的画面足够。
- **自发光只覆盖 700 K 以上的表面温度，**且是简化的色温曲线，不是 Planck 辐射积分。
- **没有地球数据。** 本渲染器不带任何真实天体的高程、海岸或云图；演示图里的地形是正弦噪声合成。

## 数据类别

本渲染器显示三类内容，它们彼此不能互换：

- **模型状态与数据**：`ClimateWorld`、`ClimateState` 中的温度、冰、液体、水汽、高程、反照率、风、洋流，以及由它们直接得到的标量图。是否是科学数据取决于来源，渲染器不改变其性质。
- **作者设置**：色标、范围、夸张、散射系数、颜色、箭头标尺、`clouds`/`glint` 等开关。它们只影响画面。
- **示意**：湿度云代理、临边高度、辉光、高光、自发光色温。它们不是模拟结果，不能作为科学结论引用。
