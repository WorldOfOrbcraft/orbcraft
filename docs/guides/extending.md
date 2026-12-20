# 扩展点

[全库手册](../README.md) · [集成契约](../integration-contract.md)

站点和第三方包不改库源码，就能加入投影、行逆变换、内容类型、生产插件、地形生成器、站点检查、交互步骤和按需内核。本页按种类列出公开的扩展点，每种给一个最小示例。签名和完整字段见各条链接的指南。

扩展点分两类。

- **进程内注册表**：模块里的一张表，注册后对同一进程（页面、Worker 或脚本）里之后的所有调用生效。每个 Worker 要各自注册一次。
- **值注册表**：`createRegistry` 返回的对象，只影响拿到它的调用。适合一个进程里同时有多套规则，比如两个站点的内容规则。

| 扩展点 | 入口 | 函数 | 同名时 | 撤销 |
| --- | --- | --- | --- | --- |
| [投影](#projections) | `.` | `registerProjection`、`registerProjectionFrame` | 不同定义抛错 | 返回撤销函数 |
| [行逆变换](#row-inverse) | `./terrain/fast-inverse` | `registerRowInverse` | 替换 | 返回撤销函数 |
| [快速逆变换方法](#row-inverse) | `./terrain` | `registerFastInverse` | 替换 | 返回撤销函数，或传 `undefined` |
| [内容类型与校验](#content-registry) | `./content` | `createRegistry`、`extendRegistry` | 后者替换前者 | 值注册表，不需要 |
| [生产插件](#production-plugins) | `./production` | `createRegistry`、`ProductionRegistry` | 抛错，`replace` 时替换 | 值注册表，不需要 |
| [地形生成器](#terrain-generators) | `./terrain` | `registerTerrainGenerator` | 替换 | `unregisterTerrainGenerator` |
| [高程调色板](#terrain-generators) | `./terrain` | `registerElevationPalette` | 替换 | `unregisterElevationPalette` |
| [施力模型与材料](#physics) | `./physics` | `registerFieldModel`、`registerMaterial` | 替换 | 返回撤销函数、`unregisterMaterial` |
| [压缩格式](#stored-decoders) | `./data/bytes` | `registerStoredDecoder` | 替换 | 返回撤销函数 |
| [世界包](#world-packs) | `./worlds` | `registerWorldPack` | 抛错 | 返回撤销函数 |
| [钩子](#hooks) | `./view/navigation`、`./content/seed-distance` | `createGlobeNavigation`、`distanceCells` | 不涉及 | 不涉及 |
| [站点检查器](#site-checkers) | `./site` | `registerSiteChecker` | 替换 | `unregisterSiteChecker` |
| [交互步骤](#interaction-steps) | `./perf/steps` | `registerInteractionStep` | 替换 | 返回撤销函数 |
| [内核加载器](#kernel-loaders) | `./view`、`./raster` 等 | `preloadKernels`、`load…Kernel` | 不涉及 | 不涉及 |

写扩展时注意以下几点。

- 0.48 起每个进程内注册表都能撤销。返回的撤销函数把同名的旧条目放回去，没有旧条目就删掉；之后若有同名注册替换了它，撤销什么也不做；调用两次无害。`unregister…` 删除注册的条目，内置的名字恢复为内置值，返回是否有改动。各扩展点的注册和撤销由 `tests/unit/extending-0480.spec.ts` 覆盖。
- 注册不能改变已有数据。库只读取传入的定义，有的会冻结一份副本，例如 `registerElevationPalette` 和 `registerMaterial`。
- 只导入要用的入口。注册函数都在各自入口里，没用到的入口不会进入页面的包。
- 坐标约定和库一致：经度向东为正，纬度向北为正，单位是度；距离和高程用米；行星半径要显式给出。
- 科学数据、作者设定和示意模拟要分开标注。生成器的 `illustrative`、材料的 `layer` 和生产来源的 `data` 都是用来标注这一点的。

<a id="projections"></a>

## 投影

`registerProjection` 让 `createProjection` 和接受 `ProjectionId` 的函数认识一个新投影。自定义 id 以 `custom:` 开头。同一 id 再注册一个不同的定义会抛错，注册同一个对象不会。返回的函数撤销这次注册：取出定义和它带来的视域框架（`frame`），已经做出的投影仍可使用。内置 id 和之前已注册的同一定义不会被取出。`registerProjectionFrame(...frames)` 也返回撤销函数，只取出它新加的框架。目录里已有的投影用 `registerExtendedProjections(ids)`（`./projections`）一次注册，或者按 id 从 `./projections/<id>` 导入 `register()`。

```ts
import {registerProjection} from '@dajiaohuang/orbcraft'
import {measuredBounds} from '@dajiaohuang/orbcraft/projections'
import {geoBertin1953} from 'd3-geo-projection'

const create = () => geoBertin1953()
registerProjection({id: 'custom:bertin', name: {en: 'Bertin 1953', zh: '贝尔坦 1953'}, family: 'miscellaneous',
  properties: [], create, camera: 'rotate', bounds: measuredBounds(create)})
```

没有 `invert` 的投影可以绘制，但不能点选、拖动或按点缩放，地形栅格也是空的。字段说明见[投影目录](../projections.md)。

<a id="row-inverse"></a>

## 行逆变换

栅格绘制时，每个像素都要做一次逆变换。没有内置行计划的投影，可以用 `registerRowInverse` 提供一行像素的逆变换，平移帧传 `inverse: fastInverse` 时生效。返回 `undefined` 的行仍走精确路径。扫描只检查写出的点是否有限、是否离开极点，误差界由宿主自己负责。

```ts
import {fastInverse, registerRowInverse} from '@dajiaohuang/orbcraft/terrain/fast-inverse'

const off = registerRowInverse('custom:bertin', (projection, kind, camera, viewport) => ({
  row(y) {
    const a = projection.invert?.([0, y]), b = projection.invert?.([viewport.width, y])
    if (!a || !b || a[1] !== b[1]) return undefined // 这一行不是等纬线：留给精确路径
    return {from: 0, to: viewport.width, run(first, count, width, columns, out) {
      for (let i = 0; i < count; i++) {
        const t = (first + i + .5) * width / columns / viewport.width
        out[2 * i] = a[0] + t * (b[0] - a[0])
        out[2 * i + 1] = a[1]
      }
    }}
  },
}))
// 之后的帧：renderTerrain(..., {inverse: fastInverse})。不再需要时 off()，0.48 起会放回被替换的行逆变换。
void fastInverse
```

上面的线性插值只适合经度随 x 线性变化的投影，这里只演示接口。真实写法和误差界见[自定义行逆变换](terrain.md#custom-row-inverse)。`registerFastInverse(fastInverse)`（`./terrain`）让字符串 `inverse: 'fast'` 也走这条路径；它返回的函数放回之前的方法，传 `undefined` 则直接取消。

<a id="content-registry"></a>

## 内容类型与校验

内容规则由一组配置文件（`ContentProfile`）组成。配置文件可以声明实体类型、关系类型、事件种类、角色、指标、整包校验、落点依据、定位方式、字段校验、审计规则和标签改写，也可以用 `uses` 依赖别的配置文件。`createRegistry` 按顺序组合它们，同一 id 以后出现的为准。`extendRegistry` 在已有注册表上再加一个配置文件。

```ts
import {createRegistry, extendRegistry, validateContentPack, type ContentProfile} from '@dajiaohuang/orbcraft/content'

const fortresses: ContentProfile = {
  id: 'fortresses', label: {en: 'Fortresses', zh: '要塞'},
  entityTypes: [{id: 'fortress', label: {en: 'Fortress', zh: '要塞'}, expects: ['places']}],
  validators: [pack => (pack.entities ?? []).filter(e => e.type === 'fortress' && !e.places?.length)
    .map(e => ({path: `entities.${e.id}`, message: 'a fortress needs a place'}))],
}
const registry = extendRegistry(createRegistry([]), fortresses)
// validateContentPack(pack, registry) 会运行上面的校验。
void validateContentPack
```

配置文件的全部字段见[内容、出处与检索](content.md)。

<a id="production-plugins"></a>

## 生产插件

图片、视频和三维导出的配方按 id 引用插件。插件分六种：地形来源 `source`、材质 `material`、机位 `camera`、检查 `check`、预设 `preset` 和导出器 `exporter`。内置插件表是只读的。`createRegistry(plugins)` 先复制内置插件，再加上传入的插件。同种同 id 默认抛错，`register(plugin, true)` 才会替换。

```ts
import {createRegistry} from '@dajiaohuang/orbcraft/production'

const registry = createRegistry([
  {kind: 'source', id: 'ridges', data: 'illustrative', sampler: () => (lon, lat) => 3000 * Math.sin(lon / 9) * Math.cos(lat / 7)},
  {kind: 'check', id: 'complete', check: scene => scene.missing ? [`${scene.missing} samples missing`] : []},
])
// 配方写 {source: 'ridges', ...}，并把 registry 传给生产函数。
```

来源返回的采样器对缺测返回 `null`。用法见[单次和批量生产](../production.md)和[生产入口对照](assets.md)。

<a id="terrain-generators"></a>

## 地形生成器与高程调色板

`registerTerrainGenerator` 加入一个程序地形来源，之后用 `terrainGenerator(id)` 取用。`illustrative` 表示生成的高程既不是实测，也不是作者设定。`registerElevationPalette` 加入一个有名调色板，地形样式、生产配方和 Three 地形都能按名字引用它。`unregisterTerrainGenerator(id)` 和 `unregisterElevationPalette(name)` 删除注册的条目，内置的 id 或名字恢复为内置值。

```ts
import {registerElevationPalette, registerTerrainGenerator} from '@dajiaohuang/orbcraft/terrain'

registerTerrainGenerator<{seed: number}>({id: 'terraces', illustrative: true, generate({seed}) {
  const width = 361, height = 181, values = new Float32Array(width * height)
  for (let i = 0; i < values.length; i++) values[i] = Math.round(Math.sin(i * .01 + seed) * 4) * 500
  return {width, height, values, bounds: [-180, -90, 180, 90]}
}})
registerElevationPalette('ash', [[-4000, [20, 24, 32]], [0, [90, 90, 86]], [4000, [235, 232, 225]]])
```

高程按行排列，由北到南，单位为米。调色板的高程要严格递增，颜色是三个 sRGB 字节。见[地形与异步栅格](terrain.md)。

<a id="physics"></a>

## 施力模型与材料

`registerFieldModel(name, model)` 加入一种施力分配规则。模型收到每条连接的需求、可用能量和设置，返回实际分到的量。它返回撤销函数，放回同名的旧模型。`registerMaterial` 加入或替换一种材料，先校验数值，再存一份冻结的副本。`unregisterMaterial(id)` 删除注册的材料，内置 id 恢复为内置值。虚构材料的 `layer` 写 `'authored'`；用实测数据时写 `'physics'`，并在 `source` 里注明出处。

```ts
import {registerFieldModel} from '@dajiaohuang/orbcraft/physics'

// 按需求平分，不超过每条连接的容量，总量不超过可用能量。
registerFieldModel('even', (requests, availableJ) => {
  const requested = requests.map(r => Math.min(r.demand, r.capacity))
  const cost = requested.reduce((sum, q, i) => sum + q * (requests[i].unitCostJ ?? 1), 0)
  const ratio = cost > 0 ? Math.min(1, availableJ / cost) : 0
  return {requested, relief: requested.map(q => q * ratio), energyJ: cost * ratio}
})
```

见[编辑、世界包与模拟](world.md)。

<a id="stored-decoders"></a>

## 压缩格式

`registerStoredDecoder` 让字节读取认得一种存储格式。`test` 按开头几个字节判断格式，`decode` 负责解压。注册的格式排在内置 gzip 之前尝试，同名的替换旧的。返回的函数取出这个解码器，并把它替换的旧解码器放回原来的位置。

```ts
import {registerStoredDecoder} from '@dajiaohuang/orbcraft/data/bytes'

registerStoredDecoder({
  name: 'zlib',
  test: bytes => bytes.length > 2 && bytes[0] === 0x78 && ((bytes[0] << 8) | bytes[1]) % 31 === 0,
  async decode(bytes, maximumBytes) {
    const out = new Uint8Array(await new Response(new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
    if (maximumBytes !== undefined && out.length > maximumBytes) throw RangeError('zlib: more than ' + maximumBytes + ' bytes')
    return out
  },
})
```

`maximumBytes` 是调用方给的解压上限，解码器应当遵守。见[加载、缓存与并发](loading.md)。

<a id="world-packs"></a>

## 世界包

`registerWorldPack` 把站点自己的世界包加进 `worldPacks`，也就是编辑器的列表。id 重复时抛错。返回的函数会把这个包移除。`outlineWorldPack` 用大圆多边形勾出陆地，内陆再叠加起伏。半径要显式给出。

```ts
import {outlineWorldPack, registerWorldPack} from '@dajiaohuang/orbcraft/worlds'

const remove = registerWorldPack(outlineWorldPack({
  id: 'isle', title: 'Isle / 原创孤岛', seed: 5, radiusM: 3_000_000, referenceUrls: [],
  description: '原创示意世界：一座虚构岛屿，轮廓与半径都是作者设定。',
  regions: [{id: 'isle', label: 'Isle', position: [10, 5], outline: [[0, 0], [20, 0], [20, 10], [0, 10]]}],
}))
```

见[编辑、世界包与模拟](world.md)。

<a id="hooks"></a>

## 钩子

有的功能不靠注册表扩展，而是由宿主传入回调。

- **地球仪导航** `createGlobeNavigation(element, hooks)`（`./view/navigation`）不负责界面和绘制。它通过钩子读写宿主的视图对象，相机变化后调用 `changed`，并转发悬停、点按和施力手势。
- **分区距离** `distanceCells(distance)`（`./content/seed-distance`）把任意距离函数变成 `seedPartition` 的 `cells`。内置的 `weightedDistance`、`warpedDistance` 和 `barrierDistance` 都是这种钩子，可以互相嵌套。

```ts
import {createGlobeNavigation} from '@dajiaohuang/orbcraft/view/navigation'
import {barrierDistance, distanceCells, weightedDistance} from '@dajiaohuang/orbcraft/content/seed-distance'

const view = {width: 800, height: 600, longitude: 0, latitude: 20, zoom: 1, projection: 'orthographic' as const}
let dirty = true
const navigation = createGlobeNavigation(document.querySelector('canvas')!, {
  view: () => view, changed: () => {dirty = true}, tool: () => 'pan', strength: () => 1, radius: () => 5,
  hover: () => {}, tap: lonLat => console.log('tap', lonLat), cast: () => {}, interacting: () => {},
})
// 每帧：navigation.step(dt)；dirty 时重画。

// 种子按 weight 扩张，并且不能穿过一道山脉。
const cells = distanceCells(barrierDistance([[[10, -20], [12, 0], [15, 25]]], {base: weightedDistance()}))
void navigation; void cells; void dirty
```

距离钩子只能依赖自己的参数，并且除了有意设置的障碍外应当连续，因为边界是用二分法找的。见[地球仪导航](../globe-navigation.md)和[区域拓扑与离散网格](geometry.md#content-seed-distance)。

<a id="site-checkers"></a>

## 站点检查器

`orbcraft-site check` 依次运行内置检查器、注册的检查器和 `site.config.mjs` 中 `checks` 列出的检查器。`registerSiteChecker` 对当前进程里所有调用 `runSiteChecks()` 的站点生效，同名的替换旧的。只给一个站点用时，写进它的 `defineSite({checks})`。

```ts
import {registerSiteChecker} from '@dajiaohuang/orbcraft/site'

registerSiteChecker({
  name: 'robots',
  run: context => context.built && !context.files().includes('/robots.txt')
    ? [{checker: 'robots', severity: 'warning', message: 'the build has no robots.txt'}]
    : [],
})
```

`default: false` 的检查器只在按名字点名时运行。`applies(config)` 返回 `false` 时不运行，也不计入已运行。没有构建产物时 `context.built` 为假，读产物的检查器应当跳过。见[构建、站点与测量](tools.md)。

<a id="interaction-steps"></a>

## 交互步骤

交互测量脚本（`./perf/steps`）由步骤组成，比如 `drag`、`wheel`、`select`。`registerInteractionStep(kind, runner)` 加入一种新步骤，之后脚本里写 `{kind, ...选项}` 就会调用它。返回的函数撤销这次注册，内置步骤（如 `tap`）被替换后会恢复。

```ts
import {registerInteractionStep} from '@dajiaohuang/orbcraft/perf/steps'

// {kind: 'double-click', at: [0.5, 0.5]}：在地图框内按比例定位后双击。
registerInteractionStep('double-click', async (page, step, {box}) => {
  const [u, v] = (step.at as [number, number] | undefined) ?? [.5, .5]
  const x = box.x + box.width * u, y = box.y + box.height * v
  await page.mouse.click(x, y)
  await page.mouse.click(x, y)
})
```

见[构建、站点与测量](tools.md#perf-steps)。

<a id="kernel-loaders"></a>

## 内核加载器

坡度、古地形和碎片场的 WebAssembly 内核各自单独成块，按需加载：`loadDiscReliefKernel`（`./gpu/planet-discs`）、`loadEpochKernel`（`./terrain/epochs`）和 `loadImpactRockKernel`（`./simulation/impact-rock`）。加载完成前，调用走 TypeScript，结果逐字节相同。`preloadKernels`（`./view` 或 `./raster`）在首帧后的空闲时间依次调用加载器。它只接受加载器函数，不接受名字，所以宿主自己的内核也能加进去，只要符合 `KernelPreloader` 的签名：`(options?: {compile?: boolean}) => Promise<boolean>`。

```ts
import {preloadKernels, type KernelPreloader} from '@dajiaohuang/orbcraft/view'
import {loadDiscReliefKernel} from '@dajiaohuang/orbcraft/gpu/planet-discs'

// 站点自己的 WebAssembly 模块：只取一次，compile 时一并编译。
let module: Promise<WebAssembly.Module> | undefined
const loadMyKernel: KernelPreloader = async ({compile = false} = {}) => {
  module ??= WebAssembly.compileStreaming(fetch('/kernels/my.wasm'))
  if (compile) await module
  return true
}
preloadKernels([loadDiscReliefKernel, loadMyKernel], {mark: 'map-drawn'})
```

取不到分块，或者环境没有 WebAssembly 时，结果中对应项为 `false`，这个内核之后照旧按需加载。GPU 逆变换着色器也按 id 加载，用 `hasGlslInverse(id)` 和 `loadGlslInverse(id)`（`./gpu`）。何时值得预热以及浏览器实测数据，见[空闲时预热按需内核](gpu.md#preload-kernels)。
