// Periodic 3D Minkowski transparent Levermore M1 finite-volume Rusanov batch kernels (FP64, no fast math).
//
// State layout (SoA, little-endian IEEE-754 binary64):
//   U[0 * N + p] = E
//   U[1 * N + p] = Fx
//   U[2 * N + p] = Fy
//   U[3 * N + p] = Fz
// where N = nx * ny * nz and p = (i * ny + j) * nz + k.
//
// Pressure tensor layout (SoA, 6 symmetric components):
//   P[0 * N + p] = P_xx
//   P[1 * N + p] = P_xy
//   P[2 * N + p] = P_xz
//   P[3 * N + p] = P_yy
//   P[4 * N + p] = P_yz
//   P[5 * N + p] = P_zz
//
// Levermore (1984) M1 closure matching src/physics/relativity/radM1Closure.ts (m1PressureTensor):
//   f = |F| / E in [0, 1], oneMinusF2 = max(1 - f^2, 0), s = sqrt(1 + 3 * oneMinusF2)
//   A = oneMinusF2 / (1 + s), B = 3 / (2 + s)
//   P^{ij} = A * E * delta^{ij} + B * (F^i / E) * (F^j / E) * E.
//
// Uniform simultaneous 3D Rusanov step (c = 1):
//   U' = U - sum_{axis} (dt / (2 * h_axis)) * (flux_plus - flux_minus - (U_plus - 2*U + U_minus))
// written in weighted convex-split form (exact streaming limit, overflow-safe, positivity-preserving for sum dt/h_axis <= 1):
//   U' = (1 - sum_{active} c_a) * U + sum_{active} ((w_a * U_minus + w_a * flux_minus) + (w_a * U_plus - w_a * flux_plus))
// with c_a = (n_a > 1 ? dt / h_a : 0), w_a = 0.5 * c_a, flux(axis) = [F_axis, P_{axis,x}, P_{axis,y}, P_{axis,z}].

#ifndef M1_BLOCK_SIZE
#define M1_BLOCK_SIZE 256
#endif

static constexpr double M1_DBL_EPSILON = 2.2204460492503131e-16;

struct M1ErrorRecord {
  int status;                  // 0 = OK, 1 = non-finite, 2 = non-positive E, 3 = superluminal flux
  int pad;
  unsigned long long step;
  unsigned long long cell;
};

__device__ __forceinline__ bool m1_check_and_pressure(
    double E, double fx, double fy, double fz,
    double maxFluxTol,
    double& pxx, double& pxy, double& pxz, double& pyy, double& pyz, double& pzz,
    int& errCode) {
  if (!isfinite(E) || !isfinite(fx) || !isfinite(fy) || !isfinite(fz)) {
    errCode = 1;
    return false;
  }
  if (!(E > 0.0)) {
    errCode = 2;
    return false;
  }
  const double x = fx / E;
  const double y = fy / E;
  const double z = fz / E;
  if (!isfinite(x) || !isfinite(y) || !isfinite(z)) {
    errCode = 3;
    return false;
  }

  // Overflow/underflow-safe Euclidean norm of (x, y, z).
  const double m = fmax(fabs(x), fmax(fabs(y), fabs(z)));
  double f = 0.0;
  if (m > 0.0) {
    const double sx = x / m;
    const double sy = y / m;
    const double sz = z / m;
    f = m * sqrt(sx * sx + sy * sy + sz * sz);
  }
  if (!isfinite(f) || f > 1.0 + maxFluxTol) {
    errCode = 3;
    return false;
  }

  const double oneMinusF2 = fmax(0.0, (1.0 - f) * (1.0 + f));
  const double s = sqrt(1.0 + 3.0 * oneMinusF2);
  const double iso = E * (oneMinusF2 / (1.0 + s));
  const double b = 3.0 / (2.0 + s);

  pxx = iso + (b * x * x) * E;
  pyy = iso + (b * y * y) * E;
  pzz = iso + (b * z * z) * E;
  pxy = (b * x * y) * E;
  pxz = (b * x * z) * E;
  pyz = (b * y * z) * E;
  return true;
}

extern "C" __global__ void __launch_bounds__(M1_BLOCK_SIZE) m1_pressure_and_validate(
    const double* __restrict__ U,
    double* __restrict__ P,
    unsigned long long cells,
    unsigned long long step,
    int writePressure,
    M1ErrorRecord* __restrict__ err) {
  if (err->status != 0) return;

  const unsigned long long p = (unsigned long long)blockIdx.x * blockDim.x + threadIdx.x;
  if (p >= cells) return;

  const double E  = U[p];
  const double fx = U[cells + p];
  const double fy = U[2 * cells + p];
  const double fz = U[3 * cells + p];

  double pxx, pxy, pxz, pyy, pyz, pzz;
  int code = 0;
  const double maxFluxTol = (step == 0ULL) ? (8.0 * M1_DBL_EPSILON) : (64.0 * M1_DBL_EPSILON);
  if (!m1_check_and_pressure(E, fx, fy, fz, maxFluxTol, pxx, pxy, pxz, pyy, pyz, pzz, code)) {
    if (atomicCAS(&err->status, 0, code) == 0) {
      err->step = step;
      err->cell = p;
    }
    return;
  }

  if (writePressure) {
    P[p]             = pxx;
    P[cells + p]     = pxy;
    P[2 * cells + p] = pxz;
    P[3 * cells + p] = pyy;
    P[4 * cells + p] = pyz;
    P[5 * cells + p] = pzz;
  }
}

