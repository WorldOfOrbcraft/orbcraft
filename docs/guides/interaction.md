# 视口、矢量绘制与标注

[全库手册](../README.md) · [集成契约](../integration-contract.md)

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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="view"></a>

### `@dajiaohuang/orbcraft/view`

管理视口尺寸、DPR 和按需绘制。用 fitCamera 定位范围，用 createDrawMarker 记录首次完整帧。

`mapPath(frame: Pick<MapViewFrame, "projection">, context?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): MapPath`

<details><summary>展开 47 个导出名称</summary>

**运行时**

`afterFirstPaint`、`anchorMapElement`、`applyMapOverlay`、`createDrawMarker`、`createPlaneProjection`、`createViewportContext`、`fitCamera`、`fitPlaneCamera`、`fitPlaneZoom`、`invertPlanePoint`

`inViewExtent`、`longitudeInExtent`、`mapLabelBoxes`、`mapPath`、`mountMapView`、`mountViewport`、`normalizePlaneCamera`、`observeContextLoss`、`panPlaneCamera`、`placeMapLabels`

`placeMapOverlay`、`planeCameras`、`planePixelsPerUnit`、`planeScaleBar`、`prepareMapCanvas`、`resizeViewportCanvas`、`runAfterFirstPaint`、`viewExtent`、`zoomPlaneCamera`

**仅类型**

`AfterPaintOptions`、`CameraModel`、`MapKeepOut`、`MapLabel`、`MapLabelOptions`、`MapPath`、`MapViewFrame`、`MapViewOptions`、`MapViewState`、`OverlayOptions`

`OverlayPlacement`、`PlaneCameraFrame`、`PlaneScaleBar`、`ViewExtent`、`ViewExtentOptions`、`ViewExtentProjection`、`ViewportFrame`、`ViewportOptions`

</details>

<a id="view-interact"></a>

### `@dajiaohuang/orbcraft/view/interact`

组合相机模型、输入手势和拾取。平面相机和球面相机各自维护缩放边界。

`cameraViewGestures(options: Pick<CameraViewOptions, "gestures" | "onPick" | "onHover" | "pick">): readonly Gesture[]`

<details><summary>展开 36 个导出名称</summary>

**运行时**

`attachGestures`、`cameraViewGestures`、`createCameraController`、`defaultGestures`、`doubleTapZoom`、`dragPan`、`interpolateCamera`、`isTapPick`、`keyboardNav`、`mapCameras`

`mountCameraView`、`pinchZoom`、`planeCameras`、`rotateGesture`、`rotatingCameras`、`tapPick`、`wheelZoom`

**仅类型**

`AttachGesturesOptions`、`CameraChangeSource`、`CameraController`、`CameraControllerOptions`、`CameraModel`、`CameraTransition`、`CameraViewFrame`、`CameraViewOptions`、`DoubleTapOptions`、`FrameScheduler`

`Gesture`、`GestureContext`、`InertiaOptions`、`KeyboardOptions`、`PickGestureOptions`、`PlaneCameraFrame`、`RotateGestureOptions`、`WheelZoomOptions`、`ZoomInertiaOptions`

</details>

<a id="canvas"></a>

### `@dajiaohuang/orbcraft/canvas`

在 Canvas 上绘制矢量并缓存路径。数据或投影发生变化时同步更新命中数据。

`pickVector(context: CanvasRenderingContext2D, hits: readonly VectorHit[], [x, y]: Pixel): VectorHit | null`

**运行时**

`DEFAULT_CANVAS_STYLE`、`drawVectors`、`MapGeometryPathCache`、`paintMapGeometry`、`pickVector`

**仅类型**

`CanvasStyle`、`MapShape`、`PaintMapGeometryOptions`、`VectorHit`

<a id="overlays"></a>

### `@dajiaohuang/orbcraft/overlays`

绘制点、气泡、分区和共享边。连续帧复用区域画笔，静态底图与选中描边分开刷新。

`projectMapPoints<T extends { position: LonLat; }>(projection: GeoProjection, points: readonly T[]): (T & { x: number; y: number; })[]`

<details><summary>展开 104 个导出名称</summary>

**运行时**

`anchorMapElement`、`applyMapOverlay`、`areaPicker`、`borderClasses`、`borderKinds`、`clusterMapPoints`、`conicConformalFrame`、`conicEqualAreaFrame`、`conicEquidistantFrame`、`createRegionPainter`

`createViewRaster`、`cullingState`、`domPicker`、`drawDispersals`、`drawFootprints`、`drawMapPoints`、`drawPlaneRegions`、`drawPointBubbles`、`drawRegions`、`featurePaths`

`groupMapPoints`、`hitPath`、`insideRings`、`linePicker`、`mapLabelBoxes`、`mapPicker`、`pathPicker`、`pickAll`、`pickArea`、`pickFirst`

`pickLine`、`pickMapPath`、`pickMapPoint`、`pickNearest`、`pickPoint`、`pickRegion`、`pickScreenPoint`、`placeMapLabels`、`placeMapOverlay`、`planeFrameProjection`

