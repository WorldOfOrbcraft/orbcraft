# Surface response on planet discs

Give each body a [force grid](planet-forces.md) with the same rotation, radius and terrain as its displayed surface. Use metre elevations from the measured DEM or the [seeded bed](disc-bed.md) for generated ocean worlds. Apply a sea-level offset once. Keep the source raster unchanged.

```ts
import {createAdvectedForces} from '@dajiaohuang/orbcraft/simulation/forces'
import type {PlanetDisc} from '@dajiaohuang/orbcraft/gpu/planet-discs'

const forces = createAdvectedForces({width: 256, height: 128, radiusM: 6_371_008.8,
  material: 'ocean', elevation: heights})
const field: PlanetDisc['field'] = {forces, mode: 'ocean', seconds: 0}
forces.apply({kind: 'uplift', lon: 12, lat: 41, radiusDeg: 8, strength: 1})
forces.step(1 / 60)
renderer.render([{...disc, field}], animationSeconds)
```

Here `heights` is a north-first Float32Array with 256 × 128 cells. The host supplies an existing disc and renderer. Apply each impulse once. Advance the simulation independently of drawing, including during replay. Redrawing a fixed field at a different `field.seconds` gives the same response. The property remains for API compatibility. Keep spin and material animation fixed for that comparison.

The Canvas and WebGL renderers can also read the current `ForceFrame` from a
[worker channel](force-channel.md). Give them the frame after the receiver has applied
the whole packet. Read its planes before the next update, including the local water
datum supplied on reset. The live solver and the receiver use the same rendering code.

Use [ocean and lake initial conditions](earth-waters.md) with a matching measured Earth bed.
For the static coastline, provide [surfaceWater](disc-water-mask.md) at the colour image's
exact dimensions. Changes in wetness still come from the simulation. A fine display mask
cannot resolve waves or flooding within a coarse simulation cell.

## What the viewer sees

- Land responds to displacement and ground velocity through its normal. Excavation and heating darken exposed rock. Ice scatters at fractures and glints as it melts.
- The ocean tilts with the free-surface slope that the solver resolves. The slope is differenced only between wet cells, so a shoreline is never read as a wave. A logarithmic display maps slopes from 10⁻⁶ (about a 0.2 m tsunami across a 1.4° cell) to 0.1 onto a tilt of at most 0.45. The mapping is monotonic and continuous, so a large wave does not flatten into one uniform shade. The physical grid, probe values and computed volume stay unchanged. Open-ocean tsunamis remain faint, as they are from orbit.
- Foam scatters light diffusely at about 0.55 albedo and removes the share of the glint it covers. It follows water converging at a resolved front. Wind adds the Cox–Munk mean-square slope to the roughness of unresolved waves.
- Wet and dry transitions affect only cells where the solver reports a change, which preserves finer coastline detail elsewhere. Flood water is sediment-laden: ground shows through shallow water and disappears beyond about half a metre. Water that withdraws exposes wet mud.
- Heat emits blackbody radiance at 612, 549 and 465 nm. Radiance is a ratio to a white Lambertian surface under the Sun at 1 AU, on the scale at which a host draws reflected light as 1. Temperature is the field material's surface temperature plus heat times its heat scale. Only the excess over the displayed material's own surface radiance is added. Glow therefore starts near 800 K, stays dim in daylight and reddens first. Excavation on a lava world exposes melt at the material's heat = 1 temperature. On water worlds the liquid temperature caps at boiling. The fine surface water fraction also blocks emission from neighbouring hot rock reconstructed across a coast. Ice has no hot glow. Gas and stellar surfaces keep their relative brightening.
- Gas and stellar surfaces sample a transported texture. On solid worlds the atmosphere follows the inverse flow and the ground stays in body coordinates.
- Every coverage quantity uses a cubic B-spline reconstruction over the solver cells: heat, displacement, wet change, foam and fluid presence. Its weights are convex, so results stay within the cell values without overshoot or cell-shaped steps. Terrain and seismic slopes keep display gains of 12 and 18,000. Canvas and WebGL use the same water plane, coverage filter and temperature reference. The shared GPU entry provides `sampleCubicGrid`, `cubicGridGLSL`, `waterPlaneGLSL`, `waterTilt` and `packWaterPlane` for hosts drawing the surface through other projections. The model uses separate time scales. Its response is illustrative.

## Rendering contract

An internal WebGL2 binding keeps up to three textures per active planet. A contains terrain change (km), water displacement (m), normalized heat and ground motion in RGBA16F. B contains speed (m/s) and signed wet coverage change in RG16F. A transported field adds two channels to B for inverse east and north offsets (radians). [Surface transport](surface-transport.md) explains the sign convention, limits and decay. `packSurfaceMotion` shares this layout with the Earth viewer. On water worlds, C (`waterResponse.ts`) contains foam coverage, fluid presence and the east and north free-surface slope in thousandths, in RGBA16F. C is repacked only when the wave revision moves.

