# 视口、矢量绘制与标注

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

把绘制和拾取放在同一帧里。这里直接使用屏幕点来隔离相机因素。接入地图后，将 `project` 换成当前相机的可见点投影。

```ts
import { createPointCloud } from '@dajiaohuang/orbcraft/overlays/cloud'

const cloud = createPointCloud<{ id: string, x: number, y: number }>()
const items = [{ id: 'A', x: 20, y: 10 }, { id: 'B', x: 200, y: 10 }]
cloud.update(items, { width: 100, height: 80, project: p => [p.x, p.y] })
console.log(cloud.visibleCount, cloud.pick([21, 10], 3)?.item.id)
```

只有 A 可见，命中距离为 1。`screen` 的两个连续元素对应一个源点，隐藏点写入 NaN。下一次更新会复用缓冲区，跨帧保存请复制。等距重叠时后面的点优先。同色不透明圆点用 `fill`，透明或分组样式用 `paint` 保持顺序。

区域文字用 `painter.labelAnchors(id, regionLabelAnchors)`。在多个帧之间保持画笔和生成器引用稳定，换算法时提供新函数。将面板矩形一起送入避让，防止标签压住控件。

## 用真实投影摆放点云

把经纬度换成屏幕点时，用 `visiblePointProjector`。它与矢量绘制共用同一条裁剪流，投影背面或被裁掉的点返回 `null`，点云会把它当作隐藏。

```ts
import {createProjection, visiblePointProjector} from '@dajiaohuang/orbcraft'
import {createPointCloud} from '@dajiaohuang/orbcraft/overlays/cloud'

const viewport = {width: 400, height: 300}
const projection = createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 1}, viewport)
const project = visiblePointProjector(projection)

const sites = [{id: 'near', position: [10, 5]}, {id: 'far', position: [170, 5]}] as const
const cloud = createPointCloud<typeof sites[number]>()
cloud.update(sites, {...viewport, project: site => project([site.position[0], site.position[1]])})
console.log(cloud.visibleCount, cloud.items[cloud.visible[0]].id)
```

只有 `near` 在正面，结果为 `1 near`。相机或投影变化后要重新 `update`，不要沿用旧投影算出的 `screen`。`order` 给出绘制顺序，必须是不重复的合法下标，可以只含一部分点。写错时在改动缓冲区和调用 `paint` 之前抛出 `RangeError`，上一帧的结果保持不变（next）。

## 悬停和框选用索引（next）

目录有几万个点时，每次悬停都线性扫描会拖慢主线程。同一帧要查询很多次时，用 `createCloudIndex` 把当前帧建成网格索引。

```ts
import {createCloudIndex} from '@dajiaohuang/orbcraft/overlays/cloud'

const index = createCloudIndex(cloud)
const [x, y] = [cloud.screen[0], cloud.screen[1]]
console.log(index.size, index.pick([x + 2, y], 6)?.item.id, index.select(x - 5, y - 5, x + 5, y + 5))
```

接上一节的例子，结果为 `1 near [ 0 ]`。`pick` 返回容差内最近的点，距离相同时源下标大的优先，与 `cloud.pick` 一致。`select` 返回闭合矩形内的源下标，按源顺序排列。索引复制了坐标和下标，条目对象仍按引用保留，所以相机、数据或可见性变化后必须重建。只查询一次时直接用 `cloud.pick`，省去建索引的成本。`cell` 是网格边长，默认 16 个 CSS 像素，必须大于 0。

在 5 万个合成点和 256 次查询的测量里，建索引约相当于十次线性查询，所以只在同一帧反复查询时才划算。这是一份合成数据的结果，不代表真实目录、浏览器帧时间或其他设备。见[点云索引测量](../cloud-028-index.md)。

聚合函数 `cloudClusters`、`clusterMapPoints` 和 `groupMapPoints` 在 next 中遇到非有限的 `cellSize` 或坐标时不再聚合，点原样保留。`pickMapPoint` 的半径为负或 NaN 时不命中任何点。

## 流式读取点目录（next）

