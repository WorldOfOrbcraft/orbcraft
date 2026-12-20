# 加载、缓存与并发

[全库手册](../README.md) · [集成契约](../integration-contract.md)

存储层压缩和 HTTP 传输压缩可能同时存在。以下输入已经是原始字节，限制输出最多为 3 字节。

```ts
import { decodeStoredBytes } from '@dajiaohuang/orbcraft/data/bytes'

const bytes = await decodeStoredBytes(Uint8Array.of(65, 66, 67), {
  encoding: 'none', maximumBytes: 3
})
console.log(new TextDecoder().decode(bytes))
```

结果为 ABC。读取远端压缩文件时，用 `maximumEncodedBytes` 约束交给解码器的响应体，用 `maximumBytes` 约束解压后的内容。不要只依赖 Content-Length。

一次视口更新创建一个取消信号。把数据集 ID、修订号、字节范围和解码参数放入缓存键。收到结果时再次比较请求版本。若多个视图共享请求，取消一个订阅时需要保留其他订阅的结果。

远端 COG 的相邻窗口常会读取同一段字节。`cogSource` 默认为每个数据源创建一个 8 MiB 的字节缓存，`range.cache` 可以传入共享的缓存，但缓存只在同一次获取和相同凭据范围内复用。设置 `range.alignChunks` 后，读取范围对齐到 `chunkBytes` 的整块，块在缓存中共享。`version` 只用于不可变的资源版本。没有版本或强 `etag` 时，同一读取器仍会合并同一块的并发请求。`requireValidator` 为 `true` 时，拒绝没有显式版本或强 ETag 的响应。

对齐读取可能取回窗口之外的字节，块大小要依据访问的局部性和传输成本选取。默认仍按请求边界读取，每个调用者取得自己的字节数组。

```ts
import { cogSource } from '@dajiaohuang/orbcraft/data'

const terrain = cogSource(url, 0, {
  range: { alignChunks: true, chunkBytes: 64 * 1024, version: assetRevision }
})
```

<a id="streaming-network-0490"></a>

## 流式请求：优先级、退避和状态（0.49）

分块地形要同时处理三件事：先加载重要的瓦片，视角离开后停止过时的请求，网络出错时界面能说明情况。三个入口按这个顺序组合，`./terrain/streaming` 的 `TerrainStreamer` 已经把它们接好。

```ts
import {NetworkStatus, navigationSignal, watchOnline} from '@dajiaohuang/orbcraft/data/network'
import {TileRequestQueue} from '@dajiaohuang/orbcraft/data/tile-queue'

const status = new NetworkStatus()
watchOnline(status)
const queue = new TileRequestQueue({concurrency: 6, status})
queue.abortOn(navigationSignal().signal)
// 每帧：queue.request(key, load, {priority}) ……然后 queue.retain(wantedKeys)
```

- **队列**。优先级高的先开始，同优先级按请求顺序。同一个键的请求共享一次加载。调用方各自的信号只让自己退出，最后一个调用方离开时才中止加载。`retain(keys)` 取消不在集合里的请求，正在运行的也会中止。
- **退避**。`fetchBytesResilient` 和 `resilientFetch` 默认最多尝试 4 次，等待时间从 250 ms 开始翻倍，上限 15 s，默认用全抖动。服务器给出的 `Retry-After` 优先，上限 30 s。离线时先等到恢复在线再重试，404 和 410 返回 `null`，表示没有这块瓦片。`attemptTimeoutMs` 限制每次尝试等待响应头的时间。`fetchWithRetry` 新增了 `delayMs` 函数形式、`onRetry` 和 `wait` 三个可选项，不传时行为与之前相同。
- **状态**。`NetworkStatus` 的 `subscribe` 和 `getSnapshot` 符合 React `useSyncExternalStore` 的约定。快照只在有变化时更换对象，通知按微任务合并。状态按 `offline`、`degraded`（默认连续 3 次失败）、`retrying`、`loading`、`idle` 的顺序判定，`lastError` 带有标签、状态码和时间。
- **内存与持久层**。`TileCache` 的字节预算不是硬上限：当前帧固定的瓦片永远不会被驱逐，视角移走后再缩回预算以内。`createTilePersistence({database})` 在浏览器里使用 IndexedDB（基于 `PersistentByteStore`，配额不足或超时时直接跳过，不影响加载）。Node 和 Bun 里改用内存层。写入在后台排队，突发写入默认最多排队 32 MiB，超出部分不写入持久层。`namespace` 用来区分数据版本。不同命名空间的记录默认保留，靠 LRU 预算淘汰。只有一个瓦片集独占数据库时才打开 `dropOtherNamespaces`。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="data-bytes"></a>

