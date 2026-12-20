# 地形与异步栅格

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

先用一个不对称的网格确认方向。下面的西北角高 8 米，东南角缺测。

```ts
import { defineElevationGrid, sampleElevation } from '@dajiaohuang/orbcraft/terrain/grid'

const grid = defineElevationGrid({
  width: 2, height: 2, bounds: [-1, -1, 1, 1],
  values: Float32Array.of(8, 0, 0, -9999), noData: -9999
})
console.log(sampleElevation(grid, -1, 1, 'nearest'))
```

西北角应读到 8。边界给出采样节点的位置，数组从北到南逐行排列。源文件若按像元外边缘定义范围，先换算为采样中心。海平面值 0 是有效数据。

连续拖动时保留高程源，只更新相机和目标尺寸。编辑地形后更新源版本。只显示最新请求对应的结果，释放弃用的位图。对比自适应网格时，在相同相机下同时记录三角形数与最大高程误差。

<a id="terrain-ts-shade"></a>

## 在 Worker 里给网格上色，不带 WebAssembly（next）

需要整张网格的晕渲和 RGBA 地形色，又不想引入 WebAssembly 时，从 `./terrain/shade` 导入。它只含 TypeScript 内核。

```ts
import {defineElevationPalette, shadeElevationGrid} from '@dajiaohuang/orbcraft/terrain/shade'

const land = defineElevationPalette([[0, [80, 115, 83]], [4500, [230, 230, 223]]])
const grid = {width: 3, height: 3, bounds: [-1.5, -1.5, 1.5, 1.5] as [number, number, number, number],
  values: Float32Array.of(0, 100, 200, 0, 300, 100, -50, 0, -9999), noData: -9999}
const pixels = shadeElevationGrid(grid, {
  radiusM: 6_378_137,
  registration: 'cell',
  palette: land,
  shadeSea: true,
  style: {light: [0.8, 0.8, 1], clamp: [0.35, 1.25]},
})
console.log(pixels.length, pixels.slice(32, 36))
```

3 × 3 的网格得到 36 个字节，缺测的右下角是 `0, 0, 0, 0`，即完全透明。`hillshadeGrid` 从同一入口返回每个高程一个 `Float32Array` 值，缺测处为 `NaN`。`shadeElevationGrid` 返回按行排列、北在上的 `Uint8ClampedArray`。`registration: 'cell'` 表示数值是像元中心，边界是像元外沿，GeoTIFF 栅格用它。默认 `'node'` 表示数值是跨越边界的采样节点。两个函数使用与 `./terrain` 相同的参数和 TypeScript 内核，区别是没有 `backend` 参数，也没有 WASM 路径。入口内部不使用 WebAssembly，所以在 Worker 里也能直接用。

需要与 `hillshade_grid` 内核逐位相同的结果，从 `./terrain` 导入同名函数，它的第三个参数 `backend` 为 `'auto'`、`'wasm'` 或 `'ts'`。0.45 起这条路径是内核的 TypeScript 移植（float32 运算、内核的 libm `cos`），`./terrain` 的 `hillshadeGrid` 和 `shadeElevationGrid` 不再带 WebAssembly，首次加载约从 18.6 kB 降到 4.0 kB gzip。没有 WebAssembly 的环境在 `'auto'` 下仍走 `./terrain/shade` 的 float64 版本，与 0.44 相同，两者相差在 float32 舍入以内。

`shadeSea` 默认关闭，只给不低于海平面的位置做晕渲。打开后海面也有晕渲，适合没有海洋的天体。WASM 内核不支持海面晕渲，所以 `renderTerrain` 在 `shadeSea` 为真时，`'auto'` 会改用 TypeScript，显式要求 `'wasm'` 会抛出错误。

```ts
import {DEFAULT_TERRAIN_STYLE, renderTerrain} from '@dajiaohuang/orbcraft/terrain'

const pixels = renderTerrain(grid, {...frame, style: {...DEFAULT_TERRAIN_STYLE, shadeSea: true}})
```

`frame` 是页面已有的 `TerrainFrame`。

两个入口在 Bun 1.4.4 下的最小打包，自动入口约 43 KB，TypeScript 入口约 4.5 KB，后者不含 WebAssembly 模块。这是专门的体积测试，数字随打包器和版本变化，见[TypeScript 晕渲](../shade-028-typescript.md)。CPU 耗时在一份合成 720 × 360 网格上测过，工作负载和结果见[地形着色测量](../terrain-0280.md)。冷启动投影、浏览器绘制、WASM 与 GPU 吞吐没有测。