点目录文件分层存放。`pointCatalogStream` 逐层产出结果，已读过的字节不会再被拼接。

```ts
import {pointCatalogStream} from '@dajiaohuang/orbcraft/overlays/cloud'

const response = await fetch('/content/stars.bin', {signal})
if (!response.ok) throw new Error(`Catalogue HTTP ${response.status}`)
for await (const level of pointCatalogStream(response, {signal})) {
  draw(level)
}
```

每个 `level` 带有层号 `levelIndex`、总层数 `levelCount`、点数 `pointCount` 和维度 `dimensions`。浮点视图引用本层自己的字节，需要保留的层要自己保存。跳出循环会取消读取并释放流。流被截断时在需要缺失字节处拒绝。`encodePointCatalog` 增加了 `precision: 'fixed32'` 与 `scale`，写出定点坐标。更多格式细节和一份站点目录的测量见[点目录流式读取](../catalog-028-stream.md)。

## 区域名称按区域回退到点（next）

`addAreaLabels` 的 `anchors` 回调现在可以返回 `undefined` 或 `null`。这时该区域不看几何，直接用它的 `point`。没有 `point` 就不产生请求。返回空数组仍表示有锚点列表但没有候选，区域会被丢弃。

```ts
import {addAreaLabels, areaLabelAnchors, createMapLabels} from '@dajiaohuang/orbcraft/labels'

const labels = createMapLabels()
addAreaLabels(labels, areas, project, {
  measure: text => [text.length * 6 + 4, 14],
  anchors: area => area.id === 'archipelago' || !area.geometry ? undefined : areaLabelAnchors(area.geometry),
})
```

群岛这类几何很碎的区域改用手工放置的点，其余区域仍按几何求锚点。`project` 可以是 d3 投影，也可以是任何把位置换成屏幕点的函数。`areaLabelAnchors` 对同一几何对象和选项对象只算一次。输入的几何不会被修改。画面不画区域底图时，名称仍由 `labels` 一起避让，见[区域标注锚点](../area-028-anchors.md)。

## 下钻时保持层级（next）

地图连续缩放而页面只显示几个层级时，用 `zoomLevels` 的追踪器。下钻到某个子区域，拟合后的缩放可能低于该层级的阈值，这时用 `hold` 保住层级。

```ts
import {zoomLevels} from '@dajiaohuang/orbcraft/view'

const tracker = zoomLevels({thresholds: [3, 6]}).tracker(1)

async function drillInto(level: number, bounds: [number, number, number, number]) {
  tracker.hold(level)
  await controller.fit(bounds)
  tracker.settle(controller.camera.zoom)
}

function onFrame(zoom: number) {
  tracker.update(zoom)
  if (tracker.held === undefined) clearFocus()
}
```

示例里的 `controller` 来自 `createCameraController` 或 `useCameraView`，`clearFocus` 是页面自己的清除函数。`hold` 之后 `tracker.level` 取缩放给出的层级和保持层级中较高者。拟合动画途中还没有锚点，任何缩放值都不会放开保持，等 `settle` 写入锚点后才生效。拟合完成或被打断时都要调用 `settle`。缩放给出更高的层级，或缩放低于锚点 `releaseBelow`（默认 0.5 级）以下时，`update` 自动放开，页面读 `held` 就知道要清除焦点。已知拟合缩放时可以一次写成 `hold(level, {zoom, releaseBelow})`，不需要 `settle`。`set(level)` 和 `unhold()` 手动放开，`hold(0)` 什么也不保持。

跟旧写法比，不再需要页面自己维护 `drilled` 状态。与 0.26 的追踪器相比，从未调用 `hold` 的追踪器行为不变。`LevelHoldOptions` 现在从 `./view` 和 `./view/interact` 导出。详细的边界规则和迁移对照见[层级保持](../zoom-028-floor.md)。

## 画布矢量按视口裁剪（next）

