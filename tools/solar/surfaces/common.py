"""Shared helpers for the Orbcraft solar surfaces pack (build.py / verify.py).

Nothing here touches files outside tools/solar/surfaces, .local/solar-source/surfaces (or the state directory named by
ORBCRAFT_SURFACES_WORK) and public/packs/solar/surfaces. Inputs are read-only.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import scipy.sparse as sp

TOOL_VERSION = "1.0.0"
# Bump when any resampling / encoding behaviour changes; forces a full rebuild.
ALGORITHM = "surfaces-1"

REPO = Path(__file__).resolve().parents[3]
SOURCE = REPO / ".local" / "solar-source"
# Build state and hash cache. ORBCRAFT_SURFACES_WORK points a run at another state directory (for example a copy) so a
# check or partial build does not touch the shared one.
WORK = Path(os.environ.get("ORBCRAFT_SURFACES_WORK") or SOURCE / "surfaces")
OUT = REPO / "public" / "packs" / "solar" / "surfaces"
TOOLS = Path(__file__).resolve().parent

# Directories under .local/solar-source scanned for <id>.json (id/naif/color/elevation).
DISCOVER = ["lunar-mars", "inner", "moons", "minor/out", "giants", "giants/out"]
# The Earth source lives in the read-only Worldoforbcraft site checkout.
EARTH_SITE_DEFAULT = Path("D:/repo/worldoforbcraft.github.io")

# A sidecar named `<id>.coverage.png` next to the source json is an explicit per-pixel observation mask
# (8-bit L, same size as the colour raster, 255 = observed, 0 = no data). Black is never inferred as missing.
MASK_SUFFIX = ".coverage.png"
COLOR_STEPS = [512, 2048, 4096, 8192]
ELEV_STEPS = [1024, 4096, 8192]
NODATA = -32768
WEBP_QUALITY = 90
WEBP_METHOD = 6
MAX_FILE_BYTES = 90 * 1000 * 1000  # < 90 MB per file (also below the 95 MiB hosting limit)
# Encoding of colour layers with no-data alpha: RGB under alpha 0 is bled from observed pixels, WebP `exact` keeps it, and
# masked colour sources are lossless when that stays under LOSSLESS_MAX_BYTES. Bumping this re-encodes only alpha layers.
ALPHA_ENCODING = "bleed-exact-1"
LOSSLESS_MAX_BYTES = 60 * 1000 * 1000
MAX_PIXELS_NOTE = "PIL decompression-bomb guard disabled for trusted local rasters"
# Optional static water coverage (Earth only): bare-gzip R8, 0 land, 255 water, between = exact area share of water.
# Levels are the colour widths among WATER_STEPS, so every water level has a colour level of the same width.
WATER_SOURCE = "earth.water.source.json"
WATER_STEPS = [512, 2048, 4096, 8192]
WATER_ENCODING = "r8-coverage-gzip-1"


def earth_site() -> Path:
    return Path(os.environ.get("ORBCRAFT_EARTH_SITE", str(EARTH_SITE_DEFAULT)))


# ---------------------------------------------------------------- hashing
def sha256_file(path: Path, cache: dict | None = None) -> str:
    st = path.stat()
    key = f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}"
    if cache is not None and key in cache:
        return cache[key]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(8 << 20):
            h.update(chunk)
    digest = h.hexdigest()
    if cache is not None:
        cache[key] = digest
    return digest


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_cache() -> dict:
    p = WORK / "hash-cache.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_cache(cache: dict) -> None:
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "hash-cache.json").write_text(json.dumps(cache, indent=0, sort_keys=True), encoding="utf-8")


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def write_json(path: Path, obj) -> None:
    write_atomic(path, (json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))


# ---------------------------------------------------------------- spec discovery
@dataclass
class Spec:
    id: str
    naif: int
    name: str
    color: dict
    elevation: dict | None
    json_path: Path
    root: Path  # directory that the color.file / elevation.file paths are relative to
    raw_dirs: list[Path] = field(default_factory=list)
    extra: dict = field(default_factory=dict)
    # Explicit observation mask beside the source json (`<id>.coverage.png`, L, 255 = observed, 0 = no data).
    mask_path: Path | None = None

    def color_path(self) -> Path:
        return self.root / self.color["file"]

    def elev_path(self) -> Path | None:
        return self.root / self.elevation["file"] if self.elevation else None


def _valid_spec(d) -> bool:
    return (isinstance(d, dict) and isinstance(d.get("id"), str) and isinstance(d.get("naif"), int)
            and isinstance(d.get("color"), dict) and isinstance(d["color"].get("file"), str))


def earth_spec() -> Spec | None:
    p = TOOLS / "earth.source.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    site = earth_site()
    if not site.is_dir():
        return None
    extra = {"evidence": d.get("evidence", {}), "earth": True, "clouds": d["clouds"]}
    wp = TOOLS / WATER_SOURCE
    if wp.is_file():
        w = json.loads(wp.read_text(encoding="utf-8"))
        if w.get("id") != d["id"] or not isinstance(w.get("water"), dict):
            raise ValueError(f"{wp.name} does not describe {d['id']} water")
        extra["water"], extra["water_json"] = w["water"], wp
    return Spec(id=d["id"], naif=d["naif"], name=d["name"], color=d["color"], elevation=d.get("elevation"),
                json_path=p, root=site, raw_dirs=[site], extra=extra)


def find_in(rel_dirs: list[str], name: str) -> Path | None:
    """First repo-relative directory holding `name`. Callers pin the file by size and hash."""
    for rel in rel_dirs:
        p = REPO / rel / name
        if p.is_file():
            return p
    return None


def water_input(spec: Spec) -> Path | None:
    w = spec.extra.get("water")
    return find_in(w["search"], w["file"]) if w else None


def water_levels(color_widths: list[int]) -> list[int]:
    return [s for s in WATER_STEPS if s in color_widths]


def discover(only: set[str] | None = None) -> tuple[list[Spec], list[str]]:
    """Find every <id>.json under DISCOVER dirs. Returns (specs, notes)."""
    specs: dict[str, Spec] = {}
    notes: list[str] = []
    for rel in DISCOVER:
        base = SOURCE / rel
        if not base.is_dir():
            continue
        for jp in sorted(base.glob("*.json")):
            try:
                d = json.loads(jp.read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                notes.append(f"{jp.relative_to(SOURCE)}: unreadable ({e}); skipped")
                continue
            if not _valid_spec(d):
                continue
            if only and d["id"] not in only:
                continue
            raw_dirs = [base / "raw", base.parent / "raw"] if rel.endswith("/out") else [base / "raw"]
            spec = Spec(d["id"], d["naif"], d.get("name", d["id"]), d["color"], d.get("elevation"), jp, base, raw_dirs)
            mp = base / f"{spec.id}{MASK_SUFFIX}"
            spec.mask_path = mp if mp.is_file() else None
            if spec.id in specs:
                notes.append(f"{jp.relative_to(SOURCE)}: id {spec.id} already provided by "
                             f"{specs[spec.id].json_path.relative_to(SOURCE)}; skipped")
                continue
            specs[spec.id] = spec
    e = earth_spec()
    if e is None:
        notes.append(f"earth: site checkout {earth_site()} not found; skipped")
    elif not only or "earth" in only:
        specs[e.id] = e
    by_naif: dict[int, str] = {}
    for s in list(specs.values()):
        if s.naif in by_naif:
            notes.append(f"{s.id}: naif {s.naif} duplicates {by_naif[s.naif]}; skipped")
            del specs[s.id]
        else:
            by_naif[s.naif] = s.id
    return sorted(specs.values(), key=lambda s: s.naif), notes


# ---------------------------------------------------------------- levels
def color_levels(width: int) -> list[int]:
    """512/2048/4096/8192 not above the source width; when the source is narrower than
    the next step, its (even) own width is the top level. Never upsamples."""
    top = width if width % 2 == 0 else width - 1
    if top > COLOR_STEPS[-1]:
        return list(COLOR_STEPS)
    levels = [s for s in COLOR_STEPS if s < top]
    levels.append(top)
    return levels


def elev_levels(width: int) -> list[int]:
    return [s for s in ELEV_STEPS if s <= width]


# ---------------------------------------------------------------- area resampling
def area_matrix(n_in: int, n_out: int, dtype=np.float32) -> sp.csr_matrix:
    """Exact area-overlap weights (rows sum to 1) using integer arithmetic.
    Input pixel i spans [i*n_out, (i+1)*n_out); output pixel j spans [j*n_in, (j+1)*n_in)."""
    rows, cols, vals = [], [], []
    for j in range(n_out):
        a, b = j * n_in, (j + 1) * n_in
        i0, i1 = a // n_out, -(-b // n_out)
        for i in range(i0, min(i1, n_in)):
            ov = min((i + 1) * n_out, b) - max(i * n_out, a)
            if ov > 0:
                rows.append(j)
                cols.append(i)
                vals.append(ov / n_in)
    return sp.csr_matrix((np.asarray(vals, dtype=dtype), (rows, cols)), shape=(n_out, n_in))


def area_resize(get_band, in_h: int, in_w: int, channels: int, out_h: int, out_w: int,
                dtype=np.float32, band_rows: int = 128) -> np.ndarray:
    """Separable exact area-average. get_band(y0, y1) -> (rows, in_w, channels) array.
    Streams row bands, so large rasters never need a float copy. Returns (out_h, out_w, channels)."""
    wx = area_matrix(in_w, out_w, dtype)
    wy = area_matrix(in_h, out_h, dtype).tocsc()
    acc = np.zeros((out_h, out_w * channels), dtype=dtype)
    for y0 in range(0, in_h, band_rows):
        y1 = min(in_h, y0 + band_rows)
        band = np.asarray(get_band(y0, y1), dtype=dtype)
        r = y1 - y0
        bt = np.ascontiguousarray(band.transpose(1, 0, 2)).reshape(in_w, r * channels)
        hb = (wx @ bt).reshape(out_w, r, channels).transpose(1, 0, 2).reshape(r, out_w * channels)
        acc += wy[:, y0:y1] @ hb
    return acc.reshape(out_h, out_w, channels)


# ---------------------------------------------------------------- misc
def level_height(w: int) -> int:
    assert w % 2 == 0
    return w // 2


def gunzip(data: bytes) -> bytes:
    return gzip.decompress(data)


def decoded_sha256(data: bytes) -> str:
    """SHA-256 of the decompressed bytes of a published .i16.gz (the raw little-endian int16 grid)."""
    return sha256_bytes(gzip.decompress(data))


def gzip_u8(arr: np.ndarray) -> bytes:
    """Bare gzip of a uint8 grid, row-major (no file name, mtime 0 -> deterministic, same settings as gzip_i16)."""
    import io
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, compresslevel=9, mtime=0) as g:
        g.write(np.ascontiguousarray(arr, dtype=np.uint8).tobytes())
    return buf.getvalue()


def gzip_i16(arr: np.ndarray) -> bytes:
    """Bare gzip of little-endian int16 (no file name, mtime 0 -> deterministic)."""
    import io
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, compresslevel=9, mtime=0) as g:
        g.write(np.ascontiguousarray(arr, dtype="<i2").tobytes())
    return buf.getvalue()


def rel_for_record(path: Path) -> str:
    """Repo-relative (or site-relative) path string for provenance; no machine-specific roots."""
    p = path.resolve()
    for base, label in ((REPO, ""), (earth_site().resolve(), "worldoforbcraft.github.io/")):
        try:
            return label + p.relative_to(base).as_posix()
        except ValueError:
            continue
    return p.name


def log(msg: str) -> None:
    print(msg, flush=True)


def find_raw(spec: Spec, download_url: str) -> Path | None:
    """Locate the downloaded source file (by URL basename) under the raw dirs, if present."""
    name = download_url.rsplit("/", 1)[-1]
    for rd in spec.raw_dirs:
        if not rd.is_dir():
            continue
        for p in rd.rglob(name):
            if p.is_file():
                return p
    return None


def psnr(mse: float, peak: float = 255.0) -> float:
    return float("inf") if mse <= 0 else 10.0 * math.log10(peak * peak / mse)


def ensure_pil() -> None:
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = None


if __name__ == "__main__":
    sys.exit("common.py is a library; run build.py or verify.py")
