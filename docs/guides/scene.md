# Three 场景与外部引擎

[全库手册](../README.md) · [集成契约](../integration-contract.md)

让地表与标记共用一种经纬度到三维空间的转换。宿主安装 `three` 后可先在无渲染器的环境下检查比例。

```ts
import { unitPosition } from '@dajiaohuang/orbcraft/three/planet'

const surface = unitPosition([90, 0]).multiplyScalar(2)
console.log(surface.length())
```

长度应为 2 个场景单位。若半径代表 1,000 米，离表面 100 米的标记应使用 2.2 个单位。不要把米直接加到场景半径上。

先在可见容器挂载引擎，再更新 `setCamera` 和受支持的 `setVectors`。程序化表面会拒绝可见矢量，需另行绘制。卸载时调用 `dispose()`，并停止宿主自己启动的循环。详见[依赖与兼容约定](../integration-contract.md)。

## 检查 GPU 开销

在仓库根目录运行 `rtk bun tools/perf/gpu.ts --chrome`。先看输出的 `device`，确认 Chrome 实际使用的显卡。省略 `--chrome` 使用 Playwright 的 Chromium。软件渲染会降低分辨率和批量大小，只在设备、浏览器、分辨率和批量大小相同时比较耗时。

基准分别绘制纯色球体、地形、四层叠加、地形加四层叠加。每组预热 4 批，取 13 批的中位数。每批末尾读回一个像素，`medianMs` 包含 CPU 提交与同步成本。图像摘要取自最后一帧。四叉树的 `lodCpuMs` 单独计量网格选择与创建，未包含绘制；计时为零表示低于时钟精度。

四叉树复用相同相机、视口高度和细节参数的选择结果。地形笔刷把相邻的 16×16 修改块合并成矩形上传，间隔区域保持原样。透明度为零的叠加层不会准备纹理，重新显示时可能需要再次上传。标量色带使用 256 个色值，分类图仍支持 0 到 4095 的编号。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="three"></a>

### `@dajiaohuang/orbcraft/three`

组合使用行星、恒星和大气的 Three 场景。宿主提供兼容的 three 并管理渲染循环。

`createAtmosphere(color?: string, thickness?: number): THREE.Mesh`

**运行时**

`applyCamera`、`createAtmosphere`、`createLocalModel`、`createStellarisGeometry`（已弃用，0.28 删除，改用 `createLocalModel`）、`createStellarObject`、`PlanetObject`、`positionLonLat`、`ThreeCanvas`、`unitPosition`

**仅类型**

`LocalModelRecipe`、`StellarObjectRecipe`、`ThreeCanvasProps`

<a id="three-planet"></a>

### `@dajiaohuang/orbcraft/three/planet`

将球面经纬度转换为单位向量，控制行星对象与相机。场景比例由宿主指定。

`unitPosition([lon, lat]: LonLat): THREE.Vector3`

**运行时**

`applyCamera`、`PlanetObject`、`positionLonLat`、`unitPosition`

<a id="three-stellar"></a>

### `@dajiaohuang/orbcraft/three/stellar`

构造恒星表现对象，区分显示半径与物理半径。

**运行时**

`createStellarObject`

**仅类型**

`StellarObjectRecipe`

<a id="three-geometry"></a>

### `@dajiaohuang/orbcraft/three/geometry`

按配方创建行星局部的示意模型（环段、空间站、飞船、不规则天体、碎片、裂隙），单位为米，配方由宿主提供。不要从示意形状反推科学参数。

**运行时**

`createLocalModel`、`createStellarisGeometry`（已弃用，0.28 删除，改用 `createLocalModel`）

**仅类型**

`LocalModelRecipe`

<a id="three-atmosphere"></a>

### `@dajiaohuang/orbcraft/three/atmosphere`

创建带颜色和厚度的大气外壳。透明叠加顺序和资源释放由场景管理。

`createAtmosphere(color?: string, thickness?: number): THREE.Mesh`

**运行时**

`createAtmosphere`

<a id="three-react"></a>

### `@dajiaohuang/orbcraft/three/react`

将 Three 画布接入 React 树，协调挂载、窗口尺寸和卸载。需要 React 与 Three。

**运行时**

`ThreeCanvas`

**仅类型**

`ThreeCanvasProps`

<a id="integrations"></a>

### `@dajiaohuang/orbcraft/integrations`

汇总外部引擎桥接。先列出宿主必须具备的相机、矢量及瓦片能力。

`mountMapLibre(container: HTMLElement, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountCesium`、`mountITowns`、`mountMapLibre`、`mountOpenGlobus`、`mountProcedural`、`mountThreeGlobe`、`tiles3DModule`

**仅类型**

`ExternalBackend`、`TilesContext`

<a id="integrations-engines"></a>

### `@dajiaohuang/orbcraft/integrations/engines`

集中选择引擎挂载函数。只使用一个后端时优先按后端子路径加载。

`mountMapLibre(container: HTMLElement, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountCesium`、`mountITowns`、`mountMapLibre`、`mountOpenGlobus`、`mountProcedural`、`mountThreeGlobe`

**仅类型**

`ExternalBackend`

<a id="integrations-maplibre"></a>

### `@dajiaohuang/orbcraft/integrations/maplibre`

挂载 MapLibre。先配置宿主样式与地图资源，再核对相机中心和缩放。

`mountMapLibre(container: HTMLElement, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountMapLibre`

<a id="integrations-cesium"></a>

### `@dajiaohuang/orbcraft/integrations/cesium`

挂载 Cesium。资源基址、运行时静态文件和服务配置由应用负责。

**运行时**

`mountCesium`

<a id="integrations-openglobus"></a>

### `@dajiaohuang/orbcraft/integrations/openglobus`

挂载 OpenGlobus。确认容器可见、资源可加载，并测试视图销毁。

`mountOpenGlobus(container: HTMLElement, planet: Planet, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountOpenGlobus`

<a id="integrations-itowns"></a>

### `@dajiaohuang/orbcraft/integrations/itowns`

挂载 iTowns。先按集成契约固定兼容版本，并在独立宿主验证补丁。

`mountITowns(container: HTMLElement, camera: Camera, planar?: boolean, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountITowns`

<a id="integrations-procedural"></a>

### `@dajiaohuang/orbcraft/integrations/procedural`

挂载程序化表面。可见矢量需另加到宿主 Three 场景。

`mountProcedural(container: HTMLElement, _planet: Planet, view: Camera, seed?: number, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountProcedural`

<a id="integrations-three-globe"></a>

### `@dajiaohuang/orbcraft/integrations/three-globe`

挂载 three-globe。页面隐藏和卸载时检查动画循环与 WebGL 资源。

`mountThreeGlobe(container: HTMLElement, view: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountThreeGlobe`

<a id="integrations-tiles"></a>

### `@dajiaohuang/orbcraft/integrations/tiles`

将 3D Tiles 数据接到已有 Three 场景。配置误差目标与内存上限。

`tiles3DModule(url: string, options?: { errorTarget: number; maxBytes: number; }): OrbModule<TilesContext>`

**运行时**

`tiles3DModule`

**仅类型**

`TilesContext`

## 专题与历史资料

- [如何评估外部渲染方案](../research.md)
