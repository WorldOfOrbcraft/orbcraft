# 无头场景、渲染和资产生产

[全库手册](../README.md) · [无头版](../headless-agent.md) · [批量资产生产](../production.md)

要让代理用 JSON 建立场景、修改参数并交付少量文件，使用开发分支的 `./agent`。需要自定义生成器、处理外部地形或并行生产多个镜头时，使用 `./production` 系列。每个入口都有自己的运行环境。装好主库并不能保证本机有硬件编码器或图形驱动。

```ts
import {createOrbcraftAgent} from '@dajiaohuang/orbcraft/agent'

const agent = createOrbcraftAgent({directory: 'outputs'})
const initial = await agent.call('eval', {scene: {seed: 31, segments: 64}})
if (initial.ok) {
  const check = await agent.call('inspect', {at: [75, 18], base: initial.rev})
  console.log(check)
}
```

从 `./agent` 调用时操作名作为第一个参数，第二个参数只带操作字段。需要重复交互时保留同一个实例。独立包包含同一接口，解压后的脚本还支持 JSONL 和 MCP stdio。[十五步示例](../agent-recipes.md)覆盖三种场景和跨场景恢复。

`./agent`、`orbcraft-agent` 命令和独立包都在开发分支，尚未发布，只能从源码检出里的 `rtk bun run build:agent` 或 `rtk bun run build:lib` 得到。要直接出视频和模型，用七个预设（`orbit`、`portrait`、`flyby`、`loop`、`prop`、`studio`、`print`）加 `export`：

```ts
const prop = await agent.call('eval', {preset: 'prop'})
if (prop.ok) {
  const result = await agent.call('export', {base: prop.rev, name: 'prop-31',
    out: ['unreal', 'unity'], options: {diameterM: 2}})
  console.log(result)
}
```

可导出 MP4、WebM、动画 GLB、带 PBR 贴图的 GLB、Unity 包、Unreal 用 glTF、STL 和单张贴图。格式与选项、尺寸时序、失败回滚见[无头手册](../headless-agent.md)。视频需要本机 FFmpeg。Unity 和 Unreal 只验证到文件层，没有在编辑器里实测，见 [Unity](../agent-unity.md) 与 [Unreal](../agent-unreal.md)。Blender 5.3.1 读回时，动画模型要手动设置帧率和活动相机，`pbr` 的多级 `MSFT_lod` 会同时可见。

<a id="production-svg"></a>

## 可编辑的 SVG 与画布录像（next）

三个 SVG 写出器都只返回文本，不碰 DOM，也不替宿主保存文件。输出是分层的普通路径与渐变，没有脚本、外部引用和嵌入位图。分层组按 Inkscape 图层写出，在其他矢量编辑器里是普通命名组，没有逐一在 Figma、Illustrator 中核对。

```ts
import {orbitSvg} from '@dajiaohuang/orbcraft/production/orbit-svg'
import {planetSvg} from '@dajiaohuang/orbcraft/production/planet-svg'
import {reliefSvg} from '@dajiaohuang/orbcraft/production/relief-svg'
import {prepare} from '@dajiaohuang/orbcraft/production'

const orbit = orbitSvg({width: 320, height: 180, bodies: [{x: 160, y: 90, radius: 40, color: '#3a78c8', accent: '#9fd0ff', shadow: '#10244a'}]})
const {bytes: planet} = planetSvg(prepare({segments: 64, width: 320, height: 180}))
const heights = Float32Array.from({length: 256}, (_, i) => (i % 16 - 6) * 20)
const {bytes: relief, details} = reliefSvg({width: 16, height: 16, bounds: [10, 40, 12, 42], heights}, {title: '示意', credit: '合成数据', width: 800})
const hasSvg = (text: string) => /<svg\b/.test(text)
console.log(hasSvg(orbit), hasSvg(planet), hasSvg(relief), details.overBudget)
```

应输出 `true true true false`。行星图和地形图在根元素前有 XML 声明。三种图的输入和适用范围如下。

