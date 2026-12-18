# Force timeline

`createForceTimeline({capacity})` and `createForceReplay(solver, timeline, tape, options?)` are exported from
`@dajiaohuang/orbcraft/simulation/forces`. A consumer can use them to run a force solver now and later
re-integrate the same history on another solver, for example one built on terrain that arrived late. The
result equals a solver that ran on the second input from the start. Both are pure data: no clock, no DOM, and
no allocation per step.

## Log

- `record(seconds)` stores each step offered to the solver. The step must be finite and non-negative. The log
  stores it whether or not the solver was active, because a replay solver can stay active for longer.
- `mark(count)` records that `count` tape events are applied before the next step. Counts must be non-decreasing, non-negative integers. A replay leaves a short tape unconsumed at the offending mark so the caller can supply the missing events and retry.
- `begin()` opens a preview baseline before the next step. Calling it again during the same trial preserves the baseline, matching `createForcePreview`. `rewind()` discards
  steps and provisional marks, including those added at the baseline before a step, when the preview is replaced. `end()` cancels the preview and rewinds.
  `end(count)` commits it, marking `count` at the baseline step.
- `stable` is the prefix that an open preview can no longer discard.
- `capacity` bounds both steps and marks. Past it, `overflow` becomes true, and recording and marking return
  `false`. Memory is `capacity × 8` bytes plus 16 bytes per mark (`bytes`).

## Replay

`advance(budget)` (a non-negative integer or `Infinity`) replays at most `budget` stable steps. Before each step it applies every event marked at that
step, then steps the solver while `solver.active` is true by default. To pause motion smaller than the display
can show, pass `{activity: f => f.changing}` and use the same condition for live steps. Derive this decision
from the replay solver's own state. After a new mark the callback sees the newly applied event.
The method returns `true` once it has consumed the whole
log and every mark. While a preview is open, or after an overflow, it never returns `true`. The budget changes
only how far a call gets, never the result. A mark beyond `tape.length` throws a `RangeError`.

The caller decides when to swap solvers: typically at a frame boundary, with no preview open, and when
`replay.applied` equals the live tape length. Doomsday uses this for late or renewed terrain beds,
with a capacity of 1024 steps (8 KiB) and two replayed steps per frame.

`tests/unit/force-timeline.spec.ts` checks that the replay matches bit for bit for several arrival frames
across replaced, cancelled and committed previews. It also covers overflow, budget and inactivity, and invalid
input.
