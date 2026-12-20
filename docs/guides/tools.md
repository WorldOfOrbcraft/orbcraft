# 构建、站点与测量

[全库手册](../README.md) · [集成契约](../integration-contract.md)

为同一工作负载收集多次测量。以下用一个缺测样本说明中位数的口径。

```ts
import { median } from '@dajiaohuang/orbcraft/perf'

const frames = [12, null, 18, 15]
console.log(median(frames))
```

结果为 15。报告同时写明 4 次中有 3 次有效，不能用零替代缺测。首屏、拖动、缩放和最终细节就绪分别计时。

1. 构建生产包。用 `orbcraft-site size` 看入口及上传量，区分静态依赖、交互后加载和预取。
2. 固定视口、DPR、数据版本和相机脚本，用 `orbcraft-phone-perf` 分开测冷启动与热缓存。
3. 对比前后两份构建时记录浏览器、设备、节流和失败次数。旧版[入口实测](../entry-sizes.md)只用于复现实验。

<a id="module-graph"></a>

### 模块依赖图与入口体积（库内开发）

`bun tools/audit/module-graph.ts` 从 `src` 的源码读出静态导入图，不经打包，去掉只含类型的导入，`import()` 单列为按需加载。它回答三个问题：顶层区域（`core`、`data`、`terrain`、`gpu` 等）之间有没有环（`--cycles`），每个公共子路径经静态导入能到达哪些区域（`--entries`、`--entry=./view`），某个子路径为什么会到达某个模块（`--why=./gpu:src/view`，给出导入链）。`--check` 按文件里的 `AREA_RULES` 检查分层，例如 `core` 与几何层不得到达界面、GPU、模拟或站点代码，`gpu` 不得到达 `view` 和 `overlays`。新增一条分层约束时，在 `AREA_RULES` 里加一行，`tests/unit/module-graph-0350.spec.ts` 会随 `test:unit` 运行它，并要求区域图和文件图都无环。

打包后的字节数用 `bun tools/perf/entry-sizes.ts` 测，需要先 `build:lib`。自 0.35.0 起每行另有 `initialBytes` 和 `initialGzip`：在每个 `import()` 处拆块后，入口加上它静态导入的块，即页面首先加载的部分。原有的 `bytes` 和 `gzip` 仍是整个包，包含按需块。两者相差大的入口（`./integrations`、`./react/map-ui`、`/projections/catalog`）首屏只加载前者。逐模块的贡献用 `bun tools/perf/chunk-modules.ts`。0.47 起 `entry-sizes.ts` 默认用 rolldown（站点所用 Vite 8 的打包器）打包，与站点实际发布的代码一致。一次拆块构建同时给出两组数：`bytes`/`gzip` 是全部块之和，`initialBytes`/`initialGzip` 从入口块沿静态导入累加。`--bundler=bun` 恢复以前的 Bun.build；Bun 按模块做摇树，有时会把实际不会带上的代码算进来（`regionChildren` 在 Bun 中 8.9 kB，rolldown 中 112 B），只用于和旧记录对照。`--only=<文字>` 只测名称含该文字的行。逐模块的贡献用 `bun tools/perf/chunk-modules.ts`，它也用 rolldown。0.46 加了几个单名探针：`/content searchContent`、`/content buildSearchIndex`、`/solar/catalog SOLAR_G`、`/solar/catalog solarCatalogSources`、`/geodesy/gravity GM_DE440`、`/three unitPosition, positionLonLat` 和 `/three EARTH_ATMOSPHERE`。

0.48 起 `--exports` 把每个入口的每个具名导出单独打包（`export {名字} from '<入口>'`，rolldown，并行六个），每个导出一行，名字如 `./canvas pickVector`，取代入口和探针两部分。一个本身很轻的导出如果在这张表里很大，通常是带上了模块加载时执行的代码，或者带上了用不到的代码。`--min=<字节>` 只打印 gzip 不小于该值的行，`--json` 仍输出全部行。找到的问题和改法见发布说明的 0.47.0 与 0.48.0 节。

```sh
rtk bun run build:lib
rtk proxy bun tools/perf/entry-sizes.ts --exports --min=1000
rtk proxy bun tools/perf/entry-sizes.ts --exports --json > exports.json
```

