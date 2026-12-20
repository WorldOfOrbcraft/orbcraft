"""CUDA FP64 direct-sum softened gravity: driver API + NVRTC through ctypes, no toolkit, no extra packages beyond numpy.

    python direct_gravity.py info                      device, NVRTC and compile report
    python direct_gravity.py selftest [--n 4096]       GPU against a NumPy float64 reference (and a pairwise-once port of the TS loop)
    python direct_gravity.py bench [--n 20000 ...]     warmed timings, no TypeScript involved
    python direct_gravity.py serve                     framed binary protocol on stdio, used by host.ts

Law (identical to `directGravity` of src/physics/impact/treeGravity.ts): s = |dr|^2 + eps^2, a_i = -sum_j G m_j dr s^-3/2,
phi_i = -sum_{j != i} G m_j s^-1/2, eps = SOFTENING_PER_H * h = 0.5 h, passed in as softening metres.
"""
from __future__ import annotations

import ctypes
import glob
import json
import os
import struct
import sys
import time
from ctypes import byref, c_char_p, c_double, c_float, c_int, c_size_t, c_uint, c_void_p

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
KERNEL = os.path.join(HERE, "direct_gravity.cu")
BS = 128


class CudaError(RuntimeError):
    pass


# ---------------------------------------------------------------- libraries

def _site_lib_dirs() -> list[str]:
    """Folders of pip packages that ship NVRTC (found by path, never imported)."""
    out: list[str] = []
    for root in {p for p in sys.path if p and os.path.isdir(p)}:
        out += glob.glob(os.path.join(root, "torch", "lib"))
        out += glob.glob(os.path.join(root, "nvidia", "cuda_nvrtc", "bin"))
        out += glob.glob(os.path.join(root, "nvidia", "cuda_nvrtc", "lib"))
    return out


def find_nvrtc() -> str:
    """ORBCRAFT_NVRTC, then CUDA_PATH, then pip package folders, then the loader path. Newest version first."""
    names = ("nvrtc64_*.dll", "libnvrtc.so*") if os.name == "nt" else ("libnvrtc.so*",)
    env = os.environ.get("ORBCRAFT_NVRTC")
    if env and os.path.isfile(env):
        return env
    dirs = []
    if os.environ.get("CUDA_PATH"):
        dirs += [os.path.join(os.environ["CUDA_PATH"], "bin"), os.path.join(os.environ["CUDA_PATH"], "lib64")]
    dirs += _site_lib_dirs()
    found = []
    for d in dirs:
        for pat in names:
            found += [p for p in glob.glob(os.path.join(d, pat)) if "builtins" not in os.path.basename(p) and ".alt." not in p]
    if not found:
        raise CudaError("NVRTC not found: set ORBCRAFT_NVRTC to nvrtc64_*.dll / libnvrtc.so")
    return sorted(found)[-1]


def _load_driver():
    return ctypes.CDLL("nvcuda.dll" if os.name == "nt" else "libcuda.so.1")


def _load_nvrtc():
    path = find_nvrtc()
    if os.name == "nt":
        d = os.path.dirname(path)  # nvrtc-builtins sits beside it and is found through the plain search path
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
    return ctypes.CDLL(path), path


# ---------------------------------------------------------------- solver

