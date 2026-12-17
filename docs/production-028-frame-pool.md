# Cancellable frame sequences

Pass the export's `AbortSignal` to `renderFrames`. The same signal can cancel both the iterator and an asynchronous sink.

```ts
import {renderFrames} from '@dajiaohuang/orbcraft/production/node'

for await (const frame of renderFrames(scene, count, {encode: 'png', signal})) {
  await saveFrame(frame.index, frame.bytes!, signal)
}
```

With `manualRelease: true`, call `frame.release()` when the sink has finished using the RGBA view. Cancelling the iterator rejects pending reads even when a sink still holds every buffer. A frame already handed to the sink stays valid until it is released. The calling-thread renderer finishes the synchronous frame already in progress before it can observe a cancellation on the same thread.

Run `rtk proxy bun tools/perf/production-028-frame-pool.ts` to count full-size RGBA allocations over six 1024 × 1024 frames. The calling-thread path now allocates one 4 MiB buffer with automatic release. The previous code allocated all three default buffers up front, totalling 12 MiB. The measurement covers the frame pool. Renderer scratch space and encoded output have their own allocations. Worker pools also cap their RGBA capacity at the total number of frames in short clips.
