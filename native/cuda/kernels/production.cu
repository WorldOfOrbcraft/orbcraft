// Orbcraft production kernels for the CUDA backend.
//
// Contract: every kernel mirrors the Rust CPU reference in native/compute/
// (production.rs for the surface, raster.rs for the frame) operation by
// operation in IEEE double precision. Build with --fmad=false so that no
// multiply-add is contracted; the parity tests in
// tests/unit/production-cuda.spec.ts state the remaining tolerances.
//
// Lighting and star field numbers are not literals here. The host passes a
// Light table taken from src/production/cudaContract.ts, which mirrors the
// constants of src/production/gpu.ts until src/production/light.ts lands.
// The integer star hash follows gpu.ts (the WebGL2 shader), which is the
// shared target for the Rust renderer as well.
//
// Units: radii, sea level and brush distances are metres; angles arrive as
// precomputed sin/cos pairs so trigonometry is identical to the host.

typedef unsigned int u32;
typedef unsigned long long u64;
typedef unsigned char u8;

struct Light {
  double sun[3];
  double ambient;
  double diffuse;
  double rim[3];
  double rimBase;
  double rimSun;
  double glint[3];
  double glintStrength;
  double glintRatio;
  double space[3];
  double glow[3];
  double glowSharpness;
  double starBase;
  u32 glintPower;
  u32 starThreshold;
  u32 starMask;
  u32 pad;
};

struct Edit {
  double x, y, z, limit;
  double radiusM, strengthM, targetM;
  int mode;  // 0 raise, 1 lower, 2 flatten
  int pad;
};

// Row and column of a vertex in the pole-capped grid (see topology.ts vertexAt).
__device__ __forceinline__ void cell(int v, int n, int count, int* row, int* column) {
  if (v == 0) { *row = 0; *column = 0; return; }
  if (v == count - 1) { *row = n / 2; *column = 0; return; }
  *row = 1 + (v - 1) / n;
  *column = (v - 1) % n;
}

// LLVM's constant powi expansion (binary exponentiation, same product order).
__device__ __forceinline__ double powi(double x, u32 e) {
  double result = 1.0, square = x;
  bool first = true;
  while (e) {
    if (e & 1u) { result = first ? square : result * square; first = false; }
    e >>= 1;
    if (e) square = square * square;
  }
  return result;
}

__device__ __forceinline__ void axis(double t, u32 factor, u32 out[2], double weight[2]) {
  double base = floor(t);
  double u = t - base;
  double w = u * u * (3.0 - 2.0 * u);
  u32 a = ((u32)(int)base) * factor;
  out[0] = a;
  out[1] = a + factor;
  weight[0] = 1.0 - w;
  weight[1] = w;
}

__device__ double noise(double x, double y, double z, u32 seed) {
  u32 a[2], b[2], c[2];
  double u[2], v[2], w[2];
  axis(x, 73856093u, a, u);
  axis(y, 19349663u, b, v);
  axis(z, 83492791u, c, w);
  double sum = 0.0;
  for (int i = 0; i < 8; i++) {
    int j = i & 1, k = (i >> 1) & 1, l = i >> 2;
    u32 h = seed ^ a[j] ^ b[k] ^ c[l];
    h = (h ^ (h >> 16)) * 0x7feb352du;
    h = (h ^ (h >> 15)) * 0x846ca68bu;
    sum += ((double)(int)(h ^ (h >> 16)) / 2147483648.0) * u[j] * v[k] * w[l];
  }
  return sum;
}

__device__ __forceinline__ void direction(const double* angles, int n, int row, int column, double* x, double* y, double* z) {
  double sy = angles[2 * (n + row)], r = angles[2 * (n + row) + 1];
  *x = r * angles[2 * column];
  *y = sy;
  *z = r * angles[2 * column + 1];
}

extern "C" __global__ void surface_generate(const double* angles, int n, int count, u32 seed, double* heights) {
  int v = blockIdx.x * blockDim.x + threadIdx.x;
  if (v >= count) return;
  int row, column;
  cell(v, n, count, &row, &column);
  double x, y, z;
  direction(angles, n, row, column, &x, &y, &z);
  double h = -200.0, f = 2.35, amp = 5200.0;
  for (u32 j = 0; j < 7; j++) {
    h += noise(x * f, y * f, z * f, seed + j) * amp;
    f *= 2.09;
    amp *= 0.54;
  }
  heights[v] = h;
}

