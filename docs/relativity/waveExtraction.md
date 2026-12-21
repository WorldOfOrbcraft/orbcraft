# Finite-radius vacuum wave extraction

`extractVacuumPsi4Sphere(grid, fields, options)` takes a single BSSN-W
snapshot in geometric units with \(G=c=1\). It returns complex curvature
samples on a coordinate sphere and coefficients for every \((\ell,m)\) from
\(\ell=2\) through the requested maximum.

```ts
const sphere = extractVacuumPsi4Sphere(solver.grid, solver.snapshotFields(), {
  radius: 2,
  order: solver.order,
  ellMax: 4,
})
const psi422 = sphere.modes.find(mode => mode.ell === 2 && mode.m === 2)
```

The center defaults to the grid center. The full sphere and all interpolation
and derivative cells must lie inside the grid. Choose a sphere clear of
punctures and their unresolved neighborhoods. A sample's weight is in
coordinate solid angle. The quadrature uses Gauss–Legendre nodes in
\(\cos\theta\) and equally spaced azimuths. Increase `thetaCount` and
`phiCount` to test angular convergence.

## Curvature and convention

At each interpolation corner, the extractor reconstructs the physical spatial
metric \(\gamma_{ij}=W^{-2}\tilde\gamma_{ij}\) and extrinsic curvature
\(K_{ij}=W^{-2}\tilde A_{ij}+\gamma_{ij}K/3\). It uses the BSSN spatial Ricci
tensor and the physical connection to form the vacuum electric Weyl projection
\(E_{ij}=R_{ij}+K K_{ij}-K_i{}^kK_{kj}\) and the covariant derivative
\(D_i K_{jk}\). The Ricci calculation uses the evolved conformal connection
functions, so the BSSN connection constraint contributes to extraction accuracy.
The contraction below annihilates the spatial trace of \(E\).

At each angular node, trilinear interpolation supplies the metric and tensors.
The physical metric orthonormalizes the coordinate \(\theta\) and \(\phi\)
tangents in that order and defines the outward unit normal \(r\) to the
sphere within the slice. The dyad is
\(\bar m=(e_\theta-i e_\phi)/\sqrt{2}\). With the future slice normal \(n\)
and ingoing null leg \(k=(n-r)/\sqrt{2}\), the convention is
\(\Psi_4=-C_{k\bar m k\bar m}\). With the solver's
\(K_{ij}=-\mathcal L_n\gamma_{ij}/2\), the vacuum Gauss–Codazzi expression is

\[
\Psi_4=-\bar m^a\bar m^b
  \big[E_{ab}+r^i(D_b K_{ia}-D_i K_{ab})\big].
\]

The outgoing transverse-traceless limit gives
\(\Psi_4=\partial_t^2(h_+-i h_\times)\). Modes integrate the samples against the
complex conjugate of the existing spin \(-2\) harmonics used by NR playback.
The output is raw \(\Psi_4\) in inverse geometric length squared.

## Interpretation

This diagnostic uses a slice-dependent tetrad and coordinate radius.
Finite-radius gauge effects, near-zone curvature, boundary reflections and
constraint violations can appear in the modes. Trilinear interpolation limits
generic pointwise convergence to second order even with fourth-order spatial
derivatives. Waveform studies need multiple resolutions and extraction radii,
with separate treatment of retarded time, radius extrapolation and the
integration constants needed to recover strain. The API computes only a
single-snapshot diagnostic.
