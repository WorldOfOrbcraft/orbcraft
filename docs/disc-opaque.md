# Opaque surface maps on natural discs: test notes

A natural disc that shows a fully covered colour map does not need the procedural ground under it. `PlanetDisc.opaqueSurface`
selects the `mapped` natural program (variant bit 8), which skips that ground. This page records what the tests assert,
how to run them and what they measured. Behaviour and options are described with the code in `src/gpu/planetDiscs.ts` and
`src/solar/surface.ts`; nothing here changes them.

## Trust boundary (`tests/unit/solar-opacity.spec.ts`, default unit run)

`createSolarSurfaces(...).isOpaque(image)` is the only source of the flag for solar surfaces. The tests pin:

- Only boolean `true` on a colour level of the manifest, decoded by the reader's stock decoder, is trusted. Absent and `false`
  are unknown. Trust belongs to the decoded level: a coarse opaque level does not vouch for a finer level with gaps (Rhea 512
  versus 2048), and the manifest of the shipped pack passes the reader.
- Any other marker (`'true'`, `1`, `null`, objects, arrays) is rejected with `Invalid image coverage flag` when the manifest is
  read, and a marker edited afterwards is read strictly (`=== true`).
- `opaque` on cloud or elevation levels is never an attestation. A custom `decode` never inherits trust, not even when it returns
  an image another reader trusts. Trust is per reader and per object; foreign values and non-objects read as unknown.
- Eviction and reload keep the guarantee on the exact decoded object; concurrent callers share one decode; a decoded size
  that disagrees with the manifest is rejected; a disposed reader makes no new images.
- Identical bytes carrying conflicting attestations are never trusted.

## Pixels and programs (`tests/unit/disc-opaque-webgl.spec.ts`, `ORBCRAFT_DISC_WEBGL=1`)

```
ORBCRAFT_DISC_WEBGL=1 bun test --timeout 1800000 tests/unit/disc-opaque-webgl.spec.ts
ORBCRAFT_DISC_ANGLE=d3d11            # hardware through ANGLE; default swiftshader
ORBCRAFT_DISC_SCREENSHOT_DIR=<dir>   # contact sheets: slow | mapped | difference x16
```

The harness is `tools/perf/opaque-discs.ts`. It serves the shipped `public/packs/solar/surfaces` through the real reader
(real earth, moon, mars, clouds and DEM; nothing synthetic except the holed canvas), and wraps WebGL to record which program
drew each frame and whether the driver reported it complete (`KHR_parallel_shader_compile`) before it was linked-queried,
used or asked for uniforms. Program kind comes from the compiled fragment source: `default`, `natural` (has
`naturalMaterial`), `mapped` (natural without it), plus `+strokes` and `+field`. A canary proves the instrumentation does
see a use of an uncompleted program.

| Test | Asserts |
| --- | --- |
| attestations | Every shipped level up to 2048 (4096 on hardware) is decoded; `opaque: true` implies zero texels below alpha 255, the reader attests exactly the true flags, gap-bearing bodies are never claimed |
| pairs | 31 scenes rendered with the flag unset (`natural`) and from the reader (`mapped`): plain, five light directions, both pitches, lens, small and cropped discs, opacity, texture scale, relief (real DEM), clouds, rings, strokes (live and baked), eclipse, three force-field materials, all of them together, other biomes and maps, and a mixed frame |
| holes | A holed map without the flag shows the procedural ground in its gap exactly; the same map wrongly flagged is caught (flat gap, over 5000 pixels differ) |
| real levels | Mercury, Titan, Rhea 2048, Iapetus 2048 stay `natural`; Rhea 512, Iapetus 512, Earth, Moon, Ceres use `mapped`; no flat disc either way |
| uploads | Cross-origin (tainted) upload failure, zero budget, oversize image, an evicting budget and a good-failed-good frame all look like the full material, with no leaked texture and no stale binding |
| loss | Nothing draws while lost; after restore the first frames use a simpler material, then `mapped`, and the pixels return |
| cold, steady | 960x540 full-screen Earth 4096: error-free, one upload, no blank drawn frame, `mapped` never waits behind the `natural` program (it is never linked), no uncompleted program touched |
| deferred | `deferCompile` with relief and clouds: same guarantees |

### What "same pixels" means

Direct3D 11 repeats itself exactly, and the fast path differs from the full material by at most one step in at most one
pixel of a 77 000-pixel disc in 5 of the 31 scenes (different compiled arithmetic), and not at all at the limb. Before the [analytic gradient change](disc-gradients.md), SwiftShader
was not bit-stable even between two renders of one program at antialiased limb pixels (and, under a lens, a few interior ones),
by up to 40 steps. A cross-program comparison there is therefore judged by what each pixel did over three renders of each
program: pixels that held still must agree (interior within one step, limb within the program's own noise), pixels that
moved must have overlapping ranges. A real fault (flat colour, wrong light, stale binding) changes thousands of pixels and
fails every one of these.

## Measurements (RTX 5070 Ti through ANGLE/D3D11; SwiftShader Vulkan; one script, same inputs)

`bun tools/perf/opaque-discs.ts --angle both` writes `.local/disc-opaque/bench-<angle>-960x540-4096.json`. Full-screen Earth,
4096x2048 WebP map, pitch .25, fresh Chromium with the driver program caches off.

| Backend | Material | Steady frame | First frame drawn | First frame with the intended material |
| --- | --- | ---: | ---: | ---: |
| D3D11 | full `natural` | 0.250 ms | 1616 ms (default program, blocking create) | 23671 ms (1304 frames) |
| D3D11 | `mapped` | 0.045 ms | 2002 ms | 3668 ms (103 frames) |
| SwiftShader | full `natural` | 398.9 ms | 2470 ms | 2470 ms (synchronous link) |
| SwiftShader | `mapped` | 112.8 ms | 1167 ms | 1167 ms |

Steady: median of 15 samples of 20 frames (D3D11) or 3 single frames (SwiftShader), each closed by a one-pixel read.
Longest `render` call was 165 to 167 ms on D3D11 (the blocking default link at creation; the `mapped` and `natural` links
never block) and equal to the link on SwiftShader, which has no `KHR_parallel_shader_compile`. SwiftShader numbers compare
modes only. Rich scenes (relief and clouds) and 1280x720 are available through `--rich` and `--size`.

## Shared image identity

The reader caches by SHA-256. Before decoding, it collects all uses of each digest. A colour level can use the shortcut only when every reference explicitly declares full coverage. An absent flag, a false flag or a cloud reference disables the shortcut for the shared bytes, regardless of read order. The reader also checks the decoder and selected level when granting the marker. Tests cover conflicting declarations on the same bytes.
