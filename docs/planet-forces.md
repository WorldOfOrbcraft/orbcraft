# Interactive planetary forces

`createPlanetForces` in `src/simulation/planetForces.ts` turns gestures into physics on a whole planet. The gestures are meteorite impacts, rifts, tsunamis, storms, volcanoes, uplift, erosion, heating, cooling and quakes. The module lives in `src/simulation/planetForces/` and uses common mathematics, physical constants and optional native kernels. It has no DOM, React, Earth dataset or GPU code, so a globe, a flat map, a worker or a headless renderer can drive it.

The model is built in these files:

- `grid.ts`: the cell geometry and the reduced polar grid.
- `materials.ts`: the material archetypes, plus bulk density and gravity.
- `fluid.ts` advances the wet and dry shallow-water cells.
- `impact.ts` couples a strike to the pre-impact water column, bed, wind, heat and seismic wave.
- `seismic.ts` propagates damped surface waves. [Seismic substeps](seismic-native.md) and [shallow-water substeps](shallow-water-native.md) share a per-body `backend` option. Use `'ts'` for both reference loops, `'wasm'` to request both SIMD kernels, or the default `'auto'` for per-layer decisions based on grid size. Both fall back to TypeScript when WebAssembly SIMD is unavailable.
- `air.ts` provides storms, thermal lows and sustained wind stress. `pulse.ts` solves pressure waves on the sphere.
- `ventFootprint.ts`, `vents.ts` and `thermal.ts` integrate deposits and transport heat. See [surface sources](surface-sources.md).

**Scope.** The rendered fields follow the evolving state of the liquid, air, ground and thermal layers. Two modelling choices matter for interpretation.

