# Impact fragment visibility

`simulation/impactVisibility` (re-exported from `@dajiaohuang/orbcraft/simulation/impact-rock`) decides which part of
an impact fragment is in front of the spheres around it. A host that paints fragments on a Canvas 2D layer above a
separately rendered sphere layer (GPU planet discs, a perspective lens, a software disc) has no shared depth buffer, so
without this every fragment is painted over every planet, including rock that is behind a foreground body.

## Model

All positions are in one view space: x right, y down (screen), depth increasing away from the viewer, in the
simulation's length unit.

| Projection | Screen of a view-space point | Ray through a pixel |
| --- | --- | --- |
| `perspective` `{x, y, focal}` | `(x + focal·X/D, y + focal·Y/D)` | from the eye (origin) through the pixel |
| `orthographic` `{x, y, scale}` | `(x + scale·X, y + scale·Y)` | parallel to +depth |

For an `OrbitalCamera`, `camera.local(q)` already returns `{x, y, depth}` in this space, and a recoil zoom `f` with shake
`(dx, dy)` becomes `{x: camera.x·f + dx, y: camera.y·f + dy, focal: camera.focal·f}`. For an orbital frame drawn at
`project(q)·k + (x0, y0)`, use `{x: p.x, y: p.y, depth: -p.z}` with `{x: x0, y: y0, scale: k}`.

For every sampled pixel ray and every candidate sphere:

- The sphere occludes when the ray hits it (exact ray–sphere test, so an off-axis sphere in a wide lens is cut at its
  true elliptical limb) before it reaches the fragment.
- The fragment is itself a sphere of its collision radius. Where the ray misses it (the sprite's padding, an ember
  trail) the ray's closest approach to its centre stands in. A rock embedded in a surface is cut along the
  intersection curve, not along the limb.
- A breaking shell (`fracture` as passed to the fracture shader) occludes only where its front has not yet opened it.
  The front lead at a surface point is `FRACTURE_FRONT · progress − |n − contact|` chord radii, the shader's own
  formula. The shell counts as intact while the lead is below `open` (0.55, where the shader's opaque joint fill starts
  to clear). Behind the opening a fragment is painted at the veil's transmittance, `smoothstep` from `open` to `clear`
  (1.35, plates and dust veil gone). The hole is never filled as a whole disc: a contact facing the viewer leaves an
  intact ring at the limb and a clear centre.
- Spheres the eye is inside, spheres behind a perspective eye and spheres wholly behind the fragment never occlude.

The visible region is sampled on a grid over the fragment's screen footprint (6 px cells, at most 24 per axis, finer
when a candidate silhouette is small) and traced cell by cell. Fully visible runs of a row merge into one rectangle.
The result has up to two layers: the part in the clear at full opacity, and the part seen through an opened shell at
that veil's mean transmittance. A host clips once per layer with `traceVisibility` and paints the sprite.

```ts
import {createOcclusionScene, traceVisibility} from '@dajiaohuang/orbcraft/simulation/impact-rock'

const scene = createOcclusionScene(projection, spheres)         // once per frame
const v = scene.visibility({x, y, depth, radius}, screenRect)   // per fragment
for (const layer of v.layers) {
  ctx.save()
  ctx.globalAlpha *= layer.alpha
  if (layer.polygons) {ctx.beginPath(); traceVisibility(ctx, layer as {polygons: number[][]}); ctx.clip()}
  paintFragment()
  ctx.restore()
}
```

## Impact overlay particles

The impact overlay (`simulation/impact-overlay`) paints spray, solid chips, grains, embers, plumes and dust on the same
Canvas 2D layer. A host that already built a scene for its fragments passes it on, and the overlay tests its
particles against the same spheres. A host that passes nothing (a screen-only host, a flat sandbox) is unchanged
call for call.

```ts
overlay.drawAt(ctx, time, {...view, depth: {scene, local}}, reduced)   // local(q) → {x, y, depth}, as for the spheres
```

Each particle needs a view depth. It is derived from physical coordinates, never from paint order:

1. **Contact plane.** `scene.surfaces(contact)` finds the parents, the spheres whose surface passes within 6 % of a
   radius of the contact point. The contact axis runs through their centres, or along the one parent's normal. Ejecta
   is squeezed out along the plane through the contact perpendicular to that axis, which touches both bodies and lies
   outside them. A particle painted at a pixel is placed where that pixel's ray meets the plane. Ejecta beside a contact
   that faces the viewer stays in front of its own parents, including spray thrown toward the camera. Ejecta of a
   contact behind a limb or on the far side of a body stays behind it. Seen edge on, the ray intersection is ill
   conditioned. The depth then blends to the contact's (smoothstep over |n·ray| < 0.3), and the offset from the
   contact is capped at three times the particle's lateral distance.
