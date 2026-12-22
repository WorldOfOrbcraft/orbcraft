# Agent 与生产后端清单

碰撞记录可用 `{"op":"eval","from":"collision-1","sample":"all"}` 导入动态场景。天体的出现、消失和合并半径变化按求解器接触时刻切换。回放使用独立时钟，原始物理时间见事件与快照的 timeS。

在独立包中运行 `node scripts/agent.mjs spec science` 查询十二种计算模型的参数。用 `node scripts/agent.mjs batch docs/examples/agent-science.jsonl --dir ./science-output` 运行连续气候实验和牛顿引力回放。后者将物理时长压缩为四秒，CSV 时间为回放秒。紧凑模式省略轨迹数组。需要跨进程交接时请保存完整的 gravity.scene 与诊断。

用 `node scripts/agent.mjs batch docs/examples/agent-continuation.jsonl --dir ./continuation-output` 试用续算。gravity.from 和 climate.from 推进同一会话的物理状态，eval.from 加载引力或碰撞回放。用 `node scripts/agent.mjs batch docs/examples/agent-fragments.jsonl --dir ./fragments-output` 试用二次碰撞。天体数量变化时，设 snapshots 为 true 记录快照，按从零开始的 sample 读取物理状态或导出静止场景。

从 `27af8d51` 盘点后加入内置动画与缓存。运行 `node scripts/agent.mjs spec media` 查询当前包。五类场景共 50 个输出选项，其中 43 个可在 PATH 为空的 Node 环境生成。包含跨场景同名格式。批量配方另有 13 个选项。

| 场景 | 无外部程序 | 需要外部程序 |
| --- | --- | --- |
| planet | 18 项，含无损动画、网格、引擎包和纹理 | MP4、WebM |
| gas | PNG、四视图、时间分镜、纹理、GLB、JSON、GIF、APNG | MP4、WebM |
| system | 10 项，含交互网页、立体声、采样轨迹和动画模型 | MP4、WebM、带声音 MP4 |
| map | SVG、GeoJSON、PDF、PNG | 无 |
| hex | SVG、JSON、CSV | 无 |

`offline` 是行星、多天体、地图、气候、轨道和相对论射线的默认档位。六角格使用精确寻路。模拟精度、图像分辨率和编码保真度是三个不同的指标。APNG 可保留 RGBA8，GIF 有调色板限制，GLB 动画使用单精度浮点数。

| 入口 | 路径和边界 | 独立使用与依赖 |
| --- | --- | --- |
| CLI | `src/agent/cli.ts`：`spec`、`eval`、`batch`、`run`、`mcp`；batch 在进程内保留会话 | `scripts/agent.mjs`；普通包的 `orbcraft-agent`，或 `scripts/build-agent.ts` 生成的可迁移包。后者打包依赖并保留 Node 内置模块，运行时无需安装 npm 包 |
| MCP | `src/agent/mcp.ts`，由 CLI 按需加载；stdio 传输 | 同一 agent 会话和操作，不是另一套渲染实现；宿主负责启动及输出目录 |
| 库 | `src/agent/index.ts`、`src/agent/session.ts`；`package.json` 的 `./agent` | Node/Bun 调用 `createOrbcraftAgent`；发现入口不预加载渲染器 |
| 批量生产 | `src/production/runRecipe.ts`、`run.ts`；CLI `run` 和 MCP `orbcraft_run` | 配方可生成图、帧序列、视频、海报、地图和模型；帧序列 FFmpeg 默认 `never`，`auto` 可选、`require` 缺失时报错。具体格式见 `docs/headless-agent.md` |
| 生产库 | `src/production/index.ts`、`node.ts`，以及 `package.json` 的 `./production` 子路径 | 可脱离 agent 直接调用；Node 文件输出与浏览器能力分开，不能据此推断 agent 自动选择所有后端 |

## 渲染与可选依赖

### 地图 PNG 的边界

地图 PNG 在进程内绘制投影路径、格网、点线和标签。绘制时使用宿主 TrueType 字体，缺字数写入 `missingGlyphs`。无字体环境有内置 ASCII 字形。暂不做复杂文字塑形、双向排版或彩色字形绘制。PDF 继续使用 Helvetica。不同字体环境、不同后端的像素不保证相同。

同一 Windows 主机的带标签地图热运行中位数如下。旧路径包含 PDF 转 PNG 的进程开销。该结果只覆盖地图导出。

