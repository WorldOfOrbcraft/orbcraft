# Disc portraits

A portrait is a planet disc drawn small, centred in a square cell: a tray icon, a scene card, a row of an atlas
canvas. `planetPortraitRadius` chooses the body radius so that everything the disc paints stays inside that cell,
whatever the body is.

```ts
import {createPlanetDiscs, planetPortraitRadius, type PlanetDisc} from '@dajiaohuang/orbcraft/gpu/planet-discs'

const tile = 136                        // device pixels
const disc: PlanetDisc = {...planet, ringProfile, emissive, atmosphere}
const radius = planetPortraitRadius(disc, tile)
gpu.render([{...disc, x: tile / 2, y: tile / 2, radius}], 0)
```

The module is `src/gpu/discs/portrait.ts`. The entry `@dajiaohuang/orbcraft/gpu/planet-discs` re-exports its functions and types.

| Call | Returns |
| --- | --- |
| `planetPortraitRadius(subject, tile, options?)` | Body radius in device pixels: the largest, up to `limit` of the cell, that keeps the picture `margin` pixels inside it. |
| `planetPortrait(subject, tile, options?)` | `{radius, reach, fill, extent}`: radius, painted reach in body radii, body diameter over `tile`, painted extent over `tile`. |
| `planetPortraitReach(subject)` | How far the picture reaches from the centre, in body radii, at least 1. |

`subject` is any object with the fields that matter, so a `PlanetDisc` works: `rings`, `ringProfile`, `atmosphere`,
`emissive`. Everything else is ignored. `options.margin` (default 2 pixels) is the clear border around the picture;
`options.limit` (default 0.45) is the largest body radius as a fraction of the cell. A non-positive or non-finite
`tile`, a margin that leaves no room, a `limit` outside (0, 0.5] and a malformed `ringProfile` throw `RangeError`.

## Reach

Reach is what the two renderers actually paint, taken from the drawing code and checked against it by
`tests/unit/disc-portrait.spec.ts`:

| Body | Reach in radii | Source |
| --- | --- | --- |
| Sphere with atmosphere `a` | `1 + min(.38, 6 (.011 + .03 a))`, 1 when `a` is 0 | The software limb halo. The GPU shell is thinner, so this bounds both. `a` is 0.48 when absent. |
| Star (`emissive`) | 2 | The shader's corona factor fades to zero one radius outside the limb; the canvas gradient ends at 2 R. The atmosphere is not drawn. |
| Generated rings (`rings`) | 1.93 | `naturalRings` and the canvas ring return nothing beyond it. |
| Measured rings (`rings` with `ringProfile`) | `ringProfile.outer` | Saturn: 136 780 / 60 268 = 2.27. |

The reach of a disc is the largest of these. The radius is `min(limit · tile, (tile / 2 − margin) / reach)`.

This is the painted reach, not the scissor `createPlanetDiscs` uses, which is conservative (1.38 for an atmosphere, 2.02
for a star) and may cross into a neighbouring cell over pixels that stay fully transparent. Drawing never writes colour
there, so cells of one atlas do not mix as long as the painted reach fits.

## What the framing gives

136-pixel cells, default margin, measured in Chromium with SwiftShader (`ORBCRAFT_DISC_WEBGL=1 bun test
tests/unit/disc-portrait.spec.ts`). Alpha of the outermost pixel row, and the old framing (radius 0.422, 0.275 or 0.21
of the cell) for comparison:

| Body | Fill (body diameter / cell) | Outer row alpha, now | Outer row alpha, old framing |
| --- | ---: | ---: | ---: |
| Star, orange or white corona | 0.485 | 0 | 188–195 (the corona cut off as a square) |
| Saturn, measured rings | 0.428 | 0 | 0 (ring reached 0.956 of the cell) |
| Generated rings | 0.503 | 0 | 154 |
| Earth-like, atmosphere 0.48 | 0.842 | 0 | 0 |
| Thick atmosphere (1.0) | 0.779 | 0 | 0 |
| No atmosphere | 0.900 | 0 | 0 |

The same cells in software (`drawPlanetCanvas`) have an empty outer row too. In an atlas of eight cells, each cell is
byte-identical to the same disc drawn alone and no pixel outside a disc's cell is ever written. With the old radii
about 3000–5500 pixels per cell differed from the single-disc rendering, because the neighbours' coronas and rings
reached into it.

## Limits

- A star's body is about half the cell wide: the corona that makes it recognisable needs two radii, and its edge fades
  only at the very end, so cutting it shorter shows a visible boundary. A caller that wants a bigger body must accept a
  smaller reach, for example by fading the cell's border in its own image.
- A ringed planet is smaller still (0.43 for Saturn) because rings run edge to edge. Orbcraft cannot roll the ring
  plane in the image, so a square cell wastes its height; `PlanetDisc.lens` discs do not draw rings in software.
- A very thick atmosphere (near 1) shrinks the planet by about 8 percent, because the software halo reaches further
  than the GPU's.
- Perspective discs (`lens`) are framed by their camera, not by `radius`; `planetPortraitRadius` does not apply to them.
- The framing says nothing about the surface, light or time of the disc; it only places the disc.
- `ringProfile.outer` is trusted after `ringWidth` validates the bins; an outer radius of 50 simply gives a tiny body.
