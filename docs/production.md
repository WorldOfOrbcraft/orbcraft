# 星球资产输出

在无界面环境中，让代理修改配方、查一个点、撤回修改或导出文件，请从[无头版](headless-agent.md)开始。它与批量生产器共用行星网格和渲染内核。批量格式、外部高程源、插件和编码器配置见下文。

在 Studio 的「资产输出」面板里，移动星球选择视点，调整海平面和地形夸张，再选群岛、冰川或熔岩材质。可拖动时间轴检查镜头。Studio 支持 PNG、四视图、WebP、底色贴图、WebM、GLB、OBJ 和 STL。导出使用当前地形快照，包括已显示的板块漂移。把时间设为 0 可回到原始地形。

这里借鉴了 [Sculta](https://github.com/wrong-nebula/sculta) 的参数化编辑、无界面预览和几何检查流程。实现针对球面地形，独立于 Sculta。三维网格、静帧和动画共享同一套顶点、法线和配色。

## 批量生产

用 Node.js 22 或更高版本运行已构建的命令行。[轨道镜头示例](examples/production-orbit.json) 生成 120 帧。下表列出全部内置格式，[资产套件示例](examples/production-assets.json) 一次输出其中 12 种。省略 `formats` 时默认输出 `png`、`quad`、`mp4` 和 `glb`。

| 任务格式 | 文件与依赖 |
| --- | --- |
| `png`、`quad` | RGBA 静帧与四视图，内置 PNG 编码 |
| `albedo`、`heightmap` | 底色与 16 位灰度高程，内置 PNG 编码 |
| `glb`、`obj`、`stl` | 顶点色模型、带法线网格与二进制三角面，无外部依赖 |
| `webp`、`webm`、`mp4` | PATH 中的 FFmpeg 分别需支持 libwebp、libvpx-vp9、libx264 |
| `pbr` | `planet-pbr.glb`：PBR 材质，内嵌底色、切线空间法线和 ORM 三张 PNG 贴图，带切线；附 `MSFT_lod` 细节层级链 |
| `normal`、`orm` | 法线贴图；遮蔽、粗糙度、金属度打包贴图。遮蔽为示意的凹度估计，不是光线追踪烘焙 |
| `equirect`、`albedo-ktx2`、`cubemap` | 4 倍网格宽的等距柱状底色 PNG；带 mip 的 KTX2 等距柱状底色；六面立方体 KTX2 |
| `3mf`、`usdz` | 带逐顶点颜色的 3MF（毫米）；USDZ（米制、Y 向上，ASCII USD 层） |
| `atmosphere` | 加大气光晕和云层的静帧，二者都是示意图层，清单的 `illustrative` 字段注明 |
| `frames` | `frames/` 下的 PNG 序列和 `frames.json` 索引，渲染和压缩都在 worker 线程完成 |
| `prores`、`webm-alpha` | 透明背景的 ProRes 4444（`.mov`）和带透明通道的 VP9 WebM |

```sh
rtk bun run build:lib
rtk node scripts/produce.mjs inspect docs/examples/production-orbit.json
rtk node scripts/produce.mjs build docs/examples/production-orbit.json .local/gallery
```

安装发布包后可调用 `orbcraft-produce`，加 `--resume` 可续跑。输入为一个 JSON 任务或任务数组，见[双场景示例](examples/production.json)。任务名限 1 至 80 个英文字母、数字、下划线和连字符。每个任务单独建目录，已有目录不会被覆盖。若中途失败，保留已生成文件，最后写入的 `manifest.json` 标志该任务完成。检查命令只输出 JSON，适合脚本读取。

## 使用自己的地形

在 Studio 下载项目，把任务 JSON 与项目放在同一目录。项目路径相对任务文件解析。未指定项目时按种子生成示意地形。项目提供半径、相机经纬度、海平面和夸张系数，任务设置可以覆盖它们。编辑按数组顺序应用，输入高程保持原样。

```json
{
  "name": "north-ridge",
  "project": "my-world.orbcraft.json",
  "settings": {
    "width": 1920, "height": 1080, "segments": 512,
    "longitude": 18, "latitude": 35, "fill": 0.84,
    "turns": -1, "seconds": 12, "fps": 30,
    "edits": [
      {"mode": "raise", "longitude": 18, "latitude": 35, "radiusM": 350000, "strengthM": 2000}
    ]
  },
  "formats": ["png", "quad", "mp4", "glb", "obj"]
}
```

- `seed` 为无符号 32 位整数。球面以东经、北纬为正，半径、海平面和笔刷以米为单位。笔刷支持 `raise`、`lower` 和 `flatten`。整平目标为 `targetM`，默认 0。每次笔刷按大圆距离做二次衰减。
- `segments` 为 12 至 768 之间的偶数。网格跨经度接缝共享顶点，每极只有一个顶点。检查报告包含边的配对及方向、翻面数、欧拉示性数和缺测数。缺测点用基准球面灰色标识。海下地形按深度着色，几何保持在基准球面。顶点半径为 `radiusM + exaggeration × max(0, elevationM − seaLevelM)`。
- `palette` 可选 `archipelago`、`ice`、`basalt`。`background` 可选 `space` 或 `transparent`。透明通道保留于 PNG，MP4 的透明区域为黑色。GLB 是米制 Y 向上、零经线朝 +Z 的带顶点色模型，OBJ 仅含网格和法线。独立查看器的灯光会影响外观。
- 画幅宽高均为 32 至 4096 的偶数。静帧为转台第 0 帧，四视图为赤道正面、东侧、背面和北极，固定 768 × 768。`fill` 是外接球直径相对短边的比例。转台从设定经度出发，旋转 `turns` 圈，末端不重复起始帧。帧数取 `fps × seconds` 四舍五入且最少一帧。浏览器实时录制 WebM 时应保持页面在前台，精确帧数交付请用命令行。
- 导出只包含球面地形。Studio 的矢量、标签、自定义着色器和相机缩放不参与导出。示意地形和艺术配色不提供科学测量依据。输入项目使用保存的网格，命令行不会自动重新运行板块漂移模拟。

## 镜头和贴图

- `settings.path` 优先于 `turns`。提供 2 至 1024 个关键帧，每帧含 `at`、`longitude`、`latitude`、`fill`。时间从 0 严格递增到 1。两帧以上的成片包含首尾镜头。经度连续插值，向东跨日期线写 150 到 210。起点上的 `easing` 控制下一段，默认 `linear`，可选 `smooth`。
- 两张等距经纬贴图均为 `(segments + 1) × (segments / 2 + 1)`，北极在上，首尾列重复接缝。底色缺测点透明。高程保留编辑后、海平面裁切和夸张前的数值。读取 `manifest.json` 中的 `metadata["height.png"]`，跳过编码 0，按 `minM + (code - 1) × stepM` 还原米数。
- STL 不记录单位，默认数值按米输出。调用 `stl(scene, unitsPerMetre)` 可按目标软件的单位和模型比例缩放。

## 插件注册表

来源、材质、镜头、检查、预设和导出器都通过同一个注册表扩展，接口相同：一个带 `kind` 和 `id` 的普通对象。`createRegistry(plugins)` 复制内置项后注册新插件。`prepare(settings, terrain, {plugins})` 按 `palette`、`source`、`camera` 解析，`createProducer(extra, {plugins})` 还会读取导出器和预设。内置注册表只读，同类重复 id 会报错。[各类插件示例](examples/production-plugins.ts) 每种写了一个。

| 种类 | 内置项 | 作用 |
| --- | --- | --- |
| `source` | `value-noise`（Rust 内核） | 返回按经纬度取高程（米）的采样器，并声明数据类别 `scientific`、`authored` 或 `illustrative` |
| `material` | `archipelago`、`basalt`、`ice` | 按相对海平面高度给出 sRGB，可选粗糙度 |
| `camera` | `turntable`、`path` | 按帧给出经纬度和画面占比 |
| `check` | 无 | 返回问题列表，非空则检查报告失效 |
| `preset` | `thumbnail`、`hd-orbit`、`uhd-orbit` | 任务的 `preset` 字段合并在 `settings` 之下 |
| `exporter` | 见上表 | 写入一个文件，返回值进入清单 |

自定义镜头和材质含函数，不能传给 worker 线程。使用自定义镜头的场景自动在调用线程渲染。WebGL2 预览目前只认内置镜头。

## 批量与续跑

`expandGrid(job, {seed: [1, 2], palette: ['ice', 'basalt']})` 把一个任务展开为参数网格，任务名依次为 `<name>-0` 到 `<name>-3`，最后一个键变化最快。`createProducer(extra, {resume: true})` 按任务内容（项目文件哈希、预设、设置、格式）算缓存键，写进清单的 `key`。目录中清单的键相同则直接复用。只有 `.progress.json` 且键相同的目录跳过已完成的资产继续写。键不同的已有目录一律报错，不会覆盖。每个资产先写 `.partial-` 前缀的临时文件，完成后再改名。同一生产器里只差镜头和画幅的相邻任务共用一次场景准备。

## 视频编码

视频帧在 `node:worker_threads` 上并行渲染，每个线程持有一个 WASM 实例，帧缓冲在线程间转移而不复制，按帧序送入 FFmpeg。缓冲在管道接受数据后才回到池中，管道满时暂停渲染。输出与单线程逐字节相同。`createProducer(extra, {encoders: {threads, video}})` 中 `threads: 0` 退回单线程。`video` 可选 `libx264`（默认）、`h264_nvenc`、`hevc_nvenc`、`av1_nvenc` 或 `auto`。`probeVideoEncoders()` 先看 FFmpeg 是否列出编码器，再试编码一帧，只有试编码成功才算可用。`auto` 在 NVENC H.264 可用时选它，否则退回 libx264，清单记录实际使用的编码器。

## 运行时分工

| 层 | 责任 | 生命周期 |
| --- | --- | --- |
| Rust / WebAssembly | 示意地形噪声、球面顶点、索引和法线，离线投影、深度测试与着色 | 每段视频复用网格和临时缓冲，画面占比固定时复用星空 |
| GPU / WebGL2 | Studio 预览与实时 WebM 录制的顶点变换、光照和背景 | 每个场景上传一次网格，逐帧更新相机，结束调用 `dispose()` |
| TypeScript | 配方校验、数据源与笔刷、材质、镜头插值、拓扑检查、序列化和编码调度 | 浏览器与 Node 共用场景，Node 编码器单独导入 |

`@dajiaohuang/orbcraft/production/gpu` 的 `createGpuRenderer(canvas, scene)` 在无法创建 WebGL2 上下文时返回 `null`。Studio 可切回 Rust 软件渲染。同一种子下 CPU 与 WebGL2 的星空使用同一个整数哈希，光照常数也相同（单测从 WASM 读回比对）。光栅化细节仍有差异。需要固定帧序列时使用命令行。创建渲染器后保持场景不变，修改网格后重新创建渲染器。

## 代码调用

```ts
import {prepare, inspect, render, glb} from '@dajiaohuang/orbcraft/production'

const scene = prepare({seed: 38, segments: 384})
const stats = inspect(scene)
if (!stats.valid) throw Error('Invalid surface')
const rgba = render(scene, 0)
const model = glb(scene)
```

`prepare(settings, terrain)` 也接受已有的 Orbcraft 高程网格。贴图、细节层级、PBR glTF、KTX2、3MF、USDZ 和多星球排布在 `@dajiaohuang/orbcraft/production/formats`，不用时不进入 `production` 入口。`compose(placements, {width, height})` 把多个场景按位置和大小排进一帧，可为每颗星球加示意的大气和云层。程序化批处理使用 `@dajiaohuang/orbcraft/production/node` 的 `produce(jobs, directory, root, inspectOnly)`。渲染逐帧送入编码器，不在内存中积攒整段视频。

连续出帧使用 `createRenderer(scene)`。`render(i)` 返回独立的 RGBA 帧，`renderInto(target, i)` 复用调用方的 `Uint8ClampedArray`。自定义采样器与高程网格二选一，缺测返回 `null`。配色函数接收相对海平面的高度和经纬度，返回打包的 sRGB 整数。

```ts
const custom = prepare({segments: 256}, undefined, {
  sample: (_lon, lat) => lat > 80 ? null : lat * 10,
  color: height => height > 0 ? 0xb4ab81 : 0x315b87,
})
```

宿主程序可为单个生产器注册导出器。JSON 只能选择已注册的名称。导出器须写入指定文件，返回值进入清单的 `metadata`。

```ts
import {writeFileSync} from 'node:fs'
import {createProducer} from '@dajiaohuang/orbcraft/production/node'

const run = createProducer({
  extent: {
    filename: 'extent.txt',
    write({scene, path}) {
      writeFileSync(path, String(scene.extentM))
      return {units: 'm'}
    },
  },
})
await run([{name: 'sample', formats: ['extent', 'glb']}], '.local/export')
```

## 性能复测

`rtk node tools/perf/production.ts` 测量预热后七组的中位数，加 `--pipeline` 再测 120 帧 1080p 的 MP4 和 PNG 序列作业。可传入旧版构建的 `production.js` 作对照。0.23.0 的对比数字见 [production-0230.md](production-0230.md)。

`rtk bun tools/perf/production-gpu.ts` 需要 Playwright Chromium。查看输出的设备名确认是否硬件加速。每组绘制八帧后读回一个像素同步，取七组中位数。结果不包含整帧回读、视频编码或屏幕呈现。
