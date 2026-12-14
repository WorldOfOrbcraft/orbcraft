# 如何解释模拟结果

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

保存输入网格、半径、边界条件、迭代次数与参数。将地形预处理和模拟输出分开存储。

**验收方法**　先用平面和单坡面检查流向，再比较真实样本。示意生物群系不能作为观测记录引用。

## Rust 与 WebAssembly

公开调用方式保持不变。各模块按需编译已内嵌的 WASM，首次调用是同步的。浏览器运行环境需要允许编译 WebAssembly。每个 Worker 独立编译和分配内存。计算量大的任务应由宿主放入 Worker，调用本身不会自动移出主线程。

| 路径 | Rust 负责 | TypeScript 负责 |
| --- | --- | --- |
| 二维浅水、三维环流 | 每个海盆独立的常驻状态、积分、垂向速度 | 校验、外部强迫、快照副本 |
| 水文、示意气候 | 填洼、D8 和 D∞、流量累积、距离和气候场 | 出口判定、轨道采样、河流与流域对象 |
| 引力、天空 | 32 体起的常规批量步进、球面高阶光路 | 小系统、平衡潮、确定性一阶散射 |
| 地形与区域 | RTIN、表面批量合成、等高线扫描、六角扩张、吸附、交叉检测、简化权重和弧段编码 | 投影、环拼接、拓扑修复、属性和时片共享 |

引力仍按天体对精确累加，每步的运算量随天体数平方增长。三维海洋仍采用静力近似。散射的高阶结果是统计估计，比较时固定种子并同时读取标准误。不同数学库可能产生浮点末位差异。

内置六角布局在无掩膜、整数坐标且范围为 8 至 1024 时使用 Rust。自定义邻接或遮罩走原有遍历。表面合成在源图过大、缓冲未对齐或调色表过大时使用流式绘制。批处理会复制输入和结果，短调用和小数据未必更快。

修改 `native/compute/` 后运行 `bun run build:kernels`，同步提交 `src/native/*Binary.ts`。`bun run build:lib` 会核对源码与二进制摘要。`bun test tests/unit/rust-compute.spec.mjs` 用参考实现核对网格、引力、六角顺序、合成像素和时片字节。

## 相关入口

