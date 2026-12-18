# Surface transport

`src/simulation/surfaceTransport.ts` carries a surface pattern with the wind of `createPlanetForces`. It is for cloud cover and gas-giant bands, where a texture should be pushed, sheared and wound into spirals by what the wind really did, not slid by a painted sine. It is CPU code with no DOM, GPU or dataset dependency, so a WebGL layer, a Canvas map, a worker or a headless renderer can use it. A renderer reads two `Float32Array`s and samples its texture at the displaced point.

**Scope.** This is an illustrative kinematic model, as the winds that drive it are. The pattern is a passive tracer: it does not act back on the wind. The mixing law is a display choice with the physical motive given below, not a calibrated turbulence closure. Do not present the result as a forecast or a measurement.

## Contract

```ts
const forces = createAdvectedForces({width: 512, height: 256, radiusM: 6371008.8})
forces.apply({kind: 'storm', lon: 150, lat: 20, radiusDeg: 20, strength: 1.4})
forces.step(dtSeconds)                     // as createPlanetForces; also advances the transport

const transport = surfaceTransportOf(forces)   // SurfaceTransport | undefined, judged by structure
transport.east, transport.north            // Float32Array(width * height), radians
transport.revision                         // bumped when the arrays changed
```

`createAdvectedForces(options)` takes the options of `createPlanetForces`, plus `transport?: Partial<SurfaceTransportTuning>`. It returns the same object that `createPlanetForces` would, with `step`, `reset`, `checkpoint`, `active`, `changing` and `motion()` extended and one new field, `transport`. All other fields (the arrays, `revision`, `apply`, `sample`, `storms`) are the original ones, so code that knows only `PlanetForces` keeps working. `surfaceTransportOf(forces)` returns the transport of such an object, or of a wrapper or copy that keeps the `transport` field, and `undefined` for anything else. It checks the shape (two `Float32Array`s of equal length, a numeric `revision`, `width * height` matching), not an identity, so it works across bundles.

`createSurfaceTransport({width, height, radiusM, ...tuning})` is the same engine on its own. Its `advance(windEast, windNorth, seconds)` takes any east and north wind in m/s, one value per cell, and only reads it.

### The displacement

`east[i]` and `north[i]` are the angular displacement, in radians, from the centre of cell `i` to the point of the reference texture that now lies on that cell. They are measured in the tangent plane at the cell centre, along the local east and north unit vectors. Sample the texture at the exponential map of that vector:

```
d = hypot(east, north)
source = cellUnit * cos(d) + (east * eastUnit + north * northUnit) * (sin(d) / d)     // d > 0; source = cellUnit when d = 0
```

with `cellUnit = (cos lat cos lon, cos lat sin lon, sin lat)`, `eastUnit = (-sin lon, cos lon, 0)`, `northUnit = (-sin lat cos lon, -sin lat sin lon, cos lat)`. Then convert `source` to longitude and latitude for the texture lookup. `surfaceTransportOrigin(transport, x, y)` does this on the CPU and returns `{lon, lat}` in degrees.

- **Sign.** The pattern came from upstream. A wind blowing east gives a negative `east`, a wind blowing north a negative `north`. This holds at every latitude.
- **Grid.** The same as `PlanetForces`: equirectangular cell centres, column `x` at longitude `-180 + (x + .5) * 360 / width` and row `y` at latitude `90 - (y + .5) * 180 / height`, index `y * width + x`. Longitude is east-positive, latitude north-positive, in degrees at the interface and radians inside.
- **Continuity.** The displacement is a vector in a smooth tangent chart, with magnitude at most `maxDisplacementRad` (default 1.4, never above 2), far from the antipode where the direction of the exponential map's inverse turns sensitive. A GPU may therefore interpolate `east` and `north` bilinearly between cells, and the 360-degree seam and the poles need no special case. There is no wrapped phase, so nothing jumps back when the pattern has moved a long way: the displacement settles at a bounded value (see Mixing).
- **Reference texture.** The texture itself is not stored. The displacement is how far the current picture differs from the reference: the unmoved texture is the state without wind. This is what makes a bounded displacement correct, and it is a design choice. A texture that must keep circulating for ever under a steady wind, with no return to the reference, needs a different representation; this module does not provide one.

