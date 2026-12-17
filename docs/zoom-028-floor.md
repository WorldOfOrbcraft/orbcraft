# zoom-028-floor: a level floor for drill-downs

`src/view/zoomLevels.ts`, 0.28.0. Test: `tests/unit/zoom-028-floor.spec.ts`. Need: warhammer's `docs/library-needs.md`
("a drill-down that the zoom has to hold... a `zoomLevels` option for a floor of the level would make this one call").
Nothing site-specific is in the library: a level number, a zoom number, and when to let go.

## The need

A page shows a level from the zoom (`zoomLevels(...).tracker()`). Drilling into one sub-area (a segmentum, a country) fits
the camera onto it, and that fit zoom can lie below the threshold of the level the page wants to show there. The page then
keeps the level by itself (`drilled`) and lets it go when the zoom falls `0.5` under the zoom the fit ended at, or the
zoom's own level passes it. That is general, and it is now the tracker's.

## What changed

`LevelTracker` has four additions. Everything else (`levelAt`, `zoomOf`, `update`, `set`, the hysteresis, the threshold check)
is as in 0.26.0, and a tracker that is never given a hold is the same tracker.

| Member | What it does |
| --- | --- |
| `hold(level, {zoom?, releaseBelow?})` | The level is at least `level` while the zoom gives less. The level the zoom gives goes on being tracked with its hysteresis; `level` is the higher of the two. `zoom` is the anchor, usually where the fit ended; `releaseBelow` (default 0.5) is how many zoom levels under it the floor is let go. |
| `settle(zoom)` | Anchors a hold made without `zoom`: call it when the fit ends. |
| `unhold()` | Lets go by hand. `level` is then at once the one the zoom gives. |
| `held` | The floor in force, or `undefined`: a page sees that a hold was let go (to drop its focus) by reading it after `update`. |

`update(zoom)` still returns the new `level` once when it changed, and now also lets a hold go:

- the zoom gives a level **above** the floor (the floor is not needed any more), or
- the zoom is **strictly below** `anchor − releaseBelow`.

A hold **without an anchor yet** is let go by neither: while the camera is on its way (a fit animation can start at
a deeper zoom and pass any level) no zoom is a zoom out. It is let go by `settle` and then the rules above, or by hand.
Call `settle(camera.zoom)` when the fit ends *or is interrupted*.

`set(level)` (a page that went to a level by URL or button) lets any hold go. Another `hold` replaces the one in force.
`hold` takes its level like `set` does: rounded, past the ends clamped, and `hold(0)` holds nothing (no zoom gives less),
so `held` is `undefined`. NaN is ignored by `hold` and `set` (a hold in force stays). A NaN start level is 0.
`releaseBelow`: negative is 0, NaN is the default, `Infinity` never lets go by the zoom. A `zoom` that is not finite is
no anchor (the hold waits for `settle`, which ignores a zoom that is not finite as well). `update(NaN)` changes nothing,
and `±Infinity` are the ends. With no thresholds there is one level: every hold is a no-op and nothing throws.

## Migration (warhammer `GalaxyMap`)

```ts
// before: a tracker and the drill-down kept in the page
const levels = useRef(levelZooms.tracker(1))
const drilled = useRef<{id: string; level: number; rel: number} | null>(null)
// each frame
levels.current.update(rel)
if (drilled.current && (rel < drilled.current.rel - .5 || levels.current.level > drilled.current.level)) {drilled.current = null; setFocus(null)}
const shownLevel = Math.max(levels.current.level, drilled.current?.level ?? 0)
// Drill down
levels.current.set(next)
const held = drilled.current = {id, level: next, rel: -Infinity}
void controller.fit(bounds, {margin, durationMs}).then(() => {if (drilled.current === held) held.rel = controller.camera.zoom - fit.fit})
// a level button
drilled.current = null; setFocus(null); levels.current.set(depth)

// after: the tracker holds; the page keeps only what it focuses on
const levels = useRef(levelZooms.tracker(1))
const focus = useRef<string | null>(null)
// each frame
levels.current.update(rel)
if (focus.current && levels.current.held === undefined) {focus.current = null; setFocus(null)}
const shownLevel = levels.current.level
// Drill down
levels.current.hold(next)                      // the anchor is not known yet: no zoom lets it go
const held = focus.current = id
void controller.fit(bounds, {margin, durationMs}).then(() => {if (focus.current === held) levels.current.settle(controller.camera.zoom - fit.fit)})
// a level button
focus.current = null; setFocus(null); levels.current.set(depth)      // set lets the hold go
```

If the fit's zoom is known beforehand, `hold(next, {zoom: target - fit.fit, releaseBelow: 0.5})` does it in one call and
needs no `settle`.

`tests/unit/zoom-028-floor.spec.ts` runs the *before* code and the *after* code on the same sequence of zooms, drill-downs,
settles and level buttons. `levels.set(next)` followed by `hold(next)` is the old code step for step (the zoom's own level
also starts from `next`); `hold(next)` alone gives the same levels and lets the focus go at the same steps, with one
difference, on purpose: a drill-down from a deeper zoom. The old `set(next)` took the page's level down to `next` at once,
and `drilled` was then let go by the first frame at a zoom whose level was above it. With `hold` alone the zoom keeps its
own level (the page is still there) and the floor waits for `settle`, so the focus is not lost on the way to a lower zoom.

## Not done

- With no thresholds there is a single level. Both forms of `zoomOf(0)` use zoom zero.
- No export is added: the `LevelTracker` type in `./view` and `./view/interact` has the new members. `LevelHoldOptions` is
  exported from `src/view/zoomLevels.ts` only; the two `index` lines could add it by name.
