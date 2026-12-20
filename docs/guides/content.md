# 内容、出处与检索

[全库手册](../README.md) · [集成契约](../integration-contract.md)

先选内容规则，再导入记录。只有基础实体时使用 core，增加相对年代、定位依据和引文时组合 model。以下创建可扩展的注册表。

```ts
import { coreProfile, createRegistry } from '@dajiaohuang/orbcraft/content'
import { modelProfile } from '@dajiaohuang/orbcraft/content/model'

const registry = createRegistry([coreProfile, modelProfile], { open: true })
console.log(Object.keys(registry))
```

1. 给实体、声明和来源分别分配稳定 ID。同一事件的两种年代解释保存为两条声明，分别指向各自的出处。
2. 解析相对时间前先检查参照事件是否存在、是否成环。保留原文和换算规则。只有方向的记录不能用于距离排序。
3. 目录只交付摘要与证据键。用户展开条目后按键取正文。换包时连同目录一起切换分片索引，防止旧引文出现在新条目下。

## 字段出处、包的差异与历法时间线（0.49）

**字段出处。** 实体、事件、关系、区域图层和区域可以带 `provenance`：来源（`sources` 里的 id）、日期（`YYYY`、`YYYY-MM` 或 `YYYY-MM-DD`）、可信度（`contested`、`low`、`medium`、`high`）、经手人和备注。`fields` 按点分路径为单个字段另记出处。`provenanceOf(item, 'time')` 取最长前缀匹配的那条，没有时回到条目自身的出处。旧包没有这个字段，读入和校验结果与以前相同。新包里填错的出处由 `validateContentPack` 报告：未知来源、日期格式、可信度和指向不存在字段的路径。界面里 `RelationList` 传 `showProvenance`，`Datings` 传 `provenanceOf`，就会显示出处说明（`ProvenanceNote`，类名 `oc-provenance`），默认不显示。

**差异与三方合并。** `diffContentPacks(a, b)` 返回把 `a` 变成 `b` 的最少编辑，以及按条目和字段整理的报告。条目按 `PACK_KEYS` 匹配：实体按 `ref`，其余按 `id`。顺序变化写成移动，不写成删了再加。`mergeContentPacks3(base, ours, theirs)` 逐字段合并，双方都改了同一字段、一方删除而另一方修改、双方各加了同 id 而内容不同的条目、或者顺序冲突时，报告冲突的条目和字段。默认保留 ours，`prefer: 'theirs'`、`'base'` 和 `'provenance'`（可信度高者优先，其次日期较新者）可改，`resolve` 钩子可逐个决定。`generatedAt` 不算冲突。

```ts
import {diffContentPacks, formatMergeConflict, mergeContentPacks3} from '@dajiaohuang/orbcraft/content/pack-diff'

const diff = diffContentPacks(base, ours)
console.log(diff.items.map(item => `${item.change} ${item.collection}/${item.key} ${item.fields.join(',')}`))
const {pack, conflicts} = mergeContentPacks3(base, ours, theirs, {prefer: 'provenance'})
for (const conflict of conflicts) console.log(formatMergeConflict(conflict))
```

一方给港口加中文名、另一方改英文名时，两处改动都保留，没有冲突。在 1 万个实体的包上（13.9 MB），两份分别解析的包求差异约 116 ms，三方合并约 156 ms。由同一编辑会话得到、共享未改部分的版本，求差异约 4 ms，合并约 9 ms，因为相同的对象引用会直接跳过。数字由 `bun tools/packs/bench-diff.ts` 测得。

**历法与时间线。** `createCalendarRegistry()` 自带格里历（`gregorian`，中英文名），`calendars` 可加入自定义历法。`days` 类型接受 `./content/days` 的定义：月份、闰日规则、纪元和星期都可以自拟。`registerKind` 可接入其他类型的历法。不同历法通过共同的日序号换算。时间线的轴是登记表轴历法的年数（默认格里历，1950 年为 0，越大越早）。

