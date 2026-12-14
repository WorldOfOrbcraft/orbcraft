# 星球资产输出

在 Studio 的「资产输出」面板里，移动星球选择视点，调整海平面和地形夸张，再选群岛、冰川或熔岩材质。可拖动时间轴检查镜头。Studio 支持 PNG、四视图、WebP、底色贴图、WebM、GLB、OBJ 和 STL。导出使用当前地形快照，包括已显示的板块漂移。把时间设为 0 可回到原始地形。

这里借鉴了 [Sculta](https://github.com/wrong-nebula/sculta) 的参数化编辑、无界面预览和几何检查流程。实现针对球面地形，独立于 Sculta。三维网格、静帧和动画共享同一套顶点、法线和配色。

## 批量生产

用 Node.js 22 或更高版本运行已构建的命令行。[轨道镜头示例](examples/production-orbit.json) 在 5 秒内生成 120 帧，输出以下十种资产。省略 `formats` 时默认输出 `png`、`quad`、`mp4` 和 `glb`。

| 任务格式 | 文件与依赖 |
| --- | --- |
| `png`、`quad` | RGBA 静帧与四视图，内置 PNG 编码 |
| `albedo`、`heightmap` | 底色与 16 位灰度高程，内置 PNG 编码 |
| `glb`、`obj`、`stl` | 顶点色模型、带法线网格与二进制三角面，无外部依赖 |
| `webp`、`webm`、`mp4` | PATH 中的 FFmpeg 分别需支持 libwebp、libvpx-vp9、libx264 |

```sh
rtk bun run build:lib
rtk node scripts/produce.mjs inspect docs/examples/production-orbit.json
rtk node scripts/produce.mjs build docs/examples/production-orbit.json .local/gallery
```

安装发布包后可调用 `orbcraft-produce`。输入为一个 JSON 任务或任务数组，见[双场景示例](examples/production.json)。任务名限 1 至 80 个英文字母、数字、下划线和连字符。每个任务单独建目录，已有目录不会被覆盖。若中途失败，保留已生成文件，最后写入的 `manifest.json` 标志该任务完成。检查命令只输出 JSON，适合脚本读取。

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

## 运行时分工

| 层 | 责任 | 生命周期 |
| --- | --- | --- |
| Rust / WebAssembly | 示意地形噪声、球面顶点、索引和法线，离线投影、深度测试与着色 | 每段视频复用网格和临时缓冲，画面占比固定时复用星空 |
| GPU / WebGL2 | Studio 预览与实时 WebM 录制的顶点变换、光照和背景 | 每个场景上传一次网格，逐帧更新相机，结束调用 `dispose()` |
| TypeScript | 配方校验、数据源与笔刷、材质、镜头插值、拓扑检查、序列化和编码调度 | 浏览器与 Node 共用场景，Node 编码器单独导入 |

`@dajiaohuang/orbcraft/production/gpu` 的 `createGpuRenderer(canvas, scene)` 在无法创建 WebGL2 上下文时返回 `null`。Studio 可切回 Rust 软件渲染。GPU 星空采样和光栅化细节与离线输出有差异。需要固定帧序列时使用命令行。创建渲染器后保持场景不变，修改网格后重新创建渲染器。

## 代码调用

```ts
import {prepare, inspect, render, glb} from '@dajiaohuang/orbcraft/production'

const scene = prepare({seed: 38, segments: 384})
const stats = inspect(scene)
if (!stats.valid) throw Error('Invalid surface')
const rgba = render(scene, 0)
const model = glb(scene)
```

`prepare(settings, terrain)` 也接受已有的 Orbcraft 高程网格。程序化批处理使用 `@dajiaohuang/orbcraft/production/node` 的 `produce(jobs, directory, root, inspectOnly)`。渲染逐帧送入编码器，不在内存中积攒整段视频。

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

`rtk node tools/perf/production.ts` 测量预热后七组的中位数。可传入旧版构建文件路径作对照。Node 24.14.1、种子 38、1920 × 1080、384 分段下，本机旧版到新版的场景准备从 34.14 降到 18.16 毫秒，检查从 73.42 降到 3.74 毫秒，软件渲染每帧从 55.98 降到 24.23 毫秒，GLB 打包从 9.66 降到 1.54 毫秒。

`rtk bun tools/perf/production-gpu.ts` 需要 Playwright Chromium。查看输出的设备名确认是否硬件加速。每组绘制八帧后读回一个像素同步，取七组中位数。结果不包含整帧回读、视频编码或屏幕呈现。