常见的加载期代码和改法：模块顶层的 `Object.freeze({...})`、`new Map(...)`、`.map(...)` 或带插值的模板字符串（着色器文本）会被打包器当成副作用保留。把它写成具名函数，再在顶层用 `/* @__PURE__ */ makeX()` 调用。不要写成箭头函数的立即调用：库构建会把它折叠掉，纯标记也随之丢失。只在交互中用到的对象（如笔画历史）改为第一次用到时再建。纯标记会留在压缩后的输出里，每处约多 15 B。

<a id="perf-baseline"></a>

### 库基准基线的刷新（库内开发，0.44）

`artifacts/perf/baseline.jsonl` 每行是 `tools/perf/library.ts` 一项的中位耗时和结果哈希。`bun tools/perf/library.ts --baseline artifacts/perf/baseline.jsonl` 在同一平台上发现哈希不同就失败。耗时只作参考，超过基线 4 倍（`ORBCRAFT_PERF_TOLERANCE`）时打印警告，不判失败。基线只用来记录新的耗时，结果必须与原来相同。刷新步骤如下：

1. 在要记录的提交上运行 `bun run build:lib`。`library.ts` 通过包名读 `dist`，旧构建会测到旧代码。
2. 运行 `bun tools/perf/refresh-baseline.ts --runs 3`。它把 `library.ts` 跑 3 遍，每项取 3 个中位数的中位数，再打印新旧耗时对照表。0.46 起每一遍默认用 `--isolate=rows`，即每项各起一个新进程（见下文）。`--isolate suites` 按组起进程，`--isolate none` 恢复 0.45 的做法，每遍只用一个进程。
3. 若某次运行缺行、多行、换了平台或哈希与基线不同，脚本列出问题并以 1 退出，不写文件。这时先查结果为什么变了。确属有意的结果变化应单独提交并说明，不能借刷新耗时一并带入。
4. 全部一致时加 `--write` 重跑，写回同样的 62 行，顺序不变，只更新 `medianMs` 和运行环境字段。
5. 提交前用 `git diff artifacts/perf/baseline.jsonl` 确认每行只有耗时变了。提交说明写明机器、负载和构建所在的提交。

0.44 按此流程把 0.29 留下的耗时换成了 0.43 代码的耗时（本轮改动的 hydrology 和 sphereGrid 不在这 62 项里）。62 行的哈希均未变。变化大的有：建搜索索引 296 → 92 ms，1000 次查询 114 → 25 ms，时间索引 61 → 12.6 ms，解码 int16 网格 1.0 → 0.15 ms。“五种投影下平移缩放相机”从 1.2 变为 2.3 ms，“从配方重放细分”从 2.8 变为 4.1 ms，这两项的哈希都与基线一致。测量机器是一台负载不稳定的 Windows 机器，耗时只能作同机对照。

<a id="perf-isolate"></a>

### 每项一个进程（0.46）

`library.ts` 的 62 项分在 16 组里，比如 labels、terrain grid、content tooling、regions。同组的项共享惰性构造的样本，例如地形网格和海岸线。一个进程跑完全部 62 项时，前面的项留下的堆、JIT 状态和缓存会影响后面的项，所以同一项在整套里和单独跑时差得不少。

- `bun tools/perf/library.ts --list` 打印每项的 `{row, suite, linked}`。
- `--suite <组名> [--row <项名>]` 只跑一组或一项。`linked` 组（graph kernel：先 focus 再 draw）的后一项依赖前一项，所以总是整组跑。
- `--isolate`（即 `--isolate=rows`）由父进程逐项起子进程，`--isolate=suites` 逐组起。父进程收集各子进程的行，按原顺序输出，并像以前一样对照 `--baseline` 判断哈希。子进程超时由 `ORBCRAFT_PERF_CHILD_TIMEOUT` 控制，默认 300000 ms。
- 耗时：整套一个进程约 9 s，`--isolate=suites` 约 11 s，`--isolate=rows` 约 19 s。三种方式下 62 项的结果哈希都与基线相同。

0.46 在同一台机器上各跑 4 遍。单独跑和在整套里跑，差别大的项如下（ms）：