```ts
import {createCalendarRegistry, createTimeline} from '@dajiaohuang/orbcraft/content/timeline'

const registry = createCalendarRegistry({calendars: [{
  id: 'vale', kind: 'days', firstDay: 0, epochOffset: 1950,
  slots: [{id: 'thaw', days: 90}, {id: 'sun', days: 91}, {id: 'fall', days: 92}, {id: 'frost', days: 91}, {id: 'longnight', days: 0, leapDays: 1, intercalary: true}],
  leap: [{every: 4, leap: true}], eras: [{id: 'v', zero: 0, from: 1}],
  names: {slots: {thaw: {en: 'Thaw'}, sun: {en: 'Sun'}, fall: {en: 'Fall'}, frost: {en: 'Frost'}, longnight: {en: 'Longnight'}}, eras: {v: {en: 'V'}}},
}]})
const vale = registry.get('vale')
const day = vale.dayNumber({year: 12, slot: 'sun', day: 3})
const reigns = [{id: 'a', older: registry.dayToAxis(vale.dayNumber({year: 10})), younger: registry.dayToAxis(vale.dayNumber({year: 14}))}]
const timeline = createTimeline(reigns, reign => reign, {registry})
console.log(vale.format(day), timeline.between({calendar: 'vale', from: {year: 12, slot: 'sun'}}).length)
```

输出 `3 Sun 12 V 1`。`vale.parse` 读回同一个日序号。平年 `vale.span({year: 11, slot: 'longnight'})` 是 `null`，闰年第 12 年有这一天。历法范围按整日计算，结束于 `to` 之后那一天的开始（不含）；轴范围两端都包含。查询模式有 `overlap`（默认）、`within`、`starts` 和 `ends`。`packTimeline(pack, {registry})` 把包里的事件、阶段、实体、关系、归属、迁徙段和（`datings: true` 时）各条测年放到同一条时间线上。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="content"></a>

### `@dajiaohuang/orbcraft/content`

定义内容包、实体、声明和来源，构建注册表并校验引用。此入口还提供区域拓扑和编解码。

细化（`refineRegionLayer`、`refineRegionLayers`、`refineLine`、`refineSegment`）每一步的最大位移默认是 6 × `maxSegment`，单位与框架相同。0.35.0 起可以改用 `maxDeviationFraction` 按 `maxSegment` 的倍数给出，同一配方换到另一种单位的平面时形状不变。`maxDeviation` 和 `maxDeviationFraction` 只能给一个，`maxDeviationOf(options)` 返回实际使用的单位值，配方里记录的也是这个值。环的嵌套（`nestRings`、`linkDirectedEdges`）属于平面几何，实现在 `src/geometry/nestRings.ts`，此入口照旧导出。

0.37.0 起，读包可以不把几何内核带进首屏。`parseContentPack` 和 `validateContentPack` 用 `checkRegionTopology` 校验区域层的拓扑，后者的 WASM 内核以 base64 写在脚本里，页面一用它们就静态带入约 20 kB gzip。`parseContentPackAsync(input, options?)` 和 `validateContentPackAsync(pack, options?)` 的结果与同步版本相同（问题的内容和顺序都一样），只在包里有区域层且 `topology` 不为 false 时才用 `import()` 加载拓扑检查。只有事件、声明、实体的包不会加载更多代码。同步版本保留，构建脚本里照常使用。用 Vite 8 打包时，`parseContentPackAsync` 加 `indexChronoScale` 的首屏是 6.0 kB gzip，同步版本是 26.6 kB。

