# Three 场景与外部引擎

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

让地表与标记共用一种经纬度到三维空间的转换。宿主安装 `three` 后可先在无渲染器的环境下检查比例。

```ts
import { unitPosition } from '@dajiaohuang/orbcraft/three/planet'

const surface = unitPosition([90, 0]).multiplyScalar(2)
console.log(surface.length())
```

长度应为 2 个场景单位。若半径代表 1,000 米，离表面 100 米的标记应使用 2.2 个单位。不要把米直接加到场景半径上。

先在可见容器挂载引擎，再更新 `setCamera` 和受支持的 `setVectors`。程序化表面会拒绝可见矢量，需另行绘制。卸载时调用 `dispose()`，并停止宿主自己启动的循环。详见[依赖与兼容约定](../integration-contract.md)。

<a id="surface-image"></a>

## 给行星换上整球影像（next）

已有 `PlanetObject` 时，把解码完成的 `SurfaceImageSource` 传给 `planet.setSurfaceImage(image)`。图像须为宽高比 2:1 的等经纬图，北行在前，首列从西经 180° 起。可用[太阳系表面读取器](dynamics.md#solar-surface)按天体编号取图。图片仍在使用时保持源对象有效，恢复图形上下文时要重新上传。清除贴图用 `planet.setSurfaceImage(null)`，之后再释放由宿主持有的位图。见[像元位置、接缝与颜色](../surface-image.md)。

<a id="three-surface-projection"></a>

## 表面点的屏幕位置与遮挡（next）

给地表点画标签或标记时，需要知道它落在屏幕哪里，以及是否被球体或地形挡住。`createSurfaceProjector` 对一次相机和视口读取矩阵，之后逐点给出像素、深度和遮挡结论。

```ts
import * as THREE from 'three'
import {PlanetObject, applyCamera, createSurfaceProjector} from '@dajiaohuang/orbcraft/three/planet'

const planet = new PlanetObject({id: 'mars', name: 'Mars', radiusM: 3_389_500, coordinates: 'body-fixed-east-north-degrees'})
const camera = new THREE.PerspectiveCamera(36, 4 / 3, 0.001, 100)
applyCamera(camera, {longitude: 30, latitude: 10, zoom: 1})
planet.updateMatrixWorld(true)

const projector = createSurfaceProjector(planet, camera, {width: 800, height: 600})
const front = projector.project([30, 10])
const back = projector.project([-150, -10])
console.log(front.x, front.y, front.occlusion, back.occlusion)
```

相机正对 `[30, 10]`，所以这个点在画面中心，结果为 `400 300 clear hidden`。背面的点被球体挡住。`x`、`y` 是 CSS 像素，原点在左上角，子视口用 `viewport.x`、`viewport.y` 偏移。每帧渲染之后再创建投影器，因为它只在创建时读取一次 `planet.matrixWorld`、相机的 `matrixWorldInverse` 和 `projectionMatrix`。要投影很多点就复用同一个投影器。只算一个点时用 `projectSurfacePoint`。

点的高度默认取地形的双线性采样，没有地形处取 0，再乘当前夸张倍数，与顶点着色器一致。需要指定海拔时传 `{elevationM}`，需要抬高一段距离时传 `{liftM}`，后者不乘夸张倍数。`PlanetObject.surfacePosition` 给出同一个行星局部坐标。

`occlusion` 的结论分成两类。

| 值 | 含义 |
| --- | --- |
| `clear`、`hidden` | 已证明。视线始终在网格最高半径之外，或者从起伏壳外进入了封闭网格围成的球体。 |
| `likely-clear`、`likely-hidden` | 按地表模型判断，没有在 GPU 上证明。 |
| `unknown` | 没有判断。关闭了起伏采样（`{relief: false}`），点在视锥外，或者在相机背后。 |

`visible` 只在点位于视锥内且结论是 `clear` 或 `likely-clear` 时为真。球面细分模式下，`likely-*` 用的是被 CPU 位移后的球网格三角形，视线与它精确相交。四叉树模式的网格随视图变化，改用双线性高程模型沿视线采样，并跳过点前约 1.5 个格元，它只是近似。`surfaceBounds()` 返回 `inner`、`outer`、`cellDegrees` 和 `meshEdgeDegrees`，`surfaceRadiusAt(direction)` 返回某方向上实际绘制的半径。

`ThreeCanvas` 的标签现在用同一个投影器，所以标签会躲到山脊后面，也会出现在越过球体地平线的高地上。

测量范围有限。球面细分下与光线投射的同一网格比较，359 个已判定的点没有分歧，这是单元测试。在真实 WebGL 里，一个 1000 公里天体上、夸张后最高 136 公里的掠射相机共 325 个点，没有出现被判为隐藏却被画出来的点，像素与 WebGL 光照点的偏差在 0.61 像素以内。100 个 `likely-*` 里有 11 个在 CPU 上判为清晰而 GPU 没画出，其中 7 个是光栅化造成的，另外 4 个出现在掠射处，原因是推测而不是实测。这些数字来自 [表面投影记录](../planet-028-surface.md)。没有处理的情况有大气、矢量和模型等其他物体的遮挡，深度缓冲，自定义顶点着色器，以及标签框的逐像素覆盖。

### 只给陆地着色（next）

没有海洋的天体，不要把海平面压到最低来躲开海面的晕渲，直接开启 `shadeSea`。

```ts
planet.surface.setTerrainStyle({palette: 'relief', hillshade: true, shadeSea: true})
```

默认关闭时，GPU 与 CPU 的 `renderTerrain` 一样，只给高程不低于海平面的地方做晕渲。每次调用会替换整个样式，没有写出的字段取默认值。`ThreeCanvas` 通过 `terrainStyle.shadeSea` 传入同一个选项。CPU 端的行为见[地形与异步栅格](terrain.md#terrain-ts-shade)。

<a id="optional-engines"></a>

## 可选引擎的加载与类型边界（next）

外部引擎都是可选的对等依赖。只引入 `./integrations` 的宿主不需要安装 `three`、`3d-tiles-renderer`、`maplibre-gl` 或 `cesium`，类型检查也能通过。引擎在调用挂载函数或挂载模块时才动态加载。

```ts
import {mountModules} from '@dajiaohuang/orbcraft'
import {tiles3DModule} from '@dajiaohuang/orbcraft/integrations'

const dispose = mountModules({scene, camera, renderer, beforeRender, invalidate}, [
  tiles3DModule(url, {maxBytes: 64 * 1024 * 1024, onError: reportError}),
])
// 宿主不再使用这一层时调用 dispose()
```

- `./integrations` 的 `TilesContext` 是结构类型，`scene`、`camera`、`renderer` 只要求最小的形状，运行时必须传入真实的 Three.js 场景组、相机和渲染器。声明文件不引用 `three`。这个入口的 `tiles3DModule` 在挂载时才异步加载 `3d-tiles-renderer`，所以挂载后图层不会立刻出现。
- `./integrations/tiles` 同步挂载，类型使用 Three.js 的具体类型，需要安装 `three` 和 `3d-tiles-renderer`。需要立刻挂载，或者要利用具体类型时用它。
- 每个图层有自己的缓存字节上限，默认 128 MiB，用 `maxBytes` 调整。总内存还包含正在使用的渲染资源和下载。
- 瓦片加载失败转给 `onError`。懒加载入口还会转发异步加载和挂载的失败，没有 `onError` 时写到 `console.error`。同步入口的挂载失败直接抛给调用方。卸载函数可重复调用。挂载之前就卸载，晚到的加载不会再挂上。
- `mountMapLibre`、`mountCesium`、`mountOpenGlobus`、`mountITowns`、`mountThreeGlobe`、`mountProcedural` 都在被调用时才加载各自的引擎。只用一个后端时按子路径导入，不要经由汇总入口。

对等依赖声明为可选，宿主按需安装。宿主缺少某个引擎时，调用对应挂载函数会在动态导入处拒绝，页面要准备回退。能导入入口并通过类型检查，不等于该引擎的集成已经能用。`tests/browser/package.spec.ts` 检查无引擎的宿主能构建并通过类型检查，`tests/unit/tiles-028-lifecycle.spec.ts` 检查挂载与卸载。MapLibre、Cesium 和 OpenGlobus 没有在本页对应的测试里跑过真实渲染。详情见[3D Tiles 挂载与缓存预算](../tiles-028.md)和[集成契约](../integration-contract.md)。

## 检查 GPU 开销

在仓库根目录运行 `rtk bun tools/perf/gpu.ts --chrome`。先看输出的 `device`，确认 Chrome 实际使用的显卡。省略 `--chrome` 使用 Playwright 的 Chromium。软件渲染会降低分辨率和批量大小，只在设备、浏览器、分辨率和批量大小相同时比较耗时。

基准分别绘制纯色球体、地形、四层叠加、地形加四层叠加。每组预热 4 批，取 13 批的中位数。每批末尾读回一个像素，`medianMs` 包含 CPU 提交与同步成本。图像摘要取自最后一帧。四叉树的 `lodCpuMs` 单独计量网格选择与创建，未包含绘制；计时为零表示低于时钟精度。

四叉树复用相同相机、视口高度和细节参数的选择结果。地形笔刷把相邻的 16×16 修改块合并成矩形上传，间隔区域保持原样。透明度为零的叠加层不会准备纹理，重新显示时可能需要再次上传。标量色带使用 256 个色值，分类图仍支持 0 到 4095 的编号。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="three"></a>

### `@dajiaohuang/orbcraft/three`

用 `createEclipseField` 和 `PlanetObject.setEclipse` 给观测球面添加其他天体投下的本影和半影。用 `eclipseVisibility` 读取指定点的太阳可见比例。位置以受光体为原点，详见[天体遮光](../eclipse.md)。

组合使用行星、恒星和大气的 Three 场景。宿主提供兼容的 three 并管理渲染循环。next 起增加表面点投影 `createSurfaceProjector` 与 `projectSurfacePoint`。

`createAtmosphere(color?: string, thickness?: number): THREE.Mesh`

<!-- exports:start -->

<details><summary>展开 58 个导出名称</summary>

**运行时**

`EARTH_ATMOSPHERE`、`EARTH_ATMOSPHERE_FULL`、`GLINT_WIND_MS`、`POINT_LIGHT_CAPACITY`、`PlanetObject`、`SHOULDER_TONE_MAPPING`、`ThreeCanvas`、`addPointFlux`、`addPointIrradiance`、`applyCamera`

`atmosphereTable`、`atmosphereTableAsync`、`atmosphereTableReady`、`atmosphereTableTiming`、`coxMunkAlpha`、`createAtmosphere`、`createEclipseField`、`createLocalModel`、`createPlanetRings`、`createPointLights`

`createStellarObject`、`createSurfaceProjector`、`eclipseVisibility`、`equilibriumElongation`、`positionLonLat`、`projectSurfacePoint`、`prolateTide`、`setMaterialToneMapping`、`shoulderToneMap`、`shoulderToneMappingGLSL`

`tidalFrame`、`unitPosition`、`useShoulderToneMapping`

**仅类型**

`AtmosphereScattering`、`CloudLayer`、`DistantSun`、`EclipseBody`、`EclipseField`、`LocalModelRecipe`、`MaterialToneMapping`、`NightEmission`、`OceanSurface`、`PointLightField`

`PointLightOptions`、`PointLightSource`、`RingProfile`、`ShoulderToneMapping`、`StellarObjectRecipe`、`SurfaceImageSource`、`SurfaceOcclusion`、`SurfacePointOptions`、`SurfaceProjector`、`SurfaceProjectorOptions`

`SurfaceScreenPoint`、`SurfaceTerrainStyle`、`SurfaceViewport`、`ThreeCanvasProps`、`TidalFigure`

</details>

<!-- exports:end -->

<a id="three-planet"></a>

### `@dajiaohuang/orbcraft/three/planet`

用 `createEclipseField` 和 `PlanetObject.setEclipse` 给观测球面添加其他天体投下的本影和半影。用 `eclipseVisibility` 读取指定点的太阳可见比例。位置以受光体为原点，详见[天体遮光](../eclipse.md)。

将球面经纬度转换为单位向量，控制行星对象与相机。场景比例由宿主指定。传给 `setReferenceAxes` 的三个半轴依次朝向本初子午线赤道、东经 90° 赤道和北极。`setCloudImage` 与 `setSurfaceImage` 可分别加载和清除。

在 `setPhotometry('solar')` 下，`setAtmosphere(EARTH_ATMOSPHERE)` 加上 Rayleigh 与 Mie 单次散射：球外侧的边缘天光、地面的空气透视和晨昏线处变红的阳光。参数用国际单位，随 `planet.radiusM` 缩放，传 `null` 移除。`setWaterMask(mask, windMs?)` 用与整球影像同尺寸的水面掩膜给开阔水面加上太阳耀斑，宽度按 Cox–Munk 坡度统计取值。材质和行星环会跟随渲染器的 `toneMapping` 与 `toneMappingExposure`。模型、出处和实测见[星球画面真实感](../render-realism-0280.md)。

`unitPosition([lon, lat]: LonLat): THREE.Vector3`

<!-- exports:start -->

<details><summary>展开 51 个导出名称</summary>

**运行时**

`EARTH_ATMOSPHERE`、`EARTH_ATMOSPHERE_FULL`、`GLINT_WIND_MS`、`POINT_LIGHT_CAPACITY`、`PlanetObject`、`SHOULDER_TONE_MAPPING`、`addPointFlux`、`addPointIrradiance`、`applyCamera`、`atmosphereTable`

`atmosphereTableAsync`、`atmosphereTableReady`、`atmosphereTableTiming`、`coxMunkAlpha`、`createEclipseField`、`createPlanetRings`、`createPointLights`、`createSurfaceProjector`、`eclipseVisibility`、`equilibriumElongation`

`positionLonLat`、`projectSurfacePoint`、`prolateTide`、`setMaterialToneMapping`、`shoulderToneMap`、`shoulderToneMappingGLSL`、`tidalFrame`、`unitPosition`、`useShoulderToneMapping`

**仅类型**

`AtmosphereScattering`、`CloudLayer`、`DistantSun`、`EclipseBody`、`EclipseField`、`MaterialToneMapping`、`NightEmission`、`OceanSurface`、`PointLightField`、`PointLightOptions`

`PointLightSource`、`RingProfile`、`ShoulderToneMapping`、`SurfaceImageSource`、`SurfaceOcclusion`、`SurfacePointOptions`、`SurfaceProjector`、`SurfaceProjectorOptions`、`SurfaceScreenPoint`、`SurfaceTerrainStyle`

`SurfaceViewport`、`TidalFigure`

</details>

<!-- exports:end -->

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

`createLocalModel`

**仅类型**

`LocalModelRecipe`

<a id="three-atmosphere"></a>

### `@dajiaohuang/orbcraft/three/atmosphere`

创建带颜色和厚度的大气外壳。透明叠加顺序和资源释放由场景管理。这个外壳是示意效果，不随太阳方向变化，夜面也会发亮。需要物理散射时改用 `PlanetObject.setAtmosphere`，它内部用 `createScatteringShell` 生成与地表共用参数的散射外壳。

`createAtmosphere(color?: string, thickness?: number): THREE.Mesh`

**运行时**

`createAtmosphere`、`createScatteringShell`

<a id="three-react"></a>

### `@dajiaohuang/orbcraft/three/react`

将 Three 画布接入 React 树，协调挂载、窗口尺寸和卸载。需要 React 与 Three。

**运行时**

`ThreeCanvas`

**仅类型**

`ThreeCanvasProps`

<a id="integrations"></a>

### `@dajiaohuang/orbcraft/integrations`

汇总外部引擎桥接。先列出宿主必须具备的相机、矢量及瓦片能力。next 起 `tiles3DModule` 在挂载时才加载渲染器，类型不再引用 `three`。

`mountMapLibre(container: HTMLElement, camera: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountCesium`、`mountITowns`、`mountMapLibre`、`mountOpenGlobus`、`mountProcedural`、`mountThreeGlobe`、`tiles3DModule`

**仅类型**

`ExternalBackend`、`TilesContext`、`TilesOptions`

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

旧入口现使用内置 Canvas 2D 表面。可见矢量需由宿主叠加。

`mountProcedural(container: HTMLElement, _planet: Planet, view: Camera, seed?: number, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountProcedural`

<a id="integrations-procedural-native"></a>

### `@dajiaohuang/orbcraft/integrations/procedural-native`

`mountNativeProcedural(container, planet, view, seed?, quality?)` 生成带种子的地形、坡面光照和静态大气。相同种子可以复现地貌。球体轮廓不随地势改变。需要外部材质编辑与烘焙时使用 `./procedural`。

**运行时**

`mountNativeProcedural`

<a id="integrations-three-globe-orbcraft"></a>

### `@dajiaohuang/orbcraft/integrations/three-globe-orbcraft`

`mountOrbcraftGlobe(container, view, quality?)` 绘制点、线和多边形。已有 Three.js 场景可自行创建球体并更新图层。调用方负责释放自行创建的球体。旧引擎的动画、过渡和纹理样式不会自动迁移。

**运行时**

`createOrbcraftGlobe`、`mountOrbcraftGlobe`、`setOrbcraftGlobeVectors`

<a id="integrations-three-globe"></a>

### `@dajiaohuang/orbcraft/integrations/three-globe`

兼容旧入口，内部调用 Orbcraft 的 PlanetObject，只需安装 Three.js。页面隐藏和卸载时检查动画循环与 WebGL 资源。

`mountThreeGlobe(container: HTMLElement, view: Camera, quality?: QualityOptions): Promise<ExternalBackend>`

**运行时**

`mountThreeGlobe`

<a id="integrations-tiles"></a>

### `@dajiaohuang/orbcraft/integrations/tiles`

将 3D Tiles 数据接到已有 Three 场景。配置误差目标与内存上限。这个入口同步挂载，类型依赖 `three`。

`tiles3DModule(url: string, options?: TilesOptions): OrbModule<TilesContext>`

**运行时**

`tiles3DModule`

**仅类型**

`TilesContext`、`TilesOptions`

## 专题与历史资料

- [表面投影与海面晕渲（next）](../planet-028-surface.md)
- [3D Tiles 挂载与缓存预算（next）](../tiles-028.md)
- [如何评估外部渲染方案](../research.md)
