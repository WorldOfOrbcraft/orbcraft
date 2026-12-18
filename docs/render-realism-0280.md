# 星球画面真实感（0.28）

本轮审计了两条星球渲染路径的真实感：游戏用的自然材质圆盘（`src/gpu/discs/natural.ts`，无 WebGL 时退回
`src/gpu/discs/canvas.ts`），以及 Solar 用的 Three 球面（`src/three`）。审计用同一视角、同一时刻、同一份数据，
在 RTX 5070 Ti（ANGLE D3D11）和 SwiftShader 上各渲染一次，再挑出最不真实的地方修正。数据包只读引用，没有改动。

## 审计结论

| # | 位置 | 问题 | 处理 |
| --- | --- | --- | --- |
| 1 | Three `createAtmosphere` | 固定颜色的加色边缘，与太阳方向无关。夜面同样发亮，在球外画出一圈硬边蓝环。地面没有空气透视，晨昏线处的阳光不变红。 | 新增 `PlanetObject.setAtmosphere`，用物理单次散射替代 |
| 2 | Three 地表材质 | 海面没有镜面反射和菲涅耳项，日下点附近的海洋和陆地一样是纯漫反射。 | 新增 `setWaterMask`，按 Cox–Munk 宽度画太阳耀斑 |
| 3 | Three 地表材质与行星环 | 着色器没有包含 `tonemapping_fragment`，宿主设置的 `renderer.toneMapping` 和曝光不起作用，亮环与高光直接截断。 | 材质、环和散射外壳都跟随宿主色调映射 |
| 4 | 圆盘与 Canvas 的海面高光 | GGX 宽度 α ≈ 0.026–0.04，只有真实海面的五分之一左右，日下点变成一个过曝白点。 | 开阔水面改用 Cox–Munk 宽度和归一化的微表面反射 |
| 5 | 圆盘夜面补光 | 夜面保留约 6% 至 10% 的补光，大陆轮廓可见。真实夜面在没有月光时接近全黑。 | 未改，属于游戏的可读性取舍，见下文跨线需求 |

没有发现需要修改的气态行星条带、行星环投影和云影问题：圆盘的条带、环的光学深度、环与星球互投阴影已有实现。
Three 路径的云层与云影沿用 `cloudImage` 的薄壳模型。

## 1　大气散射与晨昏线

**模型**　指数分布的 Rayleigh 与 Mie 大气包在球外，太阳视为平行光，只算单次散射
（Nishita 等 1993；O'Neil 2005，GPU Gems 2 第 16 章）。参数取 Bruneton 与 Neyret 2008：680、550、440 nm 的
Rayleigh 散射系数为 5.8、13.5、33.1 × 10⁻⁶ m⁻¹，标高 8 km；Mie 散射系数 20 × 10⁻⁶ m⁻¹，消光与散射之比 1/0.9，
标高 1.2 km，Cornette–Shanks 相函数 g = 0.76。壳顶 60 km，即 7.5 个 Rayleigh 标高。

- 朝太阳方向的光学深度用 Chapman 掠射函数的闭式近似，不做二重积分。地平线以上用 Chapman 的大 x 形式
  √(πx/2)·erfcx(y)，erfcx 采用 Ren 与 MacKenzie 2007 的有理形式，参数 a = 0.344 是本轮拟合的结果，在 y ≥ 0 上的相对误差不超过
  0.35%。地平线以下用切点恒等式，可以得到星球的软阴影。单测和数值积分对照，地球的两层误差不超过 1%，
  R/H = 50 的稀薄厚大气误差不超过 3%。思路与 Schüler 2012（GPU Pro 3）相同。
- 视线方向在大气内取中点积分。球外的天光取 16 步，地面的空气透视取 8 步。地面颜色乘以视线透过率，再加上散射光。
- 直射阳光先乘以到太阳的透过率再照到地面，所以晨昏线附近会变红。地平线处红光和蓝光的透过率之比超过 1000，单测覆盖了这一点。
- 显示约定与漫反射一致：白色 Lambert 面在正午的辐亮度为 1，因此太阳辐照度取 π。
- 参数使用国际单位，按 `planet.radiusM` 换算。参考椭球通过 `inverseAxesSq` 计入高度。