- **`orbitSvg`**。输入是已经投到图像像素上的天体、碎片、六角格和预测折线，坐标向右和向下，颜色用十六进制。它是示意插图，用平面径向渐变代替表面纹理、大气与逐像素光照，没有星空、轨迹、标签和选中标记。非有限数、非正尺寸、非法颜色和超过 `orbitSvgLimits`（每边 16384 像素、8192 个天体、32768 块六角格、4096 条预测线、20 万个预测点、16 MiB 输出）会抛出 `RangeError`。输入不被改动，相同输入给出相同文本。详见[轨道场景 SVG](../orbit-svg.md)。
- **`planetSvg`**。输入是 `prepare` 得到的生产场景，按第 0 帧镜头画一幅正射行星图：地形分色、海岸线、等高线、光影、可选经纬网各成一组，写出 `{bytes, details}`。几何是海平面球，地形只改颜色与光影，不改轮廓，所以山脉不会像光栅渲染那样出现在边缘。文本超过 `maxBytes`（默认 8 MB）时按固定顺序降级，`details.degraded` 逐项记录。光影分级近似渲染器逐像素光照，夜侧偏亮。已在 Chromium 里把 320 × 320 的渲染与光栅渲染对照，水陆在圆盘内侧 0.8 倍范围内约 92.5% 像素一致，样本只有这一组，细节与限制见[行星 SVG](../planet-svg.md)。它已接入无头操作的 `svg` 输出。
- **`reliefSvg`**。输入是区域的像元中心高程，纬度从北到南排列，输出等距圆柱投影、北在上的单张矢量图：深浅分层的海与陆、湖、露出海床、冰、海岸线、等值线、图例和调用方给出的出处。投影只在标准纬线上东西向比例准确，离开越远偏差越大，所以不能用来量距离。轮廓在相邻像元中心之间线性插值，格子过粗时边缘呈折面。等值线由库里的 WebAssembly 内核追踪，没有 WebAssembly 的环境不能用。文本超过 `maxBytes`（默认 8 MB）时依次放宽笔画、去掉次等值线、标签和部分色带，海岸线、边框、图例和出处不会被去掉。超出上限仍写出最小形态，`details.overBudget` 为 `true`。它只画网格里的数据，不区分科学数据与示意，应在 `basis` 里写明。耗时实测只有一台桌面机：Bun 下 1024 × 512 网格、34 个等级约 1.3 秒、文件 2 至 5 MB，不代表其他设备。详见[地形 SVG](../relief-svg.md)。

保存由宿主负责，网页上可以把文本放进类型为 `image/svg+xml` 的 `Blob` 下载。宿主的原生保存接口要自己做白名单、对话框和大小检查，不要把路径或通用写文件接口交给不可信脚本。

要在浏览器里把画布场景录成 WebM，用 `./production/capture`。它只用 `MediaRecorder` 和画布捕获轨，不抓屏幕、麦克风和系统声音。下面假定宿主已有画布 `canvas` 与视频元素 `preview`，在页面卸载时调用 `disposePreview()`。

```ts
import {createCanvasWebMRecorder} from '@dajiaohuang/orbcraft/production/capture'

let previewUrl: string | undefined
const recording = createCanvasWebMRecorder({
  frame: () => canvas,
  onRecording: clip => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    previewUrl = URL.createObjectURL(clip.blob)
    preview.src = previewUrl
  },
  onError: reason => console.warn(reason),
})
recording.start({fps: 30, seconds: 45})
function disposePreview() {
  recording.dispose()
  if (previewUrl) URL.revokeObjectURL(previewUrl)
}
```

`frame` 每次返回一张可读且非零尺寸的画布，尺寸变化时按原采集尺寸加黑边。输出默认最大 1920 × 1080，可到 3840 × 2160，帧率 1 至 60，时长默认 120 秒、最短 1 秒，编码字节默认上限 64 MiB。优先 VP8，其次 VP9 或浏览器的 WebM 默认。超出字节上限的录像被丢弃并以 `'size'` 报告，没有音轨。后台标签页或渲染过慢会降低实际帧数。`await recording.stop()` 可提前结束并取得同一份 `clip`。`addWebMDuration` 只给未建索引的流式 WebM 头写入时长，其他文件原样返回。用 `blob:` 地址播放需要应用的内容安全策略放行。这个模块没有在多个浏览器上逐一实测，浏览器和编码器是否可用以实际结果为准，见[画布录像](../capture-webm.md)。

## 导入参考

<a id="agent"></a>

### `@dajiaohuang/orbcraft/agent`

开发分支的四个操作共用会话。可先调用 `agentSpec()` 获取紧凑说明，`agentTools` 提供四份工具定义。详见[场景、输出和回退](../headless-agent.md)。

<details><summary>展开 16 个导出名称</summary>

**运行时**

`AgentFault`、`agentSpec`、`agentTools`、`createOrbcraftAgent`、`runAgentCli`

**仅类型**

`AgentData`、`AgentImage`、`AgentKind`、`AgentOperation`、`AgentOptions`、`AgentPoint`、`AgentPreview`、`AgentResult`、`OrbcraftAgent`、`SystemBody`、`SystemScene`

