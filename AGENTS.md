# Orbcraft

Use rtk for shell commands. This repository owns the shared planetary canvas.
Keep core independent of React, application databases and Earth datasets.
Coordinates are body-fixed east-positive longitude and north-positive latitude
in degrees; distances and elevations use metres. Planet radii are explicit.
Preserve source data; display simplification must not mutate inputs.
Changes to Homo/Evo/Solar require reconciling their active writer and work first.
Current user scope includes modular, composable render backends, GPU layers,
terrain/data adapters, editing, world packs and simulation. Keep capability
declarations honest: an optional adapter is not proof of a working integration.
Scientific data, authored settings and illustrative simulations remain distinct.
Run bun run check and focused interaction tests after foundation changes.

## 无头操作

在源码检出中运行 `rtk bun run build:agent` 生成无头包。用 `rtk proxy node artifacts/agent/scripts/agent.mjs spec`
查看四个操作，`rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-session.jsonl` 试用无写盘流程。
常规开发版包提供 `orbcraft-agent` 和 `@dajiaohuang/orbcraft/agent`。多轮任务保持一个进程，按需取场景、探针和预览。
用 `base` 检查版本，文件只导出到宿主指定根目录的新子目录中。详见[无头用法](docs/headless-agent.md)。

## T3 调度

主线程持有目标、验收条件、工作区和最终交付。先读当前分支、差异、未跟踪文件和已有任务的交接记录。
有并行授权且工作可以隔离时，按模块分派实现、数据、性能和测试。主线程同时做接口设计、跨模块接线和集成。
新一轮只接手有实际缺口的工作。局部修补和已定位的小问题由当前负责人直接处理。

### 模型路由

下表是 2026-12-17 在此 T3 环境核对的目录。模型名是调度参数，显示名可能不同。
每个线程首次用 `delegate_task` 前调用一次 `orchestrator_capabilities`。调度错误或用户改点提供方时再查。
以当前 `canRunChildTask`、跨提供方能力、模型及选项为准。目录可见不等于调用已成功。

| 用户称呼 | providerInstanceId | model | 适合独立交付的工作 |
| --- | --- | --- | --- |
| Opus | `claudeAgent` | `claude-opus-5-5` | 算法、架构、误差界、复杂性能与跨模块复核 |
| Sonnet | `claudeAgent` | `claude-sonnet-5-5` | 完整功能、渲染与交互、数据管线、生命周期 |
| Haiku | `claudeAgent` | `claude-haiku-5-5` | 有界检索、契约核对、最小复现、聚焦回归 |
| Sol | `codex` | `gpt-6.2-sol`，目录另有 `gpt-6.1-sol` | 端到端实现、Rust 与 TS 接线、实机测量 |
| Terra | `codex` | `gpt-6.1-terra` | 地理数据、来源核验、内容校验和边界测试 |
| Cursor | `cursor` | `composer-2.5`，明确要求 Auto 时用目录中的 `auto-smart` | 隔离的代码任务、消费端接入、构建复现 |
| DeepSeek | `cursor` | `deepseek-v41-flash-1017` | 独立实现、边界用例、算法或性能对照 |

这些分工是起点。用户指定模型、数量和职责时以用户要求为准。DeepSeek 经 Cursor 路由，不能把 Auto 当作指定的 DeepSeek。
若模型不可用，说明是哪一路、原因及未覆盖任务，保留可独立推进的工作，未经同意不切换模型或转用外部 CLI。

例如，用户指定 Cursor 下的 DeepSeek 做一次只读审查，可以给 `delegate_task` 传以下参数。

```json
{
  "title": "Review projection seams",
  "target": {"providerInstanceId": "cursor", "model": "deepseek-v41-flash-1017"},
  "mode": "async",
  "isolation": "shared",
  "role": "review",
  "task": "Read only. In Orbcraft compare src/geometry with the corresponding tests for antimeridian crossings. Report a counterexample and file locations, or explain the coverage. Prefix commands with rtk. Do not edit, commit, push or delegate."
}
```

