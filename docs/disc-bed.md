# Generated disc bed

`createDiscBed` turns the procedural coastline of an ocean or forest disc world into a cell-centred elevation grid in metres. It runs on the CPU and needs no DOM or WebGL. Use it as `elevation` for `createPlanetForces`, so land on a generated world heats, erodes and floods as land. Without it, the whole aqua-planet sits at the default 4000 m depth.

It is meant for fictional worlds only. It uses no real body's radius or terrain and no measured DEM. For a catalogue body, pass its measured elevation instead.

```ts
import {createDiscBed, buildDiscBed, discNoiseSeed} from './src/gpu/discs/generatedBed'

const elevation = createDiscBed({seed: planetSeed, biome: 'ocean', textureScale, width: 256, height: 128})
const forces = createPlanetForces({width: 256, height: 128, elevation, material: 'ocean'})

// Off the gesture path: at most ~4 ms of work per slice, then yield.
const bed = await buildDiscBed(options, {signal, sliceMs: 4})
```

## Contract

| Item | Value |
| --- | --- |
| Grid | `width` × `height` cell centres. Column x is at longitude −180 + (x + .5)·360/width, east positive. Row y is at latitude 90 − (y + .5)·180/height, north positive, so row 0 is the northmost row. |
| Frame | Body-fixed n = (sin lon cos lat, sin lat, cos lon cos lat). This is the frame of `locateOnPlanetDisc` and of both renderers. |
| Values | `Float32Array` of metres. Positive is land and negative is sea. The absolute value is always at least 1 m. |
| Inputs | `seed` is `PlanetDisc.seed`, reduced with `>>> 0` like the renderers do. `biome` is `'ocean'` or `'forest'`. `textureScale` is clamped to [.1, 8] and defaults to 1. `lattice` is `'webgl'` (the default) or `'canvas'`. |
| Size | Integers, at least 4 × 2, and at most 2²⁶ cells. Same rule as `createPlanetForces`. |
| Purity | The result depends only on the options. Nothing is cached between calls, and each call returns a fresh array. |

Related exports:

- `sampleDiscBed(options, lonDeg, latDeg)` and `discBedLevel(...)` evaluate one point. At a cell centre they give that cell's value.
- `discBedMetres(level)` applies the vertical scale.
- `DISC_BED_RELIEF` holds the vertical-scale constants.
- `discNoiseSeed(seed)` is the renderers' seed mix (`uState.x`, rounded to float32). Re-exported from `./terrainNoise`.

## Terrain

The terrain follows `naturalMaterial` in `src/gpu/discs/natural.ts`:

1. `p = n · 3.3·scale + uState.x · (.021, .031, .017)`.
2. Warp p by three offset noises: `q = p + .55·(noise(.8p+3.1), noise(.8p−7.7), noise(.8p+12.9)) − .27`.
3. Sum `ndFbmD(q, unit)`, a band-limited fractal of up to 10 octaves at a ratio of 2.03 between octaves.
4. Subtract the sea level: .535 for ocean worlds, .455 for forest worlds.

The bed sets `unit` to one cell, 3.3·scale·π/height noise units. Octaves finer than a cell fade to their mean, just as they do for a pixel on screen.

The vertical scale in metres is an authored choice. It is not fitted to any real planet. Let e be the terrain level minus the sea level:

- **Sea:** depth is `4000·√smoothstep(0, .13, −e)`. This is the depth ramp the Canvas material uses to colour water. The seafloor drops about linearly from the coast and levels out into an abyssal plain at 4000 m, the aqua-planet depth `createPlanetForces` assumes.
- **Land:** height is `4500·smoothstep(0, .25, e)`.

Measured over seeds 1–10 at 256 × 128:

| Biome | Land fraction | Mean sea depth | Mean land height | Sea cells shallower than 200 m |
| --- | --- | --- | --- | --- |
| Ocean | ≈37 % | −2909 m | 1182 m | 2.2 % |
| Forest | ≈64 % | −2454 m | 1864 m | 3.8 % |

## Matching the renderer

Use the default `'webgl'` lattice on natural worlds, including their Canvas fallback. Both use the fract lattice. Canvas evaluates it with `gpuTerranLevel`, so the same seed keeps its continents when the renderer changes. Filtering and lighting can still differ at the coast.

The `'canvas'` option selects the legacy integer lattice for a disc drawn without natural shading. Its octave count follows the Canvas map width rule, and the formula is shared with `canvas.ts` through `terranLevel`.

`gpuHash` rounds every operation to float32, as the GPU does. Corners are memoised in a 16k-entry direct-mapped cache. The cache does not change any result; a test checks this.

## Accuracy

The WebGL2 comparison is `tests/unit/disc-bed-webgl.spec.ts`, run on ANGLE/SwiftShader with `ORBCRAFT_DISC_WEBGL=1`. A probe shader compiled from the shipped `discNoise` and `naturalDetail` GLSL writes the level of every cell of a 256 × 128 grid into a float target. It was run on three worlds (seed 41 ocean, seed 7 forest at scale 1.6, seed 0xdeadbeef ocean at scale .6):

| Quantity | Result |
| --- | --- |
| `hash` on 32768 integer corners | Bit-identical (100 %) |
| `noise` | Worst difference 4.7e-6 |
| Terrain level | RMS 1.0e-4 to 2.5e-4, worst 2.0e-3 |
| Sea/land sign | Disagrees on 4–16 of 32768 cells (≤ 0.05 %), all within the level error of the coast. No disagreement on the antimeridian columns or the polar rows. |

The test also renders the shipped natural program (atmosphere 0, inner 55 % of the disc, |lat| ≤ 55°). Drawn sea against the bed's sign at the same `locateOnPlanetDisc` point:

| World | Agreement, all compared pixels | Agreement, excluding \|level\| < .01 |
| --- | --- | --- |
| Ocean | 99.2 % | 99.4 % |
| Forest | 98.9 % | 99.9 % |

The rest is the drawn coast blend, surf and glints.

Hardware GPUs are not tested. Drivers that fuse multiply-adds may differ by about one float32 ulp in a hash, roughly 2e-3, which moves the coast by under a cell.

Bun digests of the beds are pinned in `tests/unit/disc-bed.spec.ts`. A change to the hash, noise, seed mix or vertical scale shows up there. Another engine's `Math.sin` could round a last bit differently.

## Cost

Measured on a 32-thread desktop CPU with Bun 1.4.4 (`.local/disc-bed/timing.ts`):

| Grid | Lattice | Cold (first call) | Warm median | Warm p90 |
| --- | --- | --- | --- | --- |
| 256 × 128 | WebGL | 13.6–21.8 ms | 6.5 ms | 6.9 ms |
| 256 × 128 | Canvas | 8.7–9.4 ms | 4.5 ms | 4.8–6.0 ms |
| 512 × 256 | WebGL | | ~32 ms | |
| 1024 × 512 | WebGL | | ~143 ms | |
| 2048 × 1024 | WebGL | | ~628 ms | |

- **Hot spot:** `gpuHash`, about 56 float32-rounded hashes per cell: three warp noises plus about four octaves, eight corners each. The corner cache cut the warm time from 17 ms to 6.5 ms.
- **Scaling:** cost grows with the cell count, plus about one octave per doubling of resolution.
- **Sliced build:** `buildDiscBed` with the default 4 ms slice ran 256 × 128 in 3–5 slices. The longest slice was 4.45 ms, and wall time was 14–26 ms with macrotask yields. Pass `yieldTo` to use `scheduler.yield` or a frame callback.

Phone CPUs are not measured. Expect several times the desktop figures and keep the sliced build.
