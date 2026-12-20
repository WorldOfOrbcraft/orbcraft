# GPU 投影

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

先判断当前公式是否有 GPU 逆解。以下按需加载 Hammer 公式。

```ts
import { hasGlslInverse, loadGlslInverse } from '@dajiaohuang/orbcraft/gpu'

const id = 'hammer'
const inverse = hasGlslInverse(id) ? await loadGlslInverse(id) : undefined
console.log(inverse ? 'GLSL' : 'CPU')
```

这里应得到 GLSL。加载模块后仍需在目标设备编译着色器并绑定参数。切换投影时丢弃迟到的旧模块。没有逆解、编译失败或上下文丢失时切回 CPU。

用相同相机比较画心、轮廓内外和接缝两侧的采样。经度误差按 360° 环绕计算，极点应比较空间方向。GPU 逆解只处理像素到地理位置的映射，矢量拾取仍需与当前画面同步。

## 把栅格画在平面地图上（next）

`createGpuMapLayers` 在一块专用画布上，用上面的逆解逐像素找到球面位置，再按顺序采样并合成若干栅格图层。下面的例子叠加一张全球影像和一张跨日界线的蒙版。

```ts
import {createGpuMapLayers, hasGlslInverse, loadGlslInverse} from '@dajiaohuang/orbcraft/gpu'

const id = 'equal-earth'
const inverse = hasGlslInverse(id) ? await loadGlslInverse(id) : undefined
const layers = inverse && createGpuMapLayers(canvas, inverse, {
  onFallback: reason => console.warn(reason),
  onRestored: () => draw(),
})
layers?.setLayers([
  {id: 'imagery', raster: {width, height, data}, bounds: [-180, -90, 180, 90]},
  {id: 'mask', raster: bitmap, bounds: [170, -20, 190, 20], opacity: 0.6},
])
canvas.width = Math.round(cssWidth * devicePixelRatio)
canvas.height = Math.round(cssHeight * devicePixelRatio)
layers?.render({longitude: 0, latitude: 0, zoom: 1}, {width: cssWidth, height: cssHeight})
```

`data` 是直通 alpha 的 RGBA8 像素，第 0 行在北。`bitmap` 可以是 `ImageBitmap` 或画布。`bounds` 是栅格最外沿的经纬度，顺序为西、南、东、北。跨日界线时把东边界写成大于 180 的值。画布像素尺寸由调用方设置，`render` 的视口使用 CSS 像素。`render` 画了返回 `true`，相机、视口、图层都没变化时返回 `false`。

只改了一小块像素时，原地写入数据后只重传这一块。

```ts
data.set(patch, offset)
layers?.invalidate('imagery', {x: 0, y: 0, width: 64, height: 64})
layers?.render(camera, viewport)
```

不带矩形的 `invalidate` 和 `ImageBitmap`、画布来源都会整张重传。栅格对象不变而内容被整体替换时，改 `revision`。同一个栅格对象换新的图层对象不会重传，相同尺寸的新数组会复用纹理存储。

### 画布与上下文独占

- 一块画布只能有一个 `createGpuMapLayers`。它会取得画布的 `webgl2` 上下文，并在 `dispose()` 之前独占。同一画布第二次创建返回 `undefined`，原因为 `'canvas-in-use'`。
- 画布已被取得 2D 或其他类型的上下文时，也返回 `undefined`，原因为 `'no-webgl2'`。浏览器不允许同一画布更换上下文类型，所以 CPU 回退要放在另一块 2D 画布上，不要在这块画布上再取 `2d`。
- 不要把 `ThreeCanvas` 或其他渲染器的画布交给它。它们各自持有上下文。
- 一个页面能同时存在的 WebGL 上下文数量有限，具体上限随浏览器而异。多块地图要共用画布，或在不再显示时调用 `dispose()`。`dispose()` 删除它创建的全部纹理、程序和监听器，可重复调用，之后所有调用都是空操作。
- 回退原因共三种。`'no-webgl2'` 和 `'canvas-in-use'` 发生在创建时。`'gpu-error'` 发生在着色器编译失败，或绘制过程抛出异常，此时 `status` 变为 `'failed'`，资源被释放，`render` 返回 `false`，需要改走 CPU 的 `invertPoint`。
- 上下文丢失时 `status` 为 `'lost'`，恢复后回调 `onRestored`，在回调里补画一帧即可从调用方仍持有的栅格重建资源。它不复制栅格，丢失期间不要释放这些数据。