### `@dajiaohuang/orbcraft/data/bytes`

读取普通或以 gzip 存储的二进制资源。分别限制浏览器响应体和解压结果。

`isGzip(bytes: Uint8Array): boolean`

**运行时**

`decodeStoredBytes`、`fetchBytes`、`GZIP_MIN_BYTES`、`inflateBytes`、`inflateStream`、`isGzip`、`registerStoredDecoder`、`startsAsGzip`、`storedEncoding`

**仅类型**

`FetchBytesOptions`、`InflateFormat`、`StoredBytesOptions`、`StoredDecoder`

<a id="data-stream"></a>

### `@dajiaohuang/orbcraft/data/stream`

限量读取字节流、逐行解析 NDJSON 或按窗口调度分片。取消时释放上游读取器。

`decodeGzipBytes(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>, maximumBytes: number, signal?: AbortSignal): Promise<ArrayBuffer>`

<details><summary>展开 16 个导出名称</summary>

**运行时**

`ByteLimitError`、`checkContentLength`、`createShardWindow`、`decodeGzipBytes`、`readBoundedStream`、`readDeclaredBody`、`readMaybeGzip`、`readNdjsonLines`、`readStreamArtifact`

**仅类型**

`DeclaredBodyFailure`、`DeclaredBodyOptions`、`FetchRequest`、`MaybeGzipOptions`、`NdjsonLineOptions`、`ShardWindowDiagnostics`、`StreamArtifactOptions`

</details>

<a id="data-cache"></a>

### `@dajiaohuang/orbcraft/data/cache`

按容量缓存读取结果并合并重复请求。键中包含内容版本、资源和所需范围。

`memoLast<A extends readonly unknown[], R>(compute: (...args: A) => R, equals?: (previous: A, next: A) => boolean): Memo<A, R>`

<details><summary>展开 30 个导出名称</summary>

**运行时**

`ByteBudget`、`ByteCache`、`CacheGroup`、`ConditionalResource`、`HttpRangeReader`、`IdleResource`、`memoLast`、`memoLastAsync`、`memoLastReuse`、`memoMap`

`memoWeak`、`validateRangeResponse`

**仅类型**

`AsyncMemo`、`ByteCacheDiagnostics`、`ByteCacheGetOptions`、`ByteCacheKey`、`ByteCacheOptions`、`ByteReservation`、`CacheGroupOptions`、`CacheKey`、`ClearableCache`、`ConditionalResourceOptions`

`ConditionalResult`、`EvictionReason`、`HttpRange`、`HttpRangeReaderOptions`、`IdleResourceOptions`、`KeyedMemo`、`Memo`、`RangeResponseExpectation`

</details>

<a id="data-persistent"></a>

### `@dajiaohuang/orbcraft/data/persistent`

将可再生成的字节保存在 IndexedDB 等持久层。遇到配额不足时仍应能回源读取。

`cacheStorageAvailable(): boolean`

**运行时**

`cacheStorageAvailable`、`cacheVerified`、`networkFirst`、`PersistentByteStore`、`pruneCacheStorage`

**仅类型**

`CacheVerifiedOptions`、`NetworkFirstOptions`、`PersistentByteStoreDiagnostics`、`PersistentByteStoreOptions`