2. **Relative velocity**, when no parent is in the scene (the bodies are off screen, not drawn, or already apart from
   the drifting contact). The overlay's layout puts a particle at launch angle `a` and distance `d` contact units
   `cos a · d` along the relative velocity u. Its depth is `contact depth + cos a · d · P / k · û_depth`, using the drawn
   pixels per contact unit `P` (after the range cap) and pixels per view unit `k` at the contact, so depth and screen
   position agree.

The particle then lies on its own pixel ray at that depth. Every query reuses the frame's prepared spheres, including
the openings of breaking shells. No query builds a scene per particle, reads pixels back or allocates a canvas.

| Layer | Test | Result |
| --- | --- | --- |
| Spray streaks, chip wakes | `scene.segment`: both ends, bisected 5 times when they disagree | cut at the limb to 1/32 of the streak, dropped when hidden, faded by an opening's veil |
| Grains, embers | `scene.point`, hard (about 1 px antialiasing) | hidden or faded |
| Chips and blocks (≥ 2.4 px) | `scene.visibility` with `embedded: true` over the block | clipped like a host fragment; only blocks on a limb or opening edge evaluate a grid |
| Plume puffs, dust puffs, shock-sheet lumps | `scene.point` with `soft` = puff radius | faded by the covered share: half on a limb, never cut, the rest of the column untouched |
| Flash, contact face, jet glows, gas ribbons, star loops | none | never depth tested: the contact lies on both surfaces and its light scatters past the limb |

`point` and `segment` place a target found inside a sphere on the nearer of its two surfaces. It counts as in front
until the chord midpoint and behind past it, which is what a radial push to the surface gives. The contact plane
already keeps ejecta outside its parents, so this mostly matters for the velocity fallback and for unrelated
spheres.

## Cost

Per frame: one silhouette box per sphere (exact tangent-plane bounds), then one box and depth test per fragment and
sphere. Only fragments whose footprint straddles a limb or an opening edge evaluate a grid. Nothing reads pixels back
and nothing allocates a canvas. The unit test logs 256 fragments against 12 spheres at about 1.3 ms of JavaScript
(4.2 thousand rays) against 270 ms for a per-pixel reference (5.4 million rays). In Doomsday's opening encounter,
with five fragments 40 to 100 px in radius in the close, surface and chase lenses and the orthographic space view,
occlusion costs 0.08 to 0.5 ms of JavaScript per frame (median 0.17 ms) (RTX 5070 Ti through ANGLE D3D11). The evidence is in that
repository under `.local/impact-visibility`.

Overlay particles cost one point sample each (two plus bisection for a streak crossing a limb) against the few spheres
whose silhouette box contains them. In the unit test, 6 overlapping impacts against 3 spheres take about 2,400
samples per frame. In Doomsday's opening Earth–Mars contact (close and surface lenses, 60 ms to 3 s after the split,
same GPU), the overlay makes 0 to 370 samples per frame at 0.02 to 0.23 ms of JavaScript, counting the evidence
wrapper's timers. The evidence is under `.local/particle-depth` in that repository.

## Limits

- Individual cracks, tilted plates and joint dust are not resolved. The opening is a smooth contour at a fixed front
  lead, so a fragment behind a half-broken shell is cut by a smooth curve and faded uniformly within its veiled part.
- The fragment is a sphere of its collision radius. A strongly elongated rock sprite partly inside a surface may be cut
  a few pixels off its silhouette.
- Rings, atmospheres beyond the disc and emissive halos have no depth here and are not occluders or occludees.
- Overlay particles get their depth from a model, not a simulation: the contact plane, or the overlay's layout along
  the relative velocity. Real ejecta rises out of the plane in a cone, and a jet climbing toward the viewer out of a
  far-side contact is placed in the plane and may be hidden a little early. Edge-on contacts take the contact depth,
  so ejecta painted over a parent near its limb sits near the chord midpoint and can go either way. Soft volumes are
  faded by the share covered at the puff's centre ray, an approximation of a covered area. The flash and contact face
  are never occluded, even when the contact lies behind a limb.
- The clip has the context's antialiasing. Grid edges are linear interpolations of smooth fields, accurate to about
  `cell²/(8R)` pixels on a limb of screen radius `R`. A sphere smaller than about a third of a cell can be missed by a
  very large fragment's footprint.
