# Deferred disc compile

`createPlanetDiscs(canvas)` compiles the default disc program while it runs. On
ANGLE over Direct3D 11 that link takes about 1.8 seconds on a cold driver, and the
first frame that draws strokes or a force field compiles the stroke program,
another 2.4 seconds, before the frame appears. A game that shows its interface
first can opt out of both waits:

```ts
const gpu = createPlanetDiscs(glCanvas, {deferCompile: true})

function frame(time: number) {
  // Always call render: an unready call clears the canvas, draws nothing, and
  // starts the programs these bodies need (natural, strokes, force field).
  const drewAll = gpu?.render(discs, time) ?? false
  if (!drewAll) {
    // Same input, Canvas 2D: docs/disc-canvas.md.
    for (const disc of discs) drawPlanetCanvas(ctx2d, disc)
  }
  requestAnimationFrame(frame)
}
```

`gpu.ready()` polls the programs needed for the last visible scene. A new
scene may introduce a long stroke history, so always check the return value
of `render`. Normally the default material stands in while a natural variant
compiles. The [natural preview and required fields](#keeping-the-scene-visible-during-a-link)
options make this configurable.
`pending()` reports any remaining work, including a bake program that the
latest scene no longer needs.

| Call | Deferred mode with `KHR_parallel_shader_compile` |
| --- | --- |
| `createPlanetDiscs(canvas, {deferCompile: true})` | Issues the default and stroke programs and returns. Undefined only without WebGL2 or a vertex array. |
| `render(bodies, time)` | Retires finished programs. Not ready: clears to transparent, requests the visible bodies' variants, returns false. Ready: draws everything, returns true. |
| `ready()` | Polls the fallback programs and any required stroke baker without waiting. |
| `needsRedraw()` | Poll and report whether a link has made drawing an unchanged frame useful. |
| `pending()` | Any program still compiling. False once the default program fails, while the context is lost and after `dispose`. |
| `status()` | `compiling`, `ready`, `failed` (default program does not link), `lost` or `disposed`. |
| `dispose()` | Deletes compiled and in-flight programs and removes listeners. Repeated calls do nothing. |

Draw every input, resource or viewport change immediately. On an unchanged
view, call `needsRedraw()` from the frame loop and draw only when it returns
true. It polls all in-flight programs without clearing the canvas. A completed
link or failure stays visible to this call until the next draw, even when
`status()`, `ready()` or `pending()` observed completion first. For a static
host that cancels its frame loop, poll once more before stopping. An early
material can be ready while another link is still pending. A long visible
history waits for the stroke baker as well as the base shaders.

While a program is in flight the renderer only asks the driver for
`COMPLETION_STATUS_KHR`. It reads `LINK_STATUS` and uniform locations, and uses
the program, only after the driver reports completion, so no call made by
creation, `render`, `ready`, `pending` or `status` waits for a compile.

A lost context makes `ready()` false and `render` a no-op returning false. On
restoration the deferred compile starts again, and the host's fallback covers
the gap. A failed default program leaves `status()` at `failed` and `pending()`
false, so the host can switch to Canvas permanently. By default, a failed stroke
program omits the painted layer. With `naturalOnly` or interactive fields the
renderer instead returns false if no linked shader can draw the strokes. A
later, successful detail program can take over.

Without `KHR_parallel_shader_compile`, `deferCompile` has no effect.
Creation links the initial material synchronously. A successful renderer
is then ready, subject to the per-scene requirements below.

The [stroke baker](disc-stroke-async.md) starts in the background when
a visible disc first carries more than 32 strokes. The host draws its fallback
until the program links. A failed bake keeps the newest 32 strokes. A failed
default disc program cancels pending work, including the baker.

## Procedural materials on a cold driver

Use `{deferCompile: true, specializeBiomes: true}` when a viewer shows
a few kinds of procedural planets and time to first detail matters.
With parallel compilation available the compiler sees literal biome
comparisons, so it can discard the other branches. Loop bounds still read
the uniform. Each visible biome gets its own program for the combination
of strokes, forces and water coverage that it uses. A rejected specialised
program retries once through the shared shader. No extension or no
deferred compilation keeps the shared path.

A successfully uploaded, opaque non-emissive map already hides every
procedural branch. Mark such images with `opaqueSurface: true` and all
biomes share the shorter mapped program. Even a temporary solid swatch can
use this path. Reset the flag when replacing the image with one whose
coverage is unknown. Upload failure selects the visible biome's procedural
program. No-data pixels may reveal a procedural surface if the caller
allows it.

On a cold RTX 5070 Ti in Chromium with ANGLE D3D11, one natural shader
took 16.4 s to link in the background. The eight individual alternatives
took 2.2–4.0 s each in isolation. A paused three-body scene with temporary
opaque albedos stopped redrawing in about 3.5 s instead of waiting 13–18 s
for unused ground. The first interactive frame preceded both. Keeping
all eight programs may take more memory and cumulative time. The default
is off. In a mixed game scene and an editor the specialised shader changed
one and seven pixels respectively by one code value on this driver.
Use shared shaders for captures that require the old rounding.

## Keeping the scene visible during a link

Use `naturalOnly: true` when every body in a scene needs physical lighting.
This selects natural shading for each disc, including discs that omit
`natural`. In deferred mode with parallel linking, the initial pair of
programs shares the detailed shader's light, view, surface coordinates,
terrain height, pen, map and cloud sampling. It omits detailed ground
features such as crater searches and crystal facets. Gas giants keep
the detailed material's full cloud bands, eddies and filtered filaments.
These are the features that the inverse flow moves when a player draws
a storm. A smooth colour ramp hid small displacements. The preview
can use the colour estimate of water while the explicit mask program links. On a driver
without parallel linking the renderer uses the normal natural path.

A complete mapped or procedural view can draw before the preview pair
finishes. The renderer checks every visible disc, including its strokes.
If a texture fails to upload and that leaves the new material unavailable,
the renderer clears the entire frame before returning false. Switching
views or restoring a context checks availability again.

Use `fields: 'interactive'` for direct manipulation. This implies
`naturalOnly` and requires every edited disc to show its solver state.
With deferred parallel compilation it builds force support into both the
preview and the detailed programs, including opaque maps. Turning the
field on or off needs no extra link for the same material. Ordinary
bodies allocate no grid. They pay for a larger initial shader and a
disabled branch. On synchronous drivers the first edit can still link a
program. Check the return value of `render` in both modes.

For an occasional edit use `fields: 'required'` and draw
the same discs with `drawPlanetCanvas` whenever `render` returns false.
While the force program is unavailable, or when its texture cannot be
allocated, the renderer leaves a transparent layer. This lets a host show
the current solver grid from the first preview through cancellation and
commit. `ready()` reports base program and baker readiness, so always
inspect `render` for this per-scene requirement. A link completion signals
`needsRedraw()`. If all variants fail, the host can keep the software
frame without repainting it. The default still permits a material with
no field while its force program links.

The WebGL regression holds the procedural links during a pen stroke
and a surface edit, compares cancellation to the original frame and
checks the final pixels against the full natural program. The mock driver
also refuses the requested upload and rejects the force program to test
both failure paths.

A separate gas case withholds the full link, applies a storm, then
removes it and repeats after linking. It checks the moving pixels and
the return to the quiet disc at the same time and camera pose. On one
RTX 5070 Ti with ANGLE D3D11 the preview and final disc both changed
7,125 pixels by more than 16 channel levels. The two images matched
byte for byte both before the storm and during it. The old preview
changed 2,125 pixels and differed from the full material by up to 61
levels. The test allows one level of rounding across driver variants.

## Opaque maps

For a viewer that draws only opaque colour maps, use
`{deferCompile: true, mappedOnly: true}`. One shared natural shader
covers the scene. A second shader handles an optional water mask.
An unmasked globe can remain visible until the mask program finishes.
The renderer never links a pen or procedural program in this mode.
It requires a bound `surfaceImage` and `opaqueSurface: true` on each
visible disc. Strokes, emission, fields or a refused image upload clear
the frame, increment `skippedSurfaces` and return false. Keep a software
frame available during compilation and context loss. Resume polling on
restoration. An unchanged host can poll `needsRedraw()` at low frequency
while `pending()` is true, independent of the monitor refresh rate.

The WebGL test delays the mask link and inspects all three disc centres.
It compares the final result with the unrestricted path and checks that
glint appears only on the masked body. The interaction test holds the
detail shader, enables a field, inspects the unedited neighbour, cancels
and repeats after the detail link. Both draws use the existing programs.

## Measurements

`rtk bun .local/disc-async/measure.ts d3d11 5` launches a fresh Chromium per
sample with GPU program caches off, creates the renderer on a 1280 by 720
canvas, and renders three bodies (natural ocean; natural ice with field,
pitch and strokes; magma with strokes) every animation frame until the whole
scene uses its final programs. The results file is
`.local/disc-async/measure-d3d11.json`.

Medians of five cold launches each, 2026-12-17, ANGLE Direct3D 11 on an NVIDIA
GeForce RTX 5070 Ti with native `KHR_parallel_shader_compile`:

| Milliseconds | Default | Deferred |
| --- | ---: | ---: |
| `createPlanetDiscs` returns | 1423 | 3.6 |
| First frame that draws every body | 2985 | 1891 |
| Longest single `render` call | 1571 | 7.9 |
| Longest main-thread task gap | 2985 | 7.8 |
| Longest gap between animation frames | 1571 | 45.5 |
| All variants final (natural ice with field) | 26593 | 26376 |

The default mode blocks the page for creation and then for the stroke program in
the first `render`: about three seconds in one stretch. The deferred mode never
held the main thread longer than 8.5 ms in any run; the host draws its fallback
for about two seconds instead. The natural force-field variant takes 20 to 37
seconds on this driver in both modes and runs in the background in both.
SwiftShader omits the extension, so there the option has no effect.

## Tests

    rtk bun test tests/unit/disc-async.spec.ts
    $env:ORBCRAFT_DISC_WEBGL='1'
    rtk bun test tests/unit/disc-async-webgl.spec.ts
    $env:ORBCRAFT_DISC_ANGLE='d3d11'
    rtk bun test tests/unit/disc-async-webgl.spec.ts

The first file drives a recording WebGL stand-in: deferred creation, unready
and ready renders, a driver that never completes, a failing default or stroke
program, no extension, loss and restoration, and repeated dispose, with every
read of an incomplete program recorded as a failure. The second runs real
WebGL2 in Chromium. Under SwiftShader, which omits the extension, it emulates
it with completion on the sixth poll; under D3D11 it uses the driver's. It
audits blocking calls, compares the settled deferred frame with the default
mode, and checks a hung driver, a failing default program, loss and
restoration (after ready and during the restored compile) and dispose.

### Pixel parity review

Set `ORBCRAFT_DISC_TRACE=1` along with the WebGL test variables above to log
the ANGLE renderer, changed byte counts and the first 30 changed channels
with top-left pixel coordinates. Two runs each on RTX 5070 Ti D3D11 and
SwiftShader passed with the same scene, inputs and thresholds. D3D11 returned
zero parity differences in both runs. SwiftShader differed by 13 and 6 bytes
between default and deferred, and by 21 and 22 bytes when drawing the same
frame twice in the same default context. The latter differences were along
the mapped ocean disc's limb. At (49, 146), red changed from 62 to 72.

The natural and default fragment shaders call the globe sampler inside
`if (cover > .0)`. At the limb this condition diverges across a fragment
quad, where the sampler's `dFdx` and `dFdy` results are undefined. Two
temporary shader-source probes on SwiftShader each produced zero differences
in the repeated default, deferred and restored frames. One replaced
`textureGrad(slot,uv,dx,dy)` with `textureLod(slot,uv,0.)` for the atlas
samplers. The other removed the coverage condition while keeping
`textureGrad`. These probes were removed. The [analytic footprint](disc-gradients.md) now computes the disc ray derivatives from geometry even at a split quad. The repeated frames matched byte for byte with the fix on both tested backends. The earlier intermittent D3D11 differences were not reproduced.

The test checks successful linking and exact vertex and fragment sources
in draw order for each captured frame, including restored contexts.
Rotating only the mapped disc by 0.15 radians with the same programs changed
6,630 bytes on D3D11 and 6,966–6,978 on SwiftShader.
