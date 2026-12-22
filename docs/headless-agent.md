> 黑洞阴影与轨道、双星辐射衰减、致密星结构可通过 inspect 单独查询。见[相对论说明](relativity/README.md)和[批处理示例](examples/agent-relativity.jsonl)。

> [离线和实时精度说明](precision/README.md) · [直接运行示例](examples/agent-precision.jsonl)
>
> 新建行星与地图默认 offline。实时预览可在 scene 中指定 `"profile":"realtime"`。切换 profile 会重新选择行星的段数和输出尺寸，同次 patch 里显式填写的数值优先。inspect 的 climate 和 orbit 支持无场景只读调用，默认离线。缩略图仍是预览尺寸。

# Orbcraft 无头模式

**材料与冲击实验**。在独立包运行 `node scripts/agent.mjs batch docs/examples/agent-materials.jsonl --dir ./materials-output`。示例使用同一碰撞记录分别初始化体素、流体和固体实验。每条分支单独求解，参数为演示值。

- `hydro` 从碰撞前的两个球体继承质量、半径、球心与平动速度。energyJkg 指定初始比内能。三维 SPH 采用自由边界、固定平滑长度、理想气体和人工黏性，无自旋和材料强度，初始球体未经静力松弛。默认不计自引力，可开 selfGravity。离线和实时默认分辨率为 5 和 3。分辨率 3–9 对应共 38–778 个粒子，半径相差悬殊时应检查邻居数。
- 续算传 `hydro:{from:"hydro-1",durationS:0.01}`。contactTimeS 是原始碰撞时刻，startS、timeS 从接触开始计秒。初末能量和动量按本段统计，peakPressurePa 为末态空间峰值。particles 开启末态粒子和局部场。每次最多执行 min(512, floor(24000000 / 粒子数²)) 步，超限缩短时段，旧引用仍有效。
- `tetra` 在 12 个四面体上联算弹塑性、压实和黏聚损伤。给出 from 与 event 时，仅将法向接近速度用于试块初始压缩，限定 0–60 m/s。独立运行可指定 loading 和 speedMs。材料为示意岩石。releaseFaces 默认在末步释放断面，false 保持连接。
- 设 `releaseFaces:"dynamic"` 可在积分中释放断面，并用 `tetra:{from:"tetra-1",durationS:0.00004,fragments:true}` 续算。续算继承材料、步长和接触设置。每次可独立请求 `geometry`（节点位置、速度、源编号及单元连接）和 `fragments`（按当前共享节点分组的质量、质心、速度、角动量及动能）。内部动能包含相对质心的转动和变形运动，不能当作热量。
- 动态模式中，恢复系数 `restitution` 和库仑摩擦系数 `friction` 均默认 0，范围 0–1。`scope:"paired"` 默认只处理原相邻断面，`scope:"all"` 还搜索无共用节点的单元外表面。后者可选 `sweep:true`，以单元平均速度和固定形状预测首次相遇，每个常规步最多切分一次。旋转、加速度、变形和纯棱角碰撞仍可能导致漏检，不消除已有穿透。
- `release.events` 记录本段释放时刻。`release.contact` 给出本段冲量次数、耗散焦耳数、首次和末次冲量的模拟时刻及预测切分次数。同一对面可重复计入，预测切分不保证产生冲量。
- `maxStepS` 只允许细化，最低 1e-8 秒。离线默认上限 5e-7 秒、512 步，实时默认 2e-6 秒、128 步。显式细化或启用扫掠时每段最多 1024 步，超限可缩短 durationS 分段。比较两个档位时请保持步长、初始状态和接触设置一致。

- `voxel` 读取当前碰撞记录的 `incoming`，要求原请求启用 snapshots。from 指向 collision.ref，event 从零开始。相对强度和碎裂速度是人为设定，初始自旋为零。默认离线网格分辨率 11、最多 16 块，实时为 7 和 8。用 `eval.from` 加载 voxel.ref 可导出静态等体积球体。碎片编号仅在该事件内有效，原碰撞回放不会替换。平动能按入射质心系计算，自转能单列。
- `plastic` 对单个材料点连续加载。密度为 kg/m³，模量、内聚强度与应力为 Pa，温度为 K。gradient 是按行展开的九分量速度梯度，单位 s⁻¹。各段继承应力、温度、塑性应变，能量收支单位 J/m³。最多 64 段、共 16384 个子步。离线和实时的应变增量上限分别为 0.0001、0.001。
- `shock` 对一维理想气体冲击管做有限体积计算。默认离线二阶 256 格，实时一阶 96 格。用 fields 取空间数组，核对 shock.ok 和实际到达时间。解析对照为无限域黎曼解的数值单元平均，不能解释边界反射。

**碰撞回放**。开启 snapshots 后，用 `{"op":"eval","from":"collision-1","sample":"all"}` 导入轨迹。回放默认 24 fps，物理时间从零线性映射到最后一个采样点，该点保持到片尾。轨迹在快照和碰撞事件之间线性插值，按求解器的接触时刻切换天体。事件 timeS 为物理秒，beforeSample 是该次接触之后记录的采样索引。incoming 和 outgoing 保存接触前后的状态，碎裂产物另见 fragments。

每段生命区间占一个场景节点，最多 64 个。系统场景的 startS 含起点，endS 不含终点，均为回放秒。同一 GLB 单精度时刻内生灭的产物仅见于事件表。短于一帧的轨迹可能不会出现在视频中。

## 五个操作共用一个会话

