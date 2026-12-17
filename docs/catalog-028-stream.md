# Streaming point catalogues

`pointCatalogStream` accepts a `Response` or `ReadableStream<Uint8Array>`. It yields each complete level in file order, including that level's index, starting point index and the file's declared level and point counts.

```ts
import {pointCatalogStream} from '@dajiaohuang/orbcraft/overlays/cloud'

const response = await fetch('/content/stars.bin', {signal})
if (!response.ok) throw new Error(`Catalogue HTTP ${response.status}`)
for await (const level of pointCatalogStream(response, {signal})) {
  drawLevel(level)
}
```

Chunk boundaries can split any field. The decoder assembles only the level being read and does not concatenate earlier levels. Returned floating-point views refer to their own level's bytes. Keep the levels your application needs. Breaking the loop cancels the reader and releases its stream lock. A truncated stream rejects when the decoder needs the missing bytes. `decodePointCatalog` remains available for complete buffers and growing prefixes.

Pass the same AbortSignal to the fetch and decoder. Aborting while a consumer is paused between levels cancels the reader immediately. A later request for another level observes the abort. The buffer decoder requires the 20-byte fixed header. A partial attribute table or its alignment padding returns `complete: false`, `byteLength: 0` and no levels. Supply the full, longer prefix on the next call. Keep each catalogue's previous result separate.

## Fixed-point coordinates

```ts
import {encodePointCatalog} from '@dajiaohuang/orbcraft/overlays/cloud'

const bytes = encodePointCatalog(stars, {
  dimensions: 3,
  coordinates: star => [star.x, star.y, star.z],
  levels,
  precision: 'fixed32',
  scale: 100,
})
```

Scale is the number of integer steps per coordinate unit. Use an array of scales to set the scale separately for each level. Each coordinate is rounded to the nearest step, with ties toward positive infinity. Both decoders divide the signed integer by the scale and return `Float64Array` coordinates. For accepted coordinates, quantization error is at most `0.5 / scale` per axis, plus floating-point roundoff. A scale of 100 gives a 0.005-unit error bound and preserves coordinates already rounded to hundredths within the signed int32 range. The encoder rejects invalid scales, nonfinite fixed-point coordinates and rounded integers outside that range.

Fixed point writes OPCT v2. Each level begins with a little-endian float64 scale. Its coordinate block uses four byte planes from least to most significant, with each signed int32 mapped by ZigZag. This groups high bytes of small magnitudes together for compression. Existing float32 and float64 catalogues keep their OPCT v1 layout. Attributes and names keep their existing representation in both versions.

## Orion’s Arm Atlas measurement

Run `rtk proxy bun tools/perf/catalog-028-stream.ts` for the self-contained fixture or pass the path to the Orion’s Arm Atlas `stars.bin` to reproduce the site measurement. The tested site file contained 11,646 points. At scale 100, every point's original decimal coordinates were recovered exactly after reconstructing the source decimals from the legacy `d` column.

| Encoding | Raw bytes | Brotli bytes |
| --- | ---: | ---: |
| Existing float32 catalogue | 746,280 | 263,442 |
| Fixed point with all attribute columns | 746,304 | 255,224 |
| Fixed point with the now-unneeded `d` column removed | 699,720 | 259,771 |

With 16 KiB chunks, the old prefix-concatenating path copied 17,703,720 prefix bytes and decoded 99,246 point rows across repeated passes. The streaming path copied zero whole prefixes and decoded 11,646 point rows. Individual levels still require assembly when their bodies span chunks. These figures measure the tested catalogue, chunk size and loader behavior.
