# Running a force history in a worker

Import from `@dajiaohuang/orbcraft/simulation/forces`. A channel owns **one surface**. It runs the same [history](force-history.md) locally or in a dedicated worker. It keeps the [shallow water](shallow-water-native.md), ground, heat, air, seismic and [texture transport](surface-transport.md) state with the solver. Drawing, camera input and [probes](force-probe.md) use the last complete surface on the main thread.

## Share one factory between both entry points

```ts
// history.ts
import {
  createAdvectedForces, createForceHistory, type ForceHistoryFactory,
} from '@dajiaohuang/orbcraft/simulation/forces'

export const history: ForceHistoryFactory = initialBed => createForceHistory({
  initialBed,
  create: elevation => createAdvectedForces({
    width: 512, height: 256, material: 'ocean', elevation,
  }),
  activity: field => field.changing,
})
```

```ts
// force-worker.ts
import {serveForceChannel} from '@dajiaohuang/orbcraft/simulation/forces'
import {history} from './history'

serveForceChannel(history)
```

```ts
// Host entry. Supply the compiled worker URL and a coalescing frame scheduler.
import {createForceChannel} from '@dajiaohuang/orbcraft/simulation/forces'
import {history} from './history'

const surface = createForceChannel({
  create: history,
  worker: typeof Worker === 'function'
    ? () => new Worker(new URL('./force-worker.js', import.meta.url), {type: 'module'})
    : undefined,
  wake: requestFrame,
  onFailure: (error, recoverable) => reportFailure(error, recoverable),
  onRefusal: operation => reportRefusal(operation),
})

surface.base(bed)
surface.begin()
surface.add({kind: 'tsunami', lon: 173, lat: -18, radiusDeg: 5, strength: 0.3})
requestFrame()

function animate(dtSeconds: number) {
  surface.tick(dtSeconds)
  draw(surface.field)
  if (surface.active && !surface.waiting) requestFrame()
}
```

Here `bed`, `requestFrame`, `draw` and the two reports belong to the host. Omit `worker` for a synchronous host. No Worker or solver is allocated for a bed by itself. The first gesture starts the channel at the next tick. Treat all supplied beds as immutable throughout the session. They are borrowed on the client and cloned for the worker. Each bed is a row-major `Float32Array` of elevations in metres, starting in the north-west. The factory chooses dimensions and can build a provisional surface when the bed is absent.

## Input and time

1. Call `begin()` once per stroke, followed by one or more `add(event)` calls. Each event is copied. `add` and `undo` report acceptance into the queue. The history can subsequently refuse an operation. A reply reports the last refusal in that batch.
2. Request a frame on user input, terrain delivery or undo. Call `tick(dtSeconds)` once per host frame. At most one batch is in flight. Input arriving in the meantime retains its order. The accumulated duration is capped at 0.1 s by default, adjustable with the second argument. A stalled host can lose simulation time. Reset the host clock on resume to avoid a jump.
3. A local tick returns true when it has published a frame. A worker reply invokes `wake`. While `waiting` is true the host can idle or continue drawing the camera. `busy` indicates reconstruction. To pause physical time during reconstruction, use `tick(0)` until it finishes. Stop ticking to suspend work altogether. Account for a final reply already in flight.
4. `base(nextBed)` replays edits at their recorded times. `undo()` removes a stroke. `clear()` immediately retires outstanding work and keeps the latest supplied bed for the next session. `dispose()` also drops that bed and stops accepting input. Past replies cannot revive a cleared session.

`count` represents acknowledged strokes. It stays at least one while the first edit is pending or a failed session needs clearing. A host may use it to enable Reset. The chosen activity predicate controls when simulation work stops. The example keeps residual sub-threshold energy available for a later edit. Use the history default to continue through the solver's full physical settling time.

## Transfers and recovery

The optional low-level pair `createForcePublisher` and `createForceReader` is one-to-one. Send the returned packet with `forceTransfers(packet)`. The first packet and every change of solver identity reset the grid. Later packets include only channels whose revisions changed. Use monotonically increasing packet sequence numbers. A missing delta requires a new complete snapshot. Create a fresh reader for a new publisher.

The reader preserves the grid and wind-transport identities between resets. **Borrow arrays only for the current frame.** Copy anything needed across another tick or notification. `recycle()` returns displaced buffers for the sender. No buffer belonging to the live integrator or currently displayed frame is transferred away. At 512 × 256 a full frame with terrain, shoreline, independent lake levels and transported textures is at most 14 float planes, or 7 MiB. The optional `waterSpeedMps` and `waterJumpMps` planes travel with each revised water depth and departure. Together they add 1 MiB to a 512 × 256 ocean update. Pass `water: {speed: false}` (or call `setWaterPlanes`) to send only the planes the host reads; the values sent are unchanged ([0.29 simulation](sim-0290.md#7-water-planes-chosen-by-the-reader)). The two staggered face grids remain private to the worker. The datum is constant until a reset. A reordered delta, dimension change without reset or incomplete set of revised planes raises an error before any array is replaced. A complete copy of the same sequence can then be read. A fully unchanged frame carries just metadata.

A worker error, invalid reply or 30 s timeout triggers local reconstruction, two dispatched batches per tick. The recovery journal records the offered durations and edits, including the outstanding batch. The separate history log records the steps that actually advanced the solver. With default settings the recovery journal retains up to 262,144 durations and as many edits, plus 32 MiB of distinct terrain backing stores. Set `capacity`, `recoveryBedBytes` and `timeoutMs` on the channel to change these limits. Repeated views of one buffer use the same budget.

If the journal overflows, `recoverable` becomes false and the worker can continue. A subsequent failure holds the last complete frame and reports `onFailure(error, false)`. Offer Reset. The channel then runs locally. This prevents a partial replay from changing the timing of earlier strokes.

## Verification

Run `rtk bun test tests/unit/force-channel.spec.ts` for ownership, ordering, rollback, late terrain, interrupted work and both recovery limits. The Earth site also runs `rtk proxy node tools/verify-force-channel.mjs` against its built app and a real dedicated worker.

In Chromium on Windows with an RTX 5070 Ti and D3D11, 38 identical batches with late ETOPO, a tsunami, a storm, an impact, a vent and deep undo yielded 31 complete snapshots. All 178,323,456 compared bytes matched, including the local lake levels. The worker sent 94,535,680 plane bytes against 205,651,968 for full frames in that run.

During a separate 3.2 s pan after a North Sea impact at 1280 × 800, camera frame intervals were 16.7 ms at the median and 95th percentile with a worker. The local solver measured 66.7 and 83.4 ms. The worker returned 45 updates covering 3.183 s. Camera frames and simulation updates run at different rates. Only the fixed-batch test compares numerical identity. The timing is specific to this desktop and does not establish mobile performance.
