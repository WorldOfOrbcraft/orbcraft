# 0.28 数据入口的可选 peer 类型

> 本页记录 0.28 的行为。当前 `./data/pmtiles` 已内置 v3 读取器，`header()` 返回 `PmtilesHeader`。当前依赖边界见[集成契约](integration-contract.md)。

`./data` 的声明文件不再引用 `geotiff` 与 `pmtiles`。未安装这两个 peer 的宿主在严格模式（不开 `skipLibCheck`）下，可以从 `./data` 使用 `xyzSource` 等 API。

## 约定

- `./data` 的运行时导出不变：`cogSource`、`decodeElevationPixels`、`decodeGeoTiff`、`openCog`、`pmtilesSource`、`xyzSource` 及源链接函数；动态导入保持原样，peer 仅在调用时加载。
- `./data/geotiff` 与 `./data/pmtiles` 仍使用 peer 自带的完整类型：`openCog` 返回 `Promise<GeoTIFF>`，`pmtilesSource().header()` 返回 pmtiles 的 `Header`。使用它们仍需安装对应 peer。
- 聚合入口用 `src/data/cogTypes.ts` 里的结构类型：`CogTiff`、`CogImage`、`PmtilesSource`、`PmtilesHeader` 等。其中 `GridRequest`、`ElevationSource`、`CogOpenOptions` 也移到该文件，`./data/geotiff` 继续导出同名类型。
- 类型测试 `tests/unit/data-028-optional.spec.ts` 断言 `GeoTIFF`、`GeoTIFFImage`、pmtiles `Header` 可赋给结构类型，并断言直接入口的返回类型与 peer 完全一致。

## `./data` 里的结构类型覆盖范围

`CogTiff`：`getImage`、`getImageCount`、`readRasters`（含 `bbox`、`resX`、`resY`）。
`CogImage`：宽高、样本数、`getFileDirectory().getValue`（`CogScalarTag`、`CogVectorTag` 中的标签）、`getGeoKeys`、`getTiePoints`、`getGDALNoData`、`getOrigin`、`getResolution`、`getBoundingBox`，以及保留 `interleave` 重载的 `readRasters`。
`PmtilesHeader` 字段与 pmtiles 4.5 的 `Header` 一一对应，`internalCompression`、`tileCompression`、`tileType` 为 number（peer 的枚举可赋值）。

## 未能兼容的用法

从 `./data` 取得的结果在类型上不含以下成员，需要时改从 `./data/geotiff` 或 `./data/pmtiles` 调用，或显式安装 peer 后断言类型：

- `readRasters` 的 `pool` 选项，以及 `GeoTIFF` 的其他成员（`getGhostValues`、`parseFileDirectoryAt` 等）。
- `getFileDirectory().getValue` 的其他标签名；`getGeoKeys()` 的值为 `unknown`，不带 geotiff 的 `GeoKeyName` 约束。
- pmtiles 的 `TileType`、`Compression` 枚举名：从 `./data` 取得的 header 只给 number。
- `pmtilesSource` 的返回对象只暴露 `id`、`read`、`header`，与 peer 返回类型一致，没有额外成员。

## 验证

- `rtk bun test tests/unit/data-028-optional.spec.ts tests/unit/data-028-range.spec.ts tests/unit/shaking-0160-data.spec.ts`
- `rtk bun run --bun tsc --noEmit -p tsconfig.json` 与 `-p tsconfig.tests.json` 在 data 相关文件无新错误。
- 用 `tsc --declaration` 发出 `data/{index,geotiff,pmtiles}`，在无 geotiff、pmtiles 的目录以 `skipLibCheck:false` 编译一个使用 `xyzSource`、`openCog`、`pmtilesSource` 的宿主文件，通过；对照直接导入 `data/geotiff.d.ts` 仍报 TS2307，符合预期。
