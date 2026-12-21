# Matter sources for BSSN-W

## Flat expanding universe

Use `createSpacetimeEvolution({grid:{nx:8,halfExtent:8}, initialData:{kind:'flat-flrw',dust:1e-4,radiation:2e-5}})` for a homogeneous, spatially flat expanding universe with no cosmological constant. The inputs are initial proper energy densities at a = 1 in geometric units. Periodicity, unit lapse and zero shift are required. The trace K starts at −√(24πρ). The value zero in the ADM mass field is a placeholder because a periodic universe has no asymptotically flat end.

At every RK stage the code uses W = 1/a to obtain ρ = ρₘW³ + ρᵣW⁴ and covariant pressure components Sᵢⱼ = δᵢⱼρᵣW²/3. This is an exact homogeneous conservation law, not a model for perturbations or velocity gradients. The scale factor itself is evolved by BSSN. The [Friedmann and continuity equations](https://www.damtp.cam.ac.uk/user/tong/cosmo/cosmohtml/S1.html) give independent pure-dust and pure-radiation checks in `rtk proxy bun test relativity-flrw`.

## General prescribed stress-energy

Pass `matterSource` to `createSpacetimeEvolution` to supply Eulerian stress-energy projections. The callback receives the Cartesian cell centre, grid index, stage time and stage fields. Return `undefined` in vacuum cells. Keep the callback side-effect-free and treat `fields` as a read-only view valid during the callback. The solver samples the source at all four Runge–Kutta stages and at the snapshot time when computing diagnostics.

Use geometric units with `G = c = 1` and components in the BSSN Cartesian chart. The three projections are the undensitized energy `E = nμ nν Tμν`, covariant momentum `S_i = -nμ Tμi` and covariant spatial stress `S_ij = T_ij`, where `n` is the unit normal to the time slice. Pack momentum as `[x, y, z]` and stress as `[xx, xy, xz, yy, yz, zz]`. With `S = γ^ij S_ij`, matter adds `4πα(E + S)` to the trace curvature equation, `-8παW²(S_ij)^TF` to conformal trace-free curvature, and `-16πα γ̃^ij S_j` to the conformal connection equation. The Hamiltonian and momentum residuals subtract `16πE` and `8πS_i`, respectively.

`projectKerrFluidRadiationMatter` accepts an ideal-GRMHD primitive and EOS, Eulerian orthonormal M1 radiation moments, or both. It uses the supplied physical metric to express fluid stress and the radiation Cholesky-triad flux and pressure in the coordinate basis. Use `sampleSpacetimeMatterMetric(point)` to project on the current stage metric. A Kerr metric sampler is also suitable for pointwise projection when the data and target slice use the same metric and chart. Spherical or other coordinates require a consistent Jacobian transformation before use in the Cartesian BSSN source.

The callback prescribes stress-energy. A self-consistent evolution also requires matter transport that enforces stress-energy conservation on the evolving geometry and initial data that solve the sourced constraints. Existing initial-data generators produce their original fields, so adding nonzero matter generally introduces an initial constraint residual. Sommerfeld boundary layers retain their radiative update, and diagnostic norms follow the existing boundary and puncture masks. Use positive finite lapse and conformal factor where projecting fluid or radiation. The geometric CFL bound controls the existing spatial discretization. Strong or rapidly varying sources can require a smaller step.
