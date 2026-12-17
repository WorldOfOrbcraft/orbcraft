# Orbcraft 无头模式

目标是让代理在没有页面、显卡、数据库或常驻网络服务的环境里完成一次可复现的编辑。
参考 [Sculta 的代理接口](https://github.com/wrong-nebula/sculta/blob/main/AGENTS.md) 对工具数量、场景检查和增量反馈的取舍。
Orbcraft 使用自己的 JSON 场景，沿用现有行星配方、球面投影和六角网格语义。

## 运行

在源码目录安装好开发依赖后，生成可复制的无头包并试跑[十五条请求](examples/agent-session.jsonl)。

```sh
rtk bun run build:agent
rtk proxy node artifacts/agent/scripts/agent.mjs spec
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-session.jsonl
rtk proxy node artifacts/agent/scripts/agent.mjs eval docs/examples/agent-planet.json --dir ./outputs
```

前两条 Node 命令只向终端打印 JSON。最后一条读取[出图配方](examples/agent-planet.json)，在 `outputs/ice-31` 下写入 `planet.png`、`planet.glb`、`height.png` 和 `manifest.json`。再次执行时请更换输出根或配方里的 `name`。已有目录会触发 `output_exists`，其中的文件保持原样。

把 `artifacts/orbcraft-agent.tgz` 解到新目录，在解出的 `package` 目录运行 `node scripts/agent.mjs spec planet`。
保留 `dist` 下的分块和 `production-worker.js`。无需运行包管理器，无需浏览器。测试环境为 Node 24 和 Bun 1.4.4。
程序化行星为示意数据，只有导出 MP4 要求本机 PATH 提供带 libx264 的 FFmpeg。

| 用法 | 命令 | 约定 |
| --- | --- | --- |
| 找入口 | `orbcraft-agent spec` | 说明、最小请求、可查询专题。追加 `planet`、`map`、`hex` 或 `modules` 查看一页说明 |
| 一次求值 | `orbcraft-agent eval input.json --dir ./outputs` | 一个请求。省略文件或用 `-` 从标准输入读取 |
| 连续编辑 | `orbcraft-agent batch edits.jsonl --dir ./outputs` | 保留场景，每行一条请求。空行忽略，出错后继续，出现过失败时进程最终退出码为 1 |
| MCP | `orbcraft-agent mcp --dir ./outputs` | 使用标准输入输出，单个进程保持一个会话，通知不产生回复 |

表中的命令名适用于包含该入口的开发版安装包。用解压目录时把命令名换成 `node scripts/agent.mjs`。
常规源码包运行 `rtk bun run build:lib` 后也可在项目根目录使用这个路径。选择构建产物时不要混用两份 `dist`。

## 先看一次调用

```json
{"op":"eval","scene":{"seed":31,"segments":64,"palette":"ice"},"name":"ice-31","out":["png","glb"]}
```

这条请求足以从空会话产出图和网格。省略 `out` 只在内存评估，不写文件。多轮修改使用同一进程，下一条只发
`{"op":"eval","base":1,"patch":{"longitude":75}}`。协议只接收 JSON 数据。字段和枚举由后端验证。

## 工具面

| 操作 | 输入 | 典型返回 |
| --- | --- | --- |
| `eval` | 新 `scene` 或当前场景的 `patch`，可选 `kind`、`base`、`preview`、`name`、`out` | 版本、改动字段、关键检查量。显式要求时才提供图像或导出清单 |
| `inspect` | 默认读当前摘要。按需传 `topic`、`at:[x,y]` 或 `preview` 三者之一 | 查询用法、当前配方、地表采样、投影位置、格子路径，或只生成预览。保持当前版本和撤销记录 |
| `tx` | `action` 取 `checkpoint`、`restore`、`undo`，命名存档用 `tag` | 仅操作当前会话内的场景。恢复时分配新版本，拒绝过期编辑 |
| `export` | `name`、`out` 和可选 `base` | 从已检查的同一场景批量写入新目录，清单附配方、版本、大小和校验值 |

只在 MCP 工具名前加 `orbcraft_`。CLI 的 `spec` 是 `inspect` 的快捷方式。
不为每个图层、投影、格式或模拟器增加一条工具。对尚未接入的模块，`modules` 提供库入口和适用边界。

## 场景和输出

| `kind` | 内容 | 预览 | `out` |
| --- | --- | --- | --- |
| `planet`，默认 | 内置地形、调色板、抬升、降低、压平、转台和关键帧镜头 | `single`、`quad`，PNG | `png`、`quad`、`height`、`glb`、`obj`、`stl`、`mp4` |
| `map` | 内置五种投影的带标记折线图，输入经纬度，探查返回像素和可见性 | `single`，SVG | `svg`、`geojson` |
| `hex` | 四种偏移布局，带阻挡和进入代价的可达格及最短路径 | `single`，SVG | `svg`、`json` |

1. 行星探针取最近网格节点，给出格距、查询偏差和原始高程。抬升 900 米的读回可能因浮点取整有微小差异。
   加入 `path` 时清除转台圈数，移除路径后默认转一圈。需要保留其他圈数时同时给 `turns`，或恢复检查点。
2. 地图省略 `zoom` 时自动适配画布。手动缩放后用 `patch: {"zoom":null}` 恢复自适应。
   SVG 沿短大圆弧绘制，GeoJSON 在日界线和极点分段。默认每度采样，超长数据按总弧长放宽间距，
   具体步长见清单的 `maxStepDeg`。原始点位保存在 `scene`。对跖点之间需要补中继点。
3. 六角格使用整数列、行。达到 `maxVisited` 后，尚未确定的格子返回 `unknown`。明确阻挡和搜索完成后没有到达的格子返回 `unreachable`。
   省略进入代价时每步为 1，也可设置为零。详见[有界可达范围](hex-reach-028.md)。

## 会话与回退

下面的每一行可直接送入同一个 `batch` 进程。用 `inspect` 取图时，图像在回复的 `image` 字段中。

```jsonl
{"op":"eval","scene":{"seed":31,"palette":"ice"}}
{"op":"tx","action":"checkpoint","tag":"start"}
{"op":"eval","base":1,"patch":{"longitude":75}}
{"op":"inspect","base":2,"preview":"quad"}
{"op":"export","base":2,"name":"ice-75e","out":["png","glb","height"]}
{"op":"tx","base":2,"action":"restore","tag":"start"}
```

- 新会话的 `rev` 为 0。成功求值、恢复和撤销都会分配新版本。可对四个操作传 `base`，过期时返回 `stale_revision`。
- `patch` 替换顶层字段。数组整体替换，`null` 恢复对应默认值。一次只能提供 `scene` 和 `patch` 之一。
  `changed` 列出同类场景的改动字段，`stalePreview` 或 `staleExport` 指向较早版本的输出。
- 一个会话可保留八个命名检查点和一级撤销。保存同名检查点会替换旧内容。回退只影响内存中的场景。
- 用 `{"op":"inspect","topic":"scene"}` 读回当前 `kind` 与 `scene`，下次只取这两个字段送入 `eval` 即可重放。
  输出目录默认是 `./orbcraft-out`。`name` 只接受 1 至 64 个英文字母、数字、下划线或短横线，并排除设备名。
  目录冲突返回 `output_exists`。完整目录最后写入 `manifest.json`，包含版本、配方和每个文件的 SHA-256。
  进程被外部强制结束后，缺少清单的残留目录应视为未完成。

## 库和 MCP 连接

常规开发包可直接调用同一会话。一次应用调用只传操作名及其参数，省略逐行传输用的 `op`。

```ts
import {createOrbcraftAgent} from '@dajiaohuang/orbcraft/agent'

const agent = createOrbcraftAgent({directory: './outputs'})
const first = await agent.call('eval', {kind: 'hex', scene: {start: [0, 0], maxCost: 3}})
if (first.ok) {
  const cell = await agent.call('inspect', {base: first.rev, at: [1, 0]})
  console.log(cell)
}
```

在 MCP 客户端指定启动命令 `node`，参数依次为解压目录中 `scripts/agent.mjs` 的绝对路径、
`mcp`、`--dir`、输出根目录的绝对路径。用 `tools/list` 发现四个操作。首次调用可用
`orbcraft_inspect` 配合 `{"topic":"spec"}`。工具回复给出短 JSON，预览单列到 MCP 图片块。
协议版本为 `2025-11-25`，仅声明工具能力。客户端对 SVG 图片支持不一，可改用 `export` 保存 SVG。
无需在项目中写入客户配置或令牌。

## 快路径

1. 无头入口只加载协议、参数说明和会话调度。请求说明或枚举工具无需加载几何、WASM、浏览器、UI 或视频编码器。
2. `planet` 使用 Rust/WASM 网格与 CPU 光栅化。默认快速网格 64 段、画面 512 × 512。显式配方始终优先。
   仅更改镜头时复用网格。预览用同一网格的小图，导出使用配方分辨率。程序化地形标记为示意。
3. `map` 走独立的无头矢量投影路径，`hex` 走有代价上限和访问上限的单源寻路。
   这两路的 SVG 不需要 WebGL 或浏览器。每次只加载所选后端。改地图镜头时只发 `patch`，
   会话会复用已校验的要素。只替换点集时也可保留原折线，详见[实测范围](agent-028-perf.md)。
4. 一次性任务用 CLI。批量和交互任务走逐行 JSON 或 MCP stdio，复用模块和当前场景。
   只给出短摘要和变更字段，按需读取完整配方。耗时测量单独记录进程启动、首次求值、热修改、检查和写文件。
5. 整个请求串行提交。先做字段与版本检查，再构建候选场景。检查、预览或任一导出失败时保留旧场景和版本。
   仅显式输出才创建文件。目录根由宿主确定，名称只允许单个安全路径段，不覆盖已有目录。
   以 `manifest.json` 标志完整交付。回退内存场景不会删除已经交付的文件。

## 宿主边界

- 坐标是东经为正、北纬为正的度数，长度和高程为米，六角格使用整数索引。数组整体替换。
- 命名检查点留在当前进程。要跨进程复用，保存 `inspect` 的 `scene` 或导出清单中的配方。
- 只做本机计算和文件产出。GPU、站点、数据库、凭据、部署配置和 MCP 客户端注册都由宿主控制。
- [MCP 生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)和[工具协议](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)约束 stdio 封装。标准输出只传协议数据。
