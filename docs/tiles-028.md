# 3D Tiles attachment and per-layer cache budgets

Use `@dajiaohuang/orbcraft/integrations` when tiles are optional. Its TypeScript declarations use a structural host interface and can be consumed without installing `three` or `3d-tiles-renderer`. The host still needs a real Three.js scene group, camera and renderer to attach a tiles layer at runtime. The renderer loads asynchronously on attachment. Use `@dajiaohuang/orbcraft/integrations/tiles` when the host needs immediate attachment and concrete Three.js types.

```ts
import {tiles3DModule} from '@dajiaohuang/orbcraft/integrations'

const layer = tiles3DModule(url, {maxBytes: 64 * 1024 * 1024, onError: reportError})
const detach = layer.attach({scene, camera, renderer, beforeRender, invalidate})
// Call detach when this host no longer uses the layer.
```

Each attached layer owns its tile cache and budget, which defaults to 128 MiB. The integration retains the renderer's standard tile eviction priority and scales its lower byte threshold for smaller budgets. The renderer's shared request and processing queues continue to enforce their default concurrency. The cache limits retained tile data, so total process memory also includes active renderer resources and downloads.

Both entries forward tile and tileset load errors to `onError`. The lazy entry also forwards asynchronous import and attachment failures. On the synchronous entry, an attachment failure throws to the caller. Detach is idempotent and removes the scene node, render hook and listeners. A pending asynchronous import cannot reattach a detached layer. Requests already in progress follow the underlying renderer's disposal behavior.