// Mirrors scene.ts: edits apply in array order and round once per brush.
extern "C" __global__ void surface_brush(const double* angles, int n, int count, double* heights,
                                        const Edit* edits, int editCount, double radiusM) {
  int v = blockIdx.x * blockDim.x + threadIdx.x;
  if (v >= count) return;
  double h = heights[v];
  if (h != h) return;
  int row, column;
  cell(v, n, count, &row, &column);
  double horizontal = angles[2 * (n + row) + 1];
  for (int k = 0; k < editCount; k++) {
    const Edit e = edits[k];
    double dot = horizontal * angles[column * 2] * e.x + angles[2 * (n + row)] * e.y + horizontal * angles[column * 2 + 1] * e.z;
    if (!(dot >= e.limit)) continue;
    double distance = acos(fmin(1.0, fmax(-1.0, dot))) * radiusM;
    if (distance >= e.radiusM) continue;
    double q = 1.0 - distance / e.radiusM;
    double delta = e.strengthM * (q * q);
    double change;
    if (e.mode == 2) {
      double target = e.targetM - h;
      double sign = target > 0.0 ? 1.0 : target < 0.0 ? -1.0 : target;
      change = sign * fmin(fabs(target), delta);
    } else change = e.mode == 0 ? delta : -delta;
    h = (double)(float)(h + change);
  }
  heights[v] = h;
}

// Mirrors materials.ts paint(): linear blend between stops, truncated to bytes.
extern "C" __global__ void surface_paint(const double* heights, int count, double sea, const u32* palette,
                                        const double* stops, int stopCount, u8* colors) {
  int v = blockIdx.x * blockDim.x + threadIdx.x;
  if (v >= count) return;
  double h = heights[v];
  u8* out = colors + 3 * v;
  if (h != h) { out[0] = out[1] = out[2] = 98; return; }
  double elevation = h - sea;
  int k = 1;
  while (k < stopCount - 1 && elevation > stops[k]) k++;
  double t = fmax(0.0, fmin(1.0, (elevation - stops[k - 1]) / (stops[k] - stops[k - 1])));
  for (int c = 0; c < 3; c++) {
    int shift = 16 - 8 * c;
    double value = (double)((palette[k - 1] >> shift) & 255u) * (1.0 - t) + (double)((palette[k] >> shift) & 255u) * t;
    out[c] = (u8)(int)value;
  }
}

extern "C" __global__ void surface_positions(const double* angles, int n, int count, const double* heights,
                                            double radius, double sea, double exaggeration, float* positions, u64* extent) {
  int v = blockIdx.x * blockDim.x + threadIdx.x;
  if (v >= count) return;
  int row, column;
  cell(v, n, count, &row, &column);
  double x, y, z;
  direction(angles, n, row, column, &x, &y, &z);
  double lifted = heights[v] - sea;
  // Missing elevations (NaN) use the reference radius, like f64::max in Rust.
  double r = radius + exaggeration * (lifted > 0.0 ? lifted : 0.0);
  positions[3 * v] = (float)(x * r);
  positions[3 * v + 1] = (float)(y * r);
  positions[3 * v + 2] = (float)(z * r);
  atomicMax(extent, (u64)__double_as_longlong(r));
}

// Gather form of production.rs smooth(): faces are visited in ascending index
// order, so the f32 accumulation sequence matches the CPU scatter loop.
extern "C" __global__ void surface_normals(const float* p, const u32* indices, const u32* offsets, const u32* faces,
                                          int count, float* normals, int* invalid) {
  int v = blockIdx.x * blockDim.x + threadIdx.x;
  if (v >= count) return;
  float nx = 0.f, ny = 0.f, nz = 0.f;
  for (u32 k = offsets[v]; k < offsets[v + 1]; k++) {
    u32 f = faces[k];
    u32 a = 3 * indices[3 * f], b = 3 * indices[3 * f + 1], c = 3 * indices[3 * f + 2];
    double u = (double)p[b] - (double)p[a], w0 = (double)p[b + 1] - (double)p[a + 1], w1 = (double)p[b + 2] - (double)p[a + 2];
    double l = (double)p[c] - (double)p[a], m = (double)p[c + 1] - (double)p[a + 1], kk = (double)p[c + 2] - (double)p[a + 2];
    double x = w0 * kk - w1 * m, y = w1 * l - u * kk, z = u * m - w0 * l;
    nx = (float)((double)nx + x);
    ny = (float)((double)ny + y);
    nz = (float)((double)nz + z);
  }
  double x = nx, y = ny, z = nz;
  double len = sqrt(x * x + y * y + z * z);
  if (len == 0.0 || !isfinite(len)) { atomicExch(invalid, 1); len = 1.0; }
  normals[3 * v] = (float)(x / len);
  normals[3 * v + 1] = (float)(y / len);
  normals[3 * v + 2] = (float)(z / len);
}