class DirectGravityCuda:
    """Device-resident solver. Construct once (CUDA context + NVRTC compile); call `run` many times."""

    def __init__(self, exact: bool = False, device: int = 0):
        t0 = time.perf_counter()
        self.cu = _load_driver()
        self._check(self.cu.cuInit(0), "cuInit")
        dev = c_int()
        self._check(self.cu.cuDeviceGet(byref(dev), device), "cuDeviceGet")
        name = ctypes.create_string_buffer(128)
        self.cu.cuDeviceGetName(name, 128, dev)
        self.name = name.value.decode()

        def attr(a: int) -> int:
            v = c_int()
            self._check(self.cu.cuDeviceGetAttribute(byref(v), a, dev), "cuDeviceGetAttribute")
            return v.value
        self.cc = (attr(75), attr(76))
        self.sms = attr(16)
        self.cu.cuDeviceTotalMem_v2.argtypes = [ctypes.POINTER(c_size_t), c_int]
        mem = c_size_t()
        self.cu.cuDeviceTotalMem_v2(byref(mem), dev)
        self.memory_bytes = mem.value
        self.ctx = c_void_p()
        self._check(self.cu.cuDevicePrimaryCtxRetain(byref(self.ctx), dev), "cuDevicePrimaryCtxRetain")
        self._check(self.cu.cuCtxSetCurrent(self.ctx), "cuCtxSetCurrent")
        self.exact = exact
        t1 = time.perf_counter()
        self.compile_info = self._build()
        t2 = time.perf_counter()
        self._bufs: dict[str, tuple[c_void_p, int]] = {}
        self.setup_ms = {"context": (t1 - t0) * 1e3, "compile": (t2 - t1) * 1e3, "total": (t2 - t0) * 1e3}

    # -- helpers
    def _check(self, code: int, what: str) -> None:
        if code:
            msg = c_char_p()
            self.cu.cuGetErrorString(code, byref(msg))
            raise CudaError(f"{what} failed: {code} {msg.value.decode() if msg.value else ''}")

    def _build(self) -> dict:
        nv, path = _load_nvrtc()
        major, minor = c_int(), c_int()
        nv.nvrtcVersion(byref(major), byref(minor))
        src = open(KERNEL, "rb").read()
        sm = self.cc[0] * 10 + self.cc[1]
        attempts = [(f"sm_{sm}", True)] + [(f"compute_{a}", False) for a in (90, 80, 75)]
        log = ""
        for arch, cubin in attempts:
            prog = c_void_p()
            nv.nvrtcCreateProgram(byref(prog), src, b"direct_gravity.cu", 0, None, None)
            opts = [f"--gpu-architecture={arch}".encode(), b"--std=c++17", f"-DBS={BS}".encode()]
            if self.exact:
                opts.append(b"-DEXACT")
            arr = (c_char_p * len(opts))(*opts)
            rc = nv.nvrtcCompileProgram(prog, len(opts), arr)
            size = c_size_t()
            nv.nvrtcGetProgramLogSize(prog, byref(size))
            buf = ctypes.create_string_buffer(size.value)
            nv.nvrtcGetProgramLog(prog, buf)
            log = buf.value.decode(errors="replace")
            if rc == 0:
                get_size, get = (nv.nvrtcGetCUBINSize, nv.nvrtcGetCUBIN) if cubin else (nv.nvrtcGetPTXSize, nv.nvrtcGetPTX)
                get_size(prog, byref(size))
                image = ctypes.create_string_buffer(size.value)
                get(prog, image)
                nv.nvrtcDestroyProgram(byref(prog))
                self.module = c_void_p()
                self._check(self.cu.cuModuleLoadData(byref(self.module), image), "cuModuleLoadData")
                self.k_partial, self.k_reduce = c_void_p(), c_void_p()
                self._check(self.cu.cuModuleGetFunction(byref(self.k_partial), self.module, b"direct_partial"), "get direct_partial")
                self._check(self.cu.cuModuleGetFunction(byref(self.k_reduce), self.module, b"direct_reduce"), "get direct_reduce")
                return {"nvrtc": path, "nvrtcVersion": f"{major.value}.{minor.value}", "target": arch,
                        "image": "cubin" if cubin else "ptx", "exact": self.exact, "log": log.strip()}
            nv.nvrtcDestroyProgram(byref(prog))
        raise CudaError("NVRTC compile failed for every target:\n" + log)

    def _buf(self, key: str, nbytes: int) -> c_void_p:
        cur = self._bufs.get(key)
        if cur and cur[1] >= nbytes:
            return cur[0]
        if cur:
            self.cu.cuMemFree_v2(cur[0])
        p = c_void_p()
        self._check(self.cu.cuMemAlloc_v2(byref(p), c_size_t(max(nbytes, 8))), f"cuMemAlloc({nbytes})")
        self._bufs[key] = (p, nbytes)
        return p

    def _event(self) -> c_void_p:
        e = c_void_p()
        self._check(self.cu.cuEventCreate(byref(e), 0), "cuEventCreate")
        return e

    def _ms(self, a: c_void_p, b: c_void_p) -> float:
        self._check(self.cu.cuEventSynchronize(b), "cuEventSynchronize")
        t = c_float()
        self._check(self.cu.cuEventElapsedTime(byref(t), a, b), "cuEventElapsedTime")
        return t.value

    def _launch(self, fn, grid, block, args) -> None:
        holders = []
        for a in args:
            holders.append(a)
        ptrs = (c_void_p * len(holders))(*[ctypes.cast(ctypes.pointer(h), c_void_p) for h in holders])
        self._check(self.cu.cuLaunchKernel(fn, grid[0], grid[1], grid[2], block[0], block[1], block[2], 0, None, ptrs, None), "cuLaunchKernel")

    def plan(self, n: int) -> tuple[int, int, int]:
        """(padded n, slices of the j range, j-chunk). Enough blocks to fill the SMs even for small n."""
        npad = -(-n // BS) * BS
        tiles = npad // BS
        splits = max(1, min(tiles, -(-self.sms * 8 // tiles)))
        chunk = -(-tiles // splits) * BS
        splits = -(-npad // chunk)
        return npad, splits, chunk

    # -- API
    def run(self, x, y, z, m, gravity: float, softening_m: float, potential: bool = True, repeat: int = 1) -> dict:
        """Accelerations (n, 3) m/s^2 and, if asked, potentials (n,) J/kg. `repeat` re-launches the kernels on resident
        data to time the warmed device cost; the output is that of the last launch (identical every time)."""
        t0 = time.perf_counter()
        x, y, z, m = (np.ascontiguousarray(a, dtype=np.float64) for a in (x, y, z, m))
        n = x.shape[0]
        if not (n and y.shape[0] == n and z.shape[0] == n and m.shape[0] == n):
            raise ValueError("x, y, z, m must be non-empty and equal in length")
        if not (np.isfinite(x).all() and np.isfinite(y).all() and np.isfinite(z).all()) or not (np.isfinite(m).all() and (m > 0).all()):
            raise ValueError("non-finite position or non-positive mass")
        if not (np.isfinite(gravity) and gravity >= 0 and np.isfinite(softening_m) and softening_m > 0):
            raise ValueError("gravity must be finite >= 0 and softening > 0")
        npad, splits, chunk = self.plan(n)
        packed = np.zeros((npad, 4), dtype=np.float64)
        packed[:n, 0], packed[:n, 1], packed[:n, 2], packed[:n, 3] = x, y, z, gravity * m  # (G*m_j) as in the reference
        d_in = self._buf("in", packed.nbytes)
        d_part = self._buf("part", splits * n * 32)
        d_acc = self._buf("acc", n * 24)
        d_pot = self._buf("pot", n * 8)
        acc = np.empty((n, 3), dtype=np.float64)
        phi = np.empty(n, dtype=np.float64)
        e = [self._event() for _ in range(6)]
        self.cu.cuEventRecord(e[0], None)
        self._check(self.cu.cuMemcpyHtoD_v2(d_in, packed.ctypes.data_as(c_void_p), c_size_t(packed.nbytes)), "H2D")
        self.cu.cuEventRecord(e[1], None)
        args_p = [d_in, d_part, c_int(n), c_int(npad), c_int(chunk), c_double(softening_m * softening_m), c_int(1 if potential else 0)]
        args_r = [d_part, d_acc, d_pot, c_int(n), c_int(splits)]
        grid_p, grid_r = ((npad // BS, splits, 1)), ((n + 127) // 128, 1, 1)
        for _ in range(max(1, repeat)):
            if gravity > 0:
                self._launch(self.k_partial, grid_p, (BS, 1, 1), args_p)
            else:  # G = 0 disables gravity: reference output is all zero
                self._check(self.cu.cuMemsetD8_v2(d_part, 0, c_size_t(splits * n * 32)), "memset")
            self._launch(self.k_reduce, grid_r, (128, 1, 1), args_r)
        self.cu.cuEventRecord(e[2], None)
        self._check(self.cu.cuMemcpyDtoH_v2(acc.ctypes.data_as(c_void_p), d_acc, c_size_t(acc.nbytes)), "D2H acc")
        if potential:
            self._check(self.cu.cuMemcpyDtoH_v2(phi.ctypes.data_as(c_void_p), d_pot, c_size_t(phi.nbytes)), "D2H phi")
        self.cu.cuEventRecord(e[3], None)
        h2d, kern, d2h = self._ms(e[0], e[1]), self._ms(e[1], e[2]), self._ms(e[2], e[3])
        for ev in e:
            self.cu.cuEventDestroy_v2(ev)
        wall = (time.perf_counter() - t0) * 1e3
        out = {"acceleration": acc, "timing": {"h2dMs": h2d, "kernelMsTotal": kern, "kernelMs": kern / max(1, repeat), "d2hMs": d2h,
                                               "wallMs": wall, "repeat": max(1, repeat), "splits": splits, "blocks": (npad // BS) * splits}}
        if potential:
            out["potentialJkg"] = phi
            out["potentialEnergyJ"] = float(0.5 * np.sum(m * phi))  # = -sum over pairs G m_i m_j / sqrt(r^2 + eps^2)
        else:
            out["potentialJkg"] = None
            out["potentialEnergyJ"] = None
        return out

    def info(self) -> dict:
        return {"device": self.name, "computeCapability": f"{self.cc[0]}.{self.cc[1]}", "multiprocessors": self.sms,
                "memoryBytes": self.memory_bytes, "setupMs": self.setup_ms, "compile": self.compile_info}


# ---------------------------------------------------------------- references (CPU, float64)

def reference_numpy(x, y, z, m, g, eps):
    """Row-blocked NumPy all-pairs sum with the same law: the independent CPU check for the selftest."""
    n = len(x)
    acc = np.zeros((n, 3))
    phi = np.zeros(n)
    e2 = eps * eps
    gm = g * m
    step = max(1, 4_000_000 // n)
    for a in range(0, n, step):
        b = min(n, a + step)
        dx, dy, dz = x[a:b, None] - x[None, :], y[a:b, None] - y[None, :], z[a:b, None] - z[None, :]
        s = dx * dx + dy * dy + dz * dz + e2
        inv = 1.0 / np.sqrt(s)
        k = gm[None, :] * inv / s
        acc[a:b] = -np.stack([(k * dx).sum(1), (k * dy).sum(1), (k * dz).sum(1)], axis=1)
        w = gm[None, :] * inv
        w[np.arange(b - a), np.arange(a, b)] = 0.0
        phi[a:b] = -w.sum(1)
    return acc, phi


def random_cluster(n: int, seed: int = 7):
    """Same recipe as the TS unit tests' `cluster`: ball of about 1e5 m, masses 0.5-1.5e19 kg, G = 6.674e-11, h = 2000 m."""
    r = np.random.default_rng(seed)
    pos = (r.random((n, 3)) + r.random((n, 3)) + r.random((n, 3)) - 1.5) * 1e5
    mass = 1e19 * (0.5 + r.random(n))
    return pos[:, 0].copy(), pos[:, 1].copy(), pos[:, 2].copy(), mass, 6.674e-11, 0.5 * 2000.0


def errors(acc, ref):
    rms = float(np.sqrt(np.mean(np.sum(ref * ref, axis=1))))
    d = np.linalg.norm(acc - ref, axis=1)
    return {"worstOverRms": float(d.max() / rms), "rmsOverRms": float(np.sqrt(np.mean(d * d)) / rms)}


# ---------------------------------------------------------------- CLI / server

def _selftest(n: int, exact: bool) -> int:
    s = DirectGravityCuda(exact=exact)
    x, y, z, m, g, eps = random_cluster(n)
    r = s.run(x, y, z, m, g, eps)
    ref_a, ref_p = reference_numpy(x, y, z, m, g, eps)
    ea = errors(r["acceleration"], ref_a)
    ep = float(np.max(np.abs(r["potentialJkg"] - ref_p)) / np.max(np.abs(ref_p)))
    ee = abs(r["potentialEnergyJ"] - 0.5 * np.sum(m * ref_p)) / abs(0.5 * np.sum(m * ref_p))
    checks = {"n": n, "exact": exact, "acceleration": ea, "potentialWorstRel": ep, "energyRel": float(ee)}
    # edge cases: G = 0, a close pair (separation << eps), one body
    z0 = s.run(x, y, z, m, 0.0, eps)["acceleration"]
    checks["gravityZeroAllZero"] = bool(np.all(z0 == 0.0))
    one = s.run(np.array([1.0]), np.array([2.0]), np.array([3.0]), np.array([5.0]), g, eps)
    checks["singleBody"] = {"acc": one["acceleration"].tolist(), "phi": one["potentialJkg"].tolist()}
    pair = s.run(np.array([0.0, 1.0]), np.zeros(2), np.zeros(2), np.array([1e22, 2e22]), g, 100.0)
    ra, _ = reference_numpy(np.array([0.0, 1.0]), np.zeros(2), np.zeros(2), np.array([1e22, 2e22]), g, 100.0)
    checks["closePairRel"] = float(np.max(np.abs(pair["acceleration"] - ra)) / np.max(np.abs(ra)))
    again = s.run(x, y, z, m, g, eps)
    checks["deterministic"] = bool(np.array_equal(again["acceleration"], r["acceleration"]))
    for bad in ({"m": m * 0.0}, {"eps": 0.0}):
        try:
            s.run(x, y, z, bad.get("m", m), g, bad.get("eps", eps))
            checks["rejects_" + next(iter(bad))] = False
        except ValueError:
            checks["rejects_" + next(iter(bad))] = True
    print(json.dumps(checks, indent=1))
    ok = ea["worstOverRms"] < 1e-12 and ep < 1e-12 and ee < 1e-12 and checks["gravityZeroAllZero"] and checks["deterministic"] and checks["closePairRel"] < 1e-12
    print("selftest", "PASS" if ok else "FAIL")
    return 0 if ok else 1


def _read(f, k):
    b = f.read(k)
    if len(b) != k:
        raise EOFError
    return b


def serve() -> None:
    sin, sout = sys.stdin.buffer, sys.stdout.buffer
    solver: DirectGravityCuda | None = None

    def reply(head: dict, body: bytes = b"") -> None:
        h = json.dumps(head).encode()
        sout.write(struct.pack("<II", len(h), len(body)) + h + body)
        sout.flush()
    while True:
        try:
            hl, bl = struct.unpack("<II", _read(sin, 8))
        except EOFError:
            return
        head = json.loads(_read(sin, hl))
        body = _read(sin, bl)
        try:
            op = head["op"]
            if op in ("init", "run") and (solver is None or solver.exact != bool(head.get("exact", False))):
                solver = DirectGravityCuda(exact=bool(head.get("exact", False)))
            if op == "init":
                reply({"ok": True, **solver.info()})
            elif op == "run":
                n = int(head["n"])
                a = np.frombuffer(body, dtype=np.float64, count=4 * n).reshape(4, n)
                want = bool(head.get("potential", True))
                r = solver.run(a[0], a[1], a[2], a[3], float(head["gravity"]), float(head["softeningM"]), want, int(head.get("repeat", 1)))
                out = r["acceleration"].tobytes() + (r["potentialJkg"].tobytes() if want else b"")
                reply({"ok": True, "n": n, "potential": want, "potentialEnergyJ": r["potentialEnergyJ"], "timing": r["timing"]}, out)
            elif op == "quit":
                reply({"ok": True})
                return
            else:
                reply({"ok": False, "error": f"unknown op {op}"})
        except Exception as ex:  # report, stay alive
            reply({"ok": False, "error": f"{type(ex).__name__}: {ex}"})


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "info"
    opt = {argv[i]: argv[i + 1] for i in range(2, len(argv) - 1) if argv[i].startswith("--")}
    exact = "--exact" in argv
    if cmd == "serve":
        serve()
        return 0
    if cmd == "info":
        print(json.dumps(DirectGravityCuda(exact=exact).info(), indent=1))
        return 0
    if cmd == "selftest":
        return _selftest(int(opt.get("--n", 4096)), exact)
    if cmd == "bench":
        s = DirectGravityCuda(exact=exact)
        for n in [int(v) for v in opt.get("--n", "2000,5000,10000,20000,50000").split(",")]:
            x, y, z, m, g, eps = random_cluster(n)
            s.run(x, y, z, m, g, eps)  # warm
            r = s.run(x, y, z, m, g, eps, repeat=int(opt.get("--repeat", 10)))
            t = r["timing"]
            print(f"n={n:>7} exact={exact} kernel {t['kernelMs']:.3f} ms  h2d {t['h2dMs']:.3f}  d2h {t['d2hMs']:.3f}  wall {t['wallMs']:.2f}  "
                  f"{n * (n - 1) / (t['kernelMs'] * 1e-3) / 1e9:.2f} Gpair/s (ordered)")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
