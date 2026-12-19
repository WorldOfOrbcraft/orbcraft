# Orbcraft 集成契约 · 0.33.0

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

下表对应发布包的 peer 版本。按实际入口安装。适配器存在只说明库提供了调用方式，仍需在目标宿主检查资源、交互和卸载。

| 入口或用途 | 宿主依赖 |
| --- | --- |
| react 及其子路径 | `react@>=19.2.0 <20` |
| three、three/react 的三维部分 | `three@>=0.184.0 <0.188.0`、`@types/three@>=0.184.0 <0.188.0` |
| data/geotiff | `geotiff@^3.0.5` |
| data/pmtiles | `pmtiles@^4.5.0` |
| integrations/maplibre | `maplibre-gl@^6.19.0` |
| integrations/cesium | `cesium@^1.147.0` |
| integrations/openglobus | `@openglobus/og@^0.28.7` |
| integrations/tiles | `three@>=0.184.0 <0.188.0`、`3d-tiles-renderer@^0.5.4` |
| integrations/three-globe | `three@>=0.184.0 <0.188.0`、`three-globe@^2.45.6` |
| procedural、integrations/procedural | `three@>=0.184.0 <0.188.0`、`procedural-planets@0.5.1` |

Three.js 与类型包按同一小版本配套。直接使用三维入口时，已在 0.184 至 0.187 四个小版本上比对行星、大气、恒星和空间模型的几何，并用 TypeScript 6 和 7 检查类型。没有引用三维入口的宿主可以不安装它们。各适配器还要遵守上游自己的版本范围。开发检出和 iTowns 的组合继续使用 0.184.0。

### iTowns

先在宿主 `package.json` 合并下面的固定版本，保留已有的其他 overrides。兼容补丁依赖特定的 geographic 版本。

```json
{
  "overrides": {
    "three": "0.184.0",
    "@itowns/geographic": "2.46.0"
  }
}
```

```sh
bun add --exact three@0.184.0 itowns@2.46.0 3d-tiles-renderer@0.5.4
bun run --bun orbcraft-compat itowns
```

全新安装后重新运行兼容命令。Orbcraft 使用宿主的 3D Tiles 版本，iTowns 仍可安装自己要求的 0.4.x。用独立宿主检查相机变化、图层加载与重复挂载。

## 运行边界

- **核心与应用**。核心不持有应用数据库、用户会话或地球专属数据。科学来源、授权、重建规则和本地化由宿主维护。参见[内容](guides/content.md)。
- **后端**。先核对当前后端对相机、矢量和瓦片的支持。程序化表面拒绝可见矢量。WebGL 路径还需检查公式、编译和上下文状态。参见[场景](guides/scene.md)与 [GPU](guides/gpu.md)。
- **线程**。宿主负责 Worker 打包与启动。转移 ArrayBuffer 前确认主线程不再需要它。图谱与部分栅格计算使用 WASM，先核对宿主 CSP。参见[地形](guides/terrain.md)。
- **数据解释**。实测资料、作者设定、推算边界和示意模拟分开交付。欧拉极旋转描述刚性运动，扩散用于平滑地形。参见[世界包](guides/world.md)。
- **性能**。质量档调整绘制预算，不能改变源精度。用生产包记录首屏、拖动、最终细节就绪与卸载后的资源占用。参见[测量](guides/tools.md)。
