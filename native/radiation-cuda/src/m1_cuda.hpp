#pragma once

#include <cstdint>
#include <string>

namespace orbcraft::radiation_cuda {

struct M1Config {
  uint64_t nx = 0;
  uint64_t ny = 0;
  uint64_t nz = 0;
  double dx = 0.0;
  double dy = 0.0;
  double dz = 0.0;
  double dt = 0.0;
  uint64_t steps = 0;
};

struct M1Timing {
  std::string device;
  int ccMajor = 0;
  int ccMinor = 0;
  int driverVersion = 0;
  int multiprocessors = 0;
  std::string imageKind;   // "cubin" or "ptx"
  std::string target;      // e.g. "sm_120", "compute_120"
  double setupMs = 0.0;
  double h2dMs = 0.0;
  double kernelMs = 0.0;
  double d2hMs = 0.0;
};

bool validateConfig(const M1Config& cfg, uint64_t& outCells, std::string& err);

class M1PeriodicCuda {
 public:
  M1PeriodicCuda() = default;
  ~M1PeriodicCuda();

  M1PeriodicCuda(const M1PeriodicCuda&) = delete;
  M1PeriodicCuda& operator=(const M1PeriodicCuda&) = delete;

  bool init(std::string& err);

  // Runs `cfg.steps` steps GPU-resident on `inSoa` (4 * cells f64 SoA [E, Fx, Fy, Fz])
  // and writes the final state into `outSoa` (may alias `inSoa`).
  // On error, `outSoa` is left untouched (unless aliasing `inSoa`, in which case GPU error prevents overwrite).
  bool run(const M1Config& cfg, const double* inSoa, double* outSoa, M1Timing* timing, std::string& err);

  const M1Timing& deviceInfo() const { return info_; }

 private:
  struct Impl;
  Impl* impl_ = nullptr;
  M1Timing info_;
};

}  // namespace orbcraft::radiation_cuda
