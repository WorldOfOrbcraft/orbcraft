# Evo × Homo 共用内容层设计（草案）

状态：orbcraft 0.11.0 已实现 `/content`、`/react/content` 与 `/overlays` 的 `drawDispersals`/`drawFootprints`；各站点按 §6 接入。
虚构设定（魔兽、战锤、Stellaris、托尔金）用同一模型，`timeAxis: {kind: 'fictional'}` 声明自己的纪年，内容性质为 `editorial`/`illustrative`。范围：Evo（深时，Ma）与 Homo（人类史，年 BP）共用的事件、迁徙/扩散、谱系、证据与时间轴，
以及 Homo 新增的遗传类群（单倍群、祖源成分、古 DNA 样本）内容。

## 0. 现状对照

| 方面 | Evo | Homo |
|---|---|---|
| 时间 | `startAge/endAge`（Ma），ICS 2026/06 年代表 165 单元 | `older/younger`（年 BP），`shared/time.ts` 对数/线性时间轴，`geological-period` 只是一种 entity |
| 事件 | `EvolutionEvent`（category 含 extinction/climate/dispersal…，无量化字段） | `climate-event`、`environmental-event` entity；`relation` 连接 |
| 迁徙 | category=`dispersal` 3 条，无路线几何 | `migration` 9 条，只有 `places` 点，0 条路线几何 |
| 证据 | `ReferenceRecord` + `EvidenceClaim`（supports/contradicts/contextualizes、页码/图表定位、scientific/editorial） | `Source`（含 locator）+ `sourceIds` |
| 谱系 | 系统树 + `DivergenceEstimate` | 无（taxon 平铺） |
| 坐标 | 化石点为现代坐标，显示时按 CAO2024 古地理帧重建 | 现代 EPSG:4326 |
| 存储 | 静态包 + Neon 核心文档 | Neon（entities/relations） |

两站重叠：第四纪巨型动物灭绝、人属起源与走出非洲、气候事件、地质年代、更新世古海岸。

## 1. 分层与归属

遵守 orbcraft `AGENTS.md`：核心不依赖 React、应用数据库与地球数据集；科学数据、编辑设定、示意模拟分开。

```
orbcraft/content          纯 TS：类型、校验、时间换算、年代表解析、结算量度、扩散几何、内容包读写
orbcraft (overlays)       画布绘制：drawDispersals / drawEventMarkers / 不确定走廊（Painter 接口）
orbcraft/graph            已有 WASM 图核：系统树、单倍群树（alternative 边 = 竞争假说）
orbcraft/react/content    可选 React：<TimeAxis> <EventLedger> <EvidenceList> <DispersalLegend>
Evo / Homo                各自拥有数据与写库；通过“内容包”交换，不共享数据库
```

数据本身（ICS 表、事件、单倍群树）不进 orbcraft，由所属站点产出内容包。

## 2. 共用模型（orbcraft/content）

### 2.1 时间

```ts
/** 规范单位：距 1950 年的年数（a BP），float64；Ma 值 ×1e6，CE 年 = 1950 - year。 */
interface AgeInterval {
  older: number; younger: number             // a BP，older >= younger
  olderUncertainty?: number; youngerUncertainty?: number   // ±a（1σ 或注明）
  basis: 'radiometric' | 'calibrated-14c' | 'stratigraphic' | 'astrochronologic'
       | 'molecular-clock' | 'modelled' | 'historical' | 'editorial-window'
  display?: 'Ma' | 'ka' | 'a BP' | 'BCE/CE'
}
```

- `fromMa`、`fromHomoAge`、`formatAge(interval, locale)`；一律不改写源数据，只做视图换算。
- 年代表：`ChronoScale { id, version, source, units: ChronoUnit[] }`，`ChronoUnit` 沿用 Evo 的 `oid/pid/itp/eag/lag` 语义，`itp` 扩到
  `eon|era|period|subperiod|epoch|subepoch|age|subage`，并允许**并列尺度**：ICS 年代地层、MIS 海洋同位素阶段、区域考古分期
  （如黎凡特旧石器分期）。并列尺度在时间轴上分泳道显示，不混成一棵树。
- `resolveUnits(scale, age)` 返回各层级当前单元；`visibleBands(scale, window, pxPerYear)` 按缩放决定展开到哪一级。

### 2.2 证据（统一 Homo Source 与 Evo Claim）

```ts
interface SourceRecord { id; title; authors?; year?; doi?; url?; locator?; license?; accessed? }
interface ClaimLink { sourceId; relation: 'supports'|'contradicts'|'contextualizes'; pages?; table?; figure?; quote? }
interface Claim {
  id; subject: ContentRef; statement: LocalizedText
  nature: 'scientific' | 'editorial' | 'illustrative'   // 对应 AGENTS 的三类区分
  confidence: 'high'|'medium'|'low'|'contested'; links: ClaimLink[]
}
type LocalizedText = { en: string; zh?: string }
```

Homo 的 `sourceIds + locator` 可无损映射为 `ClaimLink[]`（relation 默认 `supports`），不需改库即可输出。

### 2.3 引用与跨站同一性

```ts
type ContentRef = `${'evo'|'homo'}:${string}:${string}`     // 例 evo:event:k-pg-extinction、homo:entity:out-of-africa
interface SameAs { wikidata?: string; pbdb?: number; col?: string; isogg?: string; glottocode?: string }
```

跨站链接只靠 `ContentRef` 与 `SameAs`，不共享主键。

### 2.4 事件 + 结算量度（“结算看板”通用化）

```ts
interface ContentEvent {
  id; ref: ContentRef; title: LocalizedText
  kind: 'extinction'|'bottleneck'|'radiation'|'origin'|'climate'|'volcanic'|'impact'
      | 'sea-level'|'admixture'|'cultural-transition'|'epidemic'|'dispersal'
  time: AgeInterval; phases?: { id; label: LocalizedText; time: AgeInterval }[]  // 多幕：LOME 两幕、Kellwasser/Hangenberg
  boundary?: { scale: string; unitId: string }                                   // 关联年代表界线
  footprint?: GeoJSON.Geometry; regions?: string[]
  participants?: { ref: ContentRef; role: 'affected'|'survivor'|'radiated'|'source'|'target'|'carrier' }[]
  measures?: Measure[]; causes?: Hypothesis[]; recovery?: Measure[]
  claims: string[]; sameAs?: SameAs
}
interface Measure {
  metric: string            // 'genus-loss'|'species-loss'|'family-loss'|'population-decline'|'duration'|'temperature-anomaly'…
  scope: LocalizedText      // 口径：如“海洋属，Sepkoski 汇编”、“欧亚大型哺乳动物 >44 kg”
  value?: number; low?: number; high?: number; unit: string
  method?: string; claimId: string                       // 没有 claim 就不写这条
}
interface Hypothesis { id; label: LocalizedText; claims: ClaimLink[]; status: 'leading'|'contributing'|'contested'|'rejected' }
```

规则：`EventLedger` 只允许在**同 metric + 同 scope** 的量度之间排序比较，不同口径并列显示但不排名（避免把“海洋属损失”和“种损失”放一起比）。