Three 球体上的同名选项见[Three 场景](scene.md#three-surface-projection)。

<a id="data-optional-types"></a>

## 高程数据入口的类型边界（next）

`./data` 的声明文件不再引用 `geotiff` 和 `pmtiles`。没有安装这两个对等依赖的宿主，在严格模式下也能用 `./data` 里的 `xyzSource`、`cogSource` 等 API。`./data/geotiff` 与 `./data/pmtiles` 仍使用依赖自带的完整类型，也仍然需要安装它们。

```ts
import {openCog, type CogTiff} from '@dajiaohuang/orbcraft/data'
import {openCog as openFullCog} from '@dajiaohuang/orbcraft/data/geotiff'

const light: CogTiff = await openCog(url)
const full = await openFullCog(url)
```

`light` 是库自带的结构类型 `CogTiff`，覆盖 `getImage`、`getImageCount` 和 `readRasters` 等常用成员。`full` 是 `geotiff` 的 `GeoTIFF`，成员更多。结构类型不含 `readRasters` 的 `pool` 选项，`getGeoKeys()` 的值是 `unknown`，pmtiles 的 header 枚举只给数值。要用这些成员就改从子入口导入，并安装对应依赖。这些边界由类型测试 `tests/unit/data-028-optional.spec.ts` 断言，没有在真实 COG 或 PMTiles 文件上做兼容性对照。详见[数据入口的可选类型](../data-028-optional.md)。

<a id="sea-connectivity"></a>

## 哪些低地与外海相连（next）

海平面降到某个高度时，低于海面的格子不一定都是海。下面的 5 × 3 网格里，东侧有一块比海面低的洼地，被 20 米高的门槛挡住。

```ts
import {globalCellIndex, seaMaskAtLevel, spillLevelsI16} from '@dajiaohuang/orbcraft/terrain/spill'

const heights = Int16Array.of(
  -50, -40, 20, -30, -30,
  -50, -40, 20, -30, -30,
  -50, -40, 20, -30, -30)
const {spill} = spillLevelsI16(heights, 5, 3, {seeds: [globalCellIndex(-170, 80, 5, 3)], wrapX: false})
console.log(Array.from(spill.slice(0, 5)), Array.from(seaMaskAtLevel(spill, 0).slice(0, 5)))
```

应输出 `[-50, -40, 20, 20, 20]` 和 `[1, 1, 0, 0, 0]`。`spill` 是让该格被淹没，并经由全部被淹没的格子与种子相连所需的最低统一水位。封闭洼地得到的是最低出口的 20 米，不是自己的 -30 米，所以水位为 0 时它仍是干的。一次求解后，任意水位的海陆分布都由 `seaMaskAtLevel` 取出。

- 网格是整张高程按行排列，北行在前，西列在前，数值取像元中心，单位米。种子是已知外海的格子编号，`globalCellIndex` 把经纬度换成编号。缺少种子、种子越界或落在缺测格会抛出错误。
- `wrapX` 默认为 `true`，把第一列和最后一列接起来，适合全球经度网格。区域窗口要关掉它，否则两侧的海会在地图边缘相连。跨极点连通要打开 `crossPoles`，且列数必须为偶数。
- 整米的 `Int16Array` 用 `spillLevelsI16`（桶队列，时间与格数成正比），其他数值用 `spillLevels`（堆，多一个对数因子）。前者的有效高程要低于 32767，缺测格返回 -32768，无种子可达的格子返回 32767。
- 连通性按四邻域计算。窄过一格的海峡、只在对角相连的通道、DEM 里没有的堤坝都会被当作封闭。结果是静态水位，不含潮汐、风暴潮、均衡回弹和冰盖变化。
- 开发机上用 Bun 1.4.4 对 4320 × 2160 的合成全球网格计时，Int16 路径约 637 毫秒，浮点路径约 2.83 秒，两者逐格一致。工作负载和核对方法见[海水连通](../ocean-spill.md)。其他设备、浏览器和真实地形没有对照，数字不能当作预期。

<a id="compare-epochs"></a>

## 分帧的古地形与盆地降水位（next）

古地形帧的读取与上色在 `./terrain/epochs`。帧是各自独立发布的模型快照，没有时间插值，也不会用别的系列补缺。读取器校验清单，用清单里的字节数和 SHA-256 核对每个文件，并把解码后的网格放进有字节上限的缓存。

```ts
import {createEpochReader, paintTerrainEpoch} from '@dajiaohuang/orbcraft/terrain/epochs'

const manifest = await (await fetch('/packs/paleo/epochs/manifest.json')).json()
const reader = createEpochReader(manifest, {baseUrl: '/packs/paleo/epochs/'})
try {
  const grid = await reader.load('scotese-100', 361)
  const {pixels, width, height} = paintTerrainEpoch(grid, {radiusM: 6_371_008.8})
  console.log(width, height, pixels.length)
} finally {
  reader.dispose()
}
```

`load` 的第二个参数是想要的网格宽度，读取器选不小于它的最小一层。换成 `Infinity` 读最大层。节点网格 361 × 181 得到 360 × 180 个像元和 `360 × 180 × 4` 个 RGBA 字节，北行在前。已用本仓库样例清单中的 `scotese-100` 核对过这个尺寸，数据文件由宿主托管，不在 npm 包里。`waterOffset` 以米为单位叠加一个相对本帧的水位变化，只用于对比，不是重建结果。没有 `oceanSeeds` 时，所有负地势都显示为水，不推断它与现代海洋是否相连。`exaggeration` 只放大光照用的坡度，不改高程。

`nearestTerrainEpoch(frames, 'scotese', yearsBP)` 在同一系列里取年代最近的一帧，距离相同取较年轻者，超出该系列的年代范围或系列不存在时返回 `undefined`。`terrainBracket(7.5e6, [0, 5e6, 10e6])` 返回 `[5000000, 10000000, 0.5]`，供自己做混合的调用方使用，`terrainCells` 按这个比例在两张网格间取像元平均。共享样例里的帧不应混合。

0.41 起 `terrainCells` 只用 TypeScript 计算，最后一个参数 `backend` 保留但不再起作用。结果与 epoch 内核逐位相同，400 组随机网格的对照见 `tests/unit/native-ports-0410.spec.ts`。热身后 1441 × 721 网格约 3.0 ms，内核约 3.4 ms；带冰盖的 3601 × 1801 网格分别约 32 ms 和 99 ms。只引入 `terrainCells` 时 gzip 约 0.4 kB。

0.42 起 epoch 内核是单独的分块，`./terrain/epochs` 首屏不再带它。`paintTerrainEpoch` 和 `paintEpochCells` 仍按网格大小选用内核，但内核要先加载：在内核加载前，本该用内核的调用先开始加载，这一帧用 TypeScript 参考绘制，字节相同。想从第一帧起就用内核，先 `await loadEpochKernel()`（没有 WebAssembly 时返回 `false`），`createEarthPainter` 在读取帧的同时等它。`epochKernelLoaded()` 报告是否已加载，`setEpochKernelMemory` 在加载前设置的上限会在加载后生效。0.45 起传 `{compile: true}` 会同时异步编译，也可以用 `preloadKernels` 在空闲时预热，见[空闲时预热按需内核](gpu.md#preload-kernels)。

盆地降水位用 `./terrain/basins`。它把封闭水域按种子和门线分成互相独立的水面，再逐个计算面积、体积和露出面积。

```ts
import {basinCurves, basinZones} from '@dajiaohuang/orbcraft/terrain/basins'

const window = {width: 4, height: 2, bounds: [0, 0, 4, 2] as const}
const zones = basinZones(window, new Uint8Array(8).fill(1), [[0.5, 1], [3.5, 1]], [[[2, 0], [2, 2]]])
const heights = Int16Array.of(-80, -60, -40, -20, -80, -60, -40, -20)
const {measure} = basinCurves({...window, heights, zones}, 6_371_008.8)
console.log(Array.from(zones), measure([-50, -30]).map(m => [m.levelM, Math.round(m.areaM2 / 1e6), Math.round(m.exposedM2 / 1e6)]))
```

应输出 `[1, 1, 2, 2, 1, 1, 2, 2]` 和 `[[-50, 49447, 0], [-30, 24724, 24724]]`，面积单位为平方千米。门线只能沿一条经线或纬线，两端应落在陆地或另一条门线上，否则两侧仍然相连。两个种子仍然相连会抛出 `RangeError`，不会悄悄分割。高程值不被改动。`measure` 要为每个分区各给一个水位，面积按球面纬度精确加权，初始水域固定不变，这是降水位情景，不是水流求解。`loadBasinGrid` 读取带校验和的 Int16 高程加 Uint8 分区图集。

<a id="open-paleo"></a>

## 打开古地理图集（next）

`./paleo/explorer` 提供一个自带界面的模态图集。宿主传入数据目录，它按需读取古地形帧、地中海盆地降水位情景和古湖及近现代水域变化，并导出等高线 SVG 或岸线 GeoJSON。

```ts
import {openPaleoExplorer} from '@dajiaohuang/orbcraft/paleo/explorer'

await openPaleoExplorer({
  baseUrl: '/packs/paleo/',
  lang: 'zh',
  series: 'scotese',
  yearsBP: 100_000_000,
  worker: () => new Worker(new URL('./paleo-worker.ts', import.meta.url), {type: 'module'}),
  onPick: ({frame, waterOffset}) => console.log(frame, waterOffset),
})
```

在 `paleo-worker.ts` 里从 `@dajiaohuang/orbcraft/paleo/worker` 导入 `serveEarthAtlas`，在模块里调用一次。没有传 `worker` 时，上色和导出都在主线程完成。工作线程无法启动时会退回主线程，数据请求失败则不会在主线程重试。

- `baseUrl` 指向完整的 `public/packs/paleo/` 镜像。图集按需读取所选系列的清单和分期文件。数据单独部署，界面从清单读取来源、年代说明和许可。
- 带校验和的文件在读取时核对，元数据 JSON 不超过 2 MiB。古地形帧先显示 361 列的预览，再读最大层，换帧时取消上一次请求。
- 地形系列用 `scotese` 或 `paleomist`，用 `yearsBP` 选择年代，`waterOffset` 在 ±200 米内。陆架用 `shelves` 配合 `region` 和 `yearsBP`。`messinian`、`paratethys`、`megachad`、`bonneville`、`agassiz`、`aral` 和 `juye` 用 `stage` 选阶段。`mediterranean` 可独立调节各盆地。
- 只有传了 `onPick` 才出现选用按钮，参数是帧编号和水位偏移。`save` 可替换默认的浏览器下载，`beforeSave` 在点击手势内被调用，参数为 `'svg'` 或 `'geojson'`。传入 `signal` 中止时关闭对话框。
- 等高线 SVG 导出时按约 115 万格上限做最近格采样，文件超过 12 MiB 会抛出 `RangeError`。它不调用平滑，结果只与网格一样细。
- 古地形是 PALEOMAP 和 PaleoMIST 的模型重建，不是测量。PALEOMAP 帧最细一层的文件格距为 0.1°，解释尺度约 1°。界面始终显示每帧的来源和年代说明。地中海降水位是情景计算，完全干涸是极端假设。
- 浏览器交互见 `tests/browser/paleo-explorer.spec.ts`，格心计算、海洋连通和着色的两条后端对照见[年代网格性能](../epoch-native.md)。

React 页面用 [`PaleoButton`](ui.md#react-map-ui)，它在点击后才导入图集，卸载时中止。图集不改宿主的时间、相机和目录。数据部署、来源与适用范围见[古地理图集](../paleo-atlas.md)。

<a id="pixel-inverse"></a>

## 平移时的近似逆投影（next）

拖动地图时每帧都换相机，像素坐标表无法复用，栅格扫描要为每个像素求一次逆投影。默认的 `'exact'` 与 `projection.invert` 逐位相同。连续平移时可以给帧传入 `fastInverse`，换一条更快的近似路径。

```ts
import {renderTerrain} from '@dajiaohuang/orbcraft/terrain'
import {fastInverse} from '@dajiaohuang/orbcraft/terrain/fast-inverse'

const rgba = renderTerrain(grid, {...frame, inverse: dragging ? fastInverse : 'exact'}, layers)
```

`renderTerrain`、`paintSurfaceLayers` 和 `visitProjectedPixels` 都读这个字段。近似只用在行计划的快速区间内，轮廓边缘仍做完整的往返检查。没有行计划的投影始终走精确路径，除非宿主为它注册了[自己的行逆变换](#custom-row-inverse)。

- **单独的入口**（0.42）：`fastInverse` 和 `registerRowInverse` 从 `./terrain/fast-inverse` 引入，`./terrain` 不再导出它们。0.41 从 `./terrain` 引入的代码改一行导入即可。`registerFastInverse`、`PixelInverse` 和 `PixelInverseMethod` 仍在 `./terrain`。整个 `./terrain` 入口因此不带近似路径，见[版本记录](../releases.md)。
- **按需引用**：0.41 起近似路径是单独的模块，只有写出 `fastInverse` 的包才带上它。只用 `'exact'` 的包比 0.40 小约 0.4 kB（`renderTerrain` 首屏 gzip 50,637 → 50,205 B）。字符串 `'fast'` 仍然可用，但要先调用一次 `registerFastInverse(fastInverse)`。未注册时按精确路径绘制，开发构建会提示一次。0.41 试过用 `import()` 懒加载，但 Bun 和 Vite 为动态导入注入的预加载辅助代码比省下的还大，所以没有采用。
- **做法**：先把每个像素的原始逆变换写成单位向量，再用矩阵乘法完成相机旋转。伪圆柱投影的 cos λ、sin λ 沿行递推，每 32 个像素重新取值。方位投影的 sin c / r 和 cos c 用代数式求，方位等距投影除外，仍调用 sin 和 cos。最后由查表的 atan2 取出经纬度，纬度用 atan2(Z, √(X² + Y²))，靠近极点时比 asin Z 稳定。
- **查表 atan2**：表格有 65 项，取最近的结点 c = i / 64，再用 atan c 加上 d − d³/3 + d⁵/5，其中 d = (t − c) / (1 + t c)，|d| ≤ 1/128。截断误差小于 |d|⁷/7 ≈ 2.5×10⁻¹⁶。在 400 万组参数上，它与 `Math.atan2` 最多差 4.4×10⁻¹⁶ rad。
- **误差界**：相对 `'exact'`，纬度、经度和地面距离都在 10⁻⁹° 以内，经同一投影正算回屏幕后的位移在 10⁻⁸ px 以内。`tests/unit/raster-inverse-0400.spec.ts` 用 12 种投影和 12 个相机检查这些界，被访问的像素集合必须相同。
  - 实测在 11 种投影和 16 个相机（1280×720 视口，缩放 0 到 14）上，最大角距 2.2×10⁻¹³ rad，纬度差 1.3×10⁻¹¹°，经度差 4.4×10⁻¹¹°，屏幕位移 7×10⁻¹⁰ px。
  - 换成像素：在 960×540、缩放 3 的帧上，10⁻⁹° 不到 10⁻⁶ px。在 1024 列的全球网格上，它不到 3×10⁻⁹ 格。
  - 估算：向量各分量的舍入和 32 步递推误差约为 10⁻¹⁴，查表 atan2 再加 2×10⁻¹⁵ rad。经度误差要除以 cos φ，扫描只接受 |φ| < 89.99° 的点，最坏也在界内。
- **分瓣地图**（0.41）：分瓣莫尔韦德、古德、博格斯、正弦，以及原始投影带 `rows` 的自定义分瓣布局。精确路径对每个像素查找所在瓣的包围盒，求 λ = λ_row(x − off) + c，再查正算的瓣，并检查正算回来的 x 与原值相差不超过 10⁻⁶（原始单位）。
  - 在伪圆柱投影的一行上，λ 是 x 的仿射函数，正算误差 |x′ − x| 是仿射函数的绝对值，最大值落在端点。所以只在每个瓣的两个端点像素上做这些查找和检查：两端落在同一个包围盒，且前面的包围盒不伸进两端之间；两端的正算瓣相同；正算误差都小于 0.5×10⁻⁶。满足这些条件时，瓣内每个像素都会通过精确路径的检查，结果就是 `λ_row` 自己算出的那个 double。
  - 误差界因此是 0：经纬度逐位相同，访问的像素集合相同。不满足条件的瓣（极点附近的牛顿迭代最松）和原始投影没有 `rows` 的行，逐像素走精确路径。瓣与瓣之间的像素照计划处理：落在缝隙里的直接拒绝，其余交给 `invertPoint`。
  - `tests/unit/raster-inverse-0410.spec.ts` 用 4 种分瓣地图、14 个相机逐位比较，共 386 万个像素。这些帧交给快速路径的 10,502 行、416 万个像素里，没有一个回退到精确路径。单测只要求回退少于 5%。
- **颜色**：采样点只在离格边 10⁻⁹° 以内时才可能落到另一格。基准帧和单测帧的 RGBA 都与 `'exact'` 逐字节相同，但这一点不作保证。分瓣地图的结果逐位相同，颜色也相同。
- **速度**：在 960×540、缩放 3 的平移帧上，相机带纬度的四种地图（自然地球、等积地球、等距圆柱、正射）中，`renderTerrain` 加三个图层快 1.28 到 1.37 倍，`paintSurfaceLayers` 快 1.38 到 1.75 倍。四种分瓣地图只扫描快 1.7 到 2.1 倍，`paintSurfaceLayers` 快 1.1 到 1.7 倍。数据见[版本记录](../releases.md)，基准是 `bun tools/perf/raster-inverse-0400.ts` 和 `raster-inverse-0410.ts`。
- 墨卡托，以及相机纬度为 0 的伪圆柱投影，近似路径的算术与 `invert` 完全相同。默认模式也走这条按行的循环，结果仍逐位相同。这段循环在精确模式下让这些行快约一倍，所以留在默认包里。

<a id="custom-row-inverse"></a>

## 为自定义投影注册行逆变换（next）

库只为内置投影和已注册的部分投影建了行计划。其他投影每个像素都走 `invertPoint`。宿主若知道自己投影的行结构，可以用 `registerRowInverse` 提供一行像素的逆变换，平移帧传入 `fastInverse` 时生效。

```ts
import {renderTerrain} from '@dajiaohuang/orbcraft/terrain'
import {fastInverse, registerRowInverse} from '@dajiaohuang/orbcraft/terrain/fast-inverse'

// 米勒圆柱只绕极轴转：一行的纬度不变，经度是 x 的仿射函数。两端各求一次精确逆变换，中间插值。
const off = registerRowInverse('miller', projection => {
  const [[x0, y0], [x1, y1]] = projection.clipExtent()!, k = projection.scale(), [tx] = projection.translate()
  const from = Math.max(x0, tx - k * Math.PI) + 1, to = Math.min(x1, tx + k * Math.PI) - 1
  return {row(y) {
    if (!(y > y0 + 1 && y < y1 - 1)) return undefined
    const a = projection.invert!([from, y])!, b = projection.invert!([to, y])!
    const span = (b[0] - a[0] + 360) % 360
    return {from, to, run(first, count, width, columns, out) {
      for (let i = 0; i < count; i++) {
        const x = (first + i + .5) * width / columns
        out[2 * i] = a[0] + (x - from) / (to - from) * span
        out[2 * i + 1] = a[1]
      }
    }}
  }}
})
renderTerrain(grid, {...frame, projection: 'miller', inverse: fastInverse}, layers)
```

- 工厂每次扫描调用一次，参数是投影、类型、相机（投影由 `createProjection` 生成且未改动时才有，否则为 `undefined`）和视口。返回 `undefined` 表示整幅图走精确路径。
- `row(y)` 的 `y` 是像素中心的视口坐标。像素中心严格位于 `from` 与 `to` 之间的列交给 `run`，其余列走 `invertPoint`。`run` 把经纬度（度）成对写入 `out`，第 i 对对应中心在 (first + i + .5) · width / columns 的像素。
- 扫描只检查写出的点是否有限、|φ| < 89.99°，不满足的像素交给 `invertPoint`。区间内的像素必须可见，误差由宿主自己保证，库不做往返检查。
- 只有快速方法生效时才调用：`'exact'` 帧从不调用。`registerRowInverse` 返回注销函数。内置投影已有行计划时以内置计划为准。
- 也可以实现自己的 `PixelInverseMethod`：`row(state, …)` 读内置投影的 `RowState`，`plan(…)` 为没有行计划的投影返回行。`name` 参与栅格缓存的键，两个同名的方法必须给出相同的点。

<a id="terrain-streaming-0490"></a>

## 流式分块地形（0.49）

`TerrainStreamer` 每帧做三件事：按屏幕误差选瓦片，先画已经加载的部分，再按优先级请求缺少的瓦片。行星半径必须显式给出，位置使用 `surfacePosition` 的天体固连坐标（米）。

```ts
import {TerrainStreamer, streamingViewAt} from '@dajiaohuang/orbcraft/terrain/streaming'
import {rgbDemTileSource, streamedTileBytes} from '@dajiaohuang/orbcraft/terrain/stream-sources'

const radiusM = 6_371_000
const streamer = new TerrainStreamer({
  source: rgbDemTileSource({url: 'https://example.org/dem/{z}/{x}/{y}.png', encoding: 'terrarium', maxLevel: 14}),
  radiusM, sizeOf: streamedTileBytes, onTile: () => requestRedraw(),
})
const frame = streamer.update(streamingViewAt(radiusM, 8, 46, 30_000, canvas.height))
for (const tile of frame.tiles) draw(tile.bounds, tile.data)
```

- **细节层级**。屏幕误差 ρ = ε·h / (2·d·tan(θ/2))，ε 是该层的几何误差，d 是相机到瓦片最近点的距离。ρ 超过 `maxScreenError`（默认 2 像素）就细分。默认几何误差与 Cesium 高度图地形相同：2πR·0.25/(样本数·根列数)/2^层级。优先细分误差最大的瓦片，选中数超过 `maxTiles`（默认 256）时停止，并在 `budgetLimited` 里报告。地平线后面的瓦片按最低球面剔除，视锥剔除由渲染端的 `cull` 提供。不知道起伏范围时默认按 [0, 0] 计算，应传入该天体的最低点和最高点。
- **回退与覆盖**。缺少的瓦片先用已加载的最近祖先代替，`fallback` 为 `true`。祖先瓦片会先加载，粗层优先。画面上的瓦片互不重叠。`complete` 表示所有想要的瓦片都已按目标细节显示，或者确认不存在。
- **取消与失败**。视角移开后，`update` 取消不再需要的加载，次数记在 `cancelled` 里。失败的瓦片按 1 s 起、翻倍、上限 60 s 的间隔等待后再请求，`retryFailed()` 立即重试。
- **数据源**。`rgbDemTileSource`、`quantizedMeshTileSource`、`cogTileSource` 分别读取图片高程、Cesium 地形和 COG 窗口。也可以自己实现 `fetch` 和 `decode`，此时字节会写入持久层。只实现 `load` 时不写持久层。

在同一台机器上用合成输入测量，命令为 `bun tests/bench/terrain-data-0490.ts`。数字见 0.49 发行说明。解码目前在主线程进行，单块 256² Terrarium 约 2 ms。0.50 起解码可以交给 Worker，见下一节。

<a id="terrain-dataset-error-0500"></a>

## 数据集自己的几何误差与 Worker 解码（0.50）

默认几何误差按 65 个样本宽的 Cesium 高度图计算。256 或 512 像素的 Terrarium 图片每层精细得多，按默认值会请求过细的瓦片。
数据源可以带上自己的误差，`lod.geometricError` 仍然优先。两项都不给时选出的瓦片与 0.49 相同。

```ts
import {geometricErrorTable, levelGeometricError, measureGeometricError} from '@dajiaohuang/orbcraft/terrain/streaming'
import {rgbDemTileSource} from '@dajiaohuang/orbcraft/terrain/stream-sources'
import {createTileDecoder} from '@dajiaohuang/orbcraft/data/decode-worker'

const decoder = createTileDecoder()
const source = rgbDemTileSource({url: 'https://example.org/dem/{z}/{x}/{y}.png', encoding: 'terrarium', maxLevel: 14,
  tileSamples: 256, decoder}) // 或 geometricError: geometricErrorTable([...元数据里的每层误差])
const error = levelGeometricError({radiusM: 6_371_000, tileSamples: 256})
console.log(source.tileSamples, error(0), measureGeometricError)
```

`levelGeometricError` 取默认参数时就是 `selectTiles` 的默认误差。`measureGeometricError(coarse, fine)` 把粗网格双线性插值到细网格节点上，返回最大高差（米），
量几块瓦片就能得到一张 `geometricErrorTable`。`quantizedMeshTileSource` 也接受 `decoder`；`rgbDemTileSource` 给了 `decodeImage` 时仍用它。
COG 窗口的样本数随请求变化，`cogTileSource` 只接受显式的 `geometricError`。

Bun 1.4.4、i9-14900KF 上解码 64 块 256² Terrarium（`bun tests/perf/decode-worker-0500.ts`，3 次中位数，两边结果逐值相同）：
页面上 53.3 ms（每块 0.83 ms），4 个 Worker 26.1 ms。Bun 的解压本身是异步的，页面最长连续占用只从 3.7 ms 降到 2.3 ms；浏览器的主线程占用尚未测量。

<a id="terrain-shade-async-0500"></a>

## 不阻塞页面的晕渲（0.50）

`shadeElevationGridAsync` 把网格按行切成带，每带多带上下各一行，交给 Worker 或者分到多个任务里。结果与 `./terrain/shade` 的 `shadeElevationGrid` 逐字节相同。

```ts
import {shadeElevationGridAsync} from '@dajiaohuang/orbcraft/terrain/shade-async'

const controller = new AbortController()
const pixels = await shadeElevationGridAsync(grid, {radiusM: 6_378_137, registration: 'cell'}, {signal: controller.signal})
```

`workers: false` 时留在页面，每带之间让出一次。Worker 启动失败时自动退回页面，`shadeElevationGridReport` 报告实际用了哪种方式。
它对应的是 float64 的 `./terrain/shade`，不是 `./terrain` 里 `backend: 'auto'` 的 float32 内核。

Bun 1.4.4、i9-14900KF，2048×1024，5 次中位数（`bun tests/perf/shade-async-0500.ts`）：

| 方式 | 总耗时 ms | 页面最长连续占用 ms |
| --- | ---: | ---: |
| `shadeElevationGrid`（同步） | 52.3 | 52.3 |
| 分带，留在页面 | 82.2 | 6.1 |
| 分带，Worker | 19.4（首次 54.0，含启动） | 0.5 |

<a id="terrain-missing-0490"></a>

## 缺测与填补（0.49）

填补出来的值是估计，不是测量。`fillVoids` 总是返回新数组，同时给出 `filled` 掩膜（插值的格为 1）和一句可以直接放进图例或导出说明的 `label`。

```ts
import {fillVoids} from '@dajiaohuang/orbcraft/terrain/missing'

const result = fillVoids(values, width, height, {method: 'laplacian', nodata: -32768, maxDistance: 16})
console.log(result.label)
```

- `idw`（默认）用空洞边缘最近的 12 个有效样本做反距离加权（Shepard 1968），幂次为 2。常数场填补后仍是常数。
- `laplacian` 求经过空洞边缘的调和曲面，用超松弛迭代，以 IDW 结果为初值，收敛到最大改变量小于 0.001。平面填补后仍是平面，大空洞内部比 IDW 平坦。
- `maxDistance` 以外的格（8 邻域步数）保持缺测，数量计入 `unfilledCount`，`label` 也会写明。`missingMask` 把非有限值、nodata（也按 float32 舍入后比较）和超出 `validRange` 的值标为缺测。单位换算见 `./data/units`。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="terrain-streaming"></a>

### `@dajiaohuang/orbcraft/terrain/streaming`

分块方案、按屏幕误差选择细节层级，以及负责请求、缓存和回退的流式加载器。

`selectTiles(view: StreamingView, options: LodOptions): LodSelection`

<!-- exports:start -->

<details><summary>展开 24 个导出名称</summary>

**运行时**

`TerrainStreamer`、`geographicTiling`、`geometricErrorTable`、`levelGeometricError`、`measureGeometricError`、`parseTileKey`、`selectTiles`、`streamingViewAt`、`tileChildren`、`tileKey`

`tileParent`、`webMercatorTiling`

**仅类型**

`LevelGeometricErrorOptions`、`LodOptions`、`LodSelection`、`SelectedTile`、`StreamedTile`、`StreamingView`、`TerrainFrame`、`TerrainStreamerDiagnostics`、`TerrainStreamerOptions`、`TerrainTileSource`

`TileAddress`、`TilingScheme`

</details>

<!-- exports:end -->

<a id="terrain-stream-sources"></a>

### `@dajiaohuang/orbcraft/terrain/stream-sources`

流式地形的数据源：RGB 高程图片、quantized-mesh 和 COG 窗口。网络请求带退避重试并报告状态。

`rgbDemTileSource(options: RgbDemTileSourceOptions): TerrainTileSource<DemTileData>`

<!-- exports:start -->

**运行时**

`cogTileSource`、`quantizedMeshTileSource`、`rgbDemTileSource`、`streamedTileBytes`、`tileUrl`

**仅类型**

`CogTileSourceOptions`、`DemTileData`、`NetworkTileSourceOptions`、`QuantizedMeshTileData`、`QuantizedMeshTileSourceOptions`、`RgbDemTileSourceOptions`

<!-- exports:end -->

<a id="terrain-missing"></a>

### `@dajiaohuang/orbcraft/terrain/missing`

缺测掩膜，以及标注插值来源的 IDW 和拉普拉斯填补。输入数组不会被修改。

`fillVoids(values: ArrayLike<number>, width: number, height: number, options?: VoidFillOptions): VoidFillResult`

<!-- exports:start -->

**运行时**

`countMask`、`fillGridVoids`、`fillVoids`、`missingMask`

**仅类型**

`MissingMaskOptions`、`VoidFillMethod`、`VoidFillOptions`、`VoidFillProvenance`、`VoidFillResult`

<!-- exports:end -->

<a id="terrain-grid"></a>

### `@dajiaohuang/orbcraft/terrain/grid`

定义网格、查询高程、记录局部更改。保留 noData，连续高程可插值，类别值取最近样本。

`recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid`

**运行时**

`bilinearAt`、`bitmaskBit`、`countSetBits`、`decodeInt16Grid`、`defineElevationGrid`、`gridEditRuns`、`recordGridEdit`、`sampleElevation`、`unpackBitmask`

**仅类型**

`ElevationGrid`、`ElevationGridView`、`GridRegion`、`GridRun`

<a id="terrain-martini"></a>

### `@dajiaohuang/orbcraft/terrain/martini`

从高程样本生成自适应网格。先以相同输入比较误差容限和三角形数量。

`adaptiveTerrainMesh(values: Float32Array, gridSize: number, maxErrorM: number): { vertices: Uint16Array; triangles: Uint32Array; }`

**运行时**

`adaptiveTerrainMesh`

<a id="terrain-shade"></a>

### `@dajiaohuang/orbcraft/terrain/shade`

不带 WebAssembly 的网格晕渲与着色。适合在 Worker 或体积敏感的页面里使用。

`shadeElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions): Uint8ClampedArray`

**运行时**

`defineElevationPalette`、`hillshadeGrid`、`hillshadeLight`、`registerElevationPalette`、`shadeElevationGrid`、`unregisterElevationPalette`

**仅类型**

`ElevationGridView`、`ElevationPalette`、`HillshadeGridOptions`、`HillshadeStyle`、`ShadeElevationGridOptions`

<a id="terrain-shade-async"></a>

### `@dajiaohuang/orbcraft/terrain/shade-async`

`./terrain/shade` 的异步版本，按行分带交给 Worker 或分任务执行，像素逐字节相同。见[不阻塞页面的晕渲](#terrain-shade-async-0500)。

`shadeElevationGridAsync(grid: ElevationGridView, options: ShadeElevationGridOptions, async?: ShadeAsyncOptions): Promise<Uint8ClampedArray>`

<!-- exports:start -->

**运行时**

`releaseShadeWorkers`、`shadeElevationGridAsync`、`shadeElevationGridReport`

**仅类型**

`ShadeAsyncOptions`、`ShadeAsyncReport`、`ShadeElevationGridOptions`

<!-- exports:end -->

<a id="terrain"></a>

### `@dajiaohuang/orbcraft/terrain`

组合高程、网格、投影缓存和晕渲。相机变化后重新评估投影，避免重复读取源数据。

`createProjection` 生成且之后未改动的投影，栅格扫描按行求逆：五种内置投影、已注册的莫尔韦德，以及 0.32 起已注册的方位等距、方位等积、球极平面、心射和分瓣莫尔韦德。每行只解一次与行有关的量，轮廓外的像素直接跳过，靠近轮廓和接缝的像素仍做完整的往返检查。结果与逐像素的 `projection.invert` 逐位相同。

使用五种内置投影时，`renderTerrain` 和 `paintSurfaceLayers` 默认共享最近一个视角的像素坐标表。首次绘制直接计算，第二次连续绘制同一视角时建表，后续帧复用。缓存上限为 16 MiB，视口、输出尺寸、相机或投影变化时失效。每次绘制仍会读取当前图层数据。自定义投影不使用这份共享缓存。需要独立管理内存时可向 `renderTerrain` 传入自己的 `RasterProjectionCache`。

`recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid`

`visitGridSlopes` 接收 `resolveHillshadeGrid` 返回的设置，依次报告每格向东、向北的坡度（米/米）。缺测点返回 `NaN`。可选水位只在显示时抬高水下地形，源数据保持不变。

<!-- exports:start -->

<details><summary>展开 104 个导出名称</summary>

**运行时**

`DEFAULT_TERRAIN_STYLE`、`DETAIL_HILLSHADE`、`RELIEF_HILLSHADE`、`RasterProjectionCache`、`adaptiveTerrainMesh`、`archipelagoPalette`、`bandFirstRow`、`basaltPalette`、`bilinearAt`、`bitmaskBit`

`cellBathymetry`、`coastDistance`、`connectedOcean`、`countSetBits`、`cubeDirection`、`decodeCoast`、`decodeInt16Grid`、`defineElevationGrid`、`defineElevationPalette`、`detailIcePalette`

`detailLandPalette`、`detailOceanPalette`、`detailPixels`、`elevationColor`、`elevationPalette`、`elevationPaletteNames`、`encodeCoast`、`floodFill`、`fusedHeight`、`generateTerrain`

`greenLawAmplitude`、`gridEditRuns`、`hillshadeFactor`、`hillshadeGrid`、`hillshadeGridInto`、`hillshadeLight`、`hillshadeShade`、`icePalette`、`nodeId`、`packElevationPalette`

`packHillshade`、`packedElevationColor`、`paintSurfaceLayers`、`rasterCoast`、`recordGridEdit`、`registerElevationPalette`、`registerFastInverse`、`registerTerrainGenerator`、`reliefPalette`、`renderElevationPalette`

`renderElevationPaletteSliced`、`renderTerrain`、`resolveHillshadeGrid`、`sampleElevation`、`sampleTerrain`、`scalarPaletteTable`、`selectCubeLod`、`shadeElevationGrid`、`shadeTerrainCells`、`shadeTerrainPoints`

`shadedChannel`、`solitaryRunup`、`surfaceBatch`、`surfacePainter`、`terrainGenerator`、`terrainGeneratorIds`、`unpackBitmask`、`unregisterElevationPalette`、`unregisterTerrainGenerator`、`visitGridSlopes`

`visitProjectedPixels`、`visitProjectedRows`、`waterLevelBand`、`writeElevationColor`、`writeShadedElevationColor`

**仅类型**

`BathymetrySource`、`CellBathymetry`、`CellBathymetryOptions`、`CubeNode`、`CustomRowPlan`、`DetailPixelsOptions`、`ElevationGrid`、`ElevationGridView`、`ElevationPalette`、`ElevationPaletteRequest`

`GridBand`、`GridRegion`、`GridRun`、`HillshadeGridOptions`、`HillshadeStyle`、`PaletteColor`、`PixelInverse`、`PixelInverseMethod`、`ResolvedHillshadeGrid`、`RowRun`

`RowState`、`ShadeElevationGridOptions`、`TerrainBackend`、`TerrainFrame`、`TerrainGenerator`、`TerrainRecipe`、`TerrainShadeOptions`、`TerrainStyle`、`Vec3`

</details>

<!-- exports:end -->

<a id="terrain-cell-window"></a>

### `@dajiaohuang/orbcraft/terrain/cell-window`

`snapWindow(columns, rows, range, {maxCells})` 把经纬范围向外对齐到格边。`cropCells` 按相同规则读取格心数据，跨日界线时从西向东接续。超出预算时，输出覆盖整个窗口，每格取其中心所在的源格。用 `stride` 报告两个方向的实际取样间隔。详见[格心裁切](../cell-window.md)。

<!-- exports:start -->

<details><summary>展开 20 个导出名称</summary>

**运行时**

`centreIndices`、`cropCells`、`fitCells`、`globalBounds`、`normalizeRange`、`pickCells`、`snapWindow`、`spanExtent`、`visibleGeographicWindow`

**仅类型**

`CellRaster`、`CellSnap`、`CellSpan`、`CellWindow`、`CellWindowOptions`、`GeographicWindow`、`NumericArray`、`VisibleProjector`、`WindowBounds`、`WindowRangeCheck`

`WindowRangeError`

</details>

<!-- exports:end -->

<a id="terrain-cell-bathymetry"></a>

### `@dajiaohuang/orbcraft/terrain/cell-bathymetry`

`cellBathymetry(source, target, {radiusM})` 统计粗格内细网格隐藏的水深：湿区和陆架占比、陆架代表深度、到海岸的距离和坡度。行星半径必须显式给出，深度以 `seaLevelM` 以下的正米数表示，没有对应样本的格为 `NaN`。`coastDistance` 给出每个湿样本到最近干样本边缘的距离（米，在各干样本的局部平面内精确计算，全球源数据按经度回绕），`greenLawAmplitude` 按格林定律把振幅从一个深度带到另一个深度，`solitaryRunup` 按 Synolakis (1987) 估算孤立波爬高并标出破碎。只读源数据，不读写模拟状态。依据和误差见[地形性能 0.29](../terrain-perf-0290.md)。

<!-- exports:start -->

**运行时**

`cellBathymetry`、`coastDistance`、`greenLawAmplitude`、`solitaryRunup`

**仅类型**

`BathymetrySource`、`CellBathymetry`、`CellBathymetryOptions`

<!-- exports:end -->

<a id="terrain-epochs"></a>

### `@dajiaohuang/orbcraft/terrain/epochs`

读取按年代分帧的地形快照并上色。帧彼此独立，高程是相对该帧海面的米，冰盖厚度是另一层。不会拿其他系列补缺，也不推断现代海岸。

`createEpochReader(manifest: {version: number; frames: readonly TerrainEpoch[]}, options: Omit<AtlasReadOptions, 'signal'> & {maxBytes?: number})`

<!-- exports:start -->

<details><summary>展开 17 个导出名称</summary>

**运行时**

`EPOCH_WASM_MIN_CELLS`、`createEpochReader`、`decodeIceGrid`、`epochKernelLoaded`、`epochKernelStats`、`loadEpochKernel`、`nearestTerrainEpoch`、`paintEpochCells`、`paintTerrainEpoch`、`setEpochKernelMemory`

`terrainBracket`、`terrainCells`、`terrainWaterOffset`

**仅类型**

`EpochCells`、`EpochPaintOptions`、`TerrainEpoch`、`TerrainEpochGrid`

</details>

<!-- exports:end -->

<a id="terrain-basins"></a>

### `@dajiaohuang/orbcraft/terrain/basins`

把封闭水域分成互相独立的水面，再按给定水位量出面积、体积和露出面积。这是情景计算，不改动高程，也不求水流。

`basinZones(grid: BasinWindow, wet: ArrayLike<number>, seeds: readonly BasinPoint[], gates?: readonly (readonly [BasinPoint, BasinPoint])[]): Uint8Array`

**运行时**

`basinCell`、`basinCurves`、`basinZones`、`loadBasinGrid`、`rowCellAreas`

**仅类型**

`BasinAsset`、`BasinGrid`、`BasinMeasure`、`BasinPoint`、`BasinWindow`

<a id="terrain-spill"></a>

### `@dajiaohuang/orbcraft/terrain/spill`

计算每个格子被淹没并与外海相连所需的最低统一水位，一次求解可取出任意水位的海陆分布。四邻域连通，静态水位。

`spillLevelsI16(elevation: Int16Array, width: number, height: number, options: SpillOptions): SpillResultI16`

**运行时**

`downsampleSpillI16`、`globalCellIndex`、`seaMaskAtLevel`、`SPILL_NODATA_I16`、`SPILL_UNREACHED_I16`、`spillLevels`、`spillLevelsI16`

**仅类型**

`SpillOptions`、`SpillResultF64`、`SpillResultI16`

<a id="paleo-navigation"></a>

### `@dajiaohuang/orbcraft/paleo/navigation`

只加载年代和区域选择逻辑。`chooseEpoch(2_000_000)` 落在冰期和深时帧之间的空档，`represents` 为 `false`。显示 `notice.zh` 或 `notice.en`，保留主图年代。`chooseAtlasRegion([-113, 40.5], 15_000)` 可为博纳维尔湖选择普罗沃阶段。把返回的 `open` 传给图集，详见[年代选择](../paleo-epoch-choice.md)。

<!-- exports:start -->

<details><summary>展开 27 个导出名称</summary>

**运行时**

`PALEO_PACK_COVERAGE`、`PALEO_REGION_COVERAGE`、`atlasDestinations`、`chooseAtlasRegion`、`chooseAtlasRegions`、`chooseEpoch`、`epochAgeLabel`、`epochChoiceText`、`inAtlasBounds`、`isAtlasMode`

`nearestShelfIndex`、`readAtlasTarget`、`shelfYearsBP`

**仅类型**

`AtlasMode`、`AtlasRegionBasis`、`AtlasRegionChoice`、`AtlasRegionCoverage`、`AtlasRegionFit`、`AtlasRegionOptions`、`AtlasRegionQuery`、`AtlasRegionStage`、`AtlasTarget`、`EpochChoice`

`EpochChoiceKind`、`EpochChoiceOptions`、`EpochCoverage`、`EpochText`

</details>

<!-- exports:end -->

<a id="paleo-atlas"></a>

### `@dajiaohuang/orbcraft/paleo/atlas`

古地理图集使用的上色与导出内核，可放在主线程，也可交给工作线程。数据目录由宿主提供。传入 `worker` 工厂时使用独立线程，工作线程无法启动才退回主线程。

`createEarthAtlas(worker?: () => Worker)`

<!-- exports:start -->

<details><summary>展开 39 个导出名称</summary>

**运行时**

`PALEO_PACK_COVERAGE`、`PALEO_REGION_COVERAGE`、`atlasDestinations`、`atlasJson`、`chooseAtlasRegion`、`chooseAtlasRegions`、`chooseEpoch`、`createEarthAtlas`、`createEarthPainter`、`earthTexture`

`epochAgeLabel`、`epochCaption`、`epochChoiceText`、`epochForceBed`、`inAtlasBounds`、`isAtlasMode`、`nearestShelfIndex`、`paleoOceanSeeds`、`readAtlasTarget`、`shelfYearsBP`

**仅类型**

`AtlasMode`、`AtlasRegionBasis`、`AtlasRegionChoice`、`AtlasRegionCoverage`、`AtlasRegionFit`、`AtlasRegionOptions`、`AtlasRegionQuery`、`AtlasRegionStage`、`AtlasTarget`、`EarthRaster`

`EarthRequest`、`EpochChoice`、`EpochChoiceKind`、`EpochChoiceOptions`、`EpochCoverage`、`EpochManifest`、`EpochSettings`、`EpochText`、`TerrainEpoch`

</details>

<!-- exports:end -->

<a id="paleo-worker"></a>

### `@dajiaohuang/orbcraft/paleo/worker`

在宿主自己的同源工作线程入口里调用一次 `serveEarthAtlas()`，返回的函数停止服务并释放缓存。导入本身不注册任何处理器。

**运行时**

`serveEarthAtlas`

<a id="paleo-explorer"></a>

### `@dajiaohuang/orbcraft/paleo/explorer`

打开自带界面的古地理图集，返回的 Promise 在对话框关闭后完成。需要浏览器文档环境，不修改宿主的时间、相机和目录。

`openPaleoExplorer(options: PaleoExplorerOptions): Promise<void>`

**运行时**

`openPaleoExplorer`

**仅类型**

`AtlasMode`、`EpochSettings`、`PaleoExplorerOptions`

<a id="render-worker"></a>

### `@dajiaohuang/orbcraft/render/worker`

传输场景和任务，按请求版本筛选返回值。重用场景时要递增已变化的数据版本。next 提供[稀疏样式补丁与重同步](../worker-028-scenes.md)和[请求取消、失败及恢复](../worker-0280-lifecycle.md)。

<details><summary>展开 31 个导出名称</summary>

**运行时**

`coordinateTransfer`、`Generation`、`isPackedCoordinates`、`KeyedGenerations`、`LatestFrameScheduler`、`LatestRequestGate`、`NewestResultGate`、`packCoordinates`、`retainedWorkerSceneLimit`、`serveWorkerRpc`

`unpackCoordinates`、`WorkerPool`、`WorkerRpc`、`WorkerSceneDecoder`、`WorkerSceneEncoder`

**仅类型**

`CoordinateTransfer`、`FrameDiagnostic`、`LatestFrameOptions`、`PackCoordinatesOptions`、`PackedCoordinates`、`RpcEndpoint`、`RpcListen`、`ServeWorkerRpcOptions`、`WorkerCallOptions`、`WorkerPoolOptions`

`WorkerRpcContext`、`WorkerRpcOptions`、`WorkerRpcReply`、`WorkerSceneCacheOptions`、`WorkerScenePatch`、`WorkerSceneUpdate`

</details>

<a id="raster"></a>

### `@dajiaohuang/orbcraft/raster`

主线程管理地图栅格请求。首次绘制后再加载次要细节，释放不再显示的结果。

`createMapRaster<P = unknown>(worker: RasterPort): MapRaster<P>`

**运行时**

`afterFirstPaint`、`createMapRaster`、`preloadKernels`、`runAfterFirstPaint`

**仅类型**

`AfterPaintOptions`、`KernelPreloader`、`MapRaster`、`PreloadKernelsOptions`、`RasterFrame`、`RasterPort`、`RasterProjection`、`RasterRequest`、`RegionRasterLayer`、`RegionRasterOutline`

`RegionRasterParams`

<a id="raster-worker"></a>

### `@dajiaohuang/orbcraft/raster/worker`

在专用 Worker 中安装地图栅格服务。由宿主打包 Worker 并负责启动与终止。

`serveMapRaster<D, P = unknown>(service: MapRasterService<D, P>, scope?: RasterScope): void`

**运行时**

`serveMapRaster`

**仅类型**

`MapRasterService`、`RasterDraw`、`RasterDrawn`、`RasterHit`、`RasterProjection`、`RasterRequest`、`RasterScope`

<a id="raster-regions"></a>

### `@dajiaohuang/orbcraft/raster/regions`

在 Worker 中绘制区域底图。高频悬停和选中状态可由主线程叠加。

0.38 起，按容差排序细节层级不再带入区域 WASM，Worker 脚本 gzip 从 46.4 kB 降到 32.5 kB，画出的帧不变（见 `createRegionPainter`）。

`serveRegionRaster(options?: RegionRasterOptions, scope?: RasterScope): void`

**运行时**

`serveRegionRaster`

**仅类型**

`RegionRasterData`、`RegionRasterLayer`、`RegionRasterOptions`、`RegionRasterOutline`、`RegionRasterParams`

<a id="terrain-value-noise"></a>

### `@dajiaohuang/orbcraft/terrain/value-noise`

由种子生成示意高程网格。适合演示和测试，计算结果不具备测绘精度。

0.41 起生成器是 production 内核 `generate` 的 TypeScript 移植，高程与内核逐位相同，见 `tests/unit/value-noise-0410.spec.ts`。入口 gzip 从 14.6 kB 降到 0.8 kB。768 段网格热身后约 38 ms，内核约 29 ms。0.42 把每行的纬向项提到行外，并在相邻点落在同一格时沿用八个角点的哈希，约 27.5 ms，入口 gzip 约 1.2 kB。新导出的 `valueNoiseHeight(x, y, z, seed)` 返回单位向量 (x, y, z) 处的高程，单位为米。

**运行时**

`valueNoiseGenerator`、`valueNoiseHeight`、`valueNoiseTerrain`

**仅类型**

`ValueNoiseRecipe`

<a id="terrain-fast-inverse"></a>

### `@dajiaohuang/orbcraft/terrain/fast-inverse`

平移帧的近似逆投影 `fastInverse` 和宿主的行逆变换 `registerRowInverse`（0.42 从 `./terrain` 移到这里）。用法见[平移时的近似逆投影](#pixel-inverse)和[注册行逆变换](#custom-row-inverse)。帧类型、`registerFastInverse` 和栅格函数仍在 `./terrain`。

<!-- exports:start -->

**运行时**

`fastInverse`、`registerRowInverse`

**仅类型**

`RowInverseFactory`

<!-- exports:end -->

<a id="native"></a>

### `@dajiaohuang/orbcraft/native`

探查 WebAssembly 支持、选择内核或按 URL 编译模块。需要实际执行和对照计算后才能判断目标设备上的可用性及收益。

`nativeKernels` 的 `fallback` 写明每个内核在哪些函数里已换成 TypeScript。0.41 起 `terrainCells`、`valueNoiseTerrain`、水文网格（`analyzeDrainage` 等）、区域吸附与相交、显著度与弧编码都不再加载 WebAssembly。0.42 起 `illustrativeClimate` 也不再加载，epoch 内核改为按需加载的分块（`loading: 'lazy'`）。对应的 crate 保留为对照基准。

<!-- exports:start -->

**运行时**

`compileWasmUrl`、`hasWasm`、`nativeKernels`

**仅类型**

`KernelBackend`、`NativeKernel`

<!-- exports:end -->
