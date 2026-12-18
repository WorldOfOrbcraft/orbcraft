# Spatial orbits and passive debris

`src/simulation/collisions.ts` also runs in three dimensions. The planar kernel is described in
[collisions](collisions.md) and batched prediction in [orbital batch](orbital-batch.md). Everything said there still
holds; this page lists only what changes in 3D and what `passiveIds` does.

## Switching to 3D

`OrbitalBody` has two optional fields, `z` (L) and `vz` (L/s). If **any** input body has either one, the whole call
runs in 3D, and any missing `z` or `vz` counts as 0. Otherwise the call takes the planar path, which is unchanged.
For the same inputs it returns the same values bit for bit, and its output has no `z` keys.

In a 3D call:

- Gravity is the same softened, touch-clamped law, using the 3D distance. Velocity Verlet uses the same order:
  half kick, drift, force, half kick.
- Contacts are swept spheres solved in closed form, earliest first. A sphere moving faster than its own size per step
  still cannot pass through another sphere.
- Bounces apply the normal impulse along the 3D line of centres. Merges average position and velocity in 3D.
  Push-apart uses the 3D centre line.
- Every returned body has `z` and `vz`, and every impact has `z`: the contact point on the surface of `a`.
- `fixedIds` work as in 2D. A fixed body keeps its `z` and has `vz = 0`.
- `fields` act only in XY. Each field is sampled at the body's `(x, y)`, its full height counts, and only `vx` and `vy`
  change. Damping fields damp only XY; `vz` responds only to gravity.
- `TrajectoryPrediction.depths` holds the `z` of every entry of `points`, with the same index and the same length,
  contact point included. `predictTrajectories` gives the same result as `predictTrajectory`, thinned by `stride`
  where one is set. Planar predictions have no `depths`.
- `orbitalField3(bodies, x, y, z, {gravity, softening})` is the probe acceleration in the same field.

A 3D call on a flat scene (all `z = vz = 0`) agrees with the planar call to rounding, within 1e-8 in the test. It is
not bit-identical, because the 3D force loop sums in a different order. Shatter patterns also differ, since 3D draws
from a different seeded sequence.

### Shatter in 3D

Fragment directions are a Fibonacci sphere with seeded jitter, turned by a seeded uniform random rotation. The shell
radius is `1.01 × 2 × largest fragment radius / smallest chord between directions`, so every fragment starts clear of
the others for any count from 1 to 256. Velocities are radial, with a ±10 % seeded swirl about the rotated pole.

The mass-weighted means are removed, so the fragments keep the pair's total mass, radius³ sum, centre of mass and
momentum exactly, and their internal kinetic energy equals `ejecta × energy`. Fragments spread in `z` and `vz` even
when the parents meet in a plane. The seed mixes `seed`, both ids and the bits of `x`, `y` and `z` of the contact.

## `passiveIds`

`CollisionOptions.passiveIds` lists bodies that **take part in no contact**: no bounce, merge or shatter, and no
push-apart. This applies against every other body, including fixed and other passive bodies. Passive bodies still:

- pull on and are pulled by every body with full gravity, using the same touch-clamped law. A passive body that passes
  through a planet feels a bounded force;
- keep their momentum. No drag, damping or energy loss is added. `fields` act on them like on any other body, so leave
  damping fields out if fragments must not slow down.

The option works in 2D and 3D. A game typically marks each shatter's fragments passive when it feeds them back:

```ts
let passive: number[] = [], nextId = 0
const out = advanceCollisions(bodies, dt, {gravity: G, passiveIds: passive, firstFragmentId: nextId})
for (const e of out.impacts) if (e.kind === 'shatter') passive.push(...e.fragments.map(f => f.id))
bodies = [...out.bodies, ...out.impacts.flatMap(e => e.fragments)]
nextId = out.nextId
```

Unknown ids in `passiveIds` are ignored, as in `fixedIds`. The contact loops skip passive slots entirely. The contact
search and push-apart therefore cost O(solid²), while gravity stays O(n²).

## Real scale

Positions in metres, masses in kilograms and `gravity: 6.674e-11` work directly. In the test, an Earth, an inclined
Moon and a probe stay within 1e-11 relative position and 1e-7 m/s of `advanceGravity` (`./gravity`) over one day at
60 s steps. In an SI impact test, a 500 km rock at 20 km/s hits Earth 30° out of the ecliptic. The contact point lies
on Earth's surface relative to Earth's drifted centre, within 1e-12 relative. Mass and momentum, fragments included,
hold within 1e-12 and 1e-9 relative.

Choose `dt` for the orbits, not for the contacts. Contacts are exact inside a drift, but the force is evaluated only
once per step, so a close fly-by needs a step much shorter than the fly-by time. Doubles resolve about 0.03 mm at
1 AU from the origin; put the origin near the action for contact-scale detail.

## Measurements

Run `rtk proxy bun tools/perf/spatial-orbits.ts`. These figures are from 3 rounds on Windows/x64, Bun 1.4.4,
TypeScript only. They show one step after one second of play, and a 600-step `predictTrajectories` of one body.
"Debris" means 16 solid bodies with the rest passive.

| Scene | Step ms | Predict 600 ms |
| --- | ---: | ---: |
| 2D, 8 | 0.010 | 0.48 |
| 3D, 8 | 0.007 | 0.56 |
| 2D, 32 | 0.014 | 3.0 |
| 3D, 32 | 0.015 | 4.1 |
| 2D, 128 | 0.13 | 23 |
| 3D, 128 | 0.17 | 76 |
| 3D debris, 128 | 0.08 | 22 |
| 2D, 512 | 2.2 | 1043 |
| 3D, 512 | 3.2 | 1820 |
| 3D debris, 512 | 1.5 | 380 |

More bodies survive in 3D because there are fewer contacts, so the 3D rows integrate more bodies than the 2D rows
with the same starting count. With the planar path unchanged, `tools/perf/collisions-028.ts` gives the same checksums
and the same times within noise as before this change.

## Limits

- The planar model's limits still apply: rigid, non-rotating, frictionless spheres, and authored shatter thresholds
  and ejecta.
- Gravity is O(n²) in 2D and 3D, with no tree or GPU path. A thousand bodies cost several milliseconds per step.
- Fields are 2D authoring tools. They have no z falloff and do not act on `vz`.
- `circularLaunch` and `orbitalField` stay planar. Use `orbitalField3` for 3D probes.
- Passive bodies can sit inside a planet indefinitely. The kernel does not absorb, re-solidify or delete them; the
  caller decides when a passive fragment becomes solid again or is removed.