| 项 | 整套一个进程 | 每项一个进程 |
| --- | ---: | ---: |
| 五种投影下平移缩放相机 | 2.04–2.23 | 1.24–1.56 |
| 从配方重放细分 | 2.55–2.69 | 4.18–4.58 |
| 解码 40 个区域切片 | 1.32–1.77 | 2.56–2.76 |
| ByteCache | 22.5–23.1 | 29.6–30.8 |
| 读流 | 10.9–15.4 | 7.7–8.8 |

有的项单独跑更快，因为没有前面的项留下的垃圾回收压力。有的项单独跑更慢，因为整套里前面的项已经让共享代码预热过了。基线从 0.46 起记录每项一个进程的耗时，与单独复测一项时的条件相同。

<a id="perf-profile"></a>

### 按项剖析（0.47）

`bun tools/perf/library.ts --isolate=rows --profile <目录>` 让每个子进程用 Bun 的 `--cpu-prof` 写一份 `.cpuprofile`，文件按项名命名。`bun tools/perf/profile-rows.ts <目录> [--top 25] [--json]` 汇总所有剖析文件，按函数名、文件和行号累加自身耗时，并列出每个函数耗时最多的三项。剖析覆盖整个子进程，包括该组的准备工作（生成样本包、解析副本等），所以测试夹具和 `JSON.stringify` 之类的内建函数也会出现在榜上。判断库代码的热点时，应看库文件里的函数，再结合该项的 `medianMs`。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="bundler"></a>

### `@dajiaohuang/orbcraft/bundler`

拆分模块、控制共享块、预加载路由和压缩资源。在生产构建上检查入口依赖图。

`isSplitPart(id: string): boolean`

<details><summary>展开 83 个导出名称</summary>

**运行时**

`ACCEPTS_BROTLI`、`acceptsEncoding`、`BROTLI_QUALITY`、`BROTLI_SUFFIX`、`brotliOptions`、`BUNDLER_MODULES`、`compressChecked`、`compressCheckedSync`、`compressedSize`、`compressedSizes`

`compressStored`、`compressSync`、`copyChunks`、`copySharedChunks`、`DEFAULT_COPY_MAX_BYTES`、`DEFAULT_LIBRARY_COPY_MAX_BYTES`、`DEFAULT_MIN_PART_SIZE`、`DEFAULT_SPLIT_MODULES`、`defaultCopyMaxBytes`、`extensionPattern`

`findPrecompressed`、`findSibling`、`firstScreenGuard`、`GZIP_LEVEL`、`hashIn`、`IDENTITY_SUFFIX`、`isLibraryModule`、`isSplitPart`、`misplacedModules`、`orbcraftImports`

`orbcraftModules`、`PRECOMPRESS_DATA_EXTENSIONS`、`PRECOMPRESS_EXTENSIONS`、`PRECOMPRESS_FILES`、`precompressAssets`、`precompressedPathOf`、`precompressedPaths`、`renameChanged`、`routePreload`、`routePreloadScript`

`routePreloadTable`、`routeTest`、`splitModule`、`splitModules`、`splitSource`、`storeCompressed`、`vercelBrotliRoutes`

**仅类型**

`CompressOptions`、`CopiedChunk`、`CopyCandidate`、`CopyChunksOptions`、`CopySharedChunksOptions`、`CopySharedChunksPlugin`、`FirstScreenGuardOptions`、`FirstScreenGuardPlugin`、`FirstScreenModule`、`HashedChunk`

`OrbcraftImports`、`OrbcraftImportsOptions`、`OrbcraftModules`、`OrbcraftModulesOptions`、`OrbcraftSelection`、`PrecompressedCopy`、`PrecompressedFile`、`PrecompressedSide`、`PrecompressOptions`、`PrecompressResult`

`RenamedFile`、`RenameOptions`、`RenameResult`、`RoutePreload`、`RoutePreloadData`、`RoutePreloadOptions`、`RoutePreloadPlugin`、`RoutePreloadRow`、`SizeEncoding`、`SplitModulesOptions`

`SplitModulesPlugin`、`StoreCompressedOptions`、`StoreCompressedPlugin`、`StoredFile`、`VercelBrotliOptions`、`VercelRoutes`

</details>

