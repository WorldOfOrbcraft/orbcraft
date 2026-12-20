# 宇宙尺度：相机、星点、银河与行星细节层次

这组入口让站点在同一个场景里从离地 1 m 一直拉远到百万秒差距。位置在 CPU 上用 float64 保存，传给 GPU 前先减去眼睛位置。
深度缓冲用反向 Z 或对数深度，星点按视星等和 B−V 着色，行星表面用立方体球四叉树。各部分都可以单独引用，
默认输出不受影响：0.51 没有改动已有模块，只新增导入路径。

本页的物理关系附出处。银河密度模型、恒星系和行星抽样是**示意**，便于在没有星表的区域铺满星空，
不能当作对真实天区的预测。返回的对象都带 `illustrative: true` 或 `kind: 'procedural'`，站点展示时应注明。

```ts
import {UniverseCamera, sampleStarfield, sampleGalaxy, MILKY_WAY_LIKE, detectPerformanceTier, resolveUniversePreset, AU_M} from '@dajiaohuang/orbcraft/universe'
import {CubeSphereLod} from '@dajiaohuang/orbcraft/terrain/cube-sphere'
import {createUniverseRenderer, planetLodBlend} from '@dajiaohuang/orbcraft/gpu/universe'

const canvas = document.querySelector('canvas')!
const renderer = createUniverseRenderer(canvas)
const preset = resolveUniversePreset(detectPerformanceTier(renderer.gl))
renderer.setStars('galaxy', sampleGalaxy(MILKY_WAY_LIKE, 1, preset.galaxyParticles))
renderer.setStars('field', sampleStarfield(MILKY_WAY_LIKE, 1, [0, 0, 0], {radiusPc: preset.starfieldRadiusPc, maxStars: preset.maxStars}))

const earth = {centre: [AU_M, 0, 0], radiusM: 6_371_000, albedo: [.25, .3, .22] as [number, number, number]}
const lod = new CubeSphereLod({radiusM: earth.radiusM, segments: preset.lodSegments, maxTiles: preset.lodMaxTiles, height: () => 0})
const camera = new UniverseCamera({fovY: Math.PI / 4, aspect: canvas.width / canvas.height, position: [AU_M - 7e6, 0, 0]})
camera.lookAt(earth.centre)

function frame() {
  const eye = [camera.position[0] - earth.centre[0], camera.position[1] - earth.centre[1], camera.position[2] - earth.centre[2]]
  const blend = planetLodBlend(Math.hypot(...eye) - earth.radiusM, earth.radiusM)
  const patches = blend.mesh > 0 ? lod.update({position: eye, viewportHeight: canvas.height, fovY: camera.fovY}).patches : []
  renderer.render({camera, sunDirection: [-1, 0, 0], bodies: [earth], planets: [{id: 'earth', planet: earth, patches, opacity: blend.mesh}]})
  requestAnimationFrame(frame)
}
frame()
```

| 导入路径 | 内容 |
| --- | --- |
| `./universe` | 下列各模块的合集，以及单位、坐标系和抖动测量 |
| `./universe/camera` | float64 相机、三种深度模式、深度分辨率和缩放路径 |
| `./universe/precision` | 高低位拆分、相对眼睛坐标和浮动原点 |
| `./universe/photometry` | 星等、B−V 与色温、黑体颜色、点扩散函数 |
| `./universe/catalog` | 宿主提供的 Hipparcos 或 Gaia 子集的解析、二进制编码和加载 |
| `./universe/galaxy` | 示意的银河密度模型、远景粒子和本地星场 |
| `./universe/systems` | 示意的恒星系：初始质量函数、伴星、行星 |
| `./universe/tiers` | 设备档位检测和可覆盖的功能预设 |
| `./terrain/cube-sphere` | 立方体球四叉树、带裙边的面片和地形流式加载 |
| `./gpu/universe` | WebGL2 渲染器、着色器片段和圆盘交接 |
| `./three/universe` | three.js 相机、星点和行星细节层次适配 |

<a id="精度"></a>

## 精度

float32 有 24 位有效数字。在离太阳 1 au 的位置，float32 能表示的最小间隔约 16 km，所以地面上 1 m 的相机直接用
世界坐标会失去全部细节。`./universe` 的约定是：

- 所有位置在 CPU 上是 float64 米（星点是 float64 秒差距），坐标系任选，通常是日心 ICRS。
- 进入 GPU 前减去眼睛位置。三种做法都在 `PrecisionStrategy` 里，可以用 `measureJitter` 在 CPU 上逐次 float32 舍入模拟。
  - `floating-origin`：`FloatingOrigin` 在眼睛离开原点超过 `rebaseDistanceM`（默认 10 km）时把原点移到眼睛处，
    场景对象按新原点重新换算一次。适合 three.js 这类只接受 float32 位置的引擎。
  - `relative-to-eye`：顶点拆成高低两个 float32（`encodeHighLow`），着色器里先减高位再减低位（`relativeToEyeGLSL`，
    Ohlarik 2008；Cozzi & Ring 2011《3D Engine Design for Virtual Globes》第 5 章）。适合大量静止点，如星表。
  - `object-offset`：每个对象的中心减去眼睛在 CPU 上用 float64 算好，作为一个 uniform 传入，顶点相对对象中心存 float32。
    行星面片用这种做法，误差最小。
