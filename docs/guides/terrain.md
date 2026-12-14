# 地形与异步栅格

[全库手册](../README.md) · [集成契约](../integration-contract.md)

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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="terrain-grid"></a>

### `@dajiaohuang/orbcraft/terrain/grid`

定义网格、查询高程、记录局部更改。保留 noData，连续高程可插值，类别值取最近样本。

`recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid`

**运行时**

`bitmaskBit`、`countSetBits`、`decodeInt16Grid`、`defineElevationGrid`、`gridEditRuns`、`recordGridEdit`、`sampleElevation`、`unpackBitmask`

**仅类型**

`ElevationGrid`、`ElevationGridView`、`GridRegion`、`GridRun`

<a id="terrain-martini"></a>

### `@dajiaohuang/orbcraft/terrain/martini`

从高程样本生成自适应网格。先以相同输入比较误差容限和三角形数量。

`adaptiveTerrainMesh(values: Float32Array, gridSize: number, maxErrorM: number): { vertices: Uint16Array; triangles: Uint32Array; }`

**运行时**

`adaptiveTerrainMesh`

<a id="terrain"></a>

### `@dajiaohuang/orbcraft/terrain`

组合高程、网格、投影缓存和晕渲。相机变化后重新评估投影，避免重复读取源数据。

使用五种内置投影时，`renderTerrain` 和 `paintSurfaceLayers` 默认共享最近一个视角的像素坐标表。首次绘制直接计算，第二次连续绘制同一视角时建表，后续帧复用。缓存上限为 16 MiB，视口、输出尺寸、相机或投影变化时失效。每次绘制仍会读取当前图层数据。自定义投影不使用这份共享缓存。需要独立管理内存时可向 `renderTerrain` 传入自己的 `RasterProjectionCache`。

`recordGridEdit(grid: ElevationGrid, base: ElevationGrid, runs: readonly GridRun[]): ElevationGrid`

<details><summary>展开 38 个导出名称</summary>

**运行时**

`adaptiveTerrainMesh`、`bitmaskBit`、`connectedOcean`、`countSetBits`、`cubeDirection`、`decodeCoast`、`decodeInt16Grid`、`DEFAULT_TERRAIN_STYLE`、`defineElevationGrid`、`detailPixels`

`encodeCoast`、`floodFill`、`fusedHeight`、`generateTerrain`、`gridEditRuns`、`nodeId`、`paintSurfaceLayers`、`rasterCoast`、`RasterProjectionCache`、`recordGridEdit`

`renderElevationPalette`、`renderTerrain`、`sampleElevation`、`sampleTerrain`、`selectCubeLod`、`surfacePainter`、`unpackBitmask`、`waterLevelBand`

**仅类型**

`CubeNode`、`ElevationGrid`、`ElevationGridView`、`ElevationPalette`、`GridRegion`、`GridRun`、`TerrainFrame`、`TerrainRecipe`、`TerrainStyle`、`Vec3`

</details>

<a id="render-worker"></a>

### `@dajiaohuang/orbcraft/render/worker`

传输场景和任务，按请求版本筛选返回值。重用场景时要递增已变化的数据版本。

<details><summary>展开 20 个导出名称</summary>

**运行时**

`Generation`、`KeyedGenerations`、`LatestFrameScheduler`、`LatestRequestGate`、`NewestResultGate`、`retainedWorkerSceneLimit`、`serveWorkerRpc`、`WorkerRpc`、`WorkerSceneDecoder`、`WorkerSceneEncoder`

**仅类型**

`FrameDiagnostic`、`LatestFrameOptions`、`RpcEndpoint`、`ServeWorkerRpcOptions`、`WorkerCallOptions`、`WorkerRpcContext`、`WorkerRpcOptions`、`WorkerRpcReply`、`WorkerSceneCacheOptions`、`WorkerSceneUpdate`

</details>

<a id="raster"></a>

### `@dajiaohuang/orbcraft/raster`

主线程管理地图栅格请求。首次绘制后再加载次要细节，释放不再显示的结果。

`createMapRaster<P = unknown>(worker: RasterPort): MapRaster<P>`

**运行时**

`afterFirstPaint`、`createMapRaster`、`runAfterFirstPaint`

**仅类型**

`AfterPaintOptions`、`MapRaster`、`RasterFrame`、`RasterPort`、`RasterProjection`、`RasterRequest`、`RegionRasterLayer`、`RegionRasterParams`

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

`RegionRasterData`、`RegionRasterLayer`、`RegionRasterOptions`、`RegionRasterParams`
