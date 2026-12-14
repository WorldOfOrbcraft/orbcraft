# lib-raster-0230: raster, colour and native kernels

Line C of the 2026-12-14 duplicate audit (groups 8, 9, 11, 12, 23 and the contract tests of 25;
group 10, production rendering, belongs to the production and gpu lines). Branch `lib-raster-0230`.

## Group 23: WASM loading and build stamps

| Before | After |
| --- | --- |
| three ways to load: base64 + `compiler()` (13 kernels), `?url&inline` data URL + hand-written `atob` (`kernels.wasm`), `?url` + hand-written fetch/compileStreaming (graph) | two: `compiler(base64)` (synchronous, every kernel under `native/compute/`) and `compileWasmUrl(url)` (asynchronous, graph only), both in `src/native/compute.ts` |
| three build scripts, each with its own "hash sources + hash artifact" (`native/build.ts`, `native/compute.ts`, `native/build-graph.ts`) | `native/stamp.ts` (`hashBytes`, `hashSources`, `stampLines`, `verifyStamp`) used by `native/build.ts` (all compute crates) and `native/build-graph.ts`; `native/compute.ts` merged into `build.ts` |
| `native/kernels.rs` + `src/native/kernels.wasm` + `native/kernels.sha256` + `src/native/assets.d.ts` | `native/compute/kernels.rs` → `src/native/kernelsBinary.ts` (stamp in the module header like the other crates) |
| crate sources listed by hand (ocean was hashed with `buffer.rs`, which it does not use) | sources of a crate = its root + the `mod x;` files it declares; crate roots discovered from the folder |

`bun native/build.ts build [names…]` rebuilds all or the named crates; `check` (in `build:lib`) verifies
every stamp. Rebuilt in this line: `kernels`, `surface` (both now `mod sample;`), `ocean` (stamp only;
the WASM bytes are byte-identical — the build is reproducible with the pinned toolchain).

Since kernels no longer need Vite's `?url&inline`, Bun runs the terrain sources directly
(`tests/unit/raster-contract.spec.ts` imports `src/`).

## Group 12: grid sampling

One sampler per language, one contract:

- TypeScript: `sampleElevation` (`src/terrain/grid.ts`), with the interpolation kernel now exported as
  `bilinearAt(values, width, x, y, noData?, offset?)`.
- Rust: `native/compute/sample.rs` (`Grid<T>`: `xy`, `bilinear`, `nearest`, `sample`), used by
  `kernels.rs` (replacing `Raster`) and `surface.rs` (replacing its own `Grid`). 2 Rust copies → 1.
- GLSL: `gridUV` in `src/three/material.ts` (GPU filtering).
- `sampleTerrain` (terrainDetail, from homo) keeps its documented semantics (global grid, latitude
  clamped, no no-data) but interpolates with `bilinearAt`.

Contract test: Rust and TypeScript agree byte for byte on 12 000 points across three grids (global,
seam-crossing, regional), including whole-turn longitude shifts, out-of-coverage and no-data.

## Group 8: elevation colours

`src/terrain/palette.ts` is the only palette module.

- `ElevationPalette` stops are sRGB bytes interpolated in sRGB. Registry: `registerElevationPalette`,
  `elevationPalette(name | stops)`, `elevationPaletteNames()`, `defineElevationPalette` (validation).
- Built in: `relief` (the former `COLORS` of `kernels.rs`, Canvas and now Three default),
  `archipelago`, `basalt`, `ice` (the production palettes, same stops and colours as
  `src/production/materials.ts`, checked by a test), `detail-land`, `detail-ocean`, `detail-ice`
  (the former hard-coded ramps of `detailPixels`).
- Kernels: `kernels.rs` `shade` receives packed stops (`packElevationPalette`) instead of `COLORS`;
  `src/three/material.ts` receives up to 16 stops as uniforms and interpolates exactly like the CPU (no
  lookup texture, so the 1 m step at sea level survives); `detailPixels` uses the packed palettes.
- `TerrainStyle.palette` (Canvas) and `surface.setTerrainStyle({palette})` (Three) select a palette.
- GPU scalar layers: `scalarPaletteTable` builds the 256-entry table in sRGB, as `surfacePainter`
  does; the shader decodes it (before, the table was interpolated in linear light and quantised there).

Five implementations → one module with three backends under one contract (TypeScript, Rust, GLSL).
The production renderer keeps its own copy in `src/production/materials.ts` (outside this line);
the test pins it to the registry until the production line switches to `elevationPalette(name)`.