两站用法：
- Evo：五大 + 中小灭绝、OAE、PETM。
- Homo：Toba（~74 ka，争议性瓶颈）、坎帕尼亚火山灰（~39.8 ka）、Heinrich 事件、新仙女木、8.2 ka、4.2 ka、尼安德特人消失、黑死病（带古 DNA 证据的人口下降）。
- 共享：晚第四纪巨型动物灭绝由 Evo 拥有，Homo 引用同一事件包并叠加人类扩张时间。

### 2.5 迁徙 / 扩散

```ts
interface Dispersal {
  id; ref: ContentRef; title: LocalizedText
  subject: ContentRef
  subjectKind: 'taxon'|'population'|'ancestry'|'haplogroup'|'language'|'culture'|'technology'
  legs: DispersalLeg[]; claims: string[]
}
interface DispersalLeg {
  id; from: PlaceRef | AreaRef; to: PlaceRef | AreaRef; time: AgeInterval
  via?: PlaceRef[]                        // 有证据的中途点（遗址、样本）
  route?: GeoJSON.LineString              // 可选；无则只画端点间示意弧
  routeStatus: 'evidenced-waypoints'|'inferred'|'schematic'
  corridorKm?: number                     // 不确定走廊宽度
  mode?: 'overland'|'coastal'|'maritime'|'unknown'
  frame: 'present-day' | { model: string; ageMa: number }   // 深时扩散须声明板块重建帧
  claims: string[]
}
```

- 渲染（orbcraft overlays）：大圆加密、跨日界线处理、按时间游标推进的箭头、`schematic` 虚线、`inferred` 半透明走廊、
  `evidenced-waypoints` 实线并标出 via 点；路线永远不暗示比证据更精确。
- 深时（Evo）：存现代坐标的证据点，显示时用 orbcraft tectonics 按 `frame` 旋转；Homo 为 present-day，可选叠加古海岸（已有 PaleoMIST/区域海岸线）。
- 共享：人属走出非洲（Homo erectus 由 Evo 和 Homo 共用一条 Dispersal，Homo 拥有）、美洲大交换（Evo 拥有）。

### 2.6 谱系

```ts
interface LineageTree {
  id; kind: 'phylogeny'|'y-haplogroup'|'mt-haplogroup'|'language-family'
  nodes: { id; parent: string|null; label: string; age?: AgeInterval; ageKind?: 'tmrca'|'formed'|'divergence'; claims: string[] }[]
  alternatives?: { id; edges: [string,string][]; claims: string[] }[]   // 竞争拓扑
}
```

由 `orbcraft/graph` 布局；选中节点 → 地图高亮相关样本与 Dispersal → 时间轴跳到其年龄区间（三视图联动组件）。

## 3. Homo 遗传类群内容

新增 kind（Homo `shared/model.ts`，需先与当前 Homo 写入者对齐）：

| kind | 内容 | 关键字段 |
|---|---|---|
| `haplogroup` | Y-DNA / mtDNA 单倍群节点 | 树位置、TMRCA/形成时间区间（`molecular-clock`）、来源树版本 |
| `ancestry` | 祖源成分：WHG、EHG、ANE、安纳托利亚新石器农人、伊朗新石器、草原祖源、东亚北/南等 | 定义样本集、建模方法（qpAdm 等）、时间范围 |
| `ancient-sample` | 古 DNA 个体 | 遗址（现代坐标）、年代（`calibrated-14c` 或考古背景）、单倍群、祖源比例、出版物 |
| `admixture` 事件 | 尼安德特/丹尼索瓦渗入、草原祖源进入欧洲等 | `ContentEvent(kind:'admixture')`，比例与时间均为带 claim 的 Measure |

呈现：
- 时间切片样本地图（按单倍群或祖源着色），配合 Dispersal 推断腿段；
- 单倍群树 ↔ 地图 ↔ 时间轴联动；
- 现代人群频率图单独一层，标注“现今分布，不代表迁徙路线或时间”。

不可省的护栏（写进 claim 校验与 UI 文案）：
- 单倍群 ≠ 人群 ≠ 语言 ≠ 文化 ≠ 族群；单倍群树的 TMRCA ≠ 到达某地的时间；
- 现代频率不能推出古代路线；祖源比例是模型结果，必须带方法与样本集；
- 不使用种族化表述；现代人群数据注意知情同意与发布条款。

候选来源（许可均待逐一核实后再入库）：AADR（Allen Ancient DNA Resource）、PhyloTree（mtDNA）、ISOGG / YFull（Y 树与 TMRCA）、
各原始论文补充表。只用能核对到表格/补充材料定位的数值。

## 4. 内容包（站点间交换）

```
orbcraft.content/v1
{ format, version, producer: 'evo'|'homo', generatedAt, license,
  sources[], claims[], events[], dispersals[], trees[], scales[], checksums }
```

- 生产方构建时导出静态 JSON（如 Evo `/evo/packs/ics-2026-06.json`、`/evo/packs/quaternary-extinction.json`；
  Homo `/packs/hominin-dispersals.json`）。
- 消费方**构建时**拉取并按 sha256 钉住版本（同 vendor tarball 的做法），运行时不跨站依赖。
- `validateContentPack` 校验：区间合法、每条 Measure 有 claim、每个 claim 至少一条 link、ContentRef 可解析、`frame` 已声明。
- 交换计划：Evo → Homo：ICS 年代表、晚第四纪灭绝、更新世气候事件；Homo → Evo：人属扩散、古人类事件（供 Evo 人科节点引用）。

## 5. 共用 UI（orbcraft/react/content，可选依赖）

- `<TimeAxis>`：对数/线性/分段（合并 Homo 的 KNEE 对数轴与 Evo 的分层色带）；多泳道（年代表、MIS、事件标记、扩散腿段）；按缩放逐级展开。
- `<EventLedger>`：结算看板。卡片/表格切换，同口径排序，量度带不确定度条，成因假说证据计数（支持/反对），点击回调交给应用路由。
- `<EvidenceList>` / `<ClaimBadge>`：统一证据呈现（性质、置信度、定位）。
- `<DispersalLegend>`：路线状态图例（证据/推断/示意）。
- 文案由应用传入（不引入 i18n 库），样式用 CSS 变量便于各站主题。

## 6. 分期

1. **orbcraft 0.11**：`content` 模块（类型、校验、时间换算、年代表解析、内容包读写）+ 单测；不含任何数据。
2. **看板与时间轴**：`EventLedger`、`TimeAxis`；Evo 灭绝看板采用；Homo 气候事件采用。
3. **扩散层**：`drawDispersals` + 走廊 + 帧旋转；Homo 9 条迁徙补腿段；Evo 生物地理扩散。
4. **Homo 遗传内容**：新 kind、单倍群树（graph 联动）、古 DNA 样本层；内容包双向交换上线。

## 7. 协调事项

- Evo 当前有 Sol 线程在实现灭绝结算 schema：应让其字段与 §2.4 `ContentEvent/Measure/Hypothesis` 同名同义，后续可零成本迁到共用包。
- Homo 当前有 Sol 线程在补数据：迁徙路线数据按 §2.5 `DispersalLeg` 的 `routeStatus/frame/claims` 收集，即使 schema 尚未落库也可先存在 `data` 字段中。
- 依 `AGENTS.md`，改动 Homo/Evo 前先与其活跃写入者核对。

## 8. 世界实例（0.12.0）

所有站点都是同一模型的实例：`world = 坐标框（frames）+ 时间系统（time）+ 词汇注册表（profiles）`，内容包只装记录。

