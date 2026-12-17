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

## 导入参考

<a id="agent"></a>

### `@dajiaohuang/orbcraft/agent`

开发分支的四个操作共用会话。可先调用 `agentSpec()` 获取紧凑说明，`agentTools` 提供四份工具定义。详见[场景、输出和回退](../headless-agent.md)。

<details><summary>展开 14 个导出名称</summary>

**运行时**

`AgentFault`、`agentSpec`、`agentTools`、`createOrbcraftAgent`、`runAgentCli`

**仅类型**

`AgentData`、`AgentImage`、`AgentKind`、`AgentOperation`、`AgentOptions`、`AgentPoint`、`AgentPreview`、`AgentResult`、`OrbcraftAgent`

</details>

<a id="production"></a>

### `@dajiaohuang/orbcraft/production`

行星网格、拓扑检查、相机路径、CPU 渲染和基础网格编码。通过 `recipe` 规范化参数，再用 `prepare` 生成可共享的场景。

<details><summary>展开 50 个导出名称</summary>

**运行时**

`albedo`、`builtinPlugins`、`cameraOf`、`createRegistry`、`createRenderer`、`defaults`、`frameCount`、`fromProject`、`glb`、`heightmap`

`inspect`、`obj`、`packGlb`、`paint`、`palettes`、`paletteStops`、`pathShot`、`prepare`、`ProductionRegistry`、`quad`

`recipe`、`render`、`shotAt`、`starfield`、`stl`、`turntableShot`、`validatePath`、`withPreset`

**仅类型**

`CameraKey`、`CameraPlugin`、`CheckIssue`、`CheckPlugin`、`DataClass`、`ExportContext`、`Exporter`、`ExporterPlugin`、`GlbBlock`、`MaterialPlugin`

`PluginKind`、`PluginOf`、`PresetPlugin`、`Production`、`ProductionPlugin`、`Recipe`、`ReliefEdit`、`Sampler`、`Shot`、`SourcePlugin`

`Surface`、`SurfaceOptions`

</details>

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

图像合成、立方体贴图、PBR 贴图、纹理层级、网格和容器。先用文件头和尺寸检查完整性，再交给目标查看器。

<details><summary>展开 27 个导出名称</summary>

**运行时**

`compose`、`crc32`、`cubeFaces`、`cubemap`、`equirect`、`gltfPbr`、`ktx2`、`lodChain`、`mipChain`、`normalMap`

`ormMap`、`readGlb`、`readKtx2`、`sampleGrid`、`starfield`、`threeMF`、`unzip`、`usdz`、`uvSurface`、`zip`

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