```ts
planet.setPhotometry('solar').setAtmosphere()      // 默认 EARTH_ATMOSPHERE
planet.setAtmosphere({...EARTH_ATMOSPHERE, mie: 60e-6})  // 宿主自定的霾，属于设定而不是测量
planet.setAtmosphere(null)                           // 移除，释放外壳
renderer.toneMapping = THREE.ACESFilmicToneMapping   // 散射是高动态范围的，建议开启
```

未包含多次散射、臭氧吸收和分层气溶胶。因此日落后的天空比真实情况更暗、更不蓝，晨昏圈外的暮光弧也偏淡。
只提供地球预设。火星等天体的系数需要另有出处，不能由颜色推定。`createAtmosphere` 保留为示意效果。

## 2　海面耀斑与菲涅耳

**模型**　采用微表面 BRDF：GGX 法线分布、高度相关的 Smith 可见度项（Heitz 2014）和 Schlick 菲涅耳项。
水的折射率取 1.33，对应 F0 = 0.02。粗糙度按 Cox 与 Munk 1954 的洁净海面坡度统计取值：均方坡度 σ² = 0.003 + 0.00512·U，
U 为风速（m/s），并取 α = σ（Walter 等 2007）。默认风速为全球海洋平均的 7 m/s，此时 α ≈ 0.197。

- Three：`planet.setWaterMask(mask, windMs?)`，掩膜格式与 `DiscWaterMask` 相同，尺寸为 2:1，首行朝北，255 表示开阔水面。
  纹理直接引用原数组，不复制也不修改。不传掩膜就不画耀斑，地形低于海平面也不会被当作水面。
- 圆盘与 Canvas：开阔水面的波瓣宽度取 max(Cox–Munk, 场效应给出的粗糙度)，所以施力场的风浪仍然能把耀斑拉宽。
  陆地和冰的高光公式没有改动。耀斑从一个过曝白点变成一片宽阔的亮区，亮度约为周围海面的几倍。

为了容纳水面掩膜，Three 地表材质的 4 个图层调色板合并成一张 64 × 256 的图集。片元着色器的采样器从 16 个降到
14 个，单测会检查这个数目不超过 WebGL 2 保证的 16 个。

## 3　色调映射与曝光

Three 地表材质、行星环和散射外壳都包含了 `tonemapping_fragment`。宿主不设置时（`NoToneMapping`），输出与原来
相同。设置 `toneMapping` 和 `toneMappingExposure` 后，三者按同一条曲线映射。圆盘路径原本就使用 ACES 拟合曲线，没有改动。

## 修改前后对照与耗时

运行方式：`rtk proxy bun tests/realism/audit.ts --label after [--software]`。基线用同一套脚本，打包
`git archive d41c778 src` 解出的源码（`--src .local/base/src`）。画布为 768 × 768。Three 场景开启 MSAA 和
ACES。数据读自 `D:\repo\orbcraft\public\packs\solar\surfaces\{earth,saturn}`。地球场景使用 2048 宽的影像、云图和水面掩膜，
光照方向为凸月相 (0.62, 0.28, 0.73) 或月牙相 (0.82, 0.12, −0.56)。土星环剖面是脚本内的示意数据。

对照图在 `.local/render-realism/compare/{hardware,swiftshader}/<场景>.png`，左为修改前，右为修改后；原图在
`.local/render-realism/{before,after}/…`。

GPU 时间用 `EXT_disjoint_timer_query_webgl2` 测得，取中位数。RTX 取 60 帧。CPU 时间指提交绘制所花的时间，两条路径都在 0.1–0.3 ms
之间，修改前后没有可分辨的差别。