- `absolute` 只作对照：直接把世界坐标交给 float32。

<a id="精度测量"></a>

### 抖动测量

地球放在 1 au，相机在地面上方 1 m，每步横移 1 mm，共 200 步，看 10–30 m 外 25 个地面点。
“最大误差”是投影到 1280×720 后和 float64 结果的最大像素差，“抖动”是逐帧位移误差的均方根。
GPU 一栏用 transform feedback 读回顶点着色器的裁剪坐标，CPU 一栏是 `measureJitter` 的模拟。

| 做法 | RTX 5070 Ti（D3D11）最大误差 | 抖动 | SwiftShader 最大误差 | CPU 模拟最大误差 |
| --- | --- | --- | --- | --- |
| `absolute` | 全部点落到眼睛后方（5000/5000） | — | 同左 | 同左 |
| `floating-origin` | 0.0354 px | 0.0009 px | 0.0354 px | 0.0354 px |
| `relative-to-eye` | 0.0162 px | 0.0059 px | 0.0162 px | 0.0162 px |
| `object-offset` | 0.0055 px | 0.0022 px | 0.0055 px | 0.0055 px |

三种相对眼睛的做法都在 0.04 px 以内，CPU 模拟和两种 GPU 的结果在 1% 内一致，所以 `measureJitter` 可以替代实机测抖动。
浮动原点的最大误差出现在刚好要换原点之前，它的逐帧抖动最小，因为原点不动时误差几乎不变。

<a id="相机"></a>

## 相机

`UniverseCamera` 的 `position` 是 `Float64Array`，`orientation` 是四元数，相机看向本地 −Z，+Y 向上（与 GL 相同）。
`lookAt`、`rotateLocal`、`forward`、`up`、`right` 都在 float64 下计算。`viewRotation` 只给出旋转部分，
平移留给相对眼睛的坐标。`project` 是 float64 参考投影，测试和点选用它。

`camera.nearest(bodies)` 找最近的天体表面，`camera.scale(bodies)` 返回 `UNIVERSE_SCALES` 里的尺度名
（`surface`、`planet`、`system`、`interstellar`、`galactic`、`intergalactic`），`formatDistance` 把米换成 m、km、au、ly、pc、kpc 或 Mpc。

### 深度

`perspective(options)` 生成列主序矩阵，`depth` 有三种：

- `standard`：OpenGL 默认的 [−1, 1] 深度，远平面有限。
- `reversed`：近处深度为 1、远处为 0，远平面在无穷远，配合 `EXT_clip_control` 的 [0, 1] 裁剪和 32 位浮点深度缓冲
  （Reed 2015，“Depth Precision Visualized”）。
- `logarithmic`：片元写入 `log2(1 + w) / log2(1 + far)`（Kemen 2009，与 three.js 的对数深度相同），
  不需要扩展，但片元着色器写深度会关闭提前深度测试。`logDepthGLSL` 给出顶点和片元两段代码。

`clipPlanes(altitudeM, depth)` 按离最近表面的高度取近平面（高度的一半，限定在 1 mm 到 1 km 之间），
反向 Z 的远平面为无穷远，对数深度的远平面为 1e27 m。`depthStep(z, options)` 算出距离 z 处深度缓冲能分辨的最小间隔。
下表是近平面 0.5 m（离地 1 m）时的结果：

| 距离 | 标准 24 位，远平面 1e12 m | 反向 Z，float32 | 对数，24 位 |
| --- | --- | --- | --- |
| 10 m | 1.2e−5 m | 7.5e−7 m | 4.1e−5 m |
| 1 km | 0.12 m | 1.2e−4 m | 3.7e−3 m |
| 100 km | 1.2 km | 9.1e−3 m | 0.37 m |
| 10 000 km | 1.2e4 km | 0.71 m | 37 m |
| 1 au | 无法分辨 | 9.8 km | 556 km |
| 1 pc | 无法分辨 | 3.0e6 km | 1.1e8 km |

反向 Z 和对数深度的相对分辨率都与距离无关，分别约为 7e−8 和 4e−6。所以近处地面和远处的行星可以同时放进一帧。
星点画在无穷远，不需要深度。

### 缩放路径

`zoomPath(from, to, rho = √2)` 实现 van Wijk 与 Nuij（2003）的平滑缩放平移：先拉远再平移再推近，
视野宽度与眼睛到焦点的距离成正比。公式按 `u = w₀/ρ² · sinh(ρs)/cosh(ρs + r₀)` 重排，
从 1 m 到 1 Mpc（约 30 个数量级）都不会溢出或抵消。`path.length` 可以用来定动画时长。

```ts
import {zoomPath} from '@dajiaohuang/orbcraft/universe/camera'
const path = zoomPath({focus: groundPoint, distanceM: 1}, {focus: andromeda, distanceM: 3e22})
const {focus, distanceM} = path.at(t)  // t ∈ [0, 1]
```

<a id="星点"></a>

## 星点