0.41 起几何内核和区域内核都换成了 TypeScript 移植，同步版本也不再带 WebAssembly。吸附、边相交、显著度和弧编码的输出与原内核逐位相同，见 `tests/unit/native-ports-0410.spec.ts`。用 Bun 压缩打包时，`parseContentPack` 加 `indexChronoScale` 从 28.8 kB 降到 14.8 kB gzip，`roundingGuard` 从 45.4 kB 降到 17.4 kB，`encodeRegionLayers` 加 `decodeRegionLayers` 从 19.8 kB 降到 6.1 kB。异步版本仍然只在需要时加载拓扑检查。速度方面，`checkRegionTopology` 与内核相当，`snapRegionLayer` 和大批量弧编码约慢 1.2 至 1.4 倍。0.42 重写了吸附和边相交：吸附按格记录代表点，能证明不会命中的邻格直接跳过；边相交直接读取顶点表，不再拼一份输入。22,500 个区域的 `snapRegionLayer` 约 386 ms（内核 469 ms），`checkRegionTopology` 约 408 ms（内核 446 ms），10 万个随机点的吸附约 7 ms（内核 17 ms），结果仍与内核逐位相同。

```ts
import {parseContentPackAsync} from '@dajiaohuang/orbcraft/content'

const pack = await parseContentPackAsync(await (await fetch(url)).text())
```

0.44 起 `dissolveRegions` 和 `dissolveTopologyLayer` 对分组键使用泛型。`group` 返回站点自己的 ID 联合类型时，`describe` 收到的也是这个类型，可以直接查 `Map<GroupId, …>`，不再需要写 `as never`。`isLocalizedText(value)` 判断一个属性值是否为本地化文本：普通对象而非数组，`en` 和 `zh` 至少有一个，并且都是字符串。判断成立后可以直接交给 `localized`。

```ts
import {dissolveRegions, isLocalizedText, localized, type RegionLayer} from '@dajiaohuang/orbcraft/content'

type Zone = 'north' | 'south'
declare const cells: RegionLayer
const names = new Map<Zone, string>([['north', 'North'], ['south', 'South']])
const zones = dissolveRegions(cells, {
  group: region => region.id.startsWith('n') ? 'north' as const : region.id.startsWith('s') ? 'south' as const : null,
  describe: group => ({id: group, name: {en: names.get(group)!}}),
})
const hint = cells.regions[0]?.attributes?.hint
console.log(zones.regions.length, isLocalizedText(hint) ? localized(hint, 'zh') : '')
```

