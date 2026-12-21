#include "m1_cuda.hpp"
#include "m1_embedded_kernels.h"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <sstream>
#include <vector>

namespace orbcraft::radiation_cuda {

namespace {

using CUresult = int;
using CUdevice = int;
using CUdeviceptr = uint64_t;
using CUcontext = void*;
using CUmodule = void*;
using CUfunction = void*;
using CUstream = void*;
using CUevent = void*;

constexpr int CU_DEVICE_ATTRIBUTE_MULTIPROCESSOR_COUNT = 16;
constexpr int CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR = 75;
constexpr int CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR = 76;

constexpr int CU_JIT_INFO_LOG_BUFFER = 3;
constexpr int CU_JIT_INFO_LOG_BUFFER_SIZE_BYTES = 4;
constexpr int CU_JIT_ERROR_LOG_BUFFER = 5;
constexpr int CU_JIT_ERROR_LOG_BUFFER_SIZE_BYTES = 6;

struct M1ErrorRecord {
  int status;
  int pad;
  uint64_t step;
  uint64_t cell;
};

struct CudaApi {
  HMODULE lib = nullptr;

  CUresult(__stdcall* cuInit)(unsigned int) = nullptr;
  CUresult(__stdcall* cuDriverGetVersion)(int*) = nullptr;
  CUresult(__stdcall* cuDeviceGetCount)(int*) = nullptr;
  CUresult(__stdcall* cuDeviceGet)(CUdevice*, int) = nullptr;
  CUresult(__stdcall* cuDeviceGetName)(char*, int, CUdevice) = nullptr;
  CUresult(__stdcall* cuDeviceGetAttribute)(int*, int, CUdevice) = nullptr;
  CUresult(__stdcall* cuDeviceTotalMem_v2)(size_t*, CUdevice) = nullptr;
  CUresult(__stdcall* cuDevicePrimaryCtxRetain)(CUcontext*, CUdevice) = nullptr;
  CUresult(__stdcall* cuDevicePrimaryCtxRelease_v2)(CUdevice) = nullptr;
  CUresult(__stdcall* cuCtxSetCurrent)(CUcontext) = nullptr;
  CUresult(__stdcall* cuModuleLoadDataEx)(CUmodule*, const void*, unsigned int, int*, void**) = nullptr;
  CUresult(__stdcall* cuModuleUnload)(CUmodule) = nullptr;
  CUresult(__stdcall* cuModuleGetFunction)(CUfunction*, CUmodule, const char*) = nullptr;
  CUresult(__stdcall* cuMemGetInfo_v2)(size_t*, size_t*) = nullptr;
  CUresult(__stdcall* cuMemAlloc_v2)(CUdeviceptr*, size_t) = nullptr;
  CUresult(__stdcall* cuMemFree_v2)(CUdeviceptr) = nullptr;
  CUresult(__stdcall* cuMemsetD8Async)(CUdeviceptr, unsigned char, size_t, CUstream) = nullptr;
  CUresult(__stdcall* cuMemcpyHtoDAsync_v2)(CUdeviceptr, const void*, size_t, CUstream) = nullptr;
  CUresult(__stdcall* cuMemcpyDtoHAsync_v2)(void*, CUdeviceptr, size_t, CUstream) = nullptr;
  CUresult(__stdcall* cuMemcpyDtoH_v2)(void*, CUdeviceptr, size_t) = nullptr;
  CUresult(__stdcall* cuStreamCreate)(CUstream*, unsigned int) = nullptr;
  CUresult(__stdcall* cuStreamDestroy_v2)(CUstream) = nullptr;
  CUresult(__stdcall* cuStreamSynchronize)(CUstream) = nullptr;
  CUresult(__stdcall* cuEventCreate)(CUevent*, unsigned int) = nullptr;
  CUresult(__stdcall* cuEventRecord)(CUevent, CUstream) = nullptr;
  CUresult(__stdcall* cuEventSynchronize)(CUevent) = nullptr;
  CUresult(__stdcall* cuEventElapsedTime)(float*, CUevent, CUevent) = nullptr;
  CUresult(__stdcall* cuEventDestroy_v2)(CUevent) = nullptr;
  CUresult(__stdcall* cuLaunchKernel)(
      CUfunction, unsigned int, unsigned int, unsigned int,
      unsigned int, unsigned int, unsigned int,
      unsigned int, CUstream, void**, void**) = nullptr;
  CUresult(__stdcall* cuGetErrorName)(CUresult, const char**) = nullptr;
  CUresult(__stdcall* cuGetErrorString)(CUresult, const char**) = nullptr;