| 意图 | 操作 | 对场景的影响 |
|---|---|---|
| 发现能力、求解、读取与预览 | `inspect` | 不改版本。科学模型见 `spec science`，交付格式见 `spec media` |
| 创建或修改 | `eval` | 用 scene、preset、from 创建，或用 patch 修改。可选预览和文件输出成功后才提交 |
| 保存与回退 | `tx` | 检查点保存场景，恢复和撤销生成新版本，不撤回文件 |
| 交付当前场景 | `export` | 写入新目录，不改变场景 |
| 批量制作 | `run` | 根据制作配方生成变体，复用已校验的产物 |

在新的独立包会话中执行[科学计算示例](examples/agent-science.jsonl)。示例先运行泰坦气候实验，再独立求解轨道并输出 CSV、JSON、PNG 和动画 GLB。两次实验不交换物理状态。

```sh
rtk proxy node scripts/agent.mjs spec science
rtk proxy node scripts/agent.mjs batch docs/examples/agent-science.jsonl --dir ./science-output
```

每次 `inspect` 提供一个模型，包括 orbit、climate、gravity、collision、binary、star 或 relativity。科学模型按需加载。气候、引力和碰撞分别缓存最近一次成功请求。立即重试相同请求返回副本，不再次推进时间。

用 `node scripts/agent.mjs batch docs/examples/agent-continuation.jsonl --dir ./continuation-output` 运行[续算与碰撞示例](examples/agent-continuation.jsonl)。实际调用请读取响应的引用，勿自行推算编号。

- **续算引力**。把上次的 `gravity.ref` 放进 `gravity.from`，指定本段 `durationS`，可调整 samples、span 和 stepsPerSample。startS、timeS 是累计物理秒，轨迹及漂移诊断只覆盖本段。
- **独立调整积分精度**。gravity 和 collision 的 `stepsPerSample` 为相邻两帧间的积分步数，离线默认 16、实时默认 4，只能增加至 64。引力续算默认继承。对照实验保持 `durationS / ((samples - 1) * stepsPerSample)` 一致，例如 5 帧每段 32 步和 9 帧每段 16 步。
- **跨会话重启引力**。指定 `gravity.finalBodies:true`，即使 compact 为 true 也返回含位置与速度的末态。新会话将返回的数组传给 `gravity.bodies`，同时传入 span、samples、durationS、profile 和 stepsPerSample。新会话的时钟从零开始，原引用不跨会话。
- **续算气候**。首次设 `climate.retain:true`，之后传 `climate.from`，只允许另传 durationS、segments 和 image。普通查询和失败请求保留续算点。新续算点替换旧点。引用仅在本会话有效，不随场景撤销恢复，也不能交给 eval。
- **碰撞**。用正质量球体和 `collision.mode` 选择 bounce、merge 或 shatter。查看 events、finalBodies 和 diagnostics。身份稳定时可用 `eval.from` 回放完整轨迹。碎裂默认产生四块仅受引力影响的碎片。设 `fragments:"keep"` 开启二次接触，`splitSpeedMps` 控制碎裂速度阈值，`maxFragments` 限制每次生成数量（2–16）。默认按初代最小碎片质量限制级联，可用 `minFragmentMassKg` 指定下限。事件中的 fragmentFloor 表示阻止碎裂的质量下限。该模型未求解材料断裂。
- **天体数量变化**。参见[碎片示例](examples/agent-fragments.jsonl)。设 `collision.snapshots:true` 保存各采样点，用顶层 `compact:true` 省略整组快照。用 `inspect` 的 `collision:{from,sample}` 读取物理状态，用 `eval` 的 `{from,sample}` 导入静止场景。sample 从 0 开始，末帧为 snapshotCount 减一。原始速度保存在快照中。最多 128 个在场天体，场景最多显示 64 个，超限拒绝导入。下一次不同的成功碰撞求解会替换记录。

- **气候**。可用 `segments` 连续推进 1 至 24 段，每段为 `durationS` 秒，总计至多 86400 秒、4096 个子步。返回最终状态汇总及各段的收支与残差。只为末帧出图。下一条请求从情景初值重新开始或命中缓存。
- **引力**。输入位置、速度、质量、半径的单位依次为 m、m/s、kg、m。0 kg 表示测试粒子。使用牛顿点质量和定步长速度 Verlet 法，离线与实时档每个采样间隔分别积分 16 和 4 步。检查能量漂移、最小采样间距与重叠警告。没有碰撞响应或软化，近距离相遇应增加采样并对照收敛。采样间的穿越可能漏检。
- **交给场景**。传 `compact:true` 时省略轨迹数组，把返回的 `gravity.ref` 传给 `eval.from`。示例使用新会话的第一条引用。引用只在同一会话中有效，下一次不同的成功引力计算会替换它。可通过 `tx` 保留已建立的场景。跨进程时省略 compact，保存 `gravity.kind` 和 `gravity.scene` 后交给 eval。
- **时间轴**。物理时间 `durationS` 线性映射到 4 秒回放。场景和导出轨迹使用回放秒，物理秒等于回放秒乘以 `durationS / 4`。回放插值不重新积分，诊断量随求解回复返回，应单独保存。

