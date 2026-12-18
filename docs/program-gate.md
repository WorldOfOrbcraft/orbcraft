# Program gate

A WebGL program can take seconds to link on a cold driver (ANGLE over Direct3D 11).
Reading its link status, uniforms or using it before the link finishes blocks the
main thread for that time. `createProgramGate` (src/gpu/programGate.ts) compiles a
set of keyed programs and hands each one out only when it is ready. With
`KHR_parallel_shader_compile` it asks the driver for `COMPLETION_STATUS_KHR` and
nothing else while a program is in flight. Without the extension it links each
program when it is first asked for, as a plain compile does.

The disc renderer (src/gpu/discs/programs.ts) uses the gate, and so do the Earth
site's map programs and Homo's terrain program. Each consumer keeps its own policy
for a program that is not ready yet, as described below.

```ts
import {createProgramGate} from '@dajiaohuang/orbcraft/gpu'

const gate = createProgramGate(gl, (id: Projection) => ({vertex, fragment: fragmentFor(id)}), {
  onSettle: () => requestRedraw(),  // once per program settled in the background
})
gate.request('orthographic')        // starts the compile, never waits

function frame() {
  const program = gate.get(view.projection)   // undefined while compiling, false if it failed
  if (!program) return clearOrFallback()
  gl.useProgram(program)
  // ...
}

gate.finish()   // before a capture: wait for every program in flight
gate.dispose()  // deletes programs (also those in flight) and shaders
```

| Call | Waits for the driver? | Result |
| --- | --- | --- |
| `request(key)` | No | Starts compiling and linking `key` unless it is already started. |
| `get(key)` | Only without background compile | The `WebGLProgram`, `false` on failure, or `undefined` while it compiles. |
| `get(key, true)` | Yes | Finishes the link now. Use for a first frame that must not be blank. |
| `state(key)` / `log(key)` | No | `idle`, `compiling`, `ready` or `failed`, and the info log of a failed link. |
| `poll()` | No | Settles the programs the driver has finished, calls `onSettle` for each and returns their keys. |
| `pending()` | No | Whether any program is still in flight. |
| `finish()` | Yes | Settles every program in flight. |
| `cancel()` / `forget(key)` | No | Drops programs in flight (they read as failed), or deletes one program so it can compile again. |
| `dispose(deleteObjects?)` | No | Deletes everything the gate made. `false` only forgets the objects, for a lost context. |

Options:

- `background: false` ignores the extension.
- `onSettle(key, linked)` reports a program that settled in `poll`, after the host
  stopped asking for it. That is where to request a redraw or switch to a fallback.
- `schedule` controls polling. By default the gate polls once per animation frame,
  only while programs are in flight and only if `onSettle` is set. With `false` the
  host polls from its own frame loop, as the disc renderer does.

Programs that are in flight at the same time share their stage shaders, so the
vertex shader of a set of variants compiles once. A shader is flagged for deletion
as soon as the last program using it settles. A linked program keeps its shaders
until it is deleted. The gate does not read `COMPILE_STATUS`, because that read
would wait. A stage that fails to compile makes the link fail, and the link's
info log says why.

`parallelShaderCompile(gl)` reports whether the context offers the extension.

## Consumer policies

| Consumer | Before the program is ready | Failure | Capture |
| --- | --- | --- | --- |
| Discs, default | Default and stroke programs link at creation. Natural variants use the default material until they link. | `false` per variant. The default program failing fails creation. | As before. |
| Discs, `deferCompile` | `render` clears and returns false. The host draws its Canvas fallback (docs/disc-async.md). | `status()` is `failed`. | Host fallback. |
| Earth, default | Creation waits for the globe, as before. The first frame after a build or restore waits for its own map. Later, a map still compiling (a projection switch, or a detail variant falling back to plain) clears for a frame and `onChange` asks for the next one. | The globe failing makes creation return undefined. A detail variant that fails falls back to the plain variant. | `finishPrograms()` before rendering the frame to capture. |
| Earth, `deferCompile` | Creation returns at once and frames clear until the map links. `programStatus()` and `onChange` report progress. | `programStatus()` is `failed`, and `onChange` fires. | `finishPrograms()`. |
| Homo terrain, default | The constructor links and throws on failure, as before. | Thrown. | As before. |
| Homo terrain, `deferCompile` | A draw with no texture ready only clears, because the shader would discard every pixel. A draw with content waits for the rest of the link. | `onFailure` is called once, and later draws only clear. | Content never draws blank. |

Without the extension, every consumer keeps the synchronous path.

## Measurements

These were measured on 2026-12-18 with headless Chrome (Playwright Chromium) and
`--disable-gpu-program-cache --disable-gpu-shader-disk-cache`. Each run used fresh
sources, so no compile cache was involved. The tool is
`bun tools/perf/program-gate.ts --angle d3d11 --runs 3 [--sources module.ts]`.
"Plain" means compile, link and read the link status of every program in turn.
"Gate" means request every program, then poll once per frame.

| Program set | Backend | Plain, blocked | Gate, longest call | Gate, all linked | Longest frame while linking |
| --- | --- | --- | --- | --- | --- |
| Discs: default, strokes, natural, natural + field (2 runs) | D3D11 | 18.8–20.0 s | 0.7–9.5 ms | 13.1–13.8 s | 18.4 ms |
| Earth: three maps, detail variants | D3D11 | 10.7–11.0 s | 0.4–0.7 ms | 4.1–4.6 s | 18.5 ms |
| Earth: globe only, detail | D3D11 | 3.4–3.5 s | 0.3–0.5 ms | 3.4–3.6 s | 18.3 ms |
| Homo terrain | D3D11 | 129–138 ms | 0.2–0.6 ms | 133–146 ms | 18.0 ms |
| Earth: three maps | SwiftShader (no extension) | 27–29 ms | Synchronous path | 31–48 ms | n/a |
| Homo terrain | SwiftShader (no extension) | 3.8–3.9 ms | Synchronous path | 3–4 ms | n/a |

End to end on D3D11, in a fresh browser per mode, with a 320 × 240 canvas and one
WebGL context:

- Earth, default. `createEarth` took 4.16 s, about the same as before because it
  still waits for the globe. Switching to Mercator right after took 0 ms in
  `render`. That frame was clear, `onChange` fired, and Mercator drew 77 ms later.
  A capture after `finishPrograms()` blocked for 345 ms (equal-earth was still
  linking) and drew.
- Earth, `deferCompile`. `createEarth` took 136 ms (textures and buffers). The page
  rendered 248 frames, the longest `render` call being 2 ms, until the globe drew
  at 4.1 s.
- Homo, `deferCompile`. The constructor took 130 ms, which is the context creation
  itself (the default path took 276 ms). A first draw with content 60 ms later
  waited 84 ms for the rest of the link and drew the right pixels.

These numbers come from a software-composited headless browser on one Windows
machine. Mobile GPUs and macOS (ANGLE on Metal) were not measured.

The pixel-level and lifecycle regressions are tests/unit/program-gate.spec.ts,
tests/unit/disc-async.spec.ts and tests/unit/disc-async-webgl.spec.ts (real Chrome,
`ORBCRAFT_DISC_WEBGL=1`).
