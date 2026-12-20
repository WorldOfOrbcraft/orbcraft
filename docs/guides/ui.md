# React 与图谱

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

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

<a id="planet-vector-view"></a>

## 在 PlanetCanvas 上跳过屏外线条（next）

`PlanetCanvas` 的 `vectorView` 接收 `./overlays` 的 `viewGeometry` 函数本身。传入后，每个非点要素在绘制和生成命中数据之前先按当前视口裁剪，屏外的线段和环不再交给 d3 逐像素重采样。高缩放下的大线图层受益最多。

```tsx
import {useState} from 'react'
import {PlanetCanvas} from '@dajiaohuang/orbcraft/react'
import {viewGeometry} from '@dajiaohuang/orbcraft/overlays'
import type {Planet, VectorLayer} from '@dajiaohuang/orbcraft'

export function Coasts({planet, layers}: {planet: Planet, layers: readonly VectorLayer[]}) {
  const [camera, setCamera] = useState({longitude: 10, latitude: 45, zoom: 7})
  return <PlanetCanvas planet={planet} camera={camera} projection="mercator" onCameraChange={setCamera}
    layers={layers} vectorView={viewGeometry} />
}
```

传的是函数，不要写成 `viewGeometry(projection)`。组件每帧用当前投影调用它。不传时行为与以前相同，页面也不会加载裁剪代码，所以要保持这个属性按需引入。一个要素如果整体都在视口外，既不绘制也没有命中。

验证范围很窄。`tools/perf/planet-vector-028.ts` 在无头 Chromium 里用 25 万个线段顶点、一个多边形和一个点的合成数据对比开关前后。五组测量里稳定重绘的主线程时间从 55.9 毫秒降到 0.7 毫秒，缩放预览的第一帧没有明显变化。同一相机下两种模式的画布字节相同，点线面和空白处的点击结果相同。真实数据的分布、触屏拖动、其他浏览器和低端设备都没有测。完整表格见[矢量视图测量](../planet-vector-028.md)。

<a id="map-ui-controls"></a>

## 地图控件（next）

`./react/map-ui` 提供缩放按钮、投影选择、图层开关、图例、比例尺、全屏按钮和卡片。每个组件单独导出，只为引入的组件付出体积。它们不认识具体地图，相机、选项和文案都由页面传入。需要同时引入样式。

```ts
import '@dajiaohuang/orbcraft/styles/ui.css'
import '@dajiaohuang/orbcraft/styles/components.css'
```

### 缩放比例是倍数而不是级数

相机把 `zoom` 当作倍数时（1 是整幅地图，2 是两倍大），用 `factor` 让一次点击传出倍率，用 `onZoom` 接管相机。没有 `controller` 时按钮仍可用。给出 `zoom` 和 `limits` 后，按钮在范围两端自动禁用，二者都按倍数比较。

```tsx
import {useState} from 'react'
import {ZoomControls} from '@dajiaohuang/orbcraft/react/map-ui'

export function Scale() {
  const [scale, setScale] = useState(1)
  return <ZoomControls factor={1.6} zoom={scale} limits={{min: 1, max: 8}}
    onZoom={ratio => setScale(current => Math.min(8, Math.max(1, current * ratio)))} />
}
```

`factor={1.6}` 时放大传 `1.6`，缩小传 `1 / 1.6`。`factor` 为 `true` 时传 `2 ** step`，默认 `step` 是 0.7，约 1.6 倍。其他值被忽略，按级数传 `±step`。传出的数值不会被组件限幅，页面自己夹到范围内。`onZoom` 与 `controller` 同时给出时只调用 `onZoom`，此时 `transition` 不起作用。`zoomStepAmount(direction, step, factor?)` 同样导出，自写按钮时可以复用。

### 固定的投影选择和紧凑工具栏

三维地球没有平面投影可选时，用 `disabled` 保留控件但不可改。`hideLabel` 在视觉上隐藏标签，读屏软件仍读到 `labels.projection`。

```tsx
import {ProjectionSelect} from '@dajiaohuang/orbcraft/react/map-ui'
import {equalEarthChoice, orthographicChoice} from '@dajiaohuang/orbcraft/projections/catalog'

<ProjectionSelect choices={[equalEarthChoice, orthographicChoice]} value="orthographic"
  disabled hideLabel onChange={choice => setProjection(choice.id)} />
```

