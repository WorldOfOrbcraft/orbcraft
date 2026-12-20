# 生产管线：镜头、印刷、矢量图、三维和批量运行

[全库手册](../README.md) · [无头版](../headless-agent.md) · [无头场景与资产](assets.md)

一份 `orbcraft-run/1` 配方可以从同一颗行星同时生成静帧、帧序列、MP4/WebM、高 DPI 海报与分块、SVG/PDF 地图、带位移贴图的 glTF 和模拟快照。库函数、`orbcraft-agent run` 命令和 MCP 工具 `orbcraft_run` 用同一种配方格式。每次运行都写一个新文件夹，`run.json` 最后写出，记录配方哈希、每个输出的输入哈希和全部文件的 SHA-256。配方相同时，两次运行的 `outputHash` 相同。

```ts
import {runProduction} from '@dajiaohuang/orbcraft/production/run'

const recipe = {
  format: 'orbcraft-run/1', name: 'atlas-a',
  scene: {seed: 31, segments: 128, width: 640, height: 360, fps: 24, camera: 'rig',
    rig: {start: {longitude: 0, latitude: 10, fill: .7}, segments: [
      {kind: 'orbit', seconds: 2, degrees: 60, easing: 'ease-in-out'},
      {kind: 'fly-to', seconds: 2, longitude: 120, latitude: -20, fill: .85}]}},
  variants: [{id: 'ice', patch: {palette: 'ice'}}, {id: 'basalt', patch: {palette: 'basalt'}}],
  map: {title: 'Atlas', points: [{id: 'port', at: [20, 10], label: 'Port'}]},
  outputs: [{format: 'frames', ffmpeg: 'auto'}, {format: 'poster', paper: 'a2', dpi: 300},
    {format: 'map-pdf', paper: 'a4', font: 'cjk'}, {format: 'gltf', mode: 'texture'}],
}
const first = await runProduction(recipe, {directory: 'outputs', fonts: {cjk: 'C:/Windows/Fonts/msyh.ttc'}})
// 改了第二段镜头后再跑，未变的帧、分块和整份输出校验后复制
const second = await runProduction({...recipe, name: 'atlas-b'}, {directory: 'outputs', reuse: 'atlas-a'})
console.log(first.outputHash, second.totals)
```

## 镜头轨道

`recipe.rig` 是一串依次衔接的镜头段，取代 `turns` 和 `path`。四种段：

| 段 | 字段 | 运动 |
| --- | --- | --- |
| `hold` | `seconds` | 停在上一段结束处 |
| `orbit` | `seconds`、`degrees`（默认 360）、`latitude`、`fill`、`easing` | 绕自转轴转动，纬度和取景线性过渡 |
| `fly-to` | `seconds`、`longitude`、`latitude`、`fill`、`easing`、`arc` | 沿大圆插值，`arc` 控制中途拉远的幅度（van Wijk 与 Nuij 2003 的缩放平移思路），对跖点经四分之一圈的中途点 |
| `follow` | `seconds`、`body`、`fill`、`lagS`、`blendS`、`easing` | 跟随圆轨道星下点（Vallado 的二体关系）或给定采样轨迹 |

缓动有 `linear`、`smooth`、`smoother`、`ease-in`、`ease-out`、`ease-in-out`、`sine`。省略 `seconds` 时片长取轨道总长，最多 300 秒。轨道末段之后保持最后的镜头。`rigShot(rig, t)` 是纯函数，多线程渲染和单线程结果逐字节相同。不变的段落让相同时间的帧输入哈希不变，增量运行据此只重渲改动的帧。

## 印刷与矢量

`posterLayout` 按纸张、毫米尺寸、横竖、DPI（36 到 2400）和出血算像素。`writePoster` 按 256 行一带流式写 PNG，内存与幅面高度无关；zlib 输入固定 256 KiB 一块，IDAT 固定 1 MiB 一段，带高不同时文件逐字节相同。PNG 带 pHYs 分辨率，sRGB 模式写 sRGB、gAMA 和 cHRM，`print-safe` 模式写嵌入的 ICC v2 sRGB 配置。`writePosterTiles` 按块输出并写 `tiles.json`，每块有自己的输入哈希。