// Rust `round_ties_even() as u8`: ties to even, saturating, NaN to 0.
__device__ __forceinline__ u8 channel(double v) {
  double r = rint(v);
  return r >= 255.0 ? 255 : r > 0.0 ? (u8)(int)r : 0;
}

extern "C" __global__ void sky(u8* out, int width, int height, double radius, u32 seed, Light L) {
  int x = blockIdx.x * blockDim.x + threadIdx.x, y = blockIdx.y * blockDim.y + threadIdx.y;
  if (x >= width || y >= height) return;
  double u = ((double)x - width * 0.5) / radius, v = ((double)y - height * 0.5) / radius;
  double glow = 1.0 / (1.0 + L.glowSharpness * fabs(u * u + v * v - 1.0));
  u32 h = seed ^ ((u32)x + (u32)y * (u32)width);
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  h ^= h >> 16;
  double star = h < L.starThreshold ? L.starBase + (double)(h & L.starMask) : 0.0;
  u8* pixel = out + 4 * ((size_t)y * width + x);
  pixel[0] = channel(L.space[0] + star + glow * L.glow[0]);
  pixel[1] = channel(L.space[1] + star + glow * L.glow[1]);
  pixel[2] = channel(L.space[2] + star + glow * L.glow[2]);
  pixel[3] = 255;
}

// raster.rs Raster::project. Light colours are stored as f32 like the CPU.
extern "C" __global__ void project(const float* positions, const float* normals, const u8* colors, int count,
                                  double a, double b, double c, double d, double radius, double scale,
                                  int width, int height, float4* projected, float4* light, Light L) {
  int i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i >= count) return;
  int t = 3 * i;
  double p0 = positions[t], p1 = positions[t + 1], p2 = positions[t + 2];
  double n0 = normals[t], n1 = normals[t + 1], n2 = normals[t + 2];
  double z = b * p0 + a * p2;
  double nz = b * n0 + a * n2;
  double x = a * n0 - b * n2, y = c * n1 - d * nz, front = d * n1 + c * nz;
  float depth = (float)(scale * (d * p1 + c * z));
  projected[i] = make_float4((float)(width * 0.5 + scale * (a * p0 - b * p2)),
                             (float)(height * 0.5 - scale * (c * p1 - d * z)), depth, 0.f);
  double sun = fmax(L.sun[0] * x + L.sun[1] * y + L.sun[2] * front, 0.0);
  double shade = L.ambient + L.diffuse * sqrt(sun);
  double rim = powi(fmax(1.0 - (double)depth / radius, 0.0), 3) * (L.rimBase + L.rimSun * sun);
  double r = colors[t], g = colors[t + 1], bl = colors[t + 2];
  double glint = bl > r * L.glintRatio
    ? L.glintStrength * powi(fmax(L.glint[0] * x + L.glint[1] * y + L.glint[2] * front, 0.0), L.glintPower) : 0.0;
  light[i] = make_float4((float)(r * shade + rim * L.rim[0] + glint), (float)(g * shade + rim * L.rim[1] + glint),
                         (float)(bl * shade + rim * L.rim[2] + glint), 0.f);
}

__device__ __forceinline__ u32 ordered(float z) {
  u32 bits = __float_as_uint(z);
  return (bits & 0x80000000u) ? ~bits : bits | 0x80000000u;
}

