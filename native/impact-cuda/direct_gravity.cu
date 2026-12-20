// Direct-sum softened gravity, FP64. Same law as `directGravity` in src/physics/impact/treeGravity.ts:
//   s = |xi - xj|^2 + eps^2,  a_i = -sum_j G m_j (xi - xj) s^-3/2,  phi_i = -sum_{j != i} G m_j s^-1/2.
// The reference visits each pair once and updates both bodies; here every thread owns one body i and visits all j, so the
// sums are the same terms in another order (rounding differs, the value does not).
//
// Layout: bodies are padded to a multiple of BS with gm = 0 (a zero-mass body adds exactly 0 to a and phi).
// Pass 1: grid (ceil(n/BS), splits). Block (bx, by) sums its bodies' interactions with the j-range of slice `by`, staging
//         tiles of j in shared memory. Pass 2 adds the slices in fixed order, so results are deterministic.
// `EXACT` selects 1/sqrt then a division (as the reference); otherwise rsqrt and a product (faster, a few ulp).

#ifndef BS
#define BS 128
#endif

extern "C" __global__ void __launch_bounds__(BS) direct_partial(
    const double* __restrict__ xyzg,  // 4 doubles per padded body: x, y, z, G*m
    double* __restrict__ part,        // [splits][n][4]: ax, ay, az, phi
    int n, int npad, int chunk, double eps2, int wantPhi) {
  __shared__ double4 tile[BS];
  const int i = blockIdx.x * BS + threadIdx.x;
  const int j0 = blockIdx.y * chunk;
  const int j1 = min(j0 + chunk, npad);
  double xi = 0, yi = 0, zi = 0;
  if (i < n) {
    const double4 p = reinterpret_cast<const double4*>(xyzg)[i];
    xi = p.x; yi = p.y; zi = p.z;
  }
  double ax = 0, ay = 0, az = 0, phi = 0;
  for (int t = j0; t < j1; t += BS) {
    const int jl = t + threadIdx.x;
    tile[threadIdx.x] = jl < npad ? reinterpret_cast<const double4*>(xyzg)[jl] : make_double4(0, 0, 0, 0);
    __syncthreads();
    const int cnt = min(BS, j1 - t);
#pragma unroll 4
    for (int k = 0; k < cnt; k++) {
      const double4 q = tile[k];
      const double dx = xi - q.x, dy = yi - q.y, dz = zi - q.z;
      const double s = dx * dx + dy * dy + dz * dz + eps2;
#ifdef EXACT
      const double inv = 1.0 / sqrt(s);
      const double i3 = inv / s;
#else
      const double inv = rsqrt(s);
      const double i3 = inv * inv * inv;
#endif
      const double kk = q.w * i3;
      ax -= kk * dx; ay -= kk * dy; az -= kk * dz;
      if (wantPhi) phi -= (t + k == i) ? 0.0 : q.w * inv;
    }
    __syncthreads();
  }
  if (i < n) {
    double* o = part + ((size_t)blockIdx.y * n + i) * 4;
    o[0] = ax; o[1] = ay; o[2] = az; o[3] = phi;
  }
}

extern "C" __global__ void direct_reduce(
    const double* __restrict__ part, double* __restrict__ acc, double* __restrict__ pot, int n, int splits) {
  const int i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i >= n) return;
  double ax = 0, ay = 0, az = 0, phi = 0;
  for (int s = 0; s < splits; s++) {
    const double* p = part + ((size_t)s * n + i) * 4;
    ax += p[0]; ay += p[1]; az += p[2]; phi += p[3];
  }
  acc[3 * i] = ax; acc[3 * i + 1] = ay; acc[3 * i + 2] = az;
  pot[i] = phi;
}
