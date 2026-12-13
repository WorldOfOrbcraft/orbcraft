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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="content-hex"></a>

### `@dajiaohuang/orbcraft/content/hex`

创建平顶或尖顶六角网格。用整数环共享边界，用有界多源扩张推算格子归属。

**运行时**

`hexLattice`、`hexPartition`

**仅类型**

`Hex`、`HexOptions`

<a id="content-seeds"></a>

### `@dajiaohuang/orbcraft/content/seeds`

在允许区域内围绕种子生成连续分区。显式设置掩膜优先级和固定地块。

`seedPartition(options: SeedPartitionOptions): SeedPartition`

**运行时**

`seedPartition`

**仅类型**

`PartitionBlock`、`PartitionCellPath`、`PartitionCells`、`PartitionCellsInput`、`PartitionMask`、`PartitionSeed`、`PartitionShape`、`SeedPartition`、`SeedPartitionOptions`、`ShapeStep`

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

`nestRings`、`unionRegionGroups`、`unionRegions`

**仅类型**

`UnionOptions`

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

## 专题与历史资料

- [球面掩膜与多级几何](../geometry-0170.md)
- [从种子生成区域](../geometry-0190.md)
- [分区拓扑验收](../topology-0200.md)
