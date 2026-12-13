# 幻想世界资料包

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

先核对每个包的来源与使用条件，将作者设定、整理者索引和示意图分层。

**验收方法**　对一个地点追溯名称、原文定位与坐标依据。没有比例尺时只描述相对位置。

## 相关入口

[`./worlds/fantasy`](guides/world.md#worlds-fantasy) · [`./worlds`](guides/world.md#worlds)

<details>
<summary>历史资料 · Fantasy world study packs</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The `azeroth-study` and `warhammer-study` packs are unofficial Orbcraft design exercises. Existing location names index the Warcraft and Warhammer Fantasy / The Old World settings. The reference links identify the franchises. Orbcraft authors supplied the schematic outlines, marker coordinates, scale and radius. The packs contain no copied franchise cartography, game-level geometry, textures or source text.

Each pack has a `continental-outlines` polygon layer, a `places` point layer and a terrain grid. The grid uses the great-circle polygon boundaries for its land mask and coastline distance. Seeded variation adds relief within that mask. The supplied coastline uses a sea level of zero metres. Polygon and grid data are saved with the project. The brush edits the terrain grid, and changing one layer does not regenerate the other.

</details>