| 实例 | 坐标框 | 时间系统 | 词汇 |
|---|---|---|---|
| Evo | `earth`（球，6371008.8 m；深时按重建帧显示） | `earthTimeSystem`（Ga/Ma/ka/BCE-CE） | core + deep-time |
| Homo | `earth` | `earthTimeSystem` | core + deep-time + human-history |
| Solar（可选） | 每个天体一个球面 frame | `earthTimeSystem` + 日期 | core + 自定义 |
| 魔兽 / 战锤 / 托尔金 | 平面或球面 frame（可多个世界，传送门腿段跨 frame） | `fictionalTimeSystem`，可多部历法并列 | core + setting + 站点扩展 |
| Stellaris | 银河平面 frame + 母星球面子 frame | 地球日期（版本发行）+ 游戏内历法 | core + setting + release |

扩展方式：站点用 `extendRegistry` 或自己的 `ContentProfile` 增加类型、属性、关系、事件种类、角色、指标和校验器；不改 orbcraft。
区域用 `RegionLayer` 共享边界多边形，邻接由共享边计算并与声明比对，归属随时间由 `RegionAssignment` 表达。

## 9. 精细化与真实天体（0.13.0）

- **区域边界细化**：`refineRegionLayer` 按共享边（与方向无关的端点键）做带种子的中点位移细化。同一条边在两侧区域、父子层与各时间切片中得到完全相同的顶点，分区保持无缝；与其他边或自身交叉的边自动减小位移重试，最终退回直边；`lock` 保留有出处的描摹边。结果带 `refinement.nature = 'illustrative'`，新增顶点是示意细节，不是证据，源图层保持不变。河流、山脊、道路用 `refineLine`，沿边界走时复用该边的细化点。
- **航段**：`routeStatus: 'endpoints-only'` 表示仅两端有证据，只画端点。
- **坐标框**：球面框可标 `radiusStatus: 'unknown'`（体心方向可用，距离不可用）；`inertial` 框（ICRF、ECLIPJ2000 等）承载轨迹而非地点。
- **星历与时间尺度**：`EphemerisRef` 记录 SPK/Horizons/TLE 引用与覆盖期，库只校验不读核；`convertInstant` 在 UTC/TAI/TT/TDB 间换算。

## 10. 分区全流程、内容包工具与交付（0.14.0）

接口清单与实测数字见 `docs/integration-contract.md` 的“Added in 0.14.0”。本节记录设计取舍。

- **数值内核，结果不变**：细化、拓扑检查、邻接与吸附改用数值化的顶点表和边表。单图层细化的顶点与 0.13.0 逐位相同；运算只用结果被精确舍入的操作（不用 `Math.hypot` 这类各引擎实现不同的函数），所以构建机与任何浏览器得到同样的顶点。这是“在浏览器里重放细化”能成立的前提。有一处结果有意不同：`checkRegionTopology` 现在处处把距离小于容差的顶点当作同一个顶点，相邻区域的共享顶点只差容差以内（默认 1e-9）时不再报重叠。
- **多图层一致细化与配方**：`refineRegionLayers` 对所有图层只决定一次每条边。某条边在任一图层里因交叉而减小位移或退回直边，它在全部图层里都如此，时间切片与层级之间不会出现缝隙。结果附带 `RefinementRecipe`：生成参数加上偏离默认值的边。`createEdgeRefiner(recipe)` 按配方重放，得到同样的顶点。站点因此可以只下发未细化的图层和几 KB 的配方。配方之外的几何按默认参数细化，不做交叉检查。
- **弧段拓扑**：`buildRegionTopology` 把区域、父子层级和时间切片共用的边界各存一次（弧段 `i` 正向、`~i` 反向），交点是度数不为 2 的顶点。边界线、按组溶解、简化和编码都在弧段上进行，所以共享边界只处理一次，结果天然无缝。坐标只复制、不修改。
- **显示简化与细节层级**：`rankRegionTopology` 用 Douglas–Peucker 给每个点定一个层级，只删点、不移点，层级之间相互嵌套。任何一级都是合法分区，邻接关系与源数据相同，边界偏离不超过该级容差；删点会让边界相交或让别的顶点落到错误一侧时，把点留下。结果标记 `simplification.nature = 'display'`，源图层仍是记录。
- **紧凑编码**：`encodeRegionLayers` 把弧段存成变长整数步长，区域属性存成 JSON，可附带细节层级。不指定位数时往返无损；指定 `digits` 是显示用的量化，解码后要用 `checkRegionTopology` 复核。在真实图集上的实测：几何部分原始体积降到约 1/18（四位小数），但经 Brotli 传输后整份只比 JSON 小到约 2/5；全精度坐标的无损形式在传输上几乎没有收益；由大量直边小格组成的分区用它不比压缩后的 JSON 小。采用前先在自己的数据上量。
- **空间索引与标注点**：`regionIndexOf(layer)` 惰性建网格，回答点选、框选和包围盒；`regionLabelPoint` 取离轮廓最远的点（不可达极点）。
- **区域绘制器与视图位图**：`createRegionPainter` 按区域和层级缓存帧坐标下的路径，靠画布变换平移缩放，按视口裁剪、按缩放选层级，每条边界只描一次。`createViewRaster` 把画好的地图留作带边距的位图，视图不变时直接复制，移动中跟着平移缩放，盖不住画布时才重画。悬停与选中用绘制器的 `outline` 画在位图之上。球面投影由 d3 每个视图投影一次并缓存。
- **`drawRegions` 的两处行为变化**：路径按图层对象缓存，区域的 `geometry` 对象变了才重建，所以改几何要换对象而不是原地修改；球面投影下按 d3 要求的绕向绘制，逆时针（GeoJSON 约定）的环不再被画成补集。
- **内容包工具**：`auditContentPack` 回答“是否完整”（翻译与正文覆盖、无出处的条目、未被引用的来源与论断、悬空引用、孤立实体、重名、空白文本），与回答“是否合法”的 `validateContentPack` 分工；`buildSearchIndex` / `searchContent` 是可直接存成 JSON 的中英文全文索引；`createTimeIndex` 及各集合的时间索引回答“某个年代有什么”；`splitContentPack` 把内容包切成各自能通过校验的分片，`contentPackManifest` 给出带 SHA-256 的清单和“引用 → 分片”索引，供按内容寻址的缓存使用。
- **目录包**：`outlineContentPack` 给出首屏需要的那一半：每个条目保留名称、别名、摘要、类型、时间、地点、区域、属性、参与方和路线，去掉来源、论断、别的定年、量度、成因、实体正文和关系说明，并标记 `outline: {of}`。四个真实内容包上它是压缩后整包的 14%–41%。`fillContentOutline` 把已取回分片里的完整条目换进去，并报告还有多少条目停留在目录形式。**目录只说明“有这个东西”，不说明证据如何**：目录里空的 `claims` 表示“没带来”，不表示“没有出处”，展示证据前必须先取完整条目。校验只为目录免除“航段必须有论断”这一条，其余规则照常；审计对目录只提示一次。
- **词汇**：`sibling-of`（人物之间，对称）；`located-in` 允许人物；`spaceProfile` 提供天体、探测器、任务、地表特征、发现者及其关系和探测事件类型。`checkRelation` 用与整包校验相同的规则检查单条关系，供起草阶段使用。
- **行程重放**：`journeyFrames(dispersal, fraction)` 按已画长度的比例逐段重放一次行程，用于按叙事进度而非时间轴讲述的旅程。匀速是显示约定，不是对行进速度的陈述。
- **分区的三种交付方式**（按传输量从小到大）：一、下发未细化图层和配方，在浏览器里重放（9.6 万顶点约 4 毫秒）；二、下发细化后图层的编码（四到六位小数，附细节层级），解码后把拓扑和层级直接交给绘制器；三、每个层级各发一个文件，按缩放取用。

