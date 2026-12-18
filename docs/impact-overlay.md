# Impact overlay

`src/simulation/impactOverlay.ts` draws what happens just after two bodies touch: the incandescent contact face and a
short capped flash, billowing columns of vapour, smoke or plasma that bend and roll over as they leave along the
ejecta fingers, short droplets of molten spray that cool into dark grains, a broken curtain of dust lumps running out
in the contact plane, tumbling solid fragments with a shadowed body, a lit facet and a dull molten cut, then slow dust
and burning debris. The look aims at a photographed event rather than an illustration: no drawn rings, outlines,
discharge filaments or lens glints, and fragments occlude instead of adding light. The art is still illustrative.
The overlay computes no physics. It does not move the camera, flash the whole
screen, play sound or pause the game; the host does those.

```ts
import {createImpactOverlay} from './src/simulation/impactOverlay'

const impacts = createImpactOverlay()            // {capacity?: 1..32}, default 12
impacts.add({x, y, vx, vy, radius, speed, kind: 'merge', colorA, colorB, seed,
  materialA: 'ice moon', materialB: 'ocean world', radiusA, radiusB, normalSpeed, intensity: .8})
// each frame, after the bodies, with the DPR transform already set:
impacts.draw(ctx, dtSeconds, {x: panX, y: panY, k: zoom}, prefersReducedMotion)
impacts.active                                   // false once every effect has finished
```

## Event

`ImpactVisual` keeps every field of the old game `BurstEvent` and adds optional ones.

| Field | Meaning |
| --- | --- |
| `x, y, z?` | Contact point in world units |
| `vx, vy, vz?` | Velocity of A relative to B. `vz` matters only with a 3D `view.screen` |
| `radius` | Contact scale, usually the smaller radius. One contact unit on screen is `radius` projected |
| `speed`, `normalSpeed?` | Relative speed and its component along the normal. Their ratio sets incidence, from head-on to grazing |
| `kind` | `bounce` (graze or rebound), `merge` (fusing seam, fall-back, debris arm) or `shatter` (widest spray, most fragments) |
| `radiusA?, radiusB?` | Mass ratio from radius³. A much smaller body digs in, and its ejecta leave as a cone back toward it |
| `materialA?, materialB?` | Free text matched by keyword: rock (default), lava, metal, ice, ocean, gas, star |
| `colorA, colorB` | Body colours that tint the ejecta, dust and vapour |
| `intensity?` > `strength?` > `energy?` | Severity 0..1, in that order of precedence. `energy` is read as ln E against radius³·speed². With none of them, speed and radius set it |
| `seed` | Every random choice comes from `core/random` mulberry32 with this seed |

Material responses: rock throws dark fragments with dull molten cuts, brown-black smoke columns lit orange from
the contact, and brown dust. Lava stays hot longer and its smoke is darker. Metal adds bright sparks and grey smoke
with blue-white light. Ice throws solid blue-grey blocks (never translucent sheets with white outlines), faint cold
grains instead of embers and blue-white steam over a grey-blue body. Ocean
throws the widest white steam columns. Gas has no fragments; it pulls out banded ribbons with strong curl and
body-coloured cloud. Star has no fragments either; it sends soft plasma loops off the seam, yellow plasma columns, and
burns hotter. The shock dust takes the mixed smoke and vapour of both sides, lit warm while the contact is hot. The two sides can differ: downrange spray carries more of A, and the smaller body supplies
more of the ejecta.

## View and time

Without `view.screen` a world point maps to `x·k + view.x`. With it, the overlay projects the contact point, a point
along the velocity and a point across it. Those three give the on-screen direction, the foreshortening and the local
scale, so a hit seen along the line of sight shows its sheet face-on. A contact smaller than 3 px is drawn at 3 px,
and one effect never grows past half the shorter screen side. Impacts outside the frame are culled.

