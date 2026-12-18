# Globe image gradients on planet discs

The colour, cloud and relief images of a planet disc are equirectangular textures sampled with `textureGrad`.
Before this change their gradients came from `dFdx`/`dFdy` of the texture coordinate inside the disc's coverage
branch `if (cover > .0)`. At the limb that branch diverges across a 2x2 fragment quad, and screen derivatives there are
undefined. SwiftShader then gave different bytes for the same frame drawn twice (docs/disc-async.md, Pixel parity
review). The gradients now come from geometry, with the same answer in any control flow.

## How it works

`src/gpu/discs/footprint.ts` (`ocViewFootprint(view, depth, dx, dy)`) returns how the camera-space surface normal
changes per screen pixel. It is the analytic ray differential of the geometry `ocDiscPoint` already uses: a one-pixel
shift of the ray (the origin for the orthographic disc, the direction for the lens camera, scaled by the hit distance
`ocAlong - depth`) projected onto the tangent plane, `d = a - eye (a . n) / (eye . n)`. Near the limb `eye . n` goes to
zero and the true differential grows without bound. The cosine is floored at `sqrt(pixel / 2)`, so a limb pixel
spans what a one-pixel step at the rim does (`sqrt(2 * pixel)` of arc). The function takes no derivatives and has no
loops: about twenty operations and one square root.

Each disc main computes the footprint inside the coverage branch, behind a uniform test that an image is bound. It
rotates the footprint into the body frame with the same linear map as the normal and stores it in
`ocGlobeDx`/`ocGlobeDy`:

- default program: `if (hasSurfaceImage > 0.0)`; view, then `ocWorld`, then the turn by `uState.y`
- natural and mapped programs: `if (!star && hasSurfaceImage + hasCloudImage + hasDiscRelief > 0.)` (mapped omits
  `!star`); view, then `ocBodyRay(ocWorld(.))`, with pitch

Pixels outside the coverage, and bodies with no image, never run it.

`src/gpu/globeSampler.ts` turns body-frame differentials into equirectangular gradients with the Jacobian of
`(atan(x, z), asin(y))`: east `(z, 0, -x) / rho^2 / 2pi` and north `(y x / rho, -rho, y z / rho) / pi`. The
gradients therefore never see the longitude wrap. The old `fract(u + .5)` seam test is gone, and the texture
coordinate itself is unchanged. Toward a pole the longitude gradient is limited to `SURFACE_IMAGE_ANISOTROPY` (8)
times the larger of the latitude footprint and the pixel's own arc. The arc term keeps the footprint finite at the
pole itself, where the northward axis degenerates. All comparisons use squared lengths; a square root runs only
when the limit applies.

The sampler has two modes, selected by the preprocessor:

- `GLOBE_EXPLICIT_FOOTPRINT` (`#define OC_GLOBE_EXPLICIT 1`), which `discNoise` emits before the first sampler.
  `<slot>Sample(n)` reads `ocGlobeDx`/`ocGlobeDy`, and the disc programs contain no screen derivative anywhere.
- Without it (src/three/material.ts), the sampler uses `dFdx(n)`/`dFdy(n)` of its input direction and needs
  quad-uniform control flow, as it did before. The three.js material calls it unconditionally, and the cloud film runs
  behind a uniform test. The same Jacobian then replaces the old seam test there too.

The cloud film samples at the cloud-shell intersections toward the eye and the sun, and field warps move the sample
point. Both reuse the ground footprint unchanged (see Limits). The `ocFieldSurface(n, water, albedo, slope, spec,
rough)` call site and arguments are unchanged.

## Results

All results are from 2026-12-18 on the shared `next` checkout. Hardware: NVIDIA GeForce RTX 5070 Ti through ANGLE
Direct3D 11, and SwiftShader (Vulkan, Subzero), both in Chromium through Playwright.

`tests/unit/disc-gradients-webgl.spec.ts` (`ORBCRAFT_DISC_WEBGL=1`) renders a natural ocean disc with colour, cloud
and relief images (pitch 0.5, north pole visible), a default desert disc with a colour image, and a lens-camera
natural disc. The image is a mip-sensitive two-texel checker with solid green caps beyond 55 degrees. The test
waits for final programs (`pending()` false). Bytes that differ:

| Check | SwiftShader | D3D11 |
| --- | ---: | ---: |
| Same frame redrawn 3 times, same context | 0, 0, 0 | 0, 0, 0 |
| Second renderer instance | 0 | 0 |
| Each body drawn alone versus in the scene | 0, 0, 0 | 0, 0, 0 |
| Natural program versus `mapped` (`opaqueSurface`) | 0 | 0 |
| Date line facing the viewer versus behind (image turned half a revolution), whole frame | 76 bytes, peak 1 | 127, peak 2 |
| Seam column only (default disc) | 3, peak 1 | 4, peak 1 |
| Polar cap pixels that are green | 790 / 790 | 790 / 790 |
| Explicit footprint versus hardware `dFdx` in uniform flow, r < 140 px of 150, over 2 steps | 61 of 246,301 channels, peak 5 | 65, peak 4 |