0.46 起，`mergeContentPacks` 遇到同一个对象出现在多个包里时，直接视为相同，不再比较序列化后的文本。分块包合并回整包时，各分块共享的项通常就是同一个对象。比较不同对象时，仍先做快速的结构比较，不能确认相等再回退到规范 JSON 文本，所以哪些项算冲突与以前相同。合并 10000 实体包的各个分块从约 15.3 降到 5.4 ms。同一对象以前要序列化，不可序列化时（例如有循环引用）会抛错，现在不会。搜索索引的构建（`buildSearchIndex`、`buildSearchIndexAsync`）移到了单独的源码模块，导入方式不变。只做查询的页面按名导入时不会带上构建代码。0.47 起构建代码另有子路径 [`/content/search-index`](#content-search-index)。

`localeNumber(value: number, locale: string): string`

<details><summary>展开 434 个导出名称</summary>

**运行时**

`alongLine`、`anchorFrame`、`anchorPosition`、`arcCoordinates`、`assignmentTimeIndex`、`auditContentPack`、`axisToFictionalYear`、`axisToYear`、`bpToCalendarYear`、`buildLedger`

`buildRegionTopology`、`buildSearchIndex`、`buildSearchIndexAsync`、`calendarById`、`calendarTicks`、`calendarYearToBP`、`checkAttribute`、`checkChronoScale`、`checkLeg`、`checkLineage`

`checkRegionTopology`、`checkRelation`、`chronoPath`、`chronoRanks`、`CLAIM_NATURE_LABELS`、`claimFromSources`、`claimNatureLabel`、`comparePackContents`、`containsAge`、`CONTENT_PACK_FORMAT`

`contentPackDigest`、`ContentPackError`、`contentPackManifest`、`convertInstant`、`coreProfile`、`createEdgeRefiner`、`createRegionIndex`、`createRegistry`、`createScanSearch`、`createTimeIndex`

`dateToBP`、`DATING_CONFIDENCE_LABELS`、`datingConfidenceLabel`、`datingsDisagree`、`decodeRecordLayers`、`decodeRecords`、`decodeRegionLayers`、`decodeRegionTopology`、`deepTimeProfile`、`DEFAULT_CHUNK`

`defineWorld`、`densifyGreatCircle`、`detailLevelFor`、`dispersalFeatures`、`dispersalFrames`、`displayNameStanding`、`dissolveRegions`、`dissolveTopologyLayer`、`duration`、`EARTH_RADIUS_M`

`earthFrame`、`earthTimeSystem`、`earthWorld`、`edgeKey`、`edgeUses`、`editorialNames`、`encodeRecordLayers`、`encodeRecords`、`encodeRegionLayers`、`encodeRegionTopology`

`EncodingCheckError`、`entityAttributes`、`entityTimeIndex`、`envelope`、`ephemerisCovers`、`eraAt`、`eventMarkers`、`eventTimeIndex`、`extendRegistry`、`fictionalTimeSystem`

`fictionalYearToAxis`、`fillContentOutline`、`finestChronoUnit`、`followRelation`、`formatAge`、`formatAgeValue`、`formatAxisValue`、`formatInAllCalendars`、`formatInCalendar`、`formatInterval`

`formatLocator`、`formatTime`、`formatTimeValue`、`frameDistanceM`、`frameOf`、`frameRadiusM`、`fromBP`、`fromCalendar`、`fromDate`、`fromFictional`

`fromJson`、`fromKa`、`fromMa`、`gregorianCalendar`、`holdersAt`、`holdingsAt`、`humanHistoryProfile`、`indexChronoScale`、`indexClaims`、`indexEntities`

`indexLineage`、`instantMs`、`interiorPoint`、`isCrossFrameLeg`、`isEncodingCheckError`、`isEndpointLeg`、`isLocalizedText`、`isProvenanceDate`、`isTypeOf`、`journeyFrames`

`JsonShapeError`、`julianDate`、`LANGUAGE_TAG`、`languageMatches`、`layerAt`、`layerTimeIndex`、`LEAP_SECONDS`、`ledgerComparisons`、`legControlPoints`、`legLine`

`legProgress`、`legTimeIndex`、`lineageAt`、`lineageDescendants`、`lineageGraphScene`、`lineagePath`、`localeNumber`、`localized`、`localizedOptional`、`makeRef`

`maxDeviationOf`、`measureKey`、`measureValue`、`mergeContentPacks`、`midpoint`、`MODEL_PROFILE`、`NAME_STANDING_LABELS`、`NAME_STANDINGS`、`NAME_VERIFICATION_LABELS`、`namesIn`

`nameStandingLabel`、`nameVerificationLabel`、`outlineContentPack`、`overlaps`、`PACK_MANIFEST_FORMAT`、`panWindow`、`parseContentPack`、`parseContentPackAsync`、`parseRef`、`planarMetric`

`portalEndpoints`、`preferredCalendar`、`preferredUnit`、`PRESENT_YEAR`、`PROVENANCE_CONFIDENCE_LABELS`、`PROVENANCE_CONFIDENCES`、`provenanceFields`、`provenanceOf`、`provenanceProblems`、`provenanceRank`

`rankRegionTopology`、`RECORD_ENCODING_FORMAT`、`refineLine`、`REFINEMENT_RECIPE_FORMAT`、`refineRegionLayer`、`refineRegionLayers`、`refineSegment`、`REGION_ENCODING_FORMAT`、`REGION_TOPOLOGY_FORMAT`、`regionAdjacency`

`regionArea`、`regionAt`、`regionBorders`、`regionBounds`、`regionChildren`、`regionDepths`、`regionHoldersAt`、`regionIndexOf`、`regionLabelPoint`、`regionLayerBounds`

`regionLayerLevels`、`regionLayerRef`、`regionLayerStats`、`regionSphericalArea`、`registryLabel`、`relabelDefinition`、`relabelled`、`relationsOf`、`relationTimeIndex`、`releaseProfile`

`resolveChronoUnits`、`sameRegionGeometry`、`sameRegionLayers`、`sameRing`、`SEARCH_INDEX_FORMAT`、`searchContent`、`searchDocumentsOf`、`serializeContentPack`、`settingProfile`、`SHARED_REGION_ENCODING_FORMAT`

`simplifyRegionLayer`、`simplifyRegionLayers`、`simplifyRegionTopology`、`snapRegionLayer`、`spaceProfile`、`sphericalMetric`、`splitContentPack`、`stampProvenance`、`stitchArcs`、`summarizeCauses`

`taiMinusUtc`、`tallyLinks`、`tdbMinusTt`、`timeSystemOf`、`timeToUnit`、`toAxis`、`toBP`、`topologyAtLevel`、`topologyBorders`、`topologyBounds`

`topologyGeometry`、`topologyStats`、`topologyToLayers`、`typeLineage`、`unitToTime`、`validateContentPack`、`validateContentPackAsync`、`vertexKey`、`visibleChronoBands`、`windowOfYears`

`worldPackFields`、`yearToAxis`、`zoomWindow`

**仅类型**

`AgeBasis`、`AgeInterval`、`AgeUnit`、`AntimeridianSplitOptions`、`AreaRef`、`AttributeDefinition`、`AttributeKind`、`AttributeValue`、`AuditCoverage`、`AuditIssue`

`AuditOptions`、`AuditRule`、`BorderOptions`、`Box`、`BuildTopologyOptions`、`Calendar`、`CauseSummary`、`ChronoBand`、`ChronoIndex`、`ChronoRank`

`ChronoScale`、`ChronoUnit`、`CitationLocator`、`CitationLocatorInput`、`Claim`、`ClaimIndex`、`ClaimLink`、`ClaimNature`、`ClaimRelation`、`Confidence`

`ContentAudit`、`ContentEntity`、`ContentEvent`、`ContentFrame`、`ContentPack`、`ContentProfile`、`ContentRef`、`ContentRegistry`、`ContentRelation`、`DateQualifier`

`Dating`、`DecodedRegions`、`DetailLevels`、`Dispersal`、`DispersalFrame`、`DispersalLeg`、`DispersalSubjectKind`、`DissolveOptions`、`DistanceCellsOptions`、`EdgeInfo`

`EdgeRefiner`、`EncodeOptions`、`EncodingCheck`、`EncodingProblem`、`EntityIndex`、`EntityTypeDefinition`、`EphemerisRef`、`EventKind`、`EventPhase`、`EvidenceTally`

`FieldTarget`、`FieldValidator`、`FilledOutline`、`FormatTimeOptions`、`FrameLink`、`FrameMetric`、`GeometryRecord`、`Hypothesis`、`HypothesisStatus`、`IndexQueryOptions`

`InstantScale`、`JsonCheck`、`JsonOf`、`KnownEventKind`、`KnownLocatorKind`、`KnownParticipantRole`、`KnownPlacementBasis`、`KnownPlacementPrecision`、`LabelledDefinition`、`LedgerComparison`

`LedgerOptions`、`LedgerRow`、`LedgerSort`、`LineageIndex`、`LineageKind`、`LineageNode`、`LineageTree`、`LocalizedText`、`LocatorKindDefinition`、`Measure`

`MergeResult`、`MetricDefinition`、`NameRecord`、`NamesOnlyAllowance`、`NameStanding`、`NameVerification`、`OrdinalCalendar`、`OrdinalEra`、`OutlineOptions`、`PackItemKind`

`PackManifest`、`PackManifestChunk`、`PackOutline`、`PackProblem`、`PackTextPolicy`、`PackValidator`、`Participant`、`ParticipantRole`、`PartitionBlock`、`PartitionCellPath`

`PartitionCells`、`PartitionCellsInput`、`PartitionDistance`、`PartitionMask`、`PartitionSeed`、`PartitionShape`、`PlaceGeometry`、`PlaceLevel`、`Placement`、`PlacementBasis`

`PlacementBasisDefinition`、`PlacementPrecision`、`PlacementPrecisionDefinition`、`PlaceRef`、`PlaceSection`、`PoleSnap`、`ProfileRelabel`、`Provenance`、`ProvenanceStamp`、`RealmInfo`

`RecordEncodeOptions`、`RecordGeometry`、`RefinedLayer`、`RefinementRecipe`、`RefineOptions`、`RefineStats`、`RefineSurface`、`Region`、`RegionAssignment`、`RegionIndex`

`RegionInfo`、`RegionLayer`、`RegionLayerStats`、`RegionRefinement`、`RegionSimplification`、`RegionTopology`、`RegistryRelabel`、`RelationCheckOptions`、`RelationTypeDefinition`、`RelationView`

`RelativeTime`、`RepairAction`、`RepairOptions`、`RepairReport`、`RoundingGuardOptions`、`RouteStatus`、`SameAs`、`ScaleOptions`、`ScanHit`、`ScanQueryOptions`

`ScanSearch`、`ScanSearchOptions`、`SearchDocument`、`SearchHit`、`SearchIndex`、`SearchOptions`、`SearchQueryOptions`、`SeedPartition`、`SeedPartitionOptions`、`ShapeStep`

`SourcePointer`、`SourceRecord`、`SplitOptions`、`TimeAxis`、`TimeAxisMapping`、`TimeIndex`、`TimeScaleMode`、`TimeSystem`、`TimeWindow`、`TopologyBounds`

`TopologyLayer`、`TopologyOptions`、`TopologyProblem`、`TopologyRegion`、`TopologyStats`、`TransformRegionOptions`、`UnionOptions`、`ValidateOptions`、`WorldDefinition`、`WorldFrame`

`WorldOptions`

</details>

<a id="content-model"></a>

### `@dajiaohuang/orbcraft/content/model`

组合 modelProfile 校验引文定位、放置依据、嵌套和相对年代。显式保留未核实项。

`modelProblems(pack: ContentPack, options?: { registry?: ContentRegistry; world?: WorldDefinition; }): PackProblem[]`

<details><summary>展开 53 个导出名称</summary>

**运行时**

`checkOrdinalCalendar`、`citationLocator`、`comparePlacements`、`comparePrecisions`、`eraInterval`、`findSource`、`formatLocator`、`formatPlacement`、`formatRelativeSpan`、`formatRelativeTime`

`formatSourcePointer`、`LOCATOR_KINDS`、`locatorField`、`locatorKind`、`locatorProblems`、`MODEL_PROFILE`、`modelProblems`、`modelProfile`、`modelRules`、`nameRecordsFrom`

`NAMES_ONLY_MAX_LINE`、`placeGeometryProblem`、`placeGroups`、`PLACEMENT_BASES`、`PLACEMENT_DESCRIPTIONS`、`PLACEMENT_PRECISIONS`、`placementAlong`、`placementBasis`、`placementDescription`、`placementLabel`

`placementPrecision`、`placementPrecisions`、`placementRadiusM`、`placePlacements`、`placeSectionProblem`、`placeStacks`、`precisionLabel`、`readsLikeSentence`、`realmTree`、`regionPlacement`

`relativeBounds`、`relativeInterval`、`resolveRelativeTimes`、`sourceLabel`、`sourcePointers`、`textPolicyProblems`

**仅类型**

`FoundPointer`、`NameTableEntry`、`NameTableOptions`、`NestNode`、`PlaceStack`、`RelativeBounds`、`ResolvedTimes`

</details>

<a id="content-days"></a>

### `@dajiaohuang/orbcraft/content/days`

定义历法和年内日期槽，转换日序与时间轴。闰日或节庆日要按具体年份求值。

`createDayCalendar(definition: DayCalendarDefinition): DayCalendar`

<details><summary>展开 20 个导出名称</summary>

**运行时**

`axisToDay`、`createDayCalendar`、`dayEra`、`dayInterval`、`dayToAxis`、`formatDay`、`gregorianDays`、`yearOfEra`、`yearSlots`

**仅类型**

`DayCalendar`、`DayCalendarDefinition`、`DayDate`、`DayDateInput`、`DayEra`、`DayNames`、`DaySlot`、`DayWeek`、`FormatDayOptions`、`LeapRule`

`YearSlot`

</details>

历法的边界在 0.28 开发版中收紧：非整数的时段或年份、超出安全整数范围的日数会抛出 `RangeError`，不再返回 `NaN` 或错误的日期。`formatDay` 指定纪元时，年份必须属于该纪元，例如 BCE 不含第 5 年。闰日这类零长时段只在闰年存在，`yearSlots` 默认不列出，传入 `{empty: true}` 时才列出。

```ts
import { createDayCalendar, gregorianDays } from '@dajiaohuang/orbcraft/content/days'

const calendar = createDayCalendar(gregorianDays)
console.log(calendar.daysInYear(2024), calendar.daysInYear(2023))
```

2024 年为闰年，上例输出 `366 365`。`gregorianDays` 是向公元前延伸的公历，不做历法之间的换算。需要精确索引日期时保存整数日数，不要保存浮点年份。

<a id="content-frames"></a>

### `@dajiaohuang/orbcraft/content/frames`

连接父子坐标系，查询可用的距离度量。仅有方向信息时保留非度量属性。

`frameToParent(child: WorldFrame, parent: WorldFrame, point: LonLat): LonLat | null`

<details><summary>展开 24 个导出名称</summary>

**运行时**

`compareFrameConversion`、`cylindricalChart`、`frameAncestry`、`frameConverter`、`frameMetric`、`frameToParent`、`frameTree`、`nestedLayout`、`nestingTree`、`parentToFrame`

`sectionLayout`

**仅类型**

`CompareFrameOptions`、`CylindricalChart`、`FrameConversionComparison`、`FrameConversionDeviation`、`FrameConverter`、`FrameLink`、`FrameMetric`、`NestCell`、`NestLayoutOptions`、`NestLength`

`NestNode`、`SectionLayoutOptions`、`SectionSides`

</details>

<a id="content-placing"></a>

### `@dajiaohuang/orbcraft/content/placing`

根据方向与文字描述生成位置建议。把依据、误差和原始描述一起保存。

`bearingOf(bearing: Compass | number): number`

<details><summary>展开 17 个导出名称</summary>

**运行时**

`bearingOf`、`expandWhere`、`lineAnchor`、`PLACE_DESCRIBERS`、`placeDescribed`、`placedRef`

**仅类型**

`BuiltInPlaceDescription`、`Compass`、`DescribeContext`、`DescribedPlace`、`PlaceDescriber`、`PlaceDescription`、`PlacedPoint`、`PlaceShorthand`、`PlacingFrame`、`PlacingOptions`

`PlacingResult`

</details>

<a id="content-evidence-chunks"></a>

### `@dajiaohuang/orbcraft/content/evidence-chunks`

将证据正文从目录中分离。按条目加载并在版本变化后更换清单和缓存。

`evidenceBucket(id: string, buckets: number): number`

**运行时**

`createEvidenceLoader`、`EVIDENCE_MANIFEST_FORMAT`、`evidenceBucket`、`evidenceChunkOf`、`splitEvidence`

**仅类型**

`Evidence`、`EvidenceChunkEntry`、`EvidenceLoader`、`EvidenceManifest`、`EvidenceSplitOptions`

<a id="content-search-facets"></a>

### `@dajiaohuang/orbcraft/content/search-facets`

构建筛选维度、组合过滤器并计算计数。将出处过滤与读者可搜索的正文分开。

`facetRefs(facets: SearchFacets, facet: string, value: string): string[]`

<details><summary>展开 28 个导出名称</summary>

**运行时**

`checkedFacet`、`citesFacet`、`facetCounts`、`facetFilter`、`facetOptions`、`facetRefs`、`fieldFacet`、`locatorFacet`、`mergeSearchFacets`、`natureFacet`

`parseSearchFacets`、`placementFacet`、`precisionFacet`、`PROVENANCE_FACETS`、`realmFacet`、`SEARCH_FACETS_FORMAT`、`searchFacetsOf`、`searchFacetsOfItems`、`sourceFacet`、`verificationFacet`

**仅类型**

`FacetContext`、`FacetDefinition`、`FacetItemKind`、`FacetOption`、`FacetOptionsOptions`、`FacetSelection`、`FieldFacetOptions`、`SearchFacets`

</details>

<a id="content-search-index"></a>

### `@dajiaohuang/orbcraft/content/search-index`

只含搜索索引的构建（0.47 起）。构建索引的脚本或工作线程从这里导入，查询已取得索引的页面从 `/content` 导入 `searchContent`，两边不会互相带上对方的代码。`/content` 照旧导出这两个函数，构建结果与从这里导入时相同。

`buildSearchIndex(documents: readonly SearchDocument[], options?: SearchOptions): SearchIndex`

**运行时**

`buildSearchIndex`、`buildSearchIndexAsync`

<a id="content-pack-diff"></a>

### `@dajiaohuang/orbcraft/content/pack-diff`

内容包的差异、补丁与三方合并（0.49）。差异是一串可逆的文档编辑（`DocOp`），报告按条目和字段整理；合并逐字段进行，冲突给出条目、字段和保留的一方。另含通用的 `diffDocuments` 与 `mergeDocuments`，用 `KeyRule` 说明列表按哪个字段对应。

`mergeContentPacks3(base: ContentPack, ours: ContentPack, theirs: ContentPack, options?): PackMergeResult`

<!-- exports:start -->

<details><summary>展开 35 个导出名称</summary>

**运行时**

`DocOpError`、`MERGE_REMOVE`、`PACK_ITEMS`、`PACK_KEYS`、`applyDocOp`、`applyDocOps`、`applyPackDiff`、`diffContentPacks`、`diffDocuments`、`formatDocPath`

`formatMergeConflict`、`getAt`、`hasAt`、`invertDocOp`、`invertDocOps`、`itemOf`、`mergeContentPacks3`、`mergeDocuments`、`sameDocValue`、`summarizeDiff`

**仅类型**

`ApplyOptions`、`DiffOptions`、`DocKey`、`DocOp`、`DocPath`、`DocumentDiff`、`ItemAddress`、`ItemChange`、`ItemChangeKind`、`ItemPatterns`

`KeyRule`、`MergeConflict`、`MergeOptions`、`MergeResult`、`PackMergeResult`

</details>

<!-- exports:end -->

<a id="content-timeline"></a>

### `@dajiaohuang/orbcraft/content/timeline`

可插拔的历法登记表与时间线范围查询（0.49）。自定义历法可设月份、闰日规则、纪元和星期；格式化与解析使用各语言的名称和模板。范围可按轴值或历法单位（年、月、日、纪元）给出。

`createCalendarRegistry(options?): CalendarRegistry`

<!-- exports:start -->

<details><summary>展开 22 个导出名称</summary>

**运行时**

`createCalendarRegistry`、`createTimeline`、`dayCalendarSystem`、`packTimeline`、`rangeDays`、`rangeInterval`、`resolveTimeRange`、`timelineEntries`

**仅类型**

`AxisRange`、`CalendarDate`、`CalendarFactory`、`CalendarFormatOptions`、`CalendarRange`、`CalendarRegistry`、`CalendarSystem`、`CalendarUnit`、`DayCalendarSpec`、`TimeRange`

`Timeline`、`TimelineEntry`、`TimelineMode`、`TimelineQuery`

</details>

<!-- exports:end -->

## 专题与历史资料

- [非分区记录如何建模](../content-0159.md)
- [出处、年代与嵌套](../model-0170.md)
- [地图中的放置依据](../model-0190.md)
- [组合内容规则](../model-0200.md)
- [共享内容层的落地范围](../shared-content-design.md)