未做、留待后续：`EventLedger` 的虚拟滚动；地名译名的结构化类型（哪个译本用哪个名字）；`TimeAxis` 在纪年换算标签上的重叠；各站点自写的性能测量、草稿合并、预渲染与发布脚本的统一。（第一项与第三项在 0.14.1 以另一种方式解决，见 §11。）

## 11. 长列表、长构建、真实内容包上的交付、译名记录、时间切片编码、词中搜索、路径分片预备与视野外剔除（0.14.1）

接口清单与实测数字见 `docs/integration-contract.md` 的“Added in 0.14.1”。本节记录取舍和量出来的结论。

- **分片执行**：手机上的阻塞时间来自长任务，把同样的工作切成 8 毫秒一片就没有长任务。`timeSlicer` 给出 `pause`，在工作单元之间调用；`eachInSlices` 是这样写的循环；`runInSlices` 运行一个在单元之间 `yield` 的生成器，同一个生成器用 `runToEnd` 就是整段执行，所以一份算法只写一遍，两种跑法结果必然相同。
- **让出主线程用消息通道，不用 `scheduler.yield()`**：在 Chromium 里实测 1.2 秒的工作按 8 毫秒切片，消息通道保持 60 帧/秒、定时器照常触发、总耗时只多 1%；`scheduler.yield()` 的续体排在帧和定时器之前，页面只剩 9 帧/秒、定时器一次都没触发；`setTimeout(0)` 每次要等约 4 毫秒，总耗时多 57%（2 毫秒切片时多 232%）。后台构建应当礼让，所以选消息通道。Node 和 Bun 用 `setImmediate`。
- **搜索索引在浏览器里分片构建**：`buildSearchIndexAsync` 与 `buildSearchIndex` 共用同一个生成器，索引逐值相同。四倍降速的处理器上，整段构建是一个 307–578 毫秒的长任务、期间不出帧；分片构建耗时相当、没有长任务、保持 60 帧/秒。词项排序改为按首个编码单元分组后逐组排序，顺序与整体排序相同，中间可以暂停。
- **不要预先生成全文索引下发**：三个真实内容包上，索引 JSON 经 Brotli 后 150–291 KB，而它的文档只有 93–193 KB；桌面上构建只要 50–80 毫秒。只含名称和别名的索引 7–14 毫秒建成、43–71 KB，可以先用它回答名称搜索，全文在搜索框打开后分片补上。
- **看板状态交给宿主**：`EventLedger` 的排序、口径和视图可由宿主给定，并在每次变化时通过 `onStateChange` 收到完整状态，宿主可以把它写进地址栏或与别的组件联动。不给这些属性时行为与标记都不变。
- **长列表逐帧挂载，而不是虚拟滚动**：`progressive` 先渲染前 n 行，之后每帧加 n 行，被选中的行无论多靠后都从一开始就在。虚拟滚动会让页内查找、锚点跳转和读屏器找不到未挂载的行，而看板的行高不固定；逐帧挂载只推迟、不省略，这些都照常可用。`useProgressiveCount` 是它背后的钩子，任何长列表都能用。屏幕外行的布局和绘制用 CSS 的 `content-visibility: auto` 省，不需要脚本。
- **时间轴刻度标签**：按估算的文字宽度去掉会与相邻标签相撞的刻度标签，先保两端，刻度线全部保留。标签本来放得下的轴没有变化。
- **绘制器的标注预筛**：给了 `labelMinSize` 时，包围盒放不下该尺寸标签的区域在计算标注点之前就跳过（内切圆不会比包围盒宽，所以结果不变），大量小区域的首帧不再为它们各付约 0.1 毫秒。
- **分片里的出处跟着引用者走**：`splitContentPack` 的 `chunkOf` 返回 `null` 表示“没有自己的分片”，该条目随引用它的条目进入各自的分片，只有无人引用时才进默认分片。真实图集包上，出处和论断全部归入默认分片时该分片经 Brotli 后有 212 KB；改用 `null` 后 33 个分片中位数 22 KB、最大 31 KB。同一出处被多个分片引用时各带一份，最大的那个包上全部分片合计是整包的 1.17 倍；实测去掉重复出处后中位分片只从 22.0 KB 降到 19.7 KB，所以不另设“共享出处”分片。
- **真实内容包上的交付配方**（四个包，整包经 Brotli 后 86–609 KB）：首屏用目录包（35–124 KB），区域图层另行编码；带索引的清单 6.5–13 KB，用来查某个引用在哪个分片；条目按引用散列进约 32 个桶，中位分片 6–22 KB；打开条目时取它所在的分片再 `fillContentOutline`。
- **译名记录**：实体的 `names` 逐条记录“哪种语言、哪个版本用哪个名字、出自哪里”，页面展示的仍是 `name`。出处分五种：原名（作品写作语言里的名字）、官方译名（版权方自己的译本或本地化）、出版译名（其他已出版译本）、通行译名（广泛使用但没有单一出处）、本站自拟（编辑自己定的，任何出版物里都没有）。官方译名和出版译名必须有论断指向出处，否则校验不通过；本站自拟的名字如实标出，审计逐条列出（`editorial-name`），展示名不在该语言的任何一条记录里时提示（`name-unrecorded`）。这样读者能分清一个中文名是出版物里的还是本站音译的，编辑也有一张待人工定名的清单，不需要另记一份。语言用 BCP 47 标签，简体与繁体（`zh-Hans`、`zh-Hant`）、精灵语（`qya`、`sjn`）各自成条；`<NameList>` 给每个名字加上自己的 `lang`，字体和读屏器按那种语言处理。目录包保留记录但不带论断和备注；分片时记录引用的论断随实体走；搜索能按任何一条记录的名字找到实体。
- **不建索引的搜索与词中匹配**：五个站点各自手写了同一种搜索：把文字折叠（去重音、转小写），把查询按空白拆成词，每个词都要作为子串出现在条目里，名称完全相同的排最前。它们都没有改用库的索引搜索，原因也相同：索引只匹配整词和最后一个词的词首，“rhoud”找不到“Irhoud”，在四个真实内容包上用 1,700 个从名称里截出来的查询去测，索引搜索只找到子串匹配的 37–54%；而几千条的目录本来就不值得为它下发或构建一个索引。`createScanSearch` 就是这种搜索：不建索引，不多下发一个字节，文字在第一次搜索时折叠一次（也可以用 `warm()` 提前分片折叠），一次查询是对全部条目的一遍扫描，在 981–3,529 条、0.03–0.96 MB 文字的真实内容包上中位 0.05–0.30 毫秒，最慢 1.4 毫秒，结果与逐条子串比对在全部 1,700 个查询上一致。排序按每个词的最好匹配计分（字段权重 × 整值相同 4、值以它开头 3、某个词以它开头 2、词中 1），加上名称等于或始于整句查询的加分，同分保持条目原有顺序。索引搜索另加了 `within` 选项，让每个词也能匹配到词中，分数减半，代价是每个词扫一遍词表（0.02–0.19 毫秒）。两者的分工：几千条以内的目录用扫描；正文有几兆、需要毫秒以下响应的用索引。各站点的折叠规则略有不同（有的还去掉标点和空格），所以折叠函数可以替换；排序的层次也不完全一样，改用库的搜索会改变结果的先后，这属于可见变化，由各站点放在开关后面或单独确认。
- **时间切片的分区编码**：一张地图的几十个时间切片里，绝大多数区域与上一个切片相同。原来的编码（`orbcraft.regions/v1`）只让弧段共享，每个切片的每个区域仍各写一遍属性和弧段引用：在一份 66 个切片、12,888 个区域的真实图集上，文件头的 JSON 占了 3.46 MB 里的 2.96 MB，解码还要给每个区域各造一份几何。新的存法（`orbcraft.regions/v2`）把不同的记录（去掉环的区域）和不同的形状（弧段引用加几何类型）各存一次，每个切片的每个区域只是两个编号；解码时同一形状只造一份几何，由各切片共用。同一份数据：原始 3,460 KB → 369 KB，gzip 后 383 → 108 KB，解码约 20 → 2 毫秒，内存里的几何对象 12,888 → 830 个。Brotli 后两种都是 97 KB：Brotli 的窗口够大，本来就能找到相隔很远的重复，所以这项改动省的是解码时间、内存和 gzip 体积，不是 Brotli 体积。站点自己手写的编码（文件里还带每个切片的邻接表）是 691 KB、gzip 122 KB、Brotli 96.5 KB、解码 6.7 毫秒。没有重复的图层仍按原格式逐字节写出，已发布的文件不变；`version` 可以指定格式。代价有两条：解码出的区域共享几何对象和记录里的 `name`、`properties`、`claims`，要改先复制；0.14.0 读不了新格式。
- **分区路径的分片预备**：两个图集站点的报告指向同一处：手势停下后的那一帧要 200–250 毫秒，时间全花在把每个区域重新投影成路径上（旋转式的投影一动，所有路径都要重算），填色描边只占小头。`warmRegionPaths` 把这部分工作按时间片提前做完，放进 `drawRegions` 本来就有的“每个图层、每个投影一份”的路径缓存，随后那次绘制只剩填色、描边和标注。画出来的像素与直接调用 `drawRegions` 完全相同（浏览器测试逐像素比对），所以不需要开关。在 576 个区域、76,524 个顶点的图层上，四倍降速的处理器：一次画完是一个 326–374 毫秒的长任务，期间不出帧；先分片预备则同样的工作摊在 22–24 帧里、没有长任务，之后的绘制 57 毫秒。宿主的用法是：手势期间继续显示原来的画面（位图或粗图层），手势结束后预备，返回 `true` 再画；期间视图又变了它返回 `false`（缓存已被新的绘制或投影的原地修改作废），对新视图重新预备即可，`signal` 可以中途放弃。缓存按图层对象存，所以要传将要绘制的那个图层对象，每次新建一个裁剪后的图层对象就用不上它。剩下的 57 毫秒是画布的光栅化，不在这个函数的范围内。
- **视野外的区域不再投影**：球面投影下，d3 对每个区域都要走完旋转、裁剪、重采样、投影，看不见的区域也一样，最后在裁剪矩形处被丢掉；两个图集站点为此各写了一个“把视口四边反投影成经纬度框、先筛一遍再画”的函数。现在 `drawRegions`、`warmRegionPaths` 和 `createRegionPainter` 自己做这件事：每个区域算一次球冠（中心加角半径，按几何对象缓存，时间切片之间共用），每个视图算一次“能看见什么”：投影的裁剪圆（地球仪的背面），以及裁剪矩形 `clipExtent` 在球面上的范围（把矩形边界上 64 个点反投影回球面，取包住它们的球冠，再按相邻点的最大间距放宽）。区域的球冠与之不相交就不投影，直接给一条空路径，这正是 d3 裁剪后的结果，所以画面逐像素不变，不需要开关。实测：576 个区域、76,524 个顶点的图层，全部在视野内时一帧 39 毫秒（与原来相同），放大 4、12、40 倍时 20、3.9、1.2 毫秒，原来是 35、32、32 毫秒；球冠每个图层只算一次，约 6 毫秒。
  “逐像素不变”是靠随机视图测出来并逐条补齐规则的，不是推出来的：九种 d3 投影、1 到 60 倍缩放、任意三轴旋转、带 `angle` 和 `reflectX`、裁剪矩形小于画布，共 16,200 个视图，图层里专门放了绕极一圈的环、跨反子午线的环、洞在外面的多边形、8 字形、退化成点和线的环。测试先后抓出三类不一致，都来自 d3 判断“多边形的内侧是哪一边”的方式：它从裁剪起点和旋转后的两个极点出发数环绕与穿越，所以（一）球冠可能含有这三个点之一的区域、（二）跨过裁剪圆或旋转后反子午线的区域（d3 要把它切开再接上；刚好擦过裁剪圆时 d3 自己会接错方向，把整个视口填满）、（三）环绕面积不是顺时针为主的区域（d3 把它读成“地球的其余部分”），都原样交给 d3，它画对画错都与原来一致。面积用球面三角形求和而不是平面近似，8 字形这类自交的环才不会判反。裁剪矩形伸出地图之外（比如整幅世界地图放在更宽的画布里）、既没有 `clipExtent` 也没有裁剪圆、或者投影用了自定义裁剪时，不剔除任何区域。
  对宿主的含义：把 `clipExtent` 设成画布（`createProjection` 本来就这样做）就自动生效；已经自己先筛再画的站点可以改为把整个图层交给库，这样路径缓存按图层对象命中，`warmRegionPaths` 也用得上。绘制器在球面投影下同样剔除区域和边界弧，并且不再给地球仪背面的区域放标注（以前会镜像画到正面，这是修正，属于可见变化；目前没有站点在球面投影下用绘制器）。
