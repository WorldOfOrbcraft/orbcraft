# 区域拓扑与离散网格

[全库手册](../README.md) · [集成契约](../integration-contract.md)

先确定格号约定，再把格子转成可绘制边界。下面让一个种子向外扩两圈。

```ts
import { hexLattice, hexPartition } from '@dajiaohuang/orbcraft/content/hex'

const grid = hexLattice({ offset: 'even-q', size: 1 / Math.sqrt(3), yUp: true })
const seeds = [{ hex: { gx: 0, gy: 0 }, value: 'A' }]
const claims = hexPartition(grid, seeds, 2)
console.log(claims.size)
```

无限制时得到 19 格（中心、6 格、12 格）。`size` 是平面外接圆半径，`range` 按邻接步数计算。`q` 是平顶列偏移，`r` 是尖顶行偏移。导入已有编号时同时核对奇偶偏移与纵轴方向。

多源等距时按输入顺序分配，持久化种子顺序才能重现边界。先过滤非法种子，再用第四个参数约束扩张。用整数角点匹配共享边，消去同组内部边后再转为绘图坐标。导出时注明推算方法，保留原始种子与掩膜。

要在同一格网上求路径，或求成本不超过预算的全部可达格，用 `hexRoute` 与 `hexReach`。两者使用同一套 Dijkstra 遍历，同样的输入下路径与 `hexRoute` 逐格相同，包括并列时的选择。`hexReach` 不指定终点，一次遍历给出预算内的全部格子，`cost` 查询任一已结算格子的最小成本。零成本边可能让可达集合无限扩张，因此两者都要求 `maxVisited`，达到上限时 `status` 为 `limit`。

```ts
import { hexLattice, hexReach } from '@dajiaohuang/orbcraft/content/hex'

const grid = hexLattice({ offset: 'odd-q', size: 1 })
const reach = hexReach(grid, { gx: 0, gy: 0 }, { maxCost: 12, maxVisited: 10_000 })
console.log(reach.status, reach.cost({ gx: 1, gy: 0 }))
```

## 检查拼装体能否整体移动（next）

```ts
import {hexLattice} from '@dajiaohuang/orbcraft/content/hex'
import {createHexAssembly} from '@dajiaohuang/orbcraft/content/hexAssembly'

const grid = hexLattice({offset: 'odd-r', size: 1})
const assembly = createHexAssembly(grid, {weight: () => 1, radius: () => 1})
const cells = [{gx: 0, gy: 0}, {gx: 1, gy: 0}]
console.log(assembly.connected(cells), assembly.openSlots(cells).length, assembly.layout(cells).mass)
```

两个格子共用一条边，得到 `true 8 2`。空列表和重复格号都无法通过连通检查。拖动时复用拼装体和原数组，`layout` 按输入顺序返回相对质心的偏移量，旋转与缩放可复用 `createHexAssemblyTransform`，角度用弧度。见[六角格拼装与缓存](../hex-assembly.md)。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="content-hex"></a>

### `@dajiaohuang/orbcraft/content/hex`

创建平顶或尖顶六角网格。用整数环共享边界，用有界多源扩张推算格子归属。

**运行时**

`hexLattice`、`hexPartition`、`hexReach`、`hexRoute`

**仅类型**

`Hex`、`HexOptions`、`HexReach`、`HexReachCell`、`HexReachOptions`、`HexRouteOptions`、`HexRouteResult`

<a id="content-hexAssembly"></a>

### `@dajiaohuang/orbcraft/content/hexAssembly`

对已有格网检查边邻接、可放位置和连通性。每格的权重与半径须为正的有限数，两个读取函数都应无副作用。

`createHexAssembly<T extends Hex>(grid: Grid, options: HexAssemblyOptions<T>)`

**运行时**

`createHexAssembly`、`createHexAssemblyTransform`

**仅类型**

`HexAssemblyLayout`、`HexAssemblyOptions`

<a id="content-seeds"></a>

### `@dajiaohuang/orbcraft/content/seeds`

在允许区域内围绕种子生成连续分区。显式设置掩膜优先级和固定地块。

`seedPartition(options: SeedPartitionOptions): SeedPartition`

**运行时**

`seedPartition`

**仅类型**

`PartitionBlock`、`PartitionCellPath`、`PartitionCells`、`PartitionCellsInput`、`PartitionMask`、`PartitionSeed`、`PartitionShape`、`SeedPartition`、`SeedPartitionOptions`、`ShapeStep`

`partOrder: 'west-to-east'` 把同一区域的多个不连通部分按外环最西的顶点排序，相同时按最南的顶点，再相同则保持输入顺序。它只改变部分的顺序。环的起点也需固定时，同时设置 `ringStart: 'lowest-left'`。默认的 `'input'` 保持原有走访顺序。

<a id="content-seed-distance"></a>

### `@dajiaohuang/orbcraft/content/seed-distance`

使用权重、形变或障碍改变距离规则。应说明权重的意义，并比较边界变化。

`distanceCells(distance: PartitionDistance, options?: DistanceCellsOptions): PartitionCells`

**运行时**

`barrierDistance`、`distanceCells`、`warpedDistance`、`weightedDistance`

**仅类型**

`DistanceCellsOptions`、`PartitionDistance`

<a id="content-antimeridian"></a>

### `@dajiaohuang/orbcraft/content/antimeridian`

将跨日界线的几何拆为可显示片段，区分切割产生的缝与真实边界。