0.35 起 `orbcraftModules(subpaths, {except, dynamic, root, cwd})` 按库的公开子路径给出分块组的测试，取代对 `dist/core/projection.js` 这类内部文件名的正则。它读已安装包的 `package.json` 的 `exports`，取每个子路径的入口文件和入口静态导入的全部构建文件（默认不跟 `import()`，按需加载的模块不进组）；`except` 是要减去的子路径。返回 `{files, test(id)}`，`test` 接受路径、带查询的 id 和 `splitModules()` 切出的部分（按其来源文件算）。构建文件的名字由库自己维护：库挪动函数时，组随之更新。库导入的 d3 在 `node_modules` 里，不在这个集合里，需在组里另行匹配。包必须已构建（源码检出里没有 `dist`）。不存在的子路径抛 RangeError。

0.37.0 起，选择也可以写成对象，按子路径列出名称：`true` 表示该入口文件本身，名称列表表示定义这些导出名的构建文件。名称会沿构建文件之间的转出（`export … from`、先导入再导出、`export *`）追到定义处，库挪动函数后仍然指向正确的文件。`imports: false` 只取选中的文件本身，不取它们的导入，得到的就是路由点名的那几个文件。入口的闭包往往有 8 到 29 个文件，而路由可能只需要其中 5 个。由 d3 等外部包定义的名称不计入集合；子路径没有导出的名称会抛 RangeError。`except` 同样接受对象，减去的是所选文件及其全部静态导入。evo-neon 的地图路由原先用正则列出五个构建文件。改成下面这样后，用本版构建该路由，产物逐字节相同（块的哈希也相同）。改用 `['./adapters', '.']` 的闭包则多 7.2 KiB gzip。

```ts
import {orbcraftModules} from '@dajiaohuang/orbcraft/bundler'

const mapRoute = orbcraftModules({'./adapters': true, '.': ['normalizeCamera', 'wrapLongitude', 'DEFAULT_ZOOM_LIMITS']}, {imports: false})
```

0.39.0 起，名称列表不必手写。`orbcraftImports(sources, {cwd, subpaths, extensions})` 在构建时读站点自己的源码，按子路径收集从库导入的名称，返回值可以直接交给 `orbcraftModules`。站点以后新加的导入，下次构建时自动进组。

- `sources` 可以是文件、目录或 glob（`*`、`**`、`?`、`{a,b}`），相对 `cwd`。目录会递归读取，跳过 `node_modules` 和以点开头的目录，也不读 `.d.ts`。
- 读取的形式：`import {a, b as c}`、`import d, {e}`、`export {f} from`，以及写在一行里的压缩形式。`import type`、`export type` 和 `type` 说明符不计入。`import * as`、`export *` 和裸 `import '…'` 取整个入口（`true`）。`import()` 不读，按需加载的模块不进组。
- 语句按行首或 `;`、`}` 之后匹配，注释和 JSDoc 示例不算。语句按模式查找，不做语法解析：写在字符串或模板里的导入语句也会被读到。
- 对这个函数给出的选择，构建后的入口没有导出的名称会被跳过（那是没写 `type` 的类型导入）。手写列表遇到这种名称仍抛 RangeError；展开复制后的对象按手写列表处理。

homo 和 evo-neon 的两份手写列表都能这样推导出来。用本版库在两站的临时副本里分别构建，产物逐字节相同：homo 295 个文件，evo-neon 223 个。在 homo 的 `src/App.tsx` 加一个 `circularMeanLongitude` 导入后，推导出的组把 `core/sphere.js` 带进 react 块，手写列表则把它留在入口块。扫描 homo 的 `src` 和 `shared` 约 17 ms。

```ts
import {orbcraftImports, orbcraftModules} from '@dajiaohuang/orbcraft/bundler'

// homo：src/ 和 shared/ 从根入口导入的名称（等于原先手写的 15 个）。
const coreModules = orbcraftModules(orbcraftImports(['src', 'shared'], {subpaths: ['.']}), {imports: false})
// evo-neon：地图路由的一个模块从两个入口导入的名称。
const mapRoute = orbcraftModules(orbcraftImports('src/utils/mapProjection.ts', {subpaths: ['.', './adapters']}), {imports: false})
```

```ts
import {orbcraftModules} from '@dajiaohuang/orbcraft/bundler'

const mapRoute = orbcraftModules(['.', './adapters'], {except: ['./content']})
// Rolldown: codeSplitting: {groups: [{name: 'orbcraft~map', test: id => mapRoute.test(id)}]}
```