- **Each process runs on its own time-lapse clock** (see [Time scales](#time-scales-and-tuning)), so a tsunami, a storm and a cooling lava flow can all be seen in one session.
- **The shapes of events are parametric.** Their sizes follow published scaling laws, but they are not computed by impact or fault mechanics.

Use the scientific solvers in `src/simulation` (ocean, tectonics, erosion, climate) for quantitative work, and label anything driven by this module as an illustration.

## Contract

```ts
const forces = createPlanetForces({width: 512, height: 256, elevation, radiusM: 6371008.8, material: 'ocean'})
forces.apply({kind: 'impact', lon: 12, lat: 41, radiusDeg: 4, strength: 1})
forces.step(dtSeconds)           // real animation seconds, per frame
forces.heightDelta / wave / water / windEast / windNorth / heat / shake   // Float32Array, width * height
```

- **Grid.** Values sit at the centres of equirectangular cells.
  - Column `x` lies at longitude `-180 + (x + .5) * 360 / width`, from west to east.
  - Row `y` lies at latitude `90 - (y + .5) * 180 / height`, from north to south.
  - A cell's index is `y * width + x`.
- **elevation.** Elevation in metres above sea level.
  - It is copied once. In the copy, non-finite values become 0 and the rest are clamped to ±15 km. The caller's array is never written.
  - Without `elevation`, an `ocean` or `magma` body is a liquid-covered planet `tuning.defaultDepthM` (4 km) deep, and a `rock` or `ice` body is a flat plain at 0 m.
  - On a `gas` or `star` body, the surface is the fluid layer itself, and `elevation` is ignored.
- For an ocean world, `oceanSeeds` supplies submerged [longitude, latitude] anchors in degrees. Initial water reaches negative cells by shared edges including the longitude seam. An empty list leaves the sea dry. Omitting the option retains the global fill below zero.
- Use `waterBasins` with an explicit ocean seed list for closed lakes. Each basin has `levelM` and `seeds`. A lake must have a submerged anchor. Connected initial water cannot have conflicting levels. After initialization only the terrain and fluxes determine where the water moves. See [measured terrain and independent water levels](earth-waters.md).
- **radiusM.** The planet radius in metres. The default is the mean Earth radius, 6 371 008.8 m. It sets distances, surface gravity and the default time-lapse.
- **material.** One of `'ocean' | 'rock' | 'ice' | 'magma' | 'gas' | 'star'`. The default is `'ocean'`, which is Earth (see [Materials](#materials)). Any other value throws a `RangeError`.
- **Stable references.** The returned arrays keep their identity through `apply`, `step`, `reset` and checkpoint restores.
  - `revision.{terrain,wave,wind,heat,shake}` increase when the matching array changes. A renderer can compare them to skip uploads.
  - The water solver publishes two optional diagnostics, both in m/s. `waterSpeedMps` is the magnitude of the mean signed velocity on opposing faces. `waterJumpMps` is the net inward velocity drop over one north–south cell width. It uses the [spherical divergence](disc-field.md#foam-on-moving-water) with the wider polar stride and vanishing pole faces. A rigid rotation can have high speed and zero drop.
  - Both planes are zero on dry cells and absent on other materials. They share the `wave` revision and are computed together on first access. Read either property again after an edit, step or restore to refresh the same arrays. The staggered velocities in the checkpoint suffice to regenerate them. See [surface response](disc-field.md) for the display mapping.
  - `groundElevationM` gives the current solid bed, including edits, and shares the terrain revision. It is absent for gas and star material.

| Field | Unit and meaning | Typical range (Earth, strength 1) | Suggested display |
| --- | --- | --- | --- |
| `heightDelta` | m, the change from the source elevation. Always 0 on `gas` and `star` | Crater −1.5 km for D = 100 km; rift −1.8 km; volcano +2.5 km | Add it to the source elevation before shading. Ground is wet where `water > 0.01` |
| `wave` | m, liquid surface minus `max(ground, waterDatumM ?? 0)` on wet cells, 0 on dry ground | Open-ocean tsunami 0.1–10; impact ring up to tens of metres | Symmetric ramp clamped at ±5 m, or `asinh(wave / 0.5)` |
| `water` | m, liquid column thickness (sea, flooded land, crater lake, lava; the weather layer on gas or star) | 0 on dry land, ocean depth at sea | Wet mask (`water > 0.01`) and inundation tint |
| `windEast`, `windNorth` | m/s, near-surface wind | Storms 40–90, acoustic component limited to 0.6 times local wave speed, thermal low ≤ 40 | [Cloud motion](surface-transport.md) and surface roughness |
| `heat` | Surface temperature excess in units of `heatScaleK` (1 = fresh melt). Negative values: a sea cooled below normal | Melt 1, warm sea anomaly 0.002–0.01 | Emissive ramp over 0.05; use `heat * heatScaleK` for kelvin |
| `shake` | Ground velocity of seismic waves ÷ 1 m/s, clipped to 0..1 | Up to 1 near a great quake or large impact; ~10⁻³ at 40° from Mw 8.5 | Perturb the terrain normal; a log ramp keeps far waves visible |

`PlanetForces` also exposes:

- `material`, `gravityMps2` (the surface gravity in use) and `heatScaleK`.
- `fluidVolume()`, the total liquid volume in m³.
- `checkpoint()`, which returns a function that restores the full state, including what is not rendered: velocities, storms, blasts, vents, pending seismic sources and the time-step limit. After a restore the following steps repeat bit for bit. Revisions are never rolled back; they are bumped instead.

`apply(event)` returns `false` and changes nothing in two cases:

- an unknown `kind`;
- a non-finite `lon`, `lat`, `radiusDeg`, `strength`, `bearingDeg` or `spin`.

Otherwise it returns `true`. Inputs are normalised:

- Longitude wraps, and latitude is clamped to ±90.
- `radiusDeg` is clamped to between 0.75 cell and 90°.
- `strength` is clamped to 0..4.

The other methods:

- `step(seconds)` ignores non-positive and non-finite input. It integrates at most `maxFrameSeconds` (0.25 s), so a long frame plays back in slow motion instead of jumping.
- `reset()` returns every field to rest.
- `sample(lon, lat)` returns bilinear values, plus `elevationM`, `ocean` and `water`. It returns `null` for non-finite input.
- `storms()` lists the active storms.
- `active` tracks physical evolution. `changing` checks for visible motion using the thresholds `displayWaveM`, `displayHeat` and `displayShakeMs`. `motion()` reports component signals. A display can suspend integration below those thresholds while retaining the field for the next gesture. [Rest and stability](force-rest.md) explains the distinction.
- [Worker transport](force-channel.md) publishes a read-only `ForceFrame` for rendering and probes. The solver remains on the calculating thread.

## Materials

`materialModel(material)` returns the full parameter set, and `PLANET_MATERIALS` lists the materials. Every value carries its source in a comment in `materials.ts`.

| material | Archetype | Liquid | Crust, strength → max relief at Earth g | Seismic speed, Q | Air | Storms |
| --- | --- | --- | --- | --- | --- | --- |
| `ocean` | Earth | Seawater below sea level, 1025 kg/m³ | Granite-basalt 2700 kg/m³, 250 MPa → 9.4 km | 3.5 km/s, 150 | 1.225 kg/m³ | Tropical: fed by warm water, killed by land and cold sea |
| `rock` | Mars-like dry body | none | 2900 kg/m³, 250 MPa | 3.5 km/s, 150 | 0.02 kg/m³ (Mars) | Dry: they spin down |
| `ice` | Ganymede, Europa | none | Ice 920 kg/m³, 3 MPa → ~1.5 km at 1.43 m/s² | 1.7 km/s, 300 | none | none |
| `magma` | Lava world | Lava 2700 kg/m³ in the lowlands | 2900 kg/m³, 100 MPa | 3.0 km/s, 50 | none | none |
| `gas` | Jupiter | Global weather layer, equivalent depth 8 km (ring speed 455 m/s, as in the Shoemaker-Levy 9 scars) | none | none | H₂ | Persistent vortices in zonal jets |
| `star` | The Sun | Global plasma layer, equivalent depth 3.3×10³ km (~30 km/s ripples) | none | none | Photospheric gas | Persistent |

**Gravity.** The surface gravity is g = (4/3)πGρR, taking the density ρ from `bulkDensity(material, radiusM)`.

- Rocky bodies compress with size: ρ = 3300 + 2214·(R/R⊕)^1.5. For them, g is scaled so that the Earth radius gives exactly 9.81 m/s².
- At the true radius, this gives Moon 1.75 (true value 1.62), Mars 3.94 (3.72), Ganymede (ice) 1.43 (1.43), Jupiter (gas) 25.9 (GM/R² is 25.9) and the Sun 274 (274).
- Pass `tuning.gravity` when the real value is known. A game that supplies real elevation and gravity should pass both.

## Events

`radiusDeg` is the great-circle radius of the footprint. For line events it is the half-length of the line. `bearingDeg` is measured clockwise from north.

### impact

The crater diameter is D = 2·R·r·strength^(1/3.4). Its shape follows the crater morphometry of Pike (1977):

- **Simple craters** have depth 0.2 D and rim height 0.036 D.
- **Complex craters** form above the transition diameter D_t, which scales with 9.81/g (3.2 km on Earth, 2.5 km on Ganymede). They have depth 0.2 D_t (D/D_t)^0.3, rim height 0.036 D_t (D/D_t)^0.4, a flat floor and a central peak.
- **Weak gravity gives deeper craters**: D = 100 km digs about 1.6 km on Earth and 5.9 km at the Moon's radius. Ice holds less than half the relief of rock at the same g.
- **Depth is limited by strength**: depth ≤ σ/(ρg) and rim height ≤ σ/(2ρg). All relief is clamped to the source range ± σ/(ρg).
- **Ejecta** thin as (r/R)^−3 (McGetchin et al. 1973). The ejecta blanket is scaled so that the rock dug out equals the rock thrown out on this grid, to a volume balance below 1e-5.
- **Over water**, read the centre depth before displacing any water. The bed receives the fraction `1 − smoothstep(depth / (0.25 D))` of dry excavation. A 30 km event in 3,750 m gives half the dry result. A depth of 7,500 m or more shields the floor in this approximation.
  - The cavity has radius 0.8 times the crater radius. Inside it, removal tapers as `(1 − u²)²`, where `u` is distance divided by the cavity radius. The maximum local displacement is the lesser of water depth and a quarter of the crater diameter.
  - Water moves into an annulus around 1.5 cavity radii, weighted by spherical area and receiving depth. A local four-connected flood fill across the longitude seam restricts the impulse to the same wet basin. The smaller of displaced and receiving volumes determines the actual exchange. An isolated cell keeps its column. Subsequent run-up can flood dry land through the shallow-water solver.
  - The cavity profile and receiver limit are modelling choices. This scheme conserves water volume and omits airborne spray and vapour mass loss. See `tests/unit/planet-splash.spec.ts`.
- **Side effects**: melt heat, a [spherical pressure transient](surface-sources.md#pressure-on-a-sphere) and seismic sources. The seismic ring radiates 10⁻⁴ of the impactor's kinetic energy, inverted from the crater with the scaling of Collins et al. (2005) ([seismic sources](sim-realism-0280.md#1-seismic-sources-did-not-scale-with-the-event)).
- **On gas and star bodies** an impact opens a cavity in the fluid layer and leaves a hot plume. No terrain is formed, so there is never a permanent crater.

### rift

- A graben up to 1.8 km·strength deep (≤ 0.5 σ/(ρg)) along a great-circle segment.
- The half-width is max(0.08·half-length, 1.3 cells), and the shoulders rise to a quarter of the depth.
- Heat and seismic sources lie along the axis. The opening ruptures a normal fault with slip 3×10⁻⁵ L, and its radiated energy is M₀/(2×10⁴).
- A trough cut below sea level floods through the wet/dry front. Water reaches it only by flowing in, so a rift across a continent fills from the coast and then carries waves between the two oceans.

### tsunami

- **Without a bearing:** a zero-volume Ricker displacement (crest and trough), 10 m·strength high and 0.5 r wide, but never narrower than 3 cells. Narrower sources would run slow through grid dispersion.
- **With a bearing:** an N-wave front of length 2r. It is given the velocity of a one-way wave, u = η·√(g/h), so the crest ahead is more than 4× the disturbance left behind.
- Both forms only move existing water: no water is added, and dry cells are untouched.
- On a gas or star body the amplitude is 0.25 % of the equivalent depth.

### storm

- A Holland (1980) vortex: v = v_m √((R_m/r)^B e^(1−(R_m/r)^B)), with B = 1.5 and 20° inflow.
- The initial peak wind is 45·strength m/s, at most 95.
- The pressure deficit Δp = ρ e v_m² / B forces the sea through the inverse barometer. Wind stress τ = ρ_air C_d |U| U pushes the water. The resulting surge comes from the dynamics and is not prescribed.
- Stirring within 0.6 r of an existing storm feeds and drags that storm instead of stacking a second vortex. A bearing gives an 8 m/s push.
- `apply` returns `true` but adds no storm on airless bodies (`ice`, `magma`).

### volcano

- A cone up to 2.5 km·strength high (≤ 0.6 σ/(ρg)), with a summit crater and a hot summit.
- A declining supply over eight animation seconds adds up to 15% of the initial height scale along the axis. The [footprint integral](surface-sources.md#a-vent-between-cell-centres) accounts for the fraction of a hot deposit in each cell.
- A cone in the sea displaces the water around it and can grow into an island.

### uplift

- A Gaussian dome up to 1.2 km·strength (≤ 0.8 σ/(ρg)).
- With a bearing it becomes a ridge 0.3 r wide.

### erode

- Hillslope diffusion inside the footprint, in flux form: material moves downhill and the total rock volume is unchanged.
- The number of passes scales with r (2–16).

### cool

- On land, the heat anomaly is relaxed toward normal.
- Over water, the sea can be cooled up to 10 K below normal (upwelling, cold rain). This lowers the potential intensity of storms (see below).
- Cooling never creates heat.

### heat

- Adds up to 0.8·strength·heatScaleK.
- Water is capped at boiling, 373 K.

### quake

- A thrust fault whose slip is D = 3×10⁻⁵ L, where L is the rupture length (= 2 r).
- The hanging wall rises by up to 0.4 D and the footwall subsides by up to 0.2 D, across a deformation width of min(0.25 half-length, 250 km).
- The water column moves with its bed. Seafloor uplift therefore lifts the sea by the same amount, and that bump becomes the tsunami.
- The rupture starts at the back end and runs toward the bearing at 0.9 of the wave speed. This gives directivity: the ground shakes harder ahead of the rupture.
- The shaking radiates M₀/(2×10⁴), where M₀ = μ L W D and W = min(L/2, 193 km) for a 15° megathrust. A 500 km rupture is Mw 9.1.
- On gas and star bodies a quake is a zero-volume dipole in the fluid layer.

Additional kinds are welcome. Keep `PlanetForceEvent` unchanged and handle the new kind in `apply`.

## Coupling between fields

- **Terrain and liquid.** The bed is source elevation + `heightDelta`. The liquid column rides on the bed (coupling 1), so any terrain change conserves the liquid volume exactly. Wave speed comes from the current depth.
  - Craters deepen the sea, and rims and new islands reflect waves.
  - After initialisation, newly excavated low ground fills through flow from neighbouring water. On a supplied bed the default initial water fills every negative elevation, including isolated depressions. A negative elevation alone cannot identify an ocean.
- **Air and water.** Storm pressure and wind stress drive the shallow-water momentum. A storm raises the sea under it by about the inverse-barometer height (0.05–2 m) and leaves a wake.
- **Heat and air.** A warm surface makes a thermal low, which draws in boundary-layer air. Drag and Coriolis turn it cyclonically with latitude, and the speed is capped at `thermalWindMs`.
  - Storms over water relax toward the potential intensity: 70 m/s over warm tropical water, fading to 0 by 45° latitude, plus 3 m/s per K of warming.
  - The sea surface temperature anomaly is `heat·heatScaleK`. A sea cooled by 3 K starves a storm.
  - Anticyclones and storms within 5° of the equator are not fed.
- **Acoustic transients.** The spherical pressure solution vanishes at the source and its antipode. Thermal and pressure winds move the cloud field. Only sustained storm winds contribute ocean stress. A distant storm cannot switch on coupling between a strike and the sea.
- **Liquid and heat.** Currents carry heat on liquid cells (donor cell, conservative). On gas and star bodies, the wind carries it.

## Numerical method and stability

### Liquid layer (`fluid.ts`)

- **Equations.** The nonlinear shallow-water equations in flux form, on a C-grid with depth h at cells and velocities at faces. Momentum advection is not included.
- **Momentum terms:**
  - surface-height gradient;
  - air-pressure gradient and wind stress;
  - Coriolis coupling in mass-weighted pairs with the rotation evaluated at each corner,
  - quadratic bed drag at the actual face depth, solved by backward Euler,
  - linear damping of 1 day (`waveDampingS`), standing in for unresolved losses.
- **Volume.** Volume is exact: every face flux leaves one cell and enters the other. A positivity limiter scales the outflow of a cell that would drain below 0. Measured drift is ~1e-16 relative.
- **Wet/dry.** A face carries flow only when the higher of its two surfaces is above the face crest. The crest is the highest bed the face spans. The upwind depth is measured above that crest.
  - Land above the water is therefore an exact wall. A submerged ridge passes a reduced wave. A 1 m coastal plain floods and a 500 m plateau stays dry.
- **Reduced polar grid.** East-west faces join cells k columns apart, where k·Δx_east ≥ Δy/2, so the time step does not shrink toward the poles. North-south faces are weighted by the cosine of their latitude, and no flux crosses the pole.
  - The face crest spans all k columns, so a polar face cannot jump over a thin ridge.
  - A conservative smoothing between wet cells along each reduced row runs after each substep, scaled by `dt / dtMax`. It removes the column checkerboard that strided faces cannot see.
- **Time step.** The CFL limit is 0.7·Δx_min / (√(g·h_max) + |u|_max), with at most 64 substeps per frame. A 0.25 s frame at 16×8 stays stable.

### Seismic waves (`seismic.ts`)

- The equation is w_tt + 2γw_t = c²∇²w, with γ = π·0.01 Hz / Q.
- c is the material's Rayleigh speed: rock 3.5 km/s, ice 1.7 km/s.
- `shake` is |w_t| ÷ 1 m/s. The field resets to exactly 0 once every point is below 10⁻⁴ m/s.
- Source strength comes from the event's radiated energy. Each source spreads over at least half the 100 s wavelength and is capped at the elastic limit σ/(ρc). The uniform degree-0 part, which has no restoring force, is removed after each injection. See [seismic sources](sim-realism-0280.md#1-seismic-sources-did-not-scale-with-the-event).

### Heat

- **Solid surfaces** lose εσ(T⁴ − T₀⁴) by radiation plus 15 W/m²K by convection.
- **Water** exchanges heat with the air at 40 W/m²K times `exp(clamp(0.06 ΔT, 0, 8))`, with a boiling cap of 373.15 K. The mixed depth is the smaller of the actual depth and 50 m for water or 10 m for lava. The donor-cell transport uses the depth common to the two columns and their respective spherical areas. [Heat budget](surface-sources.md#heat-budget) describes the limits.
- Cooling is implicit per cell, so it never overshoots below normal.
- Molten ground (θ > 0.8) relaxes by volume-conserving diffusion.

### Footprints

- Each event visits only the cells of a spherical cap. Caps that contain a pole cover whole rows.
- Distances are great-circle angles computed with atan2 from unit vectors. Events therefore behave the same across the antimeridian and near the poles.

## Time scales and tuning

`PLANET_FORCE_TUNING` holds every constant, and `tuning: {...}` overrides any of them. Each process runs on its own clock, which is the one deliberate departure from a single physical time. With a single clock, a tsunami would cross the globe before a storm had moved a cell, and lava would stay hot for the length of the session.

| Constant | Default | Meaning |
| --- | --- | --- |
| `waveTimeScale` | 5000·(R/R⊕)·198/√(g·H_ref) | Model seconds of liquid time per animation second. A front over the reference depth moves about 8.9°/s on any body or size. H_ref is `defaultDepthM` (4 km), or the equivalent depth on a gas or star body |
| `airTimeScale` | 30 000·R/R⊕ | Storm steering and acoustic propagation. A 310 m/s pressure wave on Earth travels about 84° per animation second |
| `heatTimeScale` | 10 000 | Cooling and heat transport. Lava cools over seconds; a warm-sea anomaly persists for weeks of model time, which is minutes on screen |
| `shakeDegPerS` | 28 | Seismic clock, given as the speed it gives a 3.5 km/s wave. Other materials keep their real speed ratio (ice is 0.49× as fast) |
| `maxFrameSeconds` | 0.25 | Longest interval one `step` integrates |
| `gravity` | from material and radius | Surface gravity, m/s² |
| `rotationRadPerS` | 7.2921e-5 (Earth) | Coriolis rotation |
| `bottomDrag` | 0.0025 | Quadratic bed drag |
| `waveDampingS` | 86 400 | Linear velocity e-fold for unresolved losses (open-ocean tsunami energy decays over about a day) |
| `thermalWindMs` | 40 | Cap on thermal-low wind speed |
| `stormLandS`, `stormOceanS` | 1.3, 3 | Storm decay over land; relaxation toward the potential intensity over water (animation seconds) |
| `defaultDepthM` | 4000 | Liquid depth without `elevation` |

The following keys are kept for compatibility and **no longer used**:

- `shelfDampingS`: replaced by bed drag.
- `seafloorCoupling` and `seafloorCouplingCapM`: the coupling is now 1.
- `heatLandS` and `heatOceanS`: replaced by the energy budget.
- `gustS`: blasts are now pressure pulses.
- `shakeLifeS`: waves decay by Q.

## Limits

- **No momentum advection and no breaking.** The flux uses the full depth and the wet/dry front moves, but there is no bore or breaking physics. Run-up heights on steep shores are indicative only.
- **`wave` is measured from `max(ground, sea level)`.** A crater lake partly filled below sea level reports a large negative `wave`, its depth below the sea surface. Use `water` to tell wet from dry.
- **No long-term relaxation.** Viscous or isostatic relaxation of craters and domes is not modelled, so relief stays where an event put it.
- **Storms are parametric vortices** with physically based intensity, decay and steering. They are not resolved atmospheric dynamics.
- **Ocean heat persists.** A warm-sea anomaly takes weeks of model time to fade. At the default clock, a sea heated by a gesture stays warm for thousands of animation seconds.
- **Event shapes are scaling laws.** They are not results of impact or fault mechanics. Strengths near 4 produce extreme, clamped values.
- **Fronts converge from the fast side.** At low resolution the smallest source is 3 cells wide, so a leading crest starts farther out and arrives early. The crest after 3 s lies at 26.7° + 0.707·w, where w is the source half-width. The speed itself converges to √(gh): within 15 % at 64 columns and within 5 % at 256.

## Tests and timing

`rtk proxy bun test tests/unit/planet-forces.spec.ts tests/unit/planet-forces-physics.spec.ts` runs 28 tests.

`planet-forces.spec.ts` (13 tests) covers:

- Stable references and an unmodified source.
- A crater with its rim and heat.
- Gault–Sonett ocean impacts.
- A tsunami's leading crest at 15, 30 and 60 fps.
- An event at the antimeridian equals one at 0° rolled by half a turn.
- Repeated polar events (motion decays, volume to 1e-9).
- A 300-event random session coming to rest.
- Rejection of non-finite input.
- A rift that lets a tsunami cross a continent.
- Storm rotation in each hemisphere, drift, stirring and decay over land.
- A storm fed by warm water and starved by cooling.
- The vent, ridge, erosion and slip-scaled quake dipole.
- Revisions and sampling.

`planet-forces-physics.spec.ts` (15 tests) covers:

- Gravity per material.
- Exact volume across many events.
- √(gh) speed: a quarter of the depth gives a crest ratio of 1.8–2.2, and g/4 gives the same speed as h/4.
- Convergence at 64, 128 and 256 columns.
- Walls, submerged ridges, coastal floods and dry plateaus.
- Gas and star bodies without terrain, with ring speed √(gH).
- Airless and dry bodies.
- Crater depth against gravity and material, with rock volume balance.
- Seismic speed per material, frame-rate independence, directivity and decay.
- A heat budget that never increases, the boiling cap and T⁴ cooling.
- The thermal low.
- Storm surge.
- One-way pushed fronts.
- Pole crossing.
- Stability on coarse 16×8 and 32×16 grids with 0.25 s frames.

`rtk proxy bun tools/perf/planet-forces.ts [--size WxH] [--frames N] [--material m]` measures `step(1/30)` on a synthetic planet with continents. It also checks the front speed against √(gh) and the volume drift.

These historical baseline figures predate the stability and thermal changes. They come from one Windows / Bun 1.4.4 process running TypeScript on the main thread. For the current paths see [shallow water](shallow-water-native.md) and [the worker comparison](force-channel.md). Medians vary by about ±30 % between runs on a loaded machine.

| Grid, material | Quiet | Typical (impact, tsunami, storm, volcano) | Crowded (30 events, 7 storms) |
| --- | ---: | ---: | ---: |
| 256 × 128 ocean | idle | 6.6 ms (≈150 steps/s) | 7.2 ms |
| 512 × 256 ocean | 0.02 ms | 17–18 ms median, p95 30–37 (≈55 steps/s) | 25–26 ms (≈38 steps/s) |
| 512 × 256 rock / ice / gas / star | — | 10.8 / 4.1 / 12.9 / 10.8 ms | 26 / 4.6 / 20 / 16 ms |
| 1024 × 512 ocean | 0.1 ms | 216 ms | 456 ms |

- **Per-event cost.** At 512 × 256, `apply` takes 0.2–1.2 ms per event; at 1024 × 512 it takes 1–5 ms.
- **Front check.** The front moves at 8.90°/s against 8.91 analytic at 512 columns, and 9.01 at 256. Volume drift is below 1e-15.
- **Scaling.** A 2× finer grid costs about 8× per step: 4× the cells and half the time step.
- **Where the time goes.** The liquid layer takes about half the time. Grids from 512 × 256 up belong in a worker. A game that needs 60 fps on the main thread should use 256 × 128 for the force fields and draw them over a finer terrain.

The old linear model cost 3.3 ms per typical step at 512 × 256. It had no volume conservation, no inundation, and its craters, quake rings and heat were fixed patterns.