`./universe/photometry` 按以下关系计算星的亮度和颜色：

- 星等与通量：Pogson 定义 `F ∝ 10^(−0.4 m)`。`magnitudeIlluminanceLux` 取 V = 0 对应 2.54e−6 lx（Allen《Astrophysical Quantities》）。
- B−V 与有效温度：Ballesteros（2012，EPL 97, 34008）公式及其反函数。
- Gaia G 转 V：Riello 等（2021，A&A 649, A3）表 C.2 的 G−V 多项式，适用于 −0.5 < BP−RP < 2.75。
- 颜色：普朗克黑体谱乘 CIE 1931 配色函数（Wyman、Sloan 与 Shirley 2013 的解析拟合），再转线性 sRGB（IEC 61966-2-1），
  亮度归一到 1。`starColourTable` 预先算好 64 级，`starColourFast` 查表插值。

星点在屏幕上是一个 Moffat 核（β = 4.765，Trujillo 等 2001 对大气视宁度的拟合）加一圈宽的眩光晕。
星的总光量 `energy = exposure · 10^(−0.4 (m − m_ref))` 按像素分配在两者之间，亮星峰值超过 1 时用 `1 − e^(−I)` 饱和，
所以亮星变大而不是变成同样亮的白块。`starSprite(m)` 在 CPU 上给出同样的峰值和半径，测试用它对照着色器。

`StarDisplay` 的默认值（`STAR_DISPLAY`）是 6.5 等对应一个满白像素、核心半高宽 1.6 px、眩光占 4%、宽 12 倍、
最大半径 64 px。渲染器有两种测光：

- `authored`（默认）：`referenceMagnitude` 由站点指定，与行星曝光无关，适合星图和远景。
- `physical`：参考星等按太阳照度换算（`physicalReferenceMagnitude`，太阳视星等取 −26.76，Willmer 2018），
  和行星用同一曝光。白天地面上的星自然看不见，从夜侧或太空看才出现。

<a id="星表"></a>

## 星表

库里不附带星表。宿主可以提供 Hipparcos 或 Gaia 的子集，由 `./universe/catalog` 解析成按列存放的 `StarCatalog`：
`ids`（`BigUint64Array`，可容纳 Gaia source_id）、日心 ICRS 位置（float64 pc）、视星等、绝对星等、B−V 和标志位。

```ts
import {loadStarCatalog, encodeStarCatalog} from '@dajiaohuang/orbcraft/universe/catalog'

// CSV/TSV，按列名识别 Hipparcos（HIP, Vmag, RAdeg, DEdeg, Plx, B-V）或 Gaia（source_id, ra, dec, parallax, phot_g_mean_mag, bp_rp）。
const stars = await loadStarCatalog('/data/hip-subset.csv.gz', {format: 'hipparcos', magnitudeLimit: 8})
// 下次直接读二进制（OCSTAR1，每颗星 33 字节，可 gzip）。
const bytes = encodeStarCatalog(stars)
```

- `format: 'hip_main'` 读取 CDS 的 `hip_main.dat` 竖线分隔原文件（字段号见 `HIP_MAIN_FIELDS`）。也可以用 `columns` 自己指定列名。
- 视差小于 `minParallaxMas`（默认 0.1 mas）或缺失的星放到 `unknownDistancePc`（默认 1000 pc），标志位不含 `STAR_DISTANCE_KNOWN`。
- Gaia 没有 B−V。库不内置 BP−RP 到 B−V 的换算，宿主可以通过 `bpRpToBv` 传入自己核实过的关系，否则 B−V 为 NaN，按白色绘制。
  G 星等换成 V 时设 `STAR_V_FROM_G`。
- `loadStarCatalog` 接受地址、`Response`、`Blob`、`ArrayBuffer` 或字节，自动识别 gzip 和 OCSTAR1，
  支持 `signal` 取消，超过 `maxBytes`（默认 256 MiB）时报错。
- `selectStars` 按星等或数量截取，结果仍按亮度排序。`catalogBytes` 返回占用的内存。

`tests/fixtures/universe/` 下的三个小文件是为测试编写的**合成数据**（星号 900001 起），不是真实天体。

<a id="银河"></a>

## 银河（示意）

`MILKY_WAY_LIKE` 是一个参数化的银河模型，用于远景和填补星表以外的星空。它的各项参数取自文献的典型值，
但组合起来只是示意，与真实银河的结构不逐点对应：

- 薄盘：标长 2.6 kpc、标高 300 pc；厚盘：标长 2.0 kpc、标高 900 pc（Bland-Hawthorn 与 Gerhard 2016 综述的量级）。
- 核球：Hernquist 轮廓，标长 700 pc，扁率 0.5。
- 旋臂：4 条对数螺线，螺距角 12°（Vallée 2017）。
- 太阳位于银心坐标 (−8200, 0, 25) pc（Bland-Hawthorn 与 Gerhard 2016）。太阳附近星密度取 0.1 pc⁻³（Reid 等 2002）。
- 整个星系的 V 波段绝对星等取 −21。