### 限制与测量范围

- 没有 mipmap。栅格缩小到远小于 2:1 时会混叠，需要时自己准备分级并拆成几个图层。
- 纬向按行线性排列，只接受等经纬栅格。Web 墨卡托瓦片要先重采样。
- `Camera.bearing` 被 `inverseUniforms` 忽略，所以这里也不支持罗盘旋转。
- 只接受 RGBA8。高程等浮点栅格没有接入，仍走 Three 表面或 CPU。
- 不检查 `gl.getError`。没有按视口裁剪图层。标为可见但完全在视口外的栅格仍占用纹理单元。
- 已有的验证是模拟的 WebGL 2 上下文单元测试，一次无头 Chromium 加 SwiftShader 的像素对照，以及在一台 Windows 机器上的耗时测量。其他浏览器、驱动和移动 GPU 没有测。耗时数字见 [GPU 栅格图层测量](../gpu-0280.md)，不要当作其他设备的预期。

## 与 Three 表面的分工

球面上的 GPU 地形和叠加层在 Three 材质里绘制，见[Three 场景](scene.md#three-surface-projection)。`createGpuMapLayers` 只用于平面地图。两者各用各的画布和上下文，不共享纹理。

## 多颗行星与局部贴图（next）

给 `createPlanetDiscs` 一张独立画布，先把画布的 `width` 与 `height` 设为实际绘制分辨率。圆心和半径用相同的像素单位。下面画一个静止的示意行星。

```ts
import {createPlanetDiscs, drawPlanetCanvas, type PlanetDisc} from '@dajiaohuang/orbcraft/gpu/planet-discs'

const disc: PlanetDisc = {
  x: 128, y: 128, radius: 96, seed: 7, angle: 0, biome: 'ocean',
  color: '#356c9c', accent: '#90cbd0', shadow: '#152743',
}
const canvas = document.createElement('canvas')
canvas.width = canvas.height = 256
const discs = createPlanetDiscs(canvas)
if (discs) {
  discs.render([disc], 0)
  document.body.append(canvas)
} else {
  const fallback = document.createElement('canvas')
  fallback.width = fallback.height = 256
  const ctx = fallback.getContext('2d')
  if (ctx) drawPlanetCanvas(ctx, disc)
  document.body.append(fallback)
}
```

动态场景把经过的秒数传给 `render`，旋转角由宿主单独更新。替换整球影像后用 `releaseImage` 释放旧的上传资源，卸载时用 `discs?.dispose()`。详见[行星圆盘](../planet-discs.md)、[自然材质](../disc-natural.md)、[地表扰动](../disc-field.md)和 [Canvas 降级](../disc-canvas.md)。

<a id="planet-canvas-cpu"></a>

### CPU 光栅、缩略图与编译期间的软件帧（0.50）

`rasterPlanetDisc(disc, raster, out)` 从 0.50 起公开。它把一颗圆盘逐样本着色，写进调用方给的 RGBA 缓冲，不经过任何画布。`planPlanetRaster(disc, {canvas: {width, height}}, samples)` 给出这个缓冲的位置和大小。两者都不需要 DOM，可以在 Worker 里生成缩略图，再交给 `ImageData` 或编码器。

`drawPlanetCanvas` 先把圆盘画进一张暂存面，再缩放到调用方的上下文。暂存面有两种：

- 默认的 `scratch: 'auto'` 与 0.49 相同，用 `OffscreenCanvas`，浏览器可能把它放在 GPU 上。
- `scratch: 'cpu'` 改用带 `willReadFrequently` 的 2D 上下文，Chromium 把它留在内存里。

如果目标上下文本身也用 `willReadFrequently` 创建，整张缩略图不经过 GPU 进程。这样 `toBlob` 和 `convertToBlob` 不必等 GPU 上其他画面的命令执行完。两种暂存面的像素相同。

暂存面按光栅尺寸各保留一块 `ImageData` 并重复使用，总量上限 8 MB，超出时按最久未用淘汰。0.49 只保留一块，几颗大小不同的圆盘轮流绘制时，每帧都要重新分配。`planetCanvasStats().imageAllocations` 记录分配次数。

着色器编译期间（`render` 返回 `false`），用 `drawPlanetsCanvas(ctx, discs)` 画软件帧。它按 `planetFallbackSamples` 把一帧的样本预算按屏幕面积分给各圆盘，默认 24 000，每颗不少于 3 000、不超过 32 000。无论画几颗行星，一帧的开销都差不多。常驻的 Canvas 渲染器仍用 `drawPlanetCanvas` 的完整样本数。

编译进度：`discs.compileStats()` 给出程序门的计数和 `status`、`pending`。`await discs.whenReady()` 在没有待编译程序时返回最终状态，期间每帧检查一次。

```ts
const discs = createPlanetDiscs(canvas, {deferCompile: true, spreadCompile: true})
function frame(t: number) {
  if (!discs.render(bodies, t)) drawPlanetsCanvas(fallbackCtx, bodies, {time: t})
  requestAnimationFrame(frame)
}
discs.whenReady().then(status => console.log(status, discs.compileStats()))
```

**没有并行编译扩展时分帧链接。** `createProgramGate(gl, sources, {spread: true})` 在没有 `KHR_parallel_shader_compile` 时也在后台编译，每次只有一个程序在链接，每次 `poll` 最多开始一个。WebGL 2 在链接后插入一个 fence，fence 发出信号后才读链接状态。WebGL 1 改为等两次 `poll`。在 Chromium 里，链接命令到达 GPU 进程后才执行，在此之前的任何同步读取都会让主线程等它完成，这就是要避免的长任务。圆盘用 `createPlanetDiscs(canvas, {deferCompile: true, spreadCompile: true})` 打开它。只设 `deferCompile` 时，没有扩展的驱动仍像 0.49 一样在创建时链接。

`gate.stats()` 报告：

- 模式：`parallel`、`fence`、`frames` 或 `blocking`；
- 已开始、已就绪、失败和排队的程序数；
- 没有完成信号时读取链接状态的次数 `blockingReads`，以及这些读取的总耗时 `blockingMs` 和最长一次 `longestBlockingMs`。

单颗正射球想在放大时显示局部影像，可用独立的 [WebGL 2 瓦片图集](../surface-tiles.md)。先用 `fetchSurfaceTileSource` 指定清单和按列、行取图的地址，创建图集后等待 `initialize()`。每帧调用 `update(lon, lat, radiusPx, width, height)`，再 `bind(2, 3)`，让着色器的 `uTileAtlas` 和 `uTileIndex` 分别使用纹理单元 2 与 3。图集接管并关闭每张瓦片的 `ImageBitmap`，宿主在离场时调用 `dispose()`。

<a id="preload-kernels"></a>

## 空闲时预热按需内核（next）

坡度（`loadDiscReliefKernel`）、碎片场（`loadImpactRockKernel`）和古地形（`loadEpochKernel`）三个内核按需加载。在分块加载之前，调用会先用 TypeScript 计算，结果与内核相同。分块加载后的第一次调用还要在调用线程上同步编译。0.45 起每个加载器都接受 `{compile: true}`，会在导入分块的同时异步编译并实例化。`preloadKernels` 在首帧绘制后的空闲时间依次调用这些加载器，从 `./view` 或 `./raster` 导入。

```ts
import {preloadKernels} from '@dajiaohuang/orbcraft/view'
import {loadDiscReliefKernel} from '@dajiaohuang/orbcraft/gpu/planet-discs'
import {loadEpochKernel} from '@dajiaohuang/orbcraft/terrain/epochs'

// 页面马上要画大坡度图和古地形帧：首帧之后预热两个内核。
preloadKernels([loadDiscReliefKernel, loadEpochKernel])
```

- 适用：页面在首帧之后不久就会做大网格的坡度、古地形或碎片场计算，并且希望第一次就用内核。
- 不适用：页面可能根本用不到这些内核。每个内核都会多取一个分块（约 17–26 kB gzip）并编译。只按用户操作才出现的功能，应在操作时再加载。
- 首帧就离不开内核时，不要等空闲：直接 `await loadDiscReliefKernel({compile: true})` 等，然后再绘制。
- Node、Bun 脚本和测试不需要它。在那里分块是本地文件，同步编译的代价也只付一次。
- 只传页面用得上的加载器。打包时只会带上页面已经导入的内核。取不到分块或没有 WebAssembly 时，结果里对应项为 `false`，这个内核之后仍按需加载。只有 `signal` 中止时 Promise 才会拒绝。`compile: false` 只取分块，不编译。`mark`、`timeoutMs`、`signal` 等选项与 `runAfterFirstPaint` 相同。

在 Bun 1.4.4 中，对 2048 × 1024 的坡度网格，第一次调用从 28.7–29.3 ms 降到 26.1–26.8 ms，约 3 ms 的编译挪到了调用之外。

0.46 在真实浏览器里测了一次（`bun tools/perf/preload-kernels-0460.ts --runs 7 --throttle`）。页面从源码打包，每个内核单独成块，由本机 127.0.0.1 提供。每次运行都在无头 Chromium 159 中新开一个空缓存的上下文。首帧绘制 1.5 s 后，页面第一次做大计算：坡度用 2048 × 1024 网格，古地形用 1440 × 720 网格。表中时间从页面决定计算算起，到拿到结果为止，取 7 次中位数。“已加载再调”是内核就绪后同一调用再做一次的时间。各模式的结果校验和都相同。

| 网络 | 内核 | 方式 | 第一次调用 ms（范围） | 调用时用内核 | 已加载再调 ms |
| --- | --- | --- | ---: | ---: | ---: |
| 本机 | 坡度 | 直接调用（走 TS，顺带开始加载） | 52.4（50.1–56.2） | 0/7 | 25.1 |
| 本机 | 坡度 | 先 `await` 加载并编译再调用 | 27.7（26.6–31.0） | 7/7 | 21.2 |
| 本机 | 坡度 | 首帧后 `preloadKernels` | 23.6（22.9–24.2） | 7/7 | 21.1 |
| 本机 | 古地形 | 直接调用 | 49.8（46.4–53.4） | 0/7 | 32.5 |
| 本机 | 古地形 | 先 `await` 再调用 | 34.9（34.5–36.9） | 7/7 | 15.8 |
| 本机 | 古地形 | 首帧后 `preloadKernels` | 32.8（30.6–38.0） | 7/7 | 16.6 |
| 慢网 | 坡度 | 直接调用 | 52.7（49.6–56.6） | 0/7 | 24.3 |
| 慢网 | 坡度 | 先 `await` 再调用 | 406.3（391.7–416.1） | 7/7 | 22.2 |
| 慢网 | 坡度 | 首帧后 `preloadKernels` | 26.7（25.0–30.8） | 7/7 | 24.2 |
| 慢网 | 古地形 | 直接调用 | 46.8（42.7–50.8） | 0/7 | 32.3 |
| 慢网 | 古地形 | 先 `await` 再调用 | 450.2（434.3–464.6） | 7/7 | 16.5 |
| 慢网 | 古地形 | 首帧后 `preloadKernels` | 32.6（31.9–37.3） | 7/7 | 16.6 |

慢网用 Chrome DevTools 协议模拟，延迟 150 ms，下行 1.6 Mbit/s。两个分块分别为 16.8 kB 和 20.5 kB gzip。

- 预热后，第一次调用在本机分别快约 29 ms 和 17 ms，比先 `await` 再调用也快 2–4 ms。慢网下先 `await` 要等 0.4 s 取分块，预热把这段等待挪到了首帧之后的空闲时间。
- 直接调用不会变慢，只是这一次走 TypeScript。所以预热省下的就是第一次大计算的时间，不会出现更坏的情况。
- 0.46 时古地形内核第一次运行比之后慢一倍（约 33 ms 对 16 ms），预热不能消除。原因是 V8 对 WebAssembly 的分层编译：函数先跑基线代码，用完执行预算后才在后台优化，而 wasm 没有栈上替换，所以第一次大计算整段都在基线代码里。0.47 起 `loadEpochKernel({compile: true})`（也就是 `preloadKernels`）在实例化后用 256 × 128 的格网跑一次内核，触发优化，这次运行不计入内核计数，结果与冷实例逐像素相同。同一工具重测（`--runs 7`，本机）：先 `await` 再调用 34.9 → 28.2 ms，首帧后预热 32.8 → 20.3 ms，已加载再调仍约 17 ms。剩下约 3 ms 是第一次调用时的内存增长。
- 只测了 Windows 10 上的无头 Chromium 和本机服务器，没有测手机、Firefox、Safari，也没有测真实 CDN。碎片场内核没有单独测。

见[坡度内核](../disc-relief-native.md)和[碎片场内核](../impact-rock-native.md)。

<a id="worker-kernels"></a>

### Worker 里的内核（0.50）

`preloadKernels` 只预热调用它的那个线程。每个 Worker 都有自己的一份模块和 WebAssembly 实例，页面上预热过的内核，Worker 里仍是冷的。Worker 没有首帧，也就没有等待首帧的意义。在 Worker 里用内核作画时，应由 Worker 自己调用加载器，时机是收到第一个请求时，并且和取数据同时进行：

```ts
// paleoTerrain.worker.ts：第一次请求时开始编译，与网格下载并行。
import {loadEpochKernel} from '@dajiaohuang/orbcraft/terrain/epochs'

let kernel: Promise<boolean> | undefined
self.onmessage = async event => {
  kernel ??= loadEpochKernel({compile: true}).catch(() => false)
  const grids = await fetchGrids(event.data)   // 下载期间内核在编译
  await kernel                                 // 失败时为 false，调用照常走 TypeScript
  self.postMessage(paint(grids))
}
```

- 不要在 Worker 里调用 `preloadKernels`。它会等 `afterFirstPaint` 的超时，而 Worker 里没有可等的绘制。
- 加载器失败时返回 `false`，调用仍走 TypeScript，结果逐位相同。所以 `await kernel` 只决定这一次快不快，不影响结果。
- 每个 Worker 各付一次编译。同一类工作应复用 Worker，`WorkerPool`（`./render/worker`）默认会保留空闲 Worker 30 s。不要每个请求新开一个 Worker。
- Homo 0.47 在 `paleoTerrain.worker.ts` 里这样做（`bun scripts/perf/paleo-kernel.ts --runs 7`，每次新开 Bun 进程，合成网格，两种方式校验和相同）：1441 × 721 的首帧 65.9 → 48.3 ms，361 × 181 为 11.4 → 7.5 ms，预热本身 8.5–9.7 ms。
- `shadeElevationGridAsync`（`./terrain/shade-async`，0.50）的 Worker 不用内核。它跑 `./terrain/shade` 的 float64 TypeScript 路径，结果与页面上的 `shadeElevationGrid` 逐位相同，所以没有要预热的东西。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="gpu-eclipse-map"></a>

### `@dajiaohuang/orbcraft/gpu/eclipse-map`

`mapPixelGrid` 在像素中心反解地图投影。用 `createMapGridCache` 让观测底图和阴影层共享方向网格，按 `maxBytes` 限制缓存。`eclipseMapPass` 计算几何遮挡，`eclipseMapPoint` 查询一点。太阳和遮挡体的位置由宿主提供。见[日食网格](../eclipse-map.md)。

<!-- exports:start -->

<details><summary>展开 26 个导出名称</summary>

**运行时**

`ECLIPSE_CONE_MARGIN`、`GRID_BYTES_PER_PIXEL`、`GRID_TOLERANCE_DEGREES`、`LON_LAT_BYTES_PER_PIXEL`、`MAP_GRID_PROJECTIONS`、`createMapGridCache`、`eclipseCones`、`eclipseMapPass`、`eclipseMapPoint`、`mapGridBytes`

`mapGridFromInvert`、`mapGridKey`、`mapGridLonLat`、`mapPixelGrid`

**仅类型**

`EclipseCone`、`EclipseMapGeometry`、`EclipseMapScratch`、`EclipseMapShape`、`EclipseMapSphere`、`EclipseMapStats`、`ManagedMapGridCache`、`MapGridCache`、`MapGridCacheOptions`、`MapGridProjection`

`MapGridSize`、`MapPixelGrid`

</details>

<!-- exports:end -->

<a id="gpu-planet-discs"></a>

### `@dajiaohuang/orbcraft/gpu/planet-discs`

用 `createEclipseField` 计算当前帧的遮挡候选，并把结果交给 `PlanetDisc.eclipse`。遮挡物与 `light` 使用相同的视图坐标轴。见[天体遮光](../eclipse.md)。

在专用画布按输入顺序绘制多颗行星。`angle` 和 `pitch` 用弧度，笔画经纬度用度。如果 `pending()` 为真，可在下一帧重画以显示编译完成的材质。

`createPlanetDiscs(canvas: HTMLCanvasElement, options?: PlanetDiscsOptions)`

用 `createDiscRelief({width, height, samples, radiusM})` 把北端在上的全球 2∶1 格心高程转换为东西和南北坡度，赋给 `PlanetDisc.relief`。输入的高度和半径都以米为单位。只有需要把海床画成水平水面时才传 `waterLevelM`。颜色和坡度可独立换档，光源移动时无需重算。

0.44 起坡度内核（disc_relief.rs，约 17 kB gzip）放在单独的分块里按需加载，`./gpu/planet-discs` 的首屏不再带它。分块加载完成前，`createDiscRelief` 用 TypeScript 计算，结果逐字节相同。大网格的第一次调用会开始加载。若想第一张坡度图就用内核，先 `await loadDiscReliefKernel()` 一次。`discReliefKernelLoaded()` 报告分块是否已加载。0.45 起传 `{compile: true}` 会同时异步编译，也可以用 `preloadKernels` 在空闲时预热，见[空闲时预热按需内核](#preload-kernels)。

观测图经校验且整层不透明时，才传 `opaqueSurface`。科学视图需避免无图时补画程序地貌，可用 `requireSurfaceImage`，并检查 `skippedSurfaces`。

传入 `{deferCompile: true}` 后，可以先用 `drawPlanetCanvas` 显示。0.50 起再加 `spreadCompile: true`，没有并行编译扩展时也会逐帧链接，见[CPU 光栅与编译期间的软件帧](#planet-canvas-cpu)。每帧继续调用 `render`，它返回 `false` 时，这一帧只显示 Canvas。`status()` 区分编译中、可绘制、失败、上下文丢失和已释放。`compileStats()` 和 `whenReady()` 报告编译进度。`realismPrograms` 选择物理变体按特性拆分（默认）还是用 0.49 的单一程序，见[按特性拆分的程序](realism.md#programs)。

<!-- exports:start -->

<details><summary>展开 84 个导出名称</summary>

**运行时**

`BASALT_COOLING`、`DISC_BED_RELIEF`、`POINT_LIGHT_CAPACITY`、`SHAKE_LOG_SCALE`、`STEFAN_BOLTZMANN`、`addPointIrradiance`、`bodyTidalFigure`、`buildDiscBed`、`checkDiscWaterMask`、`clearPlanetCanvasCaches`

`createDiscBed`、`createDiscRelief`、`createDiscWaterMask`、`createEclipseField`、`createPlanetDiscs`、`createPointLights`、`discBedLevel`、`discBedMetres`、`discNoiseSeed`、`discReliefKernelLoaded`

`drawPlanetCanvas`、`drawPlanetsCanvas`、`eclipseVisibility`、`equilibriumElongation`、`isViewTide`、`loadDiscReliefKernel`、`locateOnPlanetDisc`、`logFieldGLSL`、`logFieldScale`、`logFieldTicks`

`logFieldValue`、`planPlanetRaster`、`planetCanvasStats`、`planetDiscFrame`、`planetFallbackSamples`、`planetPortrait`、`planetPortraitRadius`、`planetPortraitReach`、`projectOnPlanetDisc`、`prolateTide`

`radiativeCooling`、`rasterPlanetDisc`、`sampleDiscBed`、`tidalFrame`、`tidalMatrices`、`tidalMatricesOnPlanetDisc`、`viewToBodyOnPlanetDisc`

**仅类型**

`CoolingCurve`、`CoolingFragment`、`CoolingMaterial`、`CoolingState`、`DiscBedBiome`、`DiscBedBuildOptions`、`DiscBedLattice`、`DiscBedOptions`、`DiscRaster`、`DiscRelief`

`DiscReliefInput`、`DiscTidalFigure`、`DiscWaterMask`、`DiscWaterMaskInput`、`DistantSun`、`EclipseBody`、`EclipseField`、`ForceMaterial`、`LogFieldScale`、`PlanetCanvasOptions`

`PlanetCanvasStats`、`PlanetDisc`、`PlanetDiscStroke`、`PlanetDiscsCompileStats`、`PlanetDiscsOptions`、`PlanetDiscsStatus`、`PlanetFallbackBudget`、`PlanetRealism`、`PointLightField`、`PointLightSource`

`PortraitFrame`、`PortraitOptions`、`PortraitSubject`、`RingProfile`、`TidalFigure`、`TidePose`、`ViewTidalFigure`

</details>

<!-- exports:end -->

<a id="gpu-surface-tiles"></a>

### `@dajiaohuang/orbcraft/gpu/surface-tiles`

在宿主的 WebGL 2 着色器里加入 `surfaceTileShader`，用 `sampleDetail(uv, baseColor)` 读取当前视口的瓦片。缺瓦片处回退到底色。

`createSurfaceTiles(gl: WebGL2RenderingContext, options: SurfaceTileOptions)`

**运行时**

`createSurfaceTiles`、`fetchSurfaceTileSource`、`surfaceTileShader`

**仅类型**

`SurfaceTileManifest`、`SurfaceTileOptions`、`SurfaceTileSource`、`SurfaceTileViewportCenter`

<a id="gpu"></a>

### `@dajiaohuang/orbcraft/gpu`

用 `eclipseGLSL` 给自定义 WebGL 2 地图添加[天体遮光](../eclipse.md)。用 `eclipseUniformNames` 查找位置，每帧调用 `bindEclipse`，没有阴影时传 `undefined`。

查询 GLSL 逆投影是否可用，再加载相应模块和 uniform。缺少实现时保留 CPU 路径。next 起同一入口提供平面地图的栅格图层。

`hasGlslInverse(id: ProjectionId): id is GlslInverseId`

`createGpuMapLayers(canvas: HTMLCanvasElement, inverse: GlslInverse, options?: GpuMapLayersOptions): GpuMapLayers | undefined`

<!-- exports:start -->

<details><summary>展开 80 个导出名称</summary>

**运行时**

`BASALT_COOLING`、`FORCE_SURFACE`、`HOT_ROCK_KELVIN`、`POINT_LIGHT_CAPACITY`、`STEFAN_BOLTZMANN`、`WATER_SLOPE_SCALE`、`addHotRock`、`addPointFlux`、`addPointIrradiance`、`bindEclipse`

`bindPointLights`、`coalescePixelRects`、`createEclipseField`、`createGpuMapLayers`、`createPointLights`、`createProgramGate`、`cubicGridGLSL`、`eclipseGLSL`、`eclipseUniformNames`、`eclipseVisibility`

`equilibriumElongation`、`floodCover`、`foamCoverage`、`glslInverseIds`、`hasGlslInverse`、`inverseShader`、`inverseUniforms`、`isViewTide`、`loadGlslInverse`、`packSurfaceMotion`

`packWaterPlane`、`parallelShaderCompile`、`pointLayerGLSL`、`pointLightGLSL`、`pointLightUniformNames`、`pointLightUniformsGLSL`、`prolateTide`、`radiativeCooling`、`rockAlbedoFactor`、`sampleCubicGrid`

`surfaceResponseGLSL`、`thermalRadiance`、`tidalFrame`、`tidalMatrices`、`waterPlaneGLSL`、`waterTilt`

**仅类型**

`CoolingCurve`、`CoolingFragment`、`CoolingMaterial`、`CoolingState`、`DiscTidalFigure`、`DistantSun`、`EclipseBody`、`EclipseField`、`GlslInverse`、`GlslInverseAccuracy`

`GlslInverseId`、`GlslInverseNames`、`GlslInverseUniforms`、`GpuMapLayer`、`GpuMapLayers`、`GpuMapLayersFallback`、`GpuMapLayersOptions`、`GpuMapLayersStats`、`GpuMapLayersStatus`、`GpuRaster`

`GpuRasterSource`、`PixelRect`、`PointLightField`、`PointLightOptions`、`PointLightSource`、`ProgramGate`、`ProgramGateMode`、`ProgramGateOptions`、`ProgramGateState`、`ProgramGateStats`

`ProgramSources`、`SurfaceMotionTarget`、`TidalFigure`、`ViewTidalFigure`

</details>

<!-- exports:end -->

## 独立逆解模块

| 导入路径 | 导出 |
| --- | --- |
| `@dajiaohuang/orbcraft/gpu/azimuthal-equal-area` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/azimuthal-equidistant` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/eckert-4` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/eckert-6` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/equal-earth` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/equirectangular` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/gnomonic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/hammer` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/kavrayskiy-7` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/mercator` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/mollweide` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/natural-earth` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/natural-earth-2` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/orthographic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/sinusoidal` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/stereographic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/wagner-6` | `inverse` |

## 专题与历史资料

- [GPU 栅格图层的测量与限制（next）](../gpu-0280.md)
- [逆投影的精度检查](../glsl-0158.md)
