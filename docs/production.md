# 星球资产输出

在 Studio 的「资产输出」面板里，移动星球选择视点，调整海平面和地形夸张，再选群岛、冰川或熔岩材质。预览使用较低细分。PNG、四视图、WebM 和 GLB 使用导出时的地形快照，包括已显示的板块漂移。把时间设为 0 可回到原始地形。

这里借鉴了 [Sculta](https://github.com/wrong-nebula/sculta) 的参数化编辑、无界面预览和几何检查流程。实现针对球面地形，独立于 Sculta。三维网格、静帧和动画共享同一套顶点、法线和配色。

## 批量生产

用 Node.js 运行已构建的命令行。PNG、四视图和 MP4 需要 PATH 中的 FFmpeg，其中 MP4 还需要 libx264。检查和纯模型任务可以独立运行。

```sh
rtk bun run build:lib
rtk node scripts/produce.mjs inspect docs/examples/production.json
rtk node scripts/produce.mjs build docs/examples/production.json .local/gallery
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