### step, reset, active, revision

- `forces.step(seconds)` runs the original step, then advances the transport with the wind the step just produced. Non-finite or non-positive `seconds` do nothing. A frame longer than `tuning.maxFrameSeconds` (default .25 s) is cut to it in both parts, so a hidden tab runs in slow motion in both.
- `forces.checkpoint()` captures the forces and the transport together; the function it returns restores both exactly, also after `reset`, and bumps `transport.revision` (revisions are never rolled back).
- `forces.reset()` runs the original reset, then restores the reference texture: both arrays are zero, the array references are kept, and `transport.revision` is bumped once.
- `forces.active` is true while the original is active **or** the pattern is still moving or decaying (`transport.active`). A host that stops stepping when `active` is false never freezes a half-decayed pattern.
- `forces.changing` includes transport while it relaxes back to zero, even after the last storm has ended. `motion()` reports the same two flags. Use `changing` as the activity predicate of a [force replay](force-timeline.md) or [undo history](force-history.md) when the live view uses that threshold.
- `transport.revision` is bumped when a value of `east` or `north` has changed by at least `settleRad` (1e-4 rad, under 1% of a cell on a 512 x 256 grid) since the arrays were last published, and once when they settle back to exactly zero. The arrays are always exactly what was published at that revision. With no wind and nothing displaced nothing is touched and the revision stays put. A steady wind reaches a steady displacement within a few mixing times and the revision stops. A renderer can compare `revision` to skip an upload.

## Model

The transport keeps, for every cell, the point of the reference texture that now lies on it: the origin. A parcel of air carries its texture with it, so the origin of the cell where the parcel is now is the origin of the cell where the parcel was a moment ago. The wind of the forces (`windEast`, `windNorth`, m/s, taken after `step`) moves parcels; one frame covers `dt * airTimeScale` model seconds, where `airTimeScale` is the forces' effective value: `tuning.airTimeScale` if given, else the forces' own default (30 000 on an Earth-size body, scaled by `radiusM / 6371008.8`, so a wind sweeps the same angle per animation second on any body). `transport: {timeScale}` overrides it. The body radius is the forces' `radiusM`; the engine on its own defaults to the Earth value and a smaller `radiusM` turns the same wind into a larger angle.

Each frame, cells with wind are advanced in one or more substeps:

1. **Back-trajectory.** From the cell centre `P` the parcel's position a substep ago is found along a great circle with a midpoint (second-order) rule: step half way back, read the wind there (bilinear, with the east and north components flipped past a pole, where the chart's axes turn over), lay that velocity into the tangent plane at `P`, and step the whole arc. All of this is done on 3D unit vectors, so there is no longitude or latitude singularity: a back-trajectory may cross the antimeridian or a pole.
2. **Look-up.** The origin offsets stored at the foot of the trajectory are interpolated with a 4 x 4 Catmull-Rom cubic. Offsets, `origin - position`, are stored, not positions: an untouched cell is exactly zero, and interpolating the offsets does not drag the pattern off its parallel the way interpolating unit vectors on a latitude-longitude grid does. Cubic interpolation matters: with bilinear interpolation the pattern is smoothed a little at every substep, so the amount of smoothing would depend on the frame rate.
3. **Substeps.** Substeps are limited to `maxArcCells` (1.5) cells of arc each, and to `maxSubsteps` (16) per frame. The scheme is a semi-Lagrangian one and is stable at any step; past the limit it only smears more. The strongest wind of the frame sets the count, so a calm planet costs one pass.

### Mixing

Three mechanisms keep the pattern bounded, with their physical motive:

