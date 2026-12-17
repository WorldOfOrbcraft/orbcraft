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

需要在有 WebAssembly 时自动选择更快路径的，从 `./terrain` 导入同名函数，它的第三个参数 `backend` 为 `'auto'`、`'wasm'` 或 `'ts'`。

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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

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

`defineElevationPalette`、`hillshadeGrid`、`hillshadeLight`、`registerElevationPalette`、`shadeElevationGrid`

**仅类型**

`ElevationGridView`、`ElevationPalette`、`HillshadeGridOptions`、`HillshadeStyle`、`ShadeElevationGridOptions`

<a id="terrain"></a>

### `@dajiaohuang/orbcraft/terrain`

组合高程、网格、投影缓存和晕渲。相机变化后重新评估投影，避免重复读取源数据。

使用五种内置投影时，`renderTerrain` 和 `paintSurfaceLayers` 默认共享最近一个视角的像素坐标表。首次绘制直接计算，第二次连续绘制同一视角时建表，后续帧复用。缓存上限为 16 MiB，视口、输出尺寸、相机或投影变化时失效。每次绘制仍会读取当前图层数据。自定义投影不使用这份共享缓存。需要独立管理内存时可向 `renderTerrain` 传入自己的 `RasterProjectionCache`。

`recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid`

<details><summary>展开 85 个导出名称</summary>

**运行时**

`adaptiveTerrainMesh`、`archipelagoPalette`、`basaltPalette`、`bilinearAt`、`bitmaskBit`、`connectedOcean`、`countSetBits`、`cubeDirection`、`decodeCoast`、`decodeInt16Grid`

`DEFAULT_TERRAIN_STYLE`、`defineElevationGrid`、`defineElevationPalette`、`DETAIL_HILLSHADE`、`detailIcePalette`、`detailLandPalette`、`detailOceanPalette`、`detailPixels`、`elevationColor`、`elevationPalette`

`elevationPaletteNames`、`encodeCoast`、`floodFill`、`fusedHeight`、`generateTerrain`、`gridEditRuns`、`hillshadeFactor`、`hillshadeGrid`、`hillshadeGridInto`、`hillshadeLight`

`hillshadeShade`、`icePalette`、`nodeId`、`packedElevationColor`、`packElevationPalette`、`packHillshade`、`paintSurfaceLayers`、`rasterCoast`、`RasterProjectionCache`、`recordGridEdit`

`registerElevationPalette`、`registerTerrainGenerator`、`RELIEF_HILLSHADE`、`reliefPalette`、`renderElevationPalette`、`renderElevationPaletteSliced`、`renderTerrain`、`resolveHillshadeGrid`、`sampleElevation`、`sampleTerrain`

`scalarPaletteTable`、`selectCubeLod`、`shadedChannel`、`shadeElevationGrid`、`shadeTerrainPoints`、`surfaceBatch`、`surfacePainter`、`terrainGenerator`、`terrainGeneratorIds`、`unpackBitmask`

`visitProjectedPixels`、`visitProjectedRows`、`waterLevelBand`、`writeElevationColor`、`writeShadedElevationColor`

**仅类型**

`CubeNode`、`DetailPixelsOptions`、`ElevationGrid`、`ElevationGridView`、`ElevationPalette`、`ElevationPaletteRequest`、`GridRegion`、`GridRun`、`HillshadeGridOptions`、`HillshadeStyle`

`PaletteColor`、`ResolvedHillshadeGrid`、`ShadeElevationGridOptions`、`TerrainBackend`、`TerrainFrame`、`TerrainGenerator`、`TerrainRecipe`、`TerrainShadeOptions`、`TerrainStyle`、`Vec3`

</details>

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

`afterFirstPaint`、`createMapRaster`、`runAfterFirstPaint`

**仅类型**

`AfterPaintOptions`、`MapRaster`、`RasterFrame`、`RasterPort`、`RasterProjection`、`RasterRequest`、`RegionRasterLayer`、`RegionRasterOutline`、`RegionRasterParams`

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

`serveRegionRaster(options?: RegionRasterOptions, scope?: RasterScope): void`

**运行时**

`serveRegionRaster`

**仅类型**

`RegionRasterData`、`RegionRasterLayer`、`RegionRasterOptions`、`RegionRasterOutline`、`RegionRasterParams`

<a id="terrain-value-noise"></a>

### `@dajiaohuang/orbcraft/terrain/value-noise`

由种子生成示意高程网格。适合演示和测试，计算结果不具备测绘精度。

**运行时**

`valueNoiseGenerator`、`valueNoiseTerrain`

**仅类型**

`ValueNoiseRecipe`

<a id="native"></a>

### `@dajiaohuang/orbcraft/native`

探查 WebAssembly 支持、选择内核或按 URL 编译模块。需要实际执行和对照计算后才能判断目标设备上的可用性及收益。

**运行时**

`compileWasmUrl`、`hasWasm`、`nativeKernels`

**仅类型**

`NativeKernel`