目标是让代理在没有页面、显卡、数据库或常驻网络服务的环境里，用一个 JSON 会话完成可复现的编辑，并直接交付图、视频和可导入 Unity、Unreal、Blender 的模型文件。
参考 [Sculta 的代理接口](https://github.com/wrong-nebula/sculta/blob/main/AGENTS.md) 对工具数量、场景检查和增量反馈的取舍。
Orbcraft 使用自己的 JSON 场景，沿用现有行星配方、球面投影和六角网格语义。

**发布状态**：`@dajiaohuang/orbcraft/agent`、`orbcraft-agent` 命令和 `artifacts/orbcraft-agent.tgz` 只存在于当前开发分支的源码检出及本地生成的包中，尚未发布。下面所有命令都针对源码检出，不代表某个已发布版本。

## 运行

[独立产出示例](examples/agent-offline.jsonl)只需 Node 与解压后的 Agent 包。在包目录执行 `node scripts/agent.mjs batch docs/examples/agent-offline.jsonl --dir ./offline`。前两次导出使用默认离线档，最后一次显式切到实时档。用 `spec media` 返回的 `standalone` 按场景选取无需外部程序的格式。透明行星使用 APNG。

在源码目录安装好开发依赖后，生成可复制的无头包，再试跑[十五条请求](examples/agent-session.jsonl)和[视频与模型工作室示例](examples/agent-studio.jsonl)。

```sh
rtk bun run build:agent
rtk proxy node artifacts/agent/scripts/agent.mjs spec
rtk proxy node artifacts/agent/scripts/agent.mjs spec presets
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-session.jsonl
rtk proxy node artifacts/agent/scripts/agent.mjs eval docs/examples/agent-planet.json --dir ./outputs
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-studio.jsonl --dir ./studio
rtk proxy node artifacts/agent/scripts/agent.mjs run atlas.json --dir ./runs --font cjk=C:/Windows/Fonts/msyh.ttc
```

`build:agent` 先执行 `build:runtime` 再打包，不依赖 `build:lib`。该命令写入 `artifacts/agent/` 并生成 `artifacts/orbcraft-agent.tgz`。不要在同一个输出目录并发重建。

- 前三条 Node 命令只向终端打印 JSON。`spec presets` 列出七个预设。
- `eval` 读取[出图配方](examples/agent-planet.json)，在 `outputs/ice-31` 下写入 `planet.png`、`planet.glb`、`height.png` 和 `manifest.json`。
- 最后一条运行[工作室示例](examples/agent-studio.jsonl)的六行请求：先出视频和动画模型，再出引擎模型。会写入 `studio/studio-example-flyby` 与 `studio/studio-example-model`，并要求本机 PATH 有带 libx264 和 libvpx-vp9 的 FFmpeg。
- 再次执行时请更换输出根或 `name`。已有目录会触发 `output_exists`，其中的文件保持原样。

把 `artifacts/orbcraft-agent.tgz` 解到新目录，在解出的 `package` 目录运行 `node scripts/agent.mjs spec planet`。
保留 `dist` 下的分块和 `production-worker.js`。无需运行包管理器，无需浏览器。测试环境为 Node 24 和 Bun 1.4.4。
程序化行星为示意数据。行星与多天体的 GIF 和无损 APNG 由内置编码器生成。MP4、WebM 和带声轨的 MP4 要求本机 PATH 提供 FFmpeg。地图 PNG 使用内置 CPU 光栅器，按 Unicode 码点绘制，字形取决于本机 TrueType 字体。检查 `missingGlyphs` 确认缺字数。暂不支持复杂文字塑形、双向排版和彩色字形。

| 用法 | 命令 | 约定 |
| --- | --- | --- |
| 找入口 | `orbcraft-agent spec` | 说明、最小请求、可查询专题。追加 `presets`、`planet`、`gas`、`system`、`map`、`hex`、`run` 或 `modules` 查看一页说明 |
| 一次求值 | `orbcraft-agent eval input.json --dir ./outputs` | 一个请求，`op` 可省略。省略文件或用 `-` 从标准输入读取 |
| 连续编辑 | `orbcraft-agent batch edits.jsonl --dir ./outputs` | 保留场景，每行一条请求且必须有 `op`。空行忽略，出错后继续，出现过失败时进程最终退出码为 1 |
| 批量配方 | `orbcraft-agent run recipe.json --dir ./runs` | 一份 `orbcraft-run/1` 配方，可加 `--name`、`--reuse <旧运行>` 和可重复的 `--font 名称=路径`，见[批量配方运行](#批量配方运行) |
| MCP | `orbcraft-agent mcp --dir ./outputs` | 使用标准输入输出，单个进程保持一个会话，通知不产生回复 |

表中的命令名适用于包含该入口的开发版安装包。用解压目录时把命令名换成 `node scripts/agent.mjs`。
在项目根目录使用 `dist/agent.js` 需先运行 `rtk bun run build:lib`。选择构建产物时不要混用两份 `dist`。

## 最短闭环

一条请求从空会话直接得到图和网格：

```json
{"op":"eval","scene":{"seed":31,"segments":64,"palette":"ice"},"name":"ice-31","out":["png","glb"]}
```

要视频或引擎模型，改用预设，同样一条请求即可。预设给出尺寸、帧率和镜头，不必逐项填写：

```json
{"op":"eval","preset":"prop","name":"prop-31","out":["unreal","unity"]}
```

需要先看再出文件时，用同一进程里的四步。每一步都可以只传增量：

1. `eval` 加 `preset`（可附 `scene` 覆盖）和 `preview:"storyboard"`，在内存里得到场景、版本和六帧故事板。
2. `inspect` 加 `topic:"timeline"` 或 `frame`，读镜头采样和单帧小图。`topic:"model"` 读源网格的米制包围盒。
3. 满意后 `export`，把需要的格式放进同一个 `out`。想改参数就 `eval` 加 `base` 和 `patch`，复用网格。
4. 失败时用 `tx` 的 `undo` 或命名检查点回退内存里的场景。已写出的文件不受影响。

[工作室示例](examples/agent-studio.jsonl)正是这个顺序：

```jsonl
{"op":"eval","preset":"flyby","scene":{"segments":48,"width":320,"height":180,"fps":8,"seconds":1},"preview":"storyboard"}
{"op":"inspect","topic":"timeline","frame":7,"base":1}
{"op":"export","base":1,"name":"studio-example-flyby","out":["mp4","webm","storyboard","animated"],"options":{"encoder":"libx264","threads":1}}
{"op":"eval","base":1,"preset":"prop","scene":{"segments":48}}
{"op":"inspect","topic":"model","base":2}
{"op":"export","base":2,"name":"studio-example-model","out":["unreal","unity","pbr","print"],"options":{"diameterM":1.5,"sizeMm":80}}
```

2026-12-17 在本机用源码会话重放这六行：全部成功。`studio-example-flyby` 得到 `planet.mp4`（H.264，320×180，8 帧，8 fps，1.00 秒）、`planet.webm`（VP9）、`storyboard.png` 和 `planet-animated.glb`。`studio-example-model` 得到 `planet-unreal.glb`、`planet-unity.unitypackage`、`planet-pbr.glb` 和 `planet-print.stl`（80 mm）。这是脚本和文件头层面的核对，不等于在 Unity、Unreal 或 Blender 里已打开，见[引擎与建模软件](#引擎与建模软件)。

## 工具面

| 操作 | 输入 | 典型返回 |
| --- | --- | --- |
| `eval` | 新 `scene` 或 `preset`，或当前场景的 `patch`，可选 `kind`、`base`、`preview`、`name`、`out`、`options` | 版本、改动字段、关键检查量。显式要求时才提供图像、时间线或导出清单 |
| `inspect` | 默认读当前摘要。按需传 `topic`、`at:[x,y]`、`preview` 或 `frame` | 查询用法、当前配方、`timeline`、`model`、地表采样、投影位置、格子路径，或只生成预览。保持当前版本和撤销记录 |
| `tx` | `action` 取 `checkpoint`、`restore`、`undo`，命名存档用 `tag` | 仅操作当前会话内的场景。恢复时分配新版本，拒绝过期编辑 |
| `export` | `name`、`out` 和可选 `base`、`options` | 从已检查的同一场景批量写入新目录，清单附配方、版本、大小和校验值 |
| `run` | `recipe` 和可选 `name`、`reuse`、`base` | 按 `orbcraft-run/1` 配方批量生成变体与格式，复用未变的输出，返回配方哈希、输出哈希和每个输出的复用情况 |

只在 MCP 工具名前加 `orbcraft_`。CLI 的 `spec` 是 `inspect` 的快捷方式。
不为每个图层、投影、格式或模拟器增加一条工具。对尚未接入的模块，`modules` 提供库入口和适用边界。

## 场景和输出

[入口与后端盘点](agent-backends.md)覆盖 CLI、MCP、库、批量生产、浏览器和原生路径。Agent 场景默认使用 `offline`，在 `scene` 或 `patch` 中传 `"profile":"realtime"` 才选实时档。显式设置的分辨率和分段数优先。多天体离线默认 1920×1080、192 段，实时默认 960×540、48 段。两档都保留原始轨迹采样。六角格始终使用同一套精确寻路。

`planet`、`gas` 与 `system` 都支持 `out:["apng"]` 逐像素无损动画，透明行星请使用 APNG。GIF 使用调色板，适合预览。同一会话重复请求同一场景的预览或试听会复用已编码的内容。缓存最多八条、共 4 Mi 个 Base64 字符，切换场景后清空。导出仍使用配方尺寸。

先用 `spec media` 或 MCP 的 `orbcraft_inspect({"topic":"media"})` 获取五类场景的格式名、文件名、MIME 类型和外部程序依赖。清单描述可选能力，不代表宿主已安装这些程序。`eval` 和 `export` 写盘成功后，响应的 `assets` 逐项给出格式、相对文件名、MIME、字节数与 SHA-256。需要逐帧序列、分块海报或批量 glTF 时另查 `spec run`。

| `kind` | 内容 | 预览 | `out` |
| --- | --- | --- | --- |
| `planet`，默认 | 内置地形、调色板、抬升、降低、压平、转台和关键帧镜头 | `single`、`quad`、`storyboard`，PNG | 见[格式表](#格式与选项) |
| `gas` | [气态行星配方](examples/agent-gas.json)，经纬度探针读取未打光的纹理 | `single`、`quad`、`storyboard`，PNG | `png`、`quad`、`storyboard`、`texture`、`glb`、`json`、`gif`、`apng`、`mp4`、`webm` |
| `system` | 多天体匀速运动或轨迹回放，探查以米为单位的平面点 | `single`、`storyboard`、音频 | 见下表 |
| `map` | 内置五种投影的带标记折线图，输入经纬度，探查返回像素和可见性 | `single`，SVG | `svg`、`geojson`、`pdf`、`png` |
| `hex` | 四种偏移布局，带阻挡和进入代价的可达格及最短路径 | `single`，SVG | `svg`、`json`、`csv` |

1. 行星探针取最近网格节点，给出格距、查询偏差和原始高程。抬升 900 米的读回可能因浮点取整有微小差异。
   加入 `path` 时清除转台圈数，移除路径后默认转一圈。需要保留其他圈数时同时给 `turns`，或恢复检查点。
2. 地图省略 `zoom` 时自动适配画布。手动缩放后用 `patch: {"zoom":null}` 恢复自适应。
   SVG 沿短大圆弧绘制，GeoJSON 在日界线和极点分段。默认每度采样，超长数据按总弧长放宽间距，
   具体步长见清单的 `maxStepDeg`。原始点位保存在 `scene`。对跖点之间需要补中继点。
3. 六角格使用整数列、行。达到 `maxVisited` 后，尚未确定的格子返回 `unknown`。明确阻挡和搜索完成后没有到达的格子返回 `unreachable`。
   省略进入代价时每步为 1，也可设置为零。详见[有界可达范围](hex-reach-028.md)。

地图 PDF 的一页宽高以点计，PNG 按每英寸 72 像素转换，沿用 PDF 标签。Helvetica 缺字以问号替代，清单记录 `missingGlyphs`。多语言标签优先选 SVG，或用 `run` 的 `map-pdf` 指定宿主字体。六角 CSV 只含已确定可达的格坐标及累计代价。

## 多天体场景与音视频

运行[完整示例](examples/agent-system.jsonl)，打开输出目录中的 `transit/system.html`。只需要离线 3D 时，将最后一行的 `out` 改为 `["html","glb","animated"]` 即可省去 FFmpeg。

```sh
rtk proxy node artifacts/agent/scripts/agent.mjs spec system
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-system.jsonl --dir ./systems
```

1. 用 `eval` 设置 `kind:"system"` 和 1 至 64 个球体。每个球体提供唯一名称、半径和六位十六进制颜色。位置和速度默认为零，单位为米和米每秒。默认轨迹为 `p(t) = p₀ + v·t`。也可像示例中的 Ice 一样省略位置与速度，传入求解器输出的 `track`。每条轨迹包含 2 到 4096 个 `[秒,x,y,z]` 样本，从零到 duration 严格递增。回放在相邻样本间线性插值，本身不求解引力或碰撞。GLB 使用单精度浮点数，精细局部运动宜先平移到局部原点。
2. 正交相机朝负 Z 方向，正 Y 朝上，`span` 是垂直视野的米数。`inspect` 的 `at:[x,y]` 返回首帧最前方表面。`topic:"model"` 返回起点和终点。GLB 动画覆盖整个时长，播放器的光照和背景可能不同。
3. `duration` 为秒数，乘以 `fps` 必须得到整数帧数。视频和 CSV 从第零帧采样到最后一帧，时间为帧号除以帧率。`inspect` 可传 `frame` 和 `preview:"single"` 查指定画面，或用 `preview:"storyboard"` 对照四个时刻。
4. 用 `{"op":"inspect","codecs":true}` 实测本机小帧编码。指定尺寸仍需重新验证。用 `{"op":"inspect","audio":true}` 试听最多三秒的立体声，MCP 单独返回 WAV 音频块。声像随横坐标移动，音高由半径、速度及名称共同决定，属于艺术声化。

| 交付类型 | out | 用法 |
| --- | --- | --- |
| 画面 | `png`、`storyboard` | 首帧、四帧拼图 |
| 三维 | `glb`、`animated`、`html` | 静态模型、带位移动画的模型、可拖动旋转和定位时间的离线网页 |
| 动画 | `gif`、`apng` | 循环播放，GIF 颜色和时间精度有限 |
| 影音 | `mp4`、`webm`、`soundtrack`、`wav` | H.264、VP9、带 AAC 的 H.264、24 kHz 双声道 PCM16。MP4 宽高需为偶数，threads 控制编码线程 |
| 复用 | `json`、`csv` | 可直接交给 eval 的场景与逐帧位置表。body_index 从零开始，按场景数组顺序关联 |

## 七个预设

`preset` 只用于行星。它在会话里创建一个新场景（不是在当前场景上修改），随后可用 `scene` 覆盖任意字段。`inspect` 加 `topic:"presets"` 或 `spec presets` 读到同一份说明。若同时给 `kind`，只能是 `planet`。

| 预设 | 用途 | 关键默认值 | 建议 `out` |
| --- | --- | --- | --- |
| `orbit` | 横屏转台 | 2048×1152，30 fps，6 秒，768 段，群岛调色板，一圈 | `mp4`、`storyboard` |
| `portrait` | 竖屏冰世界 | 1152×2048，30 fps，6 秒，768 段，半圈，南纬 25° | `mp4`、`png` |
| `flyby` | 关键帧接近与离开 | 2048×1152，30 fps，6 秒，768 段，三个关键帧，`smooth` 缓动 | `mp4`、`animated` |
| `loop` | 无缝方形旋转 | 2048×2048，24 fps，5 秒，768 段，玄武岩，一圈 | `webm`、`animated` |
| `prop` | 小型实时道具 | 768 段，24 fps，4 秒，画面 2048×2048，导出默认 2 m | `unity`、`unreal` |
| `studio` | 带贴图的模型和可编辑贴图 | 2048×2048，768 段 | `pbr`、`albedo`、`normal`、`orm`、`height` |
| `print` | 切片用地形浮雕 | 768 段，起伏夸张 30，导出默认 100 mm | `print` |

- 「建议 `out`」只是 `spec presets` 的推荐，不会自动导出。预设只有同时给 `name` 和 `out` 才写文件。
- 覆盖 `path` 或 `camera:"path"` 会去掉预设的 `turns`；覆盖 `turns` 或 `camera:"turntable"` 会去掉预设的 `path`。其他字段原样合并。
- 预设不继承当前场景。`{"op":"eval","base":1,"preset":"prop","scene":{"segments":48}}` 之后，画面回到 2048×2048，视频时长回到 4 秒。要在已有场景上微调，用 `patch`。
- 预设的画面尺寸只对视频和图片有意义。`unity`、`unreal` 和 `pbr` 的贴图尺寸由 `segments` 决定，与 `width`、`height` 无关。

## 格式与选项

下表是 `planet` 的全部 18 个格式。`out` 内格式不能重复，必须与 `name` 一起提供。

| 格式 | 文件 | 内容与前提 |
| --- | --- | --- |
| `svg` | `planet.svg` | 可编辑的[分层行星图](planet-svg.md)，采用第 0 帧镜头。地形分色、海岸线、等高线和光影分别成组，地形起伏不改变球面轮廓 |
| `png` | `planet.png` | 当前镜头第 0 帧，配方分辨率。附像素摘要 |
| `quad` | `quad.png` | 四视图，边长为 `min(width,height)` |
| `storyboard` | `storyboard.png` | 时间线上最多六帧的接触表，附镜头采样 |
| `mp4` | `planet.mp4` | H.264，要求 FFmpeg。选项 `encoder`：`libx264`（默认）、`h264_nvenc`、`auto`（先探测硬件）；`threads` |
| `webm` | `planet.webm` | VP9，要求 FFmpeg。选项 `threads` |
| `glb` | `planet.glb` | 顶点着色的单级网格，无贴图 |
| `obj`、`stl` | `planet.obj`、`planet.stl` | 网格，STL 单位为米 |
| `animated` | `planet-animated.glb` | 镜头动画：转台或路径的旋转与缩放轨道，加一台固定正交相机。光照、辉光、星空和背景不导出 |
| `pbr` | `planet-pbr.glb` | 三张嵌入贴图（底色、法线、ORM）和多级 `MSFT_lod`。模型本身用米 |
| `albedo`、`normal`、`orm` | `albedo.png`、`normal.png`、`orm.png` | 与 `pbr` 同一网格和 UV 的单张贴图，附通道范围和像素摘要 |
| `height` | `height.png` | 16 位高度图 |
| `unity` | `planet-unity.unitypackage` | 内置渲染管线预制体，选项 `diameterM`。见 [Unity 手册](agent-unity.md) |
| `unreal` | `planet-unreal.glb` | 单级、单材质 glTF，选项 `diameterM`。见 [Unreal 手册](agent-unreal.md) |
| `print` | `planet-print.stl` | 按最长边缩放到 `sizeMm` 的二进制 STL |

选项只对对应格式生效，否则返回 `invalid_input`：

| 选项 | 范围 | 适用格式 |
| --- | --- | --- |
| `threads` | 1 至 16 的整数。省略时取逻辑核数减一，上限 8 | `mp4`、`webm` |
| `encoder` | `libx264`、`h264_nvenc`、`auto` | `mp4` |
| `diameterM` | 0.01 至 10000，默认 2 | `unity`、`unreal` |
| `sizeMm` | 1 至 2000，默认 100 | `print` |

## 尺寸、限制与时序

| 字段 | 范围 |
| --- | --- |
| `segments` | 12 至 768 的偶数，agent 默认 768，实时 64 |
| `width`、`height` | 32 至 4096 的偶数，agent 默认 2048，实时 512 |
| `fps` | 1 至 60 的整数，帧数为 `round(fps × seconds)` 且至少为 1 |
| `seconds` | 0.1 至 300 |

- 显式给出的字段始终优先于 agent 默认值和预设。
- 贴图格点为 `(segments+1) × (segments/2+1)`。网格有 `2 + segments × (segments/2 − 1)` 个顶点。
- 清单的文件项记录字节数和 SHA-256。视频项另有 `encoder`、`fps`、`frames`、`width`、`height`、`duration`、`renderWorkers` 与 `requestedThreads`。

以下为 2026-12-17 旧版预设的历史数据。复现时要显式指定表中的尺寸或分段数，当前默认档位已变更。[新版动画实测与复验方法](agent-backends.md#独立包复验与性能边界)另列。

Windows 10、i9-14900KF（32 个逻辑线程）、Bun 1.4.4，从源码在同一个会话内依次对七个预设做一次 `export`。`eval` 为 3 至 46 毫秒。数字是单次实测，只用来估数量级。不含进程冷启动，磁盘缓存为热，视频使用 8 个渲染线程。

| 预设与格式 | 输出尺寸 | `export` 耗时 | 文件大小 |
| --- | --- | --- | --- |
| `orbit` → `mp4` | 1280×720，180 帧 | 1.29 秒 | 1.70 MB |
| `loop` → `webm` | 768×768，120 帧 | 3.06 秒 | 0.80 MB |
| `portrait` → `png` | 720×1280 | 0.09 秒 | 0.50 MB |
| `flyby` → `animated` | 180 帧镜头轨道 | 0.03 秒 | 1.70 MB |
| `prop` → `unity`、`unreal` | 128 段 | 0.11 秒（两个） | 0.24 MB、0.63 MB |
| `studio` → 五个文件 | 512 段，1024×1024 | 0.32 秒（五个） | `pbr` 13.0 MB，三张贴图和高度图共约 0.64 MB |
| `print` → `print` | 256 段 | 0.07 秒 | 3.25 MB |

- 视频耗时随帧数和像素数增长。表中 WebM 与 MP4 的样本尺寸不同，不能据此比较两种编码。多线程的比较方法与可复现的哈希检查见[视频基准](agent-video-benchmark.md)。
- 其他机器、冷启动、NVENC 和更大分辨率没有在此测量。

## 单图与视频管线隔离

- 单图（`png`、`quad`、`storyboard`、预览和 `inspect` 的 `frame`）在当前进程用 CPU 光栅化直接渲染，不启动 FFmpeg 或渲染线程。单帧预览不超过 256 × 256 像素，故事板不超过 600 × 520 像素。
- 视频只在请求 `mp4` 或 `webm` 时才载入编码模块。渲染线程按需启动，帧经标准输入管道交给 FFmpeg。没有 FFmpeg 的主机仍可正常出单图和模型。
- 请求说明、`spec` 和枚举工具无需载入几何、WASM、浏览器、UI 或视频编码器。每个格式的写出代码独立懒加载。
- 视频失败不会改动会话里的场景。同一次 `export` 里的格式是整体交付的：任一格式失败，所有已写文件和目录都被撤销。想让图和视频互不拖累，分成两次 `export`，使用不同的 `name`。
- 仅改镜头、帧率、时长或调色板等不影响网格的字段时，`eval` 复用网格（摘要里 `reused:true`）。

## 批量配方运行

`run` 把一份配方展开成若干变体，每个变体按 `outputs` 写出多种格式。配方格式与库函数 `runProduction`（[生产管线指南](guides/production-pipeline.md)）完全相同。`inspect` 的 `run` 专题列出每种格式接受的选项。

```json
{"format":"orbcraft-run/1","name":"atlas-a",
 "scene":{"seed":31,"segments":128,"width":640,"height":360,"fps":24,"camera":"rig",
  "rig":{"start":{"longitude":0,"latitude":10,"fill":0.7},"segments":[
   {"kind":"orbit","seconds":2,"degrees":60,"easing":"ease-in-out"},
   {"kind":"fly-to","seconds":2,"longitude":120,"latitude":-20,"fill":0.85}]}},
 "variants":[{"id":"ice","patch":{"palette":"ice"}},{"id":"basalt","patch":{"palette":"basalt"}}],
 "map":{"title":"Atlas","points":[{"id":"port","at":[20,10],"label":"Port"}]},
 "outputs":[{"format":"frames","ffmpeg":"auto"},{"format":"poster","paper":"a3","dpi":300},
  {"format":"map-pdf","paper":"a4","font":"cjk"},{"format":"gltf","mode":"texture"}]}
```

- 格式：`png`、`gif`、`apng`、`frames`（PNG 序列和 `sequence.json`，`ffmpeg:"auto"` 时本机有 FFmpeg 才合成）、`mp4`、`webm`、`poster`、`tiles`、`map-svg`、`map-pdf`、`gltf`（`mesh` 或 `texture` 位移）、`glb`、`snapshot`（配方的 `snapshot` 写成 GLB）。未知选项一律报错。
- 省略 `scene` 时用会话当前的行星场景。`variants` 的 `patch` 与 `eval` 的补丁相同，`sweep` 按字段值做笛卡尔积，最多 256 个变体。
- 镜头用 `scene.rig`：`hold`、`orbit`、`fly-to`、`follow` 四种段，带缓动。也可在 `eval` 里设置 `camera:"rig"` 与 `rig`，再用 `inspect` 的 `timeline` 看分镜。
- 字体由宿主注册：CLI 的 `--font cjk=路径`，库的 `createOrbcraftAgent({fonts})`。配方只写名称，不能写路径。未注册字体时 PDF 用 Helvetica，Latin-1 以外的字会计入 `missingGlyphs`。

**复用与哈希。** 每个输出有一个输入哈希，覆盖引擎指纹、网格和高程摘要、相关场景字段和输出选项。会话里第二次 `run` 默认复用上一次运行（`reuse:false` 关闭，`reuse:"名称"` 指定）：输入哈希相同的输出校验 SHA-256 后整份复制，帧序列逐帧、海报分块逐块复用，MP4 在帧变化时重新编码。`run.json` 最后写入，含 `recipeHash`、每个文件的 SHA-256 和 `outputHash`（全部文件路径与哈希的 SHA-256）。同一配方两次运行的 `outputHash` 相同，增量运行与从头运行的 `outputHash` 也相同。失败时删除本次新建的文件夹，已存在的名称返回 `output_exists`。

2026-12-20，Windows 10、i9-14900KF、Bun 1.4.4、FFmpeg 8.0，`rtk proxy bun tools/perf/production-0490.ts --font cjk=C:/Windows/Fonts/msyh.ttc`。两个变体，256 段网格，640 × 360，24 fps，4 秒镜头轨道，8 个渲染线程，单次实测：

| 运行 | 耗时 | 文件 | 字节 | `outputHash` |
| --- | --- | --- | --- | --- |
| a，首次 | 8.95 秒 | 226 | 55,048,534 | `6b68279d61f82fbd…` |
| b，同一配方 | 7.58 秒 | 226 | 55,048,534 | `6b68279d61f82fbd…` |
| c，改第二段终点并复用 a | 2.23 秒 | 渲染 96 个单元，复用 124 个 | | |
| d，改后从头运行 | 7.66 秒 | | | 与 c 相同 |

| 输出（ice 变体） | 首次耗时 | 大小 | 改镜头后 |
| --- | --- | --- | --- |
| `png` 640 × 360 | 36 毫秒 | 131 KB | 整份复用 |
| `frames` 96 帧 + FFmpeg 合成 | 760 毫秒 | 13.8 MB | 47 帧重渲，49 帧复用，786 毫秒 |
| `mp4` x264 | 467 毫秒 | 300 KB | 重新编码 |
| `poster` A3 300 dpi，3508 × 4961 | 970 毫秒 | 3.03 MB | 整份复用 |
| `tiles` A3 300 dpi，2048 像素分块 | 906 毫秒 | 6 块，3.10 MB | 整份复用 |
| `map-svg` A4 | 339 毫秒 | 1.71 MB | 整份复用 |
| `map-pdf` A4，print-safe，嵌入微软雅黑子集 | 849 毫秒 | 1.29 MB | 整份复用 |
| `gltf` texture | 44 毫秒 | 2.55 MB | 整份复用 |
| `glb` | 16 毫秒 | 1.69 MB | 整份复用 |
| `snapshot` | 12 毫秒 | 8.7 KB | 整份复用 |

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

- 新会话的 `rev` 为 0。成功求值、恢复和撤销都会分配新版本。可对五个操作传 `base`，过期时返回 `stale_revision`。
- `patch` 替换顶层字段。数组整体替换，`null` 恢复对应默认值。一次只能提供 `scene`、`preset` 和 `patch` 当中的一个入口（`scene` 可与 `preset` 一起作为覆盖）。
  `changed` 列出同类场景的改动字段，`stalePreview` 或 `staleExport` 指向较早版本的输出。
- 一个会话可保留八个命名检查点和一级撤销。保存同名检查点会替换旧内容。回退只影响内存中的场景。
- 用 `{"op":"inspect","topic":"scene"}` 读回当前 `kind` 与 `scene`，下次只取这两个字段送入 `eval` 即可重放。

## 失败与回滚

2026-12-17 用源码会话逐项核对了下面的行为。

| 情形 | 结果 |
| --- | --- |
| 字段不合法、尺寸为奇数（如 `width:63`）、请求冲突 | `invalid_input`，版本不变，上一个场景保持当前 |
| `base` 不是当前版本 | `stale_revision`，不做任何改动 |
| `eval` 同时带预览或导出，且其中一步失败 | 整个 `eval` 放弃，旧场景和版本保留。成功时才一次性提交 |
| 导出选项错误，如 `diameterM:0` | 在创建目录之前拒绝，磁盘上没有目录 |
| 导出中途失败，如 `["png","mp4"]` 配不可用的 `h264_nvenc` | 返回 `encoder_unavailable`。已写出的 `planet.png` 和目录被删除，不留半成品 |
| `name` 已存在 | `output_exists`，原目录与文件保持原样 |
| 进程被外部强制结束 | 可能留下没有 `manifest.json` 的目录，视为未完成，换名重试 |

- 输出目录默认是 `./orbcraft-out`，根目录由宿主决定。`name` 只接受 1 至 64 个英文字母、数字、下划线或短横线，并排除设备名。
- `manifest.json` 最后写入，含版本、配方和每个文件的 SHA-256。以清单作为完整交付的标志。
- 回退内存场景不会删除已经交付的文件。

## 引擎与建模软件

区分三类证据：脚本验证（自动化测试、glTF Validator、读回文件头和尺寸）、第三方软件读回，以及尚未验证的引擎行为。

| 目标 | 已做 | 未做或有限制 |
| --- | --- | --- |
| Blender 5.3.1 | 最近一次读回试验：动画秒数与 Orbcraft 时间线一致 | 见下文三条限制 |
| Unreal Engine | 只验证 glTF 容器：Khronos glTF Validator 与单元测试 | 本机没有可运行的编辑器，导入、单位、轴、材质和法线通道均未实测 |
| Unity | 压缩包和资源引用的自动读回检查 | 编辑器受许可证限制，导入与渲染均未实测 |

Blender 5.3.1 读回试验的限制：

1. **帧率**。`planet-animated.glb` 里的时间以秒计，试验中动画秒数一致。Blender 默认 24 fps，导入后要手动把场景帧率设为与配方的 `fps` 一致，否则时间轴和结束帧不对。
2. **活动相机**。动画模型带一台名为 `Video frame` 的固定正交相机，导入后要手动把它设为活动相机，才能得到与视频一致的取景。光照、辉光、星空和背景不导出，Blender 里的像素与 MP4 不同。
3. **多级 LOD**。`pbr` 默认写出多级 `MSFT_lod`。试验中多个层级同时可见，叠在一起显示，需要只保留一个层级。需要单级模型时用 `unreal`，它不写 `MSFT_lod`。

另外：闭合的转台动画长度为 `frames / fps`。路径镜头的动画终止于最后一帧，即 `(frames − 1) / fps`，比视频少一帧时长。2026-12-17 的实测里，8 帧、8 fps 的 `flyby` 动画为 0.875 秒，视频为 1.000 秒。

试验日志不随本文提供。这些结论只覆盖 Blender 5.3.1 和上述文件，不能推广为其他版本的行为。

## 库和 MCP 连接

开发分支可直接调用同一会话。一次应用调用只传操作名及其参数，省略逐行传输用的 `op`。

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
`mcp`、`--dir`、输出根目录的绝对路径。用 `tools/list` 发现五个操作。首次调用可用
`orbcraft_inspect` 配合 `{"topic":"spec"}`。工具回复给出短 JSON，预览单列到 MCP 图片块。
协议版本为 `2025-11-25`，仅声明工具能力。客户端对 SVG 图片支持不一，可改用 `export` 保存 SVG。
无需在项目中写入客户配置或令牌。

## 快路径

1. 无头入口只加载协议、参数说明和会话调度。请求说明或枚举工具无需加载几何、WASM、浏览器、UI 或视频编码器。
2. `planet` 使用 Rust/WASM 网格与 CPU 光栅化。默认离线网格 768 段、画面 2048 × 2048。显式配方始终优先。
   仅更改镜头时复用网格。预览用同一网格的小图，导出使用配方分辨率。程序化地形标记为示意。
3. `map` 走独立的无头矢量投影路径，`hex` 走有代价上限和访问上限的单源寻路。
   这两路的 SVG 不需要 WebGL 或浏览器。每次只加载所选后端。改地图镜头时只发 `patch`，
   会话会复用已校验的要素。只替换点集时也可保留原折线，详见[实测范围](agent-028-perf.md)。
4. 一次性任务用 CLI。批量和交互任务走逐行 JSON 或 MCP stdio，复用模块和当前场景。
   只给出短摘要和变更字段，按需读取完整配方。耗时测量单独记录进程启动、首次求值、热修改、检查和写文件。
5. 整个请求串行提交。先做字段与版本检查，再构建候选场景。检查、预览或任一导出失败时保留旧场景和版本。
   仅显式输出才创建文件。目录根由宿主确定，名称只允许单个安全路径段，不覆盖已有目录。

## 宿主边界

- 坐标是东经为正、北纬为正的度数，长度和高程为米，六角格使用整数索引。数组整体替换。
- 命名检查点留在当前进程。要跨进程复用，保存 `inspect` 的 `scene` 或导出清单中的配方。
- 只做本机计算和文件产出。GPU、站点、数据库、凭据、部署配置和 MCP 客户端注册都由宿主控制。
- 程序化行星是示意数据，不是实测地形。输出的 `data` 字段标明来源，不要把它当作科学数据交付。
- [MCP 生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)和[工具协议](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)约束 stdio 封装。标准输出只传协议数据。