## Group 9: hillshade

`src/terrain/hillshade.ts`: `HillshadeStyle {light: [east, north, up], clamp: [min, max], slope?}`,
`hillshadeFactor`, `hillshadeShade` (unpacked), `hillshadeLight(azimuthDeg, altitudeDeg, intensity)`,
presets `RELIEF_HILLSHADE` (Canvas: `[1, 0, 1]`, 0.5–1.25) and `DETAIL_HILLSHADE` (homo: `[1.5, 1.5, 1]`,
0.55–1.2). Backends: `hillshade` in `kernels.rs`, `terrainShade` in the Three fragment shader (new:
the globe had no hillshade), `detailPixels` and the TypeScript terrain fallback.

`detailPixels(…, options)` takes `{radiusM, hillshade, palettes, basin}`; the 111 320 m per degree
constant is gone (a guard test forbids it in `src/`).

## Group 11: procedural terrain

`src/terrain/procedural.ts`: `TerrainGenerator {id, illustrative, generate}`, `registerTerrainGenerator`,
`terrainGenerator(id)`, `terrainGeneratorIds()`. Built in: `sine-product` (`generateTerrain`).
`orbcraft/terrain/value-noise` (new entry, 32 kB of WASM kept out of `./terrain`) exports
`valueNoiseTerrain({seed, segments})` and `valueNoiseGenerator`: the production noise of
`native/compute/production.rs` as an `ElevationGrid`, called through the same WASM (no second
implementation). A test checks it equals the heights `prepare()` meshes. Both are marked illustrative.

## Group 25: contracts added

| Concept | Backends | Test |
| --- | --- | --- |
| Grid sampling | `grid.ts` ↔ `sample.rs` | `raster-contract.spec` group 12 (byte-identical) |
| Elevation palettes | `palette.ts` ↔ `kernels.rs` ↔ GLSL | `raster-contract.spec` group 8 (≤ 0.5 byte), `terrain-gpu.spec` (≤ 2, measured 0) |
| Hillshade | `hillshade.ts` ↔ `kernels.rs` ↔ GLSL | `raster-contract.spec` group 9 (≤ 1), `terrain-gpu.spec` (≤ 2, measured 1) |
| Terrain shading | WASM ↔ TypeScript fallback | `raster-contract.spec` renderTerrain (≤ 1) |
| GPU scalar palette | `scalarPaletteTable` ↔ `surfacePainter` | `raster-contract.spec` group 25 (≤ 1) |
| Mollweide raw | `by-id/mollweide` ↔ `raws.ts` ↔ d3-geo-projection | `raster-contract.spec` (frame bit-identical to d3; raws ≤ 1e-6, its loop tolerance) |
| Value noise | `valueNoiseTerrain` ↔ `prepare` | `raster-contract.spec` group 11 (exact) |

Production rendering (CPU ↔ WebGL2, topology) is excluded as briefed.

## Capabilities

`orbcraft/native` (new entry, no kernel loaded): `hasWasm()`, `compileWasmUrl`, and `nativeKernels`, one
row per Rust crate with its entry, the public functions that need it, `requires: 'WebAssembly'` and the
TypeScript fallback where one exists. A test keeps the table complete. `compiler()` now throws
"WebAssembly unavailable" instead of a `ReferenceError`. `renderTerrain` and `shadeTerrainPoints` fall
back to TypeScript where `hasWasm()` is false (`backend: 'auto' | 'wasm' | 'ts'`).

## Extension points

- `registerElevationPalette(name, stops)`: Canvas, Three and (once wired) production palettes.
- `HillshadeStyle` / `hillshadeLight`: any light and contrast; `slope: 'east-west'` for the old model.
- `registerTerrainGenerator({id, illustrative, generate})`.
- `TerrainBackend` on `renderTerrain` / `shadeTerrainPoints`.
- `native/build.ts`: a new `native/compute/<name>.rs` crate is discovered and stamped automatically.

## Behaviour changes

1. **Three globe terrain colours** now equal the Canvas `relief` palette (before: a two-segment sea/land
   blend with different colours). Old look: register the old ramps as a palette, e.g.
   `registerElevationPalette('three-022', [[-6000, [44, 85, 118]], [-0.001, [97, 164, 186]], [0, [129, 166, 121]], [5000, [229, 221, 203]]])`
   then `planet.surface.setTerrainStyle({palette: 'three-022'})` (the old end colours in sRGB; the old blend ran in linear light, so midtones differ slightly).