- **审计里的外部引用与起草期的关系检查**：互相引用的内容包（事件包引用实体包、参与者指向外部名录）在审计里会报出一批“未定义的引用”，其实是有意为之。`auditContentPack` 的 `external` 接受一个判断函数，命中的引用计入 `totals.externalRefs`，不再列为 `dangling-ref`；不给就和原来一样。`checkRelation` 按整包校验的规则只管类型，不管两端是否存在（另一端可能在别的包里），起草阶段常常正好相反，所以加了两个默认关闭的选项：`knownEnds`（两端都必须是手头已有的实体）和 `distinctEnds`（不能自己指向自己）。它们不属于整包校验。
- **入口瘦身**：`/content` 原先为了一个 `sha256Hex` 经由 `/data/verified` 连带加载校验下载、流和并发三个模块，现在直接取自 `sha256` 模块，少加载 34 KB 脚本（gzip 后 11 KB）。

未做、留待后续：各站点自写的草稿合并、预渲染与发布脚本的统一（跨站加载测量已有 `bun run perf:sites`）；事件、区域和谱系节点的译名记录（目前只有实体）；服务端的熔断与快照回退辅助；`createRegionPainter` 在球面投影下的分片预备（目前只有 `drawRegions` 的路径可以分片预备）；能跟随旋转的手势位图（`createViewRaster` 目前只在投影做平面移动时复用位图）。