`sampleGalaxy(model, seed, count)` 按密度抽取远景粒子，每个粒子代表许多颗星，亮度按总星等分摊。
`sampleStarfield(model, seed, centre, {radiusPc})` 在本地按 10 pc 的格子用泊松分布放星，每格用 `(seed, ix, iy, iz)` 定种子，
所以任意两次调用、任意中心看到的同一格子完全相同。每颗星的质量、光度和颜色来自 `generateStarSystem`，
结果是 `kind: 'procedural'` 的 `StarCatalog`，它的 `ids` 就是该恒星系的种子。`excludeWithinPc` 可以留出真实星表已经覆盖的区域。

坐标换算在 `./universe` 的 `frames` 部分：`icrsToGalactic`、`galacticToIcrs`（Hipparcos 卷 1 的矩阵 A_G）、
`galacticToGalactocentric`、`galacticLonLat`、`equatorialDirection`。

<a id="恒星系"></a>

## 恒星系（示意）

`generateStarSystem(seed)` 用固定种子生成一个恒星系，返回 `illustrative: true` 和所用模型列表 `SYSTEM_MODELS`：

| 量 | 模型 |
| --- | --- |
| 主星质量 | Kroupa（2001）分段幂律初始质量函数，0.08–150 M☉ |
| 光度、半径 | Duric（2004）的 L(M) 分段关系；Demircan 与 Kahraman（1991）的 R(M) |
| 热改正 | Torres（2010）BC_V 多项式（太阳 −0.081） |
| 伴星 | 多重率按质量插值（Duchêne 与 Kraus 2013），周期对数正态（Raghavan 等 2010，峰值 10^5.03 天，σ 2.28） |
| 小行星（0.5–16 R⊕） | SAG13 出现率（Kopparapu 等 2018），周期 10–640 天，平均每星 2.05 颗 |
| 巨行星 | 2–2000 天 SAG13 平均每星 0.264 颗；更长周期按 Cumming 等（2008）外推，总数按 Johnson 等（2010）随主星质量缩放 |
| 质量–半径 | Chen 与 Kipping（2017）概率模型的中值关系 |
| 稳定性 | 相邻周期比至少 1.2（Fabrycky 等 2014） |

10 au 以内有伴星时不放行星。偏心率是示意性的选择。行星的 `class` 只按半径划分（rocky、super-earth、sub-neptune、
neptune、giant），平衡温度按 Bond 反照率 0.3 计算。这些统计描述的是“像开普勒样本的恒星系”，不代表某颗真实恒星的行星。

<a id="行星细节层次"></a>

## 行星细节层次

`./terrain/cube-sphere` 把球面分成立方体的 6 个面，每个面是一棵四叉树。立方体到球面用等角映射
（Ronchi、Iacono 与 Paolucci 1996），面片大小比直接投影均匀。

- `selectCubeSphereTiles(view, options)` 按屏幕误差选面片：几何误差取格距的 1/4（`cubeGeometricError`），
  屏幕误差 ρ = ε·h / (2d·tan(θ/2))，与 Cesium 相同；地平线以下的面片剔除；超出 `maxTiles` 时先细分误差最大的。
- `buildCubePatch(tile, options)` 生成 `(segments + 1)²` 个格点加四边裙边。顶点相对面片中心存 float32，
  中心是 float64。法线用多一圈格点算出，相邻面片的边界法线一致。UV 已跨日界线展开。
- `CubeSphereLod` 把选择、缓存和 0.49 的 `TerrainStreamer` 接在一起。`update(view)` 每帧调用一次，
  内部也调用流式加载器的 `update`。某块面片下方的地形分块变化后，该面片会在后续帧重建，每帧最多重建 `rebuildsPerUpdate` 块。

```ts
import {CubeSphereLod, gridTileHeight} from '@dajiaohuang/orbcraft/terrain/cube-sphere'
import {TerrainStreamer} from '@dajiaohuang/orbcraft/terrain/streaming'

const streamer = new TerrainStreamer({source: mySource, radiusM: 6_371_000, sizeOf: data => data.values.byteLength})
const lod = new CubeSphereLod({radiusM: 6_371_000, streamer, sampleTile: gridTileHeight, height: () => 0, maxTiles: 384})
const frame = lod.update({position: eyeBodyFixed, viewportHeight: 720, fovY: Math.PI / 4})
// frame.patches：要画的面片；frame.built / frame.stale：本帧建造数和待重建数。
```

`streamedHeights(frame, sample, fallback)` 可以单独使用，按“最细的分块优先”取高程。面片坐标轴是体固定系：
+X 指向 0°E，+Y 指向 90°E，+Z 指向北极。

<a id="圆盘与细节层次交接"></a>

## 圆盘与细节层次交接

远处的行星由 `./gpu/planet-discs` 画成解析圆盘，近处用面片网格。`planetLodBlend(altitudeM, radiusM)` 在对数高度上交叉淡化：
低于 0.05 R 只画网格，高于 0.3 R 只画圆盘。`planetDiscForCamera(camera, planet, width, height, sun)` 给出圆盘在屏幕上的
中心、半径和 `SphereLens`，可以直接交给圆盘渲染器。圆盘的体坐标轴与面片不同（+X 90°E、+Y 北、+Z 0°E），换算已在函数里完成。

