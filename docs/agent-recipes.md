# 用 15 条请求试跑一次会话

从[无头模式](headless-agent.md)生成独立包后，在项目根目录执行下面的命令。整个过程没有导出请求，标准输出为 15 行 JSON。

```sh
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-session.jsonl
```

| [示例行号](examples/agent-session.jsonl) | 操作 | 可以对照的结果 |
| --- | --- | --- |
| 1–5 | 创建行星，保存 `original`，测量、抬升并重测赤道上的同一点 | 最近网格节点的示意高程增加约 900 米，允许 Float32 舍入 |
| 6–9 | 保存当前地形，转动镜头再撤销，读回配方 | 镜头修改复用网格，撤销后仍保留抬升 |
| 10–11 | 换到 Equal Earth 地图并探查原点 | `probe.visible` 为 `true` |
| 12–13 | 计算六角格可达范围并探查相邻格 | 进入目标格的代价是 0，路径为 `[[0,0],[1,0]]` |
| 14–15 | 跨场景恢复最初的检查点 | 恢复种子 31，编辑列表为空 |

要检查真实文件，另用[单次导出配方](examples/agent-planet.json)。`--dir` 控制根目录，`name` 是该根目录下的新文件夹名。

```sh
rtk proxy node artifacts/agent/scripts/agent.mjs eval docs/examples/agent-planet.json --dir ./outputs
```

确认 `outputs/ice-31/manifest.json` 内的 `scene`、`summary` 和 `files`。检查点仅保存在当前进程中，要下次重放同一场景，请将清单中的 `kind` 与 `scene` 放入新请求。