// Pass 1: depth test. The key packs depth over the inverted triangle index so
// atomicMax keeps the nearest fragment and, on ties, the earliest triangle,
// which is the CPU's strict "z > depth" rule.
extern "C" __global__ void raster_depth(const float4* projected, const u32* indices, int triangles,
                                       int width, int height, u64* keys) {
  int f = blockIdx.x * blockDim.x + threadIdx.x;
  if (f >= triangles) return;
  float4 A = projected[indices[3 * f]], B = projected[indices[3 * f + 1]], C = projected[indices[3 * f + 2]];
  double x0 = A.x, y0 = A.y, z0 = A.z, x1 = B.x, y1 = B.y, z1 = B.z, x2 = C.x, y2 = C.y, z2 = C.z;
  double dx = x1 - x0, dy = y1 - y0, ex = x2 - x0, ey = y2 - y0;
  double area = dx * ey - dy * ex;
  if (!(area < 0.0)) return;
  double lo = fmin(fmin(x0, x1), x2), hi = ceil(fmax(fmax(x0, x1), x2));
  double top = fmin(fmin(y0, y1), y2), bottom = ceil(fmax(fmax(y0, y1), y2));
  // Rust `as usize` saturates: negative and NaN become 0.
  long long left = lo > 0.0 ? (long long)lo : 0, right = hi > 0.0 ? (long long)hi : 0;
  long long t0 = top > 0.0 ? (long long)top : 0, t1 = bottom > 0.0 ? (long long)bottom : 0;
  if (right > width) right = width;
  if (t1 > height) t1 = height;
  u32 low = ~(u32)f;
  for (long long py = t0; py < t1; py++) {
    double ry = (double)py + 0.5 - y0;
    for (long long px = left; px < right; px++) {
      double rx = (double)px + 0.5 - x0;
      double u = (rx * ey - ry * ex) / area;
      double v = (ry * dx - rx * dy) / area;
      double w = 1.0 - u - v;
      if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue;
      double z = w * z0 + u * z1 + v * z2;
      float zf = (float)z;
      if (!(zf > -__int_as_float(0x7f800000))) continue;
      atomicMax(keys + (py * width + px), ((u64)ordered(zf) << 32) | low);
    }
  }
}

// Pass 2: shade each covered pixel from its winning triangle.
extern "C" __global__ void raster_resolve(const u64* keys, const float4* projected, const float4* light,
                                         const u32* indices, int width, int height, u8* pixels) {
  int x = blockIdx.x * blockDim.x + threadIdx.x, y = blockIdx.y * blockDim.y + threadIdx.y;
  if (x >= width || y >= height) return;
  size_t i = (size_t)y * width + x;
  u64 key = keys[i];
  if (!key) return;
  u32 f = ~(u32)key;
  u32 ia = indices[3 * f], ib = indices[3 * f + 1], ic = indices[3 * f + 2];
  float4 A = projected[ia], B = projected[ib], C = projected[ic];
  double x0 = A.x, y0 = A.y;
  double dx = (double)B.x - x0, dy = (double)B.y - y0, ex = (double)C.x - x0, ey = (double)C.y - y0;
  double area = dx * ey - dy * ex;
  double ry = (double)y + 0.5 - y0, rx = (double)x + 0.5 - x0;
  double u = (rx * ey - ry * ex) / area;
  double v = (ry * dx - rx * dy) / area;
  double w = 1.0 - u - v;
  float4 ca = light[ia], cb = light[ib], cc = light[ic];
  u8* dst = pixels + 4 * i;
  dst[0] = channel(w * (double)ca.x + u * (double)cb.x + v * (double)cc.x);
  dst[1] = channel(w * (double)ca.y + u * (double)cb.y + v * (double)cc.y);
  dst[2] = channel(w * (double)ca.z + u * (double)cb.z + v * (double)cc.z);
  dst[3] = 255;
}

// BT.601 limited range, the matrix FFmpeg's swscale uses for untagged rgba to
// yuv420p, so NVENC and libx264 outputs decode to the same colours.
extern "C" __global__ void rgba_to_nv12(const u8* rgba, int width, int height, u8* luma, size_t pitch, u8* chroma) {
  int x = blockIdx.x * blockDim.x + threadIdx.x, y = blockIdx.y * blockDim.y + threadIdx.y;
  if (2 * x >= width || 2 * y >= height) return;
  float su = 0.f, sv = 0.f;
  for (int k = 0; k < 4; k++) {
    int px = 2 * x + (k & 1), py = 2 * y + (k >> 1);
    const u8* s = rgba + 4 * ((size_t)py * width + px);
    float r = s[0], g = s[1], b = s[2];
    luma[(size_t)py * pitch + px] = (u8)fminf(255.f, fmaxf(0.f, rintf(16.f + 0.256788f * r + 0.504129f * g + 0.097906f * b)));
    su += -0.148223f * r - 0.290993f * g + 0.439216f * b;
    sv += 0.439216f * r - 0.367788f * g - 0.071427f * b;
  }
  u8* uv = chroma + (size_t)y * pitch + 2 * x;
  uv[0] = (u8)fminf(255.f, fmaxf(0.f, rintf(128.f + su * 0.25f)));
  uv[1] = (u8)fminf(255.f, fmaxf(0.f, rintf(128.f + sv * 0.25f)));
}
