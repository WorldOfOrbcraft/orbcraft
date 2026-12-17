# Aligned HTTP range reads

Enable `range.alignChunks` in `cogSource` or `openCog` when neighboring raster windows repeatedly touch the same byte ranges.

```ts
import {cogSource} from '@dajiaohuang/orbcraft/data'

const terrain = cogSource(url, 0, {
  range: {alignChunks: true, chunkBytes: 64 * 1024, version: assetRevision},
})
```

`cogSource` shares a bounded byte cache across window reads. Set `version` only for an immutable revision. A known strong `etag` can also enable reuse across readers sharing a cache. Without either, the reader can still coalesce simultaneous requests for a chunk and discover a strong ETag for subsequent reads within that reader.

An aligned fetch can include bytes outside the requested window. Choose a block size based on access locality and transfer costs. The default uses exact request boundaries. Results retain the requested start and stop at EOF, and each caller gets its own byte array.

Run `rtk proxy bun test tests/unit/data-028-range.spec.ts` to reproduce the request counts. In the synthetic fixture, reading inclusive windows 2–13 and 6–15 with 8-byte chunks and a shared immutable cache changed four GETs carrying 22 response bytes into two GETs carrying 16 response bytes. This measures origin reads and response bodies for those windows.