For a live simulation, use the same absolute time as the bodies and the [opening shells](impact-motion.md).
Record the start of the integration step before advancing it. Add an event once, at its contact time.

```ts
const timing = impactTiming(hit, left, right, stepStart)
burst.add(visual, timing)
burst.drawAt(ctx, simulationTime, view, reducedMotion)
```

Import `impactTiming` from `@dajiaohuang/orbcraft/simulation/impact-motion`. It converts one unit
of plume age to a crossing time in the simulation's own units. The drift follows the incoming
centre of mass when both masses are known. Camera-only redraws and holds leave ejecta frozen.
On a seek backwards, contacts later than the target time are dropped. Reconstruct expired
events from the saved contact stream when seeking across an earlier burst.

`draw(ctx, dt, view, reducedMotion)` still accepts relative steps. The default duration is one
time unit. Thirty steps of 1/60 give the same picture as one step of 0.5. A zero, negative or
non-finite delta leaves the age unchanged. Choose either absolute or relative time per player.

Hosts with a 3D camera can supply [particle occlusion](impact-visibility.md) in `view.depth`.
The depth query uses already collected spheres, including the holes in a breaking shell. A
screen-only host can omit it. Particle depth is a reconstruction from contact geometry.

## Light and budgets

Layers go bottom to top across all live impacts: dust and vapour, plume columns, then jet volume with the shock
front, sheet and contact face, then spray, star loops, fragments, embers and finally the flash. Dark dust and the
unlit side of smoke columns sit under every light, and solid fragments cover the glow behind them. `screen` blending
is used for broad light and `lighter` only for thin hot cores. While several fresh hits overlap, their light shares
one exposure (1/√ of their summed freshness), so stacked hits do not burn out to white.

Close range: a pinhole camera can put one contact unit across hundreds of pixels. Spray streaks are capped at three
of their own widths plus 1.2 % of the short side and taper from a full-width head to a thin tail, so a fast drop
reads as a drop, never a needle across the frame; once cooled they are drawn as dark grains with source-over. Fragment
wakes are capped the same way and only hot fragments have one. Embers grow into burning clumps with short smoky
trails. There is no stroked sheet band: the shock front is a set of dust lumps stretched along the front, thick near
the ejecta fingers and missing elsewhere, each with an unlit body and a side lit from the contact, so it never closes
into a ring. The contact face core is a rounded lens whose brightness follows its heat.

Plumes: each column is a chain of soft puffs that grow with distance and age, bend away from their launch line and
sway and turn over (`reduced` stills the roll and dims them). The far side of each puff gets an unlit smoke pass and
the side facing the contact a lit vapour pass, plus an incandescent core near the base while it is hot. A column
builds at most three unit-radius gradients and reuses them through the transform, so each puff is one fill.

Flash control: each flash ramps in over about 35 ms and decays within about 0.1–0.2 s. Its radius stays under 14 % of
the shorter screen side, and the frame's total flashed area stays under 5 % of the screen. A governor with a
half-life near 0.3 s dims each new flash while recent flashes are still bright. There is no seam glint. `reduced`
removes the flash and star loops, gives the contact face a slow 0.25 s rise and a lower peak, and thins the particles.

Hard per-frame limits, `IMPACT_LIMITS`: 1000 spark streaks, 120 fragments, 600 embers, 56 gradient fills, 160 plume
and shock puffs, glow pixel area of 0.8 screens plus 0.4 for dust and smoke and 1 for lit plumes, and 12 live
impacts by default, with the oldest replaced first. Above a limit,
each impact draws a stable subset ranked per particle, so stacked hits thin out evenly without popping.
`overlay.stats` reports the last frame's primitives, quality level and gradient count.

## Broken shells

