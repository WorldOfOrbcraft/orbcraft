# 地理格式与瓦片

[全库手册](../README.md) · [集成契约](../integration-contract.md)

先找一个已知样本验证解码器，再请求整幅影像。Terrarium 的零点可以用一个像素检查。

```ts
import { decodeTerrainPixel } from '@dajiaohuang/orbcraft/data/terrain-tiles'

console.log(decodeTerrainPixel(128, 0, 0, 'terrarium'))
```

期望高程为 0 米。若整幅地形系统性偏高或偏低，先查产品的编码、缩放和垂直基准。透明像素和缺测值应分开处理。

| 源数据 | 读入后的第一项检查 |
| --- | --- |
| COG 或 PMTiles | 检查目标窗口返回的字节区间与请求一致。记录服务器退回整文件时的流量。 |
| XYZ 或 MVT | 用同一地标核对行号方向、层级与相邻瓦片接缝。 |
| Shapefile 或分隔文本 | 对照原始字段检查坐标系、记录数和空字段。 |
| TopoJSON | 用相邻两个面检查共享弧的方向，只画一次内部边。 |

<a id="data-windows"></a>

## 按窗口读取高程、水位与影像（next）

三个入口都只取当前窗口需要的数据，不复制整个数据集。数据、清单、版权与垂直基准由调用方提供，库里不带任何数据文件。

下面先不联网，用一个固定的 Int16 载荷核对水位平面的存储方式。海拔 10 与 -5 米，水位超出高程的量是 0 与 5 米。

```ts
import {decodeHydroPlanes, HYDRO_UNREACHED} from '@dajiaohuang/orbcraft/data/hydro-tiles'

const payload = new Uint8Array(Int16Array.of(10, -5, 0, 5).buffer)
console.log(decodeHydroPlanes(payload, 2, {spillPlane: 'excess', nodata: -32768, unreached: HYDRO_UNREACHED}))
```

应得到 `heights: [10, -5]` 和 `spill: [10, 0]`。载荷是小端 Int16，先放高程再放水位，示例在小端机器上构造它。清单把水位平面写成绝对值还是超出高程的量，读错会得到看似合理的错误水位，所以清单自相矛盾时 `parseHydroManifest` 抛出 `HydroManifestError`。

- **水位瓦片**。`createHydroTiles({baseUrl})` 读取全球、像元居中、`宽 = 2 × 高` 的瓦片目录，`window([west, south, east, north], signal)` 返回原生像元的高程与水位窗口，没有重采样。默认单边最多 28°。同步的 `sample(lon, lat)` 只读已缓存的瓦片或概览，没有时返回 `undefined`。跨日界线时东边界可以大于 180。窗口整体失败则整体拒绝，不返回部分数据。瓦片只检查大小与结构，哈希要在构建或部署时核对。水位含义见[海水连通](../ocean-spill.md)，读取器的格式、重试和内存见[水位瓦片](../hydro-tiles.md)。
- **地形窗口**。`createReliefWindow({layers})` 把基底到顶层的 COG 或 GeoTIFF 图层合成一个小窗口。每个像元取包含其中心的源样本，不插值。默认最多 3° 和 1024 格。404 与 410 视为该瓦片不存在，其他失败进入 `failures`，缺值为 `NaN`，离线时返回空窗口而不是抛出。内置读取器优先，超出支持范围时可回退到 `geotiff`。边界、回退与服务器范围头见[地形窗口](../relief-window.md)。
- **影像窗口**。`planImageWindow` 不联网，只算出用哪一层和哪些瓦片。

```ts
import {planImageWindow} from '@dajiaohuang/orbcraft/data/image-window'

const pyramid = {tilePixels: 512, level0Degrees: 180, maxLevel: 6}
const plan = planImageWindow(pyramid, [100, 20, 110, 30], 512, 512)
console.log(plan.level, plan.tiles.length, Math.round(plan.metres))
```

应输出 `5 9 1223`，即第 5 层、9 张瓦片、南北向样本间距约 1223 米。金字塔从 180°W、90°N 起，行向南、列向东。每个窗口默认最多 25 张瓦片，更多时先取较粗的一层，仍超出则抛出 `ImageWindowError('range')`。`createImageWindowLoader(source)` 按这个计划取瓦片，把它们拼成一块 RGBA 窗口。没有数据的像素（缺瓦片、填充色、请求失败）保持完全透明，`coverage` 给出有数据的比例。默认的解码器依赖浏览器的 `createImageBitmap`，在 Node 里传入自己的 `decode`。默认并发 4、缓存 48 MiB、每 60 秒最多 100 个网络请求，缓存命中不计入。取样默认每约 4 毫秒让出主线程。传 `signal` 可中止过时的窗口，后续视图可以复用已解码的瓦片。详见[跨瓦片影像取样与取消](../image-window.md)。