<a id="site"></a>

### `@dajiaohuang/orbcraft/site`

定义站点配置，检查首屏、授权记录和托管规则，在本地运行冒烟。只在构建或测试进程导入。

0.32 起，`runSmoke` 每次截图（含基线对照）前先等渲染稳定：字体和文档图片加载完，然后每隔几帧截一次，直到连续两次逐字节相同。画布和 WebGL 的帧在 DOM 里看不到，所以直接比较像素。`settle: {timeoutMs, frames}` 调整最长等待（默认 2000 ms）和两次截图之间的帧数（默认 2）。始终不静止的页面（例如持续旋转的地球）到时照常截图，并记入该页结果的 `unsettled`，不算问题。`settle: false` 回到 0.31 的立即截图。

0.44 起导出 `siteContext(config, root?)`，它构造的就是 `runSiteChecks` 交给检查器的上下文：`root`、输出目录、是否已构建、按需列出的输出文件，以及读取站点文件的函数。单独测试某个检查器时，在样例目录上调用 `checker.run(siteContext(config, dir))`，不必把部分对象强转成 `SiteContext`。

0.49 起 `SMOKE_CHECKS` 多了 `a11y`、`contrast` 和 `keyboard` 三项：按浅色、深色各审一遍页面（21 条 WCAG 2.2 AA 规则，来自 `./react/a11y`），以及从跳转链接开始用 Tab 走一圈页面。`auditPage(page, options)` 在任意 Playwright 页面上直接返回报告。用法、选项和在 27 个站点上的结果见[站点外壳](site-shell.md#自动检查)。

`compileVercelSource(source: string): CompiledSource`

<!-- exports:start -->

<details><summary>展开 180 个导出名称</summary>

**运行时**

`COMPRESSIBLE_TYPES`、`CONTENT_TYPES`、`FIRST_SCREEN_BUDGET`、`HASHED_NAME`、`IMMUTABLE`、`NAMES_ONLY_FIELDS`、`NO_CACHE`、`PRECOMPRESS_DATA_EXTENSIONS`、`PRECOMPRESS_EXTENSIONS`、`SITE_CHECKERS`

`SITE_PRECOMPRESS_EXTENSIONS`、`SMOKE_CHECKS`、`SMOKE_VIEWPORTS`、`UNSAFE_PORTS`、`VERCEL_SCHEMA`、`a11yCheck`、`auditPage`、`baselineProblem`、`brotliFolders`、`buildInputs`

`checkLicensing`、`checkNamesOnly`、`checkPerfBudgets`、`checkVercelIgnore`、`compareImages`、`compareWithBaseline`、`compileVercelSource`、`contentGuard`、`contentTypeOf`、`contrastCheck`

`dataFolders`、`decodePng`、`defineSite`、`diffImage`、`encodePng`、`expectNow`、`extensionPattern`、`findSiteConfig`、`forbiddenFields`、`formatVercelJson`

`freePort`、`htmlFirstScreen`、`ignoredBy`、`implicitRedirect`、`isUnsafePort`、`keyboardCheck`、`licensingTemplate`、`lintVercelConfig`、`listOutput`、`loadSiteConfig`

`mapInteraction`、`matchVercelSource`、`measureFirstScreen`、`measureLighthouse`、`measureSite`、`namesOnlyAudit`、`parseExcludedPortRanges`、`parseIgnore`、`portProblem`、`precompressAssets`

`precompressSite`、`precompressState`、`precompressedFolders`、`registerSiteChecker`、`reservedPortRanges`、`resolveTarget`、`routeVercel`、`runSiteChecks`、`runSmoke`、`runSmokeSteps`

`serveSite`、`serveStatic`、`serveVercel`、`setReservedPortRanges`、`settledScreenshot`、`siteConfigFiles`、`siteContext`、`siteOutputDir`、`siteServeConfig`、`siteVercelConfig`

`smokeName`、`staticImports`、`staticRouter`、`stepName`、`storedAs`、`unmetExpectation`、`unregisterSiteChecker`、`uploadSize`、`vercelRouter`、`vercelSiteConfig`

`writeSiteVercelJson`

**仅类型**

`A11yAuditOptions`、`A11yCheckOptions`、`A11yFinding`、`A11yImpact`、`A11yReport`、`BaselineCompareOptions`、`BaselineResult`、`BaselineStatus`、`BuildInput`、`CompiledSource`

`ContentGuardOptions`、`DataFolder`、`FirstScreenBudget`、`FirstScreenFile`、`FirstScreenKind`、`FirstScreenOptions`、`FirstScreenReport`、`FlowLocator`、`FlowPage`、`FreePortOptions`

`GuardFinding`、`IgnoreRule`、`ImageDiff`、`ImageDiffOptions`、`InteractionMeasure`、`KeyboardCheckOptions`、`LicensingCheckOptions`、`LicensingRecord`、`LicensingSource`、`LighthouseFunction`

`LighthouseOptions`、`LighthouseResult`、`LighthouseRow`、`LintVercelOptions`、`MapInteractionContext`、`MapInteractionOptions`、`NamesOnlyOptions`、`OnTheFlyCompression`、`PerfBudget`、`PerfInteractions`

`PerfMeasure`、`PerfMeasureModule`、`PerfModule`、`PortRange`、`PrecompressState`、`PrecompressedFolder`、`RgbaImage`、`RobotsResult`、`ServeCommonOptions`、`ServeEncoding`

`ServeSiteOptions`、`ServeStaticOptions`、`ServeVercelOptions`、`ServedSite`、`SiteCheckReport`、`SiteChecker`、`SiteConfig`、`SiteContext`、`SiteIssue`、`SitePerfOptions`

`SiteRequest`、`SiteRoute`、`SiteRouter`、`SmokeBaseline`、`SmokeBrowser`、`SmokeCheck`、`SmokeExpectation`、`SmokeOptions`、`SmokePage`、`SmokePageResult`

`SmokeReport`、`SmokeRoute`、`SmokeSettle`、`SmokeShot`、`SmokeStep`、`SmokeStepResult`、`SmokeTarget`、`SmokeViewport`、`SmokeVisit`、`StaticRouterOptions`

`VercelConfig`、`VercelHas`、`VercelHeaderRule`、`VercelIgnoreOptions`、`VercelRedirect`、`VercelRequest`、`VercelResponse`、`VercelRewrite`、`VercelSiteOptions`

</details>

<!-- exports:end -->

<a id="perf"></a>

### `@dajiaohuang/orbcraft/perf`

使用本地浏览器和指定节流条件测量页面。记录设备、版本、运行次数及缓存状态。

`median(values: readonly (number | null | undefined)[]): number | null`

<details><summary>展开 32 个导出名称</summary>

**运行时**

`browserDebugPort`、`browserPid`、`CLOSE_TIMEOUT_MS`、`closeBrowser`、`compressArg`、`interactionMedians`、`killProcessTree`、`launchBrowser`、`measurePages`、`median`

`pagePaths`、`parseArgs`、`PRESETS`、`processAlive`、`serveBuild`、`serveStatic`、`stageMedians`、`stagesArg`、`USAGE`、`visit`

**仅类型**

`InteractionMedian`、`InteractionsByPage`、`InteractionsConfig`、`InteractionStep`、`InteractionTiming`、`PageMeasure`、`PerfStage`、`PhonePreset`、`ServeCompress`、`StageMedian`

`Visit`、`VisitOptions`

</details>

<a id="perf-steps"></a>

### `@dajiaohuang/orbcraft/perf/steps`

把拖动、滚轮和点选描述为可重复的步骤。明确终点是下一帧还是数据就绪。

`interactionStepKinds(): string[]`

<details><summary>展开 40 个导出名称</summary>

**运行时**

`blockingTime`、`DEFAULT_INTERACTIONS`、`interactionsByPage`、`interactionsFor`、`interactionStepKinds`、`interactionStepName`、`measureInteractions`、`measureStages`、`median`、`quantile`

`registerInteractionStep`、`requireMedian`、`runInteractionStep`、`spread`、`stageUntilName`、`startInteractionTiming`、`stopInteractionTiming`、`timeInteraction`、`waitForStage`

**仅类型**

`BlockingTimeOptions`、`BoxPoint`、`InteractionBox`、`InteractionContext`、`InteractionPage`、`InteractionsByPage`、`InteractionsConfig`、`InteractionsSpec`、`InteractionStep`、`InteractionStepRunner`

`InteractionTiming`、`InteractionTouch`、`InteractionTouchPoint`、`MeasureInteractionsOptions`、`MedianEven`、`MedianOptions`、`PerfStage`、`Spread`、`StageTiming`、`StageUntil`

`StepStage`

</details>

<a id="packs-stage-atlas"></a>

### `@dajiaohuang/orbcraft/packs/stage-atlas`

只在 Node 中使用。把请求的资料包组（`solar`、`paleo`）连同来源证据复制到站点的 `packs/` 目录，先按清单核对文件和 SHA-256。不清理目标目录，不跟随符号链接。安装包只带工具，不带资料包：用 `{packs}`、命令行 `--packs <目录>` 或环境变量 `ORBCRAFT_PACKS` 指定本地资料包根目录。命令行入口是 `orbcraft-stage-atlas <目标目录> solar|paleo`。

`stageAtlasPacks(destination: string, ...groups: [...AtlasPackGroup[], StageAtlasOptions] | AtlasPackGroup[]): StageAtlasResult`

<!-- exports:start -->

**运行时**

`checkoutPacks`、`stageAtlasPacks`

**仅类型**

`AtlasPackGroup`、`StageAtlasOptions`、`StageAtlasResult`

<!-- exports:end -->

<a id="packs-bundle-notices"></a>

### `@dajiaohuang/orbcraft/packs/bundle-notices`

只在 Node 中使用。按 esbuild 元文件列出真正打进产物的依赖许可。Orbcraft 自己的许可只在开头出现一次，从 `node_modules` 引入的安装包不再重复列出。同一库同一版本的多份拷贝合并为一条，版本或许可文本不同时报错。

`bundleNotices(metafile: NoticeMetafile, root?: string): string`

<!-- exports:start -->

**运行时**

`bundleNotices`

**仅类型**

`NoticeMetafile`

<!-- exports:end -->

## 专题与历史资料

- [分块体积的比较口径](../bundle-0159.md)
- [延迟加载与首屏预算](../bundler-0156.md)
- [构建后校验块名](../bundler-0157.md)
- [无哈希入口与复制上限](../bundler-0158.md)
- [让可选地图按需加载](../bundling.md)
- [怎样读入口体积表](../entry-sizes.md)
- [名称与投影分块](../names-chunks.md)
- [站点接入顺序](../sitekit-0170.md)
- [发布前的站点检查](../sitekit-0190.md)
- [资源处理与交互测量](../tooling-0200.md)

## 发版与站点升级

一条命令完成发版和全部站点升级：

```powershell
bun tools/release.ts 0.32.0 --dry-run   # 只检查前提并预览发行说明
bun tools/release.ts 0.32.0
```

前提是在 `next` 分支，并且 `docs/releases.md` 已经写好 `### 0.32.0` 一节。脚本改版本号、README 安装段和集成契约标题，跑 check、build:lib、单元测试和打包测试，打包、提交、打标签，推送 `next`、`main` 和标签，创建 GitHub release 并下载核对哈希，最后调用站点升级。Windows 上请在 PowerShell 或 cmd 中运行：打包测试要用系统自带的 tar。

站点依赖直接指向 release 资产，例如 `"@dajiaohuang/orbcraft": "https://github.com/WorldOfOrbcraft/orbcraft/releases/download/v0.31.0/dajiaohuang-orbcraft-0.31.0.tgz"`，锁文件记录 integrity，仓库里不再存 tarball。单独升级站点：

```sh
bun tools/sites/upgrade.ts --tarball <tgz> --url --dry-run
bun tools/sites/upgrade.ts --tarball <tgz> --url --push
```

脚本在同级目录里找出依赖 orbcraft 的站点，改写依赖，替换被跟踪文件里旧版本的文件名与哈希，用 bun 刷新锁文件，再并行运行站内的 `check`、`build`、`test`，全部通过才按路径提交并推送。有已修改的被跟踪文件或已在新版本的站会跳过；失败的站保留改动不提交，报告里给出失败步骤和日志。`--config` 指向的 JSON 可以排除仓库、为某站指定推送引用或检查脚本。

<a id="release-preflight"></a>

### 打标签前的站点类型检查（0.43）

0.42 移动了 `fastInverse`，evo-neon 的类型检查在打标签之后才失败。自 0.43 起，`tools/release.ts` 在打包之后、提交和打标签之前运行 `tools/sites/preflight.ts`。它对升级脚本会处理的每个站点并行做以下几步：

1. 在系统临时目录里用 `git worktree add --detach` 检出该站的 HEAD。站点仓库本身和未提交的改动都不碰。
2. 把站点主检出里被 git 忽略的生成源码（如 `src/generated/*.json`、`.ts`）复制进工作树，跳过 `node_modules`、`dist`、`public` 等目录和 `.env*`。这些文件不在 HEAD 里，缺了会让类型检查误报。`--no-generated` 关闭这一步。
3. 把 orbcraft 依赖指向刚打出的 tarball，运行 `bun install`。
4. 站点有 `typecheck` 脚本就运行它。没有时，`tsconfig.json` 含 `references` 的运行 `tsc -b`，其余运行 `tsc --noEmit -p tsconfig.json`。
5. 检查失败时，换回站点自己的 package.json 和 bun.lock 再跑一遍，只把新版本多出来的诊断算作破坏。
6. 移除工作树，日志留在临时目录里。

结果分五类。`ok` 是通过；`breaks` 是新版本多出诊断，或者无法装回原依赖来对比；`failing` 是原依赖上同样失败，不阻止发版；`error` 是检出或安装失败，什么也没检查到；`skipped` 是既没有 `typecheck` 脚本也没有 tsconfig.json，或者依赖不是 tarball。有 `breaks` 或 `error` 时发版停止，已改的版本号恢复原样，什么都不提交。确认要照发时加 `--allow-breaking`，`--skip-preflight` 则跳过这一步。

```powershell
bun tools/release.ts 0.43.0 --dry-run --preflight     # 打包当前代码，只跑站点类型检查
bun tools/sites/preflight.ts --tarball <tgz> --config D:/repo/orbcraft/.local/sites.json --jobs 6
```

`--sites a,b` 只查列出的站点，`--keep` 保留工作树以便排查，`--timeout-min` 设每条命令的时限，默认 15 分钟。超时只停止这条命令自己启动的进程树。站点的发现规则与升级脚本共用 `tools/sites/sites.ts`。

自 0.44 起可加 `--build`，在同一工作树里类型检查之后再运行站点的 `build` 脚本。判定方式与类型检查相同：用新包构建失败时，换回原依赖再构建一次。原依赖上能通过的记为 `breaks`，同样失败的记为 `failing`，没有 `build` 脚本的记为 `skipped`。结果写在报告每个站点的 `build` 字段。构建的 `breaks` 或 `error` 与类型检查一样会阻止发版。这一项默认关闭，`tools/release.ts` 要加 `--preflight-build` 才会运行。构建比类型检查慢，有些站点还要读不在 git 里的数据。工作树放在临时目录的长路径下，Windows 的 8.3 短名（`DAJIAO~1`）会让 vite 算出越出根目录的 HTML 路径。

```powershell
bun tools/sites/preflight.ts --tarball <tgz> --config D:/repo/orbcraft/.local/sites.json --root D:/repo --jobs 4 --build
```

以 0.44 开发中的代码（版本号仍是 0.43.0）对 28 个站点试跑 `--build`，类型检查 28 个都是 `ok`。构建 26 个 `ok`，2 个 `failing`，原依赖上同样失败：evo-neon 的 `build` 要读本地 `data/`，traveller-atlas 要先运行 `bun run fetch` 下载缓存。每站构建 2 至 16 秒，4 路并行全程约 3 分钟。首次试跑时 glorantha-atlas 判为 `breaks`，原因就是上面的短路径问题，改用长路径后通过。

以 0.42.0 当前代码对 28 个站点试跑，复制生成文件后 28 个都是 `ok`。不复制时 scp、warhammer、traveller、stellaris 因缺 `src/generated` 下的 JSON 而判为 `failing`。用 0.41.0 的包对照时，evo-neon 判为 `breaks`，报 `Cannot find module '@dajiaohuang/orbcraft/terrain/fast-inverse'`，发版停止。

新能力的接入另起任务，只派给确有需要的站点，并附前后数值。