All grids use cell centres, wrap in longitude and clamp at the poles. The shader uses explicit level-zero samples. The binding checks revisions to avoid uploading unchanged planes. Its default units are 3 and 4 for A and B and 9 for C (`surfaceUnit`). Disc images and ring bands use units 5 through 8. The optional static water mask uses 10, leaving C on 9 even when both are present. Its default limits are four residents, 1,024 columns and eviction after 240 unused binds. The binding restores the active texture unit, unpack state and pixel-unpack buffer. The owner releases textures and programs on disposal.

The public rendering path is `PlanetDisc.field`. The GLSL helpers, texture layout and internal class names may change together.

For direct edits, [interactive fields](disc-async.md#keeping-the-scene-visible-during-a-link)
let preview and detail shaders read the first stroke immediately. The binding
sets the field clock to inactive with `disable(program)` before drawing an unedited
body with the same program. It leaves cached planes intact for the next edit.
The renderer returns false when a required grid cannot bind, so the host can
draw the whole scene on Canvas.

### Foam on moving water

The solver measures net convergence in each wet cell. It follows the
[spherical divergence in St-Cyr et al., equation 4](https://www.image.ucar.edu/staff/amik/manuscripts/st-cyr_MWR.pdf#page=6).
For eastward velocities `uw, ue` and northward velocities `vs, vn`, write `cS, cN` for the
cosines at the south and north faces and `c̄` for the latitude band's mean cosine.
Over a north–south cell width the equivalent velocity drop in m/s is

```
q = sin(Δφ/2) / sin(k Δλ/2)
drop = max(0, ((uw - ue) q + vs cS - vn cN) / c̄)
J = drop / sqrt(g h)
```

Here `k` is the longitude stride and `h` is the **current** water depth. We use the
ratio of chords for the diagnostic. This makes the longitude difference cancel
the change of meridian spacing for rigid rotation around any axis, even in the
widest polar cells. Only the display uses this correction. A uniform zonal current
and an uplift at rest both give zero.
The same rule works over freshly flooded land, where the initial water depth was zero.
A falling or expanding surface alone cannot make the water white.

To set the display scale, consider a simple wave advancing into water at rest of depth
`d`. The [shallow-water invariants](https://www.clawpack.org/riemann_book/html/Shallow_water.html)
give `Δu = 2 (sqrt(g h) - sqrt(g d))`. If the transition fits in one cell,
`J = 2 (1 - sqrt(d/h))`. We map the existing crest-to-depth range 0.5–0.9 to
`J ≈ 0.367–0.549`. Inside the band, use `1/(1 - J/2)² - 1` for the equivalent
crest ratio in the smooth transition. At and above the upper limit coverage is one.
This preserves the response for that reference wave across different gravities.

This is a display estimate. The [solitary-wave limit and its constraints](https://coastalengineeringmanual.tpub.com/Part-II-Chap4/Part-II-Chap40005.htm)
do not give a universal threshold for surf. A front spread across multiple cells has a
smaller estimated drop per cell. A fast converging shallow sheet can also register.
The grid cannot reproduce individual breakers. Older inputs without `waterJumpMps`
retain the crest and steepness approximation exposed by `foamCoverage`.

### Sharing the water plane

A host with its own land mask can request `packWaterPlane(data, columns, rows, forces, 'wave')`.
It receives displacement in metres in R and foam in G. The `'level'` layout instead
stores the absolute free-surface elevation in metres in R on wet cells and zero on dry ones.
The default `'coverage'` layout
used by the disc renderer stores foam and wet coverage. All three layouts store the same east and
north slopes in BA, with a scale of 1,000. Use the true slope for specular reflection and
the bounded tilt for diffuse shading. The choice of channels has no effect on the solver.

The slope uses differences of absolute free-surface elevation between wet cells. Equal levels
at different depths give no tilt. A mixed land/ocean cell can still have a single representative
water level. Run `rtk proxy bun tools/perf/water-current.ts` to compare a flat-bed uplift
and a North Sea impact, including the cost of reading the diagnostic planes. The harness
checks the other three channels against height-only packing on every sampled frame.

## Verification

Use `rtk bun test tests/unit/water-current.spec.ts tests/unit/disc-field.spec.ts tests/unit/surface-filter.spec.ts tests/unit/force-shore.spec.ts tests/unit/surface-transport.spec.ts`. Set `ORBCRAFT_DISC_WEBGL=1` for `tests/unit/disc-field-webgl.spec.ts`. The renderer tests exercise material response, seams, redraws, upload limits and cleanup. The unit tests cover shore-aware slope, slope sign, foam onset, tilt range and blackbody emission. The [solver checks](planet-forces.md) separately cover water volume and wave speed.