<a id="terrain-formats-0490"></a>

## 不装 geotiff 也能读的地形格式（0.49）

四个入口都不依赖可选的 `geotiff` 包，在 Node、Bun、Worker 和浏览器里结果相同。高程统一换算成米，存储单位记在元数据里。

先用仓库里的合成样例核对一个 Terrarium 像素。`decodeDemTile` 自带 PNG 解码，不经过 canvas，不会因为颜色管理或预乘透明度改动编码值。

```ts
import {decodeDemTile} from '@dajiaohuang/orbcraft/data/rgb-dem'

const tile = await decodeDemTile(pngBytes, 'terrarium')
console.log(tile.width, tile.height, tile.values[0])
```

- **COG**。`openCogFile(url)` 先读 16 KiB 文件头和所有图像目录，再只取窗口用到的瓦片。字节相距不超过 16 KiB 的瓦片合并成一次范围请求，解码后的瓦片默认缓存 16 MiB。支持经典 TIFF 和 BigTIFF、两种字节序、分块与条带、交错与分平面存储，压缩方式包括无压缩、Deflate、LZW 和 PackBits，预测器包括水平差分和浮点。还会读取 GDAL 的 nodata、scale、offset、单位元数据和 GeoKeys。JPEG、ZSTD、LERC 和 WebP 会抛出 `CogError('codec')`，可以通过 `decompress` 钩子接入解码器，或改用 `./data/geotiff`。`cogElevationSource` 按输出步长选概览层，返回以米为单位的 `ElevationGrid`。
- **quantized-mesh**。`readQuantizedMesh` 解出顶点、三角形、四条边和扩展，gzip 存储的瓦片也能读。扩展包括八面体法线、水体掩膜和元数据。`rasterizeQuantizedMesh` 在三角形内线性插值成网格，`encodeQuantizedMesh` 用于生成瓦片和测试样例。
- **RGB 编码高程**。Terrarium、Terrain-RGB（别名 `mapbox`）和 16 位灰度高度图。透明像素按缺测处理。灰度图的 `scale`、`offset`、`unit` 和 `nodata` 由调用方提供。
- **单位**。`toMetres` 把 nodata 和超出范围的值变为 `NaN`，再应用 scale 和 offset 并换算成米，不写回输入。国际英尺是 0.3048 m，美国测量英尺是 1200/3937 m，两者都是定义值。

geotiff.js 3.0.5 读大端序文件的浮点预测器数据时会读错。libtiff 的浮点预测器输出主机字节序，geotiff.js 却按文件字节序读取。本库按 libtiff 的规则读取，两种字节序都由测试覆盖。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="data"></a>

### `@dajiaohuang/orbcraft/data`

组合使用多种数据源时的汇总入口。只有一种格式时可直接选用下列子路径。

`cogSource(url: string, sample?: number, options?: Omit<CogOpenOptions, "signal">): ElevationSource`

<!-- exports:start -->

<details><summary>展开 31 个导出名称</summary>

**运行时**

`areaMean`、`cellOverlap`、`cogSource`、`compactSourceLink`、`decodeElevationPixels`、`decodeGeoTiff`、`expandSourceLink`、`openCog`、`pmtilesSource`、`xyzSource`

**仅类型**

`CellLayout`、`CellOverlap`、`CogFileDirectory`、`CogImage`、`CogOpenOptions`、`CogRaster`、`CogRasterBands`、`CogReadOptions`、`CogScalarTag`、`CogTiePoint`

`CogTiff`、`CogTypedArray`、`CogVectorTag`、`ElevationSource`、`GridRequest`、`OverlapSpans`、`PmtilesHeader`、`PmtilesSource`、`PmtilesTile`、`SampleGrid`

`SampleLayout`

</details>

<!-- exports:end -->

`./data` 可在没有可选依赖的宿主中使用。`openCog` 返回结构类型 `CogTiff`。需要完整 `GeoTIFF` 类型时，从 `./data/geotiff` 导入并安装 `geotiff`。两个 PMTiles 入口都使用内置类型。

```ts
import { openCog, type CogTiff } from '@dajiaohuang/orbcraft/data'

const tiff: CogTiff = await openCog(url)
```

<a id="data-source-link"></a>

### `@dajiaohuang/orbcraft/data/source-link`

