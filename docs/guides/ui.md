# React 与图谱

[全库手册](../README.md) · [集成契约](../integration-contract.md)

把输入框的即时状态和检索使用的关键词分开。组件在 React 19 宿主中渲染。

```ts
import { useDebouncedValue } from '@dajiaohuang/orbcraft/react/hooks'

export function SearchTerm({ text }: { text: string }) {
  const query = useDebouncedValue(text, 150)
  return query.trim() || '全部'
}
```

输入变化后等待 150 毫秒再更新检索词。向后端查询时仍要取消旧请求。选择状态使用实体 ID，结果重排后根据 ID 找回高亮项。

地图和图谱可以共享选择，分别维护相机。已有 Canvas 且需要内置交互时用 `graphViewport`。需要自定义绘制或在 Worker 中布局时用 `createGraphKernel`。测试节点点击、空白处取消、拖动结束和组件重新挂载。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="react"></a>

### `@dajiaohuang/orbcraft/react`

以 PlanetCanvas 作为 React 宿主入口。保留稳定的数据对象并区分交互事件与受控状态。

`useDebouncedValue<T>(value: T, waitMs: number): T`

**运行时**

`MapPopup`、`PlanetCanvas`、`useDebouncedCallback`、`useDebouncedValue`、`useProgressiveCount`

**仅类型**

`MapPopupProps`、`PlanetCanvasProps`、`ProgressiveOptions`

<a id="react-hooks"></a>

### `@dajiaohuang/orbcraft/react/hooks`

对搜索和昂贵更新做防抖，逐批显示长列表。不要用防抖替代请求取消。

`useDebouncedValue<T>(value: T, waitMs: number): T`

**运行时**

`useDebouncedCallback`、`useDebouncedValue`、`useProgressiveCount`

**仅类型**

`ProgressiveOptions`

<a id="react-content"></a>

### `@dajiaohuang/orbcraft/react/content`

显示时间轴、事件、证据和声明。文案、本地化与当前选择由页面提供。

<details><summary>展开 19 个导出名称</summary>

**运行时**

`ClaimBadge`、`Datings`、`DispersalLegend`、`EventLedger`、`eventLedgerLabels`、`EvidenceList`、`NameList`、`nameStandingLabels`、`RelationList`、`TimeAxis`

**仅类型**

`DatingsProps`、`EventLedgerLabels`、`EventLedgerProps`、`EventLedgerState`、`EvidenceListProps`、`NameListProps`、`RelationListProps`、`TimeAxisMarker`、`TimeAxisProps`

</details>

<a id="react-model"></a>

### `@dajiaohuang/orbcraft/react/model`

展示放置依据、定位精度、引文、时间和嵌套关系。缺失依据应明确显示。

`placementBases(registry?: Pick<ContentRegistry, "placementBases">): PlacementBasisDefinition[]`

<details><summary>展开 24 个导出名称</summary>

**运行时**

`EraList`、`locatorCheckLabels`、`LocatorCite`、`NameCard`、`nameCardLabels`、`NestingDiagram`、`PLACEMENT_GLYPHS`、`PlacementBadge`、`placementBases`、`PlacementLegend`

`SR_ONLY`、`TimeText`、`VERIFICATION_GLYPHS`、`verificationLabels`、`VerificationMark`

**仅类型**

`EraListProps`、`LocatorCiteProps`、`LocatorFormatter`、`NameCardProps`、`NestingDiagramProps`、`PlacementBadgeProps`、`PlacementLegendProps`、`TimeTextProps`、`VerificationMarkProps`

</details>

<a id="react-popup"></a>

### `@dajiaohuang/orbcraft/react/popup`

让弹窗跟随地图锚点。锚点离开可见区域时关闭或隐藏，避免显示旧位置。

**运行时**

`MapPopup`

**仅类型**

`MapPopupProps`

<a id="react-editor"></a>

### `@dajiaohuang/orbcraft/react/editor`

用 useVectorEditor 管理编辑状态，保存前调用几何检查。

`useVectorEditor(options?: VectorEditorOptions): { editor: VectorEditor; state: VectorEditState; }`

**运行时**

`useVectorEditor`

<a id="react-camera"></a>

### `@dajiaohuang/orbcraft/react/camera`

用 CameraView 或 useCameraView 托管相机。高频绘制放进帧回调，减少组件树更新。

`useCameraView<E extends HTMLElement = HTMLDivElement>(options: UseCameraViewOptions): UseCameraView<E>`

**运行时**

`CameraView`、`useCameraView`

**仅类型**

`CameraViewProps`、`UseCameraView`、`UseCameraViewOptions`

<a id="graph"></a>

### `@dajiaohuang/orbcraft/graph`

在 Canvas 上挂载二维图谱，处理选择、平移和缩放。传入稳定节点 ID。

**运行时**

`defaultGraphAppearance`、`graphViewport`

**仅类型**

`GraphAppearance`、`GraphNode`、`GraphScene`

<a id="graph-kernel"></a>

### `@dajiaohuang/orbcraft/graph/kernel`

独立使用 WASM 图布局与视图内核，宿主提供点、边和文字绘制函数。

**运行时**

`createGraphKernel`

**仅类型**

`GraphNode`、`GraphRenderer`、`GraphScene`

## 专题与历史资料

- [选用图谱视口或内核](../graph.md)
- [筛选结果与详情联动](../ui-0180.md)
