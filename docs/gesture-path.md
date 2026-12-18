# Gesture path recognition

`gesturePath(points)` turns one freehand pointer stroke into a shape with its centre, size, spin and release velocity. It has no DOM, React or projection dependency. A host can call it on each pointer move to preview the stroke, then once more on release. Each sample is `{x, y, t}` in CSS pixels with Y pointing down and `t` in milliseconds. Pass the coalesced pointer events where the browser provides them.

```ts
import {gesturePath} from '../src/simulation/gesturePath'

const stroke: {x: number, y: number, t: number}[] = []
// pointerdown/pointermove: stroke.push({x: e.clientX, y: e.clientY, t: e.timeStamp})
const {shape, center, radius, spin, vx, vy, turns, confidence} = gesturePath(stroke)
```

The function does not mutate the input. It throws a `RangeError` when no sample has finite `x` and `y`. Non-finite samples are skipped. A timestamp that goes backwards, or is missing, is replaced by the previous one.

## Shapes

Checks run in this order and the first match wins. The thresholds are in `gesturePathLimits`.

| Shape | Rule | `center` | `radius` |
| --- | --- | --- | --- |
| `tap` / `hold` | Every sample stays within 10 px of the first. `hold` lasts at least 350 ms. | Mean sample | Largest distance from that centre |
| `figure-eight` | The stroke crosses itself, both turning directions reach 0.8π, and the net turning is below 0.75π | The crossing nearest the middle of the stroke | Largest distance from the centre |
| `zigzag` | Corners alternate in direction. Two corners must each turn at least 1.2 rad. With three or more corners, up to one in four adjacent pairs may fail to alternate. The stroke is open and turns less than 0.75 times. | Centroid | Largest distance from the centroid |
| `spiral-in` / `spiral-out` | At least 1.4 turns, and the arc length of the last full lap is less than 1/1.45 of the first lap's (`in`) or more than 1.45 times it (`out`) | Centroid of the innermost lap | Largest distance from the centre |
| `circle` | At least 0.8 turns, or 0.65 turns with an end gap under 0.45 of the radius. RMS radial error is at most 20% of the fitted radius. The stroke is not a polygon with 3 to 5.5 corners per turn. | Fitted circle | Fitted radius |
| `loop` | Fallback for a stroke that closes (end gap at most 20% of the bounding diagonal), winds at least 0.8 turns, or crosses itself after half a turn | Centroid | Largest distance from the centroid |
| `arc` | The open stroke bulges at least 7% of its chord, mostly on one side, and turns at least 0.4 rad | Fitted circle | Fitted radius |
| `line` | Everything else | Chord midpoint | Half the chord |

`spin` is +1 for clockwise rotation on screen and −1 for counterclockwise. For a figure-eight it is the direction of the first lobe, for a zigzag the direction of the first corner, and for a straight line +1. `turns` is the net winding, |Σ turning| / 2π. It is close to zero for figure-eights and zigzags. `confidence` is a heuristic margin in [0.05, 1], not a probability.

## Timing and release

`length` is the raw polyline length. `duration` runs from the first sample to the last. `speed` is `length / duration` in px/s and is zero when all samples share one millisecond.

`vx` and `vy` give the release velocity in px/s. Samples within 2.5 px of the lift point count as resting. The velocity is measured over at least 64 ms of motion before the stroke comes to rest. After a pause of up to 50 ms the full velocity applies. Between 50 and 110 ms it fades linearly, and it is zero after 110 ms. Taps, holds and bursts that share one timestamp return zero.

## Robustness

- **Tremor.** Samples are averaged into clusters before resampling. The cluster radius is 2.5 times the median deviation of each sample from its neighbours' midpoint, with a minimum of 1.5 px and a maximum of 12% of the stroke extent. The stroke is resampled to 96 points by arc length and smoothed twice with a [1, 2, 1] kernel, keeping both ends fixed.
- **Sparse input.** For sparse samples, the corner window widens in proportion to the raw sample spacing, up to ±6 resampled points. A corner only counts when it turns more than the stroke on either side, so an evenly sampled circle has no corners. Where a closed stroke meets its start, the corner at the join also counts.
- **Laps instead of point radii.** Spirals compare the curvature radius of whole laps, so an ellipse or a wobbly second lap does not count as a spiral.
- **End extension.** Self-crossings are tested with both ends extended by 4% of the bounding diagonal, so a figure-eight that starts at its waist still crosses.
- **Cost.** Taking the median sorts the samples once. Everything else is linear plus a 96-point pass, with an O(96²) crossing test. On a desktop under Bun, one call took 0.03 ms for 50 samples, 0.07 ms for 1,000 and 0.39 ms for 5,000.

The unit tests cover variable and uneven pacing, millisecond bursts, sparse samples, ±2.5 px tremor, mouse and touch timing, scales from 0.3 to 4 times, and all rotations. A randomised sweep of 150 strokes per family must recognise at least 97% of each. Circles must never become figure-eights or spirals, and lines must never become loops, zigzags or spirals.

## Known limits

- A spiral of fewer than 1.4 turns becomes a circle or a loop. A spiral whose lap radii change by less than 45% becomes a circle.
- A zigzag of two shallow corners, under about 70°, becomes a line or an arc. A V has one corner and is never a zigzag. A steep wave with an amplitude around half its length counts as a zigzag.
- A circle drawn with fewer than about 0.8 net turns and an open gap is an arc. A pentagon or a sparse five-sample lap counts as a polygon and becomes a loop.
- Strokes smaller than a few times the tremor amplitude, such as 20 px across with ±2.5 px noise, are unreliable. Rest detection uses a fixed 2.5 px. A finger trembling more than that at lift-off keeps some release velocity.
- Coordinates are taken as given. A host that pans or zooms during the stroke must convert the samples to one screen frame first.