在 2 万 km 外对照（1280×720）：圆盘与网格的像素质心相差 0.20 px，覆盖面积比 1.051（圆盘含大气边缘）。
D3D11 和 SwiftShader 结果相同。

<a id="gpu-渲染"></a>

## GPU 渲染

`createUniverseRenderer(canvas, options)` 是一个独立的 WebGL2 渲染器，按以下顺序作画：

1. 星点：加法混合，不做深度测试，位置为相对眼睛的高低位秒差距。`setStars(name, points)` 可以设多层（如 `galaxy`、`field`），
   `frame.layers` 选择本帧画哪些层。
2. 每个有大气的行星画一遍天空：单次散射，16 步，到地面或大气边界为止，盖在星点上。
3. 行星面片：深度测试，`object-offset` 精度。使用 0.49 写实渲染的大气（`atmosphereScatteringGLSL` 和 `airGroundGLSL`）
   计算地面的太阳透过率和空气透视。
4. 合成：与 `three/toneMapping` 相同的肩部曲线（拐点 0.76，去饱和 0.15）加 sRGB 编码。

`depth: 'auto'`（默认）在有 `EXT_clip_control` 时用反向 Z 和 32 位浮点深度，否则用对数深度。
有 `EXT_color_buffer_float` 时中间缓冲为 RGBA16F。`memory()` 报告星点、面片、渲染目标和纹理的字节数。
面片 VAO 在 `patchFrames`（默认 120）帧没被使用后释放。

着色器片段（`starVertexGLSL`、`starFragmentGLSL`、`patchVertexGLSL`、`patchFragmentGLSL`、`skyFragmentGLSL`、`compositeGLSL`）
单独导出，three.js 适配器复用它们。

限制：面片和天空只用单次散射，没有绑定 0.49 的臭氧和多次散射表；圆盘渲染器有自己的画布且没有深度，
所以交接区内两者是叠加而不是互相遮挡。

<a id="three-适配"></a>

## three.js 适配

`./three/universe` 把同样的数据交给 three.js：

- `applyUniverseCamera(threeCamera, camera, bodies, depth)` 把 three 相机放在原点，只设旋转和投影。
  `depth` 要与 `WebGLRenderer` 的设置一致：`'reversed'` 对应 `reversedDepthBuffer: true`，`'logarithmic'` 对应 `logarithmicDepthBuffer: true`。
- `placeRelativeToEye(object, position, camera)` 用 float64 算出相对眼睛的位置。
- `createThreeStarField(points, display)` 返回 `THREE.Points`（`renderOrder` −1000，不写深度，加法混合），每帧 `update(camera)`。
- `createThreePlanetLod(planet)` 返回一个 `group`，每帧 `update(camera, patches, sun, exposure)`。材质是 `ShaderMaterial`，
  接入 three 的对数深度、色调映射和颜色空间片段。

<a id="性能档位"></a>

## 性能档位

`detectPerformanceTier(gl)` 读取 `WEBGL_debug_renderer_info`、用户代理和触点数，分出四档：

| 档位 | 星点上限 | 银河粒子 | 本地星场半径 | 面片上限 | 格点 | 屏幕误差 | 深度 | 渲染比例 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `software` | 5 000 | 5 000 | 0 | 48 | 8 | 8 px | 对数 | 0.5 |
| `phone` | 30 000 | 30 000 | 30 pc | 96 | 16 | 4 px | 对数 | 0.75 |
| `integrated` | 120 000 | 100 000 | 60 pc | 192 | 24 | 2 px | 反向 Z | 1 |
| `discrete` | 1 000 000 | 400 000 | 120 pc | 384 | 32 | 1.5 px | 反向 Z | 1 |

`resolveUniversePreset(detection, override)` 合并原生外壳的覆盖值，检查每个字段的范围，没有 `EXT_clip_control` 时
把反向 Z 降为对数深度（覆盖值明确指定深度时除外），返回冻结对象。Mac 上的 “Apple GPU” 在触点不超过 1 时按集成显卡处理，
在触屏设备上按手机处理。`software` 档不画大气和眩光。渲染比例和多重采样是给宿主的建议，渲染器不自动缩放画布。

<a id="测量"></a>

## 测量

`tests/universe/measure-0510.ts` 用 Playwright 启动 Chromium，分别在实机（D3D11）和 SwiftShader 上测量：

```sh
bun tests/universe/measure-0510.ts               # RTX 5070 Ti，D3D11
bun tests/universe/measure-0510.ts --software    # SwiftShader
bun tests/universe/measure-0510.ts --only snapshots
```

画布 1280×720，每个尺度先热身 10 帧再取 60 帧（SwiftShader 取 20 帧）。地球放在 1 au，相机在白昼一侧。
帧时间是提交到读回 1 个像素的墙钟时间，GPU 时间来自 `EXT_disjoint_timer_query_webgl2`。

**RTX 5070 Ti，`discrete` 档**（107.6 万颗星，反向 Z，RGBA16F）

