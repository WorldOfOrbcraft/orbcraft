# 版本记录

[手册](README.md) · [集成契约](integration-contract.md)

以下各节描述对应版本发布时的变更。

### 0.50.0

本版落实 Doomsday 和各站点在 0.49 轮提出的库需求。物理部分迁入撞击海洋、地震、气溶胶与三箱能量平衡气候模型，`disruptionOutcome` 有了明确的成坑区间；写实着色器按特性拆分编译，D3D11 首帧等待最多缩短约一半，像素不变；Canvas 公开 CPU 光栅、复用像素缓冲并按帧共享样本预算。Solar 获得密切根数转换和 2020–2031 年历元表，晕渲、瓦片解码可放进 Worker，`TimeAxis` 支持拖动选年、捏合缩放和自定义映射，行逆变换跳过地图外像素。不设新选项时，输出与 0.49 一致。

#### 游戏需求：撞击气候、程序门与 Canvas

这条线回应 Doomsday 在 0.49 轮提出的库需求（其仓库 `docs/library-needs-0490.md` 第 1–6 项），并处理 0.49 渲染留下的首次链接问题。

物理部分把 Doomsday 自己写在 `src/engine/aftermath.ts` 里的撞击后果搬进库：水层减速、撞击海啸、海水蒸发、地震震级、平流层气溶胶、三箱能量平衡和 CO₂ 脉冲响应。每个常数都写明出处。在同一组输入下，库的结果与游戏原有结果逐样本相差不到 7.1×10⁻¹⁵。

渲染部分把物理变体按特性拆成多个程序，加上默认关闭的分帧链接、编译进度、软件帧样本预算和公开的 CPU 光栅：

- D3D11 下，只开一种特性的地球，首帧等待从约 6.0 s 降到 3.2–4.7 s。
- SwiftShader 下，主线程最长一次阻塞从 532 ms 降到 245 ms。
- 软件帧从 34 ms 降到 18 ms。
- SwiftShader 下缩略图从约 500 ms 降到 6 ms。

所有默认输出都与 0.49 相同。源码按字节比对，像素在两种设备的六个场景上按哈希比对。

##### 物理：撞击之后

| 子路径 | 主要导出 | 模型与出处 |
| --- | --- | --- |
| `./physics/impact-ocean` | `waterLayerSpeedMs`、`impactTsunami`、`oceanVaporization`、`steamRainoutS` | 水层阻力：Collins、Melosh 与 Marcus 2005，C_D = 0.877。海啸：Ward 与 Asphaug 2000，按 Green 定律浅化（Lamb 1932），Wünnemann 等 2010 作为上限依据。海水蒸发：Sleep 等 1989。失控温室极限：Goldblatt 等 2013 |
| `./physics/seismic` | `impactSeismicMagnitude`、`seismicEnergyJ` | Collins 等式 40；Gutenberg 与 Richter 1956；η = 10⁻⁴，取自 Schultz 与 Gault 1975 |
| `./physics/aerosols` | `aerosolOpticalDepth`、`aerosolTransmission`、`aerosolForcingShare`、`impactAerosolLoading`、`sootEquivalentKg` | McCormick 等 1995（皮纳图博）；Bond 与 Bergstrom 2006；Robock 等 2007；Senel 等 2023；Toon 等 1997；Brugger 等 2017 |
| `./physics/energy-balance` | `boxClimate`、`co2AirborneFraction`、`co2WarmingK`、`co2Response` | Budyko 线性长波，B = 2.09（North 等 1981）；两层海洋，γ = 0.7（Held 等 2010）；Joos 等 2013 的脉冲响应；Archer 等 2009 的风化；IPCC AR6 的 S = 3 K |
| `./simulation/impact-climate` | `impactClimate` | 把气溶胶负荷和碳脉冲接到三箱模型上，不新增物理 |

`./physics` 同时重新导出前四个模块，导出名从 221 个增加到 268 个。

既有模块的改动都是可选的，不传新参数时与 0.49 逐字段相同：

- `shockPlume({planetRadiusM})` 增加 `range` 字段，说明平面弹道模型在高能撞击下的适用范围（Doomsday 需求第 5 项）。它给出 h = u²/(2gR)、`'flat' | 'curved' | 'escape'`、球面上的顶点高度、超过环绕速度的质量份额和逃逸份额。地球上 20 km/s 的撞击，羽流膨胀速度为 10 km/s，h = 0.80，已经是 `'curved'`。
- `disruptionOutcome(..., {cratering: true})` 增加成坑区（需求第 6 项）。1 km、20 km/s 的天体撞地球，瞬时坑直径与地球半径之比为 1.37×10⁻³，结果为 `'cratering'`，不再是 `'partial'`。火星大小的撞击体照旧归入原来的区。
- `impactEffects({ocean: {depthM}})` 接入水层和海啸。结果总带 `seismicMagnitude`。

**精度与验证**（`tests/unit/physics-0500.spec.ts`，13 项）

| 项目 | 本库 | 参照 |
| --- | --- | --- |
| 1 km 石质体、20 km/s、45°，穿过 3 682 m 海水后的速度 | 2 038.89 m/s | Doomsday 0.49：2 038.89 m/s |
| 同一撞击：水中瞬时坑直径 / 近岸爬高降到 10 m 的距离 / 1 000 km 处的爬高 | 18.12 km / 6 910.47 km / 69.105 m | Doomsday 0.49 报告 §5：相同 |
| 4.2×10²³ J 的地震震级 | 9.96 | Collins 等式 40 |
| 皮纳图博 30 Tg 硫酸盐，最冷全球距平 | −0.33 K | 观测 −0.3 到 −0.5 K |
| 150 Tg 烟炱，全球 / 陆地 | −9.65 / −16.8 K | Robock 等 2007：−7 到 −10 K |
| 15 000 Tg 烟炱，陆地 / 海洋，黑暗时长 | −26.8 / −13.1 K，13.8 年 | Bardeen 等 2017：−28 / −11 K |
| 2 000 Gt 细尘 | −15.6 K | Senel 等 2023：约 −15 K |
| 100 Gt 硫 | −29.8 K | Brugger 等 2017：约 −26 K |
| 四个气候情景，与 Doomsday `runClimate` 逐样本比较 | 最大差 7.1×10⁻¹⁵ K | 读数（黑暗、绝收、晴空、恢复）全部相同 |

##### 渲染：按特性拆分物理程序

0.49 的物理变体是一个程序，四种特性都编进去，靠 uniform 开关。0.50 起，程序键的第 10–13 位记录圆盘实际用到的特性，没用到的特性不编进程序。被省去的代码换成原来 uniform 关闭时走的那条分支，所以像素不变。

- 自己的程序还没链接好时，先借用一个已链接、特性更多的程序，否则先画自然材质。
- `realismPrograms: 'single'` 恢复 0.49 的单一程序，源码与 0.49 逐字节相同。

证据如下：

- **源码**：`tests/unit/render-0500.spec.ts` 对 32 种自然变体比对 0.49.0 源码的 FNV 哈希。另外检查 16 种特性组合 × 5 种变体的括号配平，并确认没有调用未编入的特性。
- **编译**：`tests/realism/link-0500.ts` 在 SwiftShader 上编译了全部 80 个程序，都链接成功。
- **像素**：每个场景在同一个上下文里分别用 `'single'` 和按特性拆分绘制，哈希一致：

| 场景 | D3D11 | SwiftShader |
| --- | --- | --- |
| 物理光度 | `d9255f52` | `20ebdb61` |
| 加大气 | `a8485b38` | `2d22c153` |
| 大气＋海面 | `36eb0f1b` | `38bf6d4c` |
| 大气＋夜面 | `1accc166` | `48751509` |
| 大气＋云层 | `c814199c` | `d7e5600b` |
| 全部＋食 | `1389230b` | `ed8b09e3` |

D3D11（RTX 5070 Ti，Chromium 159，无头）上的首次链接时间，每次都在全新配置中测，取三次中位数：

| 程序 | 自然材质 | 物理，无特性 | 大气 | 海面 | 夜面 | 云层 | 全部（0.49） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 贴图＋水体（地球） | 2 506 ms | 2 151 ms | 3 388 ms | 2 261 ms | 2 166 ms | 2 311 ms | 4 719 ms |
| 程序地貌 | 10 564 ms | 9 320 ms | 12 560 ms | 10 266 ms | 9 599 ms | 9 789 ms | 15 667 ms |

渲染器从第一次 `render` 到没有待编译程序的时间，用 `deferCompile` 加贴图地球测得，取三次中位数：

| 场景 | D3D11 0.49 | D3D11 0.50 | SwiftShader 0.49 | SwiftShader 0.50 |
| --- | --- | --- | --- | --- |
| 物理光度 | 6 101 ms | 3 218 ms | 2 780 ms | 1 587 ms |
| 加大气 | 6 012 ms | 4 452 ms | 3 091 ms | 2 344 ms |
| 大气＋海面 | 5 944 ms | 5 411 ms | 3 458 ms | 2 922 ms |
| 大气＋夜面 | 6 071 ms | 4 467 ms | 3 019 ms | 2 623 ms |
| 大气＋云层 | 5 993 ms | 4 740 ms | 3 769 ms | 2 733 ms |
| 全部 | 6 297 ms | 6 137 ms | 4 095 ms | 3 704 ms |

“全部”一行两边用的是同一个程序，它的差距可以看作测量波动，SwiftShader 上约 10%。SwiftShader 一列也打开了 `spreadCompile`。

##### Canvas：公开 CPU 光栅、缩略图暂存面与软件帧预算

本节对应需求第 1 项和第 2 项。

- `rasterPlanetDisc` 与 `planPlanetRaster` 从 `./gpu/planet-discs` 公开。前者把圆盘写进调用方的 RGBA 缓冲，不经过画布；后者只需要画布尺寸。
- `drawPlanetCanvas(ctx, disc, {scratch: 'cpu'})` 用 `willReadFrequently` 暂存面。
- 暂存面按光栅尺寸各保留一块 `ImageData`，上限 8 MB。`planetCanvasStats().imageAllocations` 计数。
- `drawPlanetsCanvas` 与 `planetFallbackSamples` 把一帧的样本按屏幕面积分给各圆盘，默认 24 000，每颗 3 000 到 32 000。

缩略图测试（`tests/realism/canvas-0500.ts`）在一个 768 px 的 WebGL 舞台每帧作画的同时，生成 40 张 136 px 缩略图，每张都编码成 PNG。下表是每张的中位耗时，括号里是 40 张中的长任务数：

| 方式 | D3D11 0.49 | D3D11 0.50 | SwiftShader 0.49 | SwiftShader 0.50 |
| --- | --- | --- | --- | --- |
| 默认暂存面，GPU 目标画布 | 8.4 ms（1） | 7.2 ms（0） | 481 ms（42） | 509 ms（44） |
| 默认暂存面，CPU 目标画布 | 10.0 ms（1） | 7.6 ms（0） | 268 ms（40） | 452 ms（39） |
| `scratch: 'cpu'`，CPU 目标画布 | — | 6.0 ms（1） | — | 6.3 ms（1） |
| `rasterPlanetDisc` 直写 | — | 5.5 ms（1） | — | 9.6 ms（0） |

默认路径的像素哈希与 0.49 相同（D3D11 `00daae87`，SwiftShader `3c1283c2`）。D3D11 上各方式相差 1–3 ms，在波动之内。SwiftShader 上默认暂存面要经过软件 GPU，`scratch: 'cpu'` 快约 80 倍。

`'cpu'` 与默认暂存面算出的光栅相同，但 Chromium 合成 CPU 来源的方式不同，缩略图并不逐位相同：

- 约一半像素因预乘舍入相差 1–4 级，零位移平均差 2.6–2.8 级。
- 光栅最后一行和一列共 273 个像素差得更多，因为 GPU 来源在那里会与清空的边框混合。

需要逐位比较的图片，请始终用同一种暂存面。

软件帧测试：1 280×720 的 Canvas 上画三颗大小不同的圆盘，连续 30 帧，表中是每帧的中位耗时：

| 方式 | D3D11 0.49 | D3D11 0.50 | SwiftShader 0.49 | SwiftShader 0.50 |
| --- | --- | --- | --- | --- |
| 每颗 `drawPlanetCanvas`（默认 32 000 样本） | 35.5 ms，每帧 2 次 `ImageData` | 33.9 ms，每帧 0.07 次 | 34.2 ms，每帧 2 次 | 37.6 ms，每帧 0.07 次 |
| `drawPlanetsCanvas`（24 000 样本共享） | — | 18.5 ms，每帧 0.1 次 | — | 17.5 ms，每帧 0.1 次 |

0.50 只在前几帧为每种尺寸分配一次，之后不再分配，所以平均每帧不到 1 次。

##### 程序门：分帧链接、计数与编译进度

本节对应需求第 2 项和第 3 项。

- `createProgramGate(gl, sources, {spread: true})` 在没有 `KHR_parallel_shader_compile` 时一次只链接一个程序。WebGL 2 在链接后插入 fence，fence 发出信号后才读链接状态；WebGL 1 改为等两次 `poll`。
- `gate.stats()` 报告模式、已开始/就绪/失败/排队的程序数，以及没有完成信号时读取链接状态的次数和耗时（`blockingReads`、`blockingMs`、`longestBlockingMs`）。
- 圆盘用 `createPlanetDiscs(canvas, {deferCompile: true, spreadCompile: true})` 打开分帧链接，默认关闭。`compileStats()` 和 `whenReady()` 报告编译进度。

测试场景：512 px 画布上一颗自然圆盘和一颗物理圆盘，从创建起每帧调用 `render`，至少跑 4 s。每种配置只测了一次，D3D11 的就绪时间在两次运行间差异较大，第一次运行在 0.49 下为 60 s：

| 设备 | 版本 | 就绪 | 最长一次 `render` | 最长帧 | 无信号读取 |
| --- | --- | --- | --- | --- | --- |
| SwiftShader（无扩展） | 0.49 | 532 ms（在第一次调用内） | 532 ms | 2 603 ms | — |
| SwiftShader（无扩展） | 0.50，`fence` | 1 488 ms，分 31 帧 | 245 ms | 1 077 ms | 0 |
| D3D11（有扩展） | 0.49 | 36.7 s | 2.0 ms | 18.6 ms | — |
| D3D11（有扩展） | 0.50，`parallel` | 19.2 s | 3.7 ms | 22.8 ms | 0 |

D3D11 下没有用上分帧链接，就绪时间缩短来自按特性拆分程序：这颗物理圆盘不需要任何特性。SwiftShader 在第一次绘制时才在 GPU 进程里编译，所以拆开链接之后最长帧仍有约 1 s。剩下的 245 ms 是程序就绪后第一次同步调用等待那次编译。

##### 兼容性

- 不传新参数时，物理输出与 0.49 逐字段相同。`impactEffects` 只多出 `seismicMagnitude` 字段。
- 自然材质和基础圆盘的源码不变，`render-0490` 的 sha256 测试仍然通过。
- 物理变体默认按特性拆分。像素与 0.49 的单一程序相同，证据见上文的源码与像素比对。
- 只设 `deferCompile` 时，没有扩展的驱动仍像 0.49 一样在创建时链接。新增的 `disc-async` 测试覆盖了 `spreadCompile`。
- Canvas 默认路径的像素哈希与 0.49 相同。`clearPlanetCanvasCaches` 现在也丢弃暂存面，下一次绘制时重建。

##### 限制

- 程序地貌的自然材质在 D3D11 上单独就要约 10.5 s 才能链接，这一部分没有缩短。曾试过阻止 FXC 展开大气 32 步积分的循环，只开大气时 3 418 ms，与 3 388 ms 没有区别，所以没有采用。
- 场景里的圆盘特性组合各不相同时，0.50 要编译的程序比 0.49 多。共用同一组合的圆盘共用一个程序，特性更多的程序也可以先借给特性少的圆盘用。
- `scratch: 'cpu'` 与默认暂存面的像素不逐位相同，原因和差异大小见上文。
- 气候模型只有三个箱：不分季节和纬度，没有海冰和云反馈，只适合估计量级和时间尺度。海啸是没有地形的平面海，波高按 Wünnemann 等 2010 只能视为上限。
- 气溶胶系数是与三箱模型一起标定的一组模型参数，不是独立测得的物性。不计蒸发岩靶区释放的硫。

##### 后续需求

- 自然材质（尤其是程序地貌）的链接成本需要单独拆分或预编译，这是 D3D11 首帧等待剩下的大头。
- SwiftShader 在第一次绘制时才编译。可以在离屏的 1×1 目标上先画一次预热，避免第一帧卡住。
- Doomsday 可以删去 `aftermath.ts` 中的气候和海洋部分，改用 `./simulation/impact-climate` 和 `./physics/impact-ocean`。缩略图改用 `scratch: 'cpu'` 或 `rasterPlanetDisc`，软件帧改用 `drawPlanetsCanvas`。

#### 站点需求：Solar 历元、TimeAxis、数据 Worker 与投影

这一条线处理 Solar、Homo 两个站点和 0.49 各条线留下的库需求：星表不再只有 2026-01-01 一个状态，659 个天体在 2020-05-23 到 2031-08-10 之间都能取到插值状态，
误差逐个实测；晕渲、瓦片解码可以离开主线程，像素与数值和同步版本逐位相同；`TimeAxis` 能拖动选年份、双指缩放、换用页面自己的时间映射；
行逆变换跳过地图外的像素，整图可见时快 4 到 40 倍。所有新行为都要显式打开，默认输出与 0.49 逐位一致，下文给出每项的核对方法。

测量环境：i9-14900KF，Windows 10，Bun 1.4.4。浏览器项未单独测量的地方会注明。

##### 新入口

| 入口 | 内容 | 指南 |
| --- | --- | --- |
| `./solar/elements` | 状态向量 ↔ 密切根数（NAIF OSCELT/CONICS 约定）、开普勒传播 | [dynamics](../guides/dynamics.md#solar-elements) |
| `./solar/systems` | 系统 GM 与轨道 μ，覆盖 Eris 和六个双星主星 | [dynamics](../guides/dynamics.md#solar-systems) |
| `./solar/epochs` | 多历元星表状态与插值 | [dynamics](../guides/dynamics.md#solar-epochs) |
| `./terrain/shade-async` | `shadeElevationGrid` 的 Worker / 分任务版本 | [terrain](../guides/terrain.md#terrain-shade-async) |
| `./data/decode-worker` | 高程图片、quantized-mesh、PNG 在 Worker 中解码 | [loading](../guides/loading.md#data-decode-worker) |

##### Solar

###### 密切根数

`osculatingElements(state, mu, epoch)` 返回近点距、偏心率、倾角、升交点、近点幅角、平近点角，以及半长轴、真近点角、平均运动和周期。
圆轨道、赤道轨道按 OSCELT 取 0，抛物线和双曲线也能处理。`stateFromElements` 与 `propagateKepler` 是逆运算。
单元测试覆盖椭圆、双曲线和 e = 1 + 10⁻⁶ 的往返，位置和速度相对误差在 10⁻¹⁰ 以内。

###### 多历元状态

`tools/solar/epochs.ts` 读取 Solar 仓库已有的 685 个 SPK 内核（清单 sha256 `6611e75b…`，Solar 分支 orbcraft-0.10），不下载任何数据。
生成器先逐位重现 `records.ts` 里全部 659 个原点状态，再为每个天体生成整日历元：

- 每个天体在 `elements`（密切根数线性插值，平经度按平均运动展开）和 `hermite`（五次 Hermite，含二体加速度）之间按实测精度选择，242 个用前者，417 个用后者。
- 区间逐段二分，直到五个非二进分点处误差不超过父体距离的 10⁻³，或不超过该天体 2 天间隔误差下限的三倍，单个天体最多 1024 段。
- 冥王星的小卫星围绕“冥王星 + w·卡戎”插值，月球历元因此从 2049 个降到 874 个。
- 每个天体在 64 个黄金分割错位历元上与内核比对，最大误差写入数据，`solarStateAt` 原样返回。

| 项目 | 数值 |
| --- | --- |
| 天体 / 历元总数 | 659 / 30 114 |
| 覆盖 | 原点 ±2048 天；TNO 系统内核止于 2030-01-02 |
| 错位历元相对误差 | 中位数 8.96×10⁻⁴，95 分位 3.63×10⁻³，最大 1.85×10⁻²（土星、木星内卫星） |
| 原点与 `solarState` | 相对差 ≤ 10⁻¹¹ |
| 数据体积 | 源文件 2.87 MB，gzip 1.34 MB，brotli 1.19 MB；只在导入 `./solar/epochs` 时加载 |
| 生成耗时 | 约 160 s（`bun tools/solar/epochs.ts`），`--check` 只核对 |

与从 2026-01-01 状态做固定椭圆外推相比，相对父体距离的误差（中位数 / 90 分位）：

| 天体 | 时长 | 固定椭圆 | 历元表 |
| --- | --- | --- | --- |
| 卫星 472 | +30 天 | 0.0400% / 9.54% | 0.0224% / 0.0799% |
| 卫星 472 | +180 天 | 1.05% / 41.3% | 0.0298% / 0.0891% |
| 卫星 472 | +365 天 | 4.34% / 61.8% | 0.0265% / 0.0983% |
| 卫星 461 | +1825 天 | 19.1% / 115% | 0.0000254% / 0.0345% |
| 行星 8 | +180 天 | 0.00310% / 0.475% | 0.00210% / 0.0493% |
| 行星 8 | +1825 天 | 0.0422% / 3.92% | 0.000128% / 0.0609% |
| 小行星 171 | +30 天 | 0.0000708% / 0.000369% | 0.00249% / 0.0105% |
| 小行星 171 | +365 天 | 0.0106% / 0.0497% | 0.0221% / 0.0601% |
| 小行星 171 | +1825 天 | 0.0997% / 0.831% | 约 0 |

###### GM 缺口

Eris、Salacia、1998 WW31、2001 QW322、Kagara、1999 OJ4、2003 UN284 在 gm_de440 里只有系统质心键上的总 GM。星表的 `gmM3S2` 继续为空，
`solarOrbitGm` 对它们的 7 颗卫星给出 μ = 系统 GM（`basis: 'system'`），即 G(m_主 + m_卫)，来源键写在 `terms` 里。
Patroclus 的卫星 Menoetius 既没有系统 GM 也没有状态，仍是缺口。

###### 异步晕渲

`shadeElevationGridAsync` 按行分带，每带带上下各一行，在 Worker 或分任务中运行。2048×1024，5 次中位数，三种方式像素逐字节相同：

| 方式 | 总耗时 ms | 页面最长连续占用 ms |
| --- | ---: | ---: |
| 同步 `shadeElevationGrid` | 52.3 | 52.3 |
| 分带，留在页面 | 82.2 | 6.1 |
| 分带，Worker | 19.4（首次 54.0，含启动） | 0.5 |

`hillshadeGridInto` 为此多了可选的 `band` 参数。不传时与 0.49 输出逐位相同，2048×1024 上 9 次中位数 25.7 ms 对 26.3 ms，在测量波动以内。

##### Homo

- `TimeAxis` 的 `dragMode: 'scrub'`：拖动直接设定光标；Shift + 拖动、Shift + 滚轮或横向滚轮平移；←/→ 按 `cursorStep`（默认窗口 1%）移动光标，Home/End 到两端。
- 双指捏合：按起始中点缩放并随中点平移，有 `onWindowChange` 时默认开启。`pinch: false` 恢复 0.49 的行为（第二根手指重新开始拖动）。
- `transform: {forward, inverse}`：页面自己的单调映射。时代带、标记、刻度、光标、缩放与平移都按它计算；恒等映射的输出与不传时逐字相同。
- 默认属性下，54 组属性组合（三种宽度 × 三种映射 × 六组标记、刻度、固定和交互设置）的静态标记与 0.49 逐字相同。拖动、Shift 平移、按键、双指捏合和对数映射下的滚轮锚点由浏览器测试 `tests/browser/content.spec.ts` 覆盖。
- GPU 指南新增 [Worker 里的内核](../guides/gpu.md#worker-kernels)：在 Worker 内各自编译内核，不在 Worker 中调用 `preloadKernels`，附 Homo 的测量（65.9 → 48.3 ms，11.4 → 7.5 ms）。

##### 数据

- **Worker 解码**。`createTileDecoder` 在 Worker 中解码，Worker 启动失败时永久改在页面解码。瓦片自身的 `PngError`、`QuantizedMeshError` 跨线程保持类别。
  `rgbDemTileSource` 和 `quantizedMeshTileSource` 接受 `decoder`。64 块 256² Terrarium，3 次中位数，结果逐值相同：页面 53.3 ms（每块 0.83 ms），4 个 Worker 26.1 ms。
  Bun 的解压是异步的，页面最长连续占用只从 3.7 ms 降到 2.3 ms，浏览器主线程上的收益尚未测量。
- **Adam7 与低位深 PNG**。`decodePng` 支持 Adam7 隔行，以及 1、2、4 位灰度与调色板。测试用独立编码器覆盖 15 种颜色类型与位深、5 种尺寸（含空的隔行通道），编码器先用 Pillow 核对过 28 个样例；
  一张真实的隔行 RGBA 图片（itowns 示例，321×152）与 Pillow 的结果逐字节相同。8、16 位非隔行图片仍走原路径。
- **IndexedDB 批量写入**。`PersistentByteStore` 的 `maxBatchWrites`（默认 1）把同命名空间的排队写入合并为一个事务，新增 `writeMany`。预算、淘汰、回执和删除、替换的语义不变，由浏览器测试核对存储结果与逐条写入相同。Chromium（Playwright）里排队写入 96 条 16 KiB，3 次取最小：逐条事务 634.4 ms，每批 32 条 27.2 ms（23×）。
- **数据集几何误差**。`TerrainTileSource` 可带 `geometricError` 或 `tileSamples`，新增 `levelGeometricError`、`geometricErrorTable`、`measureGeometricError`。两项都不给时瓦片选择与 0.49 相同（单元测试对比了两种分块方案的完整选择结果）。

##### 投影

- **行逆变换跳过地图外的像素**。行计划可给出每行轮廓外的范围和地图上下边，扫描不再对这些像素调用 `invertPoint`。`cylinderRowInverse` 默认启用，
  `cylinderRowInverseWith({skipOutside: false})` 得到 0.49 的计划。24 种投影 × 3 个相机的访问像素与坐标与 0.49 逐位相同。1280×720，3 次取最小：

| 投影 | 缩放 1.2 | 缩放 1.6 |
| --- | ---: | ---: |
| `putnins-p2` | 120.8 → 8.6 ms（14.0×） | 108.1 → 6.2 ms（17.3×） |
| `putnins-p6` | 168.2 → 4.2 ms（40.3×） | 151.1 → 4.2 ms（36.0×） |
| `kavrayskiy-5` | 53.3 → 2.7 ms（19.4×） | 61.2 → 4.3 ms（14.4×） |
| `wagner-2` | 80.9 → 3.0 ms（27.2×） | 54.3 → 4.5 ms（12.1×） |
| `hatano` | 161.5 → 8.7 ms（18.6×） | 149.9 → 12.5 ms（12.0×） |
| `hobo-dyer` | 67.4 → 9.0 ms（7.5×） | 56.5 → 4.5 ms（12.7×） |
| `braun` | 37.4 → 2.4 ms（15.7×） | 36.4 → 3.4 ms（10.6×） |
| `gall-isographic` | 31.8 → 2.5 ms（12.5×） | 27.7 → 3.8 ms（7.4×） |
| `winkel-1` | 61.1 → 11.6 ms（5.3×） | 64.6 → 16.3 ms（4.0×） |

  缩放 4 时地图铺满视口，没有可跳过的像素，比值在 0.97× 到 1.23× 之间。
- **演示页的畸变**。`demo/` 的投影选择器旁加了“畸变”开关：用地图自己的投影在画面上画 Tissot 指示椭圆（按面积比着色，只画可见的中心点），
  并显示该投影的平均与最大角度畸变、面积比和 Airy–Kavrayskiy 值。方位投影只统计可见半球。110 种投影都能测量。

##### 限制

- 小行星在一个月内用二体外推比历元表更准，一年后两者相当，长期才是历元表占优。需要短期高精度时可对小行星改用 `propagateKepler`。
- 土星、木星的部分内卫星受内核采样限制，错位历元上的最大相对误差约 1–2%。
- `./solar/epochs` 的数据约 1.2 MB（brotli），只适合确实需要多历元的页面。
- `shadeElevationGridAsync` 对应 float64 的 `./terrain/shade`，不是 `./terrain` 中 `backend: 'auto'` 的 float32 内核。
- COG 窗口的样本数随请求变化，`cogTileSource` 只接受显式的 `geometricError`，不会从 `tileSamples` 推算。
- Worker 解码只在 Bun 中测了耗时，浏览器主线程上的占用没有测量。批量写入的耗时来自 Playwright 的 Chromium，不同浏览器的事务开销差别很大。
- 生成器 `tools/solar/epochs.ts` 在本线的写入范围之外，是新增文件，不改动已有工具。

### 0.49.0

本版七条线并行推进。物理新增从大气进入、空爆、撞击坑、喷出物到熔融层冷却和潮汐加热的整条链，均与 Collins 2005 等文献算例对照。渲染新增按物理模型绘制的大气散射、海面反光、夜面灯光、云层和食，不打开时输出与 0.48 逐字节相同。投影目录从 74 种增至 105 种，并补上椭球测量、基准变换和畸变图层。数据层有了流式地形、不依赖外部包的 COG、quantized-mesh 与 RGB 高程解码、缺测填补和网络重试。编辑层把编辑写成数据，支持撤销、包的差异与三方合并、保持拓扑的区域编辑、字段出处和自拟历法。界面新增十个共享组件和无障碍检查，生产管线能用一份配方复现地输出视频、海报、矢量地图和 glTF。各线细节如下。

#### 物理：撞击链与天体热演化

此前库里的撞击只有冲击羽流（0.32–0.34）和 `planetForces` 中的示意坑形。从撞击体进入大气到熔体凝固，每一步都要由宿主自己估算。本轮补上这条链。新增的模块包括：大气进入与空爆、冲击波和热辐射、π 群撞击坑标度、喷出物、熔融层与岩浆洋的长期冷却，以及偏心轨道的潮汐加热。所有模块都是纯 TypeScript，不加载物理内核，各有子路径。公式出处、作者设定的默认值和适用范围都写在模块注释里。验证数字取自所引论文：Ries 规模撞击的终坑直径为 23.8 km（Collins 等 2005 年表 6 为 23.7 km），200 km 处超压为 0.797 bar（表中为 0.80），热辐射为 14.8 MJ/m²（表中为 14.8）；Io 的潮汐加热为 9.3×10¹³ W（观测约 10¹⁴ W）；熔融层的凝固前沿与 Neumann 斯特藩解相差不到 1%。原有 API 的源码没有改动，默认输出与本分支的基点（0.47.0，af893f3）逐位相同。

##### 新增

| 子路径 | 主要导出 | 模型与出处 |
| --- | --- | --- |
| `./physics/entry` | `atmosphericEntry`、`entryTrajectory`、`impactorStrengthPa` | 闭式薄饼模型：Collins、Melosh 与 Marcus 2005，式 5–20；Chyba 等 1993。数值积分：Passey 与 Melosh 1980，Hills 与 Goda 1993，RK4 加烧蚀、重力、曲率 |
| `./physics/blast` | `blastOverpressurePa`、`overpressureRangeM`、`freeAirOverpressurePa`、`thermalExposureJm2`、`thermalRangeM`、`bolideLuminousEfficiency` | Collins 等式 32–39、54–59；Glasstone 与 Dolan 1977；Kinney 与 Graham 1985；Brown 等 2002 |
| `./physics/crater` | `craterScaling`、`CRATER_TARGETS` | Holsapple 1993 π 群；Housen 与 Holsapple 2011 式 10、13 及表 3；Collins 等式 21–31 |
| `./physics/ejecta` | `ejectaDistribution`、`ballisticFlight`、`mcGetchinThicknessM`、`plumeSettingsFromCrater` | Housen 与 Holsapple 2011 式 14、18；McGetchin 等 1973；Collins 等式 47、52；球面开普勒弹道 |
| `./physics/thermal-evolution` | `meltSheetCooling`、`magmaOceanCooling` | 焓法（Voller 与 Cross 1981；Carslaw 与 Jaeger 1959），显式 FTCS 加 Richardson 误差；软湍流 Nusselt 律（Solomatov 2000），显式自适应 RK3(2) |
| `./physics/tidal-heating` | `tidalHeating`、`tidalHeatingAt`、`maxwellLoveNumber`、`TIDAL_RESPONSE` | Peale 与 Cassen 1978；Segatz 等 1988；Wisdom 2004（倾角项）；Lainey 等 2009（Io 的 k₂/Q） |
| `./simulation/impact-effects` | `impactEffects` | 按地球撞击效应程序的顺序串联以上模块，不引入新的物理 |

`./physics` 同时重新导出这些名字，导出数从 154 个增加到 220 个。

##### 与既有模块的衔接

- 喷出物与羽流：`plumeSettingsFromCrater` 用靶的 μ 作为 `shockPlume` 回落的速度指数，把连续喷出物毯的半径（终坑直径）作为 `blanket.radiusM`。羽流在 0.33 用的 M(>v) ∝ v^(−3μ) 正是 Housen–Holsapple 分布在幂律段的形式，测试核对了斜率（−1.65 ± 0.1）。
- 潮汐：`maxwellLoveNumber` 在 Kelvin–Love 公式中使用复刚度，计算 g 和有效刚度时调用 `./physics/tide` 的 `elasticLoveNumbers`。在弹性极限下两者的 k₂ 完全相同。`tidalHeatingAt` 的输入与 `equilibriumTide` 的天体相同，只多了速度。
- 加热与冷却：`magmaOceanCooling({heatingW})` 可以直接接收 `tidalHeating(...).powerW`。在测试中，等于 1900 K 辐射功率的恒定加热把月球岩浆洋维持在 1900 ± 1 K。
- 早期表面：熔融层模型的表面温度要等导热层厚于一个网格后才能分辨（100 m 熔融层分 60 格，约需 54 天）。在此之前用 `radiativeCooling` 的 `exposedSurfaceK`。

##### 精度与验证（tests/unit/physics-0490.spec.ts，15 项，213 个断言）

| 项目 | 本库 | 参照 |
| --- | --- | --- |
| Barringer 规模铁质体（40 m，8000 kg/m³，20 km/s，45°）进入大气后的速度损失 | 50% | Collins 等表 6：50% |
| 75 m、2000 kg/m³ 石质体的破碎高度 | 65.6 km | Collins 等：约 66 km |
| Chelyabinsk（19 m，19 km/s，18°）的能量与爆高 | 511 kt；闭式 31.4 km，积分 34.6 km（沉积峰 34.6 km） | Popova 等 2013：约 500 kt，峰值 27–30 km |
| 闭式与积分在相同假设下的差 | 破碎高度不到 60 m，爆高 1.6–2.3 km | 式 15 是摊开方程的近似解 |
| 积分的 Richardson 误差（爆高，四个算例） | 0.12–0.33 m | 远小于两种模型之差 |
| 终坑直径：Ries、Chicxulub、Barringer | 23.8、185.6、1.18 km（Collins 式）；23.9、188.5、1.08 km（π 群） | 表 6：23.7、186、1.2 km |
| π 群岩石 H₁ = 0.65 与式 21 的偏差（0.1–10 km 撞击体） | −2.8% 到 +1.1% | 测试要求不超过 4% |
| Ries 在 200 km 处的超压、风速、热辐射 | 0.797 bar，145 m/s，14.8 MJ/m² | 表 6：0.80 bar，145 m/s，14.8 MJ/m² |
| Kinney–Graham 与 Collins 空爆拟合在缩放爆高 550 m 处的差 | 不到 5% | 默认 `'auto'` 在此处切换 |
| 熔融层导热通量与半空间解 | 不到 1% | Carslaw 与 Jaeger §2.5 |
| 凝固前沿与 Neumann 斯特藩解（St = 3） | 不到 1% | Carslaw 与 Jaeger §11.2 |
| 熔融层能量残差（10–1000 m） | 不超过 1.2×10⁻¹⁵ | 守恒格式 |
| 熔融层凝固时间（10、100、1000 m，2000 K，玄武岩） | 0.98、92.4、8970 年；Richardson 误差 0.02–0.03% | 时间与厚度平方成正比 |
| 快速对流岩浆洋与辐射闭式解 | 不到 0.1% | T = T₀(1 + 3AεσT₀³t/Mc)^(−1/3) |
| 岩浆洋到流变转变的时间（无大气） | 月球 500 km 深：236 年；地球 1000 km 深：580 年 | 无大气、单一温度，只能当下限 |
| Io 的潮汐加热（k₂/Q = 0.015，e = 0.0041） | 9.33×10¹³ W，2.24 W/m² | 观测约 10¹⁴ W |
| Maxwell 体耗散峰位置与峰值 | 位于预测 ηω = μ/(1 + s) 的 2 倍以内，峰值与 (3/4)s/(1 + s) 相差不到 5% | 均匀 Maxwell 体 |

##### 基准（`rtk proxy bun tests/perf/physics-0490.ts`）

测量环境：Windows 10 x64、Bun 1.4.4。所有行在同一进程内运行，每行先跑一批预热，再计时 20 批，取每次调用耗时的中位数和 p95。数字来自全量单元测试结束后、机器空闲时的一次运行。最后一列是结果校验值，用来发现输出是否被悄悄改变。

| 行 | 中位数 | p95 | 校验值 |
| --- | ---: | ---: | ---: |
| `atmosphericEntry`（闭式） | 0.51 µs | 1.50 µs | 爆高 31 424 m |
| `entryTrajectory`（每步 25 m） | 4.76 ms | 9.11 ms | 爆高 34 585 m |
| `entryTrajectory` + 误差估计 | 5.33 ms | 7.52 ms | |
| `blastOverpressurePa` | 0.05 µs | 0.10 µs | |
| `overpressureRangeM` | 6.05 µs | 6.90 µs | |
| `thermalRangeM`（三度烧伤） | 5.64 µs | 6.90 µs | |
| `craterScaling`（π 群） | 0.27 µs | 0.50 µs | Ries 终坑 23 861 m |
| `craterScaling`（Collins） | 0.22 µs | 0.30 µs | Ries 终坑 23 792 m |
| `ejectaDistribution`（512 个发射点，球面） | 95.5 µs | 138 µs | |
| `meltSheetCooling` 100 m（60 格，含误差重算） | 5.65 ms | 10.5 ms | 凝固 2.915×10⁹ s |
| `meltSheetCooling` 100 m（60 格，不含误差重算） | 5.78 ms | 10.6 ms | 同上 |
| `magmaOceanCooling`（地球，1000 km） | 136 µs | 194 µs | 转变 1.830×10¹⁰ s |
| `tidalHeating`（Io） | 0.06 µs | 0.10 µs | 9.331×10¹³ W |
| `maxwellLoveNumber` | 0.08 µs | 0.10 µs | |
| `impactEffects`（Ries，整条链） | 145 µs | 186 µs | |
| `impactEffects`（Chelyabinsk，空爆） | 4.28 µs | 6.60 µs | |

两次运行之间，同一行的中位数相差可达 25%（上一次运行中 `entryTrajectory` 为 4.18 ms，Ries 整条链为 121 µs）。p95 可达中位数的 2 倍。这一组里，熔融层计算有没有误差重算，耗时差别在噪声以内：半分辨率重算的计算量约为主算的 1/8。空爆链耗时 4.3 µs，是因为本轮在 `overpressureRangeM` 中加了峰值预检：所有阈值都达不到时直接返回 0。加预检之前为 0.91 ms。

##### 兼容性

`src/physics` 和 `src/simulation` 中的原有文件没有改动。只有 `src/physics/index.ts` 增加了重新导出，`package.json` 增加了 7 个子路径。`shockPlume`、`radiativeCooling`、`equilibriumTide` 等函数的源码未动，输出与基点 0.47.0 逐位相同，相关回归测试（sim-0300 至 sim-0360、physics-0240）照常通过。`physicsCapabilities` 描述的是刚体内核，内容不变。

##### 限制

- 进入：只有一级强度，不模拟级联破碎，也没有碎片质量分布，所以不给散布场或坑群。闭式模型适用于 1 km 以下的天体。两种模型对低空爆和撞地的划分可能不同：在数值积分中，Barringer 规模的铁质体在约 2.1 km 处达到 7 倍展开，被判为空爆；闭式模型则判为破碎后以一半速度撞地，这与表 6 一致。需要判断是否成坑时，以闭式结果为准。
- 冲击波：拟合来自 1 kt 的平地试验。能量越大越不可靠，模型不考虑地球曲率和大气分层。高空爆改用自由空气公式，这是模型上的选择（默认反射系数为 1）。
- 撞击坑：岩石的重力常数 H₁ 是本库为对齐式 21 而选取的。复杂坑深度用的是金星与地球的标定，没有标定其他重力。不考虑分层靶，也不考虑斜撞击造成的不对称。
- 喷出物：只用 45° 单一发射角，不考虑大气、行星自转和二次坑。
- 熔融层：熔体内部不对流，不计热液循环。岩浆洋只用一个温度（不考虑绝热梯度，也不考虑自底向上的结晶），不计大气。有蒸汽大气时冷却会慢几个数量级。
- 潮汐：只取 e 和倾角的最低阶，假定同步自转、均匀体。不计共振对 e 的维持，所以 Io 的阻尼时间只是瞬时值。

##### 对库的后续需求

- 进入：加入多级强度和碎片质量分布（如 Wheeler 等 2017 的碎片云模型），以便给出坑群和陨石散布。
- 冲击波：用 Collins 等 2017 的空爆数值评估替换高空爆的自由空气近似。本轮手头没有可核对的版本。
- 热演化：给岩浆洋加大气（灰体或蒸汽温室），加入自底向上结晶和导热盖层，并对熔融层做轴对称二维计算。
- 让 `planetForces` 的示意坑形可以选用 `craterScaling` 的尺寸，并为 Doomsday 的巨型撞击（`meltProvince`）提供全球熔体分布。

#### 渲染：行星写实光学

0.49 让行星圆盘、它的 Canvas 降级和 Three 地球可以按物理模型绘制大气、海面、夜面、云层和食。圆盘通过 `PlanetDisc.realism` 打开，Three 地球用 `setOcean`、`setNightEmission`、`setCloudLayer` 和带新选项的 `setEclipse` 打开。所有物理量都按同一显示约定换算：正午太阳照到白色 Lambert 面，辐亮度为 1。不打开时，三条路径的着色器源码与 0.47/0.48 逐字节相同，SwiftShader 像素哈希也相同。新子路径 `@dajiaohuang/orbcraft/gpu/realism` 提供模型参数、CPU 参考实现和 GLSL 片段，构建后 2.5 kB（gzip 1.0 kB）。说明见[行星写实渲染](../guides/realism.md)。

##### 新功能

| 特性 | 模型与出处 | 圆盘 | Canvas | Three |
| --- | --- | --- | --- | --- |
| 大气 | Rayleigh + Mie 单次散射，Chapman 透射；按气体算系数（Bodhaine 1999、Ciddor 1996、Sneep & Ubachs 2005） | 临边光、晨昏带、日落色、空气透视 | 同 | 0.28 起已有，海面反射新用分段积分 |
| 海面 | Cox–Munk 1954 斜率分布、精确 Fresnel、Smith 遮蔽、白浪（Monahan 1980、Koepke 1984）、天空反射 | 有 | 有 | 有 |
| 夜面 | 城市灯光 100 nW cm⁻² sr⁻¹（Elvidge 2017），晨昏段 +3° 到 −6° 渐亮；Planck 热辐射 700–1450 K | 有 | 有 | 有 |
| 云层 | delta-Eddington 双流（Joseph et al. 1976），g = 0.85，Newton 反解光学厚度，云影随太阳方向位移 | 有 | 有 | 有 |
| 食 | 线性临边昏暗 u = 0.6，6 环精确平均；遮挡体大气把阳光折射进本影（Link 1956） | 有 | 有 | 有 |
| 曝光 | `realism.exposure`，作者设定 | 有 | 有 | 用 `toneMappingExposure` |

`createEclipseField` 新增第四个参数 `{limbDarkening}`，`EclipseBody` 新增 `atmosphere`。不传它们时，返回值与 0.48 相同。

##### 精度

| 检查 | 结果 |
| --- | --- |
| 空气 Rayleigh 截面 σ(550 nm) | 4.511 × 10⁻³¹ m²（Bodhaine 1999：4.513） |
| 地球 τ_R(550 nm) | 0.0969（Bodhaine 1999：0.0973） |
| 临边 16 步，相对 4096 步 | ≤ 2.7% |
| 空气透视，均匀 8 步 → 0.7 标高分段 4 + 4 步 | 24–40% → ≤ 5.4% |
| 海面反射天空，均匀 4 步 → 分段 4 + 4 步 | 91% → ≤ 5.9% |
| 闪光方向反照率，太阳天顶 30°，风 2 / 7 / 15 m/s | 0.0224 / 0.0230 / 0.0236 |
| 云反照率，delta-Eddington 对 Monte Carlo（5 组 τ、μ₀） | 最大差 0.020 |
| 光学厚度反解往返 | 8 位有效数字 |
| 临边昏暗遮挡，对细网格直接积分 | < 0.01 |
| 月全食本影中心照度（RGB，相对太阳） | 1.2 × 10⁻⁴、3.0 × 10⁻⁶、2.6 × 10⁻¹⁰ |

##### 默认输出

- 源码：16 种自然材质变体、4 种预览、4 种基础圆盘、顶点着色器、Three 地表片元与顶点、散射壳层和三段共享 GLSL 的 sha256，等于 af893f3（0.47.0）。
- 像素：SwiftShader 下自然圆盘、带食圆盘、基础圆盘、两种 Canvas、Three 地球和带食的 Three 地球，FNV 哈希等于未改动源码的结果。
- Canvas 4 种无图圆盘的哈希等于旧源码。

##### 帧开销

`tests/realism/audit-0490.ts`，RTX 5070 Ti（ANGLE D3D11）。圆盘和 Three 为 768 × 768 的 GPU 时间（`EXT_disjoint_timer_query_webgl2`，60 帧中位数），Canvas 为 384 × 384 的 CPU 时间。“+ 大气”是物理光度加 `EARTH_ATMOSPHERE`，其余“+”行在此基础上再加一项。热辐射和月全食不带大气。“全部”为含臭氧表的大气加海面、夜面灯光、云层和食。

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

物理变体在 D3D11 上首次链接约 10 s，自然材质约 3.5 s，编译期间圆盘画自然材质。SwiftShader 下（768 px）圆盘默认 195 ms、全部 405 ms，Three 默认 568 ms、全部 1049 ms。

##### 限制

- 火星尘埃按灰色处理，画不出天空的黄褐色。
- 云层是单层平行平面，没有体积阴影和侧面。
- Three 地球的空气透视仍是 0.28 的均匀 8 步。为保持默认输出不变，没有改；圆盘和 Canvas 用分段积分。
- Three 材质保留 0.48 的夜面底光 0.2%，长曝光下会盖过月食的红光。
- 月食折射没有计入高阶散射和臭氧，颜色偏红，缺少本影边缘的青蓝色。
- 潮汐形体和透镜下，物理大气按球体处理。物理模式下点光源图层被简化。
- Canvas 对大气逐样本积分，384 px 约 0.2–0.3 s，适合静态图和预览。
- 测试和审计用的夜光掩膜是合成数据。库不附带地球夜光数据。

#### 投影与测地

本线在投影目录中新增 31 种投影，总数从 74 种增至 105 种，每种都有独立入口、懒加载选项、往返测试和名称表项。测地方面补上椭球上的测量：测地线多边形周长、恒向线、克吕格级数横轴墨卡托与 UTM、七参数赫尔默特基准变换，以及子午线弧长等辅助纬度。新增的畸变工具用于量出任意投影的蒂索指示椭圆，并把面积、角度和尺度畸变做成标量图层。所有结果都用公开算例核对过，包括 GeographicLib、IOGP 第 7-2 号指南和 Snyder 1987。已有投影的代码与构建产物逐字节不变。用法见[投影目录扩充、椭球测量与畸变](../guides/projection-tools.md)。

计时取自 Windows 10、i9-14900KF、Bun 1.4.4，机器同时有其他负载。尺寸为 rolldown 打包后 gzip level 9 的字节数，对照为 0.47.0（af893f3）。

##### 新增投影（31 种）

- 伪圆柱 17 种：瓦格纳 I–III，普特宁什 P2、P3、P3′、P4′、P5、P5′、P6、P6′，韦伦斯基奥尔 I，卡夫赖斯基 V，四次等积，麦克布赖德-托马斯正弦，哈塔诺，温克尔 I。其中 16 种带行函数，在 `src/projections/separable.ts` 中把正向、逆向和逐行计算写成同一套算术，三者按位一致。
- 圆柱 7 种：霍博-戴尔（37.5°）、特里斯坦·爱德华兹（37.4°）、史密斯等面（37.07°）、巴尔塔萨（50°）、托布勒世界方图（55.65°）、布劳恩、高尔等距。
- 横轴 2 种：卡西尼、横轴等积圆柱。采用 d3 式横轴写法，世界图的 `unitWidth` 取 2π。
- 其他 5 种：艾里、尼科洛西、金兹堡 VI、金兹堡 IX、埃克特-格赖芬多夫。
- 正逆变换的往返误差在 ±85° 纬度、±175° 经度内小于 10⁻⁶°，实测多数在 10⁻¹² 量级。d3-geo-projection 的金兹堡 VI 求逆只精确到 1.3×10⁻⁵°，原因是它的牛顿迭代漏掉了 hφ³ 项的导数；本库用两步牛顿迭代修正（`src/projections/polish.ts`），误差降到 2×10⁻¹³°。
- 17 种等积投影的面积比在每个半球上恒定，相对变化小于 10⁻⁷；与 1 的偏差来自 PROJ 系数的舍入，例如 P6 为 1.0000011，P6′ 为 0.999989。韦伦斯基奥尔 I 的面积比为 5π/12。
- P6 和 P6′ 用 `asinh θ` 代替 PROJ 的 `log(θ + √(1+θ²))`，结果奇对称到最后一位。原来的北边界因 log 的抵消误差多出 3×10⁻⁸，现已与南边界一致。

##### 行逆变换 `./projections/row-inverse`

覆盖新增的 24 种圆柱和伪圆柱投影：16 种按位一致，8 种在相机不倾斜时线性插值，误差小于 10⁻⁹°。在 1280×720 的帧铺满地图时，与精确逆变换对比：

| 投影 | 精确 ms | 快速 ms | 加速 |
| --- | ---: | ---: | ---: |
| putnins-p2 | 189.5 | 41.6 | 4.6× |
| putnins-p6 | 360.5 | 104.5 | 3.5× |
| kavrayskiy-5 | 436.4 | 93.0 | 4.7× |
| wagner-2 | 280.2 | 73.4 | 3.8× |
| hatano（相机纬度 0） | 193.6 | 14.2 | 13.6× |
| hobo-dyer | 112.4 | 32.6 | 3.4× |
| braun | 116.2 | 34.2 | 3.4× |
| gall-isographic | 89.3 | 34.0 | 2.6× |
| winkel-1 | 177.2 | 67.8 | 2.6× |

地图只占视口一部分时（缩放 1.2），地图外的像素仍逐个经过 `invertPoint` 判定，加速只有 1.0 到 1.2 倍。

##### 椭球测量

| 功能 | 入口 | 核对 | 结果 |
| --- | --- | --- | --- |
| 测地线多边形周长与有向面积 | `./geodesy`（`geodesicRingMeasure` 等） | GeographicLib 南极洲 18 点算例：16831067.893 m，13662703680020.1 m² | 周长差 < 1 mm，面积差 < 1 m² |
| 子午线弧长与反解 | `./geodesy/auxiliary` | Karney 测地线沿子午线 | 差 < 10⁻⁶ m；反解差 < 10⁻¹⁴ rad |
| 恒向线 | `./geodesy/rhumb` | RhumbSolve：JFK 到樟宜 103°34′58.2″，18523563 m；沿该方位 20000 km 到 01°46′36.0″S 116°52′59.7″E | 方位差 < 0.05″，距离差 < 0.5 m；扁率为 0 时与球面函数相对差 < 10⁻¹¹ |
| 横轴墨卡托、UTM | `./geodesy/transverse-mercator` | Snyder 算例（克拉克 1866）：x 127106.5 m，y 4484124.4 m，k 0.9997989 | 差 < 0.1 m；3900 km 内往返 < 10⁻⁸ m |
| 地心坐标与赫尔默特变换 | `./geodesy/datum` | IOGP 第 7-2 号指南 EPSG 9602 及 9606/9607 算例 | 地心坐标差 < 1 mm；七参数结果差 < 6 mm；逆变换 < 10⁻⁸ m |

本库不内置任何具体基准的参数。

##### 畸变工具 `./overlays/distortion`

提供 `tissotAt`、`tissotIndicatrices`、`drawTissotIndicatrices`（椭圆或投影小圆）、`distortionGrid`、`distortionLayer`（`ScalarLayer`）和 `distortionSummary`。用墨卡托、等距圆柱、兰伯特等积圆柱和方位等距投影的闭式 h、k、ω 核对，相对误差小于 10⁻⁶。

##### 体积（gzip，字节）

| 入口或导出 | 0.47.0 | 本线 |
| --- | ---: | ---: |
| `.`（整个入口） | 15,017 | 16,865 |
| `.` 的 `projectionNames` | 2,176 | 2,959 |
| `./projections` | 22,011 | 28,083 |
| `./projections/catalog` 首屏 | 5,517 | 7,367 |
| `./geodesy` | 11,680 | 11,914 |
| `./editor` | 17,870 | 18,054 |
| 新入口 `row-inverse` / `auxiliary` / `rhumb` / `transverse-mercator` / `datum` / `distortion` | — | 1,512 / 902 / 1,516 / 2,149 / 1,203 / 2,321 |

增量来自 31 个新名称和选项表项。`createProjection`、`invertPoint`、单个投影入口和视域裁剪的体积都没有变化。

##### 已有投影不受影响

0.47.0 与本线的 `dist` 中，全部已有投影入口、`core/projection.js`、视域裁剪和 `terrain/fastInverse` 逐字节相同。不同的只有 ID 与名称表、目录列表、`geodesy.js`、根入口的再导出，以及含 ID 表的地形 worker。`tests/unit/projections.spec.ts` 对已有投影的检查没有改动，全部通过。`tools/perf/proj-0180.ts` 交替运行 3 轮取最小值，两版各行之比在 0.95 到 1.14 之间，代码相同，属于测量噪声。

##### 限制

- 未加入斜轴墨卡托、卡希尔式蝴蝶和半球中断布局：它们的接缝或八面体顶点正好落在地图中心，需要核心支持相机偏移或布局旋转。格林戈尔滕投影未加入，因为 d3 的逆变换只精确到 4×10⁻⁵。
- 新投影都按球面计算；椭球横轴墨卡托只在 `./geodesy/transverse-mercator` 中提供，不作为地图投影注册。
- 恒向线不计算恒向线与赤道之间的面积（RhumbSolve 的 S12）。

#### 数据：流式地形与格式解码

这一轮补齐了地形和数据加载的主要缺口。以前读 COG 要装 `geotiff`，没有按屏幕误差选瓦片的流式加载器，网络出错时界面拿不到可显示的状态，空洞填补也不会注明哪些值是插值。现在有十个新入口：流式加载器每帧按屏幕误差选瓦片、按优先级请求、取消过时的加载，内存预算是软上限，可以接 IndexedDB 持久层。COG、quantized-mesh 和 RGB 编码高程有了不依赖外部包的解码器。缺测掩膜和两种填补都会标注插值来源，单位统一换算成米。网络请求带退避重试，状态可以直接接到 React。没有新增必需的运行时依赖。在同一台机器上用合成输入测量，飞行 360 帧时每帧 `update` 的中位数是 0.32–0.37 ms，第 95 百分位是 0.54–0.61 ms。同样的 1024² 窗口，读 Deflate 整型 COG 用 8.1–12.4 ms，geotiff.js 用 12.8–23.0 ms。读 LZW 浮点 COG 用 41–58 ms，geotiff.js 用 141–228 ms。

##### 新入口

| 入口 | 内容 |
| --- | --- |
| `./terrain/streaming` | 地理（TMS，2×1 根瓦片）和 Web Mercator 分块；`selectTiles` 按屏幕误差选瓦片，带预算和地平线剔除；`TerrainStreamer` 负责请求、软预算缓存、祖先回退、取消和失败退避 |
| `./terrain/stream-sources` | `rgbDemTileSource`、`quantizedMeshTileSource`、`cogTileSource`、`tileUrl`、`streamedTileBytes` |
| `./terrain/missing` | `missingMask`、`fillVoids`（`idw` 或 `laplacian`）、`fillGridVoids`；每次填补都返回 `filled` 掩膜、`label` 和 `provenance` |
| `./data/cog` | 不依赖 geotiff 的 COG 读取：经典 TIFF 和 BigTIFF、两种字节序、分块与条带、交错与分平面存储；压缩支持无压缩、Deflate、LZW 和 PackBits，预测器支持水平差分和浮点；还会读取 GDAL 的 nodata、scale、offset、单位和 GeoKeys。按窗口合并范围请求并缓存解码后的瓦片 |
| `./data/quantized-mesh` | Cesium quantized-mesh-1.0 的解码和编码，包括法线、水体掩膜和元数据扩展、gzip、32 位索引；可以栅格化成 `ElevationGrid` |
| `./data/rgb-dem` | Terrarium、Terrain-RGB（`mapbox`）和 16 位灰度高程。自带 PNG 解码，不经过 canvas，Node 与浏览器结果逐值相同 |
| `./data/units` | 米、千米、国际英尺（0.3048 m）和美国测量英尺（1200/3937 m），EPSG 9001/9002/9003/9036；`toMetres` 不写回输入 |
| `./data/network` | `backoffDelay`（全抖动或等抖动）、`NetworkStatus`（兼容 `useSyncExternalStore`）、`watchOnline`、`waitUntilOnline`、`navigationSignal`、`resilientFetch`、`fetchBytesResilient` |
| `./data/tile-queue` | `TileRequestQueue`：优先级堆、并发上限、相同键合并、`retain` 每帧取消、`abortOn` 导航时中止 |
| `./data/tile-store` | `TileCache` 软预算 LRU（当前帧固定的瓦片不被驱逐）；`createTilePersistence` 在浏览器里用 IndexedDB，在 Node 和 Bun 里用内存层 |

`./data/verified` 的 `fetchWithRetry` 新增三个可选项：`delayMs` 可以是函数（用于退避）、`onRetry` 报告每次重试、`wait` 替换等待函数。新增导出类型 `FetchRetryEvent`。不传这些选项时行为与之前相同。原有测试和 `fetchWithRetry` 的新测试都通过。

##### 测量

运行 `bun tests/bench/terrain-data-0490.ts`。环境是 Bun 1.4.4、Windows x64，机器上同时有其他任务。输入是合成的平滑地形，不代表任何真实数据集。表中给出第二、三次运行的范围。第一次运行只预热两次，数字偏高，单独列出。

| 测量 | 结果 |
| --- | --- |
| Terrarium PNG 256²（154 KiB） | 2.2–3.7 ms，17.8–29.4 Mpx/s（第一次运行 5.2 ms）。分项：inflate 0.7 ms，PNG 去滤波 0.7 ms，RGBA 转高程 0.4 ms |
| Terrarium PNG 512²（616 KiB） | 6.9–14.4 ms |
| quantized-mesh 65² 顶点（8192 个三角形，73 KiB） | 解码 0.12–0.26 ms，每秒 3851–8403 块；栅格化成 65² 网格 0.22–0.43 ms |
| COG Int16 Deflate + 水平差分，1024²，16 块 | 8.1–12.4 ms（84–130 Mpx/s）；geotiff.js 3.0.5 为 12.8–23.0 ms |
| COG Float32 LZW + 浮点预测器，1024² | 40.9–57.7 ms；geotiff.js 为 141–228 ms |
| COG Int16 无压缩，1024² | 4.9–8.7 ms；geotiff.js 为 13.4–14.2 ms |
| IDW 填补，512²，12.9 % 缺测 | 26.6–37.2 ms |
| 拉普拉斯填补，同一输入 | 91.6–103.4 ms，260 次迭代 |

流式加载的单帧开销：相机从 200 km 高度降到 3 km，经纬度各移动几度，共 360 帧，帧间隔 16 ms。视口高 1080 px，Web Mercator 分块，最深 14 级，内存预算 64 MiB。请求延迟为 5–40 ms 的随机值。解码的是真实的 256² Terrarium PNG。

| 指标 | 第 50 百分位 | 第 95 百分位 | 最大值 |
| --- | --- | --- | --- |
| `update` 总耗时 | 0.32–0.37 ms | 0.54–0.61 ms | 2.2–3.0 ms |
| 其中只算选瓦片 | 0.08–0.10 ms | 0.12–0.14 ms | 0.24–0.41 ms |
| 16 ms 定时器的延迟（主线程被占用） | 0.8 ms | 1.8–2.0 ms | 3.3–4.2 ms（第一次运行为 27.7 ms） |

平均每帧想要 75 块瓦片，共解码 442 块，平均每块耗时 2.8–2.9 ms（包含异步等待）。视角移开后取消了 35 次加载，驱逐 186 块瓦片，缓存停在 63.8 MiB。360 帧中有 195 帧完整显示。

##### 正确性

- 7 个合成样例都提交在 `tests/fixtures/terrain-formats/`，每个都小于 2 KiB。`generate.ts` 用独立实现的 TIFF、BigTIFF、PNG 和 quantized-mesh 写出器生成样例，不调用被测的解码器，重新生成的字节完全相同。COG 样例覆盖 Deflate、水平差分和概览层，大端序、LZW、浮点预测器和 PixelIsPoint，以及 BigTIFF、分平面存储和 PackBits。
- 两个小端序样例与 geotiff.js 逐样本一致。geotiff.js 读大端序文件的浮点预测器数据时会读错：它的预测器输出主机字节序，却按文件字节序读取。本库按 libtiff 的 fpAcc 读取，这个样例与它的定义逐值比对。
- `encodeQuantizedMesh` 重新编码样例，结果与样例逐字节相同。
- 浏览器测试（Chromium）：IndexedDB 中的瓦片在新建持久层对象后仍能读到，第二个流式加载器完全从 IndexedDB 读取，不发网络请求。本库的 PNG 解码与浏览器关闭颜色管理后的 canvas 解码逐值相同。`pagehide` 会中止导航信号。
- 拉普拉斯填补后平面仍是平面，误差小于 0.01 m。IDW 填补后常数仍是常数，结果不超出空洞边缘的取值范围。两种填补都不修改输入，输入按字节比对。

##### 修正与取舍

- 写这一轮时发现，`PersistentByteStore.schedule` 默认最多排队 4 个写入，流式突发时大部分瓦片没有写进持久层。瓦片持久层现在默认最多排队 4096 块或 32 MiB。不同命名空间的记录默认保留，只有一个瓦片集独占数据库时才需要打开 `dropOtherNamespaces`。
- `TileCache` 的预算是软上限。刚写入的瓦片在它自己的 `set` 中不会被驱逐，到下一帧的 `pin` 再决定去留。当前视图需要的瓦片可以超出预算，`overBudgetBytes` 会报告超出量。
- `TerrainStreamer` 每帧先收集所有请求，再按优先级从高到低发出，粗层优先，同层内屏幕误差大的优先。已经在队列里的瓦片只调整优先级，不会累积调用方。

##### 限制与后续

- 解码在主线程进行。单块 256² Terrarium PNG 约 2–3 ms，一帧内到达几块就会占掉几毫秒。下一步是提供 Worker 解码的数据源包装。
- COG 只读与天体经纬度一致的地理坐标系，不做重投影。JPEG、ZSTD、LERC 和 WebP 压缩要通过 `decompress` 钩子接入，或改用 `./data/geotiff`。
- PNG 解码不支持 Adam7 隔行扫描和低于 8 位的位深，遇到时会抛出 `PngError`。
- 默认几何误差采用 Cesium 高度图地形的经验系数 0.25。quantized-mesh 数据集如果自带每层几何误差，应通过 `geometricError` 传入。
- 地平线剔除只检查瓦片在经纬度上离相机最近的那一点，以最低起伏的球面作遮挡体，第 0 层不剔除。对靠近两极的大瓦片，这只是近似。
- `PersistentByteStore` 每次写入一个事务。突发写入较多时，可以考虑在这里批量写入。
- `./data/image-window` 里还有一份私有的 canvas 解码函数，可以和 `./data/rgb-dem` 合并，这一轮没有改动。

#### 编辑与世界包

本版给内容包和世界工程补上了成套的编辑工具：编辑写成数据，可以撤销、重做、分组、存档和重放。两个版本之间可以求差异，三个版本之间可以合并，冲突精确到条目和字段。区域的切分、合并和改边保持共享边不断开，每一步都用现有的拓扑检查核对。实体、事件、关系和区域可以逐字段记录来源、日期和可信度。时间线支持自拟历法（自定月份、闰日规则、纪元和星期），可以按历法单位查询范围。旧的包读入后与以前完全相同，新字段都是可选的，界面默认不显示出处。新增三个入口：`./editor/model`、`./content/pack-diff` 和 `./content/timeline`；命令行工具是 `tools/packs/diff.ts`。

计时取自 Windows 10、i9-14900KF 的同一台机器，Bun 1.4.4，测试时机器上还有其他任务在跑。每项预热一次后测 7 次，取中位数。

- **统一编辑模型**（[说明](../guides/world.md#editor-model)，入口 `./editor/model`）：`EditOp` 是 set、insert、remove 和 move 四种文档编辑及其分组。每个编辑记下被替换的值，逆操作是精确的。`EditSession` 提供撤销和重做（默认上限 200 步）、可嵌套的 `begin`/`commit`/`cancel` 与 `transaction`、按键合并连续编辑（`coalesce`，用于拖动）、`accept` 拒绝钩子和订阅。编辑按写时复制应用，未改动的部分沿用原对象。
  - 构造函数覆盖区域（`addRegion`、`setRegionGeometry`）、线（`addLine`、`setLineCoordinates`）、点（`addPoint`、`movePoint`）、名称（`setLabel`，可指向实体、事件、区域、图层或地点）、关系（`addRelation`、`setRelation`）、时间线条目（`addTimelineEntry`、`setTime`）和归属。`editKindOf` 按路径说明一个编辑属于哪一类。
  - 日志 `orbcraft.edit-journal/v1` 记录每一步和撤销、重做。`serializeEditJournal` 把 `-0`、`NaN`、`±Infinity` 和类型化数组写成带标签的对象，外形相似的普通对象会转义。测试用 2,000 个随机双精度数（含次正规数和 `2^53+2`）逐位读回。`replayPackJournal` 在同一个起点上重放日志，得到相同的包和撤销栈。
- **差异与三方合并**（[说明](../guides/content.md#content-pack-diff)，入口 `./content/pack-diff`）：`diffContentPacks` 给出最少的编辑和按条目、字段整理的报告。实体按 `ref` 对应，其他集合按 `id`，区域图层里的区域、迁徙的各段和谱系树的节点也按 `id`。重新排序按最长递增子序列算出最少的移动，不写成删了再加。`mergeContentPacks3` 逐字段合并，冲突分四类：双方都改、一方删一方改、双方新增同 id 但内容不同、顺序冲突。`prefer` 可取 `ours`（默认）、`theirs`、`base` 或 `provenance`（可信度高者优先，其次日期较新者），`resolve` 钩子可逐个裁决，`generatedAt` 不算冲突。通用的 `diffDocuments` 和 `mergeDocuments` 对任意 JSON 文档可用。`./worlds` 新增 `diffWorldProjects` 和 `mergeWorldProjects3`，世界工程的图层和要素按 `id` 对应，地形网格整体比较。
  - 命令行：`bun tools/packs/diff.ts a.json b.json` 列出差异；`--base base.json ours.json theirs.json --out merged.json` 合并，并报告合并后新出现的校验问题。工具自动识别内容包和世界工程。退出码 0 表示无差异或干净合并，1 表示有差异、冲突或新问题，2 表示错误。没有 `--force` 时不覆盖已有文件。
  - 1 万个实体的合成包（36,348 条声明、8,000 条关系、2,000 个事件，规范 JSON 13.9 MB，`bun tools/packs/bench-diff.ts`）：

    | 操作 | 中位数 ms | 最快 ms | 结果 |
    | --- | ---: | ---: | --- |
    | `JSON.parse` 整个包（对照） | 78.6 | 63.0 | 10,000 个实体 |
    | `serializeContentPack`（对照） | 108.4 | 86.9 | 13,898,650 字符 |
    | 差异：内容相同、分别解析 | 117.5 | 90.7 | 0 个编辑 |
    | 差异：200 处随机改动、分别解析 | 116.3 | 92.2 | 188 个编辑 |
    | 差异：同一会话的 200 次编辑（共享未改部分） | 4.2 | 2.7 | 228 个编辑 |
    | 应用差异（逐条核对旧值） | 25.9 | 15.9 | 10,008 个实体 |
    | 三方合并：双方各 200 处随机改动、分别解析 | 156.2 | 117.1 | 1 个冲突 |
    | 三方合并：双方各 200 次会话编辑 | 8.8 | 8.2 | 0 个冲突 |
    | 三方合并：双方都没改、分别解析 | 150.2 | 137.1 | 0 个冲突 |

    分别解析的两份包，差异和合并的耗时与解析一遍相当，因为要逐值比较整个文档。由编辑会话得到的版本共享未改动的对象，相同引用直接跳过，差异约快 28 倍，合并约快 18 倍。正确性在测试里核对：1 万实体的包上，差异应用后与目标逐字节相同，合并结果包含对方所有未冲突的新增条目；300 实体的包上用 12 组随机改动核对差异的应用与逆操作。
- **保持拓扑的区域编辑**（[说明](../guides/world.md#editor-model)）：`splitPackRegion`、`mergePackRegions` 和 `reshapePackBorder` 在平面和球面上都可用。切线和改边的端点可用 `snap` 吸附到已有顶点或边上，球面上沿大圆弧吸附。共享边只改一次，两侧使用同一串顶点。邻居只共享改动段的一部分时拒绝，并提示先改到交汇点。编辑前后各跑一次 `checkRegionTopology`，`problems` 只列编辑新增的问题；`policy: 'refuse'` 时抛出 `RegionEditError`。声明了 `adjacency` 的图层同步更新邻接表。合并区域时，被并入区域的归属和子区域改指向保留的区域。环的绕向与输入相同（两种绕向、平面和球面都有测试）。`./editor` 新增底层的 `reshapeBorder` 和 `snapPosition`。
- **字段出处**（[说明](../guides/content.md#content)）：实体、事件、关系、区域图层和区域新增可选的 `provenance`：`source`、`date`（ISO 8601 的年、年月或日期）、`confidence`（`contested`/`low`/`medium`/`high`）、`by` 和 `note`，`fields` 按点分路径为单个字段另记。`provenanceOf` 取最长前缀匹配的那条，`stampProvenance` 和编辑模型的 `withProvenance` 写入出处。`validateContentPack` 会报告未知来源、日期格式错误、未知可信度以及指向不存在字段的出处。界面：`RelationList` 的 `showProvenance` 和 `Datings` 的 `provenanceOf` 打开出处说明（新组件 `ProvenanceNote`，类名 `oc-provenance`），默认不打开，输出与 0.47 相同。
- **历法与时间线**（[说明](../guides/content.md#content-timeline)，入口 `./content/timeline`）：`createCalendarRegistry` 自带格里历（中英文名，中文模板 `{era}{year}年{slot}{day}日`），可以登记自定义历法，也可用 `registerKind` 接入新的历法类型。`days` 类型基于 `./content/days`，支持自定月份、闰日（按周期叠加例外）、前后计数的纪元和每月重置的星期。格式化与解析按语言使用名称和模板，解析会核对星期。`createTimeline` 和 `packTimeline` 支持按轴值或历法单位（纪元、年、月、日）查询，模式有 `overlap`、`within`、`starts` 和 `ends`，可按时间排序。历法范围按整日计算，不含 `to` 之后那天的开始；轴范围两端都包含。测试用一部原创历法覆盖了以下边界：平年和闰年的闰节日（每 4 年一次，逢 100 年不闰）、305 天和 304 天的年、纪元交界、公元前、开放的纪元、结束早于开始的空范围、无天数的单位、无穷端点，以及与格里历的互换。

兼容性：包格式仍是 `orbcraft.content/v1`，新增字段都是可选的。没有出处的包序列化结果与以前逐字节相同，校验结果也相同（有测试）。`./content`、`./editor`、`./worlds` 和 `./react/content` 只新增导出。测试新增 7 个文件、77 个用例。

已知限制：

- 合并按字段进行，不合并同一字符串内部的文字改动，也不合并几何内部的坐标。两边都改了同一区域的边界时，报告为一个冲突，不做几何合并。
- 合并之后，一方删除的字段可能仍被另一方的字段出处引用。这时 `validateContentPack` 会报告这条出处，需要手工处理。命令行把它列为合并新增的问题。
- 改边要求邻居共享整段边界。只共享一部分时，需要分几次改，每次改到交汇点为止。
- 时间线把历法换算到登记表轴历法的年数上（默认格里历，1950 年为 0）。自定义历法的条目需要用 `registry.dayToAxis` 换到这条轴上，不能直接用该历法自己的 `dayToAxis`。
- 基准是合成数据。真实世界包的字段更深、几何更大，分别解析时比较的耗时会随 JSON 体积增长。

#### 界面：共享组件与无障碍

这一轮先只读检索了 28 个站点的源码，统计它们各自重写过哪些界面件。面包屑有 6 个站点写了 9 份，标签页 6 份，时间滑块 4 处，分享和复制 5 处，快捷键 6 处，对话框与焦点陷阱 6 处，手机菜单和 “更多” 折叠 8 处。键盘和读屏行为各不相同，没有一个站点有明暗切换。0.49 把其中与作品无关的 10 个组件收进库里，外观全部取自 `--oc-*` 令牌。新入口 `./react/a11y` 提供焦点、快捷键、减少动态、播报，以及一套不依赖 axe-core 的 21 条 WCAG 2.2 AA 规则。站点工具包据此新增对比度和键盘冒烟检查。随后用这些检查读取 27 个已构建站点：22 个首页在明暗、桌面和手机四种组合下没有违例，其余 5 个的问题列在下文。默认输出不变，新行为都要显式引入。

完整的页面组合见[站点外壳](../guides/site-shell.md)。

##### 新增

| 入口 | 名称 | 说明 |
| --- | --- | --- |
| `./react/a11y`（新） | `useFocusTrap`、`trapTabKey`、`focusableElements` | 焦点留在面板里，关闭后归还 |
|  | `rovingIndex`、`moveFocusByKey` | 方向键、Home、End，支持从右到左 |
|  | `useHotkeys`、`matchHotkey`、`parseHotkey`、`formatHotkey`、`isTypingTarget` | `/`、`mod+k` 等；输入框内和输入法组字（`isComposing`、keyCode 229）时不触发 |
|  | `usePrefersReducedMotion`、`useMediaQuery`、`matchesMedia` | 服务端渲染给定默认值 |
|  | `announce`、`VisuallyHidden` | 页面唯一的 `status` / `alert` 播报区 |
|  | `auditA11y`、`a11yAuditSource`、`A11Y_RULES`、`contrastRatio`、`parseColor`、`compositeColor`、`relativeLuminance` | 21 条规则；颜色按 WCAG 2.2 的相对亮度计算 |
| `./react/ui` | `Tabs`、`SegmentedControl`、`Disclosure`、`Dialog` | ARIA 标签页、单选组、展开块、原生 `<dialog>` 模态 |
| `./react/shell` | `Breadcrumbs`、`NavMenu`、`ThemeToggle`、`useTheme`、`applyTheme`、`themeScript`、`ShareButton`、`shareLink`、`KeyboardShortcuts` | `SiteShell` 新增可选 `menu`、`keepSearch` |
| `./react/map-ui` | `TimeSlider` | 年代滑块，前后一步、播放、刻度 |
| `./site` | `a11yCheck`、`contrastCheck`、`keyboardCheck`、`auditPage`；`SMOKE_CHECKS.a11y` / `contrast` / `keyboard` | 冒烟检查，按配色各跑一遍 |
| `styles/kit.css`（新） | 上述组件的外观 | `oc.components` 层；44 px 触控目标、安全区、减少动态、强制颜色、打印 |
| `styles/tokens.css` 与 5 个预设 | `--oc-line-strong` | 输入框边框，对比度 ≥ 3:1 |

##### 已有组件的修正

| 组件 | 以前 | 现在 |
| --- | --- | --- |
| `Legend` | 有标题的图例是一个没有名称的 `group` | 由标题 `aria-labelledby` 命名 |
| `MapCard`、`Drawer` | 没有标题时没有名称 | 新增 `label`，作 `aria-label` |
| `MapToolbar` | 方向键在从右到左排版里不反向；没有焦点时按 “上一个” 的序号有误 | 与 `Tabs` 共用 `moveFocusByKey` |
| `Drawer` | 自带一份 Tab 循环 | 与 `Dialog`、`NavMenu` 共用 `trapTabKey` |
| `SearchBox`、`ProjectionSelect` 边框 | `--oc-line`，12 套颜色中 1.75–2.8:1，未达 1.4.11 | `--oc-line-strong`，在底色和面板色上 3.1–3.9:1 |
| `useLanguage` | 自带本地保存逻辑 | 与 `useTheme` 共用 `useKeptChoice`，行为不变 |

令牌对比度由 `tests/unit/a11y-tokens-0490.spec.ts` 检查。范围是 `tokens.css` 与 5 个预设的浅色和深色，共 12 套。正文、次要文字、强调色、危险、警告、示意、未核实这几类文字在各自底色上要达到 4.5:1。成功色、焦点环和 `--oc-line-strong` 要达到 3:1。

##### 测量

**体积**：rolldown 压缩并摇树，依赖外置，命令是 `bun tests/perf/ui-sizes-0490.ts`。

| 引入 | 字节 | gzip |
| --- | ---: | ---: |
| `Tabs` | 2003 | 1031 |
| `SegmentedControl` | 1658 | 874 |
| `Disclosure` | 747 | 434 |
| `Dialog` | 2701 | 1207 |
| `Breadcrumbs` | 1891 | 924 |
| `ThemeToggle` + `useTheme` | 2771 | 1203 |
| `themeScript` | 235 | 198 |
| `ShareButton` | 2838 | 1385 |
| `KeyboardShortcuts` | 6024 | 2539 |
| `NavMenu` | 5333 | 2206 |
| `TimeSlider` | 2373 | 1021 |
| `useFocusTrap` | 1490 | 748 |
| `moveFocusByKey` + `rovingIndex` | 1112 | 616 |
| `useHotkeys` | 2071 | 1049 |
| `usePrefersReducedMotion` | 509 | 294 |
| `announce` + `VisuallyHidden` | 954 | 551 |
| `contrastRatio` | 1654 | 847 |
| `auditA11y`（开发用） | 16799 | 6125 |
| `a11yAuditSource`（开发用） | 16906 | 6186 |
| `./site` 三个检查（Node） | 20425 | 7577 |
| 整套外壳（10 个名称） | 21777 | 7604 |
| 对照：`SiteShell` | 3330 | 1471 |
| 对照：`Legend` | 1452 | 752 |

| 样式表 | 字节 | gzip |
| --- | ---: | ---: |
| `kit.css`（新） | 16116 | 3695 |
| `ui.css` | 21900 | 4464 |
| `tokens.css` | 5663 | 2045 |

`tests/unit/shaking-0490-ui.spec.ts` 检查组件之间互不携带代码。0.27 的外壳、搜索框和地图控件也不含新组件。

**站点首页审查**：只读，从本地 `dist` 提供，外部请求全部拦截。命令是 `bun tests/perf/site-a11y-0490.ts D:/repo`，日期 2026-12-20，Chromium。

| 站点 | 桌面浅 | 桌面深 | 手机浅 | 手机深 | 键盘 |
| --- | ---: | ---: | ---: | ---: | --- |
| arda、azeroth、ochre、open-worlds、orions-arm、paradox、sagan4、serina、snaiad、stellaris、traveller（11 个） | 0 | 0 | 0 | 0 | 无问题 |
| continent、dune、glorantha、lands-between、megacity、nirn、rune-world、teyvat、toril、westeros（10 个） | 0 | 0 | 0 | 0 | 地图画布聚焦时没有轮廓 |
| scp | 0 | 0 | 0 | 0 | 地图容器聚焦时没有轮廓 |
| hyborian | 3 | 1 | 4 | 2 | 无问题 |
| lovecraft | 1 | 0 | 1 | 0 | 无问题 |
| warhammer | 2 | 2 | 0 | 0 | 无问题 |
| homo | ≥200 | ≥200 | ≥200 | ≥200 | 第一站是地图画布 |
| solar | 2 | 2 | 1 | 1 | 第一站是首次引导的关闭按钮 |

evo 没有本地构建，未测。各站点的具体问题与修法：

- hyborian `src/style.css:1`、lovecraft 同一行：设了 `--oc-surface`，没设 `--oc-raised`。浅色下跳转链接显示为青色字配白底，对比度 1.99:1 和 1.91:1。
- hyborian：页面里有两个 `main`，`#main > main.map-page`；图例标签 `.oc-placement-label` 对比度 2.77:1；手机上 “更多” 按钮 22 px 高。
- warhammer：时间段标题旁的文字链接和页脚链接只有 18–20 px 高，彼此又挨得近。
- homo：时间轴的区段按钮 `.time-range` 只有 5 px 高。
- solar：场景库的文件输入框是视觉隐藏的，没有名称。
- 11 个站点的 `src/style.css` 写了 `.map-host canvas { outline: none }`，例如 continent `src/style.css:32`。应改为 `:focus-visible` 时画 `--oc-focus` 轮廓。

审查过程中修正了检查本身的两处误报。一是视觉隐藏的 1 px 输入框不算指针目标。二是键盘检查原先按路径和文字区分各站，同一列表里的几个勾选框看起来像同一个元素，现在按元素本身区分。

##### 可替换的站点代码

| 组件 | 站点代码 |
| --- | --- |
| `Breadcrumbs` | continent `src/pages/EntryPage.tsx:44`、megacity `src/pages/EntryPage.tsx:47`、toril `src/pages/EntryPage.tsx:47`、ochre `src/pages/EntryPage.tsx:26`、open-worlds `src/app/pages/EntryPage.tsx:50`、`src/app/pages/TimelinePage.tsx:25`、`src/map/MapPage.tsx:239`、traveller `src/Pages.tsx:106`、`:279` |
| `SegmentedControl` | glorantha `src/pages/MapPage.tsx:330`、`src/pages/PlanesPage.tsx:92`、lands-between `src/pages/MapPage.tsx:352`、warhammer `src/app/ChroniclePage.tsx:76` |
| `Tabs` | orions-arm `src/App.tsx:129`、solar `src/features/body-inspector/BodyInspector.tsx:217` |
| `TimeSlider` | arda `src/ui.tsx:85-91`、`src/map/MapPage.tsx:216`、stellaris `src/GalaxyExplorer.tsx:141-145`、solar `src/features/about/CometUncertaintyEvidence.tsx:49` |
| `ShareButton` / `shareLink` | evo `src/components/explorer/ExplorerWorkspace.tsx:374-384`、`src/components/catalog/StoryStudio.tsx:96`、`:181`、solar `src/lib/platform.ts:15-17`、`src/app/PreviewAvailability.tsx:46` |
| `useHotkeys` / `KeyboardShortcuts` | evo `src/components/search/GlobalSearch.tsx:150-160`、`src/components/layout/AppLayout.tsx:21-24`、homo `src/App.tsx:156`、solar `src/app/AppShell.tsx:140-152`、`src/features/home/FirstRunGuide.tsx:37` |
| `Dialog` / `useFocusTrap` | evo `src/components/search/GlobalSearch.tsx:244`、`src/components/tree/WikipediaWindow.tsx:140`、solar `src/app/CommandPalette.tsx:35-50`、`:91`、`src/app/PreviewAvailability.tsx:24`、`src/features/home/FirstRunGuide.tsx:50` |
| `NavMenu` | homo `src/App.tsx:230`、solar `src/app/AppShell.tsx:192`、evo `src/components/explorer/ExplorerWorkspace.tsx:573-578` |
| `Disclosure` | homo `src/App.tsx:234-235`、hyborian `src/map/MapPage.tsx:345`、lovecraft `src/map/MapPage.tsx:454`、solar `src/features/explorer/ExplorerWorkspace.tsx:633`、stellaris `src/Article.tsx:69` |
| `SearchBox`（0.27 已有） | arda `src/pages/LibraryPage.tsx:72`、azeroth `src/main.tsx:84`、`:175`、hyborian `src/pages/SearchPage.tsx:33`、lovecraft `src/pages/SearchPage.tsx:32`、ochre `src/pages/SearchPage.tsx:48`、open-worlds `src/map/MapPage.tsx:241`、paradox `src/pages/MapPage.tsx:109`、sagan4 `src/map/MapView.tsx:199`、scp `src/pages/ListPage.tsx:35`、`src/pages/MapPage.tsx:254`、stellaris `src/GalaxyExplorer.tsx:174`、`src/main.tsx:185`、warhammer `src/app/shared.tsx:86`、evo `src/components/extinctions/LedgerControls.tsx:52` |
| `Legend`（0.27 已有） | dune `src/pages/ImperiumPage.tsx:51`、ochre `src/map/MapPage.tsx:408`、orions-arm `src/App.tsx:223`、scp `src/pages/MapPage.tsx:231`、paradox `src/pages/MapPage.tsx:130`、serina `src/App.tsx:262`、stellaris `src/GalaxyExplorer.tsx:168`、`src/Chronicle.tsx:42`、solar `src/features/element-space/ElementSpaceWorkspace.tsx:267` |
| `LayerToggles`（0.27 已有） | megacity `src/pages/MapPage.tsx:300`、ochre `src/map/MapPage.tsx:379`、homo `src/App.tsx:235-238` |

##### 验证

- `tests/browser/ui-0490.spec.ts` 共 13 项，在 Chromium 下通过：
  - 整页在明暗、桌面和手机下审查为 0 违例，手机上库控件不小于 44 px；4 个预设的对比度达标。
  - 键盘从跳转链接开始能走到每个控件，且都有可见焦点。
  - 交互逐一覆盖：标签页、分段选择、对话框（焦点循环、Escape 关闭、焦点归还、点背景关闭）、快捷键（`/`、Ctrl+K、输入时不触发、`?` 打开列表、`t` 切换并保存）、手机菜单、分享（复制和被拒后的手动框）、时间滑块（键盘、按钮、播放到头停下）、减少动态。
  - 0.27 的外壳页和地图页审查为 0 违例。
  - 规则自检：故意写错的 15 类标记都能报出。
- 单元测试：`a11y-0490`（16 项）、`a11y-tokens-0490`、`shaking-0490-ui`（3 项）；`styles-0270` 的覆盖扩展到 `kit.css`。
- 原有的 `ui-0270`、`shell-028`、`themes`、`styles` 浏览器测试共 40 项仍然通过。

##### 限制

- 只测了 Chromium，没有测 Firefox、Safari 和真实读屏软件。
- 对比度遇到背景图、画布和半透明浮层时记为无法判定。
- 站点审查只看了首页。
- 各站点替换成库组件要由站点自己安排，本轮没有改动任何站点。

#### 生产管线与无头代理

本版把图、视频、印刷品、三维模型和无头代理连成一条可复现的生产管线。一份 `orbcraft-run/1` 配方能从同一颗行星生成静帧、帧序列和 MP4、300 dpi 海报和分块、标注保留为文字的 SVG 与 PDF 地图、带位移贴图的 glTF，以及模拟快照。库函数 `runProduction`、命令 `orbcraft-agent run` 和 MCP 工具 `orbcraft_run` 用同一种配方。每次运行写出 `run.json`，记录配方哈希、每个输出的输入哈希和每个文件的 SHA-256。实测中同一配方运行两次，226 个文件、55,048,534 字节的 `outputHash` 都是 `6b68279d61f82fbd…`，其中包括 x264 编码的 MP4。改动镜头第二段后，带复用的增量运行用 2.23 秒，从头运行用 7.66 秒，两者的 `outputHash` 相同。镜头有四种段（停留、环绕、飞越、跟随星体），可加缓动。库不打包 FFmpeg：本机有 FFmpeg 就合成视频，没有时帧序列照常写出，索引里留着可以照抄执行的命令行；浏览器里用 WebCodecs 编码。

计时取自 2026-12-20，Windows 10、i9-14900KF、Bun 1.4.4、FFmpeg 8.0 gyan.dev full build，均为单次实测，用 `rtk proxy bun tools/perf/production-0490.ts --font cjk=C:/Windows/Fonts/msyh.ttc` 复现。默认行为不变，新功能都要显式选用。

- **镜头轨道**（`./production`，[指南](../guides/production-pipeline.md#镜头轨道)）：`recipe.rig = {start, segments}`，段为 `hold`、`orbit`、`fly-to`、`follow`。缓动七种。`fly-to` 沿大圆插值，`arc` 控制中途拉远的幅度，思路取自 van Wijk 与 Nuij（2003）的平滑缩放平移；对跖点经四分之一圈的中途点过渡。`follow` 跟随圆轨道星下点，用 Vallado《Fundamentals of Astrodynamics》中的二体关系，并扣除行星自转，也可跟随给定的采样轨迹。`rigShot` 是纯函数，测得 1/240 秒步长下全程没有跳变；1 个和 4 个渲染线程输出的帧逐字节相同。`rig` 与 `path` 互斥；省略 `seconds` 时片长等于轨道总长，最多 300 秒。
- **帧序列与 FFmpeg**（`./production/sequence`）：`writeSequence` 写 `frames/00000.png…` 和 `sequence.json`，每帧带输入哈希。可从旧序列逐帧复用，复用前先校验 SHA-256。`ffmpeg: 'auto' | 'never' | 'require'`。合成参数带 `-fflags +bitexact -flags:v +bitexact -map_metadata -1`，同一 FFmpeg 版本下 MP4 字节可复现。640 × 360、96 帧、8 线程：渲染并合成用 760 毫秒，帧共 13.8 MB，MP4 为 300 KB（467 毫秒）。
- **浏览器视频**（`./production/recipe-video`）：`encodeRecipeVideo` 把与无头路径相同的 CPU 帧画进画布，再交给 WebCodecs：H.264 封装为 MP4，VP9 或 AV1 封装为 WebM。单元测试用替身编码器核对了每一帧的像素摘要，没有在真实浏览器里实测。
- **海报与分块**（`./production/poster`、`./production/print`）：按纸张（A0–A5、letter、tabloid）、毫米尺寸、DPI（36–2400）和出血排版，投影栅格逐行精确反算，并叠加 Horn（1981）晕渲。PNG 按 256 行一带流式写出，zlib 输入固定 256 KiB 一块，IDAT 固定 1 MiB 一段，带高为 37 行和 256 行时文件逐字节相同。实测（basalt，横向）：

  | 纸张 | 像素 | 耗时 | 大小 |
  | --- | --- | ---: | ---: |
  | A4 150 dpi | 1754 × 1240 | 196 毫秒 | 1.12 MB |
  | A3 300 dpi | 4961 × 3508 | 1.33 秒 | 4.86 MB |
  | A2 300 dpi | 7016 × 4961 | 2.58 秒 | 8.25 MB |
  | A1 300 dpi | 9933 × 7016 | 5.04 秒 | 13.9 MB |

  每个分块有自己的输入哈希和 `tiles.json` 记录，改视角后只重写受影响的分块。小幅面在默认缩放下限以外改用放大的投影视口，不再把投影钳到最小缩放。
- **印刷安全色**：`colour: 'print-safe'` 在 CIELAB 里对彩度做软拐点压缩（55 开始，85 封顶），并把黑点抬到 L\*=10，纸白保持纯白；PNG 嵌入自建的 ICC v2 sRGB 配置，PDF 带 sRGB OutputIntent。这是作者设置，不是按印刷机特性做的转换。
- **SVG 与 PDF 地图**（`./production/print`）：`mapDocument` 组装海陆、晕渲、经纬网、海岸线、路线、地点、标注和标题，同一几何下未变的图层留在缓存里，移动一个地点只重建地点和标注两层。SVG 按 `<g id>` 分层，标注用 `<text>`。PDF 1.7 默认用 Helvetica（WinAnsi）；传入 TrueType 字体（ttf，或 ttc 中的一个字面）时嵌入子集，用 Identity-H 编码并附 ToUnicode。实测 PyMuPDF 抽出的文字是 “北港 Nordhavn”。标注光晕标为 `/Artifact`。A4、256 段：SVG 339 毫秒、1.71 MB；print-safe PDF 嵌入微软雅黑子集，849 毫秒、1.29 MB。PDF 不写日期和文件 ID，两次输出逐字节相同。
- **glTF 位移**（`./production/gltf-displacement`）：带基色、法线、ORM 和 16 位高度贴图。`mesh` 模式按高程位移顶点，`texture` 模式顶点留在参考球面（实测半径相对误差小于 1e-6），映射写在 `materials[0].extras.displacement`（偏移、比例、缺测码 0、低于海面截断）。glTF 还没有通过的位移扩展，所以只能用 extras。256 段 texture 模式为 44 毫秒、2.55 MB。
- **模拟快照**（`./production/snapshot`）：`snapshotGlb` 用二十面细分球表示天体，粒子写成 POINTS，轨迹写成 LINE_STRIP，用 `KHR_materials_unlit`。坐标重定原点后再除以 `unitM`，+Z 向上换成 glTF 的 +Y 向上。时间、参考系和数据类别写在 `extras`。`gravitySnapshot` 用 CODATA 2018 的 G 把 G m 换算成质量；`orbitalSnapshot` 用于碰撞模拟器的状态。
- **批量运行**（`./production/run`）：变体或参数扫描（最多 256 个）× 输出（最多 32 个）。字体只按宿主注册的名称引用。每个输出的输入哈希只包含真正影响它的字段：海报、地图和模型不受镜头影响，快照不受场景影响。复用前先校验 SHA-256；帧和分块逐个复用，MP4 在帧变化时重新编码。运行用排他方式新建文件夹，失败时删除整个文件夹，`run.json` 最后写入。
- **无头代理**：新增第五个操作 `run`，对应 CLI `run recipe.json` 和 `--name`、`--reuse`、`--font 名称=路径`，MCP 工具为 `orbcraft_run`，`inspect` 新增 `run` 专题。省略 `scene` 时用会话当前的行星。会话里第二次运行默认复用上一次的结果。`eval` 和 `patch` 接受 `camera: 'rig'` 与 `rig`。`run` 的说明直接写在 `spec` 里，冷启动发现时仍不载入生产模块（构建包测试确认）。
- **新子路径**：`./production/run`、`./production/sequence`、`./production/poster`、`./production/print`、`./production/snapshot`、`./production/gltf-displacement`、`./production/recipe-video`。其中 `./production/print` 不依赖 Node 内置模块，可以在浏览器中使用。

**限制**：PDF 只嵌入 TrueType 轮廓，CFF 或 OTF 字体会报错。MuPDF 会把光晕里的文字也抽出来，可以用 `halos:false` 关掉光晕。印刷安全色不能代替印厂的 ICC 转换。glTF 位移映射在 extras 里，各引擎要自己读取；16 位高度 PNG 的读取支持因引擎而异。Blender、Unreal 和 Unity 均未导入这些新文件。WebCodecs 路径只用替身编码器测过。FFmpeg 版本或字体文件不同时，相关文件的哈希会变，`run.json` 会照实记录。

### 0.48.0

本版延续 0.47 的体积扫描与按项剖析，处理了扫描与剖析找出的问题。用 rolldown 对全部 2,659 个导出逐一打包后，又找出一批轻导入在模块加载时执行的代码，包括冻结的常量表、着色器文本、预先建好的注册表和插值投影的分瓣表。这些代码都改成了纯调用或首次使用时再建，`./production` 的 `paletteStops` 从 1.3 kB 降到 84 B。扩展点指南列出的每个进程内注册表现在都能撤销：注册函数返回撤销函数，或者有对应的 `unregister…`，每个扩展点都有测试。剖析榜上库代码的前两名是规范 JSON 和搜索索引的分词，两处都改快了，输出不变。耗时超过 5 s 的单元测试都标明了与开销相符的超时，首帧后回调的测试不再依赖 5 ms 的计时。`artifacts/perf/baseline.jsonl` 按每项一个进程重测，62 项的结果散列全部不变。

计时取自 Windows 10、i9-14900KF 的同一台机器，机器同时有其他较重负载。尺寸以 gzip level 9 计，比较对象都是 0.47.0 的包。

- **测试按开销设超时**：Bun 的默认超时是 5 s。下面几项在空闲机器上本来就要 2–9 s，机器一忙就会超时。现在各自写明超时和原因，断言与断言次数不变（三个文件共 176,405 次 `expect`）。`frame-corpus.ts` 中每个视图的路径只画一次，同时用于两处检查。

  | 测试 | 空闲时耗时 | 超时 |
  | --- | ---: | ---: |
  | `view-runs` 13 种地图的种子视图（520 个） | 8.7 s，复用路径后 8.2 s | 60 s |
  | `view-cost` 二十个种子的语料 | 6.8 s | 60 s |
  | `cull-exact` 种子经线（2,500 个视图） | 6.2 s | 60 s |
  | `view-cost` 可见比例（520 个视图 × 40,000 点） | 2.9 s | 30 s |
  | `view-cost` `LINES_WHOLE_FROM`（200 个视图，各画三次） | 2.0 s | 30 s |

  - `render-afterpaint-0160` 原来在 `tick(5)` 之后检查回调是否已经执行。现在改为等到回调执行为止，最多 10 s，检查的是执行顺序。`runAfterFirstPaint` 的用例确认第一次空闲只运行第一个任务，第二次空闲才运行第二个。“还不应执行”的检查仍用 `tick(5)`。
- **逐导出体积扫描**（[说明](guides/tools.md)）：`bun tools/perf/entry-sizes.ts --exports` 把每个入口的每个具名导出单独打包，每个导出一行；`--min=<字节>` 只打印较大的行。对 2,659 个导出做了扫描，与 0.47.0 相比 120 个变小，95 个变大，不小于 1 kB 的导出从 696 个降到 687 个。合计减少 22,764 B，增加 1,439 B。下表是变化大的导出（gzip，字节）：

  | 导出 | 0.47.0 | 本版 | 原因 |
  | --- | ---: | ---: | --- |
  | `./production` 的 `withPreset` | 1,324 | 114 | 内置插件注册表在加载时就建好，连带所有调色板材质和预设 |
  | `./production` 的 `paletteStops` | 1,292 | 84 | 同上 |
  | `./production` 的 `palettes` | 1,288 | 205 | 同上 |
  | `./production` 的 `paint` | 1,286 | 366 | 同上 |
  | `./production` 的 `ProductionRegistry` | 1,289 | 496 | 同上 |
  | `./gpu/planet-discs` 的 `clearPlanetCanvasCaches` | 1,080 | 107 | 笔画历史在加载时就建好 |
  | `./gpu/planet-discs` 的 `planetCanvasStats` | 1,100 | 185 | 同上 |
  | `./gpu/planet-discs` 的 `drawPlanetCanvas` | 23,715 | 22,700 | 同上，另有两块暂存数组 |
  | `./production/planet-svg` 的 `planetSvg` | 12,059 | 11,282 | 光照常量表在加载时冻结，不是纯调用 |
  | `./production/wgpu` 的 `encodeNative` 等三个 | 约 6,710 | 约 6,050 | 光照常量和着色器文本在加载时生成 |
  | `./production/webgpu` 的 `createWebGpuRenderer` | 8,503 | 7,906 | 着色器文本在加载时拼接，连带哈希常量 |
  | `./production/cuda` 的 `cameraAt` | 1,221 | 667 | 光照契约在加载时冻结 |
  | `./content` 的 `coreProfile` | 2,059 | 1,496 | 各档案在加载时调用 `kinds(...)`，用一个就带上全部 |
  | `./content` 的 `settingProfile` | 2,377 | 1,867 | 同上 |
  | `./production/light` 的 `space` | 503 | 181 | 冻结和 GLSL 文本 |

  - 改法：顶层的 `Object.freeze`、`new Map`、`.map` 和带插值的着色器模板改为具名函数，再用 `/* @__PURE__ */` 调用。箭头函数的立即调用会被库构建折叠，纯标记也随之丢失。笔画历史改为第一次落笔时再建。插值投影的 `…Frame` 改为 `frameOf(definition)`，Berghaus 星形和两种五点形投影改为 `gridFrame(clip, raw)`。这两个函数在 `projections/lobes` 中，都是纯调用。只加载模块而不使用任何导出时，`interrupted-homolosine`、`peirce-quincuncial`、`production/plugins` 和 `production-light` 不再留下代码，此前分别留下 7,007 B、5,649 B、1,274 B 和 490 B；`berghaus` 从 5,537 B 降到 158 B。
  - 变大的 95 个导出都来自留在压缩输出中的纯标记，每个最多 +52 B，例如 `surfaceResponseGLSL` +52 B，`createPlanetDiscs` +43 B。
  - 只加载不使用时仍有代码留下的模块从 93 个降到 66 个。剩下的代码都会被用到：Node 专用的生产、站点和打包模块，世界包的内置表，区域与纪元的选项表，代理规格，星盘着色器等。
  - `tests/unit/perf-0480.spec.ts` 从 `dist` 用 rolldown 打包，检查上述导出没有带上不用的代码，并检查这些模块只加载时不留下代码。
- **扩展点都能撤销**（[说明](guides/extending.md)）：撤销函数放回这次注册替换掉的条目，没有被替换的条目就删掉。之后若有同名注册替换了它，撤销什么也不做；调用两次无害。`unregister…` 删除注册的条目，内置名字恢复为内置值，返回是否有改动。

  | 扩展点 | 0.47.0 | 本版 |
  | --- | --- | --- |
  | `registerProjection`、`registerProjectionFrame` | 无 | 返回撤销函数。内置 id 和之前已注册的同一定义不会被取出，已经做出的投影仍可使用 |
  | `registerRowInverse` | 返回的函数只删除自己 | 同时放回被替换的行逆变换 |
  | `registerFastInverse` | 传 `undefined` | 另返回撤销函数，放回之前的方法 |
  | `registerTerrainGenerator`、`registerElevationPalette` | 无 | `unregisterTerrainGenerator`、`unregisterElevationPalette` |
  | `registerFieldModel` | 无 | 返回撤销函数 |
  | `registerMaterial` | 无 | `unregisterMaterial` |
  | `registerStoredDecoder` | 无 | 返回撤销函数，被替换的解码器放回原来的位置 |
  | `registerInteractionStep` | 无 | 返回撤销函数，内置步骤被替换后恢复 |

  - 名字注册表共用 `core/registration` 中的 `setUndoably` 和 `unregisterEntry`。`tests/unit/extending-0480.spec.ts` 共 14 项，覆盖以上各项，也覆盖此前没有测试的 `registerWorldPack` 和 `preloadKernels`（宿主自己的加载器、`compile` 的默认值和显式传 `false`）。
- **两处热点**（[说明](guides/tools.md#perf-profile)）：对 61 项做了隔离剖析，散列与基线相同，共采样 16.4 s。内建 `stringify` 和 `parse` 排在前面，测试夹具其次。库代码中自身耗时最高的两处是规范 JSON 的 `canonical`（359 ms，主要在两个序列化项）和搜索索引的分词（344 ms）。
  - 规范 JSON 会记住见过的键列表排好的顺序，每个首键最多记 8 个，总数最多 256 个。同类对象的键列表相同，比较各键就能找到，不用每个对象重新排序。在无序包的遍历中，排序原来占四分之一。遍历数组和对象时，先判断叶子值，叶子值不再调用函数；去掉了多余的数组空位检查，空位读出来就是 `undefined`，结果原样保留。
  - 搜索索引对 ASCII 和中日韩字符以外的码元只做一次 `WORD_CHAR` 判断，结果按码元存表。只含 Latin-1 码元的词逐个码元查表折叠，不再对整个词做 NFKD 规范化。NFKD 对每个码元单独分解，只会重排调号，而调号随后都会去掉；Latin-1 中也没有需要上下文的小写规则（词尾 sigma），所以结果与原来逐字相同。测试比较了约 21 万个含非 ASCII 码元的短词与通用路径的结果。记录词项的日志按已处理文档的平均量预估总长，增长时至少翻倍、至多四倍。对这 1300 篇文档，复制从 6 次降到 3 次，最终容量只比所需多 5%，此前多 57%。
  - 在同一进程中交替运行新旧代码（ms）：

    | 用例 | 0.47.0 | 本版 |
    | --- | ---: | ---: |
    | 无序包的 `canonical` 遍历（最小值） | 14.2 | 10.3 |
    | 已排序包的 `canonical` 遍历（最小值） | 5.9–6.1 | 5.2–6.6 |
    | 构建 1300 篇中英文档的索引（中位数） | 88–92 | 77–79 |

  - 用 0.47.0 和本版的 `dist` 交替各跑三次隔离的库基准（ms）：序列化无序包 39.5–41.1 对 32.2–33.4，快约 20%；构建搜索索引 80.9–122.1 对 77.5–117.1，每一对都是本版较快，快 3–4%。
- **基线重测**：`bun tools/perf/refresh-baseline.ts --runs 3 --write` 每项一个进程，取三次运行中位数的中位数。62 项的结果散列与原基线相同，只重写了计时。与此前记录的 0.46 计时相比，变化较大的几项（ms）：

  | 用例 | 0.46 记录 | 本版 |
  | --- | ---: | ---: |
  | 序列化无序包 | 44.4 | 32.8 |
  | 分块 10000 实体包再合并 | 32.2 | 25.7 |
  | 审计 10000 实体的包 | 52.1 | 46.1 |
  | 构建搜索索引 | 73.6 | 69.2 |
  | 1200 条迁徙线 30 个时刻的帧 | 7.4 | 11.8 |
  | 320 × 180 Equal Earth 地形帧 | 3.0 | 4.1 |
  | 1000 区域索引的 10000 次点查询（已预热） | 1.7 | 2.2 |

  - 后三项变慢，但它们的代码自 0.46 基线以来都没有改动。在同一进程中直接调用 0.47.0 和本版 `dist` 的 `dispersalFrames`，带上与基准相同的准备数据时，中位数分别为 7.3–7.7 ms 和 6.9–7.0 ms，没有变慢。用库基准交替跑时，两版的区间重叠，0.47.0 为 9–14 ms，本版为 10–15.5 ms。这几项的差别来自机器负载，没有改代码。

已知限制：

- 机器负载重，同一项的毫秒数有时相差 ±30%。上面的对照都是交替运行得到的。基线中的计时也受负载影响，变慢的几项见上。
- “带上了用不到的代码”只按加载时残留的代码检查过，没有逐个审查 687 个超过 1 kB 的导出。剩下的大导出主要是 WASM、d3 和着色器，这些代码确实会用到。
- 纯标记让 95 个导出各多出最多 52 B。
- 需要 `public/packs` 数据包的单元测试在没有数据包的检出中会因 ENOENT 失败，与本版改动无关。

### 0.47.0

本版改正了体积工具量出的数字，并让几处首次运行变快。`tools/perf/entry-sizes.ts` 改用 rolldown 打包，也就是站点所用 Vite 8 的打包器，量出的就是站点实际发布的字节数。按单个导出逐一扫描后，排在前面的几个轻入口不再执行模块加载代码。例如 `eventLedgerLabels` 从 3.9 kB 降到 0.5 kB，`./perf/steps` 的常量从约 1 kB 降到 0.1 kB，`./three` 中已没有 `e.Group` 的读取。古地形内核首次运行慢一倍，原因是 V8 的 WebAssembly 分层编译。现在加载器编译后会用一个小格网先跑一次，首帧后预热的第一次大计算从 33.9 ms 降到 20.3 ms，结果逐像素不变。库基准可以按项剖析。按剖析结果改了两处热点：规范 JSON 的键排序和分块时的引用遍历，输出与原来相同。搜索索引的构建器有了自己的子路径 `./content/search-index`。

计时取自 Windows 10、i9-14900KF 的同一台机器，机器同时有其他较重负载，毫秒数的波动比 0.46 大。尺寸以 gzip level 9 计。比较对象都是 0.46.0 的包。

- **体积改用 rolldown 测**（[说明](guides/tools.md)）：`bun tools/perf/entry-sizes.ts` 默认用 rolldown，一次拆块构建同时给出全部块之和（`bytes`、`gzip`）与首屏部分（`initialBytes`、`initialGzip`）。`--bundler=bun` 恢复 Bun.build，用于和旧记录对照。`--only=<文字>` 只测名称含该文字的入口和探针。Bun 按模块做摇树，常常多算：0.46 里 `regionChildren` 在 Bun 中为 8.9 kB，在 rolldown 中为 112 B。
- **轻入口不再执行模块加载代码**：对 2,477 个导出逐一用 rolldown 打包，与 0.46.0 相比有 28 个变小，12 个变大，最多 +17 B。下表是变化大的导出（gzip，字节）：

  | 导出 | 0.46.0 | 本版 | 原因 |
  | --- | ---: | ---: | --- |
  | `./react/content` 的 `eventLedgerLabels` | 3,914 | 497 | 顶层 `memo(...)` 没有标为纯，整个表格和卡片组件都会被带上 |
  | `./perf/steps` 的 `DEFAULT_INTERACTIONS` | 1,052 | 132 | 步骤执行器表在加载时就建好，连带所有触屏和指针模拟代码 |
  | `./perf/steps` 的 `interactionStepName` | 1,212 | 334 | 同上 |
  | `./perf/steps` 的 `measureStages` | 1,806 | 935 | 同上 |
  | `./canvas` 的 `pickVector` | 866 | 235 | 经纬网 `geoGraticule10()` 在加载时调用 d3 |
  | `./canvas` 的 `MapGeometryPathCache` | 205 | 183 | 同上 |
  | `./three` 的 `unitPosition` | 185 | 179 | `extends THREE.Group` 是一次属性读取，打包器不能删 |

  - `./perf/steps` 的其余约 8 个导出各小 870–920 B。
  - 执行器表在第一次用到时才建；经纬网在第一次绘制时才生成；`memo` 和默认画布样式加了 `/* @__PURE__ */`；`PlanetObject` 的基类从一个标了纯的函数调用中取得。行为不变。这里不能改用具名的 `import {Group}`：站点没装 `three` 时，Vite 会把这个可选依赖换成一个没有具名导出的占位模块，构建会失败，包内消费测试发现了这一点。
  - 变大的几行来自懒加载多出的几个字节，例如 `ThreeCanvas` +11 和 +17 B，`measureInteractions` +10 B。
  - 下列导出也检查过，带上的代码确实会用到，没有改动：`renderTerrain`（内联的 WASM）、`./production` 的 WASM、`roundingGuard`、`pointInView`、`modelProfile`、晕渲用的数学库和 `isAtlasMode`。
  - `tests/unit/perf-0470.spec.ts` 用 rolldown 从 `dist` 打包这些导出，检查重代码没有被带上。
- **古地形内核首次运行**（[说明](guides/gpu.md#preload-kernels)）：V8 运行 WebAssembly 时，函数先跑基线代码，用完执行预算后才在后台优化。wasm 没有栈上替换，所以 1440 × 720 的第一次大计算整段都在基线代码里。0.47 起，`loadEpochKernel({compile: true})` 和 `preloadKernels` 在实例化后先用 256 × 128 的格网跑一次内核来触发优化。这次运行不计入内核计数；若内存上限放不下，就跳过这一步。实验中，格网小于约 8k 个格点时不足以触发优化。用 0.46 的工具 `bun tools/perf/preload-kernels-0460.ts --runs 7` 在无头 Chromium 159 中测得的中位数（ms）如下，各方式校验和相同：

  | 古地形 1440 × 720 | 0.46.0 | 本版 |
  | --- | ---: | ---: |
  | 直接调用（走 TS） | 52.7 | 48.4 |
  | 先 `await` 加载再调用 | 42.5 | 28.2 |
  | 首帧后 `preloadKernels` | 33.9 | 20.3 |
  | 已加载再调 | 17.1 | 16.9 |

  - `await` 现在包含预热的时间，但这一步比在第一次大计算中付的代价小。坡度内核没有这个现象，未改动。
- **按项剖析**（[说明](guides/tools.md#perf-profile)）：`bun tools/perf/library.ts --isolate=rows --profile <目录>` 让每个子进程写一份 CPU 剖析，`bun tools/perf/profile-rows.ts <目录>` 按函数汇总自身耗时，并列出每个函数耗时最多的三项。对 62 项做了一次剖析，散列全部不变，共采样 26.5 s。库代码中自身耗时最高的两处热点是规范 JSON 和分块时的引用遍历：
  - 序列化无序包时，内建 `stringify` 约占 38%，`canonical` 约占 33%，键排序约占 25%。
  - 分块剖析中，`source` 回调耗时 476 ms，`lookup` 的 `forEach` 426 ms，`visitClaim` 346 ms，`visitEntity` 322 ms，样本总计 2.9 s。
- **两处热点**（[说明](guides/content.md)）：规范 JSON 对不超过 24 个键的对象改用插入排序。这些键互不相同，`<` 与默认排序一样按 UTF-16 码元比较，所以顺序不变。`splitContentPack` 对每个条目只遍历一次引用并记下结果，按块复用，不再为每块重新访问。`lookup` 改为倒序写入，保留第一次出现的位置。`tests/unit/perf-0470.spec.ts` 拿 500 个含难排序键的随机对象与默认排序的参考实现对照，还检查带悬空引用的包分块后仍保留断言与来源，包内顺序不变。下表在同一进程中交替运行两版测得（ms），输出文本相同：

  | 用例 | 0.46.0 | 本版 |
  | --- | ---: | ---: |
  | 分块 10000 实体包 | 89 | 70 |
  | 序列化无序包 | 133–144 | 109–112 |
  | 序列化已排序包 | 54–55 | 54–55 |

  - 已排序的包本来就不需要多少排序，所以没有变化。
- **`./content/search-index`**（[说明](guides/content.md#content-search-index)）：导出 `buildSearchIndex` 和 `buildSearchIndexAsync`，与 `./content` 中的同名函数是同一实现。只构建索引的脚本和 worker 可以不带检索代码：rolldown 下两个导出分别为 2,734 B 和 2,993 B gzip，打包结果里没有 `searchContent`。`tests/browser/package.spec.ts` 在 Node 和 Bun 中从安装包导入这个子路径，用中英文别名各检索一次。

已知限制：

- 机器负载重，毫秒数的波动有时达 ±30%。上面的对照都是交替运行或同一工具重测得到的；`artifacts/perf/baseline.jsonl` 没有重写。
- 剖析覆盖整个子进程，包括各项的准备工作，所以榜上也有测试夹具和内建函数。
- 古地形内核第一次调用仍比之后慢约 3 ms，这部分来自内存增长。只测了 Windows 上的无头 Chromium，没有测 Firefox、Safari 和手机。
- 需要 `public/packs` 数据包的单元测试在没有数据包的检出中会因 ENOENT 失败，与本版改动无关。

### 0.46.0

本版围绕测量的可信度、轻入口和扩展方式。库基准新增 `--isolate`，可以每项或每组起一个新进程运行，排除前面各项留下的 JIT 和 GC 状态；基线改为记录每项一个进程的耗时，62 项的结果散列都不变。`preloadKernels` 首次在真实浏览器里实测：本机上，首帧后预热让第一次大计算快 17–29 ms；慢网下，先 `await` 加载要多等 0.4 s，预热把这段时间移出了首次调用。剖析后的最大热点是内容包合并，本版让同一对象出现两次时直接视为相同，分块合并快约 2.9 倍，冲突判定与原来一致。`./solar/catalog`、`./geodesy/gravity`、`./three` 和几个 GPU 着色器模块里只取常量的导入，不再连带模块加载时执行的代码。搜索索引的构建代码移到单独的模块。新增[扩展点指南](guides/extending.md)，列出注册表、钩子、行逆变换、站点检查器和内核加载器，每种附一个示例。

计时取自 Windows 10、i9-14900KF、Bun 1.4.4 的同一台机器，机器同时有其他负载。尺寸以 gzip level 9 计。“Bun”列来自 `tools/perf/entry-sizes.ts` 的 `initialGzip`；“rolldown”列是按单个导出用 rolldown（站点所用的 Vite 打包器）打包的结果，比较对象都是 0.45.0 的包。

- **库基准分进程运行**（[说明](guides/tools.md#perf-isolate)）：`bun tools/perf/library.ts --list` 列出 62 项及其所属的 16 组。`--suite`、`--row` 只跑一组或一项。`--isolate=rows|suites` 由父进程为每项或每组起子进程，照旧对照基线判断散列。`refresh-baseline.ts` 默认 `--isolate rows`，`--isolate none` 恢复旧做法。整套耗时：一个进程约 9 s，按组约 11 s，按项约 19 s。

  | 项（ms，各 4 次） | 整套一个进程 | 每项一个进程 |
  | --- | ---: | ---: |
  | 五种投影下平移缩放相机 | 2.04–2.23 | 1.24–1.56 |
  | 从配方重放细分 | 2.55–2.69 | 4.18–4.58 |
  | 解码 40 个区域切片 | 1.32–1.77 | 2.56–2.76 |
  | ByteCache 查询 | 22.5–23.1 | 29.6–30.8 |
  | 读 32 MiB 流 | 10.9–15.4 | 7.7–8.8 |

  - 基线 `artifacts/perf/baseline.jsonl` 用 `refresh-baseline.ts --runs 3` 按项隔离重测并写回。62 行的散列和顺序不变，只有 `medianMs` 变了。多数项比 0.45 的整套计时慢 1.1–1.5 倍，因为单独运行时没有前面各项的预热。变化大的有：解码 int16 网格 0.15 → 1.09 ms，四步地形扩散 1.6 → 5.5 ms，相机平移缩放 2.3 → 1.6 ms，建搜索索引 92 → 74 ms。今后单独复测一项时，可以直接与基线对照。
- **浏览器里的内核预热**（[说明](guides/gpu.md#preload-kernels)）：新工具 `bun tools/perf/preload-kernels-0460.ts --runs 7 --throttle` 从源码打包测试页（每个内核单独成块），用 playwright-core 启动无头 Chromium 159，每次运行用一个空缓存的新上下文。首帧 1.5 s 后第一次做大计算，计时从决定计算到拿到结果，取 7 次中位数（ms）。各方式的结果校验和相同。

  | 网络 | 内核 | 直接调用（走 TS） | 先 `await` 加载再调用 | 首帧后 `preloadKernels` |
  | --- | --- | ---: | ---: | ---: |
  | 本机 | 坡度 2048 × 1024 | 52.4 | 27.7 | 23.6 |
  | 本机 | 古地形 1440 × 720 | 49.8 | 34.9 | 32.8 |
  | 慢网（150 ms，1.6 Mbit/s） | 坡度 | 52.7 | 406.3 | 26.7 |
  | 慢网 | 古地形 | 46.8 | 450.2 | 32.6 |

  - 两个分块分别为 16.8 kB 和 20.5 kB gzip。古地形内核第一次运行约 33 ms，之后约 16 ms，预热不能消除这一差距。
- **最大热点：内容包合并**（[说明](guides/content.md)）：重新剖析整套，自身耗时最高的两个 JS 函数是 `mergeContentPacks` 内部的 `collect`（499 ms）和 `sameJson`（487 ms），合计约占整套的 8%。它们分布在合并、分块再合并和填充大纲三项里。分块之间有 33,574 个重复项，全部是同一个对象的引用。本版的 `collect` 遇到同一对象时直接认为相同，不再逐字段比较；`sameJson` 先判断字符串，数组只遍历一次。不能确认相等时，仍回退到规范 JSON 文本的比较，所以冲突判定不变。`tests/unit/merge-0460.spec.ts` 用 400 轮随机包（含 -0、NaN、空洞、undefined、键序、Date 和无原型对象）与只比较文本的参考实现对照。基准是 `bun tools/perf/merge-0460.ts --baseline <0.45 的 pack.ts> --rounds 11`，两版交替运行，取中位数：

  | 用例（ms） | 0.45 | 本版 |
  | --- | ---: | ---: |
  | 合并一个包和它解析后的副本 | 15.44 | 14.44 |
  | 合并 10000 实体包的各个分块 | 15.27 | 5.35 |
  | 每个分块都带大纲头时再合并 | 16.88 | 5.73 |

  - 同一个对象出现两次时，以前会把它序列化后比较文本；不可序列化的对象（比如带循环引用）因此会抛错，现在不再抛错。
- **轻入口不再执行模块加载代码**（gzip，字节）：

  | 导出 | rolldown 0.45 | rolldown 本版 | Bun 0.45 | Bun 本版 |
  | --- | ---: | ---: | ---: | ---: |
  | `./solar/catalog` 的 `SOLAR_G` | 21,371 | 57 | 21,274 | 65 |
  | `./solar/catalog` 的 `solarCatalogSources` | 21,371 | 2,407 | 21,275 | 2,400 |
  | `./geodesy/gravity` 的 `GM_DE440` | 2,186 | 372 | 2,141 | 361 |
  | `./three` 的 `unitPosition` | 2,696 | 185 | — | — |
  | `./three` 的 `applyCamera` | 2,771 | 271 | — | — |
  | `./three` 的 `EARTH_ATMOSPHERE` | 1,641 | 179 | 4,727 | 165 |
  | `./three` 的 `EARTH_ATMOSPHERE_FULL` | 1,645 | 292 | — | — |
  | `./three/atmosphere`（整个入口） | — | — | 6,987 | 5,290 |
  | `./solar/surface`（整个入口） | — | — | 14,406 | 13,636 |
  | `./gpu/eclipse-map`（整个入口） | — | — | 5,184 | 4,670 |

  - 原因：太阳系目录、重力表、大气表和几个着色器源码在模块顶层构造。Vite 8 的库构建会把立即执行的函数内联，`/* @__PURE__ */` 标注随之丢失；去掉调用时，带副作用的参数（展开、成员读取、模板插值）仍会保留。本版把它们改成无参数的具名函数，加上 PURE 标注调用，或者改为第一次使用时再构造。查找表（按 id、按 NAIF 编号、按天体的 GM）也在第一次查询时才建。
  - 用 rolldown 逐个导出扫描：108 个变小，32 个变大，每个不超过 56 B，多出的字节来自标注和函数名。整个 `./solar/catalog` 入口多 98 B，`./geodesy/gravity` 多 45 B。
- **搜索索引的构建代码**：移到 `src/content/searchIndex.ts`，分词和折叠移到 `src/content/searchText.ts`。`./content` 照旧导出 `buildSearchIndex` 和 `buildSearchIndexAsync`。按名导入时，只查询的页面本来就不带构建代码（rolldown：`searchContent` 2,372 B，`buildSearchIndex` 2,724 B），所以拆分后体积基本不变（Bun：`searchContent` 2,451 B，`buildSearchIndex` 2,829 B，`./content` 整体多 16 B）。拆分的好处是以后可以单独作为子路径发布。
- **扩展点指南**：[guides/extending.md](guides/extending.md) 列出 14 种扩展点：所在入口、同名时的行为和撤销方式，每种附一个最小示例。示例都已针对构建出的包做过类型检查；没有 DOM 依赖的示例也实际运行过。

限制：

- 浏览器数据只有 Windows 10 上的无头 Chromium 和本机服务器，没有测手机、Firefox、Safari 或真实 CDN；碎片场内核没有在浏览器里测。
- 基线改为按项隔离的计时后，整套一个进程的运行多数会比基线快，这不说明代码变快了。比较时要用同样的运行方式。
- 搜索索引的构建代码没有单独的包子路径。这需要修改 `package.json`，不在本轮范围内。
- `entry-sizes.ts` 用 Bun.build 按模块做摇树，结果有时偏大（例如 `regionChildren` 在 Bun 中为 8.9 kB，rolldown 中为 112 B）。判断站点会带上哪些代码时，以 rolldown 为准。
- `./three` 中仍有少量类继承带来的残留引用（`e.Group`），只有几个字节，没有处理。

### 0.45.0

本版先查清了 0.44 基线中变慢的两项。相机平移缩放从 0.31 起变慢：`createProjection` 开始登记投影，此后前面的栅格项改走行逆变换，d3 的逆变换代码轮到相机项时还没有预热。区域配方重放没有代码变化，变慢来自 GC 和 JIT 的双峰。两处热路径各做了不改输出的提速。`./view/navigation` 只导入常量时，从 2.2 kB 降到 0.13 kB。新增 `preloadKernels`，可在首帧后的空闲时间预热按需加载的内核。`diffuseTerrain` 和 `hillshadeGrid` 改成与内核逐位相同的 TypeScript 移植，首屏不再带 WebAssembly。基准中耗时最高的建搜索索引从约 90 ms 降到约 70 ms。所有基准结果的散列都与基线一致。

计时取自 Windows 10、i9-14900KF、Bun 1.4.4 的同一台机器，机器同时有其他负载。“整套”指 `bun tools/perf/library.ts --baseline artifacts/perf/baseline.jsonl` 的中位数（预热 1 次，9 轮）。二分用临时工作树检出各版本标签，构建后每个标签跑 3 次整套。尺寸来自 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9），比较对象是 0.44.0 的包。移植和搜索索引的逐位对照见 `tests/unit/ports-0450.spec.ts`。

- **二分：相机平移缩放**（整套，ms，每个标签 3 次）：

  | 版本 | 0.29 | 0.30 | 0.31 | 0.32–0.44 | 本版 |
  | --- | --- | --- | --- | --- | --- |
  | 平移和缩放相机 | 1.00、0.98、0.98 | 0.97、0.96、0.97 | 2.33、2.25、2.39 | 2.15–2.6 | 0.88–2.27（8 次中 7 次 1.92–2.27） |

  - 跳变出现在 0.30 → 0.31，提交 1e7951a（`createProjection` 调用 `markBuiltInView` 登记投影）。单独运行这一项时，0.30 为 1.49–2.31 ms，0.44 为 1.11–1.94 ms，两版没有差别。只跑源码的小基准中，0.29 到 0.44 也都没有变慢。
  - 在 0.44 上做的对照（整套）：`markBuiltInView` 改为空操作时 0.97–1.01 ms，只取快照不登记时 1.13 ms，原样 2.24–2.30 ms，把 WeakMap 换成 Symbol 属性仍约 2.2 ms。预热次数从 1 加到 10 和 50，0.44 的这一项分别为 1.95、0.81 和 0.68 ms。结论：登记投影之后，前面各项栅格走行逆变换，d3 的 invert 和 stream 路径到相机项时仍是冷的。慢的是 JIT 预热，不是代码退化，所以没有撤回登记。
  - 本版的改动：`zoomCamera` 把刚为新相机建好的投影直接交给平移的第一步，不再重建。平移中间各步的投影不再登记（`buildProjection`），只有 `createProjection` 返回的投影登记。热身后的小基准从 1158 降到 1005 µs（−13%）。整套中这一项仍受前面各项影响，多数在 1.9–2.3 ms。
- **二分：区域配方重放**（整套，ms）：0.30–0.41 约 2.7–3.0，0.42 为 4.35–4.57（3 次都慢），0.43 为 2.73–2.80，0.44 为 2.76、4.32、2.75。0.41 到 0.42 之间 refine.ts 和 content 内核都没有改动。单独运行时这一项始终是 4.2–4.4 ms，整套中前面的“refine 490”项预热了 `displace`。热身后的逐轮时间仍在约 2.4 和 4–5 ms 之间交替：每次重放要分配 9.6 万个顶点的数组，这些数组就是输出本身，交替来自 GC。
  - 本版把 `displace`（src/content/kernel.ts）的递归改为显式栈循环，各点的计算次序和结果与递归逐位相同（6 万个随机用例共 5300 万个点，另有一个 33,554,431 点的深度上限用例）。对所有边做 `displace` 的热身耗时从 4.32 降到 3.82 ms。重放项单独运行降到 3.93–4.20 ms。整套 8 次中，6 次为 2.48–2.64 ms，2 次为 3.76 和 3.86 ms。
- **最大热点：建搜索索引**（[说明](guides/content.md)）：重跑整套后，耗时最高的仍是这一项。剖析显示约八成时间花在切词上。本版把切词的回调并入 `buildSteps` 内部的一个循环。超过两个码元的词改用按小写码元散列的开放寻址表，代替按文本查的 Map。这样已经出现过的 ASCII 词直接在原文中找到，不必先生成字符串再转小写。词项的编号次序、索引内容都与 0.44 相同：60 轮随机文本（大小写混排、重音和组合符、连字、汉字、假名、谚文、增补平面字符和孤立代理）加一个 12 万词项的用例，与 0.44 的构建逐字节比较。单元测试固定了 0.44 构建的指纹。

  | 用例 | 0.44 代码 | 本版 |
  | --- | --- | --- |
  | 建搜索索引（整套，ms） | 89.2、90.7 | 71.4、71.4、69.0 |
  | 同上（只跑源码，热身后中位数，ms） | 87.2 | 66.5 |
  | `buildSearchIndex, searchContent, searchDocumentsOf`（gzip，字节） | 4,506 | 5,044 |

  一个更短的写法只省 83 B，却慢约 9 ms，所以没有采用。
- **轻入口不再带重代码**（`initialGzip`，字节）：

  | 入口或探针 | 0.44 | 本版 |
  | --- | --- | --- |
  | `./view/navigation` 的 `ZOOM_MIN, ZOOM_MAX` | 2,193 | 132 |
  | `./view/navigation` 的 `screenPoint` | 2,542 | 758 |
  | `./simulation` 的 `diffuseTerrain, runSimulation` | 24,535 | 2,405 |
  | `./terrain` 的 `hillshadeGrid` | 18,607 | 3,983 |
  | `./terrain` 的 `shadeElevationGrid` | 19,798 | 5,057 |
  | `./terrain`（整个入口） | 76,988 | 62,247 |
  | `./view` 的 `preloadKernels`（新） | — | 734 |

  - `./view/navigation`：`unprojectPoint` 用到的 `createGlobeInverse()` 原先在模块顶层执行，只导入常量也要带上它。现在第一次调用时才创建。
  - `diffuseTerrain`（[说明](guides/world.md)）是 kernels.rs `diffuse` 的移植，逐位相同，与内核在 300 个随机网格上对照。现在它不碰内核内存，所以之后的 `renderTerrain` 不必重新上传地形（`tests/unit/render-edits.spec.ts` 改为用 `reconstructPlateDrift` 检查重新上传）。
  - `hillshadeGrid` 和 `shadeElevationGrid`（[说明](guides/terrain.md)）在有 WebAssembly 时或 `backend` 为 'wasm' 时，改走内部函数 `hillshadeGridF32`（src/terrain/hillshadeGridF32.ts）。它按 hillshade.rs 逐项运算：值读成 float32，余弦取自 Rust libm 的 `cos`（新移植进 src/native/libm.ts，含大参数约简），max 和 min 照 Rust 忽略 NaN，结果存为 float32。与内核在 600 个网格上逐位相同，覆盖远超 ±90° 的纬度、极小和极大的半径以及两种坡度样式。没有 WebAssembly 或 `backend` 为 'ts' 时，仍走 float64 的 `hillshadeGridInto`，与 0.44 相同。
  - `nativeKernels` 中 kernels.rs 和 hillshade.rs 的说明已更新，两个 crate 仍是测试对照。
- **空闲时预热内核**（[说明](guides/gpu.md#preload-kernels)）：`preloadKernels(loaders, options?)` 从 `./view` 和 `./raster` 导出，在首帧绘制后的空闲时间依次运行给定的加载器。`loadEpochKernel`、`loadDiscReliefKernel` 和 `loadImpactRockKernel` 都接受 `{compile: true}`，导入分块的同时用 `WebAssembly.compile` 异步编译并实例化。异步编译放在单独的模块 src/native/instantiateAsync.ts，三个加载器各多 16–22 字节。在 Bun 中，2048 × 1024 坡度网格的第一次调用从 28.7–29.3 降到 26.1–26.8 ms。指南说明了何时值得用它。`./view` 增加 92 字节，`./raster` 增加 50 字节。
- **文档**：docs/disc-relief-native.md 和 docs/impact-rock-native.md 改写了加载一节，说明 0.44 的按需分块、加载前的 TypeScript 路径、加载函数、`{compile: true}` 和 `preloadKernels`。
- **限制**：
  - 计时只在一台负载不稳定的 Windows 机器上测过，没有测其他引擎和设备。浏览器中预热省下的取分块时间没有测。
  - 相机项和重放项在整套中仍受前面各项的预热和 GC 影响，单次可能回到 4 ms 以上或低于 1 ms。`artifacts/perf/baseline.jsonl` 没有刷新。
  - `displace` 的循环使 `./content/sphere-surface` 和 `refineRegionLayer` 各增加 83–90 字节。搜索提速使 `./content` 增加约 0.6 kB。投影改动使根入口的 `createProjection` 增加约 11 字节，`mountMapView` 增加 38 字节。
  - `hillshadeGrid` 的 'ts' 后端和无 WebAssembly 时的结果与 0.44 相同，仍只在 float32 舍入以内与内核一致。

### 0.44.0

本版处理 0.43 留下的三件事：洼地填平和 D∞ 累积，旧的基准基线，以及仍把 WebAssembly 内核写进首屏的轻入口。D∞ 累积把排序和求和合成一遍，在 3601 × 1801 网格上从 204 降到 126 ms，`fillDepressions` 快约 7%，两者输出都与 0.43 逐位相同。`./gpu/planet-discs` 和 `./simulation/impact-rock` 的内核改为按需加载的分块，首屏 gzip 分别少 16.8 和 26.0 kB。`artifacts/perf/baseline.jsonl` 换成 0.43 的计时，结果散列不变。发版前检查可以选择连同站点构建一起运行。几处类型此前要求站点写 `as never` 或 `as any`，现在改成了泛型或新增的辅助函数。

计时取自 Windows 10、Bun 1.4.4 的同一台机器，机器同时有其他负载，单次波动约 ±15%。水文的命令为 `bun tools/perf/hydrology-0430.ts --rounds 7`，“0.40”至“0.43”是对应版本的源码，每轮交替运行各版本，取中位数。每个结果都与 0.40 的结果逐值比较（`Object.is`），`fillDepressions` 比较接收者、出口、湖深和水位。“本机 Rust”与 0.43 相同，只计内核本身。尺寸来自 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9），比较对象是 0.43.0 的包。测试见 `tests/unit/hydrology-0440.spec.ts`、`kernel-lazy-0440.spec.ts` 和 `api-0440.spec.ts`。

- **水文**（单位 ms）：

  | 用例 | 规模 | 0.40 | 0.41 | 0.42 | 0.43 | 本版 | 本机 Rust |
  | --- | --- | --- | --- | --- | --- | --- | --- |
  | `fillDepressions` | 1441 × 721 | 81.4 | 102.7 | 82.0 | 83.3 | 74.7 | — |
  | `flowAccumulationDInf` | 1441 × 721 | 29.5 | 24.4 | 25.0 | 24.5 | 14.7 | 25.6 |
  | `analyzeDrainage` | 1441 × 721 | 200.6 | 214.6 | 185.3 | 121.8 | 114.1 | — |
  | `fillDepressions` | 3601 × 1801 | 655.6 | 763.7 | 512.3 | 532.6 | 498.1 | — |
  | `flowAccumulationDInf` | 3601 × 1801 | 346.2 | 195.5 | 202.8 | 203.5 | 125.8 | 238.6 |
  | `analyzeDrainage` | 3601 × 1801 | 1636.3 | 1420.8 | 1198.7 | 823.0 | 829.1 | — |

  - D∞ 累积：内部函数 `accumulateDInfinityInPlace`（src/native/grid.ts）直接读两个 Int32Array 接收者，一次扫描数入度并检查接收者，然后按 Kahn 队列边出队边累加。每个节点收到的加数与原来按拓扑序求和时的次序相同，所以结果逐位相同。`flowAccumulationDInf` 和 `analyzeDrainage` 直接调用它。`accumulateDInfinity` 收到 Int32Array 接收者时也走这条路，先复制权重，输入不变。
  - 洼地填平：种子按海洋、汇点、开放边界的次序在一个循环里放入，不再经过闭包。优先队列的堆数组从 1024 项起按需加倍，常驻的暂存内存从每节点 22 字节降到 10 字节。洪泛的主循环受内存访问限制（出队的位置在全球跳跃），堆出队约占三成时间。四叉堆、基数堆、日历队列等试验都没有稳定的收益，所以算法不变。
  - `analyzeDrainage` 与 0.43 持平，差别在测量波动以内。
- **内核按需加载**（`initialGzip`，字节）：

  | 入口或探针 | 0.43 | 本版 |
  | --- | --- | --- |
  | `./gpu/planet-discs`（整个入口） | 94,176 | 77,345 |
  | `./simulation/impact-rock`（整个入口） | 48,560 | 22,526 |
  | `./simulation`（整个入口） | 97,511 | 97,549 |
  | `./content`（整个入口） | 67,962 | 68,030 |
  | `analyzeDrainage` | 5,766 | 5,892 |
  | `illustrativeClimate` | 3,850 | 3,888 |

  - `createDiscRelief`（[说明](guides/gpu.md)）和碎片场的烘焙（[说明](guides/dynamics.md)）在分块加载完成前走 TypeScript，结果逐位相同。大网格或大精灵的第一次调用会开始加载。新函数 `loadDiscReliefKernel`、`loadImpactRockKernel` 可以提前加载，`discReliefKernelLoaded`、`impactRockKernelLoaded` 报告加载状态。加载前 `impactRockKernelStats()` 返回全零。`nativeKernels` 中两个条目的 `loading` 改为 `'lazy'`。冷启动阈值移到 `src/native/cold.ts`，轻入口判断是否加载时不必导入内核。
  - 0.43 中 `./simulation` 和 `./content` 多出的 0.4 至 0.6 kB 来自提速代码：`./content` 的增量全部在 content/search.ts（标签二分、倒排解码缓存、名次），`./simulation` 的增量在 native/grid.ts 的专用函数。去掉它们会损失速度，本版只合并了几处重复的错误构造和面积循环，收回十几个字节。本版的 D∞ 累积函数又给 `analyzeDrainage` 加了约 0.1 kB，`isLocalizedText` 给 `./content` 加了约 0.07 kB。
- **基准基线**（[说明](guides/tools.md#perf-baseline)）：新脚本 `tools/perf/refresh-baseline.ts` 在独立进程中运行 `library.ts` 若干次（默认 3 次），取各次中位数的中位数。只有每次的名称、平台和结果散列都与基线一致时，`--write` 才写入。62 行计时已刷新，名称、散列和平台没有变化。0.29 以来变快的项目包括：建搜索索引 296 → 92 ms，1000 次查询 114 → 24.7 ms，时间索引 61 → 12.6 ms，int16 解码 1.0 → 0.15 ms。平移和缩放相机（1.23 → 2.30 ms）以及区域配方重放（2.75 → 4.14 ms）两项变慢。
- **发版前检查可加构建**（[说明](guides/tools.md#release-preflight)）：`tools/sites/preflight.ts --build` 在每个站点的类型检查之后，在同一工作树中运行 `bun run build`。用 tarball 构建失败时，改用站点自己的依赖重跑，按 ok、breaks、failing、skipped 归类。breaks 和出错的构建会像类型检查一样阻止发版。`tools/release.ts` 默认不跑构建，加 `--preflight-build` 才运行。临时目录改用 `realpathSync.native` 展开，避免 Windows 短文件名使 Vite 算错 HTML 路径。用本分支的 tarball 对 28 个站点运行一次（并发 4，约 3 分钟）：28 个类型检查全部通过，26 个构建通过。evo-neon 需要本地 `data/`，traveller-atlas 需要先 `bun run fetch` 的缓存，这两个站点用自己原来的依赖也构建失败，归为 failing，不阻止发版。
- **站点不再需要的类型转换**：
  - `dissolveRegions` 和 `dissolveTopologyLayer` 对分组键使用泛型，`describe` 收到 `group` 返回的类型（[说明](guides/content.md)）。continent、megacity、nirn、rune-world 和 toril 的 scripts/build-map.ts 中 `groupName.get(group as never)` 可以去掉。
  - `siteContext(config, root?)` 构造 `runSiteChecks` 交给检查器的上下文（[说明](guides/tools.md)），可以替代 glorantha-atlas tests/map-only.test.ts 中的 `checker.run({root} as never)`。
  - `isLocalizedText(value)` 是本地化文本的类型守卫，可以替代 open-worlds-atlas src/app/pages/EntryPage.tsx 中的 `localized(... as any)`。
  - 其余的 `validateContentPack(pack, {registry} as never)`（9 个站点）、`splitContentPack(..., {chunkOf: chunkOf as never})`（5 个站点）和 megacity 的坐标转换，在 0.43 上去掉后就能通过类型检查，不需要改库。这些改动已在各站点 HEAD 的副本上，用本版的构建验证。站点本身没有改动。
- **限制**：
  - 计时只在一台负载不稳定的 Windows 机器上测过，没有测其他引擎和设备。基线也是在这台机器上刷新的。
  - 首次调用若在内核分块加载前就到了足够大的尺寸，会比 0.43 慢：TypeScript 坡度和碎片场烘焙在冷启动时比已编译的内核慢。需要第一帧就用内核的页面应先 await 加载函数。docs/disc-relief-native.md 和 docs/impact-rock-native.md 仍写着同步加载。
  - `./simulation` 和 `./content` 在 0.43 中多出的体积没有收回。
  - 类型转换的去除只在站点副本上验证过，站点仓库需要在升级时自行修改。nirn MapPage 中的 Picker 组合、megacity 测试中对 `decodeRecords` 的转换、open-worlds 的 grayshore 脚本和若干测试替身中的转换属于站点自身的写法，不对应库的类型缺口。

### 0.43.0

本版把水文的 D8、D∞ 和拓扑排序与 Rust crate 重新对时后再提速，三者现在都快于同机编译的本机 crate，输出与 0.42 逐位相同。`analyzeDrainage` 只算一次拓扑序，在 3601 × 1801 网格上从 1148 降到 825 ms。`library.ts` 中最慢的查询项（1000 次搜索）从约 49.6 降到 28.2 ms，结果不变。`./content/hex` 和 `./terrain/martini` 改用 TypeScript 移植，不再带 WebAssembly 内核，首屏 gzip 分别少 13.7 和 13.2 kB。发版脚本新增打标签前的站点类型检查：0.42 移动 `fastInverse` 后 evo-neon 在打标签之后才报错，这类问题现在会在提交之前拦下。公共 API 没有变化。

计时取自 Windows 10、Bun 1.4.4 的同一台机器，机器同时有其他负载，单次波动约 ±15%。水文的命令为 `bun tools/perf/hydrology-0430.ts --rounds 7`。“0.40”是 0.40.0 源码，走 crate 的 WebAssembly；“0.41”“0.42”是对应版本的源码。每轮交替运行各版本，取热身后 7 轮的中位数，每个结果都与 0.40 的结果逐值比较（`Object.is`，河流、流域和湖泊比较 JSON）。“本机 Rust”是 native/compute/grid.rs 用 `rustc -C opt-level=3` 为本机编译，只计内核本身，不含数据搬运。D∞ 在本机调用 MSVC 的 atan2 和 hypot，约 1.5% 的值与 WebAssembly 版末位不同，其余各项逐位相同。尺寸来自 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9），比较对象是 0.42.0 的包。测试见 `tests/unit/perf-0430.spec.ts`。

- **水文**（单位 ms）：

  | 用例 | 规模 | 0.40（WebAssembly） | 0.41 | 0.42 | 本版 | 本机 Rust |
  | --- | --- | --- | --- | --- | --- | --- |
  | `flowDirectionsD8` | 1441 × 721 | 34.9 | 22.5 | 22.4 | 10.3 | 21.6 |
  | `flowDirectionsDInf` | 1441 × 721 | 233.5 | 204.4 | 199.6 | 89.6 | 120.3 |
  | 拓扑序 | 1441 × 721 | 15.5 | 13.9 | 14.5 | 7.6 | 14.7 |
  | `flowAccumulationD8` | 1441 × 721 | 21.1 | 17.9 | 17.8 | 12.6 | 18.0 |
  | `analyzeDrainage` | 1441 × 721 | 217.2 | 238.6 | 206.0 | 132.5 | — |
  | `flowDirectionsD8` | 3601 × 1801 | 235.7 | 130.6 | 130.2 | 51.7 | 121.1 |
  | `flowDirectionsDInf` | 3601 × 1801 | 1427.6 | 1218.9 | 1209.6 | 509.1 | 697.3 |
  | 拓扑序 | 3601 × 1801 | 180.3 | 86.1 | 94.8 | 57.5 | 110.2 |
  | `flowAccumulationD8` | 3601 × 1801 | 202.5 | 117.0 | 209.2 | 90.2 | 134.5 |
  | `analyzeDrainage` | 3601 × 1801 | 1625.1 | 1364.3 | 1148.3 | 825.1 | — |

  - D8：非边界节点按固定偏移取八个邻居，每行的步长放在局部变量里，比较次序与内核相同。接收者直接写入 Int32Array，省去 Float64 结果和一次复制。
  - D∞：每个三角面的两边长、角 α = atan2(d2, d1) 和对角线 hypot(d1, d2) 只与行有关，改为每行算一次，输入相同，结果逐位相同。atan2(s2, s1) 只在该面有可能比当前最陡更陡时才算：s2 < 0 能确定角为负，坡度就是 s1；三种可能的坡度（s1、对角线方向、hypot(s1, s2) ≤ |s1| + |s2|，留有舍入余量）都不超过当前最陡时，整面跳过。遇到非有限值一律走完整计算。
  - 拓扑序：新函数 `receiverOrder` 直接读 Int32Array 接收者，返回 Int32Array。`gridKernel(3)` 收到 Int32Array 时也走这条路。
  - `analyzeDrainage`：累积、流域和河流共用一次拓扑序，0.42 要算三次。流域编号和面积改存类型数组，累加次序不变。单独调用 `flowAccumulationD8`、`drainageBasins`、`extractRivers` 时仍各自计算拓扑序，结果与一次性分析相同。
  - 填洼没有改动，占 1441 × 721 一次分析的约一半时间。`flowAccumulationDInf` 只是不再经过 `gridKernel` 分派，速度不变。
- **搜索**：`library.ts` 中 1000 次查询（1300 篇双语文档）从 49.6 降到 28.2 ms，`within` 八次查询从 3.5 降到 2.6 ms，62 项结果的哈希均与改动前相同。
  - 标签加分：0.42 对每个候选文档逐个比较标签。本版把所有标签按 UTF-16 码元排序，等于或以查询开头的标签是一段连续区间，二分查找后只访问这段区间。
  - 同分排序：按预先算好的 ref 名次比较，不再比较字符串。名次的次序与原来的“先比 ref、再比文档位置”相同。
  - 倒排表：每个词项第一次被查询时解码一次，存成文档号和编码两个数组，之后的查询不再做除法和取模。文档少于 65,536 篇且编码少于 256 种时，每条倒排占 3 字节。这次测试用的索引有 134 万条倒排，约多占 4 MB。
- **轻入口去掉内核**（`initialGzip`，字节）：

  | 入口或探针 | 0.42 | 本版 |
  | --- | --- | --- |
  | `./content/hex` | 16,447 | 2,745 |
  | `./terrain/martini` | 13,856 | 670 |
  | `./terrain`（整个入口） | 87,187 | 76,988 |
  | `illustrativeClimate` | 6,686 | 3,850 |
  | `analyzeDrainage` | 7,506 | 5,766 |
  | `./simulation`（整个入口） | 96,936 | 97,511 |
  | `./content`（整个入口） | 67,580 | 67,962 |
  | `buildSearchIndex, searchContent, searchDocumentsOf` | 4,170 | 4,506 |

  - `hexPartition` 的多源洪泛按 hex.rs 移植：坐标对存在开放寻址表里，队列存 (gx, gy, 种子, 距离)，邻居次序与内核相同，-0 种子按内核读作 0。
  - `adaptiveTerrainMesh` 按 mesh.rs 移植：高程按 f64 读入，中点误差按内核舍入为 f32，遍历次序也与内核相同。测试用随机网格（含 NaN、±∞、-0）和几种误差阈值，与 crate 逐值比较。
  - 气候和水文改为直接调用 `chamferDistance` 和 `accumulateDInfinity`，不再经过 `gridKernel` 的分派，所以 `illustrativeClimate` 不再连带 D8 和 D∞ 的代码。`nativeKernels` 的 hex 和 mesh 条目已更新，两个 crate 仍是测试对照。
  - 提速用的代码使 `./simulation`、`./simulation/solvers` 和 `./content` 各大约 0.4 至 0.6 kB。
- **发版前的站点类型检查**（[说明](guides/tools.md#release-preflight)）：`tools/release.ts` 打包后，先把 tarball 装进每个站点的临时工作树，并行运行站点的类型检查，然后才提交和打标签。新版本多出诊断的站点会让发版停止，已改的版本号恢复原样。`--allow-breaking` 照发，`--dry-run --preflight` 只打包当前代码并运行这项检查。也可以单独运行 `tools/sites/preflight.ts`。站点发现的规则移到 `tools/sites/sites.ts`，升级脚本和检查共用。
- **限制**：
  - 计时只在一台负载不稳定的 Windows 机器上测过，没有测其他引擎和设备。`artifacts/perf/baseline.jsonl` 没有更新。
  - D∞ 的 TypeScript 端口自 0.41 起使用 musl 的 hypot（`src/native/libm.ts`），而当前工具链编译的 grid.rs 用的是 Rust libm 中正确舍入的 CORE-MATH hypot。hypot(s1, s2) 落在 s1 半个 ulp 以内的少数面上，两者会选不同的面，接收者 B、分流比和方位角随之不同。随机连续地形上 200 组中有 15 组出现这种差异。本版保持与 0.42 逐位相同，没有改变这一行为，测试改与内嵌的 0.42 算法比较。
  - 类型检查只针对各站 HEAD 的已提交代码，不跑站点的构建和测试。比较原依赖时，指向 release 资产的站点需要联网下载。

0.41 把五个轻入口换成 TypeScript 移植后，几个移植比原来的 WebAssembly 慢 1.3 至 2.6 倍。本版重写了这些移植，速度都赶上或超过内核，输出仍与 crate 逐位相同。最后两个静态带内核的入口也不再带内核：`illustrativeClimate` 改用 TypeScript，epoch 内核改为按需加载的分块，相关入口首屏 gzip 少 12 至 20 kB。`fastInverse` 移到单独的入口 `./terrain/fast-inverse`。`tools/perf/library.ts` 中最慢的一项是建立搜索索引，本版把它提速约 16%。

计时取自 Windows 10、Bun 1.4.4 的同一台机器，机器同时有其他负载，单次波动约 ±15%。“0.40”是 0.40.0 源码（走 crate 的 WebAssembly），“0.41”是 0.41.0 源码。每轮交替运行三个版本，取热身后 9 轮的中位数，命令为 `bun tools/perf/native-ports-0420.ts --rounds 9`。脚本把每个结果与 0.40 的结果逐值比较（`Object.is`，区域图层比较 JSON），不同就报错。尺寸来自 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9），比较对象是 0.41.0 的包。测试见 `tests/unit/native-ports-0420.spec.ts`、`epoch-lazy-0420.spec.ts` 和 `search-0420.spec.ts`。

- **移植提速**（单位 ms）：

  | 用例 | 规模 | 0.40（WebAssembly） | 0.41 | 本版 |
  | --- | --- | --- | --- | --- |
  | 吸附 | 网格顶点 10 万个，容差 0.05 | 3.65 | 9.00 | 3.43 |
  | 吸附 | 随机点 10 万个，容差 0.4 | 16.78 | 25.93 | 7.14 |
  | `snapRegionLayer` | 22,500 个区域 | 468.5 | 600.5 | 385.7 |
  | `checkRegionTopology` | 22,500 个区域 | 445.6 | 494.8 | 407.8 |
  | `fillDepressions` | 1441 × 721 | 80.5 | 106.6 | 67.2 |
  | `valueNoiseTerrain` | 768 段 | 29.1 | 38.6 | 27.5 |
  | `illustrativeClimate` | 721 × 361，12 个时段 | 80.9 | 107.9 | 35.2 |

  - 吸附：代表点按格记录，每格按创建顺序串成链，格表用局部性哈希。量化坐标小于 2³²、容差不小于 2⁻⁴⁸⁰ 时，点在格内的位置足以证明某些邻格不可能命中，这些邻格直接跳过，其余情况走通用路径。工作数组在相邻调用间保留，上限 32 MiB，与内核实例的内存一样。
  - 边相交：`checkRegionTopology` 直接把顶点表和格索引交给相交扫描，不再拼接约 93 MB 的内核输入。
  - 填洼：(高程, 入队序号) 是全序，所以换用任何优先队列，出队顺序都与内核一致。本版改用自底向上的二叉堆，只在高程相同时比较序号，NaN 单独排队。非边界节点按固定偏移找邻居，`fillDepressions` 原地计算，少两次复制。
  - 值噪声：每行的纬向项提到行外。相邻点落在同一格时，八个角点的哈希按八度沿用。
  - 示意气候：0.41 移植的到海岸距离（chamfer 扫描，`distanceToSources`）每个邻居都调用一次闭包，721 × 361 网格要 61 ms，内核只要 34 ms。本版改成逐行循环，约 6 ms。
- **`illustrativeClimate` 不再带 WebAssembly**：climate.rs 的逐行水汽传输和时段循环移植为 `src/native/climate.ts`。`exp` 按内核 libm（musl）的算法写成，`max` 和 `min` 按 wasm32 的 `f64::max` 和 `f64::min` 处理 NaN，均值每个时段舍入一次 f32。测试用 300 组随机场与 crate 比较，按 f64 和 f32 输出分别核对。`nativeKernels` 的 climate 条目已更新。
- **epoch 内核按需加载**（`./terrain/epochs`，[说明](guides/terrain.md#terrain-epochs)）：内核改为 `import()` 的分块。`paintTerrainEpoch` 和 `paintEpochCells` 仍按网格大小选用内核。
  - **行为变化**：内核加载前，本该用内核的调用先开始加载，这一帧用 TypeScript 参考绘制，结果逐位相同，只是慢一些。想从第一帧起就用内核，先 `await loadEpochKernel()`，没有 WebAssembly 时它返回 `false`。`createEarthPainter` 会在读取帧的同时等待内核加载。
  - 新导出 `loadEpochKernel()` 和 `epochKernelLoaded()`。`epochKernelStats()` 和 `setEpochKernelMemory()` 在加载前也能调用，加载前设置的上限在加载后生效。`nativeKernels` 中 epoch 条目的 `loading` 为新值 `'lazy'`。
- **`./terrain/fast-inverse`**（[说明](guides/terrain.md#terrain-fast-inverse)）：`fastInverse` 和 `registerRowInverse`（以及类型 `RowInverseFactory`）移到这个入口。
  - **破坏性变化**：`./terrain` 不再导出这两个函数。0.41 从 `./terrain` 引入它们的代码，改一行导入即可。`registerFastInverse`、`PixelInverse`、`PixelInverseMethod` 仍在 `./terrain`。已知站点没有从 `./terrain` 引入这两个名称。
- **首屏尺寸**（`initialGzip`，字节）：

  | 入口或探针 | 0.41 | 本版 |
  | --- | --- | --- |
  | `paintTerrainEpoch` | 23,487 | 3,639 |
  | `./terrain/epochs`（整个入口） | 29,232 | 9,229 |
  | `createEarthPainter` | 30,408 | 10,349 |
  | `./paleo/atlas`（整个入口） | 41,493 | 20,497 |
  | `./paleo/worker` | 31,907 | 11,312 |
  | `./paleo/explorer` | 76,866 | 55,958 |
  | `illustrativeClimate` | 19,029 | 6,686 |
  | `./simulation`（整个入口） | 108,542 | 96,936 |
  | `./terrain`（整个入口） | 89,008 | 87,187 |
  | `fastInverse`（`./terrain/fast-inverse`） | — | 1,826 |
  | `analyzeDrainage` | 7,019 | 7,506 |
  | `valueNoiseGenerator` | 741 | 974 |
  | `./content`（整个入口） | 67,018 | 67,579 |
  | `topologyCheck`（`./editor/check`） | 7,270 | 6,785 |

  按需加载的内核分块仍计入 `gzip`：`paintTerrainEpoch` 合计 23,751 B。提速用的代码使值噪声、水文和内容入口各大 0.2 至 0.5 kB。
- **搜索索引**：`buildSearchIndex` 一次遍历完成分词，同时取出 CJK 单字和相邻字对（0.38 起先切出每段 CJK 再走一遍）。输出数组预先分配。`library.ts` 中 1300 篇双语文档建索引从 106.7 降到 89.8 ms。62 项结果的哈希与改动前相同，含代理对、孤立代理项、连字和大小写折叠的文本建出的索引与 0.41 相同。
- **限制**：
  - 计时只在一台负载不稳定的 Windows 机器上测过，没有测其他引擎和设备。`artifacts/perf/baseline.jsonl` 没有更新。
  - 吸附的快速路径要求量化坐标小于 2³²，超出时走通用路径，通用路径没有提速。
  - epoch 内核在宿主等到 `loadEpochKernel()` 之前不会用于绘制。只有第一次绘制大网格的那一帧会慢。
  - 水文的其余各项（D8、D∞、拓扑序）仍是 0.41 的移植，没有重新测速。

### 0.41.0

本版继续性能和模块粒度，处理 0.40 限制里列出的几件事。近似逆投影改为单独的模块，只用精确路径的包不再带它。分瓣地图也能走近似路径，结果与精确路径逐位相同。宿主可以为自己的投影注册一行像素的逆变换。五个仍静态内联 WebAssembly 的轻入口改用 TypeScript 移植，输出与原内核逐位相同，最多的少约 27 kB gzip。

计时取自 Windows 10、Bun 1.4.4 的同一台机器。“0.39”和“0.40”指对应版本的源码或包，尺寸是 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9）。测试见 `tests/unit/raster-inverse-0410.spec.ts`、`native-ports-0410.spec.ts` 和 `value-noise-0410.spec.ts`。

- **近似逆投影可以摇掉**（`./terrain`，[说明](guides/terrain.md#pixel-inverse)）：近似路径移到 `terrain/fastInverse`，从 `./terrain` 导出为 `fastInverse`。帧的 `inverse` 可以直接传这个对象，类型 `PixelInverse` 扩为 `'exact' | 'fast' | PixelInverseMethod`。不写 `fastInverse` 的包里没有这段代码。
  - **行为变化**：字符串 `'fast'` 要先调用一次 `registerFastInverse(fastInverse)`。未注册时按精确路径绘制，结果正确但没有加速，开发构建提示一次。0.40 写 `inverse: 'fast'` 的站点改成 `inverse: fastInverse`，或在启动时注册一次。
  - 试过用 `import()` 懒加载，Bun 和 Vite 为动态导入注入的预加载辅助代码约 0.6 kB，比省下的还多，所以改为显式引用。
  - 首屏尺寸：

    | 入口或探针 | 0.39 | 0.40 | 本版 |
    | --- | --- | --- | --- |
    | `renderTerrain` | 49,553 B | 50,637 B | 50,205 B |
    | `renderElevationPalette` | 7,956 B | 9,016 B | 8,609 B |
    | `./react` | 64,461 B | 65,562 B | 65,152 B |
    | `./terrain`（整个入口） | 86,470 B | 87,568 B | 89,008 B |

    精确路径的包比 0.40 小约 0.4 kB，比 0.39 仍多约 0.65 kB。多出的是 0.40 加入的按行精确循环、扫描里的分支和 `wrapLongitude`。按行循环让墨卡托的精确扫描从 11.4 降到 5.3 ms，相机纬度为 0 的自然地球从 14.9 降到 6.2 ms，所以保留。整个 `./terrain` 入口导出了 `fastInverse`，比 0.40 多 1.4 kB。按名称引用的包不受影响。
- **分瓣地图走近似路径**：间断摩尔威德、古德等积、Boggs 等积和正弦投影的分瓣布局（投影定义的 `interrupted` 加 `rows`），给帧传 `fastInverse` 后按瓣求逆。每个区间先检查两端像素：落在同一个瓣框里，前面没有别的瓣框重叠，正算回去落在同一瓣且误差小于 0.5×10⁻⁶。检查通过后，逐像素的经度和纬度用与精确路径相同的算式求出，不通过的区间交回精确求逆。
  - 误差界为零：4 种地图、14 个相机上与 `'exact'` 逐位比对，共 10,502 行、386 万个像素相同，交回精确路径的像素为 0（共提供 416 万个）。`renderTerrain` 的 RGBA 也逐字节相同。
  - 960×540（视口 1920×1080）、缩放 3 的平移帧，`bun tools/perf/raster-inverse-0410.ts`，每种地图、每种模式和调用各开一个进程，三次取中位数，单位 ms：

    | 地图 | 只扫描 exact | 只扫描 fast | `paintSurfaceLayers` exact | `paintSurfaceLayers` fast |
    | --- | --- | --- | --- | --- |
    | 间断摩尔威德 | 14.87 | 7.24 | 31.36 | 18.71 |
    | 古德等积 | 13.68 | 6.94 | 23.69 | 16.88 |
    | Boggs 等积 | 15.06 | 7.66 | 28.80 | 26.41 |
    | 正弦（分瓣） | 10.67 | 6.16 | 25.06 | 16.09 |

  - 非分瓣地图的近似路径与 0.40 相当：只扫描时正射 8.6 ms（0.40 为 8.7），自然地球 10.8 至 11.4 ms（0.40 为 10.1 至 10.6）。
- **宿主注册行逆变换**（[说明](guides/terrain.md#custom-row-inverse)）：`registerRowInverse(kind, factory)` 为某种投影注册一行像素的逆变换，返回注销函数。`factory(projection, kind, camera, viewport)` 返回 `{row(y)}` 或 `undefined`，`row(y)` 给出该行可用的像素区间和填写经纬度的 `run`。注册只在帧使用 `fastInverse` 时生效，`'exact'` 不会调用宿主代码。宿主负责自己的误差。单测用米勒投影核对：经度误差小于 10⁻⁹°，纬度逐位相同，注销后恢复精确路径。新导出 `RowInverseFactory`、`CustomRowPlan`、`RowRun`、`RowState`。
- **五个内核改用 TypeScript**：下列函数不再静态内联 WebAssembly。移植按 crate 的运算顺序和算术写成，对照测试在随机输入上逐位比较，输入含 NaN、±∞、−0 和超出 2⁵³ 的值。crate 保留为测试参照，`nativeKernels` 的条目写明了这一点。
  - `terrainCells`（epoch.rs）：400 组随机网格。最后一个参数 `backend` 保留但不起作用，`paintTerrainEpoch` 仍按网格大小选用内核。
  - `valueNoiseTerrain` / `valueNoiseGenerator`（production.rs 的 `generate`）：随机方向和完整网格两种对照。
  - 水文网格（grid.rs，`analyzeDrainage`、`fillDepressions`、D8、D∞、汇流和 `illustrativeClimate` 的距离一步）：300 组网格，覆盖全部 6 个运算及带环、越界的接收表。D∞ 用到的 atan2 和 hypot 是 Rust 在 wasm32 上所用 libm（musl）的移植（`native/libm`），所以各引擎结果一致。`Math.atan2` 和 `Math.hypot` 在 V8 与 JavaScriptCore 之间末位不同。
  - 区域吸附与边相交（geometry.rs，`checkRegionTopology`、`snapRegionLayer`、`topologyCheck`）：300 组输入，测试确认合并、交叉和点在边上三条路径都走到。
  - 弧显著度与编码（regions.rs，`roundingGuard`、`encodeRegionLayers`、`rankRegionTopology`）：`rankRegionTopology` 改用 0.38 的 `arcSignificance`。编码移植为 `native/regions` 的 `encodeArcs`，保留 i64 的饱和与回绕，超出 2⁵¹ 时改用 BigInt。
  - 首屏尺寸：

    | 探针 | 0.40 | 本版 |
    | --- | --- | --- |
    | `/content/repair roundingGuard` | 45,419 B | 17,424 B |
    | `/simulation analyzeDrainage` | 29,005 B | 7,019 B |
    | `/content parseContentPack, indexChronoScale` | 28,756 B | 14,796 B |
    | `/editor/check topologyCheck` | 21,256 B | 7,270 B |
    | `/content encodeRegionLayers, decodeRegionLayers` | 19,844 B | 6,078 B |
    | `/terrain/value-noise valueNoiseGenerator` | 14,578 B | 741 B |
    | `/terrain/epochs terrainCells`（新探针） | 约 20.9 kB | 439 B |
    | `./content` | 94,498 B | 67,017 B |
    | `./simulation` | 129,748 B | 108,542 B |

  - 速度，热态中位数，单位 ms（TS 对 WASM）：

    | 计算 | 规模 | TS | WASM |
    | --- | --- | --- | --- |
    | `terrainCells` | 1441×721 Int16 | 2.96 | 3.35 |
    | `terrainCells` | 3601×1801 带冰盖 | 32.3 | 99 |
    | 值噪声 | 768 段 | 38.5 | 29 |
    | 填洼 | 1441×721 | 89.7 | 66.9 |
    | D8 | 1441×721 | 20.5 | 30.3 |
    | D∞ | 1441×721 | 186.9 | 208.4 |
    | D8 汇流 | 1441×721 | 15.9 | 15.6 |
    | 弧显著度 | 2000 条 × 100 点 | 9.6 | 7.5 |
    | 弧编码 | 2000 条 × 100 点 | 12.2 | 10.1 |
    | 吸附 | 10 万点 | 5.0 | 1.9 |
    | `checkRegionTopology` | 22,500 个区域 | 304 | 309 |
    | `snapRegionLayer` | 22,500 个区域 | 155 | 109 |

    TS 版本不需要编译模块，首次调用没有编译开销。
- **限制**：
  - 精确路径的包比 0.39 仍多约 0.65 kB，原因见上。要回到 0.39 的尺寸，只能去掉按行精确循环，墨卡托的精确扫描会慢一倍。
  - 字符串 `'fast'` 需要注册，见上面的行为变化。新的子路径（例如 `./terrain/fast-inverse`）需要改 `package.json`，本版没有加。
  - 分瓣地图的近似路径要求投影定义同时有 `interrupted` 和 `rows`。只有 `interrupted` 的自定义投影仍逐像素精确求逆。
  - 吸附在单独计时时约慢 2.5 倍，`snapRegionLayer` 整体约慢 1.4 倍。填洼约慢 1.3 倍，值噪声约慢 1.3 倍。D8、D∞ 和 `terrainCells` 比内核快。
  - `paintTerrainEpoch` 和 `createEarthPainter` 仍带 epoch 内核。`illustrativeClimate` 仍带 climate.rs。
  - `artifacts/perf/baseline.jsonl` 没有更新。

- `ElevationPaletteRequest` 新增 `inverse`（与 `TerrainFrame.inverse` 相同），`renderElevationPalette` 可按类型传 `fastInverse`。

### 0.40.0

本版继续性能和模块粒度，处理 0.39 留下的四件事。平移地图时每个像素要做一次旋转，用 atan2 和 asin 求经纬度。本版加了一条显式选用的近似路径，误差界写明，默认结果仍逐位不变。`orbcraftImports` 原先按模式匹配源码，现在用一个小分词器读取，可选读 `import()`。等值线的行进方格改用 TypeScript，三个入口不再内联 WASM，各少约 12 kB。建搜索索引是 `library.ts` 最热的一行，本版又快了约四分之一，索引不变。

计时取自 Windows 10、Bun 1.4.4 的同一台机器。“0.39”指 0.39.0 的源码（`git archive 6451bef src`），尺寸是 `tools/perf/entry-sizes.ts` 的 `initialGzip`（gzip level 9），对照的 0.39 包取自 homo 已安装的 0.39.0（只读）。测试见 `tests/unit/raster-inverse-0400.spec.ts`、`bundler-imports-0400.spec.ts`、`contours-0400.spec.ts` 和 `search-0400.spec.ts`。

- **平移帧的近似逆投影**（`./terrain`，[说明](guides/terrain.md#pixel-inverse)）：帧上加 `inverse: 'fast'` 后，`renderTerrain`、`paintSurfaceLayers` 和 `visitProjectedPixels` 在行计划的快速区间里改走近似路径。默认值 `'exact'` 不变，新增类型 `PixelInverse`。
  - 做法：每个像素的原始逆变换先写成单位向量，相机旋转改为矩阵乘法。伪圆柱投影的 cos λ、sin λ 沿行递推，每 32 个像素重新取值。方位投影的 sin c / r 和 cos c 用代数式求。经纬度由 65 项的查表 atan2 取出，纬度用 atan2(Z, √(X² + Y²))。分瓣地图和没有行计划的投影仍走精确路径。
  - 误差界：相对 `'exact'`，纬度、经度和地面距离都在 10⁻⁹° 以内，正算回屏幕的位移在 10⁻⁸ px 以内，访问的像素集合相同。单测用 12 种投影、12 个相机检查这些界。在 11 种投影、16 个相机（缩放 0 到 14）上实测，最大角距 2.2×10⁻¹³ rad，纬度差 1.3×10⁻¹¹°，经度差 4.4×10⁻¹¹°，屏幕位移 7×10⁻¹⁰ px。查表 atan2 的截断误差小于 2.5×10⁻¹⁶，在 400 万组参数上与 `Math.atan2` 最多差 4.4×10⁻¹⁶ rad。基准帧和单测帧的 RGBA 都与 `'exact'` 逐字节相同，但不作保证：采样点离格边 10⁻⁹° 以内时可能落进另一格。
  - 960×540（视口 1920×1080）、缩放 3 的平移帧，`bun tools/perf/raster-inverse-0400.ts`。每种投影、每种模式各开一个进程，重复三次取中位数。“首帧”是进程的第一帧，“平移”是后续八帧的中位数，单位 ms：

    | 地图 | 调用 | exact 首帧 | exact 平移 | fast 首帧 | fast 平移 | 倍数 |
    | --- | --- | --- | --- | --- | --- | --- |
    | 自然地球 | `renderTerrain` + 3 层 | 117.0 | 111.0 | 108.7 | 83.3 | 1.33 |
    | 自然地球 | `paintSurfaceLayers` | 82.2 | 83.6 | 62.5 | 59.5 | 1.41 |
    | 自然地球 | 只扫描 | 49.1 | 49.1 | 27.8 | 27.7 | 1.77 |
    | 等积地球 | `renderTerrain` + 3 层 | 106.7 | 103.1 | 101.9 | 75.0 | 1.37 |
    | 等积地球 | `paintSurfaceLayers` | 80.3 | 79.1 | 57.5 | 54.4 | 1.45 |
    | 等积地球 | 只扫描 | 48.1 | 46.9 | 26.1 | 24.8 | 1.89 |
    | 等距圆柱 | `renderTerrain` + 3 层 | 112.0 | 113.3 | 104.5 | 85.9 | 1.32 |
    | 等距圆柱 | `paintSurfaceLayers` | 85.4 | 83.1 | 62.1 | 60.3 | 1.38 |
    | 正射 | `renderTerrain` + 3 层 | 86.3 | 71.6 | 81.6 | 56.1 | 1.28 |
    | 正射 | `paintSurfaceLayers` | 60.6 | 61.5 | 43.1 | 35.2 | 1.75 |
    | 墨卡托 | `renderTerrain` + 3 层 | 112.0 | 79.8 | 101.7 | 75.9 | 1.05 |

    墨卡托的两种模式走同一条代码，这一行的差别就是噪声。三次之间的波动在 10% 以内。
  - 默认路径也有改动，结果仍逐位相同。第一，墨卡托和相机纬度为 0 的伪圆柱行，近似路径的算术与 `invert` 完全相同，默认模式也改走这条按行的循环。第二，`wrapLongitude` 在 [−180°, 180°) 内不再调用两次取余，结果逐位相同（Sterbenz 引理，单测比对 400 万个值和接缝两侧各 64 个相邻浮点数），单次从约 5.9 ns 降到 1.5 ns。`bun tools/perf/raster-pan.ts <0.39 的 src>` 对照 0.39，320×180 和 960×540 的所有帧 RGBA 逐字节相同。
- **`orbcraftImports` 改用分词器**（`./bundler`）：
  - 字符串、模板（`${…}` 里的代码照常读取）、行注释和块注释、正则表达式里像导入语句的文字不再算导入，无论写在哪里。除号和正则靠前一个记号区分，`if (…)` 等控制语句的右括号后按正则处理。
  - 新选项 `dynamic: true` 读取 `import('…')`，让路由按需加载的块也能进组。名称取自解构：`const {a, b: c} = await import('…')`，`const [{a}, {b}] = await Promise.all([import('…'), import('…')])` 按位置对应，`import('…').then(({a}) => …)`。其他写法取整个入口（`true`）。`typeof import('…')` 和 `import('…').Name` 是类型，不计入。
  - 只对含包名的文件分词。在 homo 和 evo-neon 的临时副本里核对（两个仓库未改动）：homo 的 `orbcraftImports(['src', 'shared'], {subpaths: ['.']})` 和 evo-neon 的 `orbcraftImports('src/utils/mapProjection.ts', {subpaths: ['.', './adapters']})`，以及不限子路径的整库读取，结果都与 0.39 相同，所以这两个站点的构建不变。加上 `dynamic: true` 后，evo-neon 的 `src` 多出 `./terrain/epochs` 的 `terrainCells` 和 `./production/relief-svg` 的 `reliefSvg`（来自 `paleoReliefExport.ts` 的 `Promise.all`），homo 没有变化。扫描耗时 homo 约 10 ms，evo-neon 整个 `src` 约 18 ms，0.39 分别约 5 ms 和 15 ms。
- **等值线不再内联 WASM**（`./data/contours`）：逐格的行进方格改为 TypeScript（`data/contourCells`，不导出）。它按 Rust 内核的顺序和算术输出线段，在 2,000 个含缺测、±∞、−0 和鞍点的网格上与内核逐位相同。内核保留为测试的参照，`nativeKernels` 里的条目注明了这一点。
  - 首屏尺寸：

    | 入口 | 0.39 | 本版 |
    | --- | --- | --- |
    | `./production/planet-svg` | 25,004 B | 13,017 B |
    | `./production/relief-svg` | 25,295 B | 13,312 B |
    | `./data/contours` | 15,643 B | 3,786 B |
    | `contourLines` | 13,375 B | 1,615 B |

  - 速度：只算逐格这一步（9 个等值，热态），平滑的 1440×720 网格从 10.0 降到 8.3 ms，3600×1800 从 64.9 降到 33.8 ms。原因是 WASM 每次调用都要把网格复制进去，TS 版本则在同一网格的各个等值之间复用一份带 −∞ 边框的节点表。逐像素起伏的噪声网格上两者相当（1440×720 热态 TS 34.6 ms，WASM 33.5 ms；冷态 33.2 对 30.2 ms）。整次运行的耗时主要在成环和嵌套上：1440×720 的 `contourLines` 1593 → 1493 ms，`contourAreas` 4034 → 3158 ms，`contourBands` 5427 → 5025 ms；360×180 的读数在噪声范围内（`bun tools/perf/contours-0400.ts <0.39 的 src>`，结果逐项相同）。
  - `tools/perf/chunk-modules.ts` 新增 `--import=<入口>:<名称>` 临时探针，用来查是哪个模块拖进了重代码。
- **建搜索索引**（`./content`）：每篇文档的词和频率字先记进一份日志，最后按词计数排序成倒排表，不再为两万个词各维护一个靠 push 增长的数组。字段不超过 8 个时，频率字的计数和编码查表，超过时仍用 Map。`library.ts` 的这一行从 130 ms 降到 100 ms，62 行结果的哈希都与改动前及 `artifacts/perf/baseline.jsonl` 相同。单测固定了 0.39 在 1、4、8、9、15 个字段下的索引哈希，并核对分片构建。现在最热的仍是这一行，其后是 1000 次查询（44 ms）。
- **限制**：
  - 近似逆投影的代码随行计划一起打包，选 `'exact'` 也摇不掉：`renderTerrain` 和 `./terrain` 增大约 1.1 kB，`./react` 也一样。`wrapLongitude` 变长，用到它的入口约增大 33 B。`./bundler` 增大 1.6 kB（分词器，只在 Node 中运行）。
  - 近似路径只覆盖有行计划的投影。分瓣地图仍逐像素精确求逆。墨卡托和相机纬度为 0 的伪圆柱本来就逐位精确，没有额外收益。
  - 只扫描的计时受 JIT 多态影响：同一进程先画过别的图层再扫描时，正射只扫描一项的两种模式相差不到 10%。单独测量时正射约快 1.9 倍（20.4 → 10.7 ms）。一个进程里画过多种投影后，扫描循环会变成多态，两种模式都会变慢。
  - 误差界是推导加实测，不是逐步严格证明。经度误差在极点附近要除以 cos φ，扫描只接受 |φ| < 89.99° 的点。
  - 分词器不是解析器。JSX 文本里的引号或斜杠可能让这一行剩下的部分被当作字符串或正则跳过。`for await (` 后的正则按除号处理。
  - `terrainCells`、`valueNoiseGenerator`、`analyzeDrainage`、`roundingGuard`、`topologyCheck` 带的 WASM 是这些函数本身的计算，本版没有动。`terrainCells` 已有逐位相同的 TS 参照，但去掉内核会让 `backend: 'wasm'` 无法同步运行，所以没有改。
  - `artifacts/perf/baseline.jsonl` 没有更新。

### 0.39.0

本版继续 0.38 的性能和模块粒度工作，处理上一版限制里留下的四件事。站点不用再手写分块用的名称列表，构建时从站点自己的导入推导。时间索引和碰撞默认路径的两处逐对循环变快了，输出与 0.38 逐位相同。Barnes–Hut 实体引力多了一个守恒动量的对称模式，要显式选用。

计时取自 Windows 10、Bun 1.4.4 的同一台机器。“0.38”一列在同一进程里运行 0.38.0 的源码（`git archive 893433c src`），逐项比对输出。测试见 `tests/unit/bundler-imports-0390.spec.ts` 和 `perf-0390.spec.ts`，碰撞数据来自 `bun tools/perf/collisions-0390.ts <0.38 的 src>`。

- **从导入推导分块名称**（`./bundler`）：新函数 `orbcraftImports(sources, {cwd, subpaths, extensions})` 读取站点源码，按子路径收集从库导入的名称，结果直接交给 `orbcraftModules`。站点以后新加的导入，下次构建时自动进组。
  - `sources` 可以是文件、目录或 glob。读取 `import {…}`、默认加具名、`export {…} from` 和压缩成一行的写法。`import type` 和 `type` 说明符不计入。`import * as`、`export *` 和裸导入取整个入口，`import()` 不读。
  - 对这个函数给出的选择，入口没有导出的名称会被跳过（没写 `type` 的类型导入）。手写列表遇到这种名称仍抛 RangeError。
  - 在 homo 和 evo-neon 的临时副本里测量（两个仓库本身没有改动）：homo 的 `orbcraftImports(['src', 'shared'], {subpaths: ['.']})` 正好得到手写的 15 个名称，evo-neon 的 `orbcraftImports('src/utils/mapProjection.ts', {subpaths: ['.', './adapters']})` 正好得到手写的 6 个。用本版库分别以手写列表和推导结果构建，产物逐字节相同：homo 295 个文件，evo-neon（`--mode hosted`）223 个。扫描 homo 约 17 ms。
  - 在 homo 的 `App.tsx` 加一个 `circularMeanLongitude` 导入后，推导出的组把 `core/sphere.js` 带进 react 块，手写列表则把它留在入口块。
- **时间索引**（`./content` 的 `createTimeIndex`）：按跨度中位数分桶。查询落在一个桶内时，只扫描该桶，再并入长区间（跨 8 个桶以上或端点无穷）的线段树结果。跨桶查询用按需构建的完整线段树，即 0.38 的结构。
  - `tools/perf/library.ts` 的这一行（10000 个区间、10000 次查询）从 61.1 ms 降到 10.0 ms。62 行结果的哈希都与 `artifacts/perf/baseline.jsonl` 相同。
  - 其他分布（同样 10000 个区间）：长短混合 77 → 42 ms，层层嵌套 642 → 136 ms，含无穷端点 328 → 122 ms，零长度 2.9 → 2.0 ms。
  - 单测在 8 种分布、5 种规模下对照暴力求解，另外对照 0.38 实现做了 80,000 次随机比较，结果都相同。
- **步长限制按格查找**（`createCollisionStepper` 的 `run`，`limit: 'all'` 或 `'solid'`）：
  - 结果是各对限制的最小值。取最小值与顺序无关，所以只跳过不可能压低步长的对，结果就逐位不变。
  - 比平均质量重 8 倍以上的天体与所有天体逐一比较。其余天体按能压低步长的最大间距分格，只看相邻格。
  - 256 个天体起启用。数值非有限或量级溢出时回到逐对循环。
  - 单次 `stepLimitSlots`：2048 个天体平面 16.3 → 0.37 ms、三维 18.2 → 0.68 ms；8192 个平面 287 → 1.6 ms、三维 311 → 2.2 ms。
- **分离重叠按格查找**（`./simulation/collisions`）：
  - 每一遍仍按 (i, j) 槽位顺序推开，后面的对看到前面推过的位置。格宽至少 2 r_max 加舍入余量，天体被推出所在格时立即挪进新格，结果逐位不变。
  - 平面 256 个实体起、三维 512 个起启用。
- **碰撞计时**（ms，热态中位数，所有行与 0.38 输出逐位相同）：

  | 场景 | 0.38 | 本版 | 倍数 |
  | --- | --- | --- | --- |
  | `run` 1 s，平面 512 | 161 | 54 | 3.0 |
  | `run` 1 s，平面 2048 | 2815 | 701 | 4.0 |
  | `run` 0.25 s，平面 8192 | 14441 | 3355 | 4.3 |
  | `run` 1 s，三维 512 | 196 | 83 | 2.4 |
  | `run` 1 s，三维 2048 | 3059 | 930 | 3.3 |
  | `run` 0.25 s，三维 8192 | 13331 | 3796 | 3.5 |
  | 轨道系统 2048 个，平面 | 908 | 217 | 4.2 |
  | 轨道系统 2048 个，三维 | 994 | 274 | 3.6 |
  | 拥挤分离，平面 2048 | 17.8 | 2.2 | 8.0 |
  | 拥挤分离，平面 8192 | 270 | 10.6 | 25.6 |
  | 拥挤分离，三维 2048 | 11.2 | 4.8 | 2.3 |
  | 拥挤分离，三维 8192 | 173 | 15.9 | 10.9 |

  512 个实体的拥挤分离平面 1.29 → 0.56 ms，三维 0.79 → 0.70 ms。
- **动量守恒的树引力**：`activeGravity: {tree: θ, symmetric: true}`。
  - 被接受的格对两侧各用对方单极子场在本格质心处的一阶展开（Dehnen 2000、2002，即 falcON 的做法）。因为格内 Σ m s = 0，两格受的合力大小相等、方向相反，动量守恒只剩舍入。
  - 展开按格累加，遍历后沿树向下传一次，一个格对的代价与格内天体数无关。
  - `bound` 加上展开的余项 3 G M_B b_A² / ((|R| − b_A)² + ε²)²，推导见 [dynamics](guides/dynamics.md)。不加 `symmetric` 时，力与 0.38 逐位相同（48 组配置）。
  - 2 s 后总动量的变化，除以 Σ m|v₀|（逐对求和为 6×10⁻¹⁷ 到 8×10⁻¹⁷）：

    | 场景 | θ | 单侧 | 对称 | 误差中位数：单侧 → 对称 | 600 步预测 ms：单侧 → 对称 |
    | --- | --- | --- | --- | --- | --- |
    | 平面 512 | 0.5 | 1.7×10⁻⁷ | 1.5×10⁻¹⁶ | 7.2×10⁻⁴ → 1.4×10⁻³ | 198 → 184 |
    | 平面 512 | 1 | 2.5×10⁻⁶ | 5.5×10⁻¹⁷ | 2.4×10⁻³ → 5.7×10⁻³ | 144 → 129 |
    | 平面 2048 | 0.5 | 2.1×10⁻⁷ | 5.2×10⁻¹⁷ | 1.7×10⁻³ → 3.6×10⁻³ | 294 → 250 |
    | 平面 2048 | 1 | 1.1×10⁻⁶ | 6.1×10⁻¹⁷ | 5.4×10⁻³ → 1.1×10⁻² | 190 → 156 |
    | 三维 512 | 0.5 | 8.1×10⁻⁷ | 5.5×10⁻¹⁷ | 1.1×10⁻³ → 2.6×10⁻³ | 279 → 271 |
    | 三维 512 | 1 | 4.4×10⁻⁶ | 8.3×10⁻¹⁷ | 6.2×10⁻³ → 1.3×10⁻² | 205 → 172 |
    | 三维 2048 | 0.5 | 5.3×10⁻⁸ | 1.0×10⁻¹⁶ | 1.7×10⁻³ → 5.8×10⁻³ | 652 → 523 |
    | 三维 2048 | 1 | 5.3×10⁻⁷ | 6.2×10⁻¹⁷ | 7.5×10⁻³ → 2.0×10⁻² | 357 → 284 |

    2048 个天体的预测为 150 步。逐对求和的预测在这四个场景分别为 215、838、271 和 1046 ms。所有行的实测误差最多到界的 0.48 倍。步首的净力 |Σ m a| / Σ m|a| 从单侧的 2×10⁻⁵ 到 1.2×10⁻³ 降到 10⁻¹⁷ 量级。
- **限制**：
  - 对称模式的力误差中位数是单侧的 2 到 3.4 倍，最大相对误差也更大（平面 2048、θ = 1 时为 1.17，单侧为 0.52）。需要单步力更准时用单侧模式或调小 θ。
  - `orbcraftImports` 按模式匹配语句，不做语法解析：字符串或模板里写成导入语句的文本也会被读到，`import()` 不读。展开复制推导结果后，入口没有的名称会像手写列表一样报错。
  - 重天体的门槛（平均质量的 8 倍）是经验值。质量分布很宽、重天体很多时，逐一比较的部分会变大，结果仍然不变。
  - 三维分离在 256 到 511 个实体时仍逐对进行，那里格并不更快。
  - `artifacts/perf/baseline.jsonl` 没有更新，其中搜索等行仍是 0.37 的计时。
  - homo 和 evo-neon 在本轮测量期间升级到了 0.38.0，两份手写列表没有变化，测量用的是升级后的提交。
  - 表中是同一台机器的第一轮。第二轮机器上有别的负载，绝对时间慢 5% 到 25%，倍数相差不超过 0.3（拥挤分离平面 8192 为 29.1 倍）。三维 512 个实体时，对称模式与单侧谁快谁慢在两轮里不一致。

### 0.38.0

本版处理性能和模块粒度，改的是站点实测里最贵的几条路径。默认输出都与 0.37 逐位相同，近似算法只在显式选用时启用。共三处。

- 碰撞预测：天体之间的引力仍逐对计算，512 个实体时约占预测时间的六成。本版先把默认路径做快，结果逐位不变；另外加了一条可选的 Barnes–Hut 路径，并给出可检验的误差界。
- 区域着色器和区域栅格服务：两者为了按容差排序，静态带入了区域 WASM。现在改用逐位相同的 TS 实现。
- 搜索：重新测 `tools/perf/library.ts` 后，最热的两行是建搜索索引和查询。

计时取自 Windows 10、Bun 1.4.4 的同一台机器，“0.37”一列在同一进程里运行 0.37.0 的源码（`git archive 1202b06 src`）。尺寸是 gzip level 9 的 `initialGzip`。测试见 `tests/unit/gravity-0380.spec.ts`、`modularity-0380.spec.ts` 和 `search-0380.spec.ts`。

- **碰撞默认路径变快，结果不变**（`./simulation/collisions`）：
  - 分离重叠的对之前，先沿 x 扫描一遍；没有一对需要移动时跳过整遍，这是常态。
  - 扫描顺序沿用上一步，用插入排序更新。比较函数是全序，所以排序结果唯一，与重新排序相同。
  - 平面逐对引力的累加放进局部变量。
  - 对照 0.37 源码：`collisions-0350` 的 24 个场景，以及 60 组选项变体（被动引力的 tree、hill、every、sources 加合并，固定体，碎裂的 keep 和 passive），在 stepper、`predictTrajectories` 和 `advanceCollisions` 下输出逐位相同。
  - 600 步预测的热态中位数，冷态取首轮，单位 ms：

    | 场景 | 0.37 热态 | 本版热态 | 0.37 冷态 | 本版冷态 |
    | --- | --- | --- | --- | --- |
    | 平面 128 | 13.9 | 8.9 | 23.5 | 16.7 |
    | 平面 512 | 195.0 | 114.3 | 196.7 | 115.0 |
    | 平面 2048（150 步） | 1248 | 761 | — | — |
    | 三维 128 | 26.4 | 19.1 | — | — |
    | 三维 512 | 372.9 | 265.4 | — | — |
    | 三维 2048（150 步） | 1433 | 1039 | — | — |

    `collisions-0350` 的 512 个实体 stepper：平面 145.3 → 94.6 ms，三维 151.2 → 111.1 ms。128 个实体的场景噪声较大。
- **可选的树引力**：选项 `activeGravity: {tree: θ}`，默认为 `'pairs'`。
  - 实体之间的力用 Barnes–Hut 八叉树求，平面世界视作 z = 0。
  - 遍历按格对进行，采用双树遍历（Appel 1985；Dehnen 2000）：两个格互相满足开格条件时，各自用对方的质心作点质量；否则拆开较大的格。两片叶子（最多 16 个天体）之间逐对精确计算，每对只算一次。
  - `{tree: 0}` 打开所有格，与逐对求和只差舍入。
  - 被动体：在 `passiveGravity: 'full'` 下，树包含全部活着的天体。其他模式下树只含实体，实体与被动体之间仍精确计算。
  - 被动树与新树共用一套八叉树构建，被动树的输出逐位不变。
- **误差界**：一个被接受的格对一个天体造成的加速度误差，在舍入之前不超过 `3 G B₂ / ((d − b_max)² + ε²)²`。
  - B₂ 是格内质量对质心的二阶矩，b_max 是格内最远天体到质心的距离，d 是天体到质心的距离，ε 是 softening。
  - 推导：围绕质心展开时一阶项为零。Plummer 势是 R⁴ 中的 1/|X|，由勒让德生成函数可知，其三阶方向导数不超过 6/|X|⁴。再用对称张量的范数等于其最大方向值（Banach），即得此界。完整推导见 [dynamics](guides/dynamics.md)。
  - 新函数 `collisionAccelerations(bodies, options)` 返回步首加速度，开树时还返回每个天体的 `bound`，新增类型 `CollisionAccelerations`。
  - 单测在平面和三维、均匀、成团和贴靠的分布下，逐天体检查 19,800 次界，θ 取 0.3 到 2。被接受的格过半，最紧处误差超过界的 0.2 倍。另外检查：界随 θ 单调收紧；净力不超过 Σ mᵢ boundᵢ；四种被动模式；结果可复现；60 步预测与逐对的偏差小于 0.01 个半径。
- **树的速度和误差**：数据来自 `bun tools/perf/gravity-0380.ts`，与本版逐对相比。

  | 场景 | θ = 0.3 | 0.5 | 0.7 | 1 |
  | --- | --- | --- | --- | --- |
  | 平面 128 | 约 0.8 | 约 0.8 | 约 0.8 | 约 0.8 |
  | 平面 512 | 0.94 | 1.09 | 1.24 | 1.40 |
  | 平面 2048 | 1.90 | 2.84 | 3.65 | 4.39 |
  | 三维 128 | 约 0.85 | 约 0.85 | 约 0.85 | 约 0.85 |
  | 三维 512 | 0.81 | 0.95 | 1.09 | 1.32 |
  | 三维 2048 | 1.05 | 1.57 | 2.05 | 2.84 |

  - 平面 512、θ = 0.5 时，力的相对误差中位数为 7.2×10⁻⁴，最大为 4.3×10⁻²。平面 2048、θ = 1 时，中位数为 5.4×10⁻³，最大为 0.52；最大误差出现在合力几乎抵消的天体上。
  - 所有行的实测误差最多到界的 0.64 倍。预测终点与逐对的偏差不超过 2.8×10⁻³ 个半径。
- **区域着色和栅格服务不再带 WASM**（`./overlays`、`./raster/regions`）：
  - 新模块 `content/significance` 用 TS 复刻了 Rust 的 Douglas–Peucker 显著度（受祖先上限约束）。WASM 不用 FMA，所以两边的值逐位相同。
  - 排序的核心移到 `content/detailRank`，该模块不引用原生代码。`rankRegionTopology` 仍用 WASM，`createRegionPainter` 和 `serveRegionRaster` 改用 TS。同步行为和首帧不变。
  - 单测用 `Object.is` 对照两边的显著度（含闭合弧、-0 和网格上的并列）、两边的等级和统计，以及两种着色器的首帧绘制命令，并在 Bun 打包结果里确认 WASM 标记不出现。
  - 首屏尺寸：

    | 入口 | 0.37 | 本版 |
    | --- | --- | --- |
    | `createRegionPainter` | 41,666 B | 27,346 B |
    | `serveRegionRaster` | 46,379 B | 32,478 B |
    | `createRegionPainter` 加 `drawPlaneRegions` | 44,539 B | 30,032 B |
    | `./overlays` 整个入口 | 67,220 B | 52,540 B |

  - TS 显著度不比 WASM 慢（`bun tools/perf/regions-0380.ts`）。网格 20、60、120 的热态分别为 0.48 / 4.35 / 16.7 ms，WASM 为 0.56 / 4.67 / 19.4 ms。网格 20 的冷态为 2.0 ms，WASM 含编译为 5.2 ms。
- **搜索**（`./content`）：输出与 0.37 的完整 JSON 相同，对照内容包括异常文本、异步建索引，以及 5,880 组查询和选项。
  - 一到两个 UTF-16 单元的词改用数值键：单字查表，双字用开放寻址表，不再拼接字符串查 Map。
  - 有 `limit` 时，用堆选出前 k 个，不再全排序。
  - `library.ts` 的结果：建 1300 篇双语文档的索引从 246 ms 降到 129 ms，1000 次查询从 106 ms 降到 46 ms。62 行结果的哈希都与 `artifacts/perf/baseline.jsonl` 相同。现在最热的是这两行和 10000 个区间的时间索引（58 ms）。
- **限制**：
  - 树在 128 个实体时比逐对慢，三维 512 个时收益很小。
  - 树的力是单侧的，不保证动量守恒，漂移以 Σ mᵢ boundᵢ 为界。
  - 界是事后算出的，只在 `collisionAccelerations` 中给出，步进时不算。
  - `stepLimitSlots` 仍是 O(N²)。有重叠时，分离仍逐对进行。
  - `./simulation/collisions` 增大 2.4 kB（17,323 → 19,716 B），增量是树的代码。
  - 栅格服务仍引入 `content/encode` 模块，几何内核要靠摇树去掉。这一点只用 Bun 验证过，没有用 rolldown 验证。
  - 建一次搜索索引要多用 256 KB 的单字表。

### 0.37.0

本版处理模块粒度和包体积，处理的是站点实际构建里看到的三处浪费，公共导出名都不变。第一处是投影目录：打包器总是把一个模块整个放进一个块，只要页面某个后来的块读了全表，路由点名的几个选项就会把 79 个投影名称全部带上路由。第二处是 `orbcraftModules`：它只能按公开入口取整个闭包，路由只要其中 5 个文件也得收下 8 到 29 个。第三处是读内容包：读一个包就静态带入几何 WASM。下面的尺寸都是 gzip level 9。evo-neon 的数字取自其 `vite build --mode hosted` 的地图路由脚本（`ExplorerWorkspace` 的闭包减去首屏，不含应用数据文档，所以比该站 `perf:check` 的 73.5 KiB 小），构建在临时副本中进行，`@dajiaohuang/orbcraft` 换成本版的构建，未改动该仓库。测试见 `tests/unit/modularity-0370.spec.ts`。

- **投影目录按条目拆分**（`./projections/catalog`）：每个选项单独成一个模块（`projections/choices/<id>`），名称也一样，每个投影的 `Label` 和 `Name` 放在 `core/names/<id>`。全表（`projectionNames`、`projectionLabels`、`projectionChoices`）、菜单分组（`projectionGroups`、`groupProjectionChoices`）和查找函数（`projectionGroupOf`、`projectionChoice`、`find`/`read`/`loadProjectionChoice`、`projectionReady`）分别在各自的模块里。原入口只做汇总，导出和对象都不变（`projectionNames[19] === mollweideName`）。`dist` 因此多出 158 个小文件。
  - 最小消费者（`bun tools/perf/catalog-0370.ts [packageRoot]`，rolldown 打包，首屏字节）：路由用目录里的四个选项加 `loadProjectionChoice`，与站点自写的加载表对比。后来的块读 `projectionNames` 时，0.36 比自写表多 2,747 B，本版多 530 B；读 `projectionChoices` 时，0.36 多 4,849 B，本版多 557 B；没有后来的块时，两版分别多 445 B 和 407 B。
  - evo-neon 地图路由（四个选项在路由上，`ProjectedMap` 在 PaleoMap 块里读 `projectionNames`）：自写表 40.52 KiB。用目录时，0.36 是 43.54 KiB（+3.02），本版是 41.06 KiB（+0.54）。剩下的差额是路由上的四个名称和查找函数。
- **`orbcraftModules` 按名称取精确集合**（`./bundler`）：选择除子路径数组外也可以写成对象，`{'./adapters': true, '.': ['normalizeCamera', 'wrapLongitude', 'DEFAULT_ZOOM_LIMITS']}`。`true` 表示入口文件本身，名称表示定义该导出名的构建文件。名称沿构建文件之间的转出（`export … from`、先导入再导出、`export *`）追到定义处，所以库挪动函数后仍然指向正确的文件。新选项 `imports: false` 只取选中的文件，不取它们的导入。`except` 也接受对象。由外部包（d3）定义的名称不计入；入口没有导出的名称抛 RangeError。新增类型 `OrbcraftSelection`。数组写法和默认行为不变。
  - evo-neon 的 `MAP_ROUTE_ORBCRAFT` 原是匹配五个构建文件的正则（`adapters`、`core/angles`、`core/projectionIds`、`core/types`、`core/projection`）。分别换成上面的写法（选出四个文件）和该路由实际导入的名称（`{'./adapters': ['fromLegacyView', 'updateLegacyView'], '.': ['normalizeCamera', 'visiblePointProjector', 'wrapLongitude', 'MERCATOR_LATITUDE_LIMIT']}`），构建出的地图路由都是 41.06 KiB，所有块的文件名（含哈希）与正则版逐一相同。换成闭包 `['./adapters', '.']` 则是 48.21 KiB（+7.15）。`core/projectionIds` 没有公开名称可以点到，但不放进这一组也不改变产物。
- **不带几何内核读内容包**（`./content`）：新增 `parseContentPackAsync(input, options?)` 和 `validateContentPackAsync(pack, options?)`。它们给出的问题与同步版本相同，内容和顺序都一样，单测逐项对照有重叠、无重叠、`topology: false` 和没有区域层的包。只有在包里有区域层且 `topology` 不为 false 时，它们才用 `import()` 加载 `checkRegionTopology`，于是只含事件、声明、实体的包不会加载几何内核（35 kB base64 的 WASM，gzip 后 14.2 kB）。校验本身移到 `content/packCheck`，不作为导出，拓扑检查作为参数传入。同步的 `parseContentPack`、`validateContentPack` 仍然静态带入拓扑检查。
  - rolldown 打包，首屏字节：`parseContentPack` 加 `indexChronoScale` 从 26,688 B 变为 26,626 B；`parseContentPackAsync` 加 `indexChronoScale` 为 6,025 B，连同按需块共 26,679 B。`tools/perf/entry-sizes.ts` 新增这两个探针。在它用 Bun 拆块的 `initialGzip` 下，异步版本为 6,997 B，同步版本 27,689 → 28,756 B。同步版本多出的 1 kB 来自 Bun：`./content` 的 `export *` 里有一个 `import()`，Bun 因此把 `regions` 拆成共享块，同步页面也要多加载这个块；rolldown 不这样拆。
- **其他尺寸变化**（`entry-sizes` 的 `initialGzip`）：`./projections` 24,132 → 22,904 B；`./projections/catalog` 整个入口 7,232 → 7,280 B，`projectionChoices` 6,186 → 6,280 B（模块变多，模块之间的衔接代码随之增加）；`./content` 整个入口 91,351 → 92,970 B（原因同上，Bun 拆出了共享块）；`./bundler` 15,877 → 16,625 B（只在 Node 中运行）。
- **未处理**：`tools/perf/entry-sizes.ts` 还显示，`createRegionPainter`（41.7 kB）和 `serveRegionRaster`（46.4 kB）静态带入区域 WASM（31.9 kB base64，gzip 后 13.4 kB）。这部分只用于给 `detail` 传容差、在首次使用时排序的情况。各站点传的都是构建时算好的 `detail`，用不到它。要去掉它，就得让按容差排序变成异步，改变首帧行为（测试也依赖同步排序），所以本版没有改，留作下一步。`roundingGuard`、`encodeRegionLayers`、`encodeDetailSet` 带的 WASM 只在构建时使用；`hillshadeGrid`、`analyzeDrainage`、`contourLines`、`topologyCheck` 带的 WASM 是这些函数本身的计算。

### 0.36.0

本版修两处碰撞步进器的问题，都在 `./simulation/collisions`。一处是 Doomsday 在采用 0.34 一轮提出的需求：对齐的运行在末尾留下未闭合的周期。另一处是 0.34 以来已知的问题：默认 `splitSpeed` 下，步进器保留的碎片会不停地互相击碎。第一处修正改变触发舍入的帧的结果，这正是需求所要的。第二处只改变有碎片再次被击碎的场景，其余场景与 0.35 逐位相同。测试见 `tests/unit/sim-0360.spec.ts`。

- **对齐运行在周期边界结束**（Doomsday 需求 1）：`passiveGravity: {every: K}` 下，`align` 把剩余时间按周期内剩下的步数切分，每份至多是剩余量的一半。末尾的剩余量只有时钟的一个分辨率时，几份之和由舍入定到 `seconds`，运行在周期中途以 `'done'` 结束。0.35 把剩下最多 K − 1 份（每份约为区间的 10⁻¹⁷）留给下一次运行的第一个真实子步，此后周期边界比帧边界晚一个子步。现在被切短的子步让时钟读到 `seconds` 时，周期在这一步闭合（补上闭合的半冲量）。没有被 `align` 切短、或被步长上限切短的运行不受影响。
  - 证明：行星加 7 块被动碎片、`{every: 4}`、0.2 s 一帧、`from` 对齐，200 帧中 0.35 有 100 帧（隔帧一次，与 Doomsday 的记录相同）结束在周期中途，现在为 0 帧。整帧一次运行与每次一个子步（`maxSteps: 1`、上一次的 `clock` 作 `from`）的天体和周期在每帧都逐位相同。
  - Doomsday 当前提交 `b4470ac` 的游戏接本版构建，12× 推进 120 帧，结束在周期中途的帧数：洛希掠过 48 → 0，木星系 49 → 0，土星系 24 → 0，地火遭遇 7 → 0。用该仓库的 `tools/sim34-bench.ts` 对照 0.33 的游戏 `9c0cf5c`：洛希掠过 12× 200 帧后的最大位置差从 0.307 降到 9.9×10⁻⁴ 单位。第 24 帧瓦解后，到第 40 帧位置逐位相同，速度差不超过 3.6×10⁻¹⁵。剩下的差从第 41 帧的一次碎片合并开始：合并让运行停在帧中，0.34 起游戏用共用时钟（`from`）推进本帧余下的时间，0.33 按剩余时间重开一次运行，余下子步的切分不同，与周期无关。0.5×、1×、12× 的瓦解时刻都仍是 2.454166667 h，位置相同。
  - 代价：同一构建下，木星系、土星系和地火遭遇的 12× 推进 120 帧后，与 0.34/0.35 分别差 1.2×10⁻³、7.7×10⁻⁵ 和 8.2×10⁻¹³ 单位。原因是这些帧的周期边界移回了帧末，慢力冲量的作用时刻随之改变。整帧运行仍与逐子步运行逐位相同。
- **碎片下限，有界的击碎链**（`minFragmentMass`）：用 `tools/perf/collisions-0350.ts` 的 8 体场景（`gravity` 800000）测量，0.35 在第 55 个子步第一次击碎，到第 69 个子步已有 32,221 个天体，`run(2)` 不返回。
  - 原因有两层。第一层是几何上的人为效应：第 67 个子步的 394 次击碎中有 380 次发生在子步开始时（t = 0），都是上一步的碎片被摆放进了另一个天体里。碎片环的半径可达父体的 2.5 倍左右，摆放时不检查其他天体。第二层是物理上的：速度规则不看大小和质量比，轻 13 倍的碎片照样把两个天体一起击碎。改用临界破碎能量也不能让链有界。按 Leinhardt & Stewart 2012 的引力区阈值 Q*_RD，前 15 次再击碎都没有达到阈值；但这个阈值随半径平方下降，碎块变小后，到第 67 个子步已有 45% 超过阈值。真实小天体在强度区的阈值随尺寸减小而升高（Benz & Asphaug 1999），可以限住这条链，但需要绝对单位，库的单位由调用方决定。
  - 所以本版采用 N 体碎裂模拟的通行做法，设最小碎块质量：一次击碎若会产生比下限更轻的碎块，就不击碎（Chambers 2013, Icarus 224:43）。被拦下的接触按较慢接触的规则处理：设了 `merge` 或由定标律决定时合并，否则反弹。事件带 `fragmentFloor`。
  - 默认 `'lineage'`：碎片记下所在一支第一次击碎（双方都不是碎片）中最轻碎块的质量，只有碎片参与的接触才受检查，产生的碎块不能比两者中较大的下限更轻，新碎块继承这个下限。于是每个碎片的质量都不低于这一支第一次击碎时的分辨率，天体数不超过非碎片天体数加总质量除以最小下限。给定数值时，下限适用于所有击碎；`0` 关闭下限，恢复 0.35 的行为。新增 `stepper.floor(id)` 和 `sync(bodies, {floors})`，用于存档和读档。活着的天体经 `sync`、`set` 和压缩后保留自己的下限。
  - 结果（2 s，`dt` 1/120，`limit: false`）：平面 8 体最终 17 个天体，耗时 4 ms（0.35 不返回）；32 体最终 97 个，128 体最终 295 个，耗时 42 ms；设 `merge` 时分别为 15、54、257 个。三维 32 体最终 73 个，128 体最终 151 个。
  - 逐位相同：不是碎片的天体之间的接触从不检查。`advanceCollisions` 和轨迹预测不保留碎片，默认下结果不变。在平面和三维、8 组选项（速度规则、`merge`、定标律、`remnant`、`outcome: 'speed'`、`splitSpeed` 300、`maxFragments` 5、软化）、`advanceCollisions` 宿主循环、多体预测，以及步进器 `keep`、`passive`、`drop` 分别配周期、被动合并的组合下，共 3,520 个场景与 0.35.0 源码对照，到第一次被下限拦下的接触为止全部逐位相同；其中 593 次步进器运行用到了下限。单测还记录了 0.35.0 步进器在同一场景中到第一次击碎为止的摘要。Doomsday 用 `fragments: 'drop'`，碎块由游戏同步成被动天体，所以下限不影响它。
  - 限制：下限是分辨率设定，不是物理阈值。被拦下的高速接触只反弹或合并，不产生坑和溅射物。碎片环摆放时与第三个天体重叠的问题仍在，只是不再能引起无限的链。只由宿主喂回的碎片（`advanceCollisions` 循环）没有下限可继承，需要宿主给出数值。

### 0.35.0

本版整理模块边界，并补两处扩展点。此前 `content`、`data`、`native`、`overlays`、`physics`、`render`、`simulation`、`terrain` 八个顶层区域互相导入，形成一个环。几处共用的小模块移到下层后，区域之间不再有环，文件之间也没有。原路径都保留为转出口，公共子路径和导出名不变。打包后的字节数基本不变（各入口变化在 ±0.1 kB 内，`./overlays` 的 `export *` 因新增裁剪检查多 1.8 kB），变化在于每个入口能到达的区域。新增的两处扩展点都来自站点里仍在自己维护的代码。测试见 `tests/unit/module-graph-0350.spec.ts`、`refine-0350.spec.ts` 和 `culling-audit-0350.spec.ts`。

- **拆环与归属**（旧路径转出，行为不变）：
  - 高程网格辅助函数 `terrain/grid` 移到 `core/elevationGrid`，字节序 `data/byteOrder` 移到 `core/byteOrder`。`./data`、`./data/geotiff`、`./data/xyz`、`./data/terrain-tiles` 和 WASM 内核不再导入 `terrain`。
  - 球面网格度量 `simulation/sphereGrid` 移到 `core/sphereGrid`，`native/grid` 不再导入 `simulation`。
  - 环的组装 `content/nestRings` 移到 `geometry/nestRings`。等值线、shapefile 读取和流域分析不再导入 `content`，`./simulation` 与 `./simulation/solvers` 也就不再到达 `content`、`data`、`terrain`。
  - `data/hydroTiles` 直接从 `core/globalCell` 取格网编号，不经 `terrain/spill`。
  - 对数场标尺 `overlays/fieldScale` 移到 `core/fieldScale`，画布上下文 `createViewportContext`、`observeContextLoss` 移到 `core/canvasContext`。`./gpu` 不再导入 `view`，`./gpu/planet-discs` 不再导入 `overlays`。`./overlays` 和 `./view` 照旧导出它们。
  - React 外壳、地图控件和内容组件直接从 `react/cx`、`react/srOnly` 取 `cx` 和 `SR_ONLY`，不再经过模型组件的 `shared` 模块。`./react/shell` 和 `./react/map-ui` 不再到达 `content`。
  - FNV-1a 原有三份实现，现在只保留 `core/hash` 一份（`fnv1a`、`fnv1aWords`），`content/kernel` 照旧导出 `fnv1a`。`tools/check-duplicates.ts` 增加一条规则，防止再出现副本。
- **测量**：
  - 新增 `tools/audit/module-graph.ts`，从源码读出静态导入图，可查区域间的环、各子路径到达的区域、某个模块经哪条导入链被引入，并按 `AREA_RULES` 检查分层。
  - `tools/perf/entry-sizes.ts` 每行增加 `initialBytes`、`initialGzip`，即在每个 `import()` 处拆块后，入口及其静态导入的大小。原有的 `bytes`、`gzip` 包含按需加载的块，所以 `./integrations` 记为 270 kB gzip，实际首屏 5.8 kB；`./react/map-ui` 记为 106 kB，实际 5.7 kB；`/projections/catalog` 记为 26 kB，实际 7.0 kB。
- **扩展点**：
  - `refineRegionLayer`、`refineRegionLayers`、`refineLine`、`refineSegment` 新增 `maxDeviationFraction`，即以 `maxSegment` 的倍数给出每步最大位移，同一配方在不同单位的平面上形状相同。`./content` 新增导出 `maxDeviationOf`。来源是 rune-world-atlas 的库需求 9，0.17.0 起一直未解决，该站在 `scripts/build-map.ts` 里自己换算单位。配方记录的仍是单位值，格式不变。
  - `./overlays` 新增 `auditCulling(cases)` 和 `cullingCases(matrix)`，检查站点画的每个视图是否被裁剪：按投影、相机、视口生成用例，可加手势位图边距和 d3 精度，返回失败说明。来源是 arda-atlas 和 azeroth-atlas 的 `scripts/check-culling.ts`，以及 homo 的 `scripts/check-tools.mjs`，三处都是对 `cullingState` 的同一套循环。
  - 简报里另列了投影注册、自定义投影的逐行逆投影、拾取图层、地形与数据适配器、模拟钩子和站点检查。这些在站点里没有找到仍需绕过的写法：混合拾取已由 0.19 的联合类型 `pickFirst` 覆盖；`seedPartition` 的自定距离由 0.19 的 `cells` 覆盖；平面相机裁剪边距由 0.25 的 `clipMargin` 覆盖；站点检查已有 `checks` 和 `registerSiteChecker`；Doomsday 提出的两项模拟需求已在 0.34 实现。各站没有注册自己的投影，因此没有增加逐行逆投影的注册接口。
- **未处理**：`./content` 的 `parseContentPack` 和 `validateContentPack` 会校验区域拓扑，静态带入 35 kB 的几何 WASM。站点只在构建时调用它们，不影响页面加载，本版未拆分。
- **站点审计的库需求**（`sites-audit-0350` 列出 8 项，站内重复或绕行的写法见各条的站点位置；测试见 `tests/unit/library-needs-0350.spec.ts`）。新选项都默认不变：
  - **相机 `precision`**（A1）：`mapCameras(kind, {precision})` 对做出的每个投影设 d3 精度，可以是数，也可以是以投影 id 为参数的函数，同一个选项对象可用于多张地图（homo 原来的正射 0.3、其余 0.7）。`projectionCameras(make, {precision})` 同样设在 `make` 之后。`planeCameras` 收下 `precision` 但不使用：平面不画曲线，d3 的恒等投影没有 `precision`。设精度后仍是内置视图（`builtInViewCamera` 不比较精度），栅格绘制仍走逐行逆投影。`mountCameraView` 的 `precision` 对平面相机原先会抛 TypeError，现在跳过。来源：homo `shared/map.ts:59–69`、evo-neon `src/utils/mapProjection.ts:62–70`、solar-clean `SurfaceMap.tsx:106`。
  - **单次绘制临时改精度**（A2）：根入口新增 `withPrecision(projection, precision, draw)`，`draw` 运行期间用该精度，之后恢复，抛错也恢复，可嵌套，返回 `draw` 的值。来源：homo `src/AtlasMap.tsx:195–260` 的 `try … finally`。`drawRegions` 等没有加精度选项：它们画的是调用方给的投影，精度属于投影。
  - **极地半球视图**（A3）：`./view/interact` 新增 `polarProjection('north' | 'south', id)`（转到极点并裁成半球）和 `polarCameras(pole, {projection, margin, precision, pan})`。`projectionCameras` 新增 `fitMargin`：把 `make` 的投影按整个球面适配到视口，每个视口尺寸只量一次，取代 solar-clean 自己缓存缩放和平移的 `surfaceCameras`。来源：solar-clean `SurfaceMap.tsx:99–125`。
  - **目录按 id 查找、读取、加载**（A4）：`./projections/catalog` 新增 `findProjectionChoice(list, id)`、`readProjectionChoice(list, value, fallback?)`（找不到取回退，默认列表第一项）和 `loadProjectionChoice(list, id)`（已知的地图立即完成，列表里的加载，未知的拒绝）。列表仍是页面自己的，所以只带点名的加载器。来源：paradox、scp、warhammer、orions-arm、evo-neon、homo、solar-clean 七处各自写的 `find` 和加载表。
  - **椭球上的路径**（A6）：`./geodesy` 新增 `geodesicPath`（每段长度、两端方位和总长）、`geodesicPathLength` 和 `geodesicLine(ellipsoid, points, {step, maxParts})`（按步长采样为 `LineString`，默认 50 km、每段最多 512 份，与 homo 原实现相同）。来源：homo `shared/measure.ts:7–47`。输入点不是有限数或纬度超过 ±90° 时抛 RangeError；跨日界线的段不拆开。
  - **按公开子路径分块**（A8）：`./bundler` 新增 `orbcraftModules(subpaths, {except, dynamic, root, cwd})`，读已安装包的 `exports`，取每个入口文件及其静态导入的全部构建文件，返回 `{files, test(id)}` 供 `manualChunks` 或 `codeSplitting` 的组使用。站点不必再匹配 `dist/core/projection.js` 这类库内部文件名。来源：evo-neon `vite.config.ts:22,188,197–198`、homo `vite.config.ts:45`。为避免循环导入，`splitSource`、`isSplitPart` 的实现移到 `bundler/splitId`，导出不变。限制：构建文件的导入是用正则从产物文本里读的，不是解析的；库自己的 d3 导入在 `node_modules` 里，不在集合里。
  - **未新增**（已有）：A5 逆投影 GLSL：`./gpu` 的 `inverseShader` 与 `./gpu/<id>` 已覆盖 homo `TerrainRenderer.ts` 手写的自然地球、摩尔威德、两种方位和墨卡托（`gpu/by-id` 另有等地球、正射等），照 `tests/unit/gpu-inverse-0158.spec.ts` 用即可，是站点清理 B11。A7 时间轴横坐标：`./content` 的 `timeToUnit` 与 `unitToTime` 就是 `ageToX`、`xToAge` 去掉两侧留白的部分（`PADDING + timeToUnit(bp, window) * (width − 2 · PADDING)`），evo-neon 的 `GeoTimeline.tsx` 和 `utils/time.ts` 已经在用同一文件的 `zoomWindow`，是站点清理 B9。

本版是一轮性能工作。先对站点实际走的热路径逐项测量：平移和缩放帧的栅格扫描、着色和表面图层，标签，显示简化，地形解码，碰撞步进，内容动画。再按实测开销挑出能在不改输出的前提下变快的几处。公共接口不变，输出与 0.34.0 逐位相同，由 `tests/unit/perf-0350.spec.ts` 和对照 0.34 源码的基准脚本检查，`tools/perf/library.ts` 的结果哈希与记录的基线一致。数据均为 Bun 1.4.4、win32 x64、本机 CPU 上同一输入的中位数。“热”指同进程反复调用，“冷”指新进程的第一次调用（5 个进程取中位数）。

- **碰撞内核**（`./simulation/collisions`，`advanceCollisions`、`predictTrajectory`、`createCollisionStepper`，平面和三维）：
  - 子步开始时的接触搜索：32 个实体以上，先求每个实体在该子步内扫过的包围盒，沿 x 排序扫描，只对盒子相交的对调用接触时间计算。盒子外扩场景尺度 S 的 10⁻⁵（S 为各实体 |x|+|y|+|z|+|v|·dt+r 的最大值）。误差分析：盒子相距 G 的一对在整个子步内满足 |D+Wτ|²−R² ≥ G²，而接触时间计算的舍入误差在 10³εS² 以内，要误判为接触需 G < 4·10⁻⁷S，远小于外扩量。位置、速度或半径不是有限数时退回逐对计算。找到的接触随后按原有全序排序，与发现顺序无关。
  - `separate`：距离平方已大于 (r₁+r₂)² 的对直接跳过，不再调用 `Math.hypot`。R² 低于 10⁻²⁸⁰ 时不走此捷径，避免次正规数精度不足。
  - 实测（`tools/perf/collisions-0350.ts`，热中位数，前为 0.34）：平面 128 体 600 步预测 50.2 → 14.7 ms，2 秒步进器运行 44.6 → 10.6 ms；512 体预测 994 → 193 ms，运行 723 → 133 ms，单个子步 2.18 → 0.63 ms。三维 128 体预测 86.2 → 39.4 ms，512 体预测 1614 → 426 ms，运行 666 → 172 ms。冷启动的预测：128 体 55.9 → 23.3 ms，512 体 981 → 206 ms。8 和 32 体的读数在 0.9–2.3 倍之间。在同一进程里先跑大场景时，三维 8 和 32 体出现过 0.6–0.85 倍，单独复测为 0.99–1.8 倍，记为 JIT 次序造成的波动。
  - 引力仍逐对计算，开销随实体数平方增长，512 体时约占预测时间的六成。另有一项既有现象：默认 `splitSpeed`（75）下，步进器中的碎片会互相击碎，8 个实体在 70 个子步内变为约 32000 个。0.34 中也是如此，本版未改。
- **标签布局**（`./labels`）：`layoutLabels` 在不传 `markers` 和 `cost` 时，只对按代价依次尝试的候选检查是否在画布内。`withFallbacks` 给每个候选加了十种变体，现在轮到时才生成。插入排序是稳定的，留在画布内的候选相对次序不变，所以胜出的候选相同。传入 `markers` 或 `cost` 时，仍按原顺序对每个候选先检查再调用回调。`addAreaLabels` 400 个区域一帧 1.69 → 1.22 ms，3000 个带回退的拥挤请求 8.54 → 7.48 ms，冷启动首帧 20.5 → 19.8 ms（`tools/perf/labels-0350.ts`）。
- **测过但未改的路径**：
  - 栅格帧的主要开销是着色内核。960×540、缩放 3 的缓存帧中，内核每像素约 42 ns，占 82%。去掉其中的除法或 `cos` 后时间不变，TypeScript 着色器与 WASM 一样快，说明是 5 次双线性采样本身的计算量。平移帧的逐行逆投影已在 0.28–0.33 做过，剩余开销是每像素一次 `atan2` 和 `asin` 的旋转。
  - 显示简化在冷路径上约 37% 花在 d3 的 `geoArea`。逐位复刻的内联版本只快约 6%，时间主要在三角函数上，所以未采用。
  - 分散动画每帧约 0.26 ms，拾取、图核和地形解码都在 1 ms 上下，均不在瓶颈上。
- **工具**：新增 `tools/perf/collisions-0350.ts`、`tools/perf/labels-0350.ts`。两者都可以传入旧版源码树，交替运行并要求结果一致，分别给出冷、热数据。

### 0.34.0

本版处理 Doomsday 采用 0.33 时提出的两项模拟需求：羽流落地物质的去向，以及常驻洛希极限内的卫星让运行逐子步停下的开销。新选项默认关闭，不传时与 0.33.0 的结果逐位相同。测试见 `tests/unit/sim-0340.spec.ts`。

- **羽流落地物质**（`./physics`、`./physics/shock-plume`）：
  - `ShockPlume.landedAt(t)`：带 `fallback` 时给出到 t 时落地的质量、带下去的焓（每部分按落地时羽流的比焓，在穹顶自己的子步上累加）、平均比焓、落地速率和此刻落地物的比焓。能量账闭合：起始焓 = 穹顶已辐射 + 已落地 + 仍在空中，开场撞击、10²⁰ J 和 10²² J 三例在 0.2% 以内。
  - 为什么穹顶在 2u/g 熄灭：空中质量只随剩余时间线性减少，穹顶又缩回起始半径，所以直到最后一份物质落地前都是光学厚的（开场撞击 14 min 时空中只剩 0.02%，τ 约 3×10⁶）。只看穹顶，这个突变是模型本身的结果：物质带着热量落到地面上了。
  - `blanket` 选项（需要 `fallback`）：落地物作为喷出物毯继续计算。质量均匀铺在半径 R_b 的圆盘上（默认穹顶最大半径 R₀ + u²/2g，设定值），体焓 = 落地焓 − 表面辐射，表面温度用 `radiativeCooling` 的结壳平衡（Carslaw & Jaeger 1959 §2.5，熔岩结壳见 Harris 2013 第 4 章），按表面年龄 a 计算。持续落地会掩埋表面：da/dt = 1 − (q/ρ)/√(πκa)，q 为单位面积落地速率。穹顶底面下的部分按 e^(−τ) 透过穹顶可见。`plume.blanket.at(t)` 给出体温度、表面温度、表面年龄、光度和可见光度，`secondsTo(K)` 给出表面冷到 K 的时刻，`blanketLight` 给出光度等于可见光度的点光源。
  - Doomsday 开场撞击：2u/g 前每秒沉积几十米，毯表面始终是新鲜的，光度（穹顶加可见的毯）约 1.85×10²⁰ W。2u/g 时降到裸毯（0.2 s 后 6×10¹⁹ W），8 s 后 2.3×10¹⁹ W，30 min 时 3.7×10¹⁸ W，约 3.8 h 冷到德雷珀点（798 K）。不再从 1.4×10²⁰ W 直接熄灭。剩下的跳变也来自模型：穹顶面积是 2πR₀²，下方圆盘是 πR₀²，而新壳几秒内就会变冷。
  - 分层：能量账和结壳平衡是物理，均匀铺展、掩埋律和体的相态是模型。限制：不计向地下的传导、壳的沉没和体的对流，落地的蒸气按 T_c 上的凝结处理，不计大气，毯与穹顶互不加热。穹顶在所有模式下都与 0.33 逐位相同，`./physics/shock-plume` 新增对 `radiativeCooling` 的依赖，仍不加载物理内核。
- **监视对逐子步交给宿主**（`./simulation/collisions`）：
  - `watch.inside(pairs, dt, start)`：每个结束于阈值内的子步之后，把所有在阈值内的对（新对象，按监视的扫描顺序）、子步长度和起始时刻交给回调，运行继续，回调返回 `true` 才在该子步后停下（`stopped: 'watch'`）。运行的每个子步都会交给回调，包括最后一个，所以宿主可以在回调里逐子步累计潮汐损伤，只在损伤到 1 时停下。`call: 'every'` 时每个子步都调用，没有对在阈值内时传空数组，用于阈值外的损伤松弛。回调里可以读步进器，改动步进器的调用会抛错。`watched` 是最后一个子步结束时最深入阈值的一对。
  - `run({from})`：运行的时钟从 `from` 开始，到 `seconds` 为止，结果带 `clock`。宿主把一段时间切成多次运行（采样、结算撞击）时，把上一次的 `clock` 作为下一次的 `from`，子步就与整段一次运行、也与每次一个子步逐位相同。累加 `elapsed` 的舍入不同，可能改变最后一个子步。
  - 带 `from` 或 `watch.inside` 时，由 `align` 切出、短于时钟分辨率的末尾子步照常执行，与逐子步运行一致；每步都推进慢周期，最多 K 步内收尾。不带这两个选项时仍按 0.33 记为 `stalled`。
  - 与逐子步对照：子步、天体、撞击、交给回调的对及其顺序，在平面与三维、合并、被动体、`reuse`、`stopOnImpact` 和带 `align` 的末尾子步下都逐位相同。
  - Doomsday 测量：用 Doomsday `tools/sim33-bench.ts` 的同一组场景，Bun 1.4.4，本机 CPU，同进程轮流运行。游戏侧改动只在本地副本里做，未提交到 Doomsday：潮汐改在 `inside` 回调里逐子步累计（`call: 'every'`），各次运行用 `from` 共用时钟，世界时间和自转角按回调给出的子步长度累加。预报（540 步，80 次去掉前 15 次取中位数）木星系 0.33 为 3.70 ms，换 0.34 包不改游戏为 3.77 ms，采用后 1.66 ms；土星系分别为 7.46、7.47、3.21 ms。12× 每帧推进木星系 0.407 → 0.162 ms，土星系 0.393 → 0.135 ms。这两个场景的轨迹和最终状态与 0.33 逐位相同。洛希掠过在 0.5×、1×、12× 下都在 2.454166667 h 瓦解。换 0.34 包不改游戏时，所有场景的轨迹和状态都与 0.33 逐位相同。
  - 其他场景采用后与“每次一个子步”的参考逐位相同，与 0.33 有 ulp 级差别，因为 0.33 把运行切开时累加 `elapsed`。地火遭遇的碎片自转角另有差别：游戏让碎片沿用父体在运行开始时的角度，运行变长后这个角度变了，与库无关。地月和太阳系预报因每个子步都调用回调，从 0.27 和 1.12 ms 变为 0.34 和 1.25 ms。这是本地副本的做法，它要靠每个子步的长度累加世界时间。

### 0.33.0

两条工作线在 `next` 上从 0.32.0 合并（投影与工具、Doomsday 模拟需求）。新选项默认关闭，不传时与 0.32.0 的输出一致。

- **视图与性能**：逐行逆投影扩展到卫星投影和所有 `defineInterruptedProjection` 分瓣布局，包括分瓣古德等积、博格斯、正弦和摩尔威德，也包括页面自定义的布局。结果与逐像素 `invert` 逐位相同，扫描输出逐字节一致。
  - 平移帧（448×280 与 672×378 栅格，无缓存）对比逐像素路径：卫星快 1.8–3.8 倍，分瓣古德快 3.8–5.8 倍，博格斯快 7.7–11.3 倍，正弦快 3.8–4.9 倍，摩尔威德快 5.8–8.8 倍（比 0.32 的逐行路径快 1.2–2.2 倍）。用 d3 原始投影自定义的布局逐像素调用 d3 原式，也快 2.1–3.3 倍。正射与 0.32 的差别在测量噪声内。数据来自 `tools/perf/view-rows-0330.ts`。
  - 分瓣地图的瓣间缝隙中，离两侧接缝都在 1 px 以上的像素必然被 `invertPoint` 拒绝，扫描直接跳过，不再逐个反算。
  - `ProjectionDefinition` 新增可选字段 `interrupted`（`InterruptedLayout`：原始投影、弧度瓣、是否伪圆柱、`RawRows`）。`/projections` 导出 `InterruptedLayout` 和 `RawRows` 类型。库内的正弦、摩尔威德、古德和博格斯原始投影带有逐行算术。博格斯改用库内的逐步复刻，与 d3 的 `geoBoggsRaw` 逐位相同。没有声明伪圆柱的布局只有逐行逆投影，没有扫描计划。
- **站点工具**：`./site` 导出 `settledScreenshot` 和 `SmokeSettle`，站点自己的检查或流程截图时可以沿用 `runSmoke` 的稳定等待。
- **工具**：新增 `check:guides` 脚本，用于在 `build:lib` 之后对照构建产物核对指南。`tools/release.ts` 的门禁在 `build:lib` 之后运行它。指南已与 0.33 的构建产物对齐：根入口、`/projections`、`/site` 的清单改为可再生；补上 0.32 漏掉的 `./physics/tide`、`./physics/radiative-cooling`、`./physics/shock-plume` 条目和索引链接；`./physics`、`./gpu`、动力学指南中 0.32 的陈旧清单已重新生成。
- **模拟**（Doomsday 采用 0.32 时提出的需求）：新选项默认关闭，不传时与 0.32 的结果和距离函数调用次数相同（羽流逐位相同），例外是下文的周期摘要。测试见 `tests/unit/sim-0330.spec.ts`。
  - `run({watch})` 的监视变便宜了。每个子步结束时，被监视的天体累计走过的路程。若一对天体上次测量时距阈值的余量仍大于两者此后走过的路程之和，由三角不等式可知它们不可能进入阈值，这一对就跳过不测。在子步结束时刻，结果是精确的：停步、`watched` 和距离函数的调用都与每步测量所有对相同，舍入由相对余量覆盖。数组在步进器内复用，开方只用于实际测量的对。
  - `watch.maxDistance`：所有阈值的上界。中心距进入上界之前，不为这一对调用距离函数。函数给出的值超过上界时抛 RangeError。
  - `watch.reuse`：把同一个监视对象传给下一次 `run`，且两次之间没有 `sync`、`set`、`add`、`remove` 或单独推进，就沿用已问过的阈值和测量状态。阈值只在质量或半径变化时重新询问，与一次运行内相同。逐子步运行的宿主因此只付一次建表和询问的开销。不要在两次运行之间修改这个对象。
  - `watch.passive`：`ids` 也监视被动体。
  - Doomsday 木星系和土星系星历的预报：540 步，交替调用 80 次，去掉前 15 次取中位数，Bun 1.4.4，本机 CPU。用监视全部“自由天体–更重天体”对代替逐子步推进：0.32 为 8.17 和 19.08 ms，0.33 为 7.57 和 17.72 ms，加 `maxDistance` 为 5.96 和 15.30 ms，加 `reuse`（游戏侧同时缓存监视对象）为 3.62 和 6.81 ms。游戏现行逐子步做法为 3.35 和 6.38 ms。所有变体的轨迹哈希相同。这两个场景里 Metis 和 Adrastea 一直在洛希极限内，游戏现行门槛始终逐子步推进，从不启用监视。
  - `CollisionRun.lastDt`：本次运行最后一个子步的长度，没有子步时为 0。`stopped: 'watch'` 时就是结束在阈值内的那个子步，宿主可以只给它记潮汐。
  - 周期摘要把 −0 当 0 处理，与 JSON 往返一致。含 −0 的存档读回后摘要相符，周期照常接续。
  - `shockPlume({fallback})`：羽流回落，需要重力。羽流质量按坑缘抛射物的累积幂律分布在发射速度上，M(>w) ∝ w^(−3μ)，μ 默认 0.55（Housen & Holsapple 2011，Icarus 211, 856）。最低速度默认为 0.1u，是设定值。各部分竖直弹道飞行，2w/g 后落地（Melosh 1989，第 6 章）。新增 `aloft`、`massAloftKg`、`aloftAt(t)`、`lifetimeS` = 2u/g 和 `halfLifeS`。光学厚度只计空中质量，落地物带走自身的比焓，2u/g 之后不再发光。开场撞击的寿命为 14.1 min。适用范围：平面重力、无阻力、无横向扩散，u²/2g 与天体半径相比较大时飞行时间偏短。
- **打包**：资料包工具进入安装包，新增 `./packs/stage-atlas`（`stageAtlasPacks`、`checkoutPacks`）、`./packs/bundle-notices`（`bundleNotices`）子路径和 `orbcraft-stage-atlas` 命令，均只在 Node 中使用。资料包本身仍不进包，用 `{packs}`、`--packs <目录>` 或 `ORBCRAFT_PACKS` 指定本地根目录。`bundleNotices` 中 Orbcraft 只在开头出现一次，从 `node_modules` 引入的安装包不再另列；同一库同一版本的多份拷贝合并为一条，版本或许可文本不同时报错。指南新增两个条目和索引链接。

### 0.32.0

三条工作线在 `next` 上从 0.31.0 合并（sim、gpu、view/tools），来源是 Doomsday 接入 0.31 时提出的库需求和上一轮的遗留项。新选项默认关闭，不传时与 0.31.0 的输出一致，例外见下文的 `align` 和 `cycle.state`。

- **模拟**：
  - `run(seconds, {watch: {pairs, ids, distance}})`：某个子步结束时被监视的一对天体进入距离阈值，就在该子步之后停下，`stopped: 'watch'`，`watched` 给出最深入阈值的那一对。`distance` 可以是函数（例如洛希距离），只在这对天体的质量或半径变化时重新计算。只检查子步结束时刻，监视不改变模拟。
  - `stepper.cycle` 附带 `state`，即活动天体的 64 位摘要（槽位顺序、id、标志、位置、速度、质量、半径，以及是否三维）。`sync(bodies, {cycle})` 和 `cycle` 选项只在摘要相符时接续周期，不符就忽略该周期，等于没传。编辑过或重排过的存档因此不会把旧周期交给新天体。没有 `state` 的 0.31 周期不做校验，照常接续。新增 `stepper.order()`，返回槽位顺序的 id。`cycle` 多了一个字段，对它做深比较的代码要改用部分匹配。
  - `align` 只在存在能动的被动–被动对时生效（至少两个活动被动体，且不全是固定体）。没有这样的对时慢冲量为零，子步与不传 `align` 相同。太阳系这类没有碎片的场景，预报与实际推进因此一致。
  - 新增 `shockPlume`、`plumeLight`、`SILICATE_PLUME`：根据撞击能量和速度计算冲击加热羽流的发光（Rankine–Hugoniot 比内能 v²/8、灰体辐射、凝结平台和液滴光学厚度），给出点光源的位置、半径和温度随时间的变化，可交给 `createPointLights`。份额、膨胀系数、凝结温度、汽化潜热和液滴半径是人为设定的默认值，适用范围和出处写在模块注释里。这是显示模型，不是流体动力学结果。
- **打包**：新增 `./physics/tide`、`./physics/radiative-cooling`、`./physics/shock-plume` 子路径，不加载物理内核和 WebAssembly 后端。
- **圆盘潮汐**：
  - `PlanetDisc.tide` 接受视图坐标的 `{direction, across?, elongation?, ratios?}`（`ViewTidalFigure`），坐标轴与 `fracture.direction` 相同，有 `lens` 时用镜头的相机轴；天体自转时长轴保持在视图方向上。`viewToBodyOnPlanetDisc`、`bodyTidalFigure`、`isViewTide` 公开同一换算。
  - 透镜圆盘的潮汐形体：GPU、Canvas 回退和点选共用 `tidalMatricesOnPlanetDisc`，透镜下细节足迹改按视图空间深度。不用新选项时 SwiftShader 下 9 个场景与 0.31 逐位一致。Canvas 回退按对象身份缓存潮汐矩阵，原地修改需换新对象。
- **视图与性能**：方位等距、方位等积、球极平面、心射和分瓣 Mollweide 新增逐行逆投影，与逐像素 `invert` 逐位相同，平移帧快 2.3–5.1 倍，正射不变。
- **界面**：`RelationGraph` 挂载后按 `.oc-relation-label` 的 CSS 字号和行高排版，新增 `labelFontSize`、`labelLineHeight`。
- **工具**：`runSmoke` 截图前等待渲染稳定（`settle`，可设为 `false`）；`check-guides --write` 在仍有其他问题时也写回可再生清单，指南已与构建产物一致。

### 0.31.0

两条工作线在 `next` 上从 0.30.0 合并（sim、view），来源是 Doomsday、Evo、ochre 和各站接入 0.30 时提出的需求。细节见 [sim-0310](sim-0310.md)、[view-0310](view-0310.md)。新选项默认关闭，不传时与 0.30.0 的输出一致。

- **模拟**：
  - 步进器新增 `run(seconds, {dt, maxSteps, limit, align, stopOnImpact})` 整段推进，300 块碎片 12× 从 2.0 ms 降到 1.19 ms。
  - `stepper.cycle` 可存进 JSON，`sync(bodies, {cycle})` 从周期中任一步接续，与连续运行逐位相同。
  - `disruption: {outcome: 'speed'}` 只按撞击速度给质量分布；新增 `largestRemnantFraction`。
  - 冷却模型支持 `secondsPerUnit`，默认用 `radiativeCooling`。
  - `radiativeCooling`、`thermalRadiance` 移入 `./physics`，`src/gpu` 原路径保留转出。
  - 新增平衡潮 `equilibriumTide`、`LOVE_H2`、`elasticLoveNumbers`。
  - `debris.fireballs()` 给出每个裂口的位置、面积和温度，可交给 `createPointLights`。
- **视图与性能**（输出逐字节一致）：
  - 设了 `precision()` 的投影也能用逐行逆投影；`createProjection` 自动登记（+175 B gzip），直接调用者平移快 2–4 倍。
  - 莫尔韦德逐行逆投影，ochre 平移快 3–5 倍、整幅快 3–8 倍。
- **界面**：`RelationGraph` 新增 `labelWrap: 'word'`、`fitNodes`、`labelMinWidth`。
- **点选**：潮汐圆盘的 `projectOnPlanetDisc`、`locateOnPlanetDisc` 按椭球计算，最大偏差从 69° 降到 4·10⁻⁵°。

### 0.30.0

四条工作线在 `next` 上从 0.29.0 合并（sim、render、terrain-perf、ui），来源是 Doomsday、Solar、ochre 和 stellaris 接入 0.29 时提出的需求。细节见 [sim-0300](sim-0300.md)、[render-0300](render-0300.md)、[terrain-perf-0300](terrain-perf-0300.md)、[ui-0300](ui-0300.md)。新选项默认关闭，不传时与 0.29.0 的输出一致。

- **新入口**：`./simulation/coastal-wave`（`coastalWave`），用格内陆架统计修正粗网格的海啸近岸振幅，结果与 Green 定律相符。
- **碰撞与模拟**：
  - `orbitalStepLimit({passiveIds})` 跳过被动对被动的接近对（301 体时从 0.40 ms 降到 0.015 ms）。
  - 被动引力可按 Hill 半径（`{hill}`）、用 Barnes–Hut 树（`{tree}`）或每 K 步计算一次（`{every}`，r-RESPA）。
  - 步进器的 `sync` 和 `set` 能跨帧同步宿主的修改，结果与重建步进器逐位相同。
  - `passiveMerge` 可以排除实体，也可以选择保留哪一方的身份。
  - `disruption.remnant` 让最大残块保留为实体；新增 `escapeSpeed`。
  - 碎片新增 `revealAt` 和沿冷却曲线衰减的 `cooling`。
- **画面**：
  - 圆盘和 Canvas 支持两端撕裂和潮汐形体。
  - 火球点光源照亮云层、大气外壳和行星环。
  - 本影内的天空计入日食遮挡。
  - 色调映射可以按对象分别设置。
  - 多次散射查找表移到主线程之外构建，最长帧间隔从 93 ms 降到 18 ms。
- **性能**（输出逐字节一致）：
  - 自带缓存、又没有传相机的调用方，也能用上逐行逆投影（`mapCameras` 会登记它生成的投影），ochre 的平移快约 4 倍。
  - 表面合成核改用 WASM SIMD，不支持时退回 TS。
  - 每次绘制生成专用的写色函数。
  - 原生构建可逐字节复现。
- **界面**：`RelationGraph` 新增 `minLabelPx`、`labelFit`（`radius` 或 `truncate`）、`labelLines`、`displayWidth`。
- **行为变化**：`tide.ts` 移到 `src/gpu`，原路径保留转出。

### 0.29.0

三条工作线在 `next` 上从 0.28.0 合并（sim、render、terrain-perf），来源是 Doomsday 和 Solar 接入 0.28 时提出的库需求。细节见 [sim-0290](sim-0290.md)、[render-0290](render-0290.md)、[terrain-perf-0290](terrain-perf-0290.md)。新选项不传时与 0.28.0 输出一致，下面「移除」一项除外。

- **新入口**：`./terrain/cell-bathymetry`（每格陆架占比、代表水深、坡度，`coastDistance`、`greenLawAmplitude`、`solitaryRunup`），`./data/cell-overlap`（格网面积重叠与面积加权均值）。
- **碰撞与模拟**：
  - `createCollisionStepper` 可续算，每步省一次全对引力；`passiveGravity: 'sources'`。
  - 库内平方距离步长筛选，结果与原写法逐位相同。
  - `passiveContact: 'merge'` 用扫掠检测并合碎片，超高速碎片不再穿过星球。
  - 破裂壳跟随轨道运动。
  - 撞击声音可按接触时刻排程（`impact(input, {when})`、`impactAt`），新增 `tear` 与 `fall`。
  - 水面平面按需发送，最多少传 1 MiB。
- **画面**：
  - 大气计入日食本影和半影。
  - 只压高光的肩部色调映射，暗部保持线性。
  - 弱场对数显示（`shake` 等）。
  - 撞击火球作为点光源。
  - 碎片按 Stefan–Boltzmann 规律冷却。
  - Three 的潮汐拉长形体。
  - 多次散射近似与臭氧层。
- **性能**（输出逐字节一致）：
  - 墨卡托和正射投影也逐行逆投影，平移帧最多快约 9 倍。
  - 中央经线两侧的镜像像素共用三角函数。
  - 表面合成在 WASM 内存里原地完成。
  - 性能基线已刷新，0.28.0 上 12 项哈希不符都已查明是预期变化。
- **移除**：弃用的 `createStellarisGeometry`、`StellarisGeometryRecipe`、`StellarisStellarRecipe`，请改用 `createLocalModel`、`LocalModelRecipe`、`StellarObjectRecipe`。

### 0.28.0

0.27.0 之后的 preview 系列（到 preview.13）与三条工作线（perf、render-realism、sim-realism）在 `next` 上合并。细节见 [perf-0280](perf-0280.md)、[render-realism-0280](render-realism-0280.md)、[sim-realism-0280](sim-realism-0280.md) 和各入口的专题文档。

- **新入口（40 个）**：
  - 古地球：`./paleo/atlas`、`./paleo/explorer`、`./paleo/navigation`、`./paleo/worker`，以及 `./terrain/epochs`、`./terrain/basins`、`./terrain/spill`、`./terrain/cell-window`、`./terrain/shade`。
  - 太阳系：`./solar/catalog`、`./solar/surface`、`./geodesy/earth-lighting`、`./geodesy/gravity`、`./gpu/eclipse-map`、`./gpu/planet-discs`、`./gpu/surface-tiles`。
  - 模拟：`./simulation/forces`、`./simulation/solvers`、`./simulation/collisions`、`./simulation/force-overlay`、`./simulation/orbitalTools`、`./simulation/orbitalPatterns`、`./simulation/impact-camera`、`./simulation/impact-rock`、`./simulation/impact-overlay`、`./simulation/impact-sound`、`./simulation/impact-motion`。
  - 数据与输出：`./data/source-link`、`./data/hydro-tiles`、`./data/image-window`、`./data/relief-window`、`./production/relief-svg`、`./production/orbit-svg`、`./production/planet-svg`、`./production/capture`。
  - 其他：`./agent`（无头四操作，含 JSONL、MCP 和 `orbcraft-agent`），`./core/random`、`./content/hexAssembly`、`./view/navigation`、`./editor/history`。
- **真实感**：
  - 地震波的震源强度按地震矩和撞击能量标定。
  - 新增可选的 `disruption`，按 Leinhardt & Stewart (2012) 判定碰撞是合并、擦身而过还是碎裂。
  - 浅水和地震波求解器有了守恒测试界。
  - Three 星球有了 Rayleigh/Mie 单次散射大气（`setAtmosphere`）和 GGX 海面高光（`setWaterMask`）。
  - 材质和行星环跟随宿主的色调映射；圆盘和 Canvas 路径的海面高光按 Cox–Munk 宽度绘制。
- **性能**（输出逐字节不变）：
  - 平移时的栅格帧逐行做逆投影，自然地球全图从 276 ms 降到 31 ms。
  - 影像窗口重采样快约 30%。
  - 内置 WASM 内核的冷启动解码从 16 ms 降到 0.4 ms。
  - 位掩码展开快约 2.7 倍。
- **行为变化**：
  - 撞击、地震、裂谷的 `shake` 现在是真实量级，远场每秒约毫米级，按线性 0–1 m/s 着色时几乎看不见，可改用对数映射。注入震源后会去掉全局平均位移。
  - Three 地表着色器多了一张调色板图集，纹理单元从 17 降到 14。
  - 宿主设置了 `renderer.toneMapping` 时，星球和行星环随之映射；不设置时与原来一致。
- 弃用别名 `createStellarisGeometry`、`StellarisGeometryRecipe`、`StellarisStellarRecipe` 保留到 0.29，因为 stellaris-atlas 仍在使用。

### 0.27.0

七条工作线在 `next` 上从 0.26.0 合并（perf、ui、styles、themes、content、ip、ip2），来源是「可变的预设风格和显示组件、前端样式：可公用的收进主库，某站（作品）特有的留给那个站」。细节见 [styles-0270](styles-0270.md)、[themes-0270](themes-0270.md)、[ui-0270](ui-0270.md)、[perf-0270](perf-0270.md)、[content-0270](content-0270.md)、[ip-0270](ip-0270.md)。库的 JavaScript 不导入任何样式表，不导入样式的站点得到与 0.26.0 相同的脚本；下面标「行为变化」和「移除」的几处除外。

- **样式 `./styles/*`**：`tokens.css`（`--oc-*` 令牌，明暗两套）、`base.css`（页面底色与字体、焦点环、`sr-only`、跳转链接、减弱动效、高对比、打印）、`components.css` 与 `ui.css`（库组件的默认外观）、`themes/*.css` 五个预设。全部在 `@layer oc.tokens, oc.base, oc.components` 中，站点自己的规则不用 `!important` 就能覆盖。
- **地图主题 `./themes`**：可序列化的 `MapTheme`，五个预设（parchment、darkTerrain、darkScientific、starChart、print），`themeFor`、`mergeTheme`、`themeFromCss`、`watchColorScheme`、`regionFill`、`labelStyle`、`drawScaleBar`；画家接受主题切片；曲线名平滑 `smooth`；地球经纬网标签 `disc`。
- **组件 `./react/ui`、`./react/shell`、`./react/map-ui`、`./react/graph`**：`Badge`、`StateMessage`、`Skeleton`；路由与外壳（`Link`、`navigate`、`usePath`、`useSearchParams`、`SiteShell`、`LanguageToggle`、`SearchBox`、`SearchHits`、`EntryCard`、`Chips`）；地图控件（`MapToolbar`、`ZoomControls`、`ProjectionSelect`、`LayerToggles`、`Legend`、`ScaleBar`、`FullscreenButton`、`MapCard`、`Drawer`）；`RelationGraph` 与 `radialLayout`。`NameCard` 的 `compact`、`hideTitle`、`subtitle`，`EventLedger` 的 `renderControls`，`NestingDiagram` 的 `bandShape` 可传函数。
- **相机链接**：`createCameraUrl({commit})`、`createMapCameraUrl`、`mapCameraFromQuery`、`withMapCameraQuery`、`useMapCameraUrl`；`fromLegacyView` 与 `toLegacyView` 带方位角，`updateLegacyView`。
- **测量**：`perf.interactions` 可按页面路径（支持 `*`）给出步骤，没有画布的页面不再报 `no visible canvas`。
- **内容与几何**：`seedPartition({ringStart: 'lowest-left'})` 给出与种子顺序无关的环起点；`./worlds` 新增 `outlineWorldPack` 与原创包 `two-seas`；`./three` 的 `createLocalModel`、`LocalModelRecipe`、`StellarObjectRecipe`。
- **行为变化**：
  - 组件的颜色、边框、内边距和外边距从内联样式改为 `oc-*` 类；不导入 `styles/components.css` 时组件只有布局。组件的 `style` 不再与内联默认值合并。`TimeAxis`、`NestingDiagram`、`DispersalLegend` 的颜色改为带原默认值的 CSS 变量。
  - 未传 `className` 时类名末尾不再带空格。
  - 被大圆边翻转的细小环按球面判断缠绕方向，填充小的一侧（以前填满全球）；其余环不变。
  - 主题下的区域名带主题的光晕；没有主题时不变。`CanvasStyle` 的 `ocean`、`grid`、`graticule` 变为可选。
  - `fromLegacyView` 读取 `bearing`；`toLegacyView` 在方位角不为 0 时写出 `bearing`。
  - `worldPacks` 不再含 `azeroth-study` 与 `warhammer-study`，第二项改为 `two-seas`。
- **移除**（作品自己的数据回到各自站点，原文件存档于库的 `.local/drafts-0270/`）：
  - 入口 `./worlds/stellaris` 与 `./worlds/fantasy`。
  - 托管包 `public/packs/{warcraft,warhammer,stellaris}`、`/stellaris.html` 演示、科技图谱及其采集脚本、`stellaris:local` 脚本。
  - `createStellarisGeometry`、`StellarisGeometryRecipe`、`StellarisStellarRecipe` 保留为弃用别名，0.28 移除；请改用 `createLocalModel`、`LocalModelRecipe`、`StellarObjectRecipe`。

### 0.26.0

三条工作线在 `next` 上从 0.25.0 合并（labels、view、site），来源是 28 个站升级 0.25.0 时报告的库需求和「仍没做」的项。细节见 [labels-0260](labels-0260.md)、[view-0260](view-0260.md)、[site-0260](site-0260.md)。新选项不传时与 0.25.0 行为相同，下面标「行为变化」的几处除外。

- **新入口 `./geodesy/obliquity`**：IAU 1976 与 IAU 2006 P03 的平黄赤交角常数和时间级数（带出处），`meanObliquity`、`equatorialToEcliptic`、`eclipticToEquatorial`，与 ERFA 检验值相差在 1e-14 rad 内。
- **标注**：`addAreaLabels` 让没有画笔对象的区域图层也能接 `createMapLabels`；`addCurvedLineLabels` 一步写出河流和山脉的曲线名；`svgLabel` 与 `svgCurvedLabel` 输出 SVG 属性；`labels.regions` 的 `idPrefix` 支持两个画家；经纬网标签的 `format` 与图缘标签 `rim`；`auditRegionCoverage` 审计区域填充（补色、接缝、极点）；`drawGlyphs` 与 `drawCurvedLabel` 支持描边；`mapLabelCandidates` 复现 `placeMapLabels` 的四个位置；`fillCloudClasses({keepOrder})`。
- **视图**：投影目录按 choice 导入时只带所列投影；手势接受任何 `Element`（含 SVG），新增 `attachPanZoomGestures`；`cameraQuery`（`formatCamera`、`parseCamera`、`createCameraUrl`）与 `mountCameraView({url})`、`useCameraUrl`；`mountCameraView` 的 `onCameraFrame`、`setCamera`、`home()`，`stateCameras` 的 `fit` 与 `interpolate`，`stateGestures`；`mountMapView` 的 `gestures`、`inertia`、`reducedMotion`、`insets`、`captureAfter`、`url`；`zoomLevels` 把缩放映射到下钻层级；choice 的 `zoomScale` 让 `matchZoom` 不必等模块加载。
- **站点工具**：端口选择避开不安全端口（`freePort`、`isUnsafePort`）；`SmokeRoute.steps` 分步操作与轮询断言；`measureLighthouse` 与 `orbcraft-site lighthouse`（站点自装 `lighthouse`）；`orbcraft-phone-perf --site` 读配置的 `perf` 块。
- **内容模型**：来源短名 `SourceRecord.short` 与 `sourceLabel`；历法 `yearFormat` 按语言给出年份词序；`fieldFacet`、`searchFacetsOfItems`、`facetOptions` 与 `FacetFilter` 接站点自定义字段；`EventLedger` 的 `kindFilter`；`Dating.confidence`。
- **行为变化**：
  - `projectionReady` 不再带出全部 79 个加载器，答案不变。
  - `mountMapView` 的 `onCameraChange` 在输入结束后给 `inputTime: undefined`，旧行为重复上一次输入时间。`mountCameraView` 的拾取距离每次点击重读。
  - 手势入口类型放宽为 `Element`，传 `HTMLElement` 的代码不用改。
  - `serveSite` 以端口 0 监听时可能多次取端口以避开不安全端口，显式端口不变。
  - 来源记录有 `short` 时，`formatSourcePointer`、`NameCard`、`EvidenceList` 显示短名，完整书名放在提示里；没有 `short` 的输出不变。
  - 使用 `rim` 时 `GraticuleLabelData.edges` 可能为 5；`MapLabelData` 多了可选的 `curve`。

### 0.25.0

五条工作线在 `next` 上从 0.24.0 合并（sitekit、nobudget、labels、view、content），来源是 28 个站升级 0.24.0 时提出的库需求，以及「不再设预算」的决定。细节见 [sitekit-0250](sitekit-0250.md)、[nobudget-0250](nobudget-0250.md)、[labels-0250](labels-0250.md)、[view-0250](view-0250.md)、[content-0250](content-0250.md)。新选项不传时与 0.24.0 行为相同，下面标「行为变化」的几处除外。

- **不再有预算**：库的测试和工具不再断言字节数或毫秒数，只打印测量值；结构性的摇树检查和数值误差容限保留。`measureFirstScreen`、`checkPerfBudgets`、`measureSite` 超出预算只警告，默认首屏预算取消。
- **站点工具**：`runSmoke({baseline})` 截图基线比对；`orbcraft-phone-perf` 的站点自定义阶段、步骤 `until`、`--compress`；`orbcraft-site precompress --dir` 不需要 site.config。
- **标注**：`createMapLabels` 一次排版区域名、点标签和经纬线标签；`labelMarkers` 让标记成为避让对象；`curvedLineLabelCandidates` 沿经纬线弯曲排字；`fillCloudClasses`；`groupMapPoints` 分组带 `members` 并提供 `cloudClusters`；二进制点目录编解码；Worker 的 `coordinateTransfer`；`RegionRasterLayer.outlines`；`renderElevationPaletteSliced` 与晕渲调色；`estimateTextWidth`。
- **视图与投影**：
  - 新入口 `./projections/catalog`：79 个投影的选择表，带中英名称、分组和按需加载。
  - 分瓣投影的裁剪起点离开极点：Peirce、Berghaus、Gringorten 和断裂投影的区域填充不再填成补集，绘制约快 3 到 4 倍。
  - 星形投影登记 frame，`gridReading` 读出边界；`defineInterruptedProjection` 新增 `reading`。
  - 手势 `captureAfter`；`projectionCameras`；`CameraView` 的 `controlled` 与 `cameraTransition`；平面相机 `clipMargin`；斜视、等距呈现 `presentedPlaneCameras`；控制器 `insets` 与 `centreOn`；`UNBOUNDED_PLANE`；`wheelZoom({step})`；`matchZoom` 内置四个投影的比例。
- **内容模型**：
  - locator 可直接写字符串（kind `note`，`citationLocator()`）；`NameCard` 显示出处。
  - `CLAIM_NATURE_LABELS` 与 `relabel.claimNatures`。
  - `TimeAxis` 的 `fixed`、`ticks`、`stackMarkers`，`windowOfYears`、`calendarTicks`；`Datings` 的 `showMain` 和冲突标记。
  - `NestingDiagram layout="section"` 与穹顶、碗形条带。
  - `fromJson<T>` 和 `JsonShapeError`；`compareFrameConversion`；`local-plane` 链接可用 `unitsPerDegree`；历法 `grouping: false`。
- **行为变化**：
  - 站点预算超出只警告，`overBudget: 'error'` 恢复失败；默认首屏预算取消，`budget: FIRST_SCREEN_BUDGET` 恢复。
  - 手势延后捕获，`captureAfter: 0` 恢复。`registerExtendedProjections()` 后的 frame 从 40 个变为 43 个。
  - names-only 更严，`allow: ['events','trees','sentences','attribute-objects']` 恢复 0.24 的结果。
  - `NameCard` 有 `cites` 时显示出处（`showCites={false}`）；`Datings` 标记冲突（`markClash={false}`）；`ClaimBadge` 英文标签首字母大写（`relabel.claimNatures` 改写）。
  - locator 类型变宽，直接读 `.kind` 的代码改用 `citationLocator()`；`LOCATOR_KINDS` 多了 `note`。
  - `LabelCost` 多一个参数 `markers`；`groupMapPoints` 的分组带 `members`。
  - 带 `baseline` 的 `runSmoke` 截图时停止动画、隐藏光标；带 `until` 的步骤计时包含等待。
  - `orbcraft-phone-perf` 的 `precompressedCopy` 已删除，改用 `./bundler` 的 `findPrecompressed`。

### 0.24.0

四条工作线在 `next` 上从 0.23.0 合并（site、content、geo、physics），来源是 28 个站升级 0.23.0 时提出的库需求，以及从《离轴》Demo 提炼的物理模拟。细节见 [site-0240](site-0240.md)、[content-0240](content-0240.md)、[geo-0240](geo-0240.md)、[physics-0240](physics-0240.md)。新选项不传时与 0.23.0 行为相同，下面标「行为变化」的几处除外。

- **新入口 `./physics`**：质量属性、推力合成、刚体积分、单轴铰链、连接图与分体（质量和动量守恒）、结构载荷与永久形变、疲劳、热、能源分配，以及球、盒、平面碰撞。材料和稳定场是作者设定，通过注册表扩展；空气动力学标为示意。Rust/WASM 内核和 TS 回退共用一份契约，`physicsCapabilities.notSupported` 列出未支持的能力（连续碰撞检测、网格碰撞体、梁单元等）。
- **新入口 `./data/bytes/standalone`**：单文件、无 import 的压缩数据加载器，适合不经构建的静态页。
- **站点工具**：`serveStatic` 等可按指定质量即时压缩（`compress`）；`median` 增加 `even` 选项，并新增 `requireMedian`；`runSmoke` 支持静态服务和站点自己的检查，内置 `SMOKE_CHECKS`；`routePreload` 可匹配 `public/` 下的数据；`attachZoomGestures` 可把缩放手势挂在任意元素上。
- **内容模型**：
  - 按环序列比较的相等判断 `sameRegionLayers`。另补记 0.20.0 的变化：`ringStarts` 默认 false 后，环的起点可能改变，`ringStarts: true` 复现旧字节。
  - `localized` 接受只有部分语言的文本。
  - 新增 `NAME_VERIFICATION_LABELS`，`ContentProfile.relabel` 可按站点改写标签措辞。
  - `placeDescribed` 支持 `where` 简写和 `roundAnchors: false`；`PlaceRef.sections` 让一条线的各段带不同的放置依据。
  - `nudgeOffsets` 和区域画家的 `labelCandidates` 让区域名与点标签在同一次排版中完成。
- **球面与地形**：
  - `greatCircleInterpolator(a, b, via)` 处理对跖端点。另补记 0.23.0 的变化：不传 `via` 时，对跖端点返回 NaN。
  - `skyLongitude` 和 `fromUnitVectorTo(v, 'positive')` 处理天球经度。
  - `polarCap`，以及 `windForSphere(g, {polar})`。
  - `pointInsideBy` 与 `sphereInsideBy` 判断点在多边形内并且离边界足够远。
  - `hillshadeGrid` 与 `shadeElevationGrid` 按行星半径计算整网格晕渲，有独立的 WASM 内核；`./terrain` 公开导出 `hillshadeShade`。
  - `cylindricalChart` 处理标准纬线图表的换算。
- **行为变化**：
  - 本地服务器只在确实发送压缩副本时才声明 `Content-Encoding`，`encoding: 'declared'` 恢复旧行为。
  - `routePreload` 找不到数据路径时在构建时警告，`checkData: false` 关闭。
  - `NameList` 默认显示核对状态，`showVerification={false}` 关闭。
  - `detailPixels` 在缺测邻点处改用单侧差分，并遵守 `slope: 'east-west'`。
  - `splitAtAntimeridian` 对已经切好的多边形原样返回。
  - `./native` 的 `nativeKernels` 新增 hillshade 和 physics 两行，依赖固定长度的代码请改为按 `crate` 过滤。

### 0.23.0

八条工作线在 `next` 上从 0.22.0 合并（sphere、planar、raster、runtime、interact、production、gpu、cuda）。同一概念的多份实现各合并为一份，`bun run check` 中的 `check-definitions`、`check-duplicates` 与 `lint/planar` 拒绝新的副本。细节见 [sphere-0230](sphere-0230.md)、[planar-0230](planar-0230.md)、[raster-0230](raster-0230.md)、[runtime-0230](runtime-0230.md)、[interact-0230](interact-0230.md)、[production-0230](production-0230.md)、[gpu-0230](gpu-0230.md)、[cuda-0230](cuda-0230.md)。

- **新入口**：`./geometry/planar`（环面积、奇偶点测试、外框、环组装）、`./geometry/simplify`（Douglas–Peucker 掩码与权重，不改动输入）、`./native`（`hasWasm` 与内核能力表）、`./terrain/value-noise`（示意性的值噪声地形生成器，登记在地形生成器注册表中），以及资产套件 `./production`、`./production/node`、`./production/worker`、`./production/formats`、`./production/light`、`./production/gpu`、`./production/webgpu`、`./production/webcodecs`、`./production/wgpu`、`./production/cuda`。新命令 `orbcraft-produce`。
- **行为变化：经度与大圆**。`wrapLongitude(value, seam)` 在主入口和 `./geodesy` 中含义一致。大圆插值改用 atan2，短弧和近对跖点不再退化。绕极多边形统一由 `windPolygonForD3` 定向，编辑器校验和区域标注不再取错一侧。
- **行为变化：栅格与配色**。Canvas 晕渲同时使用两个方向的坡度，`slope: 'east-west'` 恢复旧效果。`detailPixels` 需要 `radiusM`，地球为 6378137。Three 球体地形默认色改为与 Canvas 相同的 `relief`。色带集中在 `registerElevationPalette` 注册表，Rust、TS 与 GLSL 共用。
- **行为变化：数据与运行时**。`isGzip` 要求至少 18 字节并以 `1f 8b 08` 开头。`readShapefile` 丢弃面积为零的环。`localized` 依次回退到请求语言、英文、第一段非空文本。连按 `+`、`−` 和 Home 只结算一次缩放。
- **行为变化：GPU**。渲染器默认 `preserveDrawingBuffer: false`，需要事后截图时传 `true`。浏览器转台视频改用 WebCodecs 离线编码（1080p 8 秒由 8.0 秒降到约 1.1 秒），WebGPU 后端用 `mapAsync` 读回。
- **资产套件**：插件注册表新增 12 种输出。可选 CUDA 后端（Node/Bun）负责地形生成、着色与 NVENC 编码。addon 不进 npm 包，由 `bun run build:cuda` 构建或用 `ORBCRAFT_CUDA_ADDON` 指定；`probeCuda()` 报告不可用时回退到 CPU 路径。原生 wgpu 命令行导出可在 GPU 上生成 yuv420p。

### 0.22.0

- `painter.labelAnchors(id, regionLabelAnchors)` 按需解码单个区域，与点选共用源几何。按生成函数缓存，返回的锚点只读。使用自定义策略时复用同一个函数，策略变化时换新函数。
- `./overlays/cloud` 提供 `createPointCloud`。每帧调用 `update` 投影并剔除视野外点。按源索引读取 `screen`，隐藏点写为 NaN。不同样式用 `paint` 保序绘制，同色不透明点用 `fill` 合并路径。`pick` 按屏幕距离选择可见点。
- `./content/hex` 提供 `hexLattice` 与 `hexPartition`。q 表示平顶列偏移，r 表示尖顶行偏移，odd 或 even 指定偏移的奇偶。size 是外接圆半径，坐标和距离使用调用方的平面单位与格数。多源扩张遇到等距格按种子顺序决定归属，结果是推算分区。

### 0.21.0

- 修复直接在浏览器加载 `simulation.js` 的回归。水文计算单独导入环归属算法，不再间接加载三角剖分依赖。原有 `./content/union` 导出保持不变。
- 无裁剪框的圆锥投影保留完整边界描边，避免高倍缩放时的抗锯齿差异。区域填充仍按视野筛选。
- `orbcraft-site size` 同时报告首屏和整个输出目录的体积。后者包含压缩副本，不计入首屏预算。**配置变化**：`firstScreen.include` 中任何未命中的项都会报错。HTML 模式可用 `include: ['MapPage']` 匹配 `MapPage-XXXXXXXX.js`，自定义文件名请用正则。manifest 模式继续按键、名称、源路径或文件匹配。
- `./view` 新增 `createDrawMarker()`。在视图初始化时创建回调，首帧数据就绪后调用。每个视图只记一次 `map-drawn`。多个视图共享首次标记时用 `createDrawMarker('map-drawn', 'page')`。
- `./data/bytes` 的 `fetchBytes` 可设置 `maximumBytes` 和 `maximumEncodedBytes`。前者限制解码结果，后者限制浏览器交给应用的响应体，默认沿用前者。不传时保持原行为。内置 gzip 在解压时检查上限，第三方解码器需要自行限制中间分配。

### 0.20.0

四条工作线在 `next` 上从 0.19.0 合并（topology、view、model、tooling）。新选项、新字段不传时与 0.19.0 行为相同，下面标「行为变化」「修复」的几处除外。细节见 [topology-0200](topology-0200.md)、[view-0200](view-0200.md)、[model-0200](model-0200.md)、[tooling-0200](tooling-0200.md)。

- **行为变化：`buildRegionTopology` / `encodeRegionLayers` 的 `ringStarts` 默认 false**（#161）：分弧与环起点无关，输出普遍变小（lovecraft −12.3 KB），格式不变、旧文件照常解码；解码出的环起点可能不同，要逐点比对源数据的传 `ringStarts: true`。
- **修复**：`seedPartition` 固定块只占所属掩膜实际拥有的地面（#166）；水文流域洞归属改用 `nestRings`（#181）。
- **拓扑**：`roundingGuardWith` 的 `parents`（跨层解析父引用）与 `baseline`（#155）；`splitAtAntimeridian` 的 `poleSnap`（#172）；`topologyBounds`（#165）；`EncodingCheckError` / `isEncodingCheckError`（#175）；`transformRegionLayer` 的 `maxSegment` 可省略（#164）；seeds 等类型可从 `/content` 导入（#180，antimeridian 的选项类型名为 `AntimeridianSplitOptions`）。
- **视图**：`viewExtent`（`./view`，#178）、`viewGraticule`（`./guides`）；`graticuleLabelRequests` 只看视图附近、在画布边缘出候选、2° 网格约快 5–10 倍（#162 #170）；`labelProjector` / `regionLabelCandidates` 的 `offCanvas`。`graticuleLabelRequests` gzip +2.1 kB；`stride: 1, within: false, offCanvas: false` 与 0.19.0 逐位相同。
- **内容模型**：`WorldFrame.metric: false` 只有方位的坐标系与 `toward` 描述（#158）；`RelativeTime.openFar`（#159）；`Placement.precision`（#173，可扩展等级，半径为示意值）；`citesFacet` / `sourceFacet` / `precisionFacet`；`yearSlots`；`TimeText` 显示相对时间；`splitEvidence({sources: 'shared'})`。
- **工具**：`orbcraft-phone-perf --dist/--site` 服务预压缩构建（#157）；新入口 **`./perf/steps`** 与 `measurePages({interactions})`（#163）；各 CLI 一致的 `--help`（#176）；`gzipFallback`、上传体积 `orbcraft-site upload`、`storeCompressed` 打包插件与新入口 **`./data/bytes`**（`fetchBytes`，#169 #177）。
- **未做**（见各线文档）：标签软障碍、画笔区域标注锚点、聚合点成员、相机 insets、滚轮每格步长、平面多呈现、触摸步骤。

### 0.19.0

五条工作线在 `next` 上从 0.18.0 合并（model、interact、labels、sitekit、geometry）。新选项、新字段不传时与 0.18.0 行为相同，下面标「修复」「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.19.0」，细节见 [model-0190](model-0190.md)、[interact-0190](interact-0190.md)、[labels-0190](labels-0190.md)、[sitekit-0190](sitekit-0190.md)、[geometry-0190](geometry-0190.md)，体积见[入口体积](entry-sizes.md)（对照 0.18.0 tarball）。

- **正确性修复（#130）：洞按包含关系归属**。`dissolveRegions`、`unionRegions`、`unionRegionGroups`（经 `dissolveTopologyLayer`）把洞挂到「比洞大且包含它的最小外环」，任意层数（陆、湖、岛、池……），平面与经纬度皆然；以前岛在湖中、湖在陆上时洞会挂到岛上（d3 把岛外整个球面填满）。`seedPartition`、`splitAtAntimeridian` 加同样的大小约束；新增 `nestRings`（`./content/union`）按包含关系整理任意来源的环。
- **行为变化：`mountCameraView` 传了 `onPick` / `onHover` 时总会补一个 `tapPick`**（#117），列了 `gestures` 也补（排在 `doubleTapZoom` 之后）；列表里已有 `tapPick` 又传 `onPick` 时，开发期警告（一次点按会回答两次）。
- **行为变化：`rotatingCameras` 的 `fit` 保持当前朝向**，按旋转后的轮廓适配；要转回正北传 `bearing: 0`。
- **行为变化：`graticuleLabelRequests` 默认 `convergence: 1`、`limb: 15`**：经线汇聚处与球面边缘附近的候选位被拒，候选位变少；**要 0.17/0.18 的行为设 `convergence: false, limb: false`**。新选项 `edges: 'split'` 或按种类列边。
- **行为变化：`nestedLayout` 的 `padding` / `header` 比例不合理时抛 `RangeError`**（提示改用 `{abs: n}`）；合理的值布局不变。
- **内容模型**：新入口 **`./content/placing`**（`placeDescribed`：按文字描述——区域中心、十分位、某地某方位多远、两地之间、叠放、明示——定点，`Placement.note` 写出中英文推定说明，描述器可插拔）、**`./content/evidence-chunks`**（证据按桶切块，清单含 SHA-256，加载器每块只取一次）；实体与名称的 `cites`（#131 #139）、线/面地点 `PlaceRef.geometry`（#141）、`placeGroups`（#137）、`placementDescription`（#129）、`relativeOlder` / `relativeYounger` 两端相对时间（#153）、`sectionLayout`（#115）。
- **拾取与相机**：`pickAll`、`mapPicker`，混合拾取器（#114）；无画布的 `shapePicker` / `areaPicker` 与浏览器命中测试的 `domPicker`（#126）；新入口 **`./react/camera`**（`useCameraView`、`CameraView`，#127）；`wheelZoom({inertia})` 滚轮惯性（默认关）。
- **标签**：`createLabelLayoutCache`（手势中增量布局，静止时与 `layoutLabels` 一致）与 `graticuleProjectionCache`（#122 #148）；`withFallbacks` / `shrinkOrShift`（#118）；`edges: 'split'`（#145）；`visibleRegionLabelCandidates`（按可见部分放区域名，#152）；d3 投影可直接作 `LabelProjection`（#116 #136）。`layoutLabels` 本身逐字节不变。
- **站点工具**：smoke 等首帧再查画布（#120）、截图时机（#146）、`mapInteraction`（#128）；`check` 识别构建输入（#124）、未预压缩的构建（`precompressState`，#143）、构建产物上的 names-only（`namesOnly`，#138）、`deploy: false`（#147）；`./perf` 记录崩溃页样本（#121）、还原被 MSYS 改写的路径（#134）；`./bundler` 的 `routePreload`（#132）。
- **几何**：`seedPartition` 的 `cells` 与新入口 **`./content/seed-distance`**（任意距离下的种子单元：加权、扭曲、屏障，#150）；种子属性带入区域（#142）；`polar` 可为 `'north'` / `'south'` / 函数（#125）；新入口 **`./raster/regions`**（`serveRegionRaster`，Worker 中整图绘制与拾取区域图层，#154）；`FrameLink` 新增 `cylindrical`（#149）。
- **体积**（gzip，括号内为压缩前 min，不用新选项也付）：`mountCameraView` +243 B（+541）、`rotatingCameras` +404（+849）、`wheelZoom` +174（+321）、`outlineContentPack` +383（+893）、`modelProfile` +767（+2,533）、`NestingDiagram` +320（+723）、`graticuleLabelRequests` +913（+2,001）、`seedPartition` +353（+752）、`frameConverter` +480（+1,658，cylindrical 链接种类是数据，摇不掉）；`./labels` 整体 7.7 → 14.3 kB；`./site` +4,594、`./bundler` +918（只在 Node）。新入口：`./react/camera` 5.0 kB、`./content/placing` 5.7、`./content/evidence-chunks` 2.1、`./content/seed-distance` 2.1、`./raster/regions` 29.4（Worker 模块）。
- **已知局限**：不做俯仰（理由见 interact-0190）；增量标签缓存只识别纯平移（旋转、缩放退回全量）；`distanceCells` 比普通 Voronoi 贵约 32 倍，只在需要距离钩子时用；水文流域的洞归属与 #130 同病，未修；搜索不索引 `cites`。

### 0.18.0

五条工作线在 `next` 上从 0.17.0 合并（bodies、ui、edit、render、proj）。新选项、新字段不传时与 0.17.0 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.18.0」，细节见 [bodies-0180](bodies-0180.md)、[ui-0180](ui-0180.md)、[edit-0180](edit-0180.md)、[render-0180](render-0180.md)、[proj-0180](proj-0180.md)，体积见[入口体积](entry-sizes.md)（对照 0.17.0 tarball）。

- **行为变化：画家自己读绕极环**。`drawRegions`、`warmRegionPaths`、`createRegionPainter`、`featurePaths`、`woundForSphere` 新选项 `polar`，**默认 `'nearer'`**：未切分的绕极环按较近极冠画，两条绕极环之间为赤道带，与 0.17.0 的 `ringWinding` / `rewindForD3` / `windForSphere` 读法一致（geometry-0170 的 96 个极区多边形，错 57 → 0）。**要 0.17.0 的读法传 `polar: false`**；大于半球的极冠用 `polar: 'd3'`（按环的走向，右侧为内）。不绕极的环与已在反子午线切开的图层画法不变。体积（gzip，不用也付）：`woundForSphere` +372 B、`featurePaths` +397、`drawRegions` +615、`createRegionPainter` +801（其中约 +160 为下面断裂投影的筛选分支，单线测得 +457 / +626）。
- **行为变化：球面 `seedPartition` 不再有 89° 限制**：伸出心射方格的单元改在球面上用大圆再切，种子都在一侧的掩膜、只有一两个种子的掩膜、月牙形都能分区（0.17.0 抛 `RangeError`）；放得下的单元逐位不变。`seedPartition` +699 B gzip，只用平面的也付。
- **行为变化：`sphereSurface` 跨引擎逐字节一致**：三角函数改用只含精确取整运算的可移植实现，Bun 与 Node 重放同一 recipe 字节相同（SHA-256 一致）；与 0.17.0 的点相差不超过 9.7e-13°。400 区球面细化 24 → 36 ms，`sphereSurface` +622 B gzip。
- **`./labels`**：`LabelRequest.parts`（一个候选占多个框）与 `gap`；曲线标签 `curvedLabelCandidates`、`glyphAdvances`、`drawGlyphs`；`graticuleLabelRequests` 的 `seamLabels: 'both'`（接缝两侧各一）与 `minSpacingPx`（#16）。区域画家新钩子 `labelLayout`，区域标签与点标签共用一个碰撞集（`layoutLabels` 即此形状）。`./raster` 的 Worker `draw` 可返回 `{hits, labels}`，页面得到 `RasterFrame.labels`。`layoutLabels` +282、`graticuleLabelRequests` +287 B gzip。
- **编辑**：`editorGesture`（编辑器作为 `./view/interact` 的手势，按住要素不平移）；拓扑保持编辑（共享顶点移动/插入/删除、`splitRegion`、`joinRegions` 及其工具，新命令 `replace-features`）；可插拔工具；每步检查 `check` / `checkPolicy`，新入口 **`./editor/check`**（`topologyCheck`、`repairFeatures`，经 `./content` 检查拓扑）；吸附索引 `createSnapIndex`（结果与不用索引相同）。**行为变化**：`checkPolicy: 'reject'` 拒绝的步骤 `execute` 返回 false。`VectorEditor` +2.1 kB gzip（吸附索引与新成员，不用也付）。
- **相机**：`Camera.bearing?`（类型）、`rotatingCameras` 旋转任何相机模型、`rotateGesture`（双指扭转、修饰键拖动、Shift+方向键）、捏合缩放惯性（`InertiaOptions.zoom`，默认开）。无 bearing 的相机与原模型逐字节相同。
- **投影**：断裂投影成为普通投影（`interrupted-homolosine`、`interrupted-mollweide`、`interrupted-boggs`、`interrupted-sinusoidal` 四张断裂图，`berghaus`、`peirce-quincuncial`、`gringorten-quincuncial` 三张星形图），`defineInterruptedProjection({lobes})` 以 d3 的数据形式自定义分瓣；共新增 29 个投影（`/projections` 共 74 个，各有 `./projections/<id>` 入口）、23 个伪圆柱 frame（#9，视图筛选能认出），新增 7 个 GPU 逆投影着色器（共 17 个）。体积：`/projections` 整体 10.7 → 22.2 kB gzip，`projectionNames` 1,724 → 2,522 B，`viewGeometry` +161 B，`/gpu` +783 B。`./bundler` 的 `copySharedChunks` 现在也重命名含 `$` 的 Rolldown 占位符。
- **天体**：`/guides` 新增 `subsolarPoint`、`starDirection`、`solarDeclination`（#18）；新入口 **`./geodesy/bodies`**：NAIF pck00011 的 38 个天体半径（米），`bodyShape` 对预设与自定义天体一视同仁，科学数据与自定义数据分开。Eris、Haumea、Makemake 在该内核中无形状，未给出。
- **UI**：新入口 **`./react/model`** 七个组件（`PlacementBadge`/`PlacementLegend`、`LocatorCite`、`VerificationMark`、`NameCard`、`TimeText`、`EraList`、`NestingDiagram`），各自单独导出，可访问；新入口 **`./content/search-facets`**（定位依据、核对状态、引文类型等作为搜索旁的分面，不进全文索引），`searchContent` / `createScanSearch` 新选项 `where`；`routeVercel` 支持 `cleanUrls`、`trailingSlash` 与目录索引；`orbcraft-site size`（首屏预算）与 `orbcraft-site perf`（页面测量，**不是 Lighthouse：无评分、无 CLS**）。
- **已知局限**：无俯仰；滚轮本身无惯性；带 bearing 时 `fit` 按北朝上；旋转后的等积地球等视图不筛选；多面体/蝴蝶图、Cassini、双点等距未做；星形图不参与筛选（整图绘制）；画笔拾取与标签点对极冠仍按平面图形；`joinRegions` 遇两段共享边界拒绝。

### 0.17.0

五条工作线在 `next` 上从 0.16.0 合并（labels、sitekit、interact、model、geometry），把各设定站点各写一遍的需求收成通用、可组合的库能力。新选项、新字段不传时与 0.16.0 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.17.0」，细节见 [labels-0170](labels-0170.md)、[sitekit-0170](sitekit-0170.md)、[interact-0170](interact-0170.md)、[model-0170](model-0170.md)、[geometry-0170](geometry-0170.md)。

- **行为变化：`ringWinding` 遇绕极环不再抛错**（#111），按较近极冠处理（向东走时绕北极冠为逆时针、绕南极冠为顺时针）；**`rewindForD3` 正确处理极冠与赤道带**（两条绕极环之间）。零面积环、绕两圈的环仍抛错。`ringWinding` +186 B gzip，`rewindForD3` +315。
- **`splitAtAntimeridian` / `splitLayerAtAntimeridian` 新选项 `caps: 'd3'`**（#108、#111）：单独的绕极环按 d3 的读法取右侧极冠，大于半球的极区不再变成补集；默认不变。画家（`createRegionPainter`、`drawRegions`、`featurePaths`）在先切开的图层上填极冠与赤道带正确，但不会自己切。
- **`/geodesy` 新函数 `windForSphere`**（#103）：不论环的方向，按经纬平面上的图形为 d3 重绕多边形（极冠、赤道带同上），无需改动的对象原样返回，输入不被修改。`sphereArea`、`sphereCentroid` 保持 d3 读法与字节不变，量面积用 `sphereArea(windForSphere(g), radius)`。
- **`seedPartition` 掩膜**（#106、#112、#83）：`geometry` 可为可相互重叠的多边形，或按顺序执行的 `{add}` / `{subtract}` 步骤；球面上省略 `geometry` 的掩膜即整球（前面掩膜剩下的部分）；固定块带 `kind`。不用时输出与 0.16.0 逐位相同；`seedPartition` +326 B gzip。**局限（未变）**：球面上单元离种子达 89° 时拒绝（`RangeError`），种子都在地球一侧的掩膜可能碰到。
- **精化的 `surface` 与新入口 `/content/sphere-surface`**（#111）：沿大圆细分、在球面上位移；recipe 记下曲面名，`createEdgeRefiner` 拒绝没给对应曲面的 recipe。**`sphereSurface` 用三角函数，同一引擎可复现，跨引擎末位可能不同**（默认的平面只用精确取整运算）。`refineRegionLayer` +66 B gzip（`surface` 钩子）。
- **编码的 `verify` 钩子与 `/content/repair` 的 `roundingGuard`**（#110）：给 `digits` 时编码交给 `verify` 检查；`roundingGuard` 解码后逐层逐细节级检查拓扑，有问题就对每个源图层 `repairRegionLayer(layer, {digits})`、重新排序编码再查一次，仍有问题抛 `RangeError`。**修复会改变几何与面积**（300 个粗糙区域取 2 位小数时总面积变化约 1e-4，1 位 1e-14、3 位 5e-6），无问题时字节与普通编码相同。`encodeRegionLayers` +72 B gzip；`./content/repair` 整体 +4,809（`roundingGuard`），单独导入 `repairRegionLayer` 不变。
- **新入口 `/content/levels`**（#104）：每个细节级一个文件加清单（`orbcraft.detail-set/v1`），区域编码器保证每级都是有效分区（最细一级与 `encodeRegionLayers` 逐字节相同），记录编码器逐线简化；加载器按缩放选级、先显示粗级，不带解码器。
- **行为变化：内容模型新字段的校验须把 `modelProfile` 组合进 registry**（#101、#102、#106、#108、#109、#111、#112）。新字段（`placement` 定位依据、`ClaimLink.locator` 引文位置、`ContentPack.textPolicy` 仅名称包、`NameRecord.verification`、`AgeInterval.relative` 相对年代、`ordinal` 纪元日历、`WorldFrame.shape: 'schematic'`、`ContentEntity.realm`、`PlaceRef.level`）是 `/content` 的类型；检查、解析与格式化在新入口 **`/content/model`**，经 `defineWorld({profiles: [coreProfile, modelProfile, …]})` 或 registry 接入，审计规则为 `modelRules`。不组合时按旧规则校验，**唯独包声明了 `textPolicy` 却没组合 `modelProfile` 时报错（故意：声明的政策不能不经检查放行）**。不用新字段时 `/content` 各函数输出与 0.16.0 逐字节相同。体积：`parseContentPack` +96 B gzip，`auditContentPack` +324，`outlineContentPack` +165，`TimeAxis` +77；`/content/frames` 新增 `nestingTree`、`frameTree`、`nestedLayout`（整体 +786）。
- **新入口 `/labels`**（#76、#87、#108、#110、#112、#113）：区域、点、线与经纬网标注共用一个布局引擎，按种类与优先级排序，候选位置、代价、碰撞索引与排序都可替换；被 d3 投影裁掉的位置不放标注，经纬网与区域标注默认不上背面半球。旧标注函数逐字节不变。**局限**：`graticuleLabelRequests` 在平面图接缝处不为同一经线做两侧标注；线标注为直立框。
- **新入口 `/view/interact`**（#107）：任意相机模型（`mapCameras(kind)` 球面地图、`planeCameras` 平面、站点自定义）上的相机控制器：跳转、平移、锚定缩放、可打断的缓动过渡、`fit`、平移惯性、`prefers-reduced-motion`；手势是列表里的对象（`defaultGestures()` 即 `mountMapView` 的拖、捏、滚轮、键盘），`mountCameraView` 组合视口、控制器与手势。**`mountMapView` 字节不变。** `planeCameras` +158 B gzip（`fit`）。**局限**：无旋转/倾斜手势，缩放无惯性。
- **新入口 `/overlays/pick`（`/overlays` 也导出）**（#108、#112）：以投影输出的 CSS 像素拾取点、线、已画路径与区域画家，`pickFirst` 按优先级、`pickNearest` 取最近；`pickLine` 不用 canvas。`/raster` 的 Worker 用同一 `hitPath` 拾取线（`serveMapRaster` +91 B gzip），面的结果不变。`./overlays` 整体 +1,356（`export *` 带上新拾取导出）。
- **`borderClasses`**（#109）：区域画家按边界类别分别描边，`borderKinds` 按两侧种类命名；分类代码是独立导出，`createRegionPainter` 不用类别也 +208 B gzip。
- **新入口 `/site` 与命令 `orbcraft-site`**（#105、#110，仅 Node）：由 `site.config.mjs` 生成 vercel.json，按 Vercel 规则路由（`routeVercel`）并对照构建产物检查；检查 .vercelignore 与授权记录；按路由的扩展名预压缩；按自己的 vercel.json 本地服务；用站点自己的 Playwright 做冒烟测试（经 `./perf` 启停浏览器）；检查器与内容守卫可扩展。`routeVercel` 不模拟 `cleanUrls`、`trailingSlash` 与旧 `routes`。
- **`/bundler`**（#105）：`precompressAssets` 新选项 `extensions`（与 `vercelBrotliRoutes` 同一列表，与 `include` 同给时抛错），新导出 `PRECOMPRESS_DATA_EXTENSIONS`（`bin`、`pbf`、`wasm`、`geojson`、`topojson`）、`PRECOMPRESS_EXTENSIONS`、`extensionPattern`；两者默认行为不变。`./bundler` +152 B gzip。
- **体积**（gzip，对照 0.16.0 tarball）：上面列出的之外，`.` +354、`./geodesy` +600、`./content` +1,223（`export *` 带上新导出，按名导入只带自己的）；其余 160 行在 3 B 以内。见[入口体积](entry-sizes.md)。

### 0.16.0

四条工作线在 `next` 上从 0.15.9 合并（worlds、worlds2、data、render），为新设定站点补库。新选项不传时与 0.15.9 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.16.0」，细节见 [worlds-0160](worlds-0160.md)、[worlds2-0160](worlds2-0160.md)、[data-0160](data-0160.md)、[render-0160](render-0160.md)。

- **行为变化：`featurePaths` 在球面投影下按 `drawRegions` 同样的绕向画多边形**（#97）。按 RFC 7946 绕向（外环逆时针）的 GeoJSON，以及 `decodeRecords` 解出的几何（字节不变），不再被 d3 当作「地球其余部分」填满整个圆盘。所用绕向函数即 `drawRegions` 的那一个，新导出为 `/overlays` 的 `woundForSphere`；平面投影原样不变，输入不被修改。**故意用逆时针外环画补集（超过半个地球）的站点要加 `asWound: true`。** 环按平面环读，跨 ±180° 而未切开的环会读错（先用 `splitLayerAtAntimeridian`）。`featurePaths` +424 B gzip。
- **行为变化（体积）**：`drawRegions` +270 B gzip（接缝描边 `seams`，不用也付；`drawPlaneRegions` 逐字节不变），`createRegionPainter` +241（`seams` 与 `labelBoxes`），`mountMapView` +47（`cameras` 分支）。
- **行为变化：`auditContentPack` 把 `regionLayers/<id>` 与 `RegionLayer.ref` 算作已定义**（#86），不再报悬空引用；新函数 `regionLayerRef(layer)`。新选项 `verbatim`（原文引语不算缺译，计入 `totals.verbatimTexts`；`Claim.verbatim` 亦可标注）、`nonEntityRefs`、`orphans`，默认输出除上述一处外与 0.15.9 逐字节相同。
- **`WorldFrame.parent.link` 新类型 `FrameLink`**（#75）：`local-plane`（球面父坐标系上的方位投影平面）、`affine`、`body`；新入口 **`/content/frames`** 换算：`frameToParent`、`parentToFrame`、`frameConverter`、`frameAncestry`。
- **`outlineContentPack(pack, {datings: true})`**（#81）保留 datings（claims 清空）；默认不变，大纲逐字节相同。
- **新入口 `/content/seeds`**（#73、#83）：`seedPartition` 由种子与掩膜生成无缝无叠的分区（平面或球面），`fixed` 固定块优先占有。
- **新入口 `/content/days`**（#74）：按日历法（月份、闰日、闰年规则、纪元、周）计日，`dayToAxis` 放上世界时间轴，`formatDay` 名称由调用方给。
- **新入口 `/content/antimeridian`**（#78）：`splitLayerAtAntimeridian` 在 ±180° 切开、绕极环沿极闭合；`isSeamStep` / `isSeamEdge` 交给画家的 `seams` 与精化的 `lock`。**新入口 `/content/nearest`**（#80）`nearestRegion`；**`/content/transform`**（#82）`transformRegionLayer` 把分区移进另一坐标系。
- **新入口 `/content/repair`**（#94）：`repairRegionLayer` 取整后修复拓扑并报告所做的事。**局限**：它依赖 `checkRegionTopology`，不交叉、同侧重叠（两区域在共享边同一侧而无交叉边）查不出也修不了；New England 取 2 位小数时留下一处零面积重叠，看 `report.remaining`。
- **新入口 `/content/union`**（#98）：`unionRegions`、`unionRegionGroups`（组可共享区域），需要干净的图层。
- **新入口 `/data/shapefile`**（#88）：读 .shp/.dbf/.cpg；**.prj 只读出并报告，从不应用**，坐标按文件原样。**新入口 `/data/contours`**（#100）：等值线、等值面与分层带。**新入口 `/geodesy/locate`**（#100）：`locateOnSphere` 由距离、方位等陈述做加权最小二乘定位，是对编写陈述的估计而非测量，展示时带上 `sigma` 与残差。
- **新入口 `/raster` 与 `/raster/worker`**（#90）：Worker 内解码并在 OffscreenCanvas 上画整帧，以 ImageBitmap 转交页面，拾取也问 Worker；页面侧不带 d3（`createMapRaster` 1.0 kB gzip）。lovecraft 数据在 `mobile` 档下主线程 TBT 1131 → 0 ms（5 次中位数）。**注意 Chrome 的 CPU 降速不作用于 Worker**，真机上帧本身约慢四倍。
- **`/view`**（#85、#89、#96、#91）：平面相机（`createPlaneProjection`、精确平移与锚定缩放、`fitPlaneCamera`、`planeScaleBar`、`MapViewState.cameras` 配 `planeCameras`）、球面地图的 `fitCamera`、`afterFirstPaint` 与 `runAfterFirstPaint`。
- **新入口 `/perf` 与命令 `orbcraft-phone-perf`**（#77、#93，仅 Node，不在 dist 内，用站点自己的 Playwright）：按 Lighthouse 移动档在浏览器内测页面。浏览器以已知进程运行，关闭有超时（默认 10 s，`--close-timeout`），超时后结束整个进程树；Windows 上 `taskkill` 按完整路径（`%SystemRoot%\System32`）调用，超长或不含 System32 的 PATH 下也能结束（本次发版修复）。
- **`/bundler`**（#84）：`copySharedChunks` 等插件的类型同时兼容 Vite 7（Rollup 4）与 Vite 8，不必再强转；代码不变。
- **体积**（gzip，对照 0.15.9）：上面列出的之外，`./content` +242（审计选项与 datings），`./view` +1,869、`./overlays` +694（`export *` 带上全部新导出，按名导入只带自己的）；其余 141 行在 3 B 以内。见[入口体积](entry-sizes.md)。

### 0.15.9

四条工作线在 `next` 上从 0.15.8 合并（geodesy、bundle、view、content）。新选项不传时与 0.15.8 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.9」，细节见 [geodesy-0159](geodesy-0159.md)、[bundle-0159](bundle-0159.md)、[view-0159](view-0159.md)、[content-0159](content-0159.md)。

- **新入口 `/geodesy/triaxial`**（#44、#45）：`triaxialPolygonArea`、`triaxialSurfaceArea`、`triaxialLength`、`triaxialGeodesicLine`、`triaxialGeodesicCircle`（越过割迹仍按最短路径取圆）、`triaxialRhumbDestination`、`triaxialRhumbInverse`，另含 `/geodesy` 已有的三个测地函数（同一函数对象）。新代码只在这个入口，整个 `/geodesy` 不带它。**三轴恒向线的定义**：与机体坐标的每条经线以同一方位角相交的曲线；旋转椭球上即通常的等角航线。三轴体上经纬线不正交（方位 90° 是经线的正交轨线而不是纬线）、没有把所有恒向线画成直线的地图、曲线随纬度种类（行星中心 / 行星图形）而变。要地图上的直线用 `/guides` 的 `rhumbRoute`，要最短路径用测地线。
- **行为变化：`sphereLength` 补上多边形每个环的闭合边**（`/geodesy`）。d3 `geoLength` 漏算闭合边，多边形周长因此变大（变正确）；LineString 不变。
- **行为变化：投影报错在生产构建只带 id**（#59、#64）。`registerProjection`、各 `/projections/<id>` 的 `register()`、未知 id 的 `createProjection` / `fitZoom` 等在 `NODE_ENV=production` 时抛 `Error(id)`，完整消息只在开发构建与 Node。**按消息文字匹配错误的站点改按 id 匹配。** `createProjection`、`matchZoom`、`fitZoom` 因此小 70–96 B gzip。
- **`projectionLabels`**（`.`、`/projections`，#37）：按 id 只给名字的 50 个标签。
- **行为变化：`/bundler` `copySharedChunks`**（#53、#58）：有状态的顶层值移进唯一需要它的 importer；默认 `maxBytes` 按块定，d3 与本库 dist 的块 4096、其余 1024（新导出 `defaultCopyMaxBytes`、`DEFAULT_LIBRARY_COPY_MAX_BYTES`、`isLibraryModule`）。首次选用的扩展投影各只要 1 个请求（45 张图 53 → 45 个请求）。首屏只有 d3 而无注册表又用 `m.register()` 的站点仍是每图 2–3 个请求，建议改用 `registerProjection(m.definition)`；Worker 要按需加载地图须设 `worker.format: 'es'`。
- **`/overlays`**：新增 `pointInView(projection)`（#9），对 d3 肯定不画的点返回 false。锥面与横轴墨卡托的 frame 挪进 core，公开接口不变（`src/overlays/frames` 深路径删除，它从来不是包导出）。无 frame 地图的裁剪圆向 d3 询问时先去掉裁剪矩形（#46、#49）；放大的方位投影上画面外的区域被剔除（#67），裁剪圆下也削减环上的点：交给 d3 的点更少，画面逐命令一致。
- **`/content`：`orbcraft.records/v1`**（#9）：`encodeRecords`、`decodeRecords`、`encodeRecordLayers`、`decodeRecordLayers`，把非分区记录（重叠区域、线、点）编码成可转移的字节，从 Worker 传回无须复制。v1/v2 区域编码字节不变。**解码后的几何不再与其他图层共享对象，需要时按 id 比较。**
- **体积**（gzip，对照 0.15.8）：剔除视图的导入（`drawRegions`、`viewGeometry`、`createRegionPainter` 等）+157…195 B；`.` +169、`./projections` +147（不导入 `projectionLabels` 的页面不变）；`./geodesy` +153；`./content` +1,586（不用记录编码的导入不变）；`/bundler` +1,494（构建期）。见[入口体积](entry-sizes.md)。

### 0.15.8

四条工作线在 `next` 上从 0.15.7 合并（bundler、glsl、geodesy、view-labels）。新选项不传时与 0.15.7 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.8」，细节见 [bundler-0158](bundler-0158.md)、[glsl-0158](glsl-0158.md)、[geodesy-0158](geodesy-0158.md)、[view-labels-0158](view-labels-0158.md)。

- **新入口 `/gpu` 与 `/gpu/<id>`（十个）**：投影反解的 GLSL（GLSL ES 1.00 与 3.00），`inverseShader`、`inverseUniforms`、`glslInverseIds`、`hasGlslInverse`、`loadGlslInverse`；覆盖 equal-earth、mercator、orthographic、equirectangular、natural-earth、四种方位投影与 mollweide，与 d3 逐像素比对。**只在 SwiftShader（float32）上验证**，各投影写明的误差上界（缩放 0…14，像素 / 度）：equal-earth 0.3 / 0.04、mercator 1 / 0.006、orthographic 0.6 / 0.0003、equirectangular 0.3 / 0.006、natural-earth 0.3 / 0.006、azimuthal-equal-area 0.5 / 0.0003、azimuthal-equidistant 0.3 / 0.0012、stereographic 0.15 / 0.00003、gnomonic 0.5 / 0.00003、mollweide 0.3 / 0.006。真实 GPU 的内建三角函数可能更粗，未测。测试需要 headless Chromium，没有时 `test:unit` 明确失败而不是跳过。
- **行为变化：三轴测地反解认证最短**（#44）。`triaxialGeodesicInverse` 返回 `shortest`：按割点判据（Itoh–Kiyohara 2004、Jacobi）认证；判据由代码沿算出的测地线检查，定理未在代码中证明；不能认证时 `shortest: false`。旧版在 Karney 测试集 4,998 条中有 6 条不是最短（最多长 6%），现在会换成更短的一条。末端容差改为相对（1 µm，或小天体最长半径的 1e-12）。新增 `triaxialGeodesicCut`（割点）。WGS84 反解约 6.5 → 4.6 ms。
- **行为变化：无 `clipExtent` 的世界图按画布筛选区域**（#68）。`drawRegions`、`warmRegionPaths({view})`、`createRegionPainter` 在 Equal Earth、Mollweide 等不带裁剪矩形的地图上只投影能到达画布的区域，路径与 d3 全量绘制逐调用相同；放大 1.78 倍时 d3 调用约少 60%、快 2.4–3 倍。`style.unculled: true` 关闭。`cullingState(projection, {canvas})` 报告新模式 `'canvas'`（不带 `canvas` 时仍是 `viewGeometry` 的 `off`/`unjudged`）。
- **经纬网标签**：`graticuleLabels` 新增 `extent`（画布外的锚点不出标签，#69）与 `avoid`（与其他标签框互让，#57）；新增 `graticuleLabelBoxes`、`mapLabelBoxes`（`/overlays`、`/view`）。不传新选项时与 0.15.7 逐字节相同。
- **`/bundler`**：`copySharedChunks({maxBytes})` 可为按块函数（导出类型 `CopyCandidate`），不必再为 d3 另开插件实例（#70）。**不带哈希的入口（`main.js`、`sw.js`）在开关插件时内容不同，须设 `Cache-Control: no-cache` 或改带哈希名**，带哈希文件才可 `immutable`。
- **体积**（gzip）：`drawRegions` +327 B、`createRegionPainter` +368 B、`graticuleLabels` +169 B，不用新选项也要付；`./geodesy` 整体 +1.2 kB（只取 `Ellipsoid` 不变）；`./overlays` 整体 +628 B；`copySharedChunks` +56 B。见[入口体积](entry-sizes.md)。
- **文档补充**：`registerProjection` 想省首块字节须写 `import(...).then(m => m.definition)` 再注册，拿整个模块无收益（Warhammer 实测）。库的 dist 自 0.15.7 起由 Vite 8.4.2 构建，下游站点的文件名与内容会随之变化，核对时看像素，不看逐字节。

### 0.15.7

正确性修复版：一条工作线（/bundler）在 `next` 上从 0.15.6 合并。只有构建期的 `/bundler` 有改动，**浏览器入口代码不变**。新选项不传时与 0.15.6 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.7」，细节见 [bundler-0157](bundler-0157.md)。**用了 0.15.6 `copySharedChunks()` 且对带哈希文件设 `immutable` 缓存的站点应升级。**

- **行为变化：`copySharedChunks()` 给改过的分块改名**（#65）。0.15.6 在打包器算完哈希后改写分块却不改文件名，同名文件开关插件时内容不同（Warhammer 8 个，含首屏入口），`immutable` 缓存会给浏览器旧文件。现在被改的分块及引用它的上游分块按最终内容重算哈希（Rollup 改 bundle 键，Rolldown/Vite 8 改 `fileName`；HTML、manifest、预加载列表随之更新），`onRename` 报告改名；单独的步骤导出为 `renameChanged`、`hashIn`。发版时用真实站点核对：Warhammer 与 Arda 开/关插件各构建一次，同名异内容的带哈希文件均为 0。不带哈希的文件（Rollup 的 `main.js` 这类入口、`index.html`）仍同名，内容随插件变化，不要对它们设 `immutable`。
- **行为变化：复制的代码按压缩器方式写出**（#63）：最短的空闲名字，不再有 `$oc0` 与别名、`;;`。45 种地图懒加载部分 gzip 合计 36,461 → 35,146 B。`names: 'readable'` 保留旧写法。
- **行为变化：`firstScreenGuard()` 默认放行 `\0` 开头的打包器模块**（导出 `BUNDLER_MODULES`，如 Vite 8.4 放进首块的 `\0rolldown/runtime.js`），站点的 `allow: /^\0/` 可以删；`inlineDynamicImports`、`iife`、`umd` 单文件输出（Vite 默认的 Worker）不检查，报告为空（#66）。
- **新增 `precompressAssets()`、`vercelBrotliRoutes()`、`ACCEPTS_BROTLI`**（#61）：构建后以 Brotli 11 预压缩并生成 vercel.json 规则，替代各站自写的脚本。**注意：默认 `include` 含 `.svg`、`.map`、`.txt`（`PRECOMPRESS_FILES`）；vercel.json 只改写 `js|css|json` 的站必须传 `include: /\.(?:js|css|json)$/`，否则这些文件被移走而无规则指向，返回 404。**用 `vercelBrotliRoutes()` 生成规则时两边传同一扩展名列表。
- **注册懒加载地图的两种写法**（#64，库未改）：`m.register()` 首块不带注册代码；`registerProjection(m.definition)` 首块多约 50 B，每张地图的块少约 100 B gzip。常按需加载地图的页面用后者，Evo 的 Worker 这类保持前者。
- **体积**：`/bundler` 只在构建期（Node）使用，整体 gzip +3.2 kB（`copySharedChunks` +1.9 kB）；浏览器入口不变（库改用 Vite 8.4.2 构建，各入口 gzip 在 −12 … +7 B 内浮动）。见[入口体积](entry-sizes.md)。
- 仓库开发依赖 Vite 升到 8.4.2，`test:unit` 默认跑 Vite 8.4 下的守卫测试，不再有跳过的测试。

### 0.15.6

四条工作线在 `next` 上从 0.15.5 合并。新选项不传时与 0.15.5 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.6」，细节见 [labels](labels-0156.md)、[bundler](bundler-0156.md)、[proj](proj-0156.md)、[cull-dev](cull-dev-0156.md)。

- **经纬网标注与选择工具**：`graticuleLabels` 新增 `order: 'parallels-first'`（纬线先占位，Evo 的规则）与 `step: [经度步长, 纬度步长]`（只标步长倍数上的线）；接缝两侧成对的标签带 `side: 'left' | 'right'`。`VectorEditor({keepSelection: true})` 或单次 `pointerDown(..., {keepSelection: true})`：选择工具点空处不清除选中。
- **投影**：`ProjectionDefinition.centreScale`，`matchZoom` 直接读取，不再每次测量；`/projections` 新增 `measureCentreScale(create, camera)`（与 0.15.5 的测量逐位相同）。
- **视图筛选**：`/overlays` 新增 `cullingState(projection)`，返回 `{mode, reason}`，说明视图是否被筛选及原因。
- **/bundler**（构建期，Node）：`copySharedChunks()` 把只被懒加载分块共享的无状态小分块复制进各导入方（经 `/projections/<id>` 选的地图从 2 个请求变 1 个）；`firstScreenGuard()` 在首屏分块含有只由 `import()` 到达的模块时让构建失败，`misplacedModules()` 是单独的检查。
- **行为变化：经纬网标注**。`seamLabels: 'both'` 下，锚点要投影给出有限像素且被 `stream` 保留（裁剪角、裁剪框都算）才算存在：带 `clipAngle` 的方位图不再在圆盘外多标一个 180°（#54）；线性平面框两端都标 180°（#56）。给了 `measure` 时，间距恰为 0 的两个框算重叠，后者省略（#55；0.15.5 两个都留）。
- **行为变化：投影边界细化到度之间**（#43）。loximuthal、Bonne、polyconic 的边界略向外（缩放移动 ≤ 1.3e-5）；站点自建 definition 用 `measuredBounds` 的会向外扩，一般 ≤ 3.7e-5，d3 横轴墨卡托最多 3.2e-3。
- **行为变化：`matchZoom` 拒绝既不在内置表中也没有 `centreScale` 的自建 definition**（提示 `Projection <id> gives no centreScale`，加 `centreScale: measureCentreScale(create, camera)` 即与 0.15.5 相同）。九种圆锥/圆柱（`camera: 'longitude'`）中心比例改为解析式，缩放差 ≤ 5.3e-10（±85° 内），极点附近 ≤ 6.3e-7；其余 32 种 ≤ 5e-13。
- **行为变化：`/projections/<id>` 的 `register()` 不再经过 `registerProjection`**（#51），自己注册本 id、帧并清缓存；用 `createProjection` 并 `import()` 地图的 Worker 首块不再带 `registerProjection`（Evo −54 B gzip）。
- **行为变化：筛选**。开发构建在球面视图无法筛选时在控制台警告一次（例如宿主每次调用都新包一层 `projection.stream`；按 sink 用 `WeakMap` 缓存包装即可恢复）。Vite 开发服务器下浏览器会警告，Vite/Rollup/webpack/Bun 的生产构建不含警告代码，不打包直接加载不报错也不警告（#48）。已注册帧的地图不再向裁剪圆发检查点（计数流每视图少 38–58 点，#49）。Ginzburg VI/IX、Van der Grinten IV 无帧时筛选正确（#46）。`planeFrameProjection` 能画 Sphere（#56）。
- **行为变化：体积**（gzip，对 0.15.5 发布包，生产构建）：`graticuleLabels` +336 B，`registerExtendedProjections` +409 B，`./projections` 整体 +835 B，`viewGeometry` +191 B（`drawRegions` +205 B），`matchZoom` −114 B，各 `register()` 约 −53 B；`./bundler` +3.8 kB（构建期）。见[入口体积](entry-sizes.md)。

### 0.15.5

五条工作线在 `next` 上从 0.15.4 合并。新选项不传时与 0.15.4 行为相同，下面标「行为变化」的几处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.5」，细节见 [edit-labels](edit-labels-0155.md)、[zoom-names](zoom-names-0155.md)、[writers-triaxial](writers-triaxial-0155.md)、[frames-more](frames-more-0155.md)、[frames-core](frames-core-0155.md)。

- **编辑与经纬网标注**：`VectorEditor.pointerDown` 返回 `PointerDownResult`（`action`、`dragging`、`hit`），宿主按 `dragging` 决定是否平移地图，不必先调 `pickFeature`。`graticuleLabels` 新增 `measure`（按文字框避让）、成对的 `minSpacingPx: [x, y]` 与 `seamLabels: 'both'`（接缝两侧都标）；不传时与 0.15.4 逐字节相同。
- **缩放与投影名**：`matchZoom` 接受 `ProjectionDefinition`，四种方位投影不必先加载即可匹配缩放；注册表拆成独立模块，`/projections/<id>` 的 `register()` 不再带核心表（约小 0.5 kB gzip）。每种投影新增只含名字的 `xxxLabel` 常量（`ProjectionLabel`）。
- **点写出器与三轴天体**：`/data/points` 新增 `writeKmlPoints`、`writeGpxWaypoints`（只写点，比完整写出器小 0.42 kB gzip）和 `quoteEntities` 选项。`/guides` 新增 `groundFrame`、`triaxialDistortion`；`/geodesy` 新增 `triaxialGeodesicDirect`、`triaxialGeodesicInverse`。
- **视图筛选的帧**：`/overlays` 与 `/projections` 导出 `conicConformalFrame`、`conicEqualAreaFrame`、`conicEquidistantFrame`、`transverseMercatorFrame`（类型 `FrameReading`、`FrameBox`）；方位投影在非半球裁剪圆下也按连段与分组筛选长线；Worker 用 `setViewIdle(sliceIdle())` 获得空闲准备。
- **行为变化：`pointerDown` 有返回值；静止单击不再移动线**、不再产生撤销记录（0.15.4 在边上单击会把整条线移动约 0.07°并记一步）。移动一个像素仍会移动。
- **行为变化：KML/GPX 坐标 −0 写成 `0`**（`writePointTable`、`writeKml`、`writeGpx` 与点写出器；属性值与 `writeDelimited` 单元格保留 −0）。
- **行为变化：`matchZoom`/`fitZoom` 对四种方位投影改用闭式边界与比例**，结果移动 ≤ 8e-6 级缩放（等距 8.0e-6，其余 ≤ 6e-8）；其他投影对之间与 0.15.4 逐位相同。
- **行为变化：筛选的修正与自动带帧**。横轴墨卡托在未注册帧时 0.15.4 按 `rotate()` 筛选，在裁剪圆下画错（极区语料 20 种子 39 处），现按 d3 隐藏的 90° 转动筛选，wrong 0。`/projections` 的三种圆锥投影与横轴墨卡托的定义自动带帧，`createProjection`、`register()` 等会注册；首次可见阈值按实测（`FrameReading.first`：圆锥 0、横轴墨卡托 0.2，其余仍为 0.4），首帧与 0.15.4 相当，稳定帧快 26–80%。Gilbert、多面体、Armadillo、Berghaus、Gingery、HEALPix 等自带裁剪流的投影，以及裁剪圆与假设不符的视图，不再筛选，全部交给 d3。
- **行为变化：体积**（gzip，对 0.15.4 发布包）：`viewGeometry` +810 B，其中 +549 B 是上一条的修正本身（所有筛选入口都带，`drawRegions` +723 B）；只用 `createProjection` +20 B；完整 `writeKml`/`writeGpx` +125 B；`/projections/conic-*` 的 `register` 带帧，比注册表拆分后 +1.1 kB（比 0.15.4 +0.6 kB）。Azeroth 地图分块 17,891 → 18,746 B。见[入口体积](entry-sizes.md)。
- **未证明：三轴天体的反算测地线不保证最短**。旋转椭球上与 Karney 最短解一致（0.7 µm 内），3:2:1 测试体上 360 条扇形测地线未找到更短的，但没有对所有点对的证明；近对跖点可能返回 null。

### 0.15.4

三条工作线，各自从 0.15.3 切出后合并。新选项不传时与 0.15.3 行为相同，下面标「行为变化」的三处除外。接口见[集成契约](integration-contract.md)「Added in 0.15.4」，细节见 [misc-apis](misc-apis.md)、[names-chunks](names-chunks.md)、[frames-0154](frames-0154.md)。

- **站点要的小接口**：`/data/points` 新增写出器 `writeDelimited`、`writePointTable`、`writeKml`、`writeGpx`、`writeGeoJSON`，各自是对应读取函数的逆运算，写不回原样的值一律报错，不会静默丢弃；只写调用方传入的内容，不加声明或来源行。`/overlays` 新增 `featurePaths` 与 `warmFeaturePaths`（任意 GeoJSON 的 `Path2D`，按对象与投影缓存，像素与经 d3 直接绘制一致）和 `createViewRaster().prepare`（不经画布预先绘好位图，之后的 `draw` 直接复用）。`/guides` 的 `graticuleLabels` 新增 `minSpacingPx`（按地图上的像素间距筛掉过密的标注，取整度优先）；晨昏线、`solarAltitude` 与 `scaleBar` 接受 `triaxialEllipsoid({a, b, c, latitude})` 构造的三轴椭球，半径由调用方提供。
- **投影名与分块**：`.` 与 `/projections` 为 50 种投影各导出一个名字常量（`equalEarthName`、`mollweideName` 等，与 `projectionNames` 中是同一对象），只导入用到的名字时只打包这些名字。每个 `/projections/<id>` 在站点里只成一个分块：边界写成数字，四种方位投影各自写 d3-geo 3.1.2 的公式。`/bundler` 新增 `isSplitPart` 与 `splitSource`，用来匹配拆出的部件 id。
- **视图筛选**：Winkel tripel 按公式识别（`ProjectionFrame.shape` 新增 `'monotone'`，`winkelTripelFrame`），交给 d3 的线点数从 59% 降到 35%，画面不变；`createProjection`、`register()` 等自动注册。新增 `matchZoom(from, to, camera)`：换投影时保持视口中心的比例尺，核心五种按公式计算，不带入 d3 投影。
- **行为变化：首次见到的线近 55% 时整条交给 d3**。运行环境有 `requestIdleCallback`（页面主线程）时，显示球面 0.4 到 0.55 的视图把尚未准备的 LineString、MultiLineString 原样交给 d3，并在空闲时准备分段、连段与分组，下一次视图按稳定帧的开销判断；首次视图已判断的几何也在空闲时建好连段与分组。d3 绘出的命令与之前逐条相同。没有 `requestIdleCallback`（Node、Bun、Worker）时与 0.15.3 完全相同。Homo 在墨卡托下为海岸线整条绘制的例外可以删掉。
- **行为变化：`splitModules()` 默认合并小于 100 B 的部件**（`minPartSize`，默认 `DEFAULT_MIN_PART_SIZE` = 100）：d3 的常量、别名与单行辅助函数合成一个部件，不再生成几十字节的分块（Solar 的 34 B、Stellaris 的 139 B）。`minPartSize: 0` 时拆分结果与 0.15.3 逐字节相同。冷启动 `vite build` 的额外开销从 45–70 ms 降到 21–24 ms。
- **行为变化：整个投影目录变大**：`/projections` 与 `registerExtendedProjections` 带上 180 个数字边界和四份方位投影反算，取代测量边界的代码，`registerExtendedProjections` +678 B gzip，`/projections`（`export *`）+1,665 B。只提供几种投影的页面可以改用各自的 `/projections/<id>`，每个比 0.15.3 小 0.5–0.6 kB gzip。

体积（gzip，对 0.15.3 发布包，依赖外置）：`/data/points` +2,826 B（写出器，只导入读取函数时不变），`/projections` +1,665 B，`/guides` +1,106 B，`/overlays` +947 B，`.` +858 B（名字常量与 `matchZoom`，按名导入时不带），`viewGeometry` +644 B，`/bundler` +448 B，`drawRegions` +125 B；`/projections/<id>` 的 `register` −468 至 −543 B，六个名字常量 0.4 kB（`projectionNames` 整表 1.7 kB）。Azeroth 的地图分块 44,633 / 17,264 → 45,999 / 17,891 B（压缩 / gzip）：筛选代码先省 0.9 kB，再加上 monotone 形状（+1.2 kB）与空闲准备（+1.0 kB）。见[入口体积](entry-sizes.md)。

### 0.15.3

在 0.15.2 上增加四项，新选项不传时与 0.15.2 行为相同。接口见[集成契约](integration-contract.md)「Added in 0.15.3」，细节见 [cull-split](cull-split.md)、[editor-api](editor-api.md)、[bundling](bundling.md)、[view-cost](view-cost.md)。

- **视图筛选按投影注册公式**：`/overlays` 的视图筛选（`viewGeometry`、`drawRegions`、`createRegionPainter` 等）只认识已注册 `ProjectionFrame` 的投影，打包时只带上注册了的公式。`createProjection`（含 `mountMapView`）、`registerProjection`、`registerExtendedProjections` 与 `/projections/<id>` 的 `register()` 会自动注册。**自己用 d3 创建投影（如 `geoOrthographic()`）再交给筛选的站点，必须在绘制前调用 `registerProjectionFrame(orthographicFrame, ...)`**；不注册时画面仍与 d3 一致，只是筛不掉画布外的部分，更慢，也没有警告。十三种 frame：`.` 导出核心五种，`/projections` 与各 `/projections/<id>` 导出另外八种。
- **viewGeometry 开销修复**：`beyondFrame` 改为查首次调用时建好的格点表，只在离边缘百万分之几以内才算公式；几何第一次出现时只建分段的球冠，第二次才建整线、连段和分组。**55% 规则**：投影公式已知、裁剪矩形显示的球面达到 55% 或以上时，线（LineString、MultiLineString）原样返回给 d3，多边形照常判断；正射地球最多显示一半球面，总是判断；平面不受影响。Homo 在 `AtlasMap.tsx` 里为海岸线跳过 `viewGeometry` 的两处例外可以删掉。
- **编辑器与投影 API**：`VectorEditor` 新增 `surface: 'plane'`（平面坐标，直线边）、`addOn: 'click'`（松开且未拖动才加点，拖动可平移地图）与 `subscribeHover`；新增 `projectionNames`（50 种投影的名称数据，不带 d3）与 `fitZoom`；每种投影一个入口 `/projections/<id>`，四种方位投影改写在 d3 的 `geoProjection` 上，按需加载时不再把 d3 的方位投影代码留在首屏分块。
- **`/bundler`**：`splitModules()` 是 Vite、Rollup、Rolldown 通用的构建插件，把 d3-geo 与 d3-array 拆成按声明分组的模块。Vite 8 下按需加载 `/projections` 让首屏增加 313 B gzip（不用插件为 950 B），`/editor` 为 181 B（807 B）。Stellaris 的 `surface-d3-geo` 与 Azeroth 的 `lazy-d3-geo-copy` 插件可以换成它。

体积（gzip，对 0.15.2，依赖外置）：`.` +2,003 B（`projectionNames` 与 `fitZoom`，按名导入时不带），`/projections` +2,938 B，`/overlays` +1,101 B，`viewGeometry` +1,032 B，`drawRegions` +204 B，`/editor` +1,025 B，`/react/editor` +967 B，`/projections` 的 `measureUnitBounds` −378 B；`/bundler` 为新入口，只在构建时运行。见[入口体积](entry-sizes.md)。

### 0.15.2

修复 0.15.0 起的摇树回退，接口与行为不变。接口见[集成契约](integration-contract.md)「Fixed in 0.15.2」。

- **只导入角度函数不再带上投影**：0.15.0 在 `wrapSigned` 所在的模块顶层注册五种核心投影，只导入 `wrapSigned`（或 `wrapAngle`、`wrapLongitude`、`nearestLongitude`、`antimeridianOffset`、`MERCATOR_LATITUDE_LIMIT`、`projections`）的代码也会打包 d3-geo 的投影。Vite 打包只导入 `wrapSigned` 的入口（d3 一并打包）：0.14.4 与 0.15.2 均为 122 B brotli，0.15.1 为 8,155 B。角度函数移到 `src/core/angles.ts`，根入口照旧导出；核心投影的定义只在用到时读取，模块顶层不再有副作用。
- **同类问题一并修复**：`normalizeCamera`、`invertPoint`、`visiblePointProjector`、`registeredProjections` 只导入时也不再带上投影（`normalizeCamera` 与 `invertPoint` 一起：Vite brotli 0.14.4 为 483 B，0.15.1 为 8,481 B，0.15.2 为 617 B）；`/projections` 的 `measureUnitBounds`、`registeredProjections` 不再带上整个目录，`/editor` 的 `encodeProject` 不再带上投影 id 列表。`/overlays`、`/canvas`、`/three`、`/editor`、`/adapters` 等不创建投影的入口各小约 0.5 kB gzip。
- **注册表行为不变**：五种核心投影始终排在 `registeredProjections()` 最前，之后按注册顺序；重复 id 与未知 id 的报错文字相同；在任何调用之前先 `registerProjection` 或 `registerExtendedProjections` 时与 0.15.1 相同。与 0.15.1 的 dist 对照四种注册顺序，50 种投影在四个相机下的 `createProjection`、`invertPoint`、`normalizeCamera`、`panCamera`、`zoomCamera` 输出逐字节相同。

体积（gzip，对 0.15.1）：`.` wrapSigned −645 B，`/projections` measureUnitBounds −1,955 B，`/adapters` −596 B，`/overlays` −579 B，`/canvas` −548 B，`/editor` −513 B；`.` +70 B，`/projections` +127 B。见[入口体积](entry-sizes.md)。

### 0.15.1

在 0.15.0 上增加的选项均为可选，不传时与 0.15.0 的结果逐项相同。接口见[集成契约](integration-contract.md)「Added in 0.15.1」，证明与测量见 [docs/label-keepout-geometry-cache.md](label-keepout-geometry-cache.md)。

- **标签避让矩形**（`/overlays`，`/view` 同样导出）：`placeMapLabels(labels, width, height, {keepOut})` 接受 `MapKeepOut` 矩形（地图 CSS 像素中的 `[left, top, right, bottom]`，如地图控件的框），与矩形相交的候选位置跳过，四个位置都不可用的标签丢弃；只碰到边不算相交。`createRegionPainter(...).draw(ctx, projection, style)` 接受 `style.labelKeepOut`，与矩形相交的区域标签不画，结果里的 `labels` 只计画出的标签。不传或传空列表时标签位置与 0.15.0 逐个相同；传入时与 Arda 图集自带的 `placeLabelsClear` 逐个相同，Arda 可改用 `placeMapLabels(…, {keepOut: controlKeepOuts(width, height)})` 并删去自己的副本。`drawRegions` 与 canvas、three.js 后端的要素标签不接受矩形。
- **`viewGeometry` 先整体判断长线**：球面视图下，对每条线保存整条线的球冠和每 8 段一组的球冠，对 MultiLineString 按 10° 格把短线分组并保存每组的球冠，每帧先判断组、整线和段组，视图看不到的一次略去，剩下的仍逐段判断。返回结果不变，输入不被修改；只在无裁剪圆或半球裁剪圆下启用，其他裁剪圆仍逐段判断。Homo 海岸线总览（5,748 条线，57,767 个点，390 × 844，zoom 3.6，`precision(0)`）每帧的调用：Node 24 中 Mercator 1.24 → 0.27 ms、正射地球 0.78 → 0.22 ms、Equal Earth 1.43 → 0.37 ms；Chromium 处理器四倍降速时 Mercator 8.01 → 1.73 ms、地球 4.81 → 1.31 ms。新几何的第一帧耗时不变，总览缓存的球冠由 5.67 增至 6.07 MB。d3 画出的路径与逐段判断时逐条命令一致（20 个种子的 `runCorpus` 与 `tests/unit/view-runs.spec.ts`）。
- **`sendCached` 的说明**（`/server`）：它的回答带 `Content-Length`，在它之后压缩回答的调用方（如包在 `response` 外的压缩中间件）须去掉这个头，否则客户端会等待不会到来的字节；要压缩，改为通过 `encoding` 传入压缩好的正文。行为与 0.15.0 相同。

体积（gzip，对 0.15.0）：`/overlays` +990 B，`viewGeometry` +860 B，`placeMapLabels` +77 B，`createRegionPainter` +36 B，`/view` +84 B（它再导出 `placeMapLabels`）；`drawRegions` 与其余入口不变。见[入口体积](entry-sizes.md)。

### 0.15.0

新增入口：`/projections`、`/geodesy`、`/guides`、`/data/mvt`、`/data/topojson`、`/data/terrain-tiles`、`/data/points`、`/react/editor`；`/editor` 增加矢量编辑，`/simulation` 增加示意性的汇流、气候与生物群系，`/overlays` 增加 `drawPlaneRegions` 与 `warmPlaneRegionPaths`。接口见[集成契约](integration-contract.md)「Added in 0.15.0」，各入口体积见[入口体积](entry-sizes.md)。

剔除：

- **更多地图按公式剔除**：`viewGeometry`、`drawRegions` 认得的地图从三种增至十三种（五种方位投影、Mercator、等距圆柱、Equal Earth、Natural Earth 1、正弦、Mollweide、Eckert IV、Robinson），任何精度下（含 `precision(0)`）都剔除整体落在裁剪矩形一侧之外的线段与多边形；无裁剪圆时，64 个点以上的多边形还会去掉落在一侧之外的环点段。`/canvas` 的 `paintMapGeometry` 新增可选的第九个参数 `{view: viewGeometry}`，传入后同样剔除，命中索引不变。
- **裁剪圆下极点周围的多边形**：正射地球边缘上的极区不再整块交给 d3；Warhammer 放大地球每帧交给 d3 的区域点由 40,629 降到 6,690，`drawRegions` 由 7.6 ms 降到 2.1 ms，写出的像素不变。
- **`drawPlaneRegions`、`warmPlaneRegionPaths`**：与 `drawRegions`、`warmRegionPaths` 同参数，不加载球面视图，只画平面框的页面用它（4.0 kB gzip，`drawRegions` 为 11.9 kB）。
- **剔除结果与 d3 画整体时逐条命令一致**（发布前的一致性修正）：无裁剪圆的地图（如 Mercator）上，线段不再从 d3 可能当作反子午线或极点上的点起笔，0.14.4 会把这种线竖着画穿地图；不是半球的裁剪圆下，两端都在圆心经线（及其对面经线）上的边，d3 会画一条圆的弦，含这种边的线段、多边形保留不剔，`createRegionPainter` 也保留含这种边的边界网格弧；`clipAngle` 恰比 90° 稍大时，离圆不足 2·10⁻⁶ rad 的点使多边形不再被剔除。

行为变化：

- **`createProjection` 与 `normalizeCamera` 对未注册的投影 id 抛错**，错误信息提示注册；0.14 里未知 id 会悄悄画成等距圆柱。`invertPoint` 对未知 id 仍按整个球面处理。用 `/projections` 里的投影前先调用 `registerExtendedProjections()`。
- **`ProjectionId` 联合扩大**为核心五种、`/projections` 的 45 种和 `custom:<名称>`。对它写了穷尽 `switch` 的代码不再穷尽；自己列出五种投影的代码改用 `projections` 或 `registeredProjections()`。`builtInBackends` 仍只列核心五种。
- **球面区域绘制约增大 2.5 kB gzip**：`drawRegions`、`viewGeometry` 分别 +2.4、+2.5 kB，其中约 1 kB 来自更多地图的剔除公式，约 1 kB 来自极点周围多边形的规则，0.25 与 0.5 kB 来自一致性修正；整个 `/overlays` +3.3 kB。只画平面框的页面可改用 `drawPlaneRegions`。创建投影的入口（`.`、`/view`、`/canvas`、`/terrain`、`/three`、`/react`、`/adapters`）因投影注册表各约 +0.7 kB gzip。
- **`TimeAxis` 缩放时不再滚动页面**：滚轮确实改变时间窗时阻止默认行为；横向滚动、在 `limits` 处继续缩小、没有 `onWindowChange` 时仍交给页面滚动，且不再以未变的时间窗调用 `onWindowChange`。
- **`decodeProject` 接受目录里的全部投影 id 和 `custom:` id**，无论读入的页面是否已注册。
