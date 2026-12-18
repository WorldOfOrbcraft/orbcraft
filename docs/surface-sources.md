# Surface sources and thermal transport

The [planet solver](planet-forces.md) supplies a pressure transient from an impact and a sustained deposit from an eruption.
Each leaves a field that can be sampled in a worker, on the GPU or in a Canvas view. Gesture strength, the initial
footprints, time compression and absorption are modelling choices. These controls do not estimate a blast yield or
reconstruct a specific eruption.

## Pressure on a sphere

For pressure divided by ambient density and wave speed, the linear acoustic equations on a sphere are

```text
P_t = −c div v
v_t = −c grad P
```

An initially stationary, circular pressure anomaly uses the spherical heat kernel. Its coefficients at degree
`l` are proportional to `(2l+1) exp(−l(l+1) w² / 4)`, normalised to a unit central pressure. Width `w` in radians
is at least two latitude cells and at least 1.5°. Truncation is at `ceil(8/w)`. Each mode oscillates at
`c sqrt(l(l+1)) / radiusM`. The gradient of the Legendre polynomial gives the wind component along the local tangent.
It vanishes at both the source and its antipode, even when one lies on the date line. No inverse distance
appears at either focus.

The Earth-like preset uses 310 m/s for the propagation speed. The atmospheric Lamb wave observed after the 2022
Tonga eruption provides [a scale comparison](https://www.nature.com/articles/s41586-022-05012-5). The assumed initial
pressure scale is `c × min(0.6, strength/2)` in velocity units. The amplitude halves per circuit. At most 12 sources
remain active, with the oldest retired first. A source retires when its amplitude falls below 0.1 m/s.
Their summed velocity is limited to 0.6 c before adding it to the ambient wind. That limit applies to this linear
component alone. It is a numerical choice for an illustrative model.

`air.ts` computes the wind stress and pressure deficit from sustained storms before adding the thermal and acoustic
components. A transient affects cloud transport. It does not divert a storm or get applied to the ocean just because a
storm is active elsewhere. The strike itself displaces water in `impact.ts`. The current model has no separate
air-pressure forcing of long ocean waves from this transient.

[Performance and numerical comparisons](pulse-perf.md) cover the cached TypeScript implementation. Source checkpoints
keep position, width, phase and scale. The same live source can keep its tables on restore. Retired sources release
them, and a later undo can rebuild the same values from the six stored numbers.

## A vent between cell centres

`ventFootprint.ts` integrates the initial cone, heat and the footprint of the later deposit over each affected cell.
Narrow vents use subcells weighted by spherical band area. Broad cones use the cell centre. Later deposits are
weighted by how much of the arriving material is hot. Sampling the product of thickness and hot fraction together
keeps the local energy input consistent when the vent lies across a cell boundary.

`vents.ts` integrates a linearly declining supply over eight animation seconds, including any final partial step.
The total additional thickness on the axis is 15% of the initial height scale before clipping. Only the retained
deposit feeds heat. A rising cone carries the water above it, and liquid water limits the local surface temperature
to 373.15 K. This simplified quench assumes atmospheric pressure. The model has no phase mass budget for steam.

## Heat budget

`thermal.ts` moves a signed temperature excess with an upwind face flux. Liquid moves over the common mixed depth
of the two adjacent cells, capped at 50 m for water or 10 m for lava. Each recipient uses its own layer capacity and
spherical area. A shallow film therefore stores less energy per kelvin than a deep ocean. Material exchange,
radiative losses, atmospheric convection and sea cooling use an implicit step after transport.

The advection pass subdivides a step up to 16 times. When the limit binds, the donor may lose at most a quarter
through one face per substep. This preserves the paired transfer while slowing extreme flows. The exchange pass
clips temperatures at the material limits and retires anomalies below 0.0001 in heat units. The conservation
tests isolate advection from those sources and sinks. See [thermal transport](thermal-perf.md)
for the sparse and dense paths, the byte comparison and timing results.

```sh
rtk bun test tests/unit/planet-pulse.spec.ts tests/unit/pulse-perf.spec.ts
rtk bun test tests/unit/planet-thermal.spec.ts tests/unit/planet-vents.spec.ts
```