| 尺度 | 帧 p50 / p95 | GPU | 面片 | 最深层级 | 面片显存 |
| --- | --- | --- | --- | --- | --- |
| 离地 1 m | 2.3 / 3.3 ms | 0.59 ms | 382 | 17 | 20 MB |
| 离地 1 km | 2.8 / 3.8 ms | 0.64 ms | 384 | 16 | 39 MB |
| 轨道 100 km | 2.4 / 3.6 ms | 0.60 ms | 384 | 9 | 36 MB |
| 1 万 km | 1.0 / 1.4 ms | 0.33 ms | 0（圆盘） | — | — |
| 3 au | 1.1 / 1.5 ms | 0.34 ms | 0 | — | — |
| 1 pc | 1.1 / 1.6 ms | 0.34 ms | 0 | — | — |
| 银河 30 kpc | 1.4 / 1.6 ms | 0.67 ms | 0 | — | — |
| 1 Mpc | 1.4 / 1.6 ms | 0.80 ms | 0 | — | — |

星点生成 1.55 s，星点缓冲 43 MB，渲染目标 11 MB，地形网格 CPU 侧最多 52 MB。`phone` 档在同一设备上
离地 1 m 为 1.8 ms，星点缓冲 1.5 MB，面片 1.4 MB。

**SwiftShader，`software` 档**（5 000 个银河粒子，对数深度，无大气）

| 尺度 | 帧 p50 / p95 | 面片 |
| --- | --- | --- |
| 离地 1 m | 71 / 84 ms | 46 |
| 轨道 100 km | 53 / 59 ms | 47 |
| 1 万 km 及更远 | 10–11 ms | 0 |

SwiftShader 上用 `phone` 档（有大气）离地 1 m 需 159 ms，主要花在全屏天空的光线步进上。

three.js 适配器在 D3D11 上三个尺度都在 1.3 ms 以内，对数深度和反向 Z 的覆盖像素相同，各用 2 个着色程序。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="universe"></a>

### `@dajiaohuang/orbcraft/universe`

宇宙尺度的合集入口：单位与常数、坐标系、精度、相机、抖动测量、测光、星表、银河、恒星系和性能档位。

`measureJitter(strategy: PrecisionStrategy, scene: JitterScene, points: readonly Vec3d[], steps: number, move: (camera: UniverseCamera, step: number) => void): JitterResult`

<!-- exports:start -->

<details><summary>展开 155 个导出名称</summary>

**运行时**

`AU_M`、`EARTH_GM`、`EARTH_RADIUS_M`、`FloatingOrigin`、`GRAVITATIONAL_CONSTANT`、`HIP_MAIN_FIELDS`、`ICRS_TO_GALACTIC`、`JULIAN_YEAR_S`、`JUPITER_EARTH_MASSES`、`JUPITER_GM`

`JUPITER_RADIUS_M`、`KILOPARSEC_M`、`KROUPA_2001`、`LIGHT_YEAR_M`、`MEGAPARSEC_M`、`MILKY_WAY_LIKE`、`PARSEC_M`、`SPEED_OF_LIGHT_MS`、`STAR_COLOUR_KNOWN`、`STAR_COLUMN_PRESETS`

`STAR_DISPLAY`、`STAR_DISTANCE_KNOWN`、`STAR_V_FROM_G`、`SUN_ABSOLUTE_BOLOMETRIC`、`SUN_APPARENT_V`、`SUN_EARTH_MASSES`、`SUN_GALACTOCENTRIC_PC`、`SUN_GM`、`SUN_LUMINOSITY_W`、`SUN_RADIUS_M`

`SUN_TEMPERATURE_K`、`SYSTEM_MODELS`、`UNIVERSE_PRESETS`、`UNIVERSE_SCALES`、`UniverseCamera`、`absoluteMagnitude`、`apparentMagnitude`、`armStrength`、`blackbodyColour`、`blackbodyXyz`

`bolometricCorrection`、`bvTemperature`、`catalogBytes`、`cieMatching`、`classifyDevice`、`clipPlanes`、`combineMagnitudes`、`cummingExpectedGiants`、`daysToYears`、`decodeStarCatalog`

`depthStep`、`detectPerformanceTier`、`emptyCatalog`、`encodeHighLow`、`encodeStarCatalog`、`equatorialDirection`、`eyeHighLow`、`float32Project`、`fluxMagnitude`、`formatDistance`

`gaiaGToV`、`galacticLonLat`、`galacticToGalactocentric`、`galacticToIcrs`、`galactocentricOfIcrs`、`galactocentricToGalactic`、`galaxyDensity`、`generateStarSystem`、`icrsToGalactic`、`imfMeanMass`

`isEncodedStarCatalog`、`kroupaSampler`、`loadStarCatalog`、`logDepthGLSL`、`magnitudeFlux`、`magnitudeIlluminanceLux`、`mainSequence`、`measureJitter`、`moffat`、`moffatAlpha`

`moffatVolume`、`multiplicityFraction`、`parseStarTable`、`perspective`、`physicalReferenceMagnitude`、`planckRadiance`、`planetMassFromRadius`、`planetPeriodS`、`planetRadiusFromMass`、`planetRadiusM`