0.50 起 `maxBatchWrites` 把同一命名空间里排队的写入合并成一个事务（默认 1，与之前相同），`writeMany` 直接写入一组同命名空间的记录。
预算、淘汰和字节回执的规则不变。Chromium 中排队写入 96 条 16 KiB：逐条事务 634.4 ms，每批 32 条 27.2 ms。

<a id="data-decode-worker"></a>

### `@dajiaohuang/orbcraft/data/decode-worker`

在 Worker 里解码高程图片、quantized-mesh 和 PNG。Worker 不可用或启动失败时改在页面解码并一直保持；瓦片自身的错误（`PngError`、`QuantizedMeshError`）照常抛出，类别不变。
用法见[数据集自己的几何误差与 Worker 解码](terrain.md#terrain-dataset-error-0500)。

`createTileDecoder(options?: TileDecoderOptions): TileDecoder`

<!-- exports:start -->

**运行时**

`createTileDecoder`

**仅类型**

`DemValueOptions`、`TileDecoder`、`TileDecoderDiagnostics`、`TileDecoderOptions`

<!-- exports:end -->

<a id="data-verified"></a>

### `@dajiaohuang/orbcraft/data/verified`

校验文件摘要和响应，解析可信清单引用的资源。预期摘要由宿主从独立可信记录提供。

`isSha256Hex(value: unknown): value is string`

<details><summary>展开 27 个导出名称</summary>

**运行时**

`assertSha256`、`fetchJson`、`fetchText`、`fetchVerified`、`fetchVerifiedJson`、`fetchWithRetry`、`IntegrityError`、`isGzip`、`isSha256Hex`、`parseVerifiedJson`

`readErrorText`、`resolveFileUrl`、`retryAfterMs`、`safeRelativePath`、`sha256Hex`、`verifyResponse`

**仅类型**

`BoundedFetchOptions`、`FetchRetryEvent`、`FetchRetryOptions`、`JsonFetchFailure`、`JsonFetchOptions`、`TextFetchFailure`、`TextFetchOptions`、`VerificationFailure`、`VerifiedFetchOptions`、`VerifiedFile`、`VerifiedResponse`

</details>

<a id="data-concurrency"></a>

### `@dajiaohuang/orbcraft/data/concurrency`

组合并发限制、取消、截止时间、重试和分时任务。先区分可重试错误与无效输入。

`raceAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T>`

<details><summary>展开 37 个导出名称</summary>

**运行时**

`abortableDelay`、`Admission`、`deadlineSignal`、`debounce`、`eachInSlices`、`frameCoalesce`、`frameLoop`、`lazyOnce`、`linkSignals`、`mapBounded`

`poll`、`raceAbort`、`retry`、`runInSlices`、`runToEnd`、`SharedFlights`、`singleFlight`、`throttle`、`timeSlicer`、`VectorAdmission`

`WeightedAdmission`、`yieldToEventLoop`

**仅类型**

`AdmissionDiagnostics`、`AdmissionOptions`、`Deadline`、`Debounced`、`FrameLoop`、`FrameScheduleOptions`、`Lazy`、`MapBoundedOptions`、`Poller`、`PollOptions`

`RetryOptions`、`SharedFlight`、`SliceOptions`、`Throttled`、`WeightedAdmissionOptions`

</details>

<a id="data-network"></a>

### `@dajiaohuang/orbcraft/data/network`

退避重试、在线等待、导航时中止和可订阅的网络状态。界面直接读取状态快照。

`fetchBytesResilient(url: string, options?: FetchBytesResilientOptions): Promise<Uint8Array | null>`

<!-- exports:start -->

<details><summary>展开 18 个导出名称</summary>

**运行时**

`HttpStatusError`、`NetworkStatus`、`backoffDelay`、`fetchBytesResilient`、`navigationSignal`、`resilientFetch`、`waitUntilOnline`、`watchOnline`

**仅类型**

`BackoffOptions`、`FetchBytesResilientOptions`、`NavigationSignal`、`NavigationSignalOptions`、`NetworkError`、`NetworkRequestHandle`、`NetworkSnapshot`、`NetworkState`、`NetworkStatusOptions`、`ResilientFetchOptions`

</details>

<!-- exports:end -->

<a id="data-tile-queue"></a>

### `@dajiaohuang/orbcraft/data/tile-queue`

带优先级、并发上限和取消的瓦片请求队列。每帧用 `retain` 取消不再需要的请求。

`TileRequestQueue.request(key: string, load: (signal: AbortSignal) => Promise<T>, options?: TileRequestOptions): Promise<T>`

<!-- exports:start -->

**运行时**

`TileRequestCancelled`、`TileRequestQueue`

**仅类型**

`TileQueueDiagnostics`、`TileQueueOptions`、`TileRequestOptions`

<!-- exports:end -->

<a id="data-tile-store"></a>

### `@dajiaohuang/orbcraft/data/tile-store`

软预算的 LRU 瓦片缓存（当前帧固定的瓦片不会被驱逐），以及 IndexedDB 或内存持久层。

`createTilePersistence(options?: TilePersistenceOptions): TilePersistence`

<!-- exports:start -->

**运行时**

`TileCache`、`createTilePersistence`、`indexedDbTilePersistence`、`memoryTilePersistence`

**仅类型**

`IndexedDbTilePersistenceOptions`、`TileCacheDiagnostics`、`TileCacheOptions`、`TilePersistence`、`TilePersistenceDiagnostics`、`TilePersistenceOptions`

<!-- exports:end -->

<a id="data-shards"></a>

### `@dajiaohuang/orbcraft/data/shards`

使用散列前缀或有序范围定位分片。查询前确认排序规则和边界包含关系。

`hashShardPrefix(id: string, bytes?: number): Promise<string>`

**运行时**

`compareCodeUnits`、`findRangeShard`、`floorIndex`、`hashShardPrefix`、`lowerBound`、`nearestIndex`、`nearestIndexLinear`、`partitionPoint`、`prefixShardKey`、`upperBound`

**仅类型**

`RangeShard`

<a id="server"></a>

### `@dajiaohuang/orbcraft/server`

解析只读请求、字节范围和缓存头。路由授权、文件范围和错误响应由服务端负责。

`cacheControl(policy: CachePolicy): string`

<details><summary>展开 26 个导出名称</summary>

**运行时**

`abortOnClose`、`acceptsEncoding`、`cacheControl`、`cacheHeaders`、`HttpError`、`IMMUTABLE_RELEASE`、`MUTABLE_CONTENT`、`NO_STORE`、`parseBbox`、`parseByteRange`

`parseOffsetPage`、`rangeRequestHeaders`、`readOnlyHandler`、`relayValidator`、`sendCached`、`sendJson`、`setHeaders`

**仅类型**

`BboxOptions`、`CachedBody`、`CachePolicy`、`OffsetPage`、`OffsetPageOptions`、`ReadOnlyContext`、`ReadOnlyOptions`、`RequestLike`、`ResponseLike`

</details>

<a id="data-bytes-standalone"></a>

### `@dajiaohuang/orbcraft/data/bytes/standalone`

独立构建的字节加载和解压入口，适合单独复制到自管的加载环境中。与 `./data/bytes` 的 API 相同。

<details><summary>展开 13 个导出名称</summary>

**运行时**

`decodeStoredBytes`、`fetchBytes`、`GZIP_MIN_BYTES`、`inflateBytes`、`inflateStream`、`isGzip`、`registerStoredDecoder`、`startsAsGzip`、`storedEncoding`

**仅类型**

`FetchBytesOptions`、`InflateFormat`、`StoredBytesOptions`、`StoredDecoder`

</details>

## 专题与历史资料

- [数据读入、修复与定位](../data-0160.md)
