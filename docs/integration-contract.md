# Orbcraft 集成契约 · 0.50.0

[返回手册](README.md) · [旧版接口与迁移记录](contract-history.md)

从 `@dajiaohuang/orbcraft` 或[手册](README.md)列出的子路径导入。安装包的 `package.json` 决定可用路径，对应的 `types` 指向参数、返回值和泛型定义。应用不要直接依赖 dist 内部文件名。

## 坐标与单位

| 对象 | 输入约定 | 接入时的检查 |
| --- | --- | --- |
| 地理点 | 天体固连坐标，`[longitude, latitude]`，东正北正，度 | 用经纬不等的控制点检查顺序 |
| 相机 | `{ longitude, latitude, zoom }` | 先将旧数组的中心顺序转为具名字段，换投影后重新确定缩放 |
| 距离和高程 | 米。球面指定半径，椭球指定对应轴和形状 | 同一角距离在不同半径上有不同长度 |
| 画布 | 视口和指针使用 CSS 像素，绘图缓冲区另计 DPR | 指针减去画布矩形原点，避免重复乘 DPR |
| 高程网格 | 西、南、东、北的节点范围，首行在北 | 区分海平面、缺测和范围外 |
| 六角格 | 平面单位与整数格号，距离可用邻接步数 | 明确外接圆半径、奇偶偏移和纵轴方向 |

## 从一次请求到一帧画面

1. **读入**。宿主提供来源、访问权限、修订号与取消信号。范围读取核对实际响应区间，解压前后分别限制字节数。参见[加载](guides/loading.md)。
2. **准备**。保存原始数据。将解码、修复和显示简化分开。缓存键至少区分数据集、版本及影响结果的参数。修改网格或拓扑后更新版本。
3. **投影**。相机、视口和投影共同确定屏幕坐标。自选公式在使用它的线程注册。无法反算的位置不提交编辑。参见[投影](guides/map.md)。
4. **发布**。把请求序号与数据版本一起传给异步任务。只显示仍匹配当前状态的结果。命中索引、文字和底图使用同一帧。过期位图及时释放。
5. **卸载**。停止宿主的帧循环、监听和订阅，取消未完成的读取，释放已挂载的后端。只终止由本组件独占的 Worker，避免中断共享任务。

## 按宿主选择依赖

运行 `rtk bun run deps:activity` 联网核查直接依赖（含可选依赖、peer、开发工具、原生 crate 和太阳系清单的 Go 模块）。最新发布超过 365 天或 npm 最新版标记弃用记为 `review`；近 730 天少于两次稳定发布、历史不可用或查询失败记为 `unknown`。两者均返回非零退出码，均不等于项目已停止维护。Go 代理按版本号抽查最新版和最多三个其他稳定版，近期发布数仅代表样本。此筛查按仓库现有清单格式读取，不覆盖传递依赖，也无法保证未来维护。

可选运行 `rtk proxy node scripts/check-dependency-activity.mjs --upstream`，对 npm 的 `review` 和 `unknown` 项另外查询 GitHub 默认分支近 730 天的提交。先按 npm 仓库元数据中的目录核对 `package.json` 包名；无目录时核对根包，根包声明 workspaces 则视为范围不明。结果单独记为 `maintenance`：`recent-commit`、`no-recent-commits` 或查询失败的 `unknown`，包含仓库、目录及证据时间；限流、目录不匹配等不能当作维护证据。提交只说明对应路径有活动，不证明发布、质量或未来维护；原发布分类和非零退出规则不变。

用 `rtk proxy node scripts/check-dependency-activity.mjs --upstream-gh --community` 增加社区核查。它查询仓库是否归档或停用，抽查按更新时间排序的最近 30 条已关闭事项。只计过去一年内由普通用户提交且已合并的 PR 和已完成的议题。单列合并作者数和外部贡献数。样本少于两项、查询失败或仓库地址缺失时标为 `unknown`，归档或停用标为 `review`。任一维度需复核时命令返回非零。仓库样本不能代表单个子包，使用其他评审平台的项目要核对实际贡献渠道。

### 2026-12-22 维护复核

