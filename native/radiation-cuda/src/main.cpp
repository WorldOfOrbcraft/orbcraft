#include "m1_cuda.hpp"

#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

namespace {

bool parseU64(const char* s, uint64_t& out) {
  if (!s || *s == '\0') return false;
  for (const char* p = s; *p; ++p) {
    if (*p < '0' || *p > '9') return false;
  }
  char* end = nullptr;
  errno = 0;
  unsigned long long v = std::strtoull(s, &end, 10);
  if (errno == ERANGE || end == s || *end != '\0') return false;
  out = static_cast<uint64_t>(v);
  return true;
}

bool parseF64(const char* s, double& out) {
  if (!s || *s == '\0') return false;
  char* end = nullptr;
  errno = 0;
  double v = std::strtod(s, &end);
  if (errno == ERANGE && (v == HUGE_VAL || v == -HUGE_VAL)) return false;
  if (end == s || *end != '\0') return false;
  out = v;
  return true;
}

bool isLittleEndian() {
  const uint16_t x = 1;
  return *reinterpret_cast<const uint8_t*>(&x) == 1;
}

void printUsage() {
  std::cerr << "Usage: m1-cuda.exe <input.bin> <output.bin> <nx> <ny> <nz> <dx> <dy> <dz> <dt> <steps>\n";
}

}  // namespace

int main(int argc, char** argv) {
  if (!isLittleEndian()) {
    std::cerr << "Error: host is not little-endian\n";
    return 1;
  }
  if (argc != 11) {
    std::cerr << "Error: expected 10 arguments, got " << (argc - 1) << "\n";
    printUsage();
    return 1;
  }

  const char* inputPath = argv[1];
  const char* outputPath = argv[2];

  orbcraft::radiation_cuda::M1Config cfg;
  if (!parseU64(argv[3], cfg.nx) || !parseU64(argv[4], cfg.ny) || !parseU64(argv[5], cfg.nz)) {
    std::cerr << "Error: nx, ny, nz must be non-negative base-10 integers\n";
    return 1;
  }
  if (!parseF64(argv[6], cfg.dx) || !parseF64(argv[7], cfg.dy) || !parseF64(argv[8], cfg.dz) || !parseF64(argv[9], cfg.dt)) {
    std::cerr << "Error: dx, dy, dz, dt must be valid floating-point numbers\n";
    return 1;
  }
  if (!parseU64(argv[10], cfg.steps)) {
    std::cerr << "Error: steps must be a non-negative base-10 integer\n";
    return 1;
  }

  uint64_t cells = 0;
  std::string err;
  if (!orbcraft::radiation_cuda::validateConfig(cfg, cells, err)) {
    std::cerr << "Error: " << err << "\n";
    return 1;
  }

  const uint64_t expectedBytes = cells * 4ULL * sizeof(double);
  std::error_code fsEc;
  const std::filesystem::path inFsPath(inputPath);
  if (!std::filesystem::exists(inFsPath, fsEc)) {
    std::cerr << "Error: input file does not exist: " << inputPath << "\n";
    return 1;
  }
  const uint64_t actualBytes = std::filesystem::file_size(inFsPath, fsEc);
  if (fsEc) {
    std::cerr << "Error: failed to stat input file '" << inputPath << "': " << fsEc.message() << "\n";
    return 1;
  }
  if (actualBytes != expectedBytes) {
    std::cerr << "Error: input file size mismatch for '" << inputPath << "': expected " << expectedBytes
              << " bytes (4 * " << cells << " * 8), got " << actualBytes << " bytes\n";
    return 1;
  }

  std::vector<double> state;
  try {
    state.resize(static_cast<size_t>(cells * 4ULL));
  } catch (const std::bad_alloc&) {
    std::cerr << "Error: host memory allocation failed for " << expectedBytes << " bytes\n";
    return 1;
  }

  {
    std::ifstream ifs(inFsPath, std::ios::binary);
    if (!ifs) {
      std::cerr << "Error: failed to open input file: " << inputPath << "\n";
      return 1;
    }
    if (!ifs.read(reinterpret_cast<char*>(state.data()), static_cast<std::streamsize>(expectedBytes))) {
      std::cerr << "Error: failed to read " << expectedBytes << " bytes from input file: " << inputPath << "\n";
      return 1;
    }
  }

  const auto wall0 = std::chrono::steady_clock::now();
  orbcraft::radiation_cuda::M1PeriodicCuda solver;
  if (!solver.init(err)) {
    std::cerr << "Error: " << err << "\n";
    return 1;
  }

  orbcraft::radiation_cuda::M1Timing timing;
  if (!solver.run(cfg, state.data(), state.data(), &timing, err)) {
    std::cerr << "Error: " << err << "\n";
    return 1;
  }

  {
    std::ofstream ofs(std::filesystem::path(outputPath), std::ios::binary | std::ios::trunc);
    if (!ofs) {
      std::cerr << "Error: failed to open output file for writing: " << outputPath << "\n";
      return 1;
    }
    if (!ofs.write(reinterpret_cast<const char*>(state.data()), static_cast<std::streamsize>(expectedBytes))) {
      std::cerr << "Error: failed to write " << expectedBytes << " bytes to output file: " << outputPath << "\n";
      return 1;
    }
    ofs.flush();
    if (!ofs) {
      std::cerr << "Error: failed to flush output file: " << outputPath << "\n";
      return 1;
    }
  }
  const auto wall1 = std::chrono::steady_clock::now();

  char* tEnv = nullptr;
  size_t tLen = 0;
  if (_dupenv_s(&tEnv, &tLen, "ORBCRAFT_M1_CUDA_TIMING") == 0 && tEnv != nullptr) {
    const bool printTiming = (std::strcmp(tEnv, "1") == 0);
    std::free(tEnv);
    if (printTiming) {
      const double wallMs = std::chrono::duration<double, std::milli>(wall1 - wall0).count();
      std::cout << "{\"device\":\"" << timing.device << "\",\"cc\":\"" << timing.ccMajor << "." << timing.ccMinor
                << "\",\"driver\":" << timing.driverVersion
                << ",\"sms\":" << timing.multiprocessors
                << ",\"image\":\"" << timing.imageKind << "\",\"target\":\"" << timing.target
                << "\",\"cells\":" << cells << ",\"steps\":" << cfg.steps
                << ",\"setupMs\":" << timing.setupMs
                << ",\"h2dMs\":" << timing.h2dMs
                << ",\"kernelMs\":" << timing.kernelMs
                << ",\"d2hMs\":" << timing.d2hMs
                << ",\"wallMs\":" << wallMs << "}\n";
    }
  }
  return 0;
}