1. **划界**。按写入所有权分组。共享检出中每个文件只有一位写者，包括锁文件、生成器和测试基线。
   主线程通常保留 `package.json`、公共入口、构建、版本、根文档和最终 Git 操作。跨分支独立交付用 T3 的 `isolation: "worktree"`，
   其起点是父提交。需要未提交代码时选共享检出并明确路径。
2. **路由**。同提供方且原生支持目标模型与设置时用宿主原生子代理。用户指定 T3、其他提供方、独立检出、
   后台任务或超出原生槽位时用 `delegate_task`。把目标写进 `target.providerInstanceId` 与 `target.model`，
   选项放 `target.options`。只传任务必需上下文，禁止传密钥、凭据和私有配置内容。
3. **下发**。每份简报写明目标和用户约束、仓库与基点、可写路径、只读依赖、验收命令、交付物、禁止改动和交接方式。
   例如 “只改 `src/labels/areas.ts` 与对应测试。保留输入，验证空锚点和跨日界线。交回差异、测试结果与限制。由主线程提交。”
   子任务默认不再分派。复核要独立开新的 `delegate_task`，说明目标、可质疑的假设和希望核查的证据。
4. **收敛**。保留任务标识，按 T3 的 `next` 接收完成通知，不轮询。替换或不再需要的任务用 `task_cancel` 停止。
   重启或交接后先核对实际文件和活动写者，再恢复未完任务。区分“任务已返回”和“内容已交付”。
5. **验收**。读差异与失败用例。核对性能的输入、设备、冷启动和复用、精度与内存代价，再跑集成检查。
   回报改动范围、可复现命令、结果、残余限制和实际提交状态。提交、推送、发布、部署和对数据库写入分别按用户授权执行。

## 工作范围与验收

按任务触及的层选择验证。以下是可分派的工作范围，不表示每次任务要改遍全库。

| 工作面 | 主要位置 | 要核验的结果 |
| --- | --- | --- |
| 坐标、测地、球面和平面、投影、拓扑 | `src/{core,geodesy,geometry,projections}` | 正逆变换、极点、日界线、孔洞、薄环、容差、源数据不变 |
| 相机、手势、标签、点选和叠加 | `src/{view,labels,overlays,render}` | 放大、拖动、触屏、遮挡、取消与恢复，静止与预览可对照 |
| 计算内核和图形后端 | `src/{native,gpu,raster,three}`, `native/{compute,graph,cuda,wgpu}` | TS 参考、Rust/WASM 与 GPU 数值或像素对照，资源寿命、真实设备与降级 |
| 地形、数据和外部引擎 | `src/{terrain,data,adapters,integrations,server}` | 坐标单位、缺测、分块缓存、断网、按需加载和无可选依赖的安装包 |
| 编辑、世界、关系、时间、六角格 | `src/{editor,worlds,content,graph}` | 保存回读、撤销、证据、历法边界、路径和预算，保留原始精度 |
| 物理、演化与程序生成 | `src/{physics,simulation,procedural}` | 初始条件、守恒或误差、收敛、固定种子、示意与科学模拟的适用界限 |
| 组件、主题、示例和站点 | `src/{react,styles,guides,site}`, `demo/` | 组合与按需引用、明暗、手机、键盘、真实页面交互，作品数据与专用视觉留在对应站点 |
| 图片、视频、三维和代理接口 | `src/production/`、无头入口、CLI、MCP | 同一配方预览、检查、增量编辑、回退和批量导出。冷启动只加载请求所需模块，结果可复现 |
| 工具、性能、打包与文档 | `src/{bundler,perf}`, `tools/`, `scripts/`, `runtime/`, `tests/`, `docs/` | 类型、模块边界、体积、消费者安装、基准与示例。只改生成源，核对生成结果 |

基础改动执行 `rtk bun run check` 和相关交互测试。公共入口、样式、原生或打包改动先
`rtk bun run build`，用新产物跑 `rtk bun run test:unit` 和 `rtk bun run test:browser`。
不要在同一个输出目录并发重建。性能结论附同输入基线和校验结果，分开说明模拟、软件光栅、实机和未测路径。
跨到其他仓库时先读该仓库的规则，核对分支、工作区及活跃写者。共享库不存作品专有内容、站点密钥或未经核实的科学结论。
