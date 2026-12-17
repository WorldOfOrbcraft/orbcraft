# 区域标注怎样回退到点位

同一层中，有些区域需要精挑的标注位置，有些只需使用编者给出的点位。给 `addAreaLabels` 传入 `anchors` 回调，就能对每个区域分别决定。

| 回调或返回值 | 取点方式 |
| --- | --- |
| 省略回调 | 先看区域自身的 `anchors`，没有时从几何计算候选点 |
| 返回非空数组 | 使用给出的候选锚点 |
| 返回 `undefined` 或 `null` | 仅用 `item.point`，缺少点位时跳过该区域 |
| 返回 `[]` | 明确跳过该区域 |

`AreaLabelOptions.anchors` 的返回类型是 `readonly RegionLabelAnchor[] | null | undefined`。0.28 开发版允许直接返回缺省值，延续原有运行逻辑。回退时不会再读取 `item.anchors` 或扫描多边形。

## 多部件顺序

`regionLabelAnchors` 按面积从大到小为其他多边形选取 `part` 锚点，`parts` 决定数量。`addAreaLabels` 接收这些锚点。要让种子分区的多边形本身从西到东排列，请在 [`seedPartition`](seeds-028-order.md) 上设置 `partOrder: 'west-to-east'`。

用 `rtk bun test tests/unit/area-028-anchors.spec.ts` 核查回退、同层混合处理和源几何保持不变。