`disabled` 时菜单或每个按钮都被禁用，根节点带 `data-disabled`。已经开始的加载仍会完成，随后照常交给 `onChange`。`segments` 变体本来就没有可见标签，`hideLabel` 对它无效。

### 点开后的卡片

卡片内已经有自己的标题时，用 `floatingClose` 让关闭按钮浮在角上，不再绘制标题行。`NameCard` 的 `bare` 去掉它自己的边框和内边距，`showPosition={false}` 不写出坐标，只保留放置依据。

```tsx
import {MapCard} from '@dajiaohuang/orbcraft/react/map-ui'
import {NameCard} from '@dajiaohuang/orbcraft/react/model'

<MapCard floatingClose onClose={() => setOpen(false)}>
  <NameCard bare compact showPosition={false} entity={entity} />
</MapCard>
```

`floatingClose` 必须与 `onClose` 一起使用，有 `title` 时标题行只放标题。不改变默认行为，所以现有卡片不受影响。`showPosition={false}` 隐藏的是缺少标签时回退的坐标。每个地点的标签、层级和放置标记仍然显示，没有任何可显示内容的地点会被丢弃。`showPlaces={false}` 仍然隐藏整行。

这些属性的规则、取舍和测试范围见[地图控件说明](../mapcontrols-028.md)。浏览器测试 `tests/browser/shell-028.spec.ts` 覆盖静态、角落和锚点三种卡片位置。深色模式、强制颜色和从右到左排版没有测试。

## 从地图打开古地理图集（next）

```tsx
import {PaleoButton} from '@dajiaohuang/orbcraft/react/map-ui'

export function AtlasControl() {
  return <PaleoButton baseUrl="/packs/paleo/" lang="zh"
    onPick={({frame, waterOffset}) => console.log(frame, waterOffset)}>
    对照古地形
  </PaleoButton>
}
```

