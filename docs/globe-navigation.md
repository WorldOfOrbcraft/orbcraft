# Globe navigation

`src/view/globeNavigation.ts`（站点导入路径 `@dajiaohuang/orbcraft/view/navigation`，导出项由主线程接入）。
2026-12-17 从 worldoforbcraft.github.io 的 `src/navigation.ts` 迁入。站点文件现在只转发库的实现，保留原来的名字。

它处理画布上的指针、触屏和滚轮手势，转动 `createProjection` 绘制的视图相机，并施放 Orbcraft 的行星力
（`createForceGesture`）。模块不带 UI，也不负责渲染。宿主持有视图对象，每帧调用一次 `step(dt)`，
收到 `changed()` 后重绘。依赖只有 d3-geo、`core`、同目录的 `globeInverse.ts` 和 `simulation/forceGesture`，不引用根入口、React 或 node。

## 视图

```ts
interface GlobeNavigationView {
  width: number; height: number            // CSS 像素
  longitude: number; latitude: number      // 度，东经、北纬为正
  zoom: number                             // 世界宽 256 · 2^zoom CSS 像素
  projection: 'orthographic' | 'equal-earth' | 'mercator'
}
```

应用的视图可以带更多字段，`createGlobeNavigation<V>` 会保留类型 `V`。导航只写 `longitude`、`latitude` 和 `zoom`，
每次都重新调用 `hooks.view()`，并在返回的对象上原地修改。缩放限制在 `[ZOOM_MIN, ZOOM_MAX]` = `DEFAULT_ZOOM_LIMITS`。
相机纬度在正射和等积地球下限制为 ±`POLE_LIMIT`（89.99°），在墨卡托下限制为 ±`MERCATOR_LATITUDE_LIMIT`。

## 函数

| 导出 | 作用 |
| --- | --- |
| `screenPoint(view, lon, lat)` | 位置在视图中的像素和可见性，与 `createProjection` 的 d3 投影一致 |
| `unprojectPoint(view, x, y)` | 像素下的位置；在球外、世界外或超出墨卡托界限时为 null |
| `projectionFor(view)` | 以视图为相机和视口调用 `createProjection`，纬度先按导航的界限截取 |
| `anchorCamera(view, grab, x, y)` | 把 `grab` 放到该像素下的相机；无法保持时为 null |
| `createGlobeNavigation(element, hooks)` | 绑定手势，返回 `{zoom, fly, step, cancel, dispose}` |
| `createGlobeInverse(view?)`、`globeScale`、`globeLatitudeLimit` | 无分配的逆投影内核和比例，见“逆投影内核” |

正射和墨卡托的锚定用闭式解。等积地球用 Newton 迭代加折半线搜索，误差在半像素内才接受。
正投影（`screenPoint`、锚定）使用 d3 的 `geoEqualEarthRaw`。比例和逆投影只有一份实现，在同目录的
`globeInverse.ts`，`unprojectPoint` 和 CPU 栅格（站点的 Canvas 降级）都调用它，见下节。
单测在三种投影中随机抽样，与 `createProjection` 和 `invertPoint` 对照：像素差不超过 1e-6 相对误差加 1e-4 像素，
逆变换的角距小于 1e-4°，往返误差小于 1e-3 像素。

## 逆投影内核

`createGlobeInverse(view?)` 返回可复用的逆投影对象，同样从 `view/navigation` 子路径导出。
`globeScale(projection, zoom)` 给出每弧度（正射、墨卡托经度）或每单位原始坐标（等积地球）的 CSS 像素数，
`globeLatitudeLimit(projection)` 给出相机纬度界限。

| 方法 | 作用 |
| --- | --- |
| `setView(view)` | 复制相机和视口并预算三角函数。视图不可逆（非有限的相机、缩放或尺寸）时返回 false，之后的查询全部落空。输入未变时直接返回 |
| `direction(px, py, out, offset?)` | 像素下的机体固连单位向量写入 `out`；不在图上时返回 false，`out` 不变 |
| `position(px, py, out, offset?)` | 像素下的 `[经度, 纬度]`（度）。与 `unprojectPoint` 相同，只是不检查视口边界 |
| `scanline(py, x0, dx, count, dir, mask, dirOffset?, maskOffset?)` | 一条扫描线上 `count` 个宽 `dx` 的格子中心。返回在图上的格数 |
| `raster(rw, rh, region, dir, mask)` | 覆盖 `region`（默认整个视口）的 `rw × rh` 栅格，按行写入。返回在图上的格数 |