批量写入出处时，`compactSourceLink('https://www.wikidata.org/entity/Q2')` 得到 `wd:Q2`。展示或导出前用 `expandSourceLink` 还原。两者只处理匹配的 Wikidata、Wikipedia、DOI、PubMed 和 PBDB 前缀，保留大小写、百分号编码和片段。其他链接原样通过，展示前由宿主检查允许的协议。

`compactSourceLink(value: string): string`

**运行时**

`compactSourceLink`、`expandSourceLink`

<a id="data-geotiff"></a>

### `@dajiaohuang/orbcraft/data/geotiff`

从 `./data` 调用 `decodeGeoTiff` 和 `cogSource` 时，常见 TIFF 和 BigTIFF 优先使用内置读取器。支持无压缩、Deflate、LZW 和 PackBits。远端读取要求服务器支持范围请求。原始采样值按调用者提供的范围解释，未应用高程单位转换。若需要按元数据换算成米，请使用 `./data/cog` 的 `cogElevationSource`。

`openCog` 显式返回第三方对象，两个入口调用它都需要安装 `geotiff`。指定 `cogSource` 的 `blockSize` 或 `cacheSize` 会使用第三方缓存。内置读取器不支持的编码也可回退到该包。本入口的完整类型依赖该包，未安装时请使用 `./data`。

`openCog(url: string, { range, blockSize, cacheSize, signal }?: CogOpenOptions): Promise<GeoTIFF>`

**运行时**

`cogSource`、`decodeGeoTiff`、`openCog`

**仅类型**

`CogOpenOptions`、`ElevationSource`、`GridRequest`

<a id="data-pmtiles"></a>

### `@dajiaohuang/orbcraft/data/pmtiles`

内置 PMTiles v3 范围读取。支持无压缩和 gzip，最高 z26。Brotli、zstd 和超出资源限制的归档会报错。`header()` 返回 `PmtilesHeader`，枚举值为数字。

**运行时**

`pmtilesSource`

<a id="data-xyz"></a>

### `@dajiaohuang/orbcraft/data/xyz`

按层级与行列读取图块。对齐瓦片原点、缩放级别和无数据像素规则。

`xyzSource(template: string): { read(z: number, x: number, y: number, signal?: AbortSignal): Promise<ImageBitmap>; }`

**运行时**

`decodeElevationPixels`、`xyzSource`

<a id="data-mvt"></a>

### `@dajiaohuang/orbcraft/data/mvt`

按 z、x、y 将矢量瓦片解码为图层，按视口选瓦片。不要混用瓦片局部单位和经纬度。

`decodeMvt(data: ArrayBuffer | Uint8Array, z: number, x: number, y: number, options?: MvtDecodeOptions): Record<string, MvtLayer>`

**运行时**

`decodeMvt`、`mvtFeaturesInView`、`MvtFormatError`、`readMvt`、`tilesInBounds`

**仅类型**

`MvtDecodeOptions`、`MvtFeature`、`MvtLayer`、`MvtValue`、`MvtViewOptions`、`MvtViewResult`、`VectorTileSource`

<a id="data-topojson"></a>

### `@dajiaohuang/orbcraft/data/topojson`

从共享弧还原要素或提取边界网。填充面与描边可共用同一拓扑。

`topoFeature(topology: Topology, object: string | TopoGeometry): Feature | FeatureCollection`

**运行时**

`topoFeature`、`TopoJsonError`、`topoMesh`

**仅类型**

`MeshFilter`、`TopoGeometry`、`Topology`、`TopoTransform`

<a id="data-terrain-tiles"></a>

### `@dajiaohuang/orbcraft/data/terrain-tiles`

按 Terrarium 或 Terrain RGB 规则解码高程，拼接相邻图块。先验证已知像素的高度。

`decodeTerrainPixel(r: number, g: number, b: number, encoding: TerrainEncoding): number`

**运行时**

`decodeTerrainPixel`、`decodeTerrainRgba`、`encodeTerrainRgba`、`mosaicTerrainTiles`、`terrainTilesFor`

**仅类型**

`TerrainEncodeOptions`、`TerrainEncoding`、`TerrainMosaicOptions`、`TerrainTile`

<a id="data-points"></a>

### `@dajiaohuang/orbcraft/data/points`

读取分隔文本、GPX 或 KML。核对经纬字段顺序，区分空白、非法数字和零。

`strictNumber(text: string): number | null`

<details><summary>展开 24 个导出名称</summary>

**运行时**

`parseDelimited`、`parseXml`、`PointFormatError`、`readGpx`、`readKml`、`readPointTable`、`strictNumber`、`writeDelimited`、`writeGeoJSON`、`writeGpx`

