# Batched trajectory prediction

`predictTrajectories` predicts the paths of several bodies from one shared run of the planar collision kernel
(see [collisions](collisions.md)). Call it instead of one `predictTrajectory` per body when a view draws the paths of
every planet. Each separate call repeats the whole O(n²) integration, so drawing n paths that way costs n times as much.

```ts
import {predictTrajectories} from '@dajiaohuang/orbcraft/simulation/collisions'

const paths = predictTrajectories(bodies, bodies.map(b => b.id), 1 / 120, 600, {gravity: 800000, fixedIds: [star.id]}, 10)
for (const [id, {points, impact}] of paths) draw(id, points, impact)
```

## Contract

`predictTrajectories(bodies, ids, dt, steps, options?, stride = 1): Map<number, TrajectoryPrediction>`

- Watching a body never changes the simulation. Each entry is therefore exactly
  `predictTrajectory(bodies, id, dt, steps, options)` thinned to every `stride`-th step. At stride 1 the two are equal.
- An entry's `points` hold the start, then every step whose number is a multiple of `stride`. Without a contact, the
  entry also ends at the last step when that step is not a multiple. With a contact, the entry ends at the body's
  centre at the moment of its first contact.
- `impact` is the body's first contact, the same object a single prediction returns. `impact.time` counts seconds
  into the step, 0..dt, as in `advanceCollisions`. Several contacts in one step are kept in time order, so each body
  gets its own first contact. When two watched bodies touch, both entries share one impact object.
- After a contact the body is no longer recorded. The run stops when every watched body has made contact or `steps`
  have run.
- Map keys follow the first occurrence of each id. A repeated id shares one entry. Empty `ids` gives an empty map
  after `bodies` and `options` have been validated.
- `dt = 0` or `steps = 0` gives each entry only its starting point.
- Errors are `RangeError`. They are raised for an unknown id (`No body with id …`), a `stride` that is not a positive
  safe integer, and the same `dt`, `steps`, body and option errors as `predictTrajectory`.
- Fixed bodies (`fixedIds`) and local velocity fields (`fields`) act exactly as in `advanceCollisions`. A watched fixed
  body stays at its anchor until its first contact.
- The function never writes to its inputs, and its output depends only on its inputs.

`predictTrajectory` is now a call to the same tracer with one id and stride 1, so its results are unchanged.

## Cost

Measured with `bun tools/perf/orbital-batch.ts` (bun 1.4.4, win32/x64, 3 rounds, 600 steps at 1/120 s, seeded
collisions-028 scenes, gravity 800000). Every body is watched. "Singles" means one `predictTrajectory` per body.
"Heap" is the heap the result keeps after a forced collection. All figures are machine time from one run and are
illustrative. The tests assert none of them.

| bodies | singles ms | batch ms | batch stride 10 ms | contacts | points 1 / 10 | heap KiB 1 / 10 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 2.2 | 0.43 | 0.34 | 2 | 3718 / 380 | 177 / 49 |
| 32 | 69.8 | 2.9 | 2.8 | 18 | 11534 / 1188 | 696 / 87 |
| 64 | 511 | 12.1 | 10.4 | 38 | 21752 / 2252 | 1319 / 165 |
| 128 | 6996 | 59.3 | 54.4 | 66 | 50480 / 5190 | 3055 / 379 |

The `same` column of the tool reports whether the batch deep-equals the singles at stride 1 and their thinned form
at stride 10. It was true for every row. Integration dominates the batch time, so the stride saves little time. Its
benefit is memory, which falls roughly by the stride.

Watching a single body costs about the same as before. One NaN reset and one record per step replace the old
per-step `impacts.find`.