`print-safe` 是作者设置，不是印刷机的 ICC 转换：在 CIELAB 中对彩度做软拐点压缩（默认 55 开始，85 封顶），并把黑点抬到 L\*=10。纸白保持纯白。交付印厂前仍应由对方按其输出条件转换。

`mapDocument` 把投影、海陆、晕渲、经纬网、海岸线、路线、地点和标注组装成分层矢量文档。`vectorSvg` 写 `<g id>` 分层和 `<text>` 标注。`vectorPdf` 写 PDF 1.7 路径和文字，默认 Helvetica（WinAnsi），传入 `parseFont` 解析的 TrueType 字体（ttf 或 ttc 中的一个字面）时嵌入子集，用 Identity-H 编码并附 ToUnicode，复制出的文字就是原文。标注光晕标为 `/Artifact`，可用 `halos: false` 关掉。CFF 轮廓字体暂不支持。

## 三维导出与快照

`gltfDisplacement` 写带基色、法线、ORM 和 16 位高度贴图的 glTF。`mesh` 模式顶点已按高程位移，`texture` 模式顶点在参考球面上，供引擎在 GPU 上细分位移。glTF 还没有通过的位移扩展，映射写在材质 `extras.displacement`：`displacementM = max(clampBelowM, biasM + scaleM × (code − 1)/65534)`，0 表示缺测。

`snapshotGlb` 把模拟的一瞬写成 GLB：天体共用一个二十面细分球，各节点带平移和缩放；粒子是 POINTS，轨迹是 LINE_STRIP，都用 `KHR_materials_unlit`。坐标先按 `origin` 重定原点再除以 `unitM`，所以行星系统在原点附近仍保留米级细节。输入默认 +Z 向上，写出时换成 glTF 的 +Y 向上。时间、参考系和数据类别（科学、作者设定或示意）写在 `extras`。`gravitySnapshot` 和 `orbitalSnapshot` 从两种模拟器的状态生成快照，质量按 CODATA 2018 的 G = 6.6743e-11 m³ kg⁻¹ s⁻² 由 G m 换算。

## 视频

`writeSequence` 写 `frames/00000.png` 起的帧和 `sequence.json`。本机有 ffmpeg 时 `ffmpeg: 'auto'` 会调用它合成 MP4 或 WebM，命令行参数总会记在索引里，缺 ffmpeg 时可以照抄执行。库不打包 ffmpeg。浏览器里用 `encodeRecipeVideo`，它把同样的 CPU 帧画进画布后交给 WebCodecs：H.264 封 MP4，VP9 或 AV1 封 WebM。像素与无头帧相同，压缩后的字节取决于浏览器编码器。

## 可复现性

哈希覆盖引擎指纹（WASM 内核的 SHA-256 与管线修订号）、网格与高程摘要、规范化的配方和每帧的镜头。x264 和 libvpx 用 `-fflags +bitexact -flags:v +bitexact -map_metadata -1` 调用，同一 ffmpeg 版本下 MP4 字节可复现。不同 ffmpeg 版本、不同字体文件或换了平台的 zlib 都会改变部分文件的哈希，`run.json` 会如实记录。

<a id="production-run"></a>

### `@dajiaohuang/orbcraft/production/run`

批量运行配方。`runProduction` 校验配方、为每个变体建网格（同一几何设置共享）、逐个输出比较输入哈希，可复用则校验后复制，否则生成。失败时删除本次新建的文件夹。字体只按宿主注册的名称引用，配方里不能写路径。

<!-- exports:start -->

<details><summary>展开 21 个导出名称</summary>

**运行时**

`PIPELINE_REVISION`、`RecipeError`、`RunFault`、`canonicalJson`、`createRunCache`、`engineFingerprint`、`meshDigest`、`resolveVariants`、`runFormats`、`runOptions`