</details>

<a id="production"></a>

### `@dajiaohuang/orbcraft/production`

行星网格、拓扑检查、相机路径与[镜头轨道](production-pipeline.md#镜头轨道)、CPU 渲染和基础网格编码。通过 `recipe` 规范化参数，再用 `prepare` 生成可共享的场景。`glbMesh` 给出各 GLB 写出器共用的行星网格、材质和数据块，单位为米。

<!-- exports:start -->

<details><summary>展开 66 个导出名称</summary>

**运行时**

`ProductionRegistry`、`albedo`、`builtinPlugins`、`cameraOf`、`createRegistry`、`createRenderer`、`defaults`、`ease`、`easings`、`frameCount`

`fromProject`、`glb`、`glbMesh`、`groundTrack`、`heightmap`、`inspect`、`obj`、`packGlb`、`paint`、`paletteStops`

`palettes`、`pathShot`、`prepare`、`quad`、`recipe`、`render`、`rigConstantFill`、`rigFrameShot`、`rigSeconds`、`rigShot`

`shotAt`、`slerpCentre`、`starfield`、`stl`、`turntableShot`、`validatePath`、`validateRig`、`withPreset`

**仅类型**

`CameraKey`、`CameraPlugin`、`CameraRig`、`CheckIssue`、`CheckPlugin`、`DataClass`、`Easing`、`ExportContext`、`Exporter`、`ExporterPlugin`

`FollowBody`、`FollowOrbit`、`FollowTrack`、`GlbBlock`、`MaterialPlugin`、`PluginKind`、`PluginOf`、`PresetPlugin`、`Production`、`ProductionPlugin`

`Recipe`、`ReliefEdit`、`RigSegment`、`Sampler`、`Shot`、`SourcePlugin`、`Surface`、`SurfaceOptions`

</details>

<!-- exports:end -->

<a id="production-node"></a>

### `@dajiaohuang/orbcraft/production/node`

Node 和 Bun 的批量生产、视频编码探测、文件写出和[可取消的帧序列](../production-028-frame-pool.md)。需要手动控制每一帧时使用 `renderFrames`。

<details><summary>展开 17 个导出名称</summary>

**运行时**

`canThread`、`createBuiltins`、`createProducer`、`expandGrid`、`main`、`png`、`probeVideoEncoders`、`produce`、`renderFrames`

**仅类型**

`EncoderOptions`、`ExportContext`、`Exporter`、`Format`、`FrameOptions`、`ProducerOptions`、`ProductionJob`、`VideoEncoder`

</details>

<a id="production-formats"></a>

### `@dajiaohuang/orbcraft/production/formats`

图像合成、立方体贴图、PBR 贴图、纹理层级、带镜头动画的 GLB、网格和容器。先用文件头和尺寸检查完整性，再交给目标查看器。`animatedGlb(scene)` 返回 `{bytes, details}`，一秒动画对应一秒视频，镜头固定为正交相机，自定义镜头按取样帧写出。

<details><summary>展开 28 个导出名称</summary>

**运行时**

`animatedGlb`、`compose`、`crc32`、`cubeFaces`、`cubemap`、`equirect`、`gltfPbr`、`ktx2`、`lodChain`、`mipChain`

`normalMap`、`ormMap`、`readGlb`、`readKtx2`、`sampleGrid`、`starfield`、`threeMF`、`unzip`、`usdz`、`uvSurface`

`zip`

**仅类型**

`CompositionOptions`、`ImageEncoder`、`PbrOptions`、`Placement`、`Texture`、`ZipEntry`、`ZipOptions`

</details>

<a id="production-light"></a>

### `@dajiaohuang/orbcraft/production/light`

不同渲染器共用的光照参数和着色代码。跨设备对照时固定时间、相机、材质和输出尺寸。

**运行时**

`glslLight`、`light`、`lightContract`、`shade`、`space`、`spaceColor`、`starHash`、`wgslLight`

<a id="production-gpu"></a>

### `@dajiaohuang/orbcraft/production/gpu`

浏览器中的 WebGL 行星渲染。二维地图的栅格合成另见 [GPU 投影](gpu.md)。

**运行时**

`createGpuRenderer`

**仅类型**

`DrawOptions`、`GpuRenderer`、`GpuRendererOptions`、`StreamOptions`

<a id="production-webgpu"></a>

### `@dajiaohuang/orbcraft/production/webgpu`

WebGPU 网格渲染。先探测环境，再验证实际设备和着色器能否初始化。

**运行时**

`createWebGpuRenderer`、`hasWebGpu`

**仅类型**

`WebGpuMesh`、`WebGpuRenderer`、`WebGpuRendererOptions`

<a id="production-webcodecs"></a>

### `@dajiaohuang/orbcraft/production/webcodecs`

浏览器视频编码和 MP4、WebM 封装。按实际编解码器、尺寸和帧率查询支持情况。

<details><summary>展开 11 个导出名称</summary>

**运行时**

`encodeVideo`、`hasWebCodecs`、`muxMp4`、`muxWebm`、`videoCodecSupport`

**仅类型**

`EncodedVideo`、`EncodeOptions`、`MuxSample`、`MuxTrack`、`VideoCodecName`、`VideoSource`

</details>

<a id="production-wgpu"></a>

### `@dajiaohuang/orbcraft/production/wgpu`

由宿主调用本机原生渲染程序。使用前准备对应的二进制及驱动，执行设备探测。

**运行时**

`encodeNative`、`nativeGpu`、`nativeGpuBinary`、`nativeRequest`、`renderNative`

**仅类型**

`NativeGpuInfo`、`NativeGpuOptions`

<a id="production-cuda"></a>

### `@dajiaohuang/orbcraft/production/cuda`

面向已配置 CUDA 后端的生产工具。先运行 `probeCuda`，在业务输入上验证实际设备和输出。

<details><summary>展开 19 个导出名称</summary>

**运行时**

`cameraAt`、`createCudaRenderer`、`cudaExporters`、`editTable`、`encodeCudaVideo`、`lightTable`、`prepareCuda`、`probeCuda`、`productionLight`、`selectRenderer`

`spacePixel`、`surfaceAngles`

**仅类型**

`CudaProbe`、`CudaProduction`、`CudaSurfaceOptions`、`CudaVideoOptions`、`FrameRenderer`、`PaletteTable`、`ProductionBackend`

</details>

<a id="production-worker"></a>

### `@dajiaohuang/orbcraft/production/worker`

帧线程的启动脚本，没有命名导出。由 `renderFrames` 按需装载。自建打包器要保留它和依赖块的相对路径。

<a id="production-relief-svg"></a>

### `@dajiaohuang/orbcraft/production/relief-svg`

把区域高程网格写成一张可编辑的等距圆柱矢量地图。只含数字和字符串运算，输入不被改动，输出超预算后逐级简化，仍超预算时检查 `details.overBudget`。等值线用库里的 WebAssembly 内核追踪。

`reliefSvg(input: ReliefSvgInput, options?: ReliefSvgOptions): ReliefSvgResult`

**运行时**

`reliefSvg`

**仅类型**

`ReliefSvgInput`、`ReliefSvgOptions`、`ReliefSvgResult`

<a id="production-orbit-svg"></a>

### `@dajiaohuang/orbcraft/production/orbit-svg`

把已经投影到像素上的轨道场景写成可编辑 SVG。调用方先自己投影，天体颜色和光照方向都是示意，不是已渲染画面的像素副本。

`orbitSvg(input: OrbitSvgInput, options?: OrbitSvgOptions): string`

**运行时**

`orbitSvg`、`orbitSvgLimits`

**仅类型**

`OrbitSvgBody`、`OrbitSvgBodyKind`、`OrbitSvgForecast`、`OrbitSvgInput`、`OrbitSvgOptions`、`OrbitSvgTile`

<a id="production-planet-svg"></a>

### `@dajiaohuang/orbcraft/production/planet-svg`

把生产场景写成一张分层的正射行星 SVG，用第 0 帧镜头。地形起伏只改颜色与光影，不改球面轮廓。

`planetSvg(scene: Production, options?: PlanetSvgOptions): {bytes: string; details: Record<string, unknown>}`

**运行时**

`planetSvg`

**仅类型**

`PlanetSvgOptions`

<a id="production-capture"></a>

### `@dajiaohuang/orbcraft/production/capture`

在浏览器里把画布场景录成 WebM。调用方负责合成画面、播放、地址寿命和保存。不抓屏幕和声音，是否可用取决于浏览器的 `MediaRecorder`。

`createCanvasWebMRecorder(options: CanvasWebMRecorderOptions): {start(options?): boolean; stop(): Promise<CanvasWebMClip | undefined>; readonly active: boolean; readonly elapsed: number; dispose(): void}`

**运行时**

`addWebMDuration`、`canvasWebMMaximumBytes`、`createCanvasWebMRecorder`

**仅类型**

`CanvasWebMClip`、`CanvasWebMError`、`CanvasWebMRecorderOptions`、`CanvasWebMStartOptions`