`src/gpu/discs/fracture.ts` breaks a body's disc after a shatter (`PlanetDisc.fracture`). The compressed front crosses
the shell and leaves Voronoi plates with thickness: each plate tilts as it lifts and takes the sunlight at its own
angle, with a slope across it; its broken rim is scorched; only the wall on the side away from the lift faces the eye
(a wall all round would read as an outline), lit on its sunward side and dark elsewhere; deep in the cut rock still
glows a dull blackbody red-orange that cools with time since the front passed, and ice breaks cold. Cracks start as
hairlines and gape as plates part. Opened joints fill with dense, unevenly lit pulverised dust instead of clean
cut-outs of the sky, and at a surface camera the lifted plates are coated by it. Nothing exceeds the premultiplied
alpha of the body underneath. Changing this source changes the default and natural disc shader digests.

A close lens uses the projected body scale for the contact face and a separate bounded scale for particles. The shock pass restores the incoming opacity before drawing contact heat, embers or a later impact. The shell rupture follows a front fixed in world coordinates. Early cracks keep an opaque interior while material is still dense. Gas and plasma shear into filaments. The effect models an appearance only. It cannot predict ejecta masses or crater dimensions.

## Evidence (2026-12-17, Windows 10, Chromium 159)

Realism pass, same day: `bun tools/impact-pov.mjs --hardware` in Doomsday over its 36 hit, shock and after frames
(four shattering scenes, surface, close and chase cameras), the earlier capture against this one: fully clipped
pixels 0.35 % → 0.09 %, pixels above 92 % luminance 0.40 % → 0.13 % (worst frame 4.45 % → 1.2 %), mean luminance
0.258 → 0.217. Replays still match the simulation copy. Bounce and merge are not in those scenes; they were checked
with the overlay alone, full and reduced, in `.local/impact-photo/` (`run.mjs`, `sheet.py`, `metrics.py`). The
large low-poly fragments with glowing outlines and the pale light wedges in the after frames come from
`impactRock` and `impactMotion`, which this pass did not change.


`bun tools/perf/impact-overlay.ts` measures JS cost with a no-op context (bun 1.4.4), after the plume pass:

| Case | ms | ops | glows |
| --- | --- | --- | --- |
| plan one impact | 0.06 | | |
| 1 live at 0.25 s | 0.10 | 232 | 39 |
| 12 live at 0.25 s | 0.40 | 1130 | 56 |
| 40 added, 12 live | 0.38 | 1124 | 56 |

`PAGE=… node .local/impact-overlay/bench.mjs --gpu` measures a 1920×1080 spectator frame with raster flush on D3D11,
median / p95 in ms, the earlier bundle against this one on the same page and inputs:

| Case | Before plumes | With plumes |
| --- | --- | --- |
| 1 impact | 0.7 / 1.1 | 1.0 / 2.3 |
| new hit every 0.5 s, 12 live | 1.4 / 2.1 | 2.2 / 3.5 |
| new hit every 0.1 s, 12 live | 2.1 / 2.9 | 2.8 / 3.5 |
| same, reduced | 1.7 / 2.4 | 2.0 / 2.5 |

`.local/impact-overlay/perf.mjs` measures a 960×540 pinhole frame at 160 px per contact unit with a forced readback.
There the plumes and shock cost about 1.8 ms of 5.2 ms median for one hit and 1.7 ms of 10.2 ms for 12 stacked
hits; most of the rest is the older soft glows at that scale. Only one GPU machine was measured, and software raster
was not rerun.

`bun tools/impact-pov.mjs --hardware` in the Doomsday checkout drives the real stage through four scenes and three
cameras. Against the earlier capture, the share of fully clipped pixels summed over its 36 hit, shock and after
frames fell from 7.2 % to 2.1 %. `bun .local/impact-overlay/run.mjs <dir>` renders rock/ice, lava/ocean, iron/gas and
rock/star hits at four ages, spectator and pinhole, without the stage. Focused tests are in
`tests/unit/impact-overlay.spec.ts`.

Not done: no WebGL path, no use of planet surface data, and fragments do not collide with or land on the bodies.