`dir` 每格 3 个分量（Float32Array 或 Float64Array），`mask` 在图上为 1，否则为 0。落空格子的方向保持原值。
每条扫描线只解一次行常量：墨卡托的纬度、等积地球的参数纬度（Newton，自 y/A1 起 3–4 步到 1e-12）、正射的北向分量。
随后按行解析出可能在图上的列区间，两侧各放宽 2 格防舍入，区间外用 `fill` 清零，区间内逐格做精确判定，
所以区间只影响耗时，不改变结果。墨卡托的列三角函数缓存到下一条同几何的扫描线。
第一条扫描线之后不再分配内存，墨卡托列缓存只在行宽变大时增长。
等积地球按 Šavrič、Patterson、Jenny（2018）发表的多项式实现。d3 只在测试中作参照，没有复制它的代码。

极点：相机纬度按导航的界限截取（±89.99°，墨卡托 ±85.0511°），超过极点的相机等同于停在界限处。
缝：方向向量没有日界线；`position` 的经度来自 `atan2`，落在 [-180, 180]，墨卡托用 `wrapLongitude`。
无效点：NaN 或无穷的像素、零长扫描线和不可逆视图都返回 false 或 0，并清零对应的 mask。

精度和成本（2026-12-17，Windows 桌面，Bun 1.4.4，七轮中位数，同输入与站点原 `rasterDirections` 对照）：
Float32 输出逐位相同，mask 无差异。耗时比为新/旧：全视口 10 万像素栅格正射 0.34–0.38，等积地球 0.40–0.58，
墨卡托 0.52–0.96；64 万像素时分别为 0.33–0.37、0.48–0.59、0.58–1.03。这台机器的计时噪声约 ±20%。
`unprojectPoint` 单点查询在相机不变时为 54–173 ns（原 65–151 ns）。拖动中每次相机都变时为 111 ns（原 69 ns），
多出的约 40 ns 来自每次重算相机三角函数，对每帧数次的指针事件可以忽略。
与 d3 对照：栅格方向经 d3 正投影回到原像素，误差小于 1e-6 像素；与 `invertPoint` 的角距小于 1e-5°；
单点位置与旧实现相差至多 8e-13°。

## 手势

- 左键：`pan` 工具（默认）下拖动镜头，没有拖动的单击按 `tap` 处理；其他工具下施放行星力，`auto` 由笔画自动识别力的种类。
- 右键和中键：在任何工具下都拖动镜头，不会产生 `tap`。右键菜单和中键自动滚动已被屏蔽。
- 触屏：单指的行为与左键相同。第二根手指落下时取消正在画的笔画，开始双指缩放和平移，捏合中心下的点保持不动。
  抬起一根手指后，剩下的手指继续平移，不会触发 `tap`。第三根手指会被忽略。
- 滚轮：平滑缩放，并保持指针下的点不动。`ctrlKey` 表示触控板捏合，步长更大。
- 快速拖动松开后会继续滑行并逐渐减速。`fly(lon, lat, zoom?)` 在正射和等积地球下沿大圆飞行，
  在墨卡托下沿直线飞行。路程较长时先缩小视野再拉近。终点与起点对跖时，经由极点或赤道飞行。
- 按下新的指针会停止滑行和飞行。

`hooks.interacting(busy)` 在手势进行中或滑行、飞行、缩放过渡运行时报告 true，全部停止后报告 false。

## cancel()

`cancel()` 放弃当前正在画的力笔画，不发出它尚未发出的事件。已经通过 `cast` 发出的事件不会撤回。
例如 `rift` 拖动过程中已经发出的部分仍然有效，`auto` 还没识别出的笔画则全部丢弃。放弃后，这个指针在抬起前不再起作用。
返回值表示是否确实放弃了一笔。适合宿主在工具键（例如 Q）松开时调用，避免留下未完成的动作。按键绑定由宿主负责。
平移、捏合和滑行不受影响。

```ts
const nav = createGlobeNavigation(canvas, hooks)
addEventListener('keyup', e => { if (e.key === 'q') nav.cancel() })
```

## 限制

- 只支持这三种投影，其他投影请用 `./view` 的 `mountMapView` 和相机控制器。
- 相机保持北向朝上，不支持旋转方位角。
- `projectionFor` 引入了 `core/projection`，所以会带上五个核心 d3 投影。消费端如果把这个路径映射到源码并且没有 node 类型，
  需要自行声明 `process`（例如 `declare const process: {env: Record<string, string | undefined>}`）。
  通过构建出的 `.d.ts` 使用时不需要这样做。
- 惯性、滑行常量和触屏阈值都固定在模块内，暂时没有开放配置。