## 12. 平面坐标框下画布外的区域不再投影（0.14.2）

0.14.1 的视野外剔除只对球面投影生效：球面投影自己有裁剪圆和裁剪矩形，区域落在外面就是一条空路径。平面坐标框（`planeFrameProjection`，也就是 `geoIdentity`）自己什么都不裁，所以每换一个视图，`drawRegions` 仍然把每个区域都投影成路径，哪怕画布上只看得到其中几个。三个图集站点的银河图、平面地图都是这种情形，有的为此自己写了“先按视口筛一遍”的函数。

- **做法**：`drawRegions` 从它绘制的那个上下文读出画布（画布尺寸经当前变换换算到投影输出的坐标里，所以设备像素比、带边距的位图的偏移都算在内），区域的外包框经投影落在“画布向外放宽半个最粗笔宽（选中区域的 2.5 倍；斜接时再乘 `miterLimit`）加两个设备像素”之外，就不投影，给一条空路径。完全落在投影的 `clipExtent` 之外的区域与球面下一样处理（d3 本来就产出空路径）。不记“上一次的画布是什么”：每次绘制重新判断，所以同一个图层对象可以画到大小不同的画布上，上一次没建的路径，下一次看得见时再建。
- **标注**：标注画在 d3 算出的投影后质心上，而这个点不一定在区域上。各部分绕向相反的多部件区域、自交的环、洞在外面的多边形，质心会落到区域旁边；面积互相抵消的环，质心落在舍入误差决定的地方。所以被剔除的区域的标注要单独判断：标注点等于平面质心经投影搬过去的位置，d3 在远离原点处求和会有舍入误差，这里给了一个误差上界（按最远坐标、环的总长、边数、面积推出来，再放大八倍）；文字的宽高用上下文当时的字体量出来（字体加载完成后会重新量）。这样判断不了的（面积几乎抵消、离原点很远的极小区域、被裁剪矩形切到的区域），照旧让 d3 算，看得见就画。
- **不剔除的情形**：上下文带阴影或滤镜；合成方式会在图形之外也改写画布（`copy`、`source-in`、`source-out`、`destination-in`、`destination-atop`）；上下文没有 `getTransform`；投影用了自定义裁剪（`postclip`）或者不是可调用的函数；区域被裁剪矩形切到。样式里的 `unculled: true` 可以要求照旧建出每条路径（返回的路径要拿到别的画布上用，或者要在画布之外拾取时）。
- **对宿主的含义**：什么都不用改。返回的列表里，被剔除的区域带一条空路径，`pickRegion` 因此只会拾取到画布上的区域。原来自己先筛再画的站点可以改成把整个图层交给库：路径缓存按图层对象命中，`warmRegionPaths` 也才用得上；它新增的 `view` 选项只预备某个视图需要的路径。
- **“逐像素不变”是怎么确认的**：参照是在一个“读不出任何信息”的投影下画出来的（库对它不做任何剔除）。随机视图 19,800 个（另有测试套件里的 360 个）：1 到 60 倍以及最高 18,000 倍缩放、镜像和旋转的坐标框、缩放 0.5 到 3 倍并带偏移和旋转的上下文、0.3 到 9 的笔宽、1 到 10 的斜接限制与圆角和斜角连接、选中与悬停、两种字体的标注、小于、等于和三倍于画布的裁剪矩形；图层里专门放了斜接尖角从画布外伸进来的尖刺、很长的名字、标注点不在区域上的形状、没有面积的环、坐标不是数的环。画面逐字节相同，返回的区域相同，112,000 个点上拾取结果相同。
  之后把每条规则逐一故意削弱再跑（不留笔宽、不算斜接、不算标注宽度、当作“标注点一定在外包框里”、裁剪矩形偏六个像素、被裁剪矩形切到的也剔除、上一张画布的剔除结果沿用、无视上下文的变换），测试对每一种都报错。只有“抗锯齿的两个设备像素”这一条削掉后测不出差别，它是保险用的余量。涉及 d3 的三条规则另用单元测试直接对照 d3：外包框在裁剪矩形之外时 d3 不产出任何东西；在矩形之内时原样通过；标注点在给出的误差界之内（44,000 组形状和视图，离原点最远到 1e9 像素，最大误差只用到上界的 0.07%）。
  这个过程先后抓出两处想当然：一是“标注点一定在区域的外包框里”，对绕向不一致的多部件区域不成立；二是“裁剪只会让图形变小”，d3 的矩形裁剪遇到没有面积的环被裁剪边切到时，会输出整个裁剪矩形。前者改成上面的预测加误差界，后者改成“被裁剪矩形切到的一律交给 d3”。
- **实测**（576 个区域、76,524 个顶点，换一个视图后的一帧）：全部在画布内 14.4 毫秒（照旧全建是 14.7）；放大 4、12、40 倍时 3.2、1.0、0.6 毫秒，全建是 6.1、3.7、3.4；每个区域都带标注时 3.8、1.5、0.9 毫秒，全建是 9.7、8.2、7.6。

- **绘制器的同类缺口**：`createRegionPainter` 在平面框下本来就按视口筛选，但边界和 `outline` 的描边只看外包框，没有给笔宽留余地：紧贴画布外沿（半个笔宽以内）的边界整条不画，而它的描边本应有一半露在画布里（6 像素的笔就是沿画布边缘 3 像素宽的一条）。现在按“半个笔宽加两个设备像素”放宽后再筛。哪些区域算“在视野内”（因而被填色、标注、计入 `regions`）没有变。测试把同一次绘制整体下移 100 像素画到更高的画布上，与紧贴边缘的那次比较。

未做、留待后续：线状要素和点状要素的同类剔除（目前只有分区）。

## 13. 视图位图只在它确有画面的地方复用（0.14.2）

`createViewRaster` 把画好的地图存成一张比画布大一圈（每边四分之一）的位图，手势进行中把它平移、缩放着显示。这有个前提：`paint` 把留边也画满了。带裁剪矩形的投影不满足这个前提：投影不会画到裁剪矩形之外，而 `createProjection` 恰好把裁剪矩形放在画布边缘（站点给平面坐标框也可能这样设），于是这种视图的位图留边是空的，库却照样把它当成有画面来移动和缩小。

- **表现**：裁剪在画布上的平面框，拖动时新露出来的条带是空的（420×300 的画布拖 40×24 像素后空白占 16%，拖 100×4 像素后占 24%）；缩小时缩小后的画面外面围着一圈空白（缩到 85% 时占画布 26%，75% 时 42%），直到手势结束。Arda 的主程在本轮自己把裁剪矩形放宽后才用位图，也是撞到了同一件事。
- **做法**：
  1. 位图记下它是在哪个裁剪矩形下画的；复用前检查“画布需要显示的部分”换算回旧视图后是否落在那个矩形和位图之内，不满足就重画。
  2. 手势中需要重画、且这一帧相对上次绘制只是平面内的移动（平面框的拖动、旋转投影绕中心的缩放）时，重画会给后面的帧留余地：裁剪矩形贴着画布边缘（或在其外）的那几条边，被临时移到位图边缘之外（再多留 16 个设备像素给闭合线的笔宽），`paint` 结束后恢复，`paint` 抛错也恢复。所以 `paint` 必须用传给 `draw` 的那个投影对象来画。
  3. 帧与帧之间投影被旋转（地球仪式的拖动）时不留余地：这种帧没有位图能跟上，多画一圈纯属浪费，仍与以前一样只画画布。
  4. 静止视图永远按投影原样绘制，与直接绘制逐像素一致，包括裁剪矩形切过区域时沿画布边缘画出的那条闭合线；带余地画出来的位图不会被拿来当静止帧。手势进行中那条线在画布之外，看不到。
  5. 裁剪矩形在画布内部（自带边框的小图）时不放宽；移动或放大着显示的位图会被裁到这个矩形内，不会画到框外。