extern "C" __global__ void __launch_bounds__(M1_BLOCK_SIZE) m1_rusanov_step(
    const double* __restrict__ U,
    const double* __restrict__ P,
    double* __restrict__ U_next,
    unsigned long long nx,
    unsigned long long ny,
    unsigned long long nz,
    unsigned long long cells,
    double centerWeight,
    double wx,
    double wy,
    double wz,
    const M1ErrorRecord* __restrict__ err) {
  if (err->status != 0) return;

  const unsigned long long p = (unsigned long long)blockIdx.x * blockDim.x + threadIdx.x;
  if (p >= cells) return;

  const unsigned long long nyz = ny * nz;
  unsigned long long i, j, k;
  if (cells <= 0xFFFFFFFFULL) {
    const unsigned int p32   = (unsigned int)p;
    const unsigned int nyz32 = (unsigned int)nyz;
    const unsigned int nz32  = (unsigned int)nz;
    const unsigned int i32   = p32 / nyz32;
    const unsigned int rem32 = p32 - i32 * nyz32;
    const unsigned int j32   = rem32 / nz32;
    const unsigned int k32   = rem32 - j32 * nz32;
    i = i32;
    j = j32;
    k = k32;
  } else {
    i = p / nyz;
    const unsigned long long rem = p - i * nyz;
    j = rem / nz;
    k = rem - j * nz;
  }

  double outE  = centerWeight * U[p];
  double outFx = centerWeight * U[cells + p];
  double outFy = centerWeight * U[2 * cells + p];
  double outFz = centerWeight * U[3 * cells + p];

  if (wx > 0.0) {
    const unsigned long long xm = (i > 0) ? (p - nyz) : (p + (nx - 1) * nyz);
    const unsigned long long xp = (i + 1 < nx) ? (p + nyz) : (p - (nx - 1) * nyz);

    const double umE  = U[xm],             upE  = U[xp];
    const double umFx = U[cells + xm],     upFx = U[cells + xp];
    const double umFy = U[2 * cells + xm], upFy = U[2 * cells + xp];
    const double umFz = U[3 * cells + xm], upFz = U[3 * cells + xp];

    // flux(x) = [Fx, P_xx, P_xy, P_xz]
    const double fm0 = umFx,               fp0 = upFx;
    const double fm1 = P[xm],              fp1 = P[xp];
    const double fm2 = P[cells + xm],      fp2 = P[cells + xp];
    const double fm3 = P[2 * cells + xm],  fp3 = P[2 * cells + xp];

    outE  += (wx * umE  + wx * fm0) + (wx * upE  - wx * fp0);
    outFx += (wx * umFx + wx * fm1) + (wx * upFx - wx * fp1);
    outFy += (wx * umFy + wx * fm2) + (wx * upFy - wx * fp2);
    outFz += (wx * umFz + wx * fm3) + (wx * upFz - wx * fp3);
  }

  if (wy > 0.0) {
    const unsigned long long ym = (j > 0) ? (p - nz) : (p + (ny - 1) * nz);
    const unsigned long long yp = (j + 1 < ny) ? (p + nz) : (p - (ny - 1) * nz);

    const double umE  = U[ym],             upE  = U[yp];
    const double umFx = U[cells + ym],     upFx = U[cells + yp];
    const double umFy = U[2 * cells + ym], upFy = U[2 * cells + yp];
    const double umFz = U[3 * cells + ym], upFz = U[3 * cells + yp];

    // flux(y) = [Fy, P_yx, P_yy, P_yz] = [Fy, P_xy, P_yy, P_yz]
    const double fm0 = umFy,               fp0 = upFy;
    const double fm1 = P[cells + ym],      fp1 = P[cells + yp];
    const double fm2 = P[3 * cells + ym],  fp2 = P[3 * cells + yp];
    const double fm3 = P[4 * cells + ym],  fp3 = P[4 * cells + yp];

    outE  += (wy * umE  + wy * fm0) + (wy * upE  - wy * fp0);
    outFx += (wy * umFx + wy * fm1) + (wy * upFx - wy * fp1);
    outFy += (wy * umFy + wy * fm2) + (wy * upFy - wy * fp2);
    outFz += (wy * umFz + wy * fm3) + (wy * upFz - wy * fp3);
  }

  if (wz > 0.0) {
    const unsigned long long zm = (k > 0) ? (p - 1) : (p + (nz - 1));
    const unsigned long long zp = (k + 1 < nz) ? (p + 1) : (p - (nz - 1));

    const double umE  = U[zm],             upE  = U[zp];
    const double umFx = U[cells + zm],     upFx = U[cells + zp];
    const double umFy = U[2 * cells + zm], upFy = U[2 * cells + zp];
    const double umFz = U[3 * cells + zm], upFz = U[3 * cells + zp];

    // flux(z) = [Fz, P_zx, P_zy, P_zz] = [Fz, P_xz, P_yz, P_zz]
    const double fm0 = umFz,               fp0 = upFz;
    const double fm1 = P[2 * cells + zm],  fp1 = P[2 * cells + zp];
    const double fm2 = P[4 * cells + zm],  fp2 = P[4 * cells + zp];
    const double fm3 = P[5 * cells + zm],  fp3 = P[5 * cells + zp];

    outE  += (wz * umE  + wz * fm0) + (wz * upE  - wz * fp0);
    outFx += (wz * umFx + wz * fm1) + (wz * upFx - wz * fp1);
    outFy += (wz * umFy + wz * fm2) + (wz * upFy - wz * fp2);
    outFz += (wz * umFz + wz * fm3) + (wz * upFz - wz * fp3);
  }

  U_next[p]             = outE;
  U_next[cells + p]     = outFx;
  U_next[2 * cells + p] = outFy;
  U_next[3 * cells + p] = outFz;
}
