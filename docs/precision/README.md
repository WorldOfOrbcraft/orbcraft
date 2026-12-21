# Orbcraft 精度和性能

[历史目标](goals.md) · [物理与模拟](simulation.md) · [渲染](render.md) · [制作和导出](production.md) · [数据](data.md) · [轨道](orbit.md) · [波场](waves.md) · [相对论](../relativity/README.md) · [地形阴影](hillshade.md) · [视频](video.md) · [平台验收](platforms.md) · [气候](../climate/README.md)

各领域审计表记录集成前的快照。表中“未跟踪”“暂无入口”等结论以其注明的基点为准。本页记录合并后的调用路径。历史筛查不能证明所有旧提交均已逐行复核。

## 两种模式

在源码检出中运行以下命令。最后一条依次进行轨道计算、泰坦实验、创建实时行星、切到离线和探针查询，不写出作品。

```sh
rtk bun run build:agent
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-precision.jsonl
```

| 路径 | offline | realtime |
| --- | --- | --- |
| Agent 行星网格与输出默认值 | 768 段，2048² | 64 段，512² |
| 行星 SVG | 逐网格，3 位小数，简化容差与最小面积均为 0，不按 8 MB 自动降级 | 1 位小数，0.25 px，0.5 px² |
| 地图 SVG 与 GeoJSON | 投影重采样 0.05 px，路径 8 位小数，目标 0.05° | 0.5 px，3 位，目标 1° |
| 气候实验 | 144×72，巨星 96×48×32，PNG 1024² | 72×36，巨星 48×24×16，PNG 560² |
| 椭圆轨道 | 定点迭代，默认 128 位，输出高低两部分 | 双精度快速迭代 |
| 引力选项 | theta=0，CUDA 显式除法 | theta=0.5，CUDA 倒平方根 |

Agent 的 eval 行星与地图、inspect 气候和轨道默认离线。给 scene、patch、climate 或 orbit 传 profile 可覆盖。切换行星档位时重置段数与宽高，同一 patch 中显式指定的值优先。保存场景会记录实际尺寸。旧配方中的显式数值、命名预设、256 px 缩略图及输出格式限制继续有效。长路线受采样上限约束，请检查 maxStepDeg。提高显示精度无法恢复源包已经丢弃的地形、时间或几何细节。

下游 Evo、Solar、Homo 和 Doomsday 的实验室默认实时。独立使用时可调用 `window.openOrbClimateLab({profile:'offline',scenario:'gas'})`。Agent 的 climate 为独立的初值实验，支持 0 到 86400 秒（不含零）、最多 4096 子步，image 为 true 时返回温度 PNG。Agent 不自动接入实验室的交互式化学控制器。九个情景和两档均以 600 秒实跑并核对图片尺寸。实时档不保证每帧 16 ms。

库函数通过 `@dajiaohuang/orbcraft/execution-profile` 的 `executionProfile(mode)` 取得设置。例如把返回值的 gravity 传给 treeAcceleration，cuda 传给 CudaDirectGravity.open。配置不会改变其他调用者的全局状态。波场双精度由 `simulation/precise-waves` 独立导出。轨道由 `simulation/kepler` 导出。其余旧模块按各审计表逐项选用，尚无统一覆盖。原始采样、显式配置和模拟产物需分别保存。

PDF 印刷安全颜色转换由最终编码器执行一次，浮雕底图以 sRGB 送入编码器。

## 同输入性能记录

Windows，Core i9-14900KF，Bun 1.4.4，RTX 5070 Ti。以下为特定工作量，不能相乘或推广至整个应用。

- `rtk proxy bun tools/benchmark-sun.ts`。720×360，复用输出，8 次中位数。日均 71.12 → 0.1935 ms，瞬时 84.40 → 0.3438 ms。逐格对照标量版本。
- 直径 18 格球，3112 粒子、25044 键。对照 f8ddad18 的 seedImpact，七次中位数 130.30 → 6.95 ms，完整检查点 JSON 相同。相同邻域拓扑和遍历顺序适用于两档。树引力复用上一步终点场，SPH 将索引对打包为整数，均未缩减邻居数。
- [Rust/WASM](../../native/climate-batch/README.md) 无大气 72×36，12 小时 72 步。最终重新编译后 TS 127.5 ms，冷启动 7.292 ms，复用 3.187 ms。最大温差 5.68e-14 K。
- [CUDA](../../native/impact-cuda/README.md) 16384 粒子，精确算术选项热往返 31.73 ms，等输出 TS 626.72 ms。257 粒子热往返 0.575 ms，TS 0.252 ms。小批量优先 CPU。
- 固定视角球面缓存复用投影，视角变化时要重新建表。测量中固定视角表面着色约 1.5–1.8 倍，初版转动时出现 48.6 → 57 ms 的回退。后续改为旋转时复用法线、视盘覆盖和透射率。独立交替测量 72×36 地球、每档预热 3 帧后 15 帧中位数，280² 从 8.51 降至 5.48 ms，560² 从 29.93 降至 17.02 ms，36 帧字节相同。这组对照使用修改前的缓存实现，不能与上一组跨运行直接比较。拖动合并到动画帧，暂停与切图层保留当前物理状态。