  bool load(std::string& err) {
    lib = LoadLibraryA("nvcuda.dll");
    if (!lib) {
      err = "NVIDIA CUDA driver library (nvcuda.dll) not found";
      return false;
    }
#define LOAD_SYM(name)                                                      \
  do {                                                                      \
    name = reinterpret_cast<decltype(name)>(GetProcAddress(lib, #name));    \
    if (!name) {                                                            \
      err = std::string("Missing CUDA driver symbol: ") + #name;            \
      return false;                                                         \
    }                                                                       \
  } while (0)
    LOAD_SYM(cuInit);
    LOAD_SYM(cuDriverGetVersion);
    LOAD_SYM(cuDeviceGetCount);
    LOAD_SYM(cuDeviceGet);
    LOAD_SYM(cuDeviceGetName);
    LOAD_SYM(cuDeviceGetAttribute);
    LOAD_SYM(cuDeviceTotalMem_v2);
    LOAD_SYM(cuDevicePrimaryCtxRetain);
    LOAD_SYM(cuDevicePrimaryCtxRelease_v2);
    LOAD_SYM(cuCtxSetCurrent);
    LOAD_SYM(cuModuleLoadDataEx);
    LOAD_SYM(cuModuleUnload);
    LOAD_SYM(cuModuleGetFunction);
    LOAD_SYM(cuMemGetInfo_v2);
    LOAD_SYM(cuMemAlloc_v2);
    LOAD_SYM(cuMemFree_v2);
    LOAD_SYM(cuMemsetD8Async);
    LOAD_SYM(cuMemcpyHtoDAsync_v2);
    LOAD_SYM(cuMemcpyDtoHAsync_v2);
    LOAD_SYM(cuMemcpyDtoH_v2);
    LOAD_SYM(cuStreamCreate);
    LOAD_SYM(cuStreamDestroy_v2);
    LOAD_SYM(cuStreamSynchronize);
    LOAD_SYM(cuEventCreate);
    LOAD_SYM(cuEventRecord);
    LOAD_SYM(cuEventSynchronize);
    LOAD_SYM(cuEventElapsedTime);
    LOAD_SYM(cuEventDestroy_v2);
    LOAD_SYM(cuLaunchKernel);
    LOAD_SYM(cuGetErrorName);
    LOAD_SYM(cuGetErrorString);
#undef LOAD_SYM
    return true;
  }

  std::string formatError(CUresult code, const char* what) const {
    const char* name = nullptr;
    const char* desc = nullptr;
    if (cuGetErrorName) cuGetErrorName(code, &name);
    if (cuGetErrorString) cuGetErrorString(code, &desc);
    std::ostringstream oss;
    oss << what << " failed (" << (name ? name : "CUDA_ERROR") << " = " << code;
    if (desc) oss << ": " << desc;
    oss << ")";
    return oss.str();
  }
};

constexpr unsigned int M1_BLOCK_SIZE = 256;

}  // namespace

struct M1PeriodicCuda::Impl {
  CudaApi cu;
  CUdevice dev = 0;
  CUcontext ctx = nullptr;
  CUmodule mod = nullptr;
  CUfunction fnPressure = nullptr;
  CUfunction fnStep = nullptr;
  CUstream stream = nullptr;

  CUdeviceptr dUa = 0;
  size_t capUa = 0;
  CUdeviceptr dUb = 0;
  size_t capUb = 0;
  CUdeviceptr dP = 0;
  size_t capP = 0;
  CUdeviceptr dErr = 0;

