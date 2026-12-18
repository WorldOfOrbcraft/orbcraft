# Optional force illustrations

For a game or an interactive planet, [apply the input to the physical fields](planet-forces.md) immediately and draw the resulting [surface state](disc-field.md). The Earth viewer and Doomsday follow that path. They work without this module.

For a diagram, `createForceOverlay(options?)` draws a separate illustration of the input event. The drawing follows a preset timeline and cannot be used to measure the force, temperature or extent of flooding. The `createForceTrails`, `impactDelay` and `TrailStyle` exports from earlier previews now live with the illustration in `@dajiaohuang/orbcraft/simulation/force-overlay`.

The module has no DOM at import time and no dependency beyond the library's own `createForceTrails`, `destinationByAngle` and `RAD`. Only `draw` needs a 2D context. `add`, `step`, `clear`, `configure` and the read-only `active` and `count` run anywhere, so a headless test can drive the timeline without a canvas.

```ts
import type {ForceGestureEvent} from '@dajiaohuang/orbcraft/simulation/forces'
import {createForceOverlay} from '@dajiaohuang/orbcraft/simulation/force-overlay'

const overlay = createForceOverlay({capacity: 12})

function onEvent(event: ForceGestureEvent) {
  overlay.add(event)
}

function frame(dtSeconds: number) {
  overlay.step(dtSeconds)                               // animation seconds
  // paint the map, then:
  overlay.draw(context, projection, cssWidth, cssHeight)
  if (overlay.active) requestAnimationFrame(...)
}
```

## Contract

- `add(event)` starts an effect at age 0. Events the library cannot animate (unknown kind, `lat` outside ±90°, non-finite or non-positive `radiusDeg` or `strength`) are ignored, and the caller's object is never modified. `radiusDeg` is clamped to 0.03°–55° and `strength` to 0–1. A missing `bearingDeg` is 245°. A missing `spin` follows the hemisphere.
- `step(dt)` advances every effect by `dt` animation seconds, at most `maxStep` per call. Non-finite and non-positive values do nothing. Effects are removed when their life ends (2.1–5.5 s, depending on the kind).
- `remove(event)` withdraws an effect by identity, leaving the age, seed and geometry of all other effects intact. A host can undo a gesture by removing each of its events.
- `draw(context, projection, width, height)` draws at the current age. The size is in CSS pixels and the device-pixel transform is already on the context. Calling it twice without `step` gives the same picture. It saves the context state first and always restores it, even when the context throws. It never clears the canvas. It draws nothing for an overlay with no effects, a non-positive or non-finite size, or a projection with no usable scale.
- `clear()` forgets every effect. `configure(options)` changes options on a running overlay and leaves omitted fields alone.
- `count` is the number of running effects. `active` is `count > 0`, so a host can stop its animation loop when it turns false.
- The illustration starts at `add`. A given age produces the same frame regardless of step size. `impactDelay` measures the flight time of the illustrated meteor. Keep it independent of the simulation clock.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `capacity` | 16 | Most effects at once, rounded down and clamped to 1–64. A new one beyond it drops the oldest. Lowering it with `configure` drops the oldest at once. |
| `reducedMotion` | `false` | For a reduced-motion preference. Particles are thinned to a third (lightning and the meteor head are kept), and flicker, pulsing and spinning hold still: the quake ring shiver, the heat flicker, the vent beat, the storm arm turning and the frost ray turning. Shapes still grow and fade, so every kind stays recognisable. |
| `look` | `'full'` | `'full'` paints a halo, a soft body and a bright core on every line, a halo under every particle, a taper behind the meteor and a dashed crest on the first wave. `'basic'` strokes each line once with its core colour and fills one pass of particles, for slow canvases. It draws every kind with fewer paths and less blending. |
| `maxStep` | 0.25 | Longest advance of one `step`, 0.01–1 s. A tab that comes back after a long pause advances at most this much instead of jumping past the end. |

Invalid numbers (`NaN`, infinities) are ignored and the previous value stays.

## Projections and visibility

`projection` is anything that satisfies `ForceOverlayProjection`: a callable from `[lon, lat]` degrees to pixels (or `null`) with `scale()`, `clipAngle()`, `rotate()` and an optional `invert`. A d3-geo projection fits as is, so the overlay needs no d3 import of its own. A projection with `clipAngle() > 0` is treated as a globe: points behind the horizon are hidden and those near it fade over a narrow band, and lifted particles stay visible while they are above the limb. Any other projection is a flat map.

Lines are cut into segments and a segment is dropped when either end is hidden, unprojectable, further than a fraction of the world from its neighbour (an antimeridian or pole jump on a flat map) or fully off the canvas. Discs are filled only when all of their outline is visible. When the host switches between a globe and a flat map, the layer fades in again over about 0.2 s or 10 frames instead of connecting two unrelated layouts. `draw` never modifies the projection.

## Cost and memory

Particles are collected into per-style batches and painted as one path per style, pass and alpha level. Line shapes are one path per width and visibility level. The particle count thins as effects overlap (every second particle with more than 4 effects, every third with more than 8, and a third always under `reducedMotion`). Each effect has a fixed number of particles, so the cost is bounded by `capacity`. The scratch buffers grow to the largest frame seen and are then reused, so a steady loop does not allocate. Two overlays share no state.

## Limits

- The effects are illustrative. Their sizes and times do not come from a physical model, and they do not show the force field the host applies.
- It is a 2D overlay. It does not read a depth buffer, so on a globe it hides what is behind the horizon but not what a 3D scene puts in front of the surface.
- Colours and widths are fixed. The overlay reads no theme. A host that needs a different palette draws its own layer from `createForceTrails`.
- `draw` assumes a canvas whose `lineCap`, `lineJoin`, composite operation and alpha it may change inside `save`/`restore`. A context that does not honour `save`/`restore` is not supported.