| 尺寸 | 原 Poppler 路径 | 内置光栅器 |
| --- | ---: | ---: |
| 768 × 480 | 55 ms | 8 ms |
| 2048 × 1024 | 175 ms | 24 ms |
| 4096 × 4096 | 606 ms | 113 ms |

### 生产后端

| 路径 | 证据及限制 |
| --- | --- |
| CPU / WASM | `src/production/render.ts` 使用内嵌 raster WASM；`src/production/frames.ts`、`worker.ts` 提供帧工作线程。`docs/headless-agent.md` 说明行星单图与预览使用进程内 CPU 光栅化 |
| 浏览器 | `src/production/gpu.ts` 是 WebGL2，`webgpu.ts` 和 `webgpuShaders.ts` 是 WebGPU；`capture.ts`、`webcodecs.ts`、`webcodecsMux.ts` 提供浏览器捕获和编码相关路径。依赖浏览器实际 API 和设备支持，不能等同于无头 Node 可用 |
| 原生 wgpu | `src/production/wgpu.ts` 探测可选 `orbcraft-wgpu` 二进制及适配器；`encoders.ts` 尝试原生渲染后可走 CPU。编码仍可调用外部 FFmpeg；源码存在不证明二进制或 GPU 已就绪 |
| CUDA | `src/production/cuda.ts`、`src/native/cuda.ts`：可选 Node/Bun 原生插件；`selectRenderer` 的 auto 可回退 CPU，显式 CUDA 不可用时报错。NVENC 能力单独探测，部分容器仍需 FFmpeg |
| 外部程序 | `src/agent/formats.ts` 的媒体目录列出 MP4、WebM 和带声轨的 MP4 需要 FFmpeg，地图 PNG 使用内置 CPU 光栅器；行星视频编码见 `src/agent/video.ts` 和 `src/production/ffmpeg.ts`。编码器可用性由 `src/production/videoCodec.ts` 探测 |

## 独立实现与复用边界

- `src/agent/systemRender.ts`、`systemVideo.ts`、`systemHtml.ts` 和 `systemGlb.ts` 负责系统场景的图像、视频、离线 HTML 与模型；与行星生产管线并存，不应假定所有格式使用同一渲染器。
- `src/agent/map.ts`、`mapRaster.ts` 与 `src/production/mapDocument.ts`、`pdf.ts`、`vector.ts` 是地图及矢量输出路径；地图 PNG 的外部转换依赖不能推广为所有 PNG 的依赖。
- `src/production/png.ts`、`pngStream.ts`、`gltf.ts`、`stl.ts`、`pdf.ts` 等为无需浏览器界面的输出实现；具体入口和支持格式以各模块及 `src/agent/formats.ts` 为准。
- 行星与多天体的 APNG 和 GIF 通过 `src/production/animation.ts` 共用内置流式编码器。同一会话的图像和音频预览复用由 `session.ts` 管理。

## 独立包复验与性能边界

在源码根目录运行 `rtk bun run build:agent`，再执行以下命令。旧版目录指解包后含 `dist/agent.js` 的目录。独立包用户可运行 `node scripts/agent.mjs spec media` 查看每种场景的格式及依赖。

- `rtk proxy node tools/perf/agent-standalone.mjs` 清空子进程 PATH，核对无需外部程序的导出文件和清单哈希。行星 18 项、多天体 10 项、地图 3 项、六角格 3 项，同名格式跨场景重复计数。
- `rtk proxy node tools/perf/agent-animation.mjs <旧版目录>` 比较真实 APNG 文件。旧版编码及逐帧解码校验需要 FFmpeg。每档交替导出三次取中位数，计入渲染、编码、写盘与清单哈希，不计场景准备和解码。
- `rtk proxy bun tools/perf/agent-transit.ts` 单测渲染和像素一致性。`rtk proxy node tools/perf/agent-media.mjs <旧版目录>` 单测会话预览，重复命中缓存的耗时不能代表首次导出。

Windows、Node 24.14.1，基线 27af8d51，测量期间有其他测试并行运行。静止大行星前有小卫星移动，48 帧解码 RGBA 全部一致。离线 1920×1080 从 1367.3 ms 降到 63.4 ms，文件从 206271 增至 266212 字节。实时 960×540 从 321.3 ms 降到 19.5 ms，文件从 81323 增至 95857 字节。变化区域覆盖全屏时不能外推这些倍数。该验证仅覆盖软件渲染，不代表 GPU 或外部引擎实机结果。
