# Planar gravity with collisions

`src/simulation/collisions.ts` advances discs in a plane under pairwise gravity and resolves every contact exactly in time. Its main use is games and illustrative scenes where planets meet, bounce, merge or shatter. It is deterministic, never writes its inputs, and loads no DOM, React or WebAssembly. The module is not yet re-exported from a public entry point. Wiring it into `./simulation` and `package.json` belongs to the owner of those files.

## Units

The caller chooses every unit. Positions are in a length unit L, such as screen pixels, velocities are in L/s, mass is in any unit M, and time is in seconds. The acceleration of body a toward body b is

    gravity * m_b * d / (|d|^2 + softening^2)^(3/2)

so `gravity` has units L^3/(M s^2). Overlapping pairs pull as though they were just touching, which keeps the force bounded even without softening. Merges and fragments preserve the total mass and the sum of radius^3. This treats each disc as the outline of a sphere of uniform density, so a game that uses `mass = (radius/50)^3` keeps that relation.

## API

```ts
interface OrbitalBody {id:number, x:number, y:number, vx:number, vy:number, mass:number, radius:number}
advanceCollisions(bodies, dt, options?): {bodies: OrbitalBody[], impacts: OrbitalImpact[], nextId: number}
predictTrajectory(bodies, id, dt, steps, options?): {points: [number, number][], impact?: OrbitalImpact}
createCollisionStepper(bodies, options?): {step(dt), advance(dt), bodies(), get(id), add(bodies, flags?), remove(ids), ...}
```

