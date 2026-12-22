# Orbcraft 物理与 Agent 百项评估

从 `0c266ad1` 开始检查。五个方向共 100 项，本轮完成 17 项，余下 83 项中有 16 项 P1。这里的计数同时包含数值问题、能力缺口和可观测性改进。已复现但尚未修复的反例计入待办。没有把提议的误差界当成测量结果。

| 方向 | 完成编号 | 待办 | 剩余 P1 |
|---|---|---:|---|
| [固体断裂和接触](solids.md) | S01 | 19 | S02–S06、S11、S15 |
| [流体、激波和状态方程](fluids.md) | F01 | 19 | F02–F04、F17 |
| [轨道日照与气候](climate.md) | C01–C05 | 15 | 无 |
| [引力和相对论](gravity.md) | G01 | 19 | G05、G10、G14 |
| [Agent 接口和续算](agent.md) | A01–A09 | 11 | A10、A18 |

## 下一轮顺序

1. 先做 S02、S04、S03。先让连续几何检测与冲量响应覆盖相同的接触类型，再处理同一步内的第二次碰撞。用顶点穿面、棱边相交和三体链式碰撞分别验收。
2. 并行处理 F03、F04 和 G10。明确材料状态的有效域，让失败试步可回退，并拒绝非有限的误差估计。
3. 用 A10、A18 验证下游可见结果。保持输出帧数不变，检查两帧之间的相遇，以及斜撞时传入试块的切向运动与能量。

## 复核

运行 `rtk bun run check` 与 `rtk bun run build`，再执行以下回归。涉及速度的后续改动应保留同一初态、步长、误差容限和设备，单独报告缓存命中及重新计算时间。

```powershell
rtk proxy bun test --isolate tests/unit/impact-tetra-audit.spec.ts tests/unit/impact-fluid-audit.spec.ts tests/unit/climate-audit.spec.ts tests/unit/gravity-audit.spec.ts tests/unit/agent-continuation.spec.ts tests/unit/agent-flow.spec.ts
rtk bun run check:guides
```
