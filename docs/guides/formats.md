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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="data"></a>

### `@dajiaohuang/orbcraft/data`

组合使用多种数据源时的汇总入口。只有一种格式时可直接选用下列子路径。

`cogSource(url: string, sample?: number, options?: Omit<CogOpenOptions, "signal">): ElevationSource`

**运行时**

`cogSource`、`decodeElevationPixels`、`decodeGeoTiff`、`openCog`、`pmtilesSource`、`xyzSource`

**仅类型**

`CogOpenOptions`、`ElevationSource`、`GridRequest`

<a id="data-geotiff"></a>

### `@dajiaohuang/orbcraft/data/geotiff`

解码完整 GeoTIFF 或按窗口读取 COG。需要 geotiff，远端读取还取决于服务器的范围响应。

`openCog(url: string, { range, blockSize, cacheSize, signal }?: CogOpenOptions): Promise<GeoTIFF>`

**运行时**

`cogSource`、`decodeGeoTiff`、`openCog`

**仅类型**

`CogOpenOptions`、`ElevationSource`、`GridRequest`

<a id="data-pmtiles"></a>

### `@dajiaohuang/orbcraft/data/pmtiles`

从单文件瓦片归档读取数据。宿主提供 pmtiles，核对归档声明的瓦片类型。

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

`contourLines(grid: ElevationGridView, levels: readonly number[]): ContourLines[]`

**运行时**

`contourAreas`、`contourBands`、`contourLines`

**仅类型**

`ContourArea`、`ContourBand`、`ContourLines`

## 专题与历史资料

- [选择格式适配器](../adapters.md)
- [点数据导出与辅助图层](../misc-apis.md)
- [点格式与三轴参数](../writers-triaxial-0155.md)