- 共核查 36 个直接依赖，包含开发工具、可选适配器和本机计算模块。未发现已归档或停用的上游仓库。此结论不覆盖传递依赖。
- [d3-geo](https://github.com/d3/d3-geo/commits/main/) 与 [类型声明](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/d3-geo) 两年内各发布一个稳定版本。核心库有近期人工修正，声明目录也有提交。保留现有 API 使用的包。
- [d3-geo-projection](https://github.com/d3/d3-geo-projection/commits/main/) 两年内一次稳定发布，抽样中仅有一次人工 PR 合并。保留可选扩展以维持 42 个单项投影。已有内部公式的 Boggs、Hammer 和 Eckert–Greifendorff 无需此包。
- [golang.org/x/text](https://github.com/golang/text) 的 GitHub 仓库为镜像。结合 [Go 上游提交](https://go.googlesource.com/text/+log) 与正式发布复核，保留清单工具的 Unicode 处理。

若匿名 GitHub 请求受限，可显式选择 `rtk proxy node scripts/check-dependency-activity.mjs --upstream-gh`，通过本机已登录的 GitHub CLI 查询相同公开路径。默认模式不调用该工具。

宿主按入口选择依赖。开发与独立宿主测试使用 npm 的 `latest` 标签。可选 peer 用 `*`，允许宿主自行升级。每次升级后仍需在目标宿主检查资源、交互和卸载。

| 入口或用途 | 宿主依赖 |
| --- | --- |
| three/react | `ThreeCanvas` 已从 `./three` 移到 `./three/react`，需安装 React 与 Three |
| react 及其子路径 | `react@latest` |
| three | `three@latest`、`@types/three@latest` |
| data/geotiff | 内置 TIFF、BigTIFF、COG 读取和概览层选择。显式 `openCog`、第三方类型、专用块缓存配置及内置不支持的编码需要 `geotiff@latest` |
| data/pmtiles | 内置 PMTiles v3，支持无压缩与 gzip，最高 z26 |
| integrations/maplibre | `maplibre-gl@latest` |
| integrations/cesium | `cesium@latest` |
| integrations/openglobus | `@openglobus/og@latest` |
| integrations/tiles | `three@latest`、`3d-tiles-renderer@latest` |
| integrations/three-globe、integrations/three-globe-orbcraft | `three@latest`，使用内置 PlanetObject |
| integrations/procedural、integrations/procedural-native | 浏览器 Canvas 2D，无额外包 |
| projections 完整目录与依赖扩展公式的单项投影 | `d3-geo-projection@latest`，单独使用 Mollweide 和正弦投影无需安装 |
| orbcraft-compat | 内置严格补丁匹配，仅处理已支持的历史补丁 |
| procedural 浏览器编辑和烘焙 | `three@latest` |
| Agent 气态行星烘焙 | 内置，MP4 和 WebM 另需 FFmpeg |

Three.js 和类型包一起更新。没有引用三维入口的宿主可以不安装它们。

### iTowns

```sh
bun add three@latest itowns@latest 3d-tiles-renderer@latest
```

新安装无需覆盖间接依赖。旧宿主可手动运行 `orbcraft-compat itowns` 或 `orbcraft-compat procedural-planets`，命令仅处理与历史补丁版本完全匹配的包，跳过其他版本。跳过并不代表已验证兼容性。

## 运行边界

- **核心与应用**。核心不持有应用数据库、用户会话或地球专属数据。科学来源、授权、重建规则和本地化由宿主维护。参见[内容](guides/content.md)。
- **后端**。先核对当前后端对相机、矢量和瓦片的支持。程序化表面拒绝可见矢量。WebGL 路径还需检查公式、编译和上下文状态。参见[场景](guides/scene.md)与 [GPU](guides/gpu.md)。
- **线程**。宿主负责 Worker 打包与启动。转移 ArrayBuffer 前确认主线程不再需要它。图谱与部分栅格计算使用 WASM，先核对宿主 CSP。参见[地形](guides/terrain.md)。
- **数据解释**。实测资料、作者设定、推算边界和示意模拟分开交付。欧拉极旋转描述刚性运动，扩散用于平滑地形。参见[世界包](guides/world.md)。
- **性能**。质量档调整绘制预算，不能改变源精度。用生产包记录首屏、拖动、最终细节就绪与卸载后的资源占用。参见[测量](guides/tools.md)。
