# Bowen–York puncture initial data

Use `kind: 'bowen-york'` with one or more punctures. Each puncture has a positive bare mass and an interior Cartesian position. Optional `momentum` and `spin` vectors specify the linear and angular momentum parameters in geometric units, with `G = c = 1`. Defaults for both vectors are zero. Use a nonperiodic evolution boundary.

The data use a flat conformal metric and maximal slicing on the initial slice. For displacement `r n` from each puncture, the implementation adds the linear-momentum tensor
`3/(2 r²) [Pᵢ nⱼ + Pⱼ nᵢ − (δᵢⱼ − nᵢ nⱼ)(P·n)]` and the spin tensor
`3/r³ [(S×n)ᵢ nⱼ + (S×n)ⱼ nᵢ]`. The sum `Âᵢⱼ` satisfies the flat conformal momentum constraint away from punctures. The scalar solve uses the square of the **sum**, including cross terms. [Brandt and Brügmann (1997)](https://arxiv.org/abs/gr-qc/9703066)

Write `ψ = 1 + Σ mₐ/(2 rₐ) + u` and solve `Δu + ÂᵢⱼÂⁱʲ/(8 ψ⁷) = 0` on the cell-centred mesh. The solver uses a second-order Cartesian Laplacian, nonlinear relaxation, and ghost values that extrapolate the leading `u ∝ 1/r` falloff from the box centre. The regular source has a zero limit on the puncture. The initial BSSN fields are `W = ψ⁻²`, `Ãᵢⱼ = ψ⁻⁶ Âᵢⱼ`, `g̃ᵢⱼ = δᵢⱼ`, and `K = 0`. A puncture on a cell centre receives the limiting zero values of `W` and `Ãᵢⱼ`.

The diagnostic reports the absolute discrete residual in infinity and root-mean-square norms. The solve throws if the infinity norm exceeds `tolerance` at `maxIterations`. Defaults are `1e-9` and 5,000 sweeps. These residuals measure convergence of the regular elliptic equation. The evolution diagnostics independently measure the BSSN constraints from the sampled fields.

The ADM energy estimate adds the integrated regular Hamiltonian source divided by `2π` to the sum of bare masses. The integral covers the grid box, so the estimate depends on the box size and spacing. Individual interaction masses are internal-end ADM estimates using interpolated `u`, distinct from apparent-horizon masses. Vary box size and grid resolution independently to assess both errors. The conformally flat initial slice is a Bowen–York model and can contain spurious gravitational radiation. [Einstein Toolkit TwoPunctures documentation](https://einsteintoolkit.org/thornguide/EinsteinInitialData/TwoPunctures/documentation.html)
