# Deferred stroke-baker compile

A planet disc draws its newest 32 strokes per pixel. When a body has more,
`createPlanetDiscs` bakes the older ones into textures with a separate program
(`src/gpu/discs/strokeBake.ts`). That program used to link synchronously in the
first `render` that met such a body, even with `deferCompile: true`
([disc-async.md](disc-async.md)). It now compiles through the same
[program gate](program-gate.md) as the disc programs. There is no second
scheduler: the renderer polls it from `render`, `ready`, `pending` and `status`.

| Mode | Bake program |
| --- | --- |
| Default | Links in the first `render` with a visible history over 32 strokes, as before. That render returns true. |
| `deferCompile` with `KHR_parallel_shader_compile` | Issued in the background in the first `render` (ready or not) with a visible history over 32 strokes. |
| `deferCompile` without the extension | As the default mode. |

Scenes whose bodies have 0 to 32 strokes, or whose long histories are all off
screen, never create the baker: no program, textures, framebuffers or vertex
array.

While the bake program is in flight in deferred mode and a visible body needs
it, `render` clears the canvas, draws nothing and returns false, the same
contract as the deferred cold start. The host keeps drawing its fallback for
that frame. Drawing the newest 32 strokes alone would show a frame with older
strokes missing, so the renderer waits for the whole frame. In the same period
`ready()` is false, `status()` is `compiling` and `pending()` is true. A frame
without visible long histories still draws and returns true. The renderer
then reports `ready()` even when `pending()` tracks a baker in the background.
A failed default program cancels the baker, including an unfinished link.

| Event | Result |
| --- | --- |
| Program links | The next `render` bakes the history and draws every stroke. Pixels match the default mode byte for byte. |
| Program fails to link | Converges at once: the baker is dropped and not retried. Long histories draw their newest 32 strokes, as on a context without float or multi-target render support. `ready()` true, `pending()` false. |
| Context lost | The baker and its in-flight program are forgotten without calls on the dead context. After restoration the bake program is requested again on demand and the history is rebaked from the strokes. |
| `dispose()` | Deletes the bake program even while it compiles, with the textures and vertex array. |

`createStrokeBaker(gl, {background: true})` is the internal switch. Its
`status()` polls the gate without waiting. `prepare` before `ready` bakes
nothing and returns only the newest strokes, so the renderer checks `status()`
first. Without `background`, creation links at once and returns undefined on
failure, as before.

## Measurements

`rtk bun .local/stroke-async/measure.ts <angle> <runs> <tag>` launches a fresh
Chromium per sample with GPU program caches off. It settles a deferred or
default renderer on one 300-pixel disc with 20 strokes, then switches to 48
strokes and renders every animation frame until a whole frame is drawn. Status
time sums `getProgramParameter` and `getShaderParameter` in the first long
render.

Medians, 2026-12-18, ANGLE Direct3D 11 on an NVIDIA GeForce RTX 5070 Ti with
native `KHR_parallel_shader_compile` (before: 3 runs, after: 5 runs):

| Milliseconds | Default before | Default after | Deferred before | Deferred after |
| --- | ---: | ---: | ---: | ---: |
| First long `render` | 35.3 | 28.8 | 45.7 | 2.6 |
| Of which status reads | 29.5 | 25.5 | 40.9 | 0 |
| Longest `render` until whole frame | 35.3 | 28.8 | 45.7 | 2.6 |
| Frames until whole frame | 1 | 1 | 1 | 3 |
| Time until whole frame | 35.3 | 28.8 | 45.7 | 35.7 |
| Warm rebake of a grown history | 1.2 | 1.5 | 1.0 | 0.8 |

The synchronous bake link held the main thread for two to three frames at 60
Hz. In deferred mode the longest call is now 2.6 ms, and the whole frame
arrives about as soon as before, after two fallback frames.

SwiftShader omits the extension, so both modes keep the synchronous path. Its
first long render takes 130 to 210 ms, of which about 2 ms are status reads.
The rest is CPU rasterization of the bake passes, which a background compile
cannot hide.

## Tests

    rtk bun test tests/unit/disc-stroke-async.spec.ts
    $env:ORBCRAFT_DISC_WEBGL='1'
    rtk bun test tests/unit/disc-stroke-async-webgl.spec.ts
    $env:ORBCRAFT_DISC_ANGLE='d3d11'
    rtk bun test tests/unit/disc-stroke-async-webgl.spec.ts

The first file uses a recording WebGL stand-in. It covers small scenes that
create nothing, an off-screen long history, the default synchronous link, the
deferred wait without blocking reads or draws, a cold start that issues the
bake program with the disc programs, link failure, missing extension, loss
during and after compile, dispose in flight, and the baker on its own.

The second runs real WebGL2 in Chromium. Under SwiftShader it emulates the
extension, completing on the sixth poll. Under D3D11 it uses the driver. It
audits every read of an incomplete bake program, requires each unready frame
to be fully transparent, and compares the settled deferred frame with the
default mode. It also checks restoration after loss in flight against the
same reference, and a failing bake program against a default-mode frame of the
newest 32 strokes. On 2026-12-18 both backends passed with zero changed bytes.

`rtk bun .local/stroke-async/parity.ts <angle>` bundles the original
`planetDiscs.ts` and `strokeBake.ts` next to the current ones. It draws the
same two scenes, with 32 to 157 strokes and incremental growth, in both modes.
Every frame matched the original default mode byte for byte on D3D11 and
SwiftShader.
