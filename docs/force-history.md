# Force history

`createForceHistory({create, ...})` is exported from `@dajiaohuang/orbcraft/simulation/forces`
(`src/simulation/forceHistory.ts`). It keeps an editable history of force gestures over a solver. A bed (terrain)
that arrives late, and undo, keep every gesture at its own moment of the animation. It is built on
[`createForceTimeline`](force-timeline.md). The solver, the bed and the clock come from the host, and the module
uses no DOM.

```ts
const history = createForceHistory<ForceGestureEvent, Float32Array, PlanetForces>({
  create: bed => bed ? createAdvectedForces({width: 512, height: 256, elevation: bed}) : createAdvectedForces({width: 384, height: 192}),
})
history.begin(); history.add(event)          // a stroke: one or more events
if (history.active) history.step(frameSeconds) // every frame while active
history.rebase(measuredBed)                   // late terrain
history.undo()                                // false if refused
```

A solver needs `active`, `apply(event)`, `step(seconds)`, `reset()` and `checkpoint()`. `PlanetForces` and
`AdvectedForces` provide all of them.

## Guarantee

Given the same operations (`add`, `begin`, `step(dt)`, `undo`, `rebase`, `clear`, `work`), the result is the
same on a busy machine and on an idle one, bit for bit. The wall clock (`now`) only decides how a replay is spread
over calls (`frameMs`, `syncMs`). It never chooses between outcomes. Three rules make this hold:

- **Time goes on during a replay.** Every step offered while a replay is pending is queued and replayed too. How
  long a replay takes never moves a later gesture in time, and a stroke added during it lands at the right moment.
  While an undo replays, the shown solver is held still. During a late-bed replay, the provisional solver keeps
  running for display.
- **The log is canonical.** It stores only the steps the solver actually took. A replay writes a new canonical log
  from its own solver, so queued frames in which that solver was at rest leave no trace. Log length, capacity and
  step budgets do not depend on how long a replay was pending.
- **Replays finish in order.** A bed that arrives during a replay waits until the replay ends, then starts from
  that replay's canonical log. This is the same as if the first replay had finished before the bed arrived.

The predicate `activity(solver)` (default `solver.active`) decides both live recording and replay stepping.
A host can inject another pure function of solver state, for example display activity. The guarantee still holds
because the same predicate is used everywhere.

`tests/unit/force-history-clock.spec.ts` runs random sessions under a clock that never advances, one that spends
every budget, and a jittery one. Each session has strokes, undo bursts, `clear`, two late beds and paused-host
`work`. Every run must agree bit for bit with the others, with an independent model that uses no replay, and on the
canonical log length. `tests/unit/force-history.spec.ts` covers the individual cases. It also includes a resting
provisional solver that must not hold back the measured one.

## Undo

Undo returns to the state just before the last stroke began. The animation goes on from that moment, and the log is
cut there (`timeline.truncate`).

1. Undoing the only stroke, and `clear`, reset at once (`active` false), even with a replay pending.
2. A stroke-start snapshot is restored at once. One is kept for each of the last `checkpoints` strokes (default 2),
   on the shown solver and on a replay in progress.
3. Otherwise a fresh solver replays the cut log, spread over frames, and the shown solver is held still. A replay
   that has not yet reached the stroke only has its input cut, so frequent undos do not restart it.
4. A stroke that began after the log overflowed, and has no snapshot, cannot be undone exactly. `undo` returns
   `false` and nothing changes (`stats().lastRefusal === 'overflow'`).

## Late bed

`rebase(bed)` re-integrates the recorded steps on a fresh solver built on the new bed. It runs a little per call
and swaps that solver in once it reaches the live end. Without recorded steps, the swap is immediate. If the log has
overflowed, the bed waits instead (`rebase` returns `false`, `stats().bedPending`). It is retried after an
`undo` cuts the log back, after `clear`, or after a replay ends.

## Budgets and capacity

- `capacity` (default 2^18 steps, about 73 minutes of motion at 60 fps) bounds the canonical log. Past it the
  shown solver keeps running and accepting strokes, `stats().overflow` is true, and snapshot undo still works.
- `maxUndoReplaySteps` and `maxRebaseReplaySteps` are optional and unlimited by default. They count recorded
  steps, not milliseconds, so they refuse the same operations on every machine. One exception: an undo
  requested while another replay is still pending counts that replay's queued frames, including frames that may
  later prove to be no-ops. Whether a snapshot exists can also differ for such an undo.
- Refusals never re-apply events at time 0. `restart()` does that only when the host asks: every remaining event is
  applied at once on the current bed, and the gestures lose their timing.

## Scheduling

`step` gives a pending replay at least `catchUpSteps` entries (default 2, minimum 2) or `frameMs` (default 8 ms;
12 ms while an undo holds the shown solver still), whichever is longer. Each call adds one queued frame and
replays at least two, so every replay converges. A replay estimated at no more than `syncMs` (default 24 ms) finishes
inside `rebase` or `undo`. The estimate is steps left × a running mean of the measured step cost. `work(ms)` replays
without advancing time, for a paused host. `busy` is true while a replay is pending.

## Measured

`.local/force-history/bench.ts` uses a 512 × 256 advected field (the Earth site's measured grid) under Bun on the
shared workstation:

| Quantity | Value |
| --- | --- |
| Solver step, bare / through the history | 6.6 / 6.1 ms (noise: the history adds one Float64 store and two clock reads) |
| A frame with the solver at rest | about 12 ns |
| One snapshot / one solver | 26.5 MB / 23.7 MB |
| Live, provisional 384 × 192 solver with 2 snapshots and the log | 82 MB |
| During a late-bed replay (both solvers, 2 + 2 snapshots, input and output logs) | 165 MB |
| After it | 84 MB |
| Logs | 2 MiB canonical (`capacity × 8`), plus 2 MiB output and 8 bytes per queued frame while a replay runs |

The Earth site's real ETOPO run is in `docs/disturbance-history.md` of worldoforbcraft.github.io.

## Limits

- Steps the provisional solver skipped while at rest, before the bed arrived, are not in the log. A measured solver
  that would still have moved then misses that time, as documented for the timeline.
- While an undo replays, the shown solver still shows the undone stroke, held still. A late-bed replay costs one
  live step plus at least two replay steps per frame.
- Deep undo without snapshots replays from time 0. For long sessions that takes as long as the backlog divided by the
  net replay rate, which is at least one step per frame. Set more `checkpoints` (memory) or a step budget (refusal)
  if that is too slow.
- Queued frames are kept in a growable buffer, about 8 bytes per frame of a pending replay.