- **不受影响的情形**：没有裁剪矩形的投影（`planeFrameProjection` 默认如此），以及自己已经把裁剪矩形放宽的站点。
- **代价**：静止之后的第一帧手势现在要画一次（以前是一张带空白条的拷贝）；之后裁剪在画布上的平面框拖动 30 帧（每帧 8×3 像素）只画 3 帧，其余是移动位图，且任何一帧都没有空白像素；分二十帧缩小到一半只画两帧。
- **如何确认**：测试对每一步都与“直接画一遍”比较三样：该有画面却空着的像素、不该有画面却画了的像素、离画布边缘两像素以内之外的可见差异；并逐条削弱规则（不看裁剪矩形、不留余地、旋转时也留余地、静止帧也留余地、静止帧照抄带余地的位图、不裁到矩形内、不恢复裁剪矩形、不给笔宽留余地、裁剪矩形在画布内时仍要求整张画布）确认测试会报错。

顺带量过、没有做的一件事：**让位图跟随旋转**（Warhammer 和 Homo 的主程都提到旋转投影下手势位图用不上）。位图只能做平面仿射变换，而旋转后的画面不是旧画面的仿射像。按“最佳仿射拟合在画布上的最大偏差不超过半个像素”算，一张位图能跟随的拖动距离（1200×800 画布，像素）是：正射投影 z4 约 4、z5 约 20、z6 约 81、z7 约 328；等地球（纬向拖动）z4 约 1、z5 约 5、z6 约 23、z7 约 92；自然地球与之相近；墨卡托在任何缩放下都是精确的平移。Azeroth 的缩放上限是 4.4，Warhammer 的细节档位到 4.15，在这个范围内一张位图连一帧拖动都跟不上；只有地球尺度地图放大到 z7 以上才有明显收益。所以没有做，旋转拖动的出路仍是降低每帧的绘制成本（视野外剔除、绘制器、手势中的细节档位）。

## 14. 包按源模块逐个输出（0.14.2）

以前构建出来的包是“每个入口一个文件，外加几个入口之间共用的文件”：`/content` 的 201 个导出几乎都在 `dist/content.js` 这一个文件里。打包器摇树时可以丢掉文件里没用到的函数，但**一个文件只能放进应用的一个代码块**：应用在首屏静态引用入口里的任何一个名字，这个文件里应用用到的所有东西（包括它本来打算稍后才懒加载的那些）就都跟着进了首屏。

- **站点报告**：Stellaris 首屏只要引用 `/content` 的一个函数，懒加载的搜索代码就被打进入口（入口 gzip 96 → 110 KB），只好把整个条目页挪出入口；Warhammer 静态引入 `createScanSearch` 会让首屏从 100.9 涨到 121.9 KiB，只好改成按需加载并建议库单开一个小入口。两边都是在绕同一件事。
- **做法**：构建时保留模块边界（`preserveModules`），`dist` 里每个源模块一个文件，放在与 `src` 相同的目录下；49 个入口的文件名和导出都不变，入口文件本身只剩“从各模块引入再导出”。于是应用的打包器可以把每个模块放到真正用它的地方。没有另开小入口：那样每发现一处就要加一个入口，而按模块输出一次解决所有入口。
- **站点要做的事**：不改任何导入，用新包重新构建即可。前提是打包器遵守 `package.json` 里的 `"sideEffects": false`（包一直有这个声明）。入口之外的那些文件不是接口，只能从 `exports` 列出的路径导入，和以前一样。
- **实测**（三个小应用，分别用 Vite 8/Rolldown 和 Azeroth、Arda 所用的 Vite 7/Rollup 对新旧两种布局各构建一次，压缩后的首屏脚本，括号里是 gzip）：
  - 首屏要世界和坐标框，之后才要搜索、审计、拓扑和细化：45.4（17.7）→ 13.3（5.4）kB；Vite 7 下 45.2（18.3）→ 12.8（5.3）。
  - 首屏要 `createScanSearch`，之后才要内容包和分区工具：73.4（27.0）→ 4.9（2.4）kB；Vite 7 下 72.8（28.1）→ 4.5（2.3）。
  - 首屏要文本、时间和关系，之后才要搜索和台账：7.1（3.1）→ 5.9（2.6）kB；Vite 7 下 17.5（8.0）→ 5.4（2.5）。
  离开首屏的部分进了稍后加载的那一块，两块合计与以前相同或略小。把打好的 tarball 解到一个应用的 `node_modules` 里、经 `exports` 解析再构建，结果与上面逐字节相同。
- **代价**：不经打包器、直接整入口导入的进程要多读一些文件：全新的 Node 进程导入整个 `/content` 从 17 毫秒变成 27 毫秒，Bun 下从 9.2 变成 10.6 毫秒。包里的脚本从 77 个变成 141 个，tarball 从 734 kB 变成 754 kB。
- **随之而来的三个风险，都有测试守着**（`tests/unit/package-layout.spec.mjs`）：
  1. 依赖里的模块会被写到输出目录下一个叫 `node_modules` 的文件夹里（MapLibre 的 worker，以 data URL 形式保留），而 npm 打包时会丢掉这种文件夹，所以改写到 `vendor/` 下。
  2. worker 是用“相对于启动它的脚本”的 URL 启动的，脚本现在可能在子目录里；测试检查每个这样的 URL 都指向包里存在的文件。
  3. 文件之间如果互相引用，求值顺序会取决于应用先加载哪个入口；测试要求文件之间没有环（现在是 0 个）。
  另有一条测试直接守着这次改动的目的：`earthWorld`、`createScanSearch`、`localized` 等名字各自需要的文件里，不包含搜索、内容包校验、拓扑、细化这些“稍后才用”的模块所在的文件。这条测试在旧布局上是失败的。
- **只引入一个名字时应用实际得到多少**（Vite 8 构建并压缩，括号里是 gzip；打包器在文件内部还会继续摇树，所以比“模块及其依赖”的总和小得多）：`buildLedger` 0.9（0.5）kB，`outlineContentPack` 1.9（0.8），`createScanSearch` 3.0（1.5），`splitContentPack` 3.7（1.5），`searchContent` 3.9（1.9），`decodeRegionLayers` 4.1（1.5），`mergeContentPacks` 4.3（1.9），`fillContentOutline` 5.5（2.3），`createRegionIndex` 5.9（2.5），`auditContentPack` 10.5（3.6），`earthWorld` 11.4（4.5），`validateContentPack` 和 `parseContentPack` 约 35（12.7）。首屏常用的那几个都只有几 kB，不需要再往下拆；唯一的大块是内容包校验，它本来就该只在读入整包的地方用。

## 15. 各站第三轮报上来的几处缺口（0.14.2）

七个站采用 0.14.1 之后各自报了库的缺口。大的一处是包的布局（§14），其余几处都小，放在这里。

