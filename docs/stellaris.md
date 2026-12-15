# 类别预览与素材边界

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

将类别 ID 关联到预览几何和来源说明。宿主独立管理有权使用的纹理与图标。

**验收方法**　移除本地素材后检查类别索引和缺失提示，避免把占位图当成原作素材。

## 相关入口

`./worlds/stellaris` 已在 0.27.0 移出库（作品数据归 stellaris 站，见 [themes-0270](themes-0270.md)）。通用部分：[`./three/geometry`](guides/scene.md#three-geometry)

<details>
<summary>历史资料 · Stellaris 星球类别包</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

## 使用本机游戏资产

### 完整本机资源库

在仓库根目录执行以下命令，首次构建约需 33 GB 可用空间。更新已有资源包时需要额外的临时空间。

```powershell
rtk proxy python scripts/stellaris-library.py build "D:/SteamLibrary/steamapps/common/Stellaris" ".local/stellaris-assets/stellaris-complete.zip"
rtk proxy bun run build
rtk proxy bun run stellaris:local
```

打开终端给出的本机地址。选择天体可查看对应实体变体，输入路径片段可搜索全部原生模型。「动画」提供网格定义引用的骨骼动画，「查找原始资源」可在美术、音频、本地化、规则、事件和已安装 DLC 文件中搜索并保存原件。ZIP 内的 `catalog.json` 保存路径和关联，`sha256.json` 记录每个源文件的摘要。归档可独立于游戏目录使用。

查看器按需读取 PDX 网格、骨架、动画和颜色贴图。纯定位文件显示定位点。实体附件、游戏着色器、粒子、事件和声音保留原件；模型预览使用 Three 材质，显示单个网格。方舟类别提供民用、军事及科研船的三个阶段。

### 轻量表面包

安装 Python 3 和 Pillow 后，在 Orbcraft 仓库根目录运行以下命令。按本机 Steam 库调整第一个路径。

```powershell
rtk proxy python scripts/collect-stellaris-assets.py "D:/SteamLibrary/steamapps/common/Stellaris" ".local/stellaris-assets"
```

打开 `/stellaris.html`，在「本机表面包」选择生成的 `surfaces.json`，再用「表面变体」切换游戏颜色贴图或 Orbcraft 示意。贴图在浏览器本地读取。预览将直接匹配到行星球面材质的 DDS 转为最大 1024 × 512 的 WebP；原始分辨率、法线和材质贴图保存在归档内。

`planet-assets.zip` 保留安装目录中的天体类别、行星模型、巨构模型、worldgfx、环境背景和行星图标；采集器也检查已安装 DLC ZIP 的相同路径。`manifest.json` 记录安装版本、来源路径、文件大小、SHA-256，以及类别、实体、材质和网格定义之间可解析的引用。档内路径按基础游戏或 DLC 分开，索引不模拟 DLC 启用顺序。专用网格、动画、粒子和游戏着色器未在网页内回放。

Orbcraft 根据 Stellaris 的类别 ID 生成原创示意。内置原创示意使用游戏的类别键和显示名；本机导入的颜色贴图另行选择。配色、地貌参数和结构尺寸由 Orbcraft 编写，行星半径、海拔和结构尺寸为合成数据，单位为米。

## 覆盖版本

覆盖基准为 Stellaris Cygnus 4.5.2，校验码 `9776`，Steam 构建号 `25664273`。该构建的公开游戏文件派生索引有 67 个类别，其中 14 个是恒星、恒星遗迹或恒星系统中心占位。类别包实现全部 67 个键，含原版和这个构建中可核实的 DLC 类别。星球修正、起源、异常、地貌改造状态、巨构建设阶段或模组条目只有具备独立且在范围内的类别键才计入。完整键集合由单测与独立抄录的来源清单逐项核对。[4.5.2 游戏文件派生索引](https://stellarisdb.com/planet-classes)

| Orbcraft 分组 | 类别数 |
| --- | ---: |
| 九种常规宜居星球 | 9 |
| 特殊宜居星球 | 8 |
| 非宜居星球和小天体 | 10 |
| 事件和特殊状态 | 13 |
| 轨道人工天体 | 13 |
| 恒星、遗迹与特殊系统中心 | 14 |
| 总计 | 67 |

火山星球在来源索引中是第十种气候世界。这里把它归入特殊宜居类，可以直接与九种常规世界分别筛选。都市、蜂巢、机械和遗落星球仍是球体，按其地表生成可编辑关卡式示意。环段、轨道站和方舟舰归入轨道人工天体。DLC 上线时间与世界设定见开发者资料，逐项 ID 见 `stellarisClasses` 的 `sourceUrl`。[Infernals 火山星球公告](https://www.paradoxinteractive.com/games/stellaris/news/stellaris-infernals-available-now) · [Utopia 环世界和居住站](https://www.paradoxinteractive.com/media/press-releases/paradox-interactive/ascend-to-a-higher-plane-with-stellaris-console-edition-utopia-out-now) · [Astral Planes 星界裂痕上线说明](https://www.paradoxinteractive.com/zh-CN/games/stellaris/news/astral-planes-release) · [Nomads 与 4.4 发布公告](https://www.paradoxinteractive.com/media/press-releases/paradox-interactive/paradox-interactive-launches-major-expansion-and-free-update-for-stellaris)

## 生成 API

```ts
import {createStellarisWorld, stellarisClasses, stellarisCoverage} from '@dajiaohuang/orbcraft/worlds'

const ocean = createStellarisWorld('pc_ocean', {seed: 2026, width: 257})
if (ocean.kind === 'terrain') {
  const {planet, terrain, camera, layers} = ocean.project
  // Compose these with ocean.surfaceLayers in a canvas or Three planet.
}
```

- `kind: 'terrain'` 的 31 类生成给 Studio 和项目 JSON 使用的 `WorldProject`。输入种子与类 ID 确定地表。每次返回独立网格，可使用现有画笔、撤销与重做。保存和重新加载后，可将项目当前网格传给 `stellarisSurfaceLayer(id, project.terrain)`，使配色追随编辑结果。纬度网格由奇数经度宽度生成，包含全部经纬端节点。
- `kind: 'gas'` 的气态巨行星返回带种子的 `GasSettings`。宿主可把设置直接传给 `createGasPlanet` 或 `bakeGasPlanet`，并使用程序化模块的质量档。气层配色由类别包指定。
- `kind: 'geometry'` 的 21 类返回环段、站点、船体、不规则天体、碎片或裂隙的结构描述。在 Three 宿主中调用 `createStellarisGeometry(world.geometry, world.seed, {preset: 'balanced'})`，将返回的 Group 加入场景。局部坐标单位为米。模型支持受损环段、屏障、组合舱段和种子控制的碎片分布。移除时调用 `dispose()`。图鉴 `/stellaris.html` 可切换全部 67 类并旋转、缩放，环段总览为可读性放大带宽。

- `kind: 'stellar'` 的 14 类返回恒星配方。调用 `createStellarObject(world.stellar, world.seed, {preset: 'balanced'})` 可在 Three 场景中独立显示并释放模型。模型使用归一化显示尺度，颜色和外观是原创示意。恒星类星界裂痕与非恒星事件天体有各自的类别键。

默认种子从精确的类 ID 稳定派生，调用方可指定从 0 到 16777215 的整数。导入 `stellarisCoverage` 可读取分母、当前条目数、源版本以及各配方数量。

## 类别名称

`stellarisDisplayName(id)` 默认查询英文。传入 `stellarisDisplayName(id, 'zh-CN')` 可查询简体中文。名称缺失时依次显示英文和类别键。`stellarisLocales` 提供语言代码与菜单标签，`stellarisNameSource` 记录名称来源。旧的 `nameEn` 和 `nameZh` 字段保留兼容性，图鉴与世界包通过名称查询使用核验后的显示名。

图鉴可用「天体名称语言」切换名称，当前选中的天体保持不变。`/stellaris.html?lang=zh-CN` 可直接打开简中名称。程序可将 `locale` 传给 `createStellarisWorld`，以相同规则设置新地表项目和行星的名称。

### Steam 安装核验

显示名取自本机 Steam AppID `281990` 的 Stellaris Corona Borealis v4.6.0 (3d1a)，buildid `26639410`。核验范围是已安装构建的 `localisation/<语言>` 目录中的原始类别键及其可解析别名。天体类别范围仍采用上文的 4.5.2 清单。

三个破损环世界键 `pc_ringworld_habitable_damaged`、`pc_ringworld_tech_damaged` 和 `pc_ringworld_seam_damaged` 共享各语言文件定义的显示名。遇到 `$键$` 引用时，按同一语言中的文本递归展开。

| 语言 | 核验到的显示名 | 缺少可用名称的键 |
| --- | ---: | --- |
| en | 67/67 | — |
| zh-CN | 67/67 | — |
| fr | 67/67 | — |
| de | 67/67 | — |
| ja | 67/67 | — |
| ko | 67/67 | — |
| pl | 67/67 | — |
| pt-BR | 67/67 | — |
| ru | 67/67 | — |
| es | 67/67 | — |

</details>