| 场景 | RTX 5070 Ti GPU ms（前 → 后） | SwiftShader ms（前 → 后） |
| --- | --- | --- |
| Three 地球凸月 | 0.033 → 0.117 | 236–264 → 314–329（各 3 次） |
| Three 地球月牙 | 0.033 → 0.127 | 229–253 → 312–326（各 3 次） |
| Three 土星与环 | 0.017 → 0.032 | 62 → 71 |
| 圆盘地球（影像、云、水掩膜） | 0.025 → 0.027 | 85 → 93 |
| 圆盘程序海洋 | 0.131 → 0.132 | 250 → 226（噪声） |
| 圆盘气态行星与环（像素未变） | 0.041 → 0.039 | 146 → 106（噪声） |
| Canvas 降级（地球，CPU） | 19.8 → 15.5 | 17.6 → 16.9 |

- SwiftShader 每个场景只取 8 帧。像素完全相同的气态行星场景在两次运行间相差 30%，所以圆盘行的变化在噪声范围内。
  Three 地球的 +30% 在三次重复中都稳定出现，来自每个地面像素多出的 8 步散射积分。
- 首次编译：RTX 上 Three 地球程序从 367 ms 增至 536 ms，SwiftShader 上从 518 ms 增至 670 ms。圆盘程序的编译时间不变。
- 同一份修改后的画面，RTX 与 SwiftShader 的平均差小于 0.25 级（8 位），最大差 40 级，出现在耀斑边缘。
- 没有 WebGL 时，圆盘由 Canvas 绘制，同样采用新的耀斑模型（对照见 `canvas-earth-gibbous.png`）。Three 路径本身
  依赖 WebGL，宿主的降级方案不受影响。

## 跨线需求

- **Solar**：`src/lib/planetSurface3d.ts` 可以对地球调用 `setAtmosphere()` 和 `setWaterMask(water-<宽度>.u8.gz 解压结果)`，
  并为渲染器设置 `toneMapping`。掩膜宽度必须与所用影像一致。其他天体暂不加散射，等有出处的系数后再加。
- **Doomsday**：圆盘夜面的补光（`natural.ts` 中的 `fill` 项与 Canvas 对应项）是为了可读性而保留的。如果游戏要求按真实亮度显示，
  需要由游戏决定是否新增“真实夜面”选项，或把补光降到月光或地照水平（约为日照的 10⁻⁶ 到 10⁻⁴）。
- **夜面灯光**：两条路径都没有城市灯光图。若要加入，需要有许可证明的数据，例如 NASA Black Marble（VNP46）。
  数据入包由数据线负责，着色器只需在夜面叠加一张自发光的整球图。
- **多次散射与臭氧**：如需更准确的暮光，可以改用 Bruneton 2017 的预计算查表。这需要额外的纹理单元和预计算步骤，本轮没有做。

## 限制

- 单次散射，只有一层 Mie 气溶胶，没有臭氧，只提供地球预设。
- 散射外壳和地面积分都假定参考球形，椭球只用来计算高度。轨道高度以下的近地视角没有单独验证。
- 耀斑只用于开阔水面，没有考虑白浪覆盖率（Monahan 与 O'Muircheartaigh 1980）和天空反射的菲涅耳项。
- 计时只在本机的 RTX 5070 Ti 和 SwiftShader 上测量，画布为 768 × 768，没有在手机或集成显卡上测试。

## 验证

`tests/unit/render-realism.spec.ts` 覆盖以下内容：Chapman 近似与数值积分的误差界、地平线处阳光变红、Cox–Munk 宽度、参数检查、
采样器数目不超过 16、色调映射的包含，以及大气外壳和水面掩膜的生命周期（不复制源数据，移除和释放后不留下外壳）。
`tests/unit/gpu-shaking-0158.spec.ts` 中，Three 可直接引用的 `/gpu` 着色器模块新增了 `atmosphereScattering`、`glint`、
`globeSampler` 和 `discs/waterMask`。这几个模块只依赖 `surfaceImage`。