`writeGpxWaypoints`、`writeKml`、`writeKmlPoints`、`writePointTable`、`XmlError`

**仅类型**

`DelimitedWriteOptions`、`GpxWriteOptions`、`KmlWriteOptions`、`PointTable`、`PointTableOptions`、`PointTableWriteOptions`、`WrittenValue`、`XmlElement`、`XmlWriteOptions`

</details>

<a id="data-shapefile"></a>

### `@dajiaohuang/orbcraft/data/shapefile`

读取形状与属性记录，检查记录对应关系。只有在源坐标系明确时才能按经纬度投影。

`readProjection(wkt: string): ShapefileProjection`

**运行时**

`readDbf`、`readProjection`、`readShapefile`、`ShapefileError`

**仅类型**

`Shapefile`、`ShapefileField`、`ShapefileInput`、`ShapefileOptions`、`ShapefileProjection`、`ShapefileValue`

<a id="data-contours"></a>

### `@dajiaohuang/orbcraft/data/contours`

从标量网格提取等值线。检查无数据洞、网格边界和阈值恰好等于采样值的情形。

0.40 起逐格的行进方格改用 TypeScript，入口不再内联 WebAssembly 内核，gzip 后从约 13.4 kB 降到约 1.8 kB。结果与原内核逐位相同，见 `tests/unit/contours-0400.spec.ts`。

`contourLines(grid: ElevationGridView, levels: readonly number[]): ContourLines[]`

**运行时**

`contourAreas`、`contourBands`、`contourLines`

**仅类型**

`ContourArea`、`ContourBand`、`ContourLines`

<a id="data-hydro-tiles"></a>

### `@dajiaohuang/orbcraft/data/hydro-tiles`

读取分块的全球高程与海水连通水位，按窗口给出原生像元。清单自相矛盾或字节与清单不符会拒绝，不会解错后继续。

`createHydroTiles(options: HydroTilesOptions): HydroTiles`

<details><summary>展开 19 个导出名称</summary>

**运行时**

`createHydroTiles`、`decodeHydroPlanes`、`fetchHydroManifest`、`HYDRO_NODATA`、`HYDRO_UNREACHED`、`HydroDataError`、`HydroHttpError`、`HydroManifestError`、`HydroTiles`、`parseHydroManifest`

**仅类型**

`HydroBounds`、`HydroDiagnostics`、`HydroGrid`、`HydroManifestFetchOptions`、`HydroOverviewGrid`、`HydroSample`、`HydroSpillPlane`、`HydroTilesOptions`、`HydroWindow`

</details>

<a id="data-relief-window"></a>

### `@dajiaohuang/orbcraft/data/relief-window`

把多层 COG 或 GeoTIFF 合成小窗口，记录每个像元来自哪一层及其垂直基准。内置读取器优先，超出支持范围时可回退到 `geotiff`，离线时返回空窗口并列出失败。

`createReliefWindow(options: ReliefWindowOptions): ReliefWindow`

**运行时**

`createReliefWindow`、`gridTiles`、`RELIEF_MISSING`、`ReliefTileAbsent`、`revealRangeHeaders`

**仅类型**

`ReliefBounds`、`ReliefLayer`、`ReliefTile`、`ReliefWindow`、`ReliefWindowFailure`、`ReliefWindowOptions`、`ReliefWindowResult`、`ReliefWindowSource`

<a id="data-image-window"></a>

### `@dajiaohuang/orbcraft/data/image-window`

从等经纬瓦片金字塔取视口影像，重采样为一块北在上的 RGBA 窗口。请求数、并发和缓存都有上限，没有数据的像素保持透明。

`createImageWindowLoader(source: ImageWindowSource, options?: ImageWindowLoaderOptions): ImageWindowLoader`

<details><summary>展开 18 个导出名称</summary>

**运行时**

`createImageWindowLoader`、`ImageWindowError`、`imageWindowTileKey`、`imageWindowToCanvas`、`METRES_PER_DEGREE`、`planImageWindow`、`resampleImageWindow`

**仅类型**

`GeographicPyramid`、`ImageWindowBounds`、`ImageWindowErrorCode`、`ImageWindowLoader`、`ImageWindowLoaderOptions`、`ImageWindowPlan`、`ImageWindowRequest`、`ImageWindowResult`、`ImageWindowSource`、`ImageWindowTile`

`TilePixels`

</details>

<a id="data-cog"></a>

### `@dajiaohuang/orbcraft/data/cog`