`quatFromAxisAngle`、`quatFromMatrix`、`quatMatrix`、`quatMultiply`、`quatRotate`、`relativeToEye`、`relativeToEyeArray`、`relativeToEyeGLSL`、`resolveStarDisplay`、`resolveUniversePreset`

`sag13ExpectedPlanets`、`sampleGalaxy`、`samplePlanets`、`sampleStarfield`、`seededRandom`、`selectStars`、`splitDouble`、`starColour`、`starColourFast`、`starColourTable`

`starSprite`、`starSpriteGLSL`、`temperatureBv`、`universeScale`、`windowDepth`、`xyzToLinearSrgb`、`zoomPath`

**仅类型**

`CameraBody`、`ClipDepth`、`DepthMode`、`DepthStepOptions`、`DeviceHints`、`FloatingOriginOptions`、`GalaxyModel`、`GalaxyParticles`、`JitterResult`、`JitterScene`

`LoadStarCatalogOptions`、`MainSequenceStar`、`PerformanceTier`、`PlanetClass`、`PrecisionStrategy`、`PresetOverride`、`ProceduralPlanet`、`ProceduralStar`、`ProceduralSystem`、`ProjectionOptions`

`Quat`、`Random`、`StarCatalog`、`StarCatalogKind`、`StarColumns`、`StarDisplay`、`StarSprite`、`StarTableOptions`、`StarfieldOptions`、`StarfieldStar`

`SystemOptions`、`TierDetection`、`UniverseCameraOptions`、`UniversePreset`、`UniverseScale`、`Vec3d`、`ZoomEnd`、`ZoomPath`

</details>

<!-- exports:end -->

<a id="universe-camera"></a>

### `@dajiaohuang/orbcraft/universe/camera`

float64 相机、标准/反向 Z/对数三种深度、深度分辨率和平滑缩放路径。

`perspective(options: ProjectionOptions, out?: Float64Array): Float64Array`

<!-- exports:start -->

<details><summary>展开 21 个导出名称</summary>

**运行时**

`UniverseCamera`、`clipPlanes`、`depthStep`、`logDepthGLSL`、`perspective`、`quatFromAxisAngle`、`quatFromMatrix`、`quatMatrix`、`quatMultiply`、`quatRotate`

`windowDepth`、`zoomPath`

**仅类型**

`CameraBody`、`ClipDepth`、`DepthMode`、`DepthStepOptions`、`ProjectionOptions`、`Quat`、`UniverseCameraOptions`、`ZoomEnd`、`ZoomPath`

</details>

<!-- exports:end -->

<a id="universe-precision"></a>

### `@dajiaohuang/orbcraft/universe/precision`

float64 到 float32 高低位的拆分、相对眼睛坐标和浮动原点。

`encodeHighLow(positions: ArrayLike<number>, high?: Float32Array, low?: Float32Array): {high: Float32Array; low: Float32Array}`

<!-- exports:start -->

**运行时**

`FloatingOrigin`、`encodeHighLow`、`eyeHighLow`、`relativeToEye`、`relativeToEyeArray`、`relativeToEyeGLSL`、`splitDouble`

**仅类型**

`FloatingOriginOptions`、`Vec3d`

<!-- exports:end -->

<a id="universe-photometry"></a>

### `@dajiaohuang/orbcraft/universe/photometry`

星等、B−V 与色温、黑体颜色、Moffat 点扩散函数和星点显示参数。

`starSprite(m: number, display?: StarDisplay): StarSprite`

<!-- exports:start -->

<details><summary>展开 28 个导出名称</summary>

**运行时**

`STAR_DISPLAY`、`SUN_APPARENT_V`、`absoluteMagnitude`、`apparentMagnitude`、`blackbodyColour`、`blackbodyXyz`、`bvTemperature`、`cieMatching`、`combineMagnitudes`、`fluxMagnitude`

`gaiaGToV`、`magnitudeFlux`、`magnitudeIlluminanceLux`、`moffat`、`moffatAlpha`、`moffatVolume`、`physicalReferenceMagnitude`、`planckRadiance`、`resolveStarDisplay`、`starColour`

`starColourFast`、`starColourTable`、`starSprite`、`starSpriteGLSL`、`temperatureBv`、`xyzToLinearSrgb`

**仅类型**

`StarDisplay`、`StarSprite`

</details>

<!-- exports:end -->

<a id="universe-catalog"></a>

### `@dajiaohuang/orbcraft/universe/catalog`

解析宿主提供的 Hipparcos 或 Gaia 子集，二进制编码与加载。

`loadStarCatalog(input: string | URL | Response | Blob | ArrayBuffer | Uint8Array, options?: LoadStarCatalogOptions): Promise<StarCatalog>`

<!-- exports:start -->

<details><summary>展开 18 个导出名称</summary>

**运行时**

`HIP_MAIN_FIELDS`、`STAR_COLOUR_KNOWN`、`STAR_COLUMN_PRESETS`、`STAR_DISTANCE_KNOWN`、`STAR_V_FROM_G`、`catalogBytes`、`decodeStarCatalog`、`emptyCatalog`、`encodeStarCatalog`、`isEncodedStarCatalog`

`loadStarCatalog`、`parseStarTable`、`selectStars`