`runProduction`、`validateRunRecipe`

**仅类型**

`RunCache`、`RunFile`、`RunFormat`、`RunManifest`、`RunOptions`、`RunOutput`、`RunOutputRecord`、`RunRecipe`、`RunVariant`

</details>

<!-- exports:end -->

<a id="production-sequence"></a>

### `@dajiaohuang/orbcraft/production/sequence`

确定性帧序列、可选的 ffmpeg 合成和逐帧复用。

<!-- exports:start -->

**运行时**

`frameInputs`、`sequenceArgs`、`writeSequence`

**仅类型**

`EncodeRecord`、`SequenceFrame`、`SequenceIndex`、`SequenceOptions`、`SequenceResult`

<!-- exports:end -->

<a id="production-poster"></a>

### `@dajiaohuang/orbcraft/production/poster`

流式海报 PNG 和分块海报，Node 与 Bun 可用。

<!-- exports:start -->

<details><summary>展开 13 个导出名称</summary>

**运行时**

`paperSizes`、`posterLayout`、`projectedRaster`、`writePoster`、`writePosterTiles`

**仅类型**

`PaperSize`、`PosterOptions`、`PosterResult`、`PosterSize`、`PosterTile`、`PosterTileIndex`、`ProjectedRaster`、`ProjectedView`

</details>

<!-- exports:end -->

<a id="production-print"></a>

### `@dajiaohuang/orbcraft/production/print`

不依赖 Node 内置模块的版面、投影栅格、矢量文档、SVG、PDF、字体子集和印刷色彩工具，浏览器也能用。PDF 需要调用方提供 deflate 函数，例如 `fflate` 或 Node 的 `zlib.deflateSync`。

<!-- exports:start -->

<details><summary>展开 41 个导出名称</summary>

**运行时**

`PathRecorder`、`applyPrintSafe`、`buildSfnt`、`canonicalJson`、`eachCommand`、`mapDocument`、`paperSizes`、`parseFont`、`parseHex`、`posterLayout`

`printSafeDefaults`、`printSafeRgb`、`projectedRaster`、`srgbIcc`、`subsetTrueType`、`svgPathData`、`toHex`、`validateDocument`、`vectorPdf`、`vectorSvg`

**仅类型**

`ColourMode`、`LabelItem`、`LabelStyle`、`MapDocumentOptions`、`MapDocumentResult`、`MapLine`、`MapPoint`、`PaperSize`、`PathData`、`PathItem`

`PdfOptions`、`PdfResult`、`PosterSize`、`PrintSafeOptions`、`ProjectedRaster`、`ProjectedView`、`RasterImage`、`SfntFont`、`VectorDocument`、`VectorLayer`

`VectorStyle`

</details>

<!-- exports:end -->

<a id="production-snapshot"></a>

### `@dajiaohuang/orbcraft/production/snapshot`

模拟快照 GLB。

<!-- exports:start -->

**运行时**

`gravitySnapshot`、`orbitalSnapshot`、`snapshotGlb`

**仅类型**

`SimulationSnapshot`、`SnapshotBody`、`SnapshotOptions`、`Vec3`

<!-- exports:end -->

<a id="production-gltf-displacement"></a>

### `@dajiaohuang/orbcraft/production/gltf-displacement`

带纹理和位移贴图的行星 glTF。编码器由调用方传入，Node 下可用 `./production/node` 的 `png`。

<!-- exports:start -->

**运行时**

`gltfDisplacement`

**仅类型**

`DisplacementOptions`

<!-- exports:end -->

<a id="production-recipe-video"></a>

### `@dajiaohuang/orbcraft/production/recipe-video`

浏览器里用 WebCodecs 把配方编码成视频。

<!-- exports:start -->

**运行时**

`encodeRecipeVideo`

**仅类型**

`RecipeVideoOptions`

<!-- exports:end -->