`createCollisionStepper` keeps the world between steps and evaluates all-pairs gravity once per step instead of twice; without changes to the body set it equals chained `advanceCollisions` bit for bit ([0.29 simulation](sim-0290.md#1-persistent-collision-stepper)).

| Option | Default | Meaning |
| --- | --- | --- |
| `gravity` | 1 | Gravitational constant in the caller's units. 0 turns gravity off |
| `softening` | 0 | Plummer length added to every pair distance in the force law |
| `restitution` | 0.5 | Bounce coefficient from 0 (sticky) to 1 (elastic) |
| `splitSpeed` | 75 | Relative contact speed above which both bodies shatter. `Infinity` turns shattering off |
| `maxFragments` | 12 | Fragments per shatter, chosen uniformly from min(5, max) to max (an integer from 1 to 256) |
| `seed` | 0 | Seed for the fragment pattern |
| `merge` | false | Below `splitSpeed`, merge the pair instead of bouncing |
| `ejecta` | 0.5 | Fraction of the impact energy given to fragment motion about their centre of mass |
| `disruption` | off | `true` or `{cStar, muBar, density}`: decide contacts with the scaling laws of gravity-dominated bodies (Leinhardt and Stewart 2012) instead of `splitSpeed` and `merge`. The impact then carries `disruption: {regime, specificEnergy, threshold, largestFraction, escapeSpeed, impactParameter}`. Needs `gravity` > 0. See [simulation realism](sim-realism-0280.md#2-collisions-shattered-whatever-the-energy) |
| `firstFragmentId` | max input id + 1 | First id assigned to fragments in this call |
| `passiveGravity` | `'full'` | `'sources'` drops passive-passive pairs: O(N_solid × N) work, momentum exact, the reduced energy conserved ([0.29](sim-0290.md#2-passive-bodies-without-mutual-gravity)) |
| `passiveContact` | `'none'` | `'merge'` absorbs passive bodies into solids through the swept contact test, also from an initial overlap ([0.29](sim-0290.md#4-passive-bodies-falling-into-solids)) |

Each `OrbitalImpact` has these fields:

- `a` and `b`: source ids, with `a` earlier in the input order
- `x` and `y`: the contact point on the surface of `a`
- `speed`: the magnitude of the relative velocity
- `normalSpeed`: the approach speed along the line of centres
- `energy`: ½ × reduced mass × `speed`²
- `time`: when contact occurs, in seconds from the start of the step
- `kind`: `'bounce'`, `'merge'` or `'shatter'`
- `fragments`: present only for `'shatter'`
- `merged`: the surviving id after a merge

Bodies leave `result.bodies` in input order as new objects. Shattered bodies are removed, and their fragments appear only in the impact. A game can keep fragments separately, or feed them back as bodies with `firstFragmentId: result.nextId` so ids stay unique. Fragments start clear of each other. A merge keeps the id of the heavier body; if the masses tie, the lower id survives.

Invalid input throws `RangeError`. This includes non-finite numbers, mass or radius ≤ 0, duplicate or non-integer ids, negative `dt`, options outside their ranges, and an unknown `id` passed to `predictTrajectory`. A step whose result overflows to a non-finite value also throws instead of returning NaN.

## Algorithm

Each step uses the velocity Verlet scheme of `advanceGravity` in `./gravity` (half kick, drift, force, half kick), restricted to two dimensions. A unit test checks that the planar kernel agrees with `advanceGravity` to 1e-7 when no contacts occur. The drift moves bodies in straight lines, so the swept-circle equation `|d + w s| = ra + rb` has a closed-form solution. It uses the cancellation-free root `c / (-b + sqrt(b² - a c))`. Contacts are processed earliest first, with ties broken by (time, i, j), through a heap with per-body versions. After each event only the pairs involving the changed bodies are rescheduled. Because a resolved pair separates linearly, it cannot touch again within the same drift unless a third body hits it, so even very fast bodies cannot pass through others. A cap of 16n + 64 events per step guards against pathological simultaneous chains.

After the drift, any overlap left by merges or bad input is removed by pushing the bodies apart along their centre line, weighted by mass so the centre of mass stays fixed. Bounces apply the normal impulse `(1 + e) * normalSpeed * reducedMass`. Each shatter draws from `mulberry32` (`core/random`), seeded from `seed`, both ids and the exact bits of the contact point. The fragments keep the pair's total mass, total radius³, centre of mass and momentum exactly. Their internal kinetic energy equals `ejecta × energy`.

`predictTrajectory` runs the same step on a private copy. It records the body's centre at the start and after each step, and stops at the first impact of any kind involving `id`. In that case the last point is the body's centre at the moment of contact. Other bodies collide, merge and shatter along the way exactly as in `advanceCollisions`, and the unit test checks the two step by step.

## Measurements

Run `rtk proxy bun tools/perf/collisions-028.ts` to time the kernel. It measures one step at 1/120 s after one second of play, and a 600-step prediction on seeded scenes (gravity 800000, radii 40..92 scaled down for the larger fields). The table shows medians over 7 rounds on Windows/x64, Bun 1.4.4, TypeScript only.

| Scene | Step | Predict 600 steps |
| --- | ---: | ---: |
| 8 bodies, 1600 × 900 | 0.003 ms | 0.35 ms |
| 32 bodies, 3200 × 1800 | 0.008 ms | 2.3 ms |
| 128 bodies, 6400 × 3600 | 0.13 ms | 46 ms |
| 512 bodies, 12800 × 7200 | 2.2 ms | 927 ms |

Force evaluation and the initial contact search are O(n²) per step. A scene with a few dozen bodies fits easily within a 120 Hz frame. Above a few hundred bodies a broad phase or the native gravity kernel would be needed, and neither exists yet.

## Limits

This is an illustrative rigid-disc model, not a hydrocode. Without `disruption`, shatter thresholds, fragment counts and ejecta energy are authored settings. With it, the outcome class and the largest remnant follow a published fit to simulations, which has about a factor-2 scatter in the threshold and no material strength, so it does not apply to bodies below about 1 km. Bodies do not rotate, so angular momentum about each body is not tracked. Contacts are frictionless. Fragment positions are spread on a ring that clears every fragment, which can be wider than the two parents.
