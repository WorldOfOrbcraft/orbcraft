# Impact motion

`@dajiaohuang/orbcraft/simulation/impact-motion` presents a contact from `advanceCollisions` with two separate clocks.

| Clock | API | Drives | Pause | Slow motion | Rewind |
| --- | --- | --- | --- | --- | --- |
| Wall (camera, exposure) | `createImpactMotion().advance(realSeconds)` | recoil, short zoom, flash, hit-stop `rate()` | settles | unaffected | unaffected |
| Physical (simulation) | `createImpactDebris().sync(simTime)` or `.advance(simSeconds)` | shell fracture front, fragment hand-off, fragment heat | frozen | proportionally slower | records born later are dropped |
| Physical (simulation) | `createImpactOverlay().drawAt(ctx, simTime, view, reducedMotion)` | plume, contact heat, sparks and dust | frozen | proportionally slower | replay from the contact stream |

[The overlay](impact-overlay.md#view-and-time) and the shells accept the same time origin.
`impactTiming(hit, a, b, stepStart)` uses the captured incoming pair when available.
A shattering contact uses the larger parent's fracture time. An intact collision uses the
smaller participant's crossing time at the full relative speed. Both use the same
mass-weighted drift when the incoming masses are known.

Feed the debris the simulation's own time. A frame is then a pure function of simulation time, so live play, an
offline recorder and a replay that steps a copy of the world all draw the same breakup for the same state.

```ts
const motion = createImpactMotion(), debris = createImpactDebris<Body>()
// After a simulation step that started at `start`:
for (const hit of impacts) {
  motion.add({...hit, vx, vy, vz, radius, strength})
  debris.add(hit, a, b, strength, start + hit.time)
}
// Each frame:
motion.advance(wallSeconds)
debris.sync(world.time)
debris.draw(projectVector, pose => drawBreakingShell(pose))
```

## Breakup

Each shattered body gets one shell, posed at its `incoming` snapshot. It moves with the pair's centre of mass, computed
from the two bodies' own masses; without both masses each shell keeps its own velocity. No mass is assumed.

The fracture front starts at the contact normal and covers `FRACTURE_FRONT` (3.9) body radii per unit of progress, so
progress 1 means it has passed the antipode with nothing of the shell left. The time scale is

```
life = FRACTURE_FRONT * radius / max(normalSpeed, fragmentSeparation(fragments))   // falls back to speed
```

A larger body or a slower or more oblique contact breaks more slowly. `fragmentSeparation` is the mass-weighted rms
speed of the fragments about their centre of mass. With no material sound speed the front uses the contact's own
closing speed, a lower bound for a real shock. In Doomsday's Earth–Mars opening scene the Earth's shell lasts
about 45–60 simulated minutes.

A pose always has `opacity: 1`. A shell is never faded as a whole; it loses coverage only where its front has opened it.
Each fragment belongs to the parent that supplied most of its mass (`impactOrigins`, below) and stays hidden
(`fragment(id).opacity === 0`) until the front has opened that part of the parent. It then takes over within 0.12
chord radii of front travel. The same material is therefore never drawn as a shell and as a rock at once.

The GPU fracture shader (`src/gpu/discs/fracture.ts`) cuts plates from a 3D cell lattice in body coordinates. They
have the same statistics in every direction, and the same front constant is checked by a unit test.

## Fragment origin

The solver keeps mass, volume, centre of mass and momentum of a shattered pair, but not which parent each fragment came
from. `impactOrigins(fragments, a, b)` (also exported here) is the one provenance model for both the breaking shells and
a host's fragment material, so the two never disagree. Pass the parents posed at contact (`hit.incoming`, with
`captureContact: true` in every run that needs it, predictions and replays included).

```ts
const {fragments: origin} = impactOrigins(hit.fragments, hit.incoming![0], hit.incoming![1])
hit.fragments.forEach((f, k) => paint(f, origin[k].source ? b : a))   // origin[k].a: mass fraction from a
```

1. Each fragment gets the key `|p - a| / radius_a - |p - b| / radius_b` from its position at contact.
2. Parent `a`'s mass fills the fragments in ascending key order; the rest is `b`'s. Exactly equal keys share one
   fraction, so the result does not depend on fragment order, and swapping the parents mirrors it.
3. A fragment with a declared `parent` id (released assembly tiles, pieces ejected from one body) keeps it and is taken
   out of the budgets first. A fragment without a usable position is a mixture at the remaining mass ratio.
4. `source` is the parent with more than half the mass; an exact half goes to the heavier parent, then the lower id.

Each parent supplies exactly its own mass (scaled to the same ratio if the fragments do not conserve mass), and at most
one fragment, or one group of exactly tied keys, is mixed. A fragment shown in the smaller parent's material therefore
has at least half its mass from it and weighs at most twice that parent. Without both parent masses the fill is skipped
and each fragment goes wholly to the smaller key, the unconstrained limit. The cost is one sort over the fragments
(about 35 us for 256 fragments on a desktop CPU).

In Doomsday's Earth–Mars opening scene the six fragments of the first shatter previously alternated, which painted
4.4 Mars masses of rock as Mars. With this model one fragment of 1.8 Mars masses, 55 % Mars by mass, is shown as Mars.

## Limits

- The front speed is not a material sound speed. Without one, real shocks are faster than shown here.
- Fragment heat cools with e-folding time equal to the longest shell life. This is an illustration, not a thermal model.
- Shells are drawn by the disc renderer and fragments by the caller, often on a canvas above it. The library does not
  depth-sort a revealed fragment against a still-intact part of another shell.
- The flash and plume overlays in `impactOverlay` keep their own presentation clock.
- Fragment origin is an allocation consistent with the solver's conservation laws, not a hydrocode. Real impacts mix,
  melt and vaporise material; a mixed fragment is drawn in its dominant material and its minor share is not shown.