  bool ensureBuf(CUdeviceptr& ptr, size_t& cap, size_t bytes, const char* label, std::string& err) {
    if (cap >= bytes && ptr != 0) return true;
    if (ptr != 0) {
      cu.cuMemFree_v2(ptr);
      ptr = 0;
      cap = 0;
    }
    const size_t allocBytes = std::max<size_t>(bytes, 16);
    CUresult rc = cu.cuMemAlloc_v2(&ptr, allocBytes);
    if (rc != 0) {
      size_t freeMem = 0, totalMem = 0;
      cu.cuMemGetInfo_v2(&freeMem, &totalMem);
      std::ostringstream oss;
      oss << cu.formatError(rc, label) << " (requested " << allocBytes << " bytes, GPU free " << freeMem
          << " / total " << totalMem << " bytes)";
      err = oss.str();
      return false;
    }
    cap = allocBytes;
    return true;
  }

  void release() {
    if (cu.lib) {
      if (ctx) cu.cuCtxSetCurrent(ctx);
      if (dUa) { cu.cuMemFree_v2(dUa); dUa = 0; capUa = 0; }
      if (dUb) { cu.cuMemFree_v2(dUb); dUb = 0; capUb = 0; }
      if (dP)  { cu.cuMemFree_v2(dP);  dP = 0;  capP = 0; }
      if (dErr){ cu.cuMemFree_v2(dErr); dErr = 0; }
      if (stream) { cu.cuStreamDestroy_v2(stream); stream = nullptr; }
      if (mod) { cu.cuModuleUnload(mod); mod = nullptr; }
      if (ctx) { cu.cuDevicePrimaryCtxRelease_v2(dev); ctx = nullptr; }
      FreeLibrary(cu.lib);
      cu.lib = nullptr;
    }
  }
};

bool validateConfig(const M1Config& cfg, uint64_t& outCells, std::string& err) {
  if (cfg.nx == 0 || cfg.ny == 0 || cfg.nz == 0) {
    err = "Grid dimensions nx, ny, nz must all be positive integers (>= 1)";
    return false;
  }
  if (cfg.nx > std::numeric_limits<uint64_t>::max() / cfg.ny) {
    err = "Grid size overflow: nx * ny exceeds uint64_t";
    return false;
  }
  const uint64_t nxy = cfg.nx * cfg.ny;
  if (nxy > std::numeric_limits<uint64_t>::max() / cfg.nz) {
    err = "Grid size overflow: nx * ny * nz exceeds uint64_t";
    return false;
  }
  const uint64_t cells = nxy * cfg.nz;
  // Need 6 * cells * 8 bytes for pressure tensor buffer without size_t overflow.
  if (cells > std::numeric_limits<size_t>::max() / (6ULL * sizeof(double))) {
    err = "Grid size overflow: pressure buffer size exceeds addressable memory";
    return false;
  }
  if (!std::isfinite(cfg.dx) || !(cfg.dx > 0.0) ||
      !std::isfinite(cfg.dy) || !(cfg.dy > 0.0) ||
      !std::isfinite(cfg.dz) || !(cfg.dz > 0.0)) {
    err = "Grid spacings dx, dy, dz must be finite and strictly positive";
    return false;
  }
  if (!std::isfinite(cfg.dt) || cfg.dt < 0.0) {
    err = "Time step dt must be finite and non-negative";
    return false;
  }
  const double cfl = cfg.dt / cfg.dx + cfg.dt / cfg.dy + cfg.dt / cfg.dz;
  if (!std::isfinite(cfl) || cfl > 1.0) {
    std::ostringstream oss;
    oss.precision(17);
    oss << "CFL violation: dt/dx + dt/dy + dt/dz = " << cfl << " > 1.0";
    err = oss.str();
    return false;
  }
  outCells = cells;
  return true;
}

M1PeriodicCuda::~M1PeriodicCuda() {
  if (impl_) {
    impl_->release();
    delete impl_;
    impl_ = nullptr;
  }
}

bool M1PeriodicCuda::init(std::string& err) {
  if (impl_) return true;
  const auto t0 = std::chrono::steady_clock::now();

  auto* im = new Impl();
  if (!im->cu.load(err)) {
    delete im;
    return false;
  }

  auto check = [&](CUresult rc, const char* what) -> bool {
    if (rc == 0) return true;
    err = im->cu.formatError(rc, what);
    return false;
  };

  if (!check(im->cu.cuInit(0), "cuInit")) { im->release(); delete im; return false; }

  int driverVersion = 0;
  if (!check(im->cu.cuDriverGetVersion(&driverVersion), "cuDriverGetVersion")) { im->release(); delete im; return false; }

  int count = 0;
  if (!check(im->cu.cuDeviceGetCount(&count), "cuDeviceGetCount")) { im->release(); delete im; return false; }
  if (count < 1) {
    err = "No CUDA device found";
    im->release();
    delete im;
    return false;
  }

  int ordinal = 0;
  {
    char envBuf[64] = {};
    DWORD len = GetEnvironmentVariableA("ORBCRAFT_CUDA_DEVICE", envBuf, sizeof(envBuf));
    if (len > 0 && len < sizeof(envBuf)) {
      char* end = nullptr;
      long parsed = std::strtol(envBuf, &end, 10);
      if (end == envBuf || *end != '\0' || parsed < 0 || parsed >= count) {
        err = std::string("Invalid ORBCRAFT_CUDA_DEVICE=") + envBuf;
        im->release();
        delete im;
        return false;
      }
      ordinal = static_cast<int>(parsed);
    } else if (len >= sizeof(envBuf)) {
      err = "Invalid ORBCRAFT_CUDA_DEVICE (too long)";
      im->release();
      delete im;
      return false;
    }
  }

  if (!check(im->cu.cuDeviceGet(&im->dev, ordinal), "cuDeviceGet")) { im->release(); delete im; return false; }

  char devName[256] = {};
  if (!check(im->cu.cuDeviceGetName(devName, sizeof(devName), im->dev), "cuDeviceGetName")) { im->release(); delete im; return false; }

  int ccMajor = 0, ccMinor = 0, sms = 0;
  if (!check(im->cu.cuDeviceGetAttribute(&ccMajor, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR, im->dev), "cuDeviceGetAttribute(CC_MAJOR)") ||
      !check(im->cu.cuDeviceGetAttribute(&ccMinor, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR, im->dev), "cuDeviceGetAttribute(CC_MINOR)") ||
      !check(im->cu.cuDeviceGetAttribute(&sms, CU_DEVICE_ATTRIBUTE_MULTIPROCESSOR_COUNT, im->dev), "cuDeviceGetAttribute(SMS)")) {
    im->release();
    delete im;
    return false;
  }

  const int cc = ccMajor * 10 + ccMinor;

  if (!check(im->cu.cuDevicePrimaryCtxRetain(&im->ctx, im->dev), "cuDevicePrimaryCtxRetain") ||
      !check(im->cu.cuCtxSetCurrent(im->ctx), "cuCtxSetCurrent")) {
    im->release();
    delete im;
    return false;
  }

  // Select best embedded kernel image: exact CUBIN if matching CC, else highest supported PTX <= CC.
  const void* imagePtr = nullptr;
  std::string imageKind;
  std::string target;

  for (size_t i = 0; i < M1_EMBEDDED_CUBIN_COUNT; ++i) {
    if (M1_EMBEDDED_CUBINS[i].cc == cc) {
      imagePtr = M1_EMBEDDED_CUBINS[i].data;
      imageKind = "cubin";
      target = M1_EMBEDDED_CUBINS[i].target;
      break;
    }
  }
  if (!imagePtr) {
    for (size_t i = 0; i < M1_EMBEDDED_PTX_COUNT; ++i) {
      if (cc >= M1_EMBEDDED_PTXS[i].minCc) {
        imagePtr = M1_EMBEDDED_PTXS[i].ptx;
        imageKind = "ptx";
        target = M1_EMBEDDED_PTXS[i].target;
        break;
      }
    }
  }
  if (!imagePtr) {
    std::ostringstream oss;
    oss << devName << " (sm_" << cc << ") is older than the oldest embedded PTX target";
    err = oss.str();
    im->release();
    delete im;
    return false;
  }

  std::vector<char> errLog(8192, '\0');
  int jitOpts[] = {CU_JIT_ERROR_LOG_BUFFER_SIZE_BYTES, CU_JIT_ERROR_LOG_BUFFER};
  void* jitVals[] = {reinterpret_cast<void*>(errLog.size()), errLog.data()};
  CUresult modRc = im->cu.cuModuleLoadDataEx(&im->mod, imagePtr, 2, jitOpts, jitVals);
  if (modRc != 0) {
    std::ostringstream oss;
    oss << im->cu.formatError(modRc, "cuModuleLoadDataEx");
    if (errLog[0] != '\0') oss << " | JIT log: " << errLog.data();
    err = oss.str();
    im->release();
    delete im;
    return false;
  }

  if (!check(im->cu.cuModuleGetFunction(&im->fnPressure, im->mod, "m1_pressure_and_validate"), "cuModuleGetFunction(m1_pressure_and_validate)") ||
      !check(im->cu.cuModuleGetFunction(&im->fnStep, im->mod, "m1_rusanov_step"), "cuModuleGetFunction(m1_rusanov_step)") ||
      !check(im->cu.cuStreamCreate(&im->stream, 0), "cuStreamCreate")) {
    im->release();
    delete im;
    return false;
  }

  if (!check(im->cu.cuMemAlloc_v2(&im->dErr, sizeof(M1ErrorRecord)), "cuMemAlloc(dErr)")) {
    im->release();
    delete im;
    return false;
  }

  const auto t1 = std::chrono::steady_clock::now();
  info_.device = devName;
  info_.ccMajor = ccMajor;
  info_.ccMinor = ccMinor;
  info_.driverVersion = driverVersion;
  info_.multiprocessors = sms;
  info_.imageKind = imageKind;
  info_.target = target;
  info_.setupMs = std::chrono::duration<double, std::milli>(t1 - t0).count();

  impl_ = im;
  return true;
}

bool M1PeriodicCuda::run(const M1Config& cfg, const double* inSoa, double* outSoa, M1Timing* timing, std::string& err) {
  if (!impl_) {
    err = "M1PeriodicCuda::init() has not been called";
    return false;
  }
  uint64_t cells = 0;
  if (!validateConfig(cfg, cells, err)) return false;
  if (!inSoa || !outSoa) {
    err = "Input and output pointers must be non-null";
    return false;
  }

  auto& im = *impl_;
  auto check = [&](CUresult rc, const char* what) -> bool {
    if (rc == 0) return true;
    err = im.cu.formatError(rc, what);
    return false;
  };

  if (!check(im.cu.cuCtxSetCurrent(im.ctx), "cuCtxSetCurrent")) return false;

  const size_t uBytes = static_cast<size_t>(cells) * 4ULL * sizeof(double);
  const bool activeSimulation = (cfg.steps > 0 && cfg.dt > 0.0);

  if (!im.ensureBuf(im.dUa, im.capUa, uBytes, "cuMemAlloc(dUa)", err)) return false;
  if (activeSimulation) {
    const size_t pBytes = static_cast<size_t>(cells) * 6ULL * sizeof(double);
    if (!im.ensureBuf(im.dUb, im.capUb, uBytes, "cuMemAlloc(dUb)", err)) return false;
    if (!im.ensureBuf(im.dP,  im.capP,  pBytes, "cuMemAlloc(dP)", err)) return false;
  }

  CUevent ev0 = nullptr, ev1 = nullptr, ev2 = nullptr, ev3 = nullptr;
  auto destroyEvents = [&]() {
    if (ev0) im.cu.cuEventDestroy_v2(ev0);
    if (ev1) im.cu.cuEventDestroy_v2(ev1);
    if (ev2) im.cu.cuEventDestroy_v2(ev2);
    if (ev3) im.cu.cuEventDestroy_v2(ev3);
  };
  if (!check(im.cu.cuEventCreate(&ev0, 0), "cuEventCreate") ||
      !check(im.cu.cuEventCreate(&ev1, 0), "cuEventCreate") ||
      !check(im.cu.cuEventCreate(&ev2, 0), "cuEventCreate") ||
      !check(im.cu.cuEventCreate(&ev3, 0), "cuEventCreate")) {
    destroyEvents();
    return false;
  }

  if (!check(im.cu.cuMemsetD8Async(im.dErr, 0, sizeof(M1ErrorRecord), im.stream), "cuMemsetD8Async(dErr)")) {
    destroyEvents();
    return false;
  }

  if (!check(im.cu.cuEventRecord(ev0, im.stream), "cuEventRecord(ev0)") ||
      !check(im.cu.cuMemcpyHtoDAsync_v2(im.dUa, inSoa, uBytes, im.stream), "cuMemcpyHtoDAsync(U)") ||
      !check(im.cu.cuEventRecord(ev1, im.stream), "cuEventRecord(ev1)")) {
    destroyEvents();
    return false;
  }

  const uint64_t gridX64 = (cells + M1_BLOCK_SIZE - 1) / M1_BLOCK_SIZE;
  if (gridX64 > 0x7FFFFFFFULL) {
    err = "Grid block count exceeds CUDA gridDim.x limit";
    destroyEvents();
    return false;
  }
  const unsigned int gridX = static_cast<unsigned int>(gridX64);

  auto launchPressure = [&](CUdeviceptr dU, uint64_t step, int writeP) -> bool {
    unsigned long long uCells = cells;
    unsigned long long uStep = step;
    int wp = writeP;
    void* args[] = {&dU, &im.dP, &uCells, &uStep, &wp, &im.dErr};
    return check(
        im.cu.cuLaunchKernel(im.fnPressure, gridX, 1, 1, M1_BLOCK_SIZE, 1, 1, 0, im.stream, args, nullptr),
        "cuLaunchKernel(m1_pressure_and_validate)");
  };

  // Validate step 0 (and precompute P if activeSimulation).
  if (!launchPressure(im.dUa, 0ULL, activeSimulation ? 1 : 0)) {
    destroyEvents();
    return false;
  }

  CUdeviceptr dCur = im.dUa;
  if (activeSimulation) {
    const double cx = (cfg.nx > 1) ? (cfg.dt / cfg.dx) : 0.0;
    const double cy = (cfg.ny > 1) ? (cfg.dt / cfg.dy) : 0.0;
    const double cz = (cfg.nz > 1) ? (cfg.dt / cfg.dz) : 0.0;
    const double centerWeight = 1.0 - (cx + cy + cz);
    const double wx = 0.5 * cx;
    const double wy = 0.5 * cy;
    const double wz = 0.5 * cz;

    // Periodic stream sync batching prevents Windows WDDM TDR (~2s GPU timeout)
    // and exits early if an intermediate step becomes non-realizable.
    const uint64_t syncBatch = std::max<uint64_t>(16ULL, std::min<uint64_t>(1024ULL, 32000000ULL / cells));

    for (uint64_t s = 0; s < cfg.steps; ++s) {
      CUdeviceptr dIn = (s % 2 == 0) ? im.dUa : im.dUb;
      CUdeviceptr dOut = (s % 2 == 0) ? im.dUb : im.dUa;

      unsigned long long unx = cfg.nx, uny = cfg.ny, unz = cfg.nz, ucells = cells;
      double cw = centerWeight, dwx = wx, dwy = wy, dwz = wz;
      void* stepArgs[] = {&dIn, &im.dP, &dOut, &unx, &uny, &unz, &ucells, &cw, &dwx, &dwy, &dwz, &im.dErr};
      if (!check(
              im.cu.cuLaunchKernel(im.fnStep, gridX, 1, 1, M1_BLOCK_SIZE, 1, 1, 0, im.stream, stepArgs, nullptr),
              "cuLaunchKernel(m1_rusanov_step)")) {
        destroyEvents();
        return false;
      }

      const int writeP = (s + 1 < cfg.steps) ? 1 : 0;
      if (!launchPressure(dOut, s + 1, writeP)) {
        destroyEvents();
        return false;
      }
      dCur = dOut;

      if ((s + 1) % syncBatch == 0 && (s + 1) < cfg.steps) {
        M1ErrorRecord rec{};
        if (!check(im.cu.cuMemcpyDtoHAsync_v2(&rec, im.dErr, sizeof(rec), im.stream), "cuMemcpyDtoHAsync(dErr)") ||
            !check(im.cu.cuStreamSynchronize(im.stream), "cuStreamSynchronize")) {
          destroyEvents();
          return false;
        }
        if (rec.status != 0) {
          CUdeviceptr dFail = (rec.step % 2 == 0) ? im.dUa : im.dUb;
          double vals[4] = {};
          for (int q = 0; q < 4; ++q) {
            im.cu.cuMemcpyDtoH_v2(&vals[q], dFail + (static_cast<uint64_t>(q) * cells + rec.cell) * sizeof(double), sizeof(double));
          }
          const uint64_t nyz = cfg.ny * cfg.nz;
          const uint64_t ci = rec.cell / nyz;
          const uint64_t rem = rec.cell % nyz;
          const uint64_t cj = rem / cfg.nz;
          const uint64_t ck = rem % cfg.nz;
          const char* reason = (rec.status == 1) ? "non-finite component"
                             : (rec.status == 2) ? "non-positive energy E <= 0"
                                                 : "superluminal flux |F| > E";
          std::ostringstream oss;
          oss.precision(17);
          oss << "Invalid radiation state (" << reason << ") at step " << rec.step << ", cell " << rec.cell
              << " (" << ci << ", " << cj << ", " << ck << "): E=" << vals[0]
              << ", Fx=" << vals[1] << ", Fy=" << vals[2] << ", Fz=" << vals[3];
          err = oss.str();
          destroyEvents();
          return false;
        }
      }
    }
  }

  if (!check(im.cu.cuEventRecord(ev2, im.stream), "cuEventRecord(ev2)")) {
    destroyEvents();
    return false;
  }

  // Always check final error record BEFORE copying into outSoa!
  M1ErrorRecord rec{};
  if (!check(im.cu.cuMemcpyDtoHAsync_v2(&rec, im.dErr, sizeof(rec), im.stream), "cuMemcpyDtoHAsync(dErr)") ||
      !check(im.cu.cuStreamSynchronize(im.stream), "cuStreamSynchronize")) {
    destroyEvents();
    return false;
  }

  if (rec.status != 0) {
    CUdeviceptr dFail = (rec.step % 2 == 0) ? im.dUa : im.dUb;
    double vals[4] = {};
    for (int q = 0; q < 4; ++q) {
      im.cu.cuMemcpyDtoH_v2(&vals[q], dFail + (static_cast<uint64_t>(q) * cells + rec.cell) * sizeof(double), sizeof(double));
    }
    const uint64_t nyz = cfg.ny * cfg.nz;
    const uint64_t ci = rec.cell / nyz;
    const uint64_t rem = rec.cell % nyz;
    const uint64_t cj = rem / cfg.nz;
    const uint64_t ck = rem % cfg.nz;
    const char* reason = (rec.status == 1) ? "non-finite component"
                       : (rec.status == 2) ? "non-positive energy E <= 0"
                                           : "superluminal flux |F| > E";
    std::ostringstream oss;
    oss.precision(17);
    oss << "Invalid radiation state (" << reason << ") at step " << rec.step << ", cell " << rec.cell
        << " (" << ci << ", " << cj << ", " << ck << "): E=" << vals[0]
        << ", Fx=" << vals[1] << ", Fy=" << vals[2] << ", Fz=" << vals[3];
    err = oss.str();
    destroyEvents();
    return false;
  }

  if (!check(im.cu.cuMemcpyDtoHAsync_v2(outSoa, dCur, uBytes, im.stream), "cuMemcpyDtoHAsync(U)") ||
      !check(im.cu.cuEventRecord(ev3, im.stream), "cuEventRecord(ev3)") ||
      !check(im.cu.cuEventSynchronize(ev3), "cuEventSynchronize(ev3)")) {
    destroyEvents();
    return false;
  }

  float h2dMs = 0.0f, kernelMs = 0.0f, d2hMs = 0.0f;
  im.cu.cuEventElapsedTime(&h2dMs, ev0, ev1);
  im.cu.cuEventElapsedTime(&kernelMs, ev1, ev2);
  im.cu.cuEventElapsedTime(&d2hMs, ev2, ev3);
  destroyEvents();

  if (timing) {
    *timing = info_;
    timing->h2dMs = static_cast<double>(h2dMs);
    timing->kernelMs = static_cast<double>(kernelMs);
    timing->d2hMs = static_cast<double>(d2hMs);
  }
  return true;
}

}  // namespace orbcraft::radiation_cuda