| Mechanism | Law | Default | Motive |
| --- | --- | --- | --- |
| Relaxation to the reference | displacement multiplied by `exp(-dt / mixTimeS)` each frame (the origin is blended toward the cell along the geodesic) | `mixTimeS` 3 animation s, 1 model day | Cloud systems and vortex remnants keep their identity for about a day to a few days; after that the observed pattern is a new one. In a uniform wind `u` the displacement settles at `u * airTimeScale * mixTimeS / radiusM` radians (0.014 rad per m/s: 0.64 rad for a 45 m/s storm) |
| Shear-enhanced smoothing | where the origin map minifies the texture by more than `maxStrain` (2: features finer than the grid's Nyquist limit), the offsets are smoothed toward the mean of their neighbours with a weight `1 - exp(-dt * excess / strainTimeS)`, at most one half | `maxStrain` 2, `strainTimeS` 1 | Shear winds stretch filaments until the grid cannot carry them. Real turbulence mixes them away. Smoothing keeps the large-scale displacement and keeps the map continuous in time; a rigid rotation has strain 1 and is never smoothed |
| Limit | `|displacement|` is scaled back to `maxDisplacementRad` | 1.4 rad | Safety bound, so an interpolated displacement never reaches the antipode. Under a wind that saturates it everywhere the displacement stays at the limit; above about 1.8 rad it was seen to wander in direction, which is why the value is capped at 2 |

Displacements below `settleRad` and without wind snap to exactly zero, so a settled planet is exactly zero and the arrays are not left with a faint residue. `mixTimeS: Infinity` and `maxStrain: Infinity` switch the first two mechanisms off (the limit then still applies); these are the settings of the advection tests.

The first-order operator splitting of advection and relaxation shifts the steady displacement by about `dt / (2 * mixTimeS)` of its value (2% at 60 fps with the defaults, 4% at 4 fps).

## Tuning

`SurfaceTransportTuning` (defaults in `SURFACE_TRANSPORT_TUNING`): `timeScale` (the forces' effective `airTimeScale`; 30 000 for the engine alone), `maxFrameSeconds` (the forces' value, .25), `mixTimeS` 3, `maxStrain` 2, `strainTimeS` 1, `maxDisplacementRad` 1.4, `maxArcCells` 1.5, `maxSubsteps` 16, `calmWindMs` 1e-3 (winds at or below it move nothing), `settleRad` 1e-4. Non-finite and negative values are ignored, as in `PlanetForceTuning`.

## What was measured

Run `rtk bun test tests/unit/surface-transport.spec.ts`. All numbers below are from the tests or from `.local/transport/`.

- **Known displacement.** A uniform 20 m/s east wind for 1 animation second moves the equator by `-20 * 30000 / R = -0.0941766` rad; the engine gave -0.0941766 (relative error 2e-7). A wind on a parallel carries the origin along that parallel by `u t / (R cos lat)` of longitude, to within 0.03 degrees at latitudes 0, 30, 60 and -45.
- **Exact rotation.** For solid-body rotation about the pole, about an axis at 30 E 60 N, one at 179 E on the equator (parcels cross the antimeridian and both poles) and one at 100 W 20 S (0.8 rad of rotation, 8 frames) the origin is within 1/20 of a cell of the exact rotated point. Measured maximum 2.2e-4 rad (0.009 cell) for 1.5-cell substeps, down to 2.2e-5 rad for 0.15-cell substeps: the error converges as the substeps are refined. Bilinear interpolation gave 4.5e-3 rad that grew with the number of substeps.
- **Winding.** A differential rotation about the pole, with parallels turned by more than a half circle, stays within a quarter cell of the exact rotation (0.1 cell measured); the displacement does not wrap.
- **Vortex sense.** In both hemispheres, across the antimeridian and next to the pole, over 98% of the cells with wind above 10 m/s have a displacement opposed to the wind, and for over 95% the origin lies behind the cell around the vortex, opposite to its spin.
- **Mixing law.** For a uniform wind and background mixing, 1, 2, 4, 8 and 16 frames converge monotonically to `-a * tau * (1 - exp(-t / tau))`, with the first-order ratio at least 1.6 per halving.
- **Settling.** After the wind stops the displacement relaxes with the mixing time (`exp(-1)` after one mixing time, to within 0.05) and becomes exactly zero; `revision` then stops. With wind that stays steady the revision stops too. With the default tuning, planet-wide winds of 20 m/s, 80 m/s, zonal jets of 60 m/s and jets with waves, run for 2 000 frames at 128 x 64, all settle to a steady pattern and stop bumping the revision. A 160 m/s wind everywhere saturates the limit and moves no cell by more than 0.25 rad per frame (the wind itself moves 0.19 rad).
- **Allocation.** After the first wind nothing large is allocated: 300 frames moved `process.memoryUsage().arrayBuffers` by less than 256 KB. The state (60 bytes per cell) is allocated on the first wind, and a planet that never has wind costs only the two output arrays.
- **Evidence images.** `.local/transport/swirl-*.png` show a banded texture with a graticule carried by two storms; `render.ts` makes them.

## Cost

Per frame, one thread, software only, JIT warm, on an Intel Core i9-14900KF under Bun 1.4.4 (`.local/transport/measure.ts`, results in `perf.json` and `perf.txt`). The machine was shared with other work during the run: `createPlanetForces.step` ran several times slower than in an earlier, quieter run, so the table also shows `forces.step` of the same run as a scale. Take the figures as an upper bound for this machine.

| Grid | Scene | Transport median / p95 / worst (ms) | `forces.step` median (ms) |
| --- | --- | --- | --- |
| 256 x 128 (game) | idle, no wind | 0.03 / 0.03 / 0.04 | |
| 256 x 128 | three storms, 60 fps | 0.96 / 1.68 / 17.7 | 1.42 |
| 256 x 128 | impact blast, 60 fps | 1.53 / 3.00 / 4.92 | 2.00 |
| 256 x 128 | one 60-degree storm, 60 fps | 5.81 / 9.39 / 17.0 | 4.47 |
| 256 x 128 | wind in every cell, 60 fps | 7.22 / 9.85 / 13.4 | |
| 512 x 256 (site) | idle, no wind | 0.11 / 0.23 / 1.57 | |
| 512 x 256 | three storms, 60 fps | 4.37 / 7.44 / 11.9 | 7.62 |
| 512 x 256 | impact blast, 60 fps | 6.11 / 7.85 / 16.3 | 11.2 |
| 512 x 256 | one 60-degree storm, 60 fps | 20.6 / 23.6 / 34.6 | 14.5 |
| 512 x 256 | wind in every cell, 60 fps | 24.2 / 26.3 / 33.6 | |

The 30 fps runs gave the same medians within 15%. Each is 20 s of animation (10 s for the wind-everywhere case) after 60 warm-up frames, best of two repeats by median; `perf.json` has the rest. The cost follows the area that has wind or a displacement: roughly 0.1 to 0.2 microseconds per cell with wind per substep (measured by phase, 133 ns on the three-storm case), plus smoothing and encoding of the displaced cells. A planet whose wind reaches every row costs the most. These are measurements of the CPU engine; nothing here measures a GPU, a phone, a worker or the cost of the renderer's upload. To lower the cost: step less often with a longer `seconds` (a frame is cut to `maxFrameSeconds`, so raise it too), lower `maxSubsteps`, or run the forces on the 256 x 128 grid and sample it from a larger display.

## Limits

- The pattern is a display of the wind, not a simulation of cloud physics. There is no condensation, no source or sink and no feedback on the wind.
- A reference texture that must circulate without limit under a steady wind is outside the representation (bounded displacement).
- The wind is read at cell centres and held fixed over one frame; the transport lags the wind by at most one frame.
- Accuracy is that of the forces' wind: only the transport of a given wind field is tested against exact solutions, with the bounds above.
- Near the poles an east-west stride widens the smoothing stencil. The polar cap within half a row of the pole reads the mirrored row; with an odd `width` the mirror is off by half a column there.
- `settleRad` and `calmWindMs` set the smallest displacement and wind that count. A wind below 1 mm/s does nothing, and a displacement below 1e-4 rad is dropped when no wind feeds the cell.