- **大纲可以不带实体的地点和关系**（Arda）。Arda 的大纲去掉分区后仍有 207 kB（gzip），和它原来的整块内容一样大，所以首屏没有用大纲。量下来 1,453 kB 的大纲里，实体的 `places`（带历史的地点）占 369 kB，2,554 条关系占 550 kB，实体摘要占 110 kB。`outlineContentPack` 新增 `places: false` 和 `relations: false`：去掉关系是 168 kB（gzip），再去掉地点 135 kB，连摘要也去掉 79 kB（Brotli 后 52 kB）。大纲照样通过校验；`fillContentOutline` 用分片把完整实体（含地点）放回原位，把分片里的关系接在大纲自己的条目后面，全部分片到齐后与原内容包没有差别。没有关系的大纲答不出“它和谁有关”，没有地点的大纲不能把实体画到地图上：只去掉首屏确实不显示的东西。
- **整数年份不再经过 `Intl.NumberFormat`**（Arda 量到 `TimeAxis` 第一次创建 `Intl.NumberFormat('zh-CN')` 在四倍降速的手机档上约 32 毫秒）。库里只有两处用到它，都是给年份加千位分隔符，区域只有 `en-US` 和 `zh-CN`。非负整数现在直接三位一组，只有带小数的年份才创建格式化器。两个区域各 240 万个数（0 到 200 万逐个、2 的各次幂附近、随机到 2^53）与 `Intl.NumberFormat` 的输出逐个相同，负数、负零、小数、非数和无穷仍走原路径。只显示整数年份的页面从此一个格式化器也不创建，格式化本身快 4 到 8 倍。
- **`createScanSearch` 每个词只在全部文本里找一次**（Homo、Azeroth、Warhammer 都报它比换掉的手写循环慢：Azeroth 每次查询 0.058 → 0.18 毫秒，Homo 0.14 → 0.18 毫秒）。原来每个文档的每个值各存一个字符串、每个词对每个值调用一次 `indexOf`，1,800 个条目就是 9,600 次调用，而绝大多数值里根本没有要找的词。现在把折叠后的值首尾相接成一个字符串（含 Latin-1 以外字符的值另成一串，因为引擎对它们用双字节存储），一次 `indexOf` 直接跳到下一个含有该词的值；按偏移表定位它属于哪个值、哪个文档、哪个字段，打分规则原样不变。跨过值边界的匹配（自定义折叠可能在词里放进换行）按偏移排除。
  - **结果不变**：与旧实现对照 308,686 次查询（8 种折叠，其中有会在词和值里放进换行、删空格、截断的；权重含 0、负数和非数；自定义标注字段；种类筛选和条数上限），命中、分数、字段、顺序全部相同。测试套件里另有一份“逐个值查找”的对照实现，12 条规则逐条削弱后 10 条被测试抓到，另外两条是纯性能规则（宽字符的词不必去窄文本里找）和一条冗余的保护条件。
  - **实测**（V8，1,800 个条目、9,600 个值、24.2 万字符，每次查询微秒，前 → 后）：找不到的词 192 → 46；45 个文档命中的词 254 → 154；中文词 250 → 134；按键入顺序的名称前缀 376 → 262；每个文档都有的单个字母 551 → 475。JavaScriptCore 下依次是 162 → 28、175 → 60、227 → 81、273 → 164、525 → 485。带正文的 3,000 个条目（326 万字符）只快 1.2 到 1.9 倍，因为那里的时间花在读文本本身。
  - **代价**：第一次搜索（折叠全部文本）每一万个值多约半毫秒（上面的目录 5.4 → 6.0 毫秒），用 `warm` 提前折叠的不受影响。占用内存反而少了：上面的目录一个搜索对象 1,291 → 443 kB。
  - **量过、没有做的**：给拉丁字母和中文写专门的折叠。带重音的拉丁文能快 2 到 2.6 倍，中文在 V8 下快 25%、在 JavaScriptCore 下反而慢 35%，而各站的目录以中文和不带重音的英文为主，收益接近零。
- **`createScanSearch` 可以按整句查找**（Solar：它原来的搜索把整个查询连同空白当作一个短语匹配，换成扫描搜索后只好先把空白挪到私用区、折叠时再挪回来，才保住原来的语义）。`search(query, {phrase: true})` 不再把查询按空白拆成词，而是把整个查询（去掉首尾空白、整体折叠）当作一个词去找：“old town” 只命中同一个值里两个词相连且顺序相同的条目；查询内部的空白必须与值里折叠后的空白一致（默认折叠把不换行空格和全角空格都变成普通空格）；按一个词计分，名称等于整句的排最前。测试里的逐值对照实现同样支持整句，随机对照新增两组整句查询。
- **Solar 量过的大纲字段**：它用 Proxy 记录了时间线实际读取的字段，大纲 35.5 kB（Brotli）里时间线不读的有 11.1 kB，任何页面都不读的有 7.4 kB。其中最大的两块是坐标框的 `label`、`nature`、半径和轴（3.6 kB）与星历引用的 `kind`、`target`、`center`、`frame`、`coverage`（1.2 kB），这些是格式的必填字段，去掉后的大纲就不再是一个通得过校验的内容包，而“行星半径必须显式给出”也是本库的原则，所以没有为它们加选项。实体的地点可以用上面的 `places: false`；`sameAs`、别名和属性各站都有页面在读，仍然留在大纲里。
- **两条交付说明**：`encodeRegionLayers` 写出的是二进制文件，静态托管只压缩文本类型，`.bin` 会原样下发（Arda 第一次测量因此多传了约 270 kB）。构建时自行压缩，用 `/data/stream` 的 `readMaybeGzip` 读取即可，它能分辨“仍是 gzip”和“托管已经解过”两种情况。另外，只要有记录或形状被多个区域共用，默认写出的是 v2，0.14.0 读不了；需要文件逐字节不变或还有旧读者时传 `{version: 1}`（Azeroth 升级时就是这样处理的）。
- **核对过、不需要改库的**：
  - Evo 报“`splitContentPack` 的每个事件分片都带着时间标尺（最大 59.8 KB）”。按它的调用方式实测，59.8 KB 的标尺只在 `default` 分片里，各事件分片带的是 1.0 KB 的时间轴定义加事件本身和它的证据（3 到 14 KB）。站点从分片里只取 `claims` 和 `sources` 是三行代码的事，库不用加选项。
  - Azeroth 报“d3-geo 整个被 `/content` 拖进入口”。这是 §14 的同一个原因：0.14.1 里共用的内部文件同时装着入口要用的函数和要用 `geoPath` 的函数。按模块输出后，`/content` 里只有 `dispersal` 和 `world` 两个模块引用 d3-geo（`geoCentroid`、`geoDistance`、`geoInterpolate`），不再连带投影和路径。
  - Azeroth 查出的 Windows 与 Linux 末位差异不在本库：Bun（JavaScriptCore）在 Windows 上的 `Math.hypot` 等于 `sqrt(x*x+y*y)`，在 Linux 上多数是正确舍入的结果，`Math.sin` 也差末位。Node（V8）的 `Math.sin` 两个平台一致（在本机验证：与报告里的 Linux 值相同），`Math.hypot` 则与 Windows 的 Bun 相同。结论是：要跨平台逐字节一致，距离用 `Math.sqrt(dx*dx+dy*dy)`（IEEE 规定了精确结果），三角函数要么固定在一个平台上生成数据，要么不依赖末位。