按钮在点击后加载图集，卸载时中止请求。省略 `onPick` 可只供浏览。应用决定如何处理选中的帧和以米为单位的水位偏移。数据布局和工作线程入口见[图集接入](terrain.md#open-paleo)。

<a id="a11y-0490"></a>

## 无障碍组件与站点外壳（0.49）

0.49 把站点各自重写的界面件收进库里：标签页、分段选择、展开块、对话框、面包屑、手机菜单、明暗切换、分享链接、快捷键列表和时间滑块。每个组件先保证结构和交互，外观全部来自 `--oc-*` 令牌，样式在 `styles/kit.css`，不引入时组件仍能用键盘和读屏操作。作品特有的外观留在各站点。

```ts
import '@dajiaohuang/orbcraft/styles/tokens.css'
import '@dajiaohuang/orbcraft/styles/ui.css'
import '@dajiaohuang/orbcraft/styles/kit.css'
```

已有组件也过了一遍：带标题的图例由标题命名，工具栏的方向键在从右到左排版中反向，抽屉的焦点陷阱与对话框共用一份实现。输入框和投影菜单的边框改用新令牌 `--oc-line-strong`，在全部预设的明暗两套颜色中达到非文字对比度 3:1；原 `--oc-line` 保留给面板和卡片的分隔线。完整的页面组合、每个组件可替换的站点代码和自动检查见[站点外壳](site-shell.md)。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="react"></a>

### `@dajiaohuang/orbcraft/react`

以 PlanetCanvas 作为 React 宿主入口。保留稳定的数据对象并区分交互事件与受控状态。next 起 `PlanetCanvasProps` 增加 `vectorView`。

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

显示时间轴、事件、证据和声明。文案、本地化与当前选择由页面提供。0.49 起 `RelationList` 传 `showProvenance`、`Datings` 传 `provenanceOf`（出处所属的条目）时显示字段出处（`ProvenanceNote`，来源 · 日期 · 可信度 · 经手人），默认不显示，旧页面的输出不变。

0.50 起 `TimeAxis` 增加三项，默认输出与 0.49 相同（54 组属性的静态标记逐字相同）：
`dragMode: 'scrub'` 让拖动直接设定光标（年份），此时 Shift + 拖动、Shift + 滚轮或横向滚轮平移窗口，←/→ 按 `cursorStep`（默认窗口的 1%）移动光标，Home/End 到窗口两端；
两指捏合按中点缩放并跟随平移（有 `onWindowChange` 时默认开启，`pinch: false` 恢复旧行为）；
`transform: {forward, inverse}` 用页面自己的单调映射代替 `mapping`，时代带、标记、刻度、光标、缩放和平移都按它计算。`timeAxisScale` 和 `transformChronoIndex` 也一并导出。

```tsx
const logYears = {forward: (v: number) => Math.log10(v + 1), inverse: (p: number) => 10 ** p - 1}
<TimeAxis window={w} onWindowChange={setW} cursor={year} onCursorChange={setYear} dragMode="scrub" transform={logYears} width={640} />
```

<details><summary>展开 29 个导出名称</summary>

**运行时**

`ClaimBadge`、`Datings`、`DispersalLegend`、`EventLedger`、`eventLedgerLabels`、`EvidenceList`、`FacetFilter`、`NameList`、`nameStandingLabels`、`ProvenanceNote`

`RelationList`、`TimeAxis`、`timeAxisScale`、`transformChronoIndex`

**仅类型**

`DatingsProps`、`EventLedgerControls`、`EventLedgerLabels`、`EventLedgerProps`、`EventLedgerState`、`EvidenceListProps`、`FacetFilterProps`、`NameListProps`、`ProvenanceNoteProps`、`ProvenancePart`

`RelationListProps`、`TimeAxisMarker`、`TimeAxisProps`、`TimeAxisScale`、`TimeAxisTransform`

</details>

<a id="react-model"></a>

### `@dajiaohuang/orbcraft/react/model`

展示放置依据、定位精度、引文、时间和嵌套关系。缺失依据应明确显示。next 起 `NameCard` 接受 `bare` 与 `showPosition`。

`placementBases(registry?: Pick<ContentRegistry, "placementBases">): PlacementBasisDefinition[]`

<details><summary>展开 25 个导出名称</summary>

**运行时**

`EraList`、`locatorCheckLabels`、`LocatorCite`、`NameCard`、`nameCardLabels`、`NestingDiagram`、`PLACEMENT_GLYPHS`、`PlacementBadge`、`placementBases`、`PlacementLegend`

`SR_ONLY`、`TimeText`、`VERIFICATION_GLYPHS`、`verificationLabels`、`VerificationMark`

**仅类型**

`BandShape`、`EraListProps`、`LocatorCiteProps`、`LocatorFormatter`、`NameCardProps`、`NestingDiagramProps`、`PlacementBadgeProps`、`PlacementLegendProps`、`TimeTextProps`、`VerificationMarkProps`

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

`CameraView`、`useCameraUrl`、`useCameraView`、`useMapCameraUrl`

**仅类型**

`CameraViewProps`、`UseCameraView`、`UseCameraViewOptions`

<a id="react-map-ui"></a>

### `@dajiaohuang/orbcraft/react/map-ui`

地图四周的控件。next 起 `ZoomControls`、`ProjectionSelect`、`MapCard` 接受本页前述的新属性，`zoomStepAmount` 也从这里导出。配套样式来自 `styles/ui.css`。0.49 起加入时间滑块 `TimeSlider`（样式在 `styles/kit.css`），`MapCard` 与 `Drawer` 没有标题时可用 `label` 命名，带标题的 `Legend` 由标题命名。

`zoomStepAmount(direction: 1 | -1, step: number, factor?: boolean | number): number`

<!-- exports:start -->

<details><summary>展开 36 个导出名称</summary>

**运行时**

`Drawer`、`FullscreenButton`、`LayerToggles`、`Legend`、`MapButton`、`MapCard`、`MapToolbar`、`PaleoButton`、`ProjectionSelect`、`ScaleBar`

`Swatch`、`TimeSlider`、`ZoomControls`、`zoomStepAmount`

**仅类型**

`DrawerProps`、`FullscreenButtonProps`、`FullscreenTarget`、`LayerToggle`、`LayerTogglesProps`、`LegendItem`、`LegendProps`、`MapButtonProps`、`MapCardProps`、`MapToolbarProps`

`PaleoButtonProps`、`ProjectionOption`、`ProjectionSelectLabels`、`ProjectionSelectProps`、`ScaleBarProps`、`ScaleBarValue`、`TimeMark`、`TimeSliderLabels`、`TimeSliderProps`、`ZoomControlsProps`

`ZoomLabels`、`ZoomTarget`

</details>

<!-- exports:end -->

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

<a id="react-ui"></a>

### `@dajiaohuang/orbcraft/react/ui`

[通用界面](../ui-0270.md)中的状态、徽标和骨架占位。站点选择与内容匹配的本地化文案。0.49 起加入标签页 `Tabs`、分段选择 `SegmentedControl`、展开块 `Disclosure` 和模态对话框 `Dialog`，见[站点外壳](site-shell.md)。

<!-- exports:start -->

<details><summary>展开 22 个导出名称</summary>

**运行时**

`BADGE_TONES`、`Badge`、`Dialog`、`Disclosure`、`SegmentedControl`、`Skeleton`、`StateMessage`、`Tabs`、`badgeLabels`、`claimBadgeTone`

`stateLabels`

**仅类型**

`BadgeProps`、`BadgeTone`、`DialogProps`、`DisclosureProps`、`SegmentOption`、`SegmentedControlProps`、`SkeletonProps`、`StateKind`、`StateMessageProps`、`TabItem`

`TabsProps`

</details>

<!-- exports:end -->

<a id="react-shell"></a>

### `@dajiaohuang/orbcraft/react/shell`

页头、导航、检索、语言切换和路由。站点提供链接、搜索索引以及作品自身的内容。0.49 起加入面包屑 `Breadcrumbs`、手机菜单 `NavMenu`、明暗切换 `ThemeToggle` 与 `useTheme`、分享链接 `ShareButton` 和快捷键列表 `KeyboardShortcuts`；`SiteShell` 新增可选的 `menu` 与 `keepSearch`，不传时输出不变。整套组合见[站点外壳](site-shell.md)。

<!-- exports:start -->

<details><summary>展开 59 个导出名称</summary>

**运行时**

`Breadcrumbs`、`Chips`、`EntryCard`、`KeyboardShortcuts`、`LanguageToggle`、`Link`、`LocationProvider`、`NavLink`、`NavMenu`、`SearchBox`

`SearchHits`、`ShareButton`、`SiteShell`、`THEME_MODES`、`ThemeToggle`、`applyTheme`、`isCurrentPath`、`navigate`、`setSearchParams`、`shareLink`

`themeScript`、`useLanguage`、`usePath`、`useSearch`、`useSearchParams`、`useTheme`

**仅类型**

`BreadcrumbsProps`、`Chip`、`ChipsProps`、`Crumb`、`EntryCardProps`、`KeyboardShortcutsLabels`、`KeyboardShortcutsProps`、`LanguageOption`、`LanguageToggleLabels`、`LanguageToggleProps`

`LinkMatch`、`LinkProps`、`NavItem`、`NavLinkProps`、`NavMenuLabels`、`NavMenuProps`、`NavigateOptions`、`SearchBoxLabels`、`SearchBoxProps`、`SearchHit`

`SearchHitsProps`、`ShareButtonProps`、`ShareData`、`ShareLabels`、`ShareOutcome`、`ShellLabels`、`ShellLocation`、`SiteShellProps`、`ThemeMode`、`ThemeToggleLabels`

`ThemeToggleProps`、`UseLanguageOptions`、`UseThemeOptions`

</details>

<!-- exports:end -->

<a id="react-a11y"></a>

### `@dajiaohuang/orbcraft/react/a11y`

0.49 起的键盘、读屏和对比度工具，组件库内部也用它们。`useFocusTrap` 把焦点留在打开的面板里并在关闭后归还，`rovingIndex` 与 `moveFocusByKey` 处理方向键、Home 和 End（含从右到左），`useHotkeys` 绑定单键和 `mod+k`，输入框内和输入法组字时不触发。`usePrefersReducedMotion` 跟随系统的减少动态设置，`announce` 写入页面唯一的礼貌或紧急播报区。

`auditA11y(options)` 在页面里按 21 条规则检查 WCAG 2.2 AA 中可以自动判定的部分：名称、标签、地标、ARIA 角色与引用、隐藏区域里的焦点、目标尺寸（2.5.8）和文字对比度（1.4.3）。它不依赖 axe-core，也不随组件进入站点包：只有引入它的代码才带上这 17 kB。`a11yAuditSource(options)` 把同一函数连同它用到的颜色函数拼成一段脚本，供 Playwright 之类的工具在页面里求值；站点工具包的 `a11yCheck`、`contrastCheck` 用的就是它。自动规则找不到的问题仍要人工检查，例如阅读顺序是否合理、替代文字是否准确、焦点移动是否符合预期。

`contrastRatio(a: Rgba, b: Rgba): number`

<!-- exports:start -->

<details><summary>展开 37 个导出名称</summary>

**运行时**

`A11Y_RULES`、`REDUCED_MOTION_QUERY`、`VisuallyHidden`、`a11yAuditSource`、`announce`、`auditA11y`、`compositeColor`、`contrastRatio`、`focusableElements`、`formatHotkey`

`isApplePlatform`、`isTypingTarget`、`matchHotkey`、`matchesMedia`、`moveFocusByKey`、`parseColor`、`parseHotkey`、`prefersReducedMotion`、`relativeLuminance`、`rovingIndex`

`trapTabKey`、`useFocusTrap`、`useHotkeys`、`useMediaQuery`、`usePrefersReducedMotion`

**仅类型**

`A11yAuditOptions`、`A11yFinding`、`A11yImpact`、`A11yReport`、`FocusTrapOptions`、`Hotkey`、`HotkeyBinding`、`ParsedHotkey`、`Rgba`、`RovingOrientation`

`UseHotkeysOptions`、`VisuallyHiddenProps`

</details>

<!-- exports:end -->

<a id="react-graph"></a>

### `@dajiaohuang/orbcraft/react/graph`

[关系图](../graph-0280.md)按站点提供的类别顺序和颜色排布节点。键盘、点击和触屏均使用节点的真实链接。`minLabelPx` 让标签在屏幕上保持最小字号，见[标签字号](../ui-0300.md)。`labelWrap="word"` 只在单词之间换行，`fitNodes` 在字号不够时少画节点，`labelMinWidth` 调整行宽下限，见[按词换行](../view-0310.md)。

0.32 起，挂载后的关系图从渲染出的 `.oc-relation-label` 读取计算后的 `font-size`，以及长度形式的 `line-height`（`normal` 保持 `ui.css` 的 15 : 11），换行、行距、避让和 `minLabelPx` 都按读到的字体计算。站点改了标签字号或行高时不必再自行折算。服务端渲染和挂载前仍按 11 与 15 计算；需要首屏就与样式表一致时，传 `labelFontSize` 和 `labelLineHeight`（绘图单位，即 SVG 文本上的 CSS px）。字宽仍用库的估算，只按字号缩放，不测量具体字形。

**运行时**

`limitNodes`、`radialLayout`、`RelationGraph`

**仅类型**

`RelationGraphProps`、`RelationNode`

<a id="themes"></a>

### `@dajiaohuang/orbcraft/themes`

[地图主题](../themes-0270.md)提供五组预设，可按需覆盖区域、点、线及标签颜色。使用 `./styles/*` 的具体样式路径为页面引入样式。

<details><summary>展开 27 个导出名称</summary>

**运行时**

`canvasStyleOf`、`currentColorScheme`、`DEFAULT_MAP_THEME`、`labelStyle`、`mapCssVariables`、`mapThemes`、`mergeTheme`、`pointFill`、`pointStyleOf`、`regionColors`

`regionFill`、`shade`、`THEME_PRESETS`、`themeCssVariables`、`themeFor`、`themeFromCss`、`themeToCss`、`watchColorScheme`

**仅类型**

`ColorScheme`、`CssReader`、`LabelTheme`、`LineTheme`、`MapTheme`、`MapThemeOverride`、`MapThemeSlice`、`RegionColors`、`ThemePreset`

</details>

## 专题与历史资料

- [选用图谱视口或内核](../graph.md)
- [筛选结果与详情联动](../ui-0180.md)
- [地图控件的新属性（next）](../mapcontrols-028.md)
- [PlanetCanvas 矢量视图测量（next）](../planet-vector-028.md)
- [屏外几何的预览与裁剪（next）](../geometry-028.md)