`planeGeometry`、`pointInView`、`pointPicker`、`polarKey`、`projectMapPoints`、`regionPicker`、`routeDash`、`routeOpacity`、`screenLines`、`screenShape`

`setViewIdle`、`shapePicker`、`sliceIdle`、`transverseMercatorFrame`、`viewGeometry`、`warmFeaturePaths`、`warmPlaneRegionPaths`、`warmRegionPaths`、`woundForSphere`

**仅类型**

`CullingMode`、`CullingReason`、`CullingState`、`CullingStateOptions`、`DispersalStyle`、`DomPickerOptions`、`FeaturePathOptions`、`GeometryView`、`IdleDeadline`、`IdleScheduler`

`MapKeepOut`、`MapLabel`、`MapLabelOptions`、`OverlayOptions`、`OverlayPlacement`、`PathHit`、`PickedItem`、`Picker`、`PickHit`、`PickKind`

`PolarMode`、`PolarRings`、`RegionBorderClasses`、`RegionBorderGroup`、`RegionBorderStyle`、`RegionLabelRequest`、`RegionOutlineStyle`、`RegionPainter`、`RegionPainterOptions`、`RegionPaintResult`

`RegionPaintStyle`、`RegionStyle`、`ScreenArea`、`ScreenLine`、`ScreenPoint`、`ScreenShape`、`ShapePickerOptions`、`Viewable`、`ViewGeometryOptions`、`ViewRaster`

`ViewRasterOptions`、`ViewRasterPrepare`、`ViewRasterState`、`WarmFeatureOptions`、`WarmRegionOptions`

</details>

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

将点目录投影到可复用缓冲区，裁掉视口外点并从可见中心拾取。适合星图和观测点。

**运行时**

`createPointCloud`

**仅类型**

`CloudFrame`

<a id="labels"></a>

### `@dajiaohuang/orbcraft/labels`

将点、区域和经纬网的候选位置送入同一轮避让。移动中复用布局，静止后恢复完整排布。

`layoutLabels<T>(requests: readonly LabelRequest<T>[], options?: LabelLayoutOptions<T>): PlacedLabel<T>[]`

<details><summary>展开 60 个导出名称</summary>

**运行时**

`createLabelLayoutCache`、`curvedLabelCandidates`、`drawGlyphs`、`glyphAdvances`、`graticuleLabelRequests`、`graticuleProjectionCache`、`graticuleRuns`、`gridLabelIndex`、`labelProjector`、`labelVariant`

`layoutLabels`、`lineLabelCandidates`、`listLabelIndex`、`piecePole`、`placedLabelBoxes`、`POINT_LABEL_POSITIONS`、`pointLabelCandidates`、`POINTS_FIRST`、`regionLabelAnchors`、`regionLabelCandidates`

`REGIONS_FIRST`、`shrinkOrShift`、`visibleRegionLabelCandidates`、`visibleRegionPieces`、`withFallbacks`

**仅类型**

`CurvedLabelCandidates`、`CurvedLabelOptions`、`GraticuleEdge`、`GraticuleLabelData`、`GraticuleProjectionCache`、`GraticuleRequestOptions`、`LabelBox`、`LabelCandidates`、`LabelCost`、`LabelFallbackOptions`

`LabelIndex`、`LabelIndexFactory`、`LabelInteraction`、`LabelLayoutCache`、`LabelLayoutCacheCall`、`LabelLayoutCacheOptions`、`LabelLayoutCacheStats`、`LabelLayoutMode`、`LabelLayoutOptions`、`LabelProjection`

`LabelProjector`、`LabelRequest`、`LabelStreamSink`、`LabelVariant`、`LineLabelOptions`、`PlacedLabel`、`PointLabelOptions`、`PointLabelPosition`、`RegionAnchorGenerator`、`RegionAnchorOptions`

`RegionCandidateOptions`、`RegionLabelAnchor`、`RegionLabelGeometry`、`RegionLabelSource`、`VisibleRegionOptions`

</details>

<a id="adapters"></a>

### `@dajiaohuang/orbcraft/adapters`

转换旧视图配置，将分级着色、弧线和向量场接到共享图层。核对输入单位和缺失值。

`fromLegacyView(view: LegacyMapView): Camera`

**运行时**

`choroplethLayer`、`flowLayer`、`fromLegacyView`、`greatCircleArcLayer`、`gridFlowField`、`toLegacyView`

**仅类型**

`ChoroplethRegion`、`ChoroplethStyle`、`FlowField`、`FlowOptions`、`FlowSeed`、`GreatCircleRoute`、`LegacyMapView`

## 专题与历史资料

- [视域裁剪何时值得开启](../cull.md)
- [在开发环境排查裁剪](../cull-dev-0156.md)
- [对照完整路径定位漏绘](../cull-exact.md)
- [极区与裁剪圆](../cull-poles.md)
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
