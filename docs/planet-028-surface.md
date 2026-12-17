# Three planet: sea shading and surface points on screen (0.28)

Two open needs from `ochre-atlas/docs/library-needs.md` (0.26/0.27): a land-only terrain material for
`PlanetSurface`, and screen positions of surface points on a `PlanetObject`. Both live in `src/three/` and are
exported from `./three` and `./three/planet` (no new package entry).

## `shadeSea` (GPU terrain style)

`surface.setTerrainStyle({palette, hillshade, shadeSea})`. The GPU surface hillshaded only where
`elevation − seaLevel ≥ 0`, as `renderTerrain` and `shadedElevationGrid` do on the CPU. A body without a sea
had to lower its sea level below every node and register a shifted palette (`ochre-mars-floor`). Now:

```ts
planet.surface.setTerrainStyle({palette: MARS_PALETTE, hillshade: true, shadeSea: true})
planet.updateFrame(MARS, terrain, [], null, 0, exaggeration, true)   // sea level 0, unshifted palette
```

- Optional, off by default. A style call replaces the whole style, as before, so sites that never pass it draw
  the same pixels (browser check: `default` equals `shadeSea: false` pixel for pixel).
- The name is the CPU option of `shadedElevationGrid` (`shadeSea`), with the same meaning.
- One uniform; nothing new to dispose. The palette is still indexed by `elevation − seaLevel`.
- `lighting` (the sphere's Lambert term) is unchanged and independent.

## Surface points on screen

```ts
const projector = createSurfaceProjector(planet, camera, {width, height})   // once per frame, after render
const p = projector.project([lon, lat], {elevationM?, liftM?})              // or projectLocal(localVector)
if (p.visible) drawLabel(p.x, p.y)
```

`SurfaceScreenPoint`: `x`, `y` (CSS pixels, top-left origin, offset by `viewport.x/y` for sub-views), `depth`
(0 near … 1 far, whatever the convention), `local`, `world`, and the tests `inFront`, `withinDepth`, `onScreen`,
`facing` (sphere normal toward the camera), `occlusion` and `visible` (in the frustum and clear or likely clear).

What it handles:

- Planet transforms: `planet.matrixWorld` (parents, rotation, non-uniform scale). Occlusion runs in planet-local
  space, where the body is a unit sphere; side tests are affine-invariant.
- Perspective and orthographic cameras; WebGL and WebGPU depth ranges; reversed depth. The sight line starts at the
  pixel's point on the near plane (what is nearer is clipped away, as on the GPU); behind a perspective camera
  `inFront` is false and occlusion `unknown`.
- Elevation: `elevationM`, else the bilinear sample of the terrain the planet draws (0 where it has none, as the
  shader), times the current exaggeration, clamped at −0.2 radius like the vertex shader; `liftM` unexaggerated.
  `PlanetObject.surfacePosition` gives the same local position.

### What is proved and what is not

| `occlusion` | Meaning |
| --- | --- |
| `clear` | Proved: the sight line before the point never comes inside the highest radius of the drawn mesh. |
| `hidden` | Proved: from outside the relief shell, the sight line enters the ball the closed mesh encloses (lowest displacement less the tessellation's chord sag, `surfaceBounds().inner`). |
| `likely-clear` / `likely-hidden` | Decided against a surface model, not proved on the GPU. |
| `unknown` | Not decided: relief sampling off (`{relief: false}`), point outside the frustum, or behind the camera. |

- Sphere LOD (the default): the model is the mesh itself. `PlanetObject.sightBlocked` intersects the segment with
  the triangles of the displaced `SphereGeometry` under it, vertices displaced on the CPU as the shader does.
  Against a ray-cast copy of that mesh: 0 disagreements in 359 decided points (unit test).
- Quadtree LOD: chunks depend on the view, so the bilinear elevation model is sampled along the sight line and
  the last 1.5 grid cells before the point are skipped (a sight line grazing its own slope). An approximation.
- Against WebGL itself (browser test, grazing cameras over up to 136 km of exaggerated relief on a 1,000 km body, 325 points): no
  proof contradicted; pixels within 0.61 px of where WebGL lights the point; of 100 `likely-*`, 11 were clear on the
  CPU but not drawn. 7 of them are the raster: the pixel centre's ray meets a silhouette the point's own ray
  clears. The other 4 sit at grazing incidence where the surface is within the GPU's float texture filtering
  (sub-texel weights) of the sight line; this is inferred, not measured. Never a point drawn that was called hidden.
- Not handled: other objects in the scene (atmosphere, vectors, models) as occluders; the depth buffer; custom
  vertex shaders; per-pixel coverage of a label's box (the anchor only). The old unit-sphere limb test is gone from
  `ThreeCanvas`, where labels now hide behind relief and show on relief past the sphere's horizon.

`surfaceBounds()` returns `inner`, `outer`, `cellDegrees` and `meshEdgeDegrees`; `surfaceRadiusAt(direction)` the
drawn radius (mesh in sphere LOD, model in quadtree LOD); `elevationGrid`, `displaced` and `lod` are read-only.

Cost: matrices are read once per projector. `clear`/`hidden` are a few dot products; a `likely-*` point in sphere
LOD walks the cells under the sight line (half a row per step) with two triangle tests per cell; the vertex radii
are cached per terrain, exaggeration and tessellation.

## Wired in

`ThreeCanvas` labels use `createSurfaceProjector(...).projectLocal(label.position)` in place of its limb test and
its own pixel arithmetic. Browser test: with a ridge at 60–64 E and a plateau at 78–90 E, the label at 70 E
(behind the ridge, shown by the old test) is hidden and the one at 79 E (on the plateau, past the sphere's 78.5°
horizon, hidden by the old test) is shown.

## Tests

- `tests/unit/planet-028-projection.spec.ts`: pixels under planet transforms and viewport offsets, near/far/behind,
  depth conventions, orthographic limb, displacement and bounds, ridge occlusion, proofs and the sphere-LOD model
  against a ray-cast mesh, the quadtree model, flat bodies under non-uniform scale.
- `tests/unit/planet-028-material.spec.ts`: `shadeSea` defaults, reset and disposal.
- `tests/browser/planet-028.spec.ts` (fixtures `planet-028.ts`, `planet-028-canvas.tsx`): WebGL depth buffer vs the
  projector, `shadeSea` pixels, `ThreeCanvas` labels.
