# 类别预览与素材边界

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

将类别 ID 关联到预览几何和来源说明。宿主独立管理有权使用的纹理与图标。

**验收方法**　移除本地素材后检查类别索引和缺失提示，避免把占位图当成原作素材。

## 相关入口

`./worlds/stellaris` 已在 0.27.0 移出库（作品数据归 stellaris 站，见 [themes-0270](themes-0270.md)）。通用部分：[`./three/geometry`](guides/scene.md#three-geometry)

托管包 `public/packs/{warcraft,warhammer,stellaris}`、`/stellaris.html` 演示和本机素材库脚本同样在 0.27.0 移出，见 [ip-0270](ip-0270.md)。类别预览的写法不变：宿主按类别 ID 关联几何配方（`createStellarisGeometry`、`createStellarObject` 接收配方）与来源说明，纹理和图标由宿主自己管理。