`splitAtAntimeridian(geometry: Polygon | MultiPolygon, options?: SplitOptions): Polygon | MultiPolygon`

**运行时**

`isSeamEdge`、`isSeamStep`、`splitAtAntimeridian`、`splitLayerAtAntimeridian`

**仅类型**

`PoleSnap`、`SplitOptions`

<a id="content-nearest"></a>

### `@dajiaohuang/orbcraft/content/nearest`

查找距离给定位置最近的区域。边界邻近与点在区域内部是两种不同判定。

`nearestRegion(layer: RegionLayer, point: Position, options: NearestRegionOptions): NearestRegion | null`

**运行时**

`nearestRegion`

**仅类型**

`NearestRegion`、`NearestRegionOptions`

<a id="content-transform"></a>

### `@dajiaohuang/orbcraft/content/transform`

在变换非线性边界前加密长边，防止只投影端点后错误连接。

`densifyEdge(a: Position, b: Position, maxSegment: number): Position[]`

**运行时**

`densifyEdge`、`densifyGeometry`、`transformRegionLayer`

**仅类型**

`TransformRegionOptions`

<a id="content-repair"></a>

### `@dajiaohuang/orbcraft/content/repair`

关联共享边，检查舍入损坏，按需修复副本。保留修复前后问题清单。

`linkEdges(edges: readonly (readonly [Position, Position])[]): Geometry | null`

**运行时**

`linkEdges`、`repairRegionLayer`、`roundingGuard`、`roundingGuardWith`

**仅类型**

`RepairAction`、`RepairOptions`、`RepairReport`、`RoundingGuardOptions`

<a id="content-union"></a>

### `@dajiaohuang/orbcraft/content/union`

将相邻分区按组溶解，或用 nestRings 处理外环、洞和岛。前提是环之间没有交叉。

`unionRegions(layer: RegionLayer, ids: readonly string[], options?: UnionOptions): Polygon | MultiPolygon | null`

**运行时**

`linkDirectedEdges`、`nestRings`、`unionRegionGroups`、`unionRegions`

**仅类型**

`NestRingsOptions`、`UnionOptions`

<a id="content-levels"></a>

### `@dajiaohuang/orbcraft/content/levels`

生成多级细节并按视图选择。切换级别时用稳定 ID 延续选择，保留高精度源。

`degreesPerPixel(scale: number): number`

<details><summary>展开 15 个导出名称</summary>

**运行时**

`chooseDetailLevel`、`createDetailLoader`、`degreesPerPixel`、`DETAIL_SET_FORMAT`、`encodeDetailSet`、`recordDetailEncoder`、`regionDetailEncoder`

**仅类型**

`DetailEncoder`、`DetailLevelSpec`、`DetailLoader`、`DetailLoaderOptions`、`DetailSet`、`DetailSetLevel`、`DetailSetOptions`、`RegionDetailOptions`

</details>

<a id="content-sphere-surface"></a>

### `@dajiaohuang/orbcraft/content/sphere-surface`

为适用的几何操作提供球面规则。跨极区或覆盖半球以上时核对绕向。

**运行时**

`sphereSurface`

<a id="geometry-simplify"></a>

### `@dajiaohuang/orbcraft/geometry/simplify`

线条抽稀分平面与球面两组。投影后的屏幕坐标用 `douglasPeuckerWeights`，按平面线段测量偏差。经纬度由 d3 在球面上绘制时用 `sphericalDouglasPeuckerWeights`，它按将被画出的大圆弧测量偏差，单位为度，因此会保留接近极点的平行线等弧所需的点。两组函数都只为每个点算一次权重，之后对每个缩放级别调用 `maskOfWeights` 取阈值。输入数组不被修改。

```ts
import { keptPoints, maskOfWeights, sphericalDouglasPeuckerWeights } from '@dajiaohuang/orbcraft/geometry/simplify'

const weights = sphericalDouglasPeuckerWeights(line)
const preview = keptPoints(line, maskOfWeights(weights, 0.35))
```

上例的容差 0.35 为度。`line` 是经度与纬度的数组。

`sphericalDouglasPeuckerWeights(points: PlanarRing, options?: DouglasPeuckerOptions): Float64Array`

**运行时**

`douglasPeucker`、`douglasPeuckerWeights`、`keepThirdCorner`、`keptPoints`、`maskOfWeights`、`sphericalDouglasPeucker`、`sphericalDouglasPeuckerWeights`

**仅类型**

`DouglasPeuckerOptions`

<a id="geometry-planar"></a>

### `@dajiaohuang/orbcraft/geometry/planar`

平面多边形的面积、环、距离和内部点。输入为同一平面坐标系的坐标。球面边界请按[球面与平面分工](../planar-0230.md)选择实现。

<details><summary>展开 23 个导出名称</summary>

**运行时**

`flatBox`、`flatPointInsideBy`、`flatRingArea2`、`flatRingCentroid`、`flatRingsOf`、`flatRingsOfRuns`、`innerPoint`、`pointInFlatRing`、`pointInFlatRings`、`pointInRing`

`pointInRings`、`pointInsideBy`、`poleOfInaccessibility`、`ringArea`、`ringArea2`、`ringArea2Local`、`ringBox`、`scanlinePoint`、`segmentDistance2`、`signedDistance`

**仅类型**

`FlatRings`、`PlanarRing`、`PoleOptions`

</details>

## 专题与历史资料

- [球面掩膜与多级几何](../geometry-0170.md)
- [从种子生成区域](../geometry-0190.md)
- [分区拓扑验收](../topology-0200.md)