`drawVectors` 与 `paintMapGeometry` 的 `view` 选项接收 `viewGeometry`，在绘制和命中之前去掉屏外线段。React 里用 `PlanetCanvas` 的 `vectorView`，见[React 与图谱](ui.md#planet-vector-view)。

## 把点击位置换成球面经纬度（next）

`./view/navigation` 支持正射、等积地球和墨卡托。视口和指针统一用 CSS 像素。先用视口中心核对相机，再把指针相对画布左上角的坐标传给 `unprojectPoint`。

```ts
import {screenPoint, unprojectPoint, type GlobeNavigationView} from '@dajiaohuang/orbcraft/view/navigation'

const view: GlobeNavigationView = {
  width: 800, height: 600, longitude: 120, latitude: 30, zoom: 2, projection: 'orthographic',
}
const p = screenPoint(view, 120, 30)
if (p.visible) console.log(p.x, p.y, unprojectPoint(view, p.x, p.y))
```

结果约为 `400 300 [120, 30]`，球外点返回 `null`。批量采样用 `createGlobeInverse(view)`，相机移动后先 `setView(view)`，再读 `raster` 生成的有效掩膜，跳过掩膜为 0 的格子。

交互时让 `createGlobeNavigation(element, hooks)` 的 `view()` 返回同一个可写对象，在 `changed()` 中重绘，每帧执行 `step(dt)`，时间用秒。切换工具可用 `cancel()` 放弃未发出的笔画，外部替换相机前用 `stop()` 停下惯性与飞行，卸载时调用 `dispose()`。见[拖动、双指缩放与锚点](../globe-navigation.md)。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="view"></a>

### `@dajiaohuang/orbcraft/view`

管理视口尺寸、DPR 和按需绘制。用 fitCamera 定位范围，用 createDrawMarker 记录首次完整帧。

`mapPath(frame: Pick<MapViewFrame, "projection">, context?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): MapPath`

<details><summary>展开 78 个导出名称</summary>

**运行时**

`afterFirstPaint`、`anchorMapElement`、`applyMapOverlay`、`cameraFromQuery`、`createCameraUrl`、`createDrawMarker`、`createMapCameraUrl`、`createPlaneProjection`、`createPresentedPlaneProjection`、`createViewportContext`

`fitCamera`、`fitPlaneCamera`、`fitPlaneZoom`、`formatCamera`、`invertPlanePoint`、`inViewExtent`、`longitudeInExtent`、`mapCameraFromQuery`、`mapLabelBoxes`、`mapPath`

`mountMapView`、`mountViewport`、`normalizePlaneCamera`、`observeContextLoss`、`panPlaneCamera`、`parseCamera`、`placeMapLabels`、`placeMapOverlay`、`planeCameras`、`planePixelsPerUnit`

`planePresentations`、`planeScaleBar`、`preloadKernels`、`prepareMapCanvas`、`presentedPlaneCameras`、`resizeViewportCanvas`、`runAfterFirstPaint`、`stateCameras`、`stateGestures`、`UNBOUNDED_PLANE`

`viewExtent`、`withCameraQuery`、`withMapCameraQuery`、`zoomLevels`、`zoomPlaneCamera`

**仅类型**

`AfterPaintOptions`、`CameraModel`、`CameraQueryOptions`、`CameraUrl`、`CameraUrlOptions`、`KernelPreloader`、`LevelHoldOptions`、`LevelTracker`、`MapCameraLink`、`MapCameraUrl`

`MapCameraUrlOptions`、`MapKeepOut`、`MapLabel`、`MapLabelOptions`、`MapPath`、`MapViewFrame`、`MapViewOptions`、`MapViewState`、`OverlayOptions`、`OverlayPlacement`

`PlaneCameraFrame`、`PlanePresentation`、`PlaneProjectionOptions`、`PlaneScaleBar`、`PreloadKernelsOptions`、`StateGestureState`、`ViewExtent`、`ViewExtentOptions`、`ViewExtentProjection`、`ViewportFrame`

`ViewportOptions`、`ZoomLevels`、`ZoomLevelsOptions`

</details>

<a id="view-interact"></a>

### `@dajiaohuang/orbcraft/view/interact`

组合相机模型、输入手势和拾取。平面相机和球面相机各自维护缩放边界。

`cameraViewGestures(options: Pick<CameraViewOptions, "gestures" | "onPick" | "onHover" | "pick">): readonly Gesture[]`

<details><summary>展开 75 个导出名称</summary>

**运行时**

`attachGestures`、`attachPanZoomGestures`、`attachZoomGestures`、`cameraFromQuery`、`cameraViewGestures`、`createCameraController`、`createCameraUrl`、`createMapCameraUrl`、`createPresentedPlaneProjection`、`defaultGestures`

`doubleTapZoom`、`dragPan`、`elementZoomController`、`formatCamera`、`interpolateCamera`、`isTapPick`、`keyboardNav`、`mapCameraFromQuery`、`mapCameras`、`mountCameraView`

`parseCamera`、`pinchZoom`、`planeCameras`、`planePresentations`、`polarCameras`、`polarProjection`、`presentedPlaneCameras`、`projectionCameras`、`rotateGesture`、`rotatingCameras`

`stateCameras`、`stateGestures`、`tapPick`、`wheelZoom`、`withCameraQuery`、`withMapCameraQuery`、`zoomLevels`

**仅类型**

`AttachGesturesOptions`、`CameraChangeSource`、`CameraController`、`CameraControllerOptions`、`CameraModel`、`CameraQueryOptions`、`CameraTransition`、`CameraUrl`、`CameraUrlOptions`、`CameraViewFrame`

`CameraViewOptions`、`DoubleTapOptions`、`ElementZoomOptions`、`FrameScheduler`、`Gesture`、`GestureContext`、`InertiaOptions`、`KeyboardOptions`、`LevelHoldOptions`、`LevelTracker`

`MapCameraLink`、`MapCameraOptions`、`MapCameraUrl`、`MapCameraUrlOptions`、`PickGestureOptions`、`PlaneCameraFrame`、`PlanePresentation`、`PlaneProjectionOptions`、`PolarCamerasOptions`、`ProjectionCameraModel`

`ProjectionCamerasOptions`、`RotateGestureOptions`、`StateGestureState`、`ViewInsets`、`WheelZoomOptions`、`ZoomInertiaOptions`、`ZoomLevels`、`ZoomLevelsOptions`

</details>

0.35 起，相机模型可以直接设定 d3 的重采样精度，不必再包一层 `project`。`mapCameras(kind, {precision})` 对它做出的每个投影设精度（像素；`createProjection` 默认 0.5，0 为不重采样）。`precision` 也可以是以投影 id 为参数的函数，同一个选项对象可以用于多张地图：`mapCameras(kind, {precision: id => id === 'orthographic' ? 0.3 : 0.7})`。投影仍被记为内置视图（`builtInViewCamera` 不比较精度），栅格绘制仍走逐行逆投影。`rotatingCameras` 在其上转向时精度不变。平面相机 `planeCameras(frame, {precision})` 收下这个选项但不使用：平面不画曲线，d3 的恒等投影也没有 `precision`。

`projectionCameras(make, {precision, fitMargin})`：`precision` 设在 `make` 做出的投影之后，覆盖 `make` 自己设的值。`fitMargin` 把 `make` 返回的投影按整个球面（`fitExtent` 到 `{type: 'Sphere'}`）适配到视口，四边各留 `fitMargin` 像素，每个视口尺寸只量一次，作为缩放 0 的取景；`make` 只需给出旋转、裁剪角等，不必自己量适配（solar-clean 原先逐视口缓存缩放和平移）。

半球的极地视图是预设：`polarProjection('north' | 'south', id = 'stereographic')` 返回转到极点并裁成半球的投影（`rotate([0, ∓90, 0]).clipAngle(90)`，要求该投影已注册），`polarCameras(pole, {projection, margin, precision, pan})` 是配好 `fitMargin` 和 `pan: 'translate'` 的相机模型，`fitted(viewport)` 给出整个圆盘的相机。

```ts
import {mapCameras, polarCameras} from '@dajiaohuang/orbcraft/view/interact'
import {withPrecision} from '@dajiaohuang/orbcraft'

const model = mapCameras('equal-earth', {precision: 0.7})
const north = polarCameras('north', {margin: 6, precision: 0.3})

// 单次绘制临时改精度，出错也会恢复；平面相机的投影没有精度，照原样交给 draw。
withPrecision(projection, 2, () => drawRegions(ctx, projection, regions))
```

根入口的 `withPrecision(projection, precision, draw)` 在 `draw` 运行期间把投影设为该精度，之后恢复原值（`draw` 抛错时也恢复，可嵌套），返回 `draw` 的值。它取代 homo 在 `AtlasMap` 里每次手写的 `try … finally`。投影在 `draw` 期间被就地修改，期间不要把它用于别的绘制；`draw` 返回 Promise 时，精度在其完成前已恢复。

<a id="view-navigation"></a>

### `@dajiaohuang/orbcraft/view/navigation`

指针导航与逆投影共用一台相机。`tool()` 返回 `pan` 时左键拖动视图，返回 `auto` 时识别笔画并通过 `cast` 交给[行星力与叠加层](dynamics.md#simulation-forces)。

`createGlobeNavigation<V extends GlobeNavigationView>(element: HTMLElement, hooks: GlobeNavigationHooks<V>): GlobeNavigation`

<details><summary>展开 24 个导出名称</summary>

**运行时**

`anchorCamera`、`createGlobeInverse`、`createGlobeNavigation`、`globeLatitudeLimit`、`globeScale`、`POLE_LIMIT`、`projectionFor`、`screenPoint`、`unprojectPoint`、`ZOOM_MAX`

`ZOOM_MIN`

**仅类型**

`ForceGestureEvent`、`GlobeInverse`、`GlobeInverseProjection`、`GlobeInverseRegion`、`GlobeInverseSink`、`GlobeInverseView`、`GlobeNavigation`、`GlobeNavigationGeometry`、`GlobeNavigationHooks`、`GlobeNavigationProjection`

`GlobeNavigationTool`、`GlobeNavigationView`、`PlanetForceKind`

</details>

<a id="canvas"></a>

### `@dajiaohuang/orbcraft/canvas`

在 Canvas 上绘制矢量并缓存路径。数据或投影发生变化时同步更新命中数据。next 起 `drawVectors` 的末位参数 `DrawVectorsOptions` 接受 `view`。

`pickVector(context: CanvasRenderingContext2D, hits: readonly VectorHit[], [x, y]: Pixel): VectorHit | null`

**运行时**

`DEFAULT_CANVAS_STYLE`、`drawVectors`、`MapGeometryPathCache`、`paintMapGeometry`、`pickVector`

**仅类型**

`CanvasStyle`、`DrawVectorsOptions`、`MapShape`、`PaintMapGeometryOptions`、`VectorHit`

<a id="overlays"></a>

### `@dajiaohuang/orbcraft/overlays`

绘制点、气泡、分区和共享边。连续帧复用区域画笔，静态底图与选中描边分开刷新。

`createRegionPainter` 的 `detail` 给容差时，画笔在第一次用到时为细节层级排序。0.38 起排序用区域内核显著度的 TypeScript 版本（`content/significance`），数值与内核逐位相同，层级和首帧也相同，画笔因此不再带入区域 WASM（gzip 13.4 kB）。`createRegionPainter` 首屏 gzip 从 41.7 kB 降到 27.3 kB。构建时用 `rankRegionTopology` 算好的 `detail` 照旧可用。

`projectMapPoints<T extends { position: LonLat; }>(projection: GeoProjection, points: readonly T[]): (T & { x: number; y: number; })[]`

裁剪检查：没有被裁剪的视图画出来一样，只是更慢，生产构建也不提示。`cullingCases({projections, cameras, viewports, margins?, precisions?})` 按选择器给出的投影、相机和视口生成用例，`margins` 加上手势位图越出画布的边距，`precisions` 加上其他 d3 精度。`auditCulling(cases)` 对每个用例调用 `cullingState`，返回 `ok`、逐行结果和失败说明。用例也可以手写，例如平面框架期望 `'plane'`，每次调用都重新包一层 `stream` 的投影期望 `'off'` 和 `'own-stream'`。站点可以在测试里调用，也可以作为 `site.config.mjs` 的 `checks` 一项。

```ts
import { auditCulling, cullingCases } from '@dajiaohuang/orbcraft/overlays'

const audit = auditCulling(cullingCases({
  projections: ['equal-earth', 'orthographic'],
  cameras: [{ longitude: 30, latitude: 15, zoom: 1.5 }],
  viewports: [{ width: 390, height: 844 }],
  margins: [0.2],
}))
if (!audit.ok) throw Error(audit.problems.join('\n'))
```

<!-- exports:start -->

<details><summary>展开 152 个导出名称</summary>

**运行时**

`DEFAULT_MAP_THEME`、`SHAKE_LOG_SCALE`、`THEME_PRESETS`、`anchorMapElement`、`applyMapOverlay`、`areaPicker`、`auditCulling`、`auditRegionCoverage`、`borderClasses`、`borderKinds`

`canvasStyleOf`、`checkLogFieldScale`、`clusterMapPoints`、`conicConformalFrame`、`conicEqualAreaFrame`、`conicEquidistantFrame`、`createRegionPainter`、`createViewRaster`、`cullingCases`、`cullingState`

`currentColorScheme`、`domPicker`、`drawDispersals`、`drawFootprints`、`drawMapPoints`、`drawPlaneRegions`、`drawPointBubbles`、`drawRegions`、`drawScaleBar`、`featurePaths`

`groupMapPoints`、`hitPath`、`insideRings`、`labelStyle`、`linePicker`、`logFieldGLSL`、`logFieldScale`、`logFieldTicks`、`logFieldValue`、`mapCssVariables`

`mapLabelBoxes`、`mapPicker`、`mapThemes`、`mergeTheme`、`pathPicker`、`pickAll`、`pickArea`、`pickFirst`、`pickLine`、`pickMapPath`

`pickMapPoint`、`pickNearest`、`pickPoint`、`pickRegion`、`pickScreenPoint`、`placeMapLabels`、`placeMapOverlay`、`planeFrameProjection`、`planeGeometry`、`pointFill`

`pointInView`、`pointPicker`、`pointStyleOf`、`polarKey`、`projectMapPoints`、`regionColors`、`regionFill`、`regionPicker`、`routeDash`、`routeOpacity`

`scaleBarText`、`screenLines`、`screenShape`、`setViewIdle`、`shade`、`shapePicker`、`sliceIdle`、`themeCssVariables`、`themeFor`、`themeFromCss`

`themeToCss`、`transverseMercatorFrame`、`viewGeometry`、`warmFeaturePaths`、`warmPlaneRegionPaths`、`warmRegionPaths`、`watchColorScheme`、`woundForSphere`

**仅类型**

`ColorScheme`、`CssReader`、`CullingAudit`、`CullingAuditRow`、`CullingCase`、`CullingMatrix`、`CullingMode`、`CullingReason`、`CullingState`、`CullingStateOptions`

`DispersalStyle`、`DomPickerOptions`、`FeaturePathOptions`、`GeometryView`、`IdleDeadline`、`IdleScheduler`、`LabelTheme`、`LineTheme`、`LogFieldScale`、`MapKeepOut`

`MapLabel`、`MapLabelOptions`、`MapPointGroup`、`MapTheme`、`MapThemeOverride`、`MapThemeSlice`、`OverlayOptions`、`OverlayPlacement`、`PathHit`、`PickHit`

`PickKind`、`PickedItem`、`Picker`、`PolarMode`、`PolarRings`、`RegionBorderClasses`、`RegionBorderGroup`、`RegionBorderStyle`、`RegionColors`、`RegionCoverage`

`RegionCoverageIssue`、`RegionCoverageOptions`、`RegionLabelRequest`、`RegionOutlineStyle`、`RegionPaintResult`、`RegionPaintStyle`、`RegionPainter`、`RegionPainterOptions`、`RegionStyle`、`ScaleBarDrawOptions`

`ScreenArea`、`ScreenLine`、`ScreenPoint`、`ScreenShape`、`ShapePickerOptions`、`ThemePreset`、`ViewGeometryOptions`、`ViewRaster`、`ViewRasterOptions`、`ViewRasterPrepare`

`ViewRasterState`、`Viewable`、`WarmFeatureOptions`、`WarmRegionOptions`

</details>

<!-- exports:end -->

<a id="overlays-pick"></a>

### `@dajiaohuang/orbcraft/overlays/pick`

按优先级组合点、线、路径和区域命中。容差与屏幕坐标使用同一单位。

`pickPoint<T extends ScreenPoint>(points: readonly T[], [x, y]: Pixel, tolerance?: number): PickHit<T> | null`

<details><summary>展开 29 个导出名称</summary>

**运行时**

`areaPicker`、`domPicker`、`hitPath`、`insideRings`、`linePicker`、`mapPicker`、`pathPicker`、`pickAll`、`pickArea`、`pickFirst`

`pickLine`、`pickNearest`、`pickPoint`、`pointPicker`、`regionPicker`、`screenLines`、`screenShape`、`shapePicker`

**仅类型**

`DomPickerOptions`、`PathHit`、`PickedItem`、`Picker`、`PickHit`、`PickKind`、`ScreenArea`、`ScreenLine`、`ScreenPoint`、`ScreenShape`

`ShapePickerOptions`

</details>

<a id="overlays-cloud"></a>

### `@dajiaohuang/orbcraft/overlays/cloud`

将点目录投影到可复用缓冲区，裁掉视口外点并从可见中心拾取。适合星图和观测点。next 起增加 `createCloudIndex` 与 `pointCatalogStream`。

<details><summary>展开 18 个导出名称</summary>

**运行时**

`cloudClusters`、`createCloudIndex`、`createPointCloud`、`decodePointCatalog`、`encodePointCatalog`、`fillCloudClasses`、`pointCatalogLevels`、`pointCatalogStream`

**仅类型**

`CloudCluster`、`CloudFillClasses`、`CloudFrame`、`CloudIndex`、`PointCatalog`、`PointCatalogEncodeOptions`、`PointCatalogLevel`、`PointCatalogStreamLevel`、`PointCatalogStreamOptions`、`PointCloudView`

</details>

<a id="labels"></a>

### `@dajiaohuang/orbcraft/labels`

将点、区域和经纬网的候选位置送入同一轮避让。移动中复用布局，静止后恢复完整排布。

`layoutLabels<T>(requests: readonly LabelRequest<T>[], options?: LabelLayoutOptions<T>): PlacedLabel<T>[]`

不传 `markers` 和 `cost` 时，0.35 起只对按代价依次尝试的候选检查是否在画布内，`withFallbacks` 的变体轮到时才生成。放置结果不变。传入其中任一项时，每个候选仍按原顺序先检查、再调用回调。

<details><summary>展开 112 个导出名称</summary>

**运行时**

`addAreaLabels`、`addCurvedLineLabels`、`areaLabelAnchors`、`createDiscIndex`、`createLabelLayoutCache`、`createMapLabels`、`curvedLabelCandidates`、`curvedLineLabelCandidates`、`drawCurvedLabel`、`drawGlyphs`

`drawMapLabel`、`estimateTextWidth`、`glyphAdvances`、`graticuleLabelRequests`、`graticuleProjectionCache`、`graticuleRuns`、`gridLabelIndex`、`labelLineRuns`、`labelMarkers`、`labelProjector`

`labelVariant`、`layoutLabels`、`lineLabelCandidates`、`listLabelIndex`、`MAP_LABEL_HEIGHT`、`MAP_LABEL_LAYOUT`、`mapLabelCandidates`、`mapLabelKey`、`nudgeOffsets`、`offsetLabelCandidates`

`piecePole`、`placedLabelBoxes`、`POINT_LABEL_POSITIONS`、`pointLabelCandidates`、`POINTS_FIRST`、`regionAnchorRadius`、`regionLabelAnchors`、`regionLabelCandidates`、`REGIONS_FIRST`、`shrinkOrShift`

`smoothRun`、`svgCurvedLabel`、`svgLabel`、`svgLabelPaint`、`visibleRegionLabelCandidates`、`visibleRegionPieces`、`withFallbacks`

**仅类型**

`AreaLabelItem`、`AreaLabelOptions`、`AreaLabelSource`、`CurvedLabelCandidates`、`CurvedLabelLine`、`CurvedLabelOptions`、`CurvedLabelStyle`、`CurvedLineLabelOptions`、`CurvedNameItem`、`CurvedNameOptions`

`CurvedNameSource`、`DiscIndex`、`DrawGlyphsOptions`、`GraticuleEdge`、`GraticuleLabelData`、`GraticuleProjectionCache`、`GraticuleRequestOptions`、`GraticuleRimMode`、`HandedRegionLabel`、`LabelAnchorSource`

`LabelBox`、`LabelCandidates`、`LabelCost`、`LabelFallbackOptions`、`LabelIndex`、`LabelIndexFactory`、`LabelInteraction`、`LabelLayoutCache`、`LabelLayoutCacheCall`、`LabelLayoutCacheOptions`

`LabelLayoutCacheStats`、`LabelLayoutMode`、`LabelLayoutOptions`、`LabelMarkerCount`、`LabelMarkers`、`LabelOffset`、`LabelProjection`、`LabelProjector`、`LabelRequest`、`LabelStreamSink`

`LabelVariant`、`LineLabelOptions`、`MapLabelCurve`、`MapLabelData`、`MapLabelLayoutOptions`、`MapLabels`、`MapLabelStyle`、`MapPointLabelOptions`、`MapRegionLabelOptions`、`PlacedLabel`

`PointLabelOptions`、`PointLabelPosition`、`RegionAnchorGenerator`、`RegionAnchorOptions`、`RegionCandidateOptions`、`RegionLabelAnchor`、`RegionLabelGeometry`、`RegionLabelSource`、`SvgCurvedLabel`、`SvgGlyph`

`SvgLabel`、`SvgLabelOptions`、`SvgLabelPaint`、`TextWidthEstimate`、`VisibleRegionOptions`

</details>

<a id="adapters"></a>

### `@dajiaohuang/orbcraft/adapters`

转换旧视图配置，将分级着色、弧线和向量场接到共享图层。核对输入单位和缺失值。

`fromLegacyView(view: LegacyMapView): Camera`

**运行时**

`choroplethLayer`、`flowLayer`、`fromLegacyView`、`greatCircleArcLayer`、`gridFlowField`、`toLegacyView`、`updateLegacyView`

**仅类型**

`ChoroplethRegion`、`ChoroplethStyle`、`FlowField`、`FlowOptions`、`FlowSeed`、`GreatCircleRoute`、`LegacyMapView`、`LegacyViewOptions`

## 专题与历史资料

- [视域裁剪何时值得开启](../cull.md)
- [在开发环境排查裁剪](../cull-dev-0156.md)
- [对照完整路径定位漏绘](../cull-exact.md)
- [极区与裁剪圆](../cull-poles.md)
- [层级保持（next）](../zoom-028-floor.md)
- [区域标注锚点（next）](../area-028-anchors.md)
- [点云索引测量（next）](../cloud-028-index.md)
- [点目录流式读取（next）](../catalog-028-stream.md)
- [手势与相机](../interact-0170.md)
- [统一拾取顺序](../interact-0190.md)
- [避让面板与复用几何](../label-keepout-geometry-cache.md)
- [经纬网文字与选择](../labels-0156.md)
- [组织标注候选](../labels-0170.md)
- [拖动中的标注](../labels-0190.md)
- [衡量渲染成本](../render-0160.md)
- [分层绘制与文字](../render-0180.md)
- [视口改变后的裁剪](../view-0159.md)
- [可见范围与网线密度](../view-0200.md)
- [评估几何筛选的收益](../view-cost.md)
- [画布边缘的标签](../view-labels-0158.md)