2. **Canvas hillshade uses both slopes** (before: east–west only, so north- and south-facing slopes
   were unshaded). Old behaviour: `style.hillshadeStyle = {...RELIEF_HILLSHADE, slope: 'east-west'}`.
   Edges of coverage use one-sided differences instead of leaving the pixel unshaded.
3. **GPU scalar layers** interpolate their palette in sRGB, like the CPU compositor (before: in linear
   light; midpoints between distant colours were lighter on the globe than on the map).
4. **`detailPixels`** takes `radiusM` (default 6 378 137 m; before, 111 320 m per degree ≈ 6 378 159 m:
   at most 1 byte differs on < 0.2 % of interior channels, measured). Border pixels use one-sided
   slopes (before: half the slope). Homo should pass the planet radius explicitly.
5. `writeElevationColor` (via `renderElevationPalette`) rounds half to even like the kernel (before:
   half up); differs only at exact .5.
6. `renderElevationPalette` and `TerrainStyle.palette` accept a registered name.

## Aliases

None added. `sampleTerrain` is kept as a documented variant (different edge semantics), not an alias.

## Site code that can go

- Homo: hard-coded detail ramps and Earth metres per degree around `detailPixels`; pass `radiusM`.
- Any site that recoloured Three terrain to match Canvas maps: the default now matches.
- Sites registering a world palette: `registerElevationPalette` instead of local colour tables.

## Performance

`bun tools/perf/raster-0230.ts [packageRoot] [--json] [--rounds=N --warmup=N --only=text]` times the
line's hot paths against any built package (0.22 `next` @ 883bdac vs this branch, same script).
Hardware: Windows 10, x64 desktop shared with other agents running browsers and tests, so every
number below is the median of three alternating process pairs (base, new, base, new, …), each the
median of 15 timed rounds after 8 warm-up rounds (steady state). Run-to-run spread on this machine
was up to 2× for the same build; differences under ~10 % are within noise.

| Path (data size) | 0.22 ms | 0.23 ms | Change |
| --- | ---: | ---: | ---: |
| `reconstructPlateDrift` 720×360, 12 plates | 44.2 | 28.3 | −36 % |
| `sampleElevation` 1 M row-ordered points, 2160×1080 grid | 19.4 | 14.4 | −26 % (7-round run) |
| `renderTerrain` equirectangular 1280×640, hillshade off | 14.6 | 9.2 | −37 % |
| `renderTerrain` orthographic 1280×640, hillshade off | 8.5 | 7.0 | −18 % |
| `renderTerrain` equirectangular, hillshade on (now both slopes: 5 samples, was 3) | 12.4 | 12.7 | +2 % |
| `renderTerrain` orthographic, hillshade on | 10.7 | 10.9 | +2 % |
| `diffuseTerrain` 1024×512 ×20 | 45.5 | 39.8 | ≈ (noise) |
| `detailPixels` 2048×1024 | 56.8 | 65.5 | +15 % |
| `generateTerrain` 1024×512 | 52.9 | 50.7 | ≈ |
| `shadeTerrainPoints` 1 M row-ordered points, hillshade (new) | — | WASM 60.1, TS 81.8 | TS fallback 1.4× WASM |

`renderTerrain` with a fixed camera reuses the cached inverse projection, so these numbers time the
shading; a moving camera adds the d3 inverse of every pixel (projection code, outside this line).

### Profile and targets

Profiled with `bun --cpu-prof --cpu-prof-md` (TypeScript) and kernel-only harnesses calling the WASM
exports directly (Bun/JSC and Node/V8 agreed within 10 %):

1. `shade` (Canvas terrain): ≈ 60 % grid sampling, ≈ 40 % palette segment search per point; 5 samples
   with hillshade. Target: hillshade at no cost over 0.22 despite two extra samples → met (+2 %).
2. `drift`: ≈ 50 % sampling the source (two `atan2`, `hypot`), ≈ 40 % per-plate Rodrigues rotations.
   Target −30 % → met (−36 %).
3. `diffuse`: conversion-bound (four dependent f64→f32 roundings per cell, kept for bit-exact results).
   Target −30 % → not met, see below.
4. `detailPixels` (TypeScript): flood fill + per-pixel colour/shade. Target: no regression from the
   palette unification → +15 % remains, see below.