[`./simulation`](guides/world.md#simulation) · [`./simulation/worker`](guides/world.md#simulation-worker) · [`./terrain/grid`](guides/terrain.md#terrain-grid)

<details>
<summary>历史资料 · Simulation: drainage, climate and biomes</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Everything in this document is **illustrative**: a model of an authored world, never a
measurement of Earth or any real body. Results carry `illustrative: true`. Only the
insolation functions are physical formulas; the drainage algorithms are standard but they run
on authored terrain, and the temperature, wind, precipitation and biome fields are simple,
tunable models.

All functions live in the `@dajiaohuang/orbcraft/simulation` entry, in their own modules
(`hydrology`, `climate`, `biomes`, `sphereGrid`), so a page that imports only the older
symbols (`diffuseTerrain`, `reconstructPlateDrift`, `runSimulation`) does not load them.
Grids follow the library convention: rows north to south, bounding nodes included, east-positive
longitude, metres, and an explicit planet radius. A grid spanning exactly 360 degrees wraps across
the antimeridian; its last column repeats the first and every output copies column 0 into it.
No function modifies its input grid.

## Grid geometry

`sphereGridGeometry(grid, radiusM)` gives the area of the cell around each node,
`R^2 * dLon * (sin top - sin bottom)` (cells end halfway to the next node and at the bounds),
east spacing per row (`R * dLon * mean cos(latitude)` over the cell band, finite at the poles)
and north spacing. The areas of the distinct cells sum to `R^2 * dLon_total * (sin N - sin S)`.

## Drainage (`hydrology`)

| Function | Algorithm |
| --- | --- |
| `fillDepressions(grid, options)` | Priority-flood with flat increments (Barnes, Lehman & Mulla 2014, *Computers & Geosciences* 62, Algorithms 2-3). Returns `waterLevel` (lake surface over depressions), `lakeDepthM`, a strictly draining `routing` surface and the `outlet` kind per node. |
| `flowDirectionsD8(surface)` | Steepest descent over eight neighbours (O'Callaghan & Mark 1984) with spherical distances. |
| `flowDirectionsDInf(surface)` | D-infinity (Tarboton 1997, *Water Resources Research* 33(2)); facet sides use the spherical east and north spacings. Gives two receivers, the fraction to the first, and the flow azimuth. |
| `flowAccumulationD8` / `flowAccumulationDInf` | Upstream area in m^2 (each node counts its own cell), optionally times a per-node `runoff` weight; topological order (Kahn). |
| `extractRivers(surface, receiver, accumulation, minAreaM2)` | River segments split at confluences, with Strahler (1957) order, upstream area and mouth kind. `riverLayer` turns them into a `VectorLayer`. |
| `drainageBasins(surface, receiver)` | Basin label per node and one record per outlet (ocean, sink, edge, lowest). |
| `extractLakes(surface, receiver, minDepthM)` | 4-connected filled depressions with level, area, volume, max depth, spill node and an outline polygon in RFC 7946 winding (use `rewindForD3` before d3). |
| `analyzeDrainage(grid, options)` | The whole D8 chain in one call. |

Options (`HydrologyOptions`): `radiusM` (required), `seaLevelM` (default 0; nodes at or below it,
and noData/NaN nodes, are ocean outlets; use `-Infinity` for no sea), `sinks` (nonzero nodes are
authored endorheic sinks: they stay unfilled and end their basin), `openEdges` (default true: the
edge of a regional grid drains out), `flatIncrementM` (default 1e-5 m, only in the routing
surface). A world with no outlet at all drains to its lowest node.

Known limits: lakes are found where the filled surface lies above the input, so authored lakes
that should keep a level below their rim need a `sinks` mask; a lake that encircles a pole has no
correct outline; rivers are drawn through lakes along the routing.

## Insolation (`climate`, physical)

`dailyInsolation(latitudeDeg, solarLongitudeDeg, orbit)` is the 24-hour mean top-of-atmosphere
flux of Berger (1978, *J. Atmos. Sci.* 35, 2362) as written in Hartmann, *Global Physical
Climatology* (2016), eq. 2.15:

`Q = S0/pi (a/r)^2 [h0 sin(phi) sin(delta) + cos(phi) cos(delta) sin(h0)]`,
`sin(delta) = sin(eps) sin(lambda)`, `cos(h0) = -tan(phi) tan(delta)`,
`a/r = (1 + e cos(lambda - varpi)) / (1 - e^2)`.

`OrbitalParameters` are all explicit (no Earth default): `solarConstantWm2`, `obliquityDeg`,
`eccentricity`, `perihelionLongitudeDeg` (solar longitude of perihelion from the vernal
equinox). `solarLongitudeAt(fraction)` solves Kepler's equation; `periodInsolation` averages over
equal slices of the orbit starting at the vernal equinox (period 0 is not a calendar month);
`annualMeanInsolation` is the time mean. Tests hold these to closed forms (`S0/pi` at a tilt-free
equator, `S0 sin(eps)` at a pole at solstice, `S0 sin(eps)/pi` as a pole's annual mean with a
circular orbit, `S0/(4 sqrt(1-e^2))` as the global annual mean) and to a numerical integral over
the hour angle.

## Illustrative climate

`illustrativeClimate(grid, options)` returns per-period temperature and precipitation, their
annual mean and total, the insolation per row, the prevailing zonal wind per row and the distance
to the coast. The model, with defaults:

- Temperature: zonal radiative balance `T = (Q (1 - albedo) - A) / B` (albedo 0.3, `A = 203.3`,
  `B = 2.09` W/m^2, the linear outgoing-longwave fit of North, Cahalan & Coakley 1981), relaxed
  towards its global mean by `heatTransport` (0.6). The seasonal swing about the zonal annual
  mean is scaled from `oceanSeasonality` (0.3) to `landSeasonality` (1) by continentality,
  `1 - exp(-coast distance / continentalityKm)` (800 km). Land above `seaLevelM` cools by
  `lapseRateKPerM` (0.0065). No seasonal lag, no sea ice, no albedo feedback.
- Wind: `windCells` (3) bands per hemisphere alternating easterly, westerly, easterly from the
  equator.
- Precipitation: a zonal profile (wet equatorial belt, wet mid-latitudes, dry subtropics and
  poles) that follows the subsolar latitude by `rainBeltFollow` (0.5), scaled so its global mean
  is `precipitationMmPerYear` (1000), times a moisture factor carried along the row's wind:
  ocean recharges moisture (`rechargeKm` 500), land rains it out (`rainoutKm` 5000), rising
  ground adds rain (`orographicGain` 1.5 per km of rise) and removes moisture (`orographicLoss`
  0.6 per km), leaving a rain shadow downwind. A regional grid receives `edgeMoisture` (1) at its
  upwind edge.

## Biomes (`biomes`)

- `koppenType(monthlyT, monthlyP, summerFirst)` applies the thresholds of Peel, Finlayson &
  McMahon (2007, *Hydrol. Earth Syst. Sci.* 11, 1633, Table 1). The arid group is tested first by
  default; `polarFirst: true` tests the polar group first. `koppenLayer(climate)` needs 12
  periods; months 0-5 are the northern summer half because period 0 starts at the vernal
  equinox. Default colours follow the conventional palette of Beck et al. (2018).
- `whittakerBiome(meanT, annualPcm)` partitions a Whittaker-style diagram with rectangular
  thresholds (`DEFAULT_WHITTAKER_THRESHOLDS`). These are author defaults that approximate the
  diagram, not its published polygons.

Both layers are `ClassLayer`s (class id = index in `KOPPEN_TYPES` / `WHITTAKER_BIOMES` + 1, ocean
0 and transparent) that the existing surface painters draw; colours are replaceable per class.

## Worker

`runSimulation({kind: 'drainage', grid, options})` and `runSimulation({kind: 'climate', grid, options})`
run `analyzeDrainage` and `illustrativeClimate` in the compute worker and transfer their large
arrays back.

## Cost on a 1441 x 721 global grid (quarter degree)

Median of 7 rounds in Bun on a shared machine: fill 148 ms, D8 47 ms, D-infinity 254 ms,
D8 accumulation 32 ms, D-infinity accumulation 45 ms, rivers 35 ms, basins 32 ms, lakes 19 ms,
climate 707 ms, Köppen layer 93 ms, Whittaker layer 25 ms. Retained typed arrays: about 43 MB for
`analyzeDrainage` and 113 MB for a 12-period climate; filling holds about 34 MB more while it runs.

</details>
