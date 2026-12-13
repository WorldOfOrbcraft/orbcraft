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

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="bundler"></a>

### `@dajiaohuang/orbcraft/bundler`

拆分模块、控制共享块、预加载路由和压缩资源。在生产构建上检查入口依赖图。

`isSplitPart(id: string): boolean`

<details><summary>展开 56 个导出名称</summary>

**运行时**

`ACCEPTS_BROTLI`、`BUNDLER_MODULES`、`compressStored`、`copyChunks`、`copySharedChunks`、`DEFAULT_COPY_MAX_BYTES`、`DEFAULT_LIBRARY_COPY_MAX_BYTES`、`DEFAULT_MIN_PART_SIZE`、`DEFAULT_SPLIT_MODULES`、`defaultCopyMaxBytes`

`extensionPattern`、`firstScreenGuard`、`hashIn`、`isLibraryModule`、`isSplitPart`、`misplacedModules`、`PRECOMPRESS_DATA_EXTENSIONS`、`PRECOMPRESS_EXTENSIONS`、`PRECOMPRESS_FILES`、`precompressAssets`

`renameChanged`、`routePreload`、`routePreloadScript`、`routePreloadTable`、`routeTest`、`splitModule`、`splitModules`、`splitSource`、`storeCompressed`、`vercelBrotliRoutes`

**仅类型**

`CopiedChunk`、`CopyCandidate`、`CopyChunksOptions`、`CopySharedChunksOptions`、`CopySharedChunksPlugin`、`FirstScreenGuardOptions`、`FirstScreenGuardPlugin`、`FirstScreenModule`、`HashedChunk`、`PrecompressedFile`

`PrecompressOptions`、`PrecompressResult`、`RenamedFile`、`RenameOptions`、`RenameResult`、`RoutePreload`、`RoutePreloadOptions`、`RoutePreloadPlugin`、`RoutePreloadRow`、`SplitModulesOptions`

`SplitModulesPlugin`、`StoreCompressedOptions`、`StoreCompressedPlugin`、`StoredFile`、`VercelBrotliOptions`、`VercelRoutes`

</details>

<a id="site"></a>

### `@dajiaohuang/orbcraft/site`

定义站点配置，检查首屏、授权记录和托管规则，在本地运行冒烟。只在构建或测试进程导入。

`compileVercelSource(source: string): CompiledSource`

<details><summary>展开 110 个导出名称</summary>

**运行时**

`brotliFolders`、`buildInputs`、`checkLicensing`、`checkNamesOnly`、`checkPerfBudgets`、`checkVercelIgnore`、`compileVercelSource`、`CONTENT_TYPES`、`contentGuard`、`defineSite`

`extensionPattern`、`findSiteConfig`、`FIRST_SCREEN_BUDGET`、`forbiddenFields`、`formatVercelJson`、`HASHED_NAME`、`htmlFirstScreen`、`ignoredBy`、`IMMUTABLE`、`implicitRedirect`

`licensingTemplate`、`lintVercelConfig`、`listOutput`、`loadSiteConfig`、`mapInteraction`、`matchVercelSource`、`measureFirstScreen`、`measureSite`、`NAMES_ONLY_FIELDS`、`namesOnlyAudit`

`NO_CACHE`、`parseIgnore`、`PRECOMPRESS_DATA_EXTENSIONS`、`PRECOMPRESS_EXTENSIONS`、`precompressAssets`、`precompressedFolders`、`precompressSite`、`precompressState`、`registerSiteChecker`、`routeVercel`

`runSiteChecks`、`runSmoke`、`serveVercel`、`SITE_CHECKERS`、`SITE_PRECOMPRESS_EXTENSIONS`、`siteConfigFiles`、`siteOutputDir`、`siteServeConfig`、`siteVercelConfig`、`SMOKE_CHECKS`

`SMOKE_VIEWPORTS`、`smokeName`、`staticImports`、`unregisterSiteChecker`、`uploadSize`、`VERCEL_SCHEMA`、`vercelSiteConfig`、`writeSiteVercelJson`

**仅类型**

`BuildInput`、`CompiledSource`、`ContentGuardOptions`、`FirstScreenBudget`、`FirstScreenFile`、`FirstScreenKind`、`FirstScreenOptions`、`FirstScreenReport`、`GuardFinding`、`IgnoreRule`

`InteractionMeasure`、`LicensingCheckOptions`、`LicensingRecord`、`LicensingSource`、`LintVercelOptions`、`MapInteractionContext`、`MapInteractionOptions`、`NamesOnlyOptions`、`PerfBudget`、`PerfInteractions`

`PerfMeasure`、`PerfMeasureModule`、`PerfModule`、`PrecompressedFolder`、`PrecompressState`、`RobotsResult`、`ServedSite`、`ServeVercelOptions`、`SiteChecker`、`SiteCheckReport`

`SiteConfig`、`SiteContext`、`SiteIssue`、`SitePerfOptions`、`SmokeCheck`、`SmokeOptions`、`SmokePage`、`SmokePageResult`、`SmokeReport`、`SmokeRoute`

`SmokeShot`、`SmokeViewport`、`SmokeVisit`、`VercelConfig`、`VercelHas`、`VercelHeaderRule`、`VercelIgnoreOptions`、`VercelRedirect`、`VercelRequest`、`VercelResponse`

`VercelRewrite`、`VercelSiteOptions`

</details>

<a id="perf"></a>

### `@dajiaohuang/orbcraft/perf`

使用本地浏览器和指定节流条件测量页面。记录设备、版本、运行次数及缓存状态。

`median(values: readonly (number | null | undefined)[]): number | null`

<details><summary>展开 24 个导出名称</summary>

**运行时**

`browserPid`、`CLOSE_TIMEOUT_MS`、`closeBrowser`、`interactionMedians`、`killProcessTree`、`launchBrowser`、`measurePages`、`median`、`pagePaths`、`parseArgs`

`precompressedCopy`、`PRESETS`、`processAlive`、`serveBuild`、`serveStatic`、`USAGE`、`visit`

**仅类型**

`InteractionMedian`、`InteractionStep`、`InteractionTiming`、`PageMeasure`、`PhonePreset`、`Visit`、`VisitOptions`

</details>

<a id="perf-steps"></a>

### `@dajiaohuang/orbcraft/perf/steps`

把拖动、滚轮和点选描述为可重复的步骤。明确终点是下一帧还是数据就绪。

`interactionStepKinds(): string[]`

<details><summary>展开 20 个导出名称</summary>

**运行时**

`DEFAULT_INTERACTIONS`、`interactionStepKinds`、`interactionStepName`、`measureInteractions`、`quantile`、`registerInteractionStep`、`runInteractionStep`、`spread`、`startInteractionTiming`、`stopInteractionTiming`

`timeInteraction`

**仅类型**

`BoxPoint`、`InteractionBox`、`InteractionContext`、`InteractionPage`、`InteractionStep`、`InteractionStepRunner`、`InteractionTiming`、`MeasureInteractionsOptions`、`Spread`

</details>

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