### Changes landed

- **drift**: each plate's rotation is a matrix built once (was Rodrigues per cell and plate), and
  the source latitude uses `sqrt(x² + y²)` on the unit vector instead of `hypot` (no overflow
  possible). Output bit-identical to a TypeScript port of the 0.22 kernel on three models (3, 12, 30
  plates): `tests/unit/native-drift-0230.spec.ts`. Also makes the kernel 1.2 kB smaller.
- **palette search in TypeScript**: `shadedChannel` (one channel of one palette segment, small enough
  for JSC to inline). The first unified version wrote through an `out` array and ran `detailPixels`
  1.6× slower than 0.22 (JSC deoptimises the per-pixel writes); this restores most of it.
- **`clamp` → `max/min`** in the Rust hillshade: `f64::clamp` panics on reversed bounds and linked
  float formatting, growing the kernel from 39 kB to 67 kB.
- `sampleElevation` −26 %: the shared `bilinearAt` (same arithmetic).

### Tried and not landed (gain under 5 %, or exactness lost)

- `diffuse` gather form with a branch-free path for clean rows, scalar and explicit SIMD128 (f32x4
  loads, two f64x2 halves): bit-identical but 0–5 % faster (V8 and JSC). The scatter form computes each
  exchange once; the f32 rounding chain dominates either way.
- `shade`: memoised latitude cosine (0 %), cached palette segment (0–3 %), `x0 + (frac > 0)` instead of
  `ceil` (0 %), sharing columns and rows among the five hillshade samples (≈ 4 %), multiply by a
  precomputed scale instead of dividing in `xy` (≈ 9 %, but changes the shared sampling formula by an
  ulp, so not taken without changing the TypeScript and GLSL contract together).
- `detailPixels` with the palette interpolation inlined by hand: equal to 0.22, but a second copy of the
  interpolation; the 15 % (≈ 9 ms per 2 Mpx frame) was kept instead of the duplicate.

### SIMD128, threads and GPU

- SIMD128 builds were measured for `diffuse` (above) and `shade`; neither gained 5 %, so the kernels
  stay scalar (no capability split needed for engines without SIMD).
- Multi-threaded WASM needs atomics in `std` (`-Z build-std`, nightly); the pinned stable 1.99.1
  toolchain cannot build it. A Worker pool for terrain belongs to `src/render/terrainEngine.ts`
  (runtime line D); `shadeTerrainPoints` is the batch API such a pool can call per tile.
- GPU: the Three globe now colours and hillshades terrain in the fragment shader under the same
  contract (`terrain-gpu.spec`), so GPU hosts need no CPU terrain raster at all.

### Entry sizes (gzip, `tools/perf/entry-sizes.ts`, before → after)

| Entry / probe | Before | After | Why |
| --- | ---: | ---: | --- |
| `./terrain` (whole) | 58 770 | 59 674 | palette registry, hillshade, TS fallback (+904) |
| `./terrain/value-noise` (new) | — | 14 523 | production WASM, kept out of `./terrain` |
| `./native` (new) / `hasWasm` probe | — | 941 / 118 | capability table / probe |
| `./three`, `./three/planet`, `./three/react` | 14 307 / 7 872 / 11 150 | 15 951 / 9 523 / 12 809 | GLSL palette + hillshade, palette registry (+1.6 kB) |
| `./simulation` | 128 666 | 127 576 | smaller kernel (−1 090) |
| `/simulation diffuseTerrain, runSimulation` | 23 690 | 22 666 | smaller kernel |
| other `compiler()` users (`content/hex`, `data/contours`, `content`, …) | | +36…+45 each | `hasWasm` check with a clear error |
| `./terrain/grid` | 1 328 | 1 364 | `bilinearAt` |

## Upstream

No dependency bug or bottleneck was found on these paths (d3 projection inverse is cached; the WASM
costs are in our kernels), so no upstream issue or PR was filed.

## Not done

- `src/production/materials.ts` still holds its palette table (production line's file); a test pins it
  to the registry. `Recipe.palette` accepting registry names is for the production line.
- `src/terrain/surface.ts` keeps its own hex colour parser (not in this line's files).
- `PlanetObject`/`ThreeCanvas` do not yet pass `TerrainStyle.palette`/`hillshadeStyle` to the
  material (outside this line); hosts call `planet.surface.setTerrainStyle(…)`.
- Group 10 (production CPU ↔ WebGL2) as briefed.