**仅类型**

`LoadStarCatalogOptions`、`StarCatalog`、`StarCatalogKind`、`StarColumns`、`StarTableOptions`

</details>

<!-- exports:end -->

<a id="universe-galaxy"></a>

### `@dajiaohuang/orbcraft/universe/galaxy`

示意的银河密度模型、远景粒子和按格子固定种子的本地星场。

`sampleStarfield(model: GalaxyModel, seed: number, centre: ArrayLike<number>, options: StarfieldOptions): StarCatalog`

<!-- exports:start -->

**运行时**

`MILKY_WAY_LIKE`、`armStrength`、`galactocentricOfIcrs`、`galaxyDensity`、`sampleGalaxy`、`sampleStarfield`

**仅类型**

`GalaxyModel`、`GalaxyParticles`、`StarfieldOptions`、`StarfieldStar`

<!-- exports:end -->

<a id="universe-systems"></a>

### `@dajiaohuang/orbcraft/universe/systems`

示意的恒星系：初始质量函数、主序关系、伴星和行星抽样。

`generateStarSystem(seed: number, options?: SystemOptions): ProceduralSystem`

<!-- exports:start -->

<details><summary>展开 24 个导出名称</summary>

**运行时**

`KROUPA_2001`、`SYSTEM_MODELS`、`bolometricCorrection`、`cummingExpectedGiants`、`daysToYears`、`generateStarSystem`、`imfMeanMass`、`kroupaSampler`、`mainSequence`、`multiplicityFraction`

`planetMassFromRadius`、`planetPeriodS`、`planetRadiusFromMass`、`planetRadiusM`、`sag13ExpectedPlanets`、`samplePlanets`、`seededRandom`

**仅类型**

`MainSequenceStar`、`PlanetClass`、`ProceduralPlanet`、`ProceduralStar`、`ProceduralSystem`、`Random`、`SystemOptions`

</details>

<!-- exports:end -->

<a id="universe-tiers"></a>

### `@dajiaohuang/orbcraft/universe/tiers`

设备档位检测和可由原生外壳覆盖的功能预设。

`resolveUniversePreset(detection: TierDetection | PerformanceTier, override?: PresetOverride): UniversePreset`

<!-- exports:start -->

**运行时**

`UNIVERSE_PRESETS`、`classifyDevice`、`detectPerformanceTier`、`resolveUniversePreset`

**仅类型**

`DeviceHints`、`PerformanceTier`、`PresetOverride`、`TierDetection`、`UniversePreset`

<!-- exports:end -->

<a id="terrain-cube-sphere"></a>

### `@dajiaohuang/orbcraft/terrain/cube-sphere`

立方体球四叉树、带裙边的面片和接入地形流式加载的细节层次管理。

`new CubeSphereLod<T>(options: CubeSphereLodOptions<T>)`

<!-- exports:start -->

<details><summary>展开 27 个导出名称</summary>

**运行时**

`CubeSphereLod`、`boundsOverlap`、`buildCubePatch`、`cubeFaceDirection`、`cubeFaceOf`、`cubeGeometricError`、`cubePatchBytes`、`cubeTileAt`、`cubeTileChildren`、`cubeTileKey`

`cubeTileParent`、`cubeTileShape`、`gridTileHeight`、`selectCubeSphereTiles`、`streamedHeights`

**仅类型**

`CubePatch`、`CubePatchOptions`、`CubeSelection`、`CubeSelectionOptions`、`CubeSphereFrame`、`CubeSphereLodOptions`、`CubeSphereView`、`CubeTile`、`CubeTileShape`、`HeightFunction`

`SelectedCubeTile`、`StreamedHeights`

</details>

<!-- exports:end -->

<a id="gpu-universe"></a>

### `@dajiaohuang/orbcraft/gpu/universe`

WebGL2 宇宙渲染器、着色器片段和行星圆盘交接。

`createUniverseRenderer(canvas: HTMLCanvasElement | OffscreenCanvas, options?: UniverseRendererOptions)`

<!-- exports:start -->

<details><summary>展开 21 个导出名称</summary>

**运行时**

`compositeGLSL`、`createUniverseRenderer`、`patchFragmentGLSL`、`patchVertexGLSL`、`planetDiscForCamera`、`planetLodBlend`、`skyFragmentGLSL`、`starDisplayUniforms`、`starFragmentGLSL`、`starVertexGLSL`

**仅类型**

`DiscPlacement`、`DiscPlanet`、`LodBlend`、`LodBlendOptions`、`StarPoints`、`UniverseFrame`、`UniverseMemory`、`UniversePlanet`、`UniverseRenderStats`、`UniverseRenderer`

`UniverseRendererOptions`

</details>

<!-- exports:end -->

<a id="three-universe"></a>

### `@dajiaohuang/orbcraft/three/universe`

three.js 的相机、星点和行星细节层次适配。

`createThreePlanetLod(planet: UniversePlanet, options?: {keepFrames?: number})`

<!-- exports:start -->

**运行时**

`applyUniverseCamera`、`createThreePlanetLod`、`createThreeStarField`、`placeRelativeToEye`

<!-- exports:end -->