不依赖 geotiff，按范围请求读取 COG 的瓦片、条带和概览，并转换为米。先核对 `images` 里的单位、nodata 和地理参考。

`openCogFile(input: RangeSource | string | ArrayBuffer | Uint8Array, options?: CogOpenOptions & {range?: HttpRangeReaderOptions}): Promise<CogFile>`

<!-- exports:start -->

<details><summary>展开 15 个导出名称</summary>

**运行时**

`CogError`、`CogFile`、`bytesRangeSource`、`cogElevationSource`、`cogImageBounds`、`httpRangeSource`、`openCogFile`

**仅类型**

`CogDiagnostics`、`CogElevationOptions`、`CogErrorCode`、`CogImage`、`CogOpenOptions`、`CogSamples`、`GeoKeyValue`、`RangeSource`

</details>

<!-- exports:end -->

<a id="data-quantized-mesh"></a>

### `@dajiaohuang/orbcraft/data/quantized-mesh`

解码和编码 Cesium quantized-mesh-1.0 地形瓦片。高度按瓦片头的最小值和最大值还原。

`decodeQuantizedMesh(input: ArrayBuffer | Uint8Array): QuantizedMesh`

<!-- exports:start -->

**运行时**

`QUANTIZED_MAX`、`QuantizedMeshError`、`decodeOctNormal`、`decodeQuantizedMesh`、`encodeQuantizedMesh`、`quantizedMeshVertices`、`rasterizeQuantizedMesh`、`readQuantizedMesh`

**仅类型**

`QuantizedMesh`、`QuantizedMeshEdges`、`QuantizedMeshHeader`、`QuantizedMeshInput`

<!-- exports:end -->

<a id="data-rgb-dem"></a>

### `@dajiaohuang/orbcraft/data/rgb-dem`

把 Terrarium、Terrain-RGB 和 16 位灰度 PNG 解码成米。PNG 解码不依赖 canvas。 0.50 起 `decodePng` 读取 Adam7 隔行图片和 1、2、4 位的灰度与调色板图片；8 位和 16 位的非隔行图片走原来的路径，结果不变。

`decodeDemTile(input: ArrayBuffer | Uint8Array, encoding: DemEncoding, options?: DemDecodeOptions): Promise<DemTile>`

<!-- exports:start -->

**运行时**

`PngError`、`decodeDemTile`、`decodePng`、`demTileGrid`、`isPng`、`pngToRgba`

**仅类型**

`DecodedPixels`、`DemDecodeOptions`、`DemEncoding`、`DemTile`、`PngImage`

<!-- exports:end -->

<a id="data-units"></a>

### `@dajiaohuang/orbcraft/data/units`

长度单位、EPSG 单位代码和换算成米。原始单位保存在元数据里。

`toMetres(values: ArrayLike<number>, options?: ToMetresOptions): Float32Array`

<!-- exports:start -->

**运行时**

`METRES_PER_UNIT`、`convertLength`、`epsgOfLengthUnit`、`lengthUnitFromEpsg`、`parseLengthUnit`、`toMetres`

**仅类型**

`ElevationMetadata`、`LengthUnit`、`ToMetresOptions`

<!-- exports:end -->

## 专题与历史资料

- [选择格式适配器](../adapters.md)
- [点数据导出与辅助图层](../misc-apis.md)
- [点格式与三轴参数](../writers-triaxial-0155.md)
- [水位瓦片的格式与失败处理（next）](../hydro-tiles.md)
- [地形窗口的输出约定（next）](../relief-window.md)

<a id="data-cell-overlap"></a>

### `@dajiaohuang/orbcraft/data/cell-overlap`

`cellOverlap(source, target)` 计算经纬取样网格与另一套格网在球面上的精确面积重叠。源样本按 `registration` 取足迹：`'node'`（默认，与 `ElevationGridView` 相同）为节点前后各半个间距，`'cell'` 为像元本身。每个足迹按球面面积分给它覆盖的目标格，所以由这些权重得出的统计量在任意分辨率组合下都守恒面积。`areaMean` 用同一组权重求每格已知样本的面积平均值和已知样本覆盖的面积占比，`noData` 和非有限值不计入，没有已知样本的格为 `NaN`。单位、基准和数值含义由调用方决定，输入不被修改。权重可以缓存后传给 `cellBathymetry` 复用。

<!-- exports:start -->

**运行时**

`areaMean`、`cellOverlap`

**仅类型**

`CellLayout`、`CellOverlap`、`OverlapSpans`、`SampleGrid`、`SampleLayout`

<!-- exports:end -->