The last row compares the new disc path against the three.js path on the same sphere and image. The bounded
difference is the analytic differential against the quad's one-sided difference.

The existing deferred-compile parity check (`tests/unit/disc-async-webgl.spec.ts`, run with `ORBCRAFT_DISC_TRACE=1`)
now reports 0 bytes on SwiftShader in every row. The same frame redrawn in its context, the default twin, the
deferred frame, the deferred redraw and every restored-context comparison were 21–22 and 13/6 bytes before. On D3D11
every row was 0 before and is still 0.

All twelve WebGL disc and eclipse suites passed with the change on SwiftShader. Seven of them also passed on D3D11:
async, opaque, relief, natural, planet-discs, integration and eclipse.

`.local/disc-gradients/measure.ts` measures the steady frame and the byte repeatability before (the three pre-change
modules, kept in `.local/disc-gradients/before/`) and after, with the same inputs. It uses one disc filling the
canvas (radius 0.46 of the short side), alternating order, fresh pages, and driver program caches off. A sample is a
batch of 20 frames on D3D11 (15 samples) or a single frame on SwiftShader (9 samples), closed by a one-pixel read.

D3D11, 1280x720, medians of six alternating rounds (ms per frame; performance.now resolves 5 us):

| Scene | Before | After |
| --- | ---: | ---: |
| natural, no image | 0.165 | 0.180 |
| natural, colour + cloud + relief | 0.185 | 0.200 |
| mapped, colour + cloud + relief | 0.040 | 0.040 |
| default, no image | 0.165 | 0.185 |
| default, colour image | 0.175 | 0.190 |
| lens, natural with all three images | 0.390 | 0.425 |

Repeat differences were 0 bytes before and after on D3D11.

SwiftShader, 640x360, medians of four alternating rounds. The repeat column is the largest byte difference between
two redraws of the same frame:

| Scene | Before ms | After ms | Before repeat | After repeat |
| --- | ---: | ---: | ---: | ---: |
| natural, no image | 56.2 | 58.3 | 0 | 0 |
| natural, three images | 63.3 | 68.1 | 22 | 0 |
| mapped, three images | 29.0 | 29.3 | 24 | 0 |
| default, no image | 59.4 | 53.5 | 0 | 0 |
| default, colour image | 63.6 | 68.9 | 8 | 0 |
| lens, three images | 109.1 | 111.3 | 2 | 0 |

SwiftShader timings spread by 10 to 20 percent between rounds. Single-scene differences there are within that spread.

### The no-image cost on D3D11

Natural and default discs without an image measured 0.01 to 0.02 ms slower per 1280x720 frame (6 to 12 percent on
a 331-pixel-radius disc). The footprint never runs there. Bisection on the same harness:

- A run with both builds identical (A/A) showed no bias.
- The pre-change shader plus the new unused text (define, globals and footprint function) matched the baseline:
  0.170 to 0.175 against 0.170 to 0.175.
- The new shader with the footprint block removed and the sampler math replaced by a stub was still 0.175 to 0.180
  against 0.165 to 0.170.

The remainder is therefore not executed work, and not the unused text. The likely cause is how FXC allocates
registers and schedules the large procedural shader once the sampler stops taking implicit derivatives. This
was not confirmed from bytecode. The absolute cost is 10 to 20 microseconds per full-screen frame.

## Shader hashes

`tests/unit/disc-natural.spec.ts` pins the default disc sources. These snapshots were not updated:

| Source | Before | After |
| --- | --- | --- |
| `discFragment(false)` | `28c96cfb35901be3` | `ed14b05b9e870643` |
| `discFragment(true)` | `83c5a18132a5a1ca` | `7b5f5c424c357963` |
| `bakeFragment` | `750cdab5faacdab6` | `750cdab5faacdab6` (unchanged) |

## Limits

- The footprint is the differential of the ground point. Cloud-shell parallax (up to `sqrt(2 * 0.0013)` of the
  radius at the horizon) and field warps (`ocFieldWarp`, `ocFieldCloud`) move the sample point, but their own
  stretch is not included. This affects mip choice only, never registration.
- The limb floor `sqrt(pixel / 2)` is a design choice that matches a one-pixel rim step. The hardware quad difference
  it replaces had no defined value there.
- A new globe sample in a disc program must follow `ocViewFootprint` in the same invocation. Otherwise it reads a
  zero footprint and samples the base level: deterministic, but aliased.
- The anisotropy limit keeps its meaning (8 times the latitude footprint), extended by the pixel arc. Near the poles,
  mip selection can therefore differ slightly from the old code.
- The three.js path still differentiates in screen space and relies on its caller's uniform control flow.

## Commands

```
rtk proxy bun test tests/unit/disc-gradients-webgl.spec.ts                  # source contract
$env:ORBCRAFT_DISC_WEBGL='1'
rtk proxy bun test --timeout 600000 tests/unit/disc-gradients-webgl.spec.ts  # SwiftShader
$env:ORBCRAFT_DISC_ANGLE='d3d11'
rtk proxy bun test --timeout 600000 tests/unit/disc-gradients-webgl.spec.ts  # hardware
rtk proxy bun .local/disc-gradients/measure.ts d3d11 6                      # before/after, local only
```
