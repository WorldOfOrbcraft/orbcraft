"""Normalize the downloaded Moon/Mars sources into Orbcraft's Solar intermediate grids.

Usage (from the repository root, after fetch.py):
    uv run --no-project --with numpy --with rasterio --with pillow \
        python -I tools/solar/lunar-mars/normalize.py [--out DIR] [--only moon|mars]

Output grid for every layer: equirectangular, body-fixed planetocentric,
east-positive longitude, 8192 x 4096 pixels unless the source is coarser
(never upsampled). Pixel (col, row) covers
    lon in [-180 + col*dx, -180 + (col+1)*dx],  lat in [90 - (row+1)*dy, 90 - row*dy]
so its centre is (-180 + (col+0.5)*dx, 90 - (row+0.5)*dy), dx = 360/W, dy = 180/H.
Resampling is exact area averaging (separable box integral with fractional
edge weights), so no value is invented and no source pixel is lost.

Elevation <id>.i16: little-endian signed 16-bit metres above the stated
reference surface, row-major north to south, -32768 = no data.
Colour <id>.png: 8-bit sRGB RGB.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
TARGET_W, TARGET_H = 8192, 4096
NODATA = -32768

NASA_MEDIA = "https://www.nasa.gov/nasa-brand-center/images-and-media/"
USGS_COPYRIGHT = "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits"
SVS_FAQ = "https://svs.gsfc.nasa.gov/help/"


# ---------------------------------------------------------------- resampling

def _box_axis1(values: np.ndarray, weights: np.ndarray | None, src0: float, src_step: float,
               out_edges: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Integrate rows of `values` (n_rows x n_src) over [out_edges[k], out_edges[k+1]].

    src0 is the coordinate of the left edge of source pixel 0, src_step the
    signed pixel size. Returns (sum, weight) per output cell, both float64.
    """
    n = values.shape[1]
    pos = (out_edges - src0) / src_step  # fractional source-pixel positions
    pos = np.clip(pos, 0.0, float(n))
    idx = np.minimum(np.floor(pos).astype(np.int64), n - 1)
    frac = pos - idx

    def integral(v: np.ndarray) -> np.ndarray:
        c = np.zeros((v.shape[0], n + 1), dtype=np.float64)
        np.cumsum(v, axis=1, out=c[:, 1:])
        return c[:, idx] + frac * v[:, idx]

    w = np.ones_like(values, dtype=np.float64) if weights is None else weights.astype(np.float64)
    vw = values.astype(np.float64) * w
    s = np.diff(integral(vw), axis=1)
    ww = np.diff(integral(w), axis=1)
    return s, ww


def area_resample(src: np.ndarray, valid: np.ndarray | None, x0: float, dx: float, y0: float,
                  dy: float, out_w: int, out_h: int, chunk: int = 256) -> tuple[np.ndarray, np.ndarray]:
    """Area-average src (H x W) onto the global -180..180 / 90..-90 grid.

    x0/y0 are the lon/lat of the outer edge of source pixel (0,0); dx>0, dy<0.
    Returns (mean float32, coverage fraction float32).
    """
    out_x = np.linspace(-180.0, 180.0, out_w + 1)
    out_y = np.linspace(90.0, -90.0, out_h + 1)
    h = src.shape[0]
    tmp_s = np.empty((h, out_w), dtype=np.float32)
    tmp_w = None if valid is None else np.empty((h, out_w), dtype=np.float32)
    for r in range(0, h, chunk):
        v = src[r:r + chunk]
        m = None if valid is None else valid[r:r + chunk]
        s, w = _box_axis1(v if m is None else np.where(m, v, 0), m, x0, dx, out_x)
        tmp_s[r:r + chunk] = s
        if tmp_w is not None:
            tmp_w[r:r + chunk] = w
    out_s = np.empty((out_h, out_w), dtype=np.float64)
    out_w_ = np.empty((out_h, out_w), dtype=np.float64)
    for c in range(0, out_w, chunk):
        s, ones = _box_axis1(tmp_s[:, c:c + chunk].T, None, y0, dy, out_y)
        out_s[:, c:c + chunk] = s.T
        if tmp_w is None:
            # Unmasked: weight integral = covered area (x extent already in tmp row units).
            xw = np.diff(np.clip((out_x[c:c + chunk + 1] - x0) / dx, 0, src.shape[1]))
            out_w_[:, c:c + chunk] = ones.T * xw[None, :]
        else:
            w, _ = _box_axis1(tmp_w[:, c:c + chunk].T, None, y0, dy, out_y)
            out_w_[:, c:c + chunk] = w.T
    # Cell area in source-pixel units, to turn the weight integral into a fraction.
    cell = (360.0 / out_w / dx) * (180.0 / out_h / -dy)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(out_w_ > 0, out_s / out_w_, np.nan)
    return mean.astype(np.float32), (out_w_ / cell).astype(np.float32)


def target_size(src_w: int, src_h: int, span_deg: float = 360.0) -> tuple[int, int]:
    """Largest 2:1 grid <= 8192x4096 that does not exceed source sampling."""
    ppd = min(src_w / span_deg, src_h * 2 / span_deg)
    w = TARGET_W
    while w / 360.0 > ppd + 1e-9 and w > 64:
        w //= 2
    return w, w // 2


# ---------------------------------------------------------------- writers

def write_i16(path: Path, metres: np.ndarray, coverage: np.ndarray | None) -> dict:
    out = np.rint(metres)
    bad = ~np.isfinite(out)
    if coverage is not None:
        bad |= coverage < 0.5
    out = np.clip(np.where(bad, NODATA, out), NODATA, 32767).astype("<i2")
    path.write_bytes(out.tobytes())
    good = out[out != NODATA]
    return {"min": int(good.min()), "max": int(good.max()), "nodata": int((out == NODATA).sum())}


def write_png(path: Path, rgb: np.ndarray) -> None:
    from PIL import Image
    Image.fromarray(rgb, "RGB").save(path, optimize=False, compress_level=6)


def load_sums(raw: Path) -> dict[str, str]:
    sums = {}
    for line in (raw / "SHA256SUMS").read_text().splitlines():
        d, n = line.split(maxsplit=1)
        sums[n.strip()] = d
    return sums


def source(key: str) -> dict:
    spec = json.loads((HERE / "sources.json").read_text(encoding="utf8"))
    return next(e for e in spec["files"] if e["key"] == key)


def georef(ds) -> tuple[float, float, float, float] | None:
    """Return (x0,dx,y0,dy) in degrees if the TIFF carries a usable transform."""
    t = ds.transform
    if t.is_identity or ds.crs is None:
        return None
    if ds.crs.is_geographic:
        return t.c, t.a, t.f, t.e
    # Projected simple cylindrical in metres: convert through the CRS radius.
    a = ds.crs.to_dict().get("R") or ds.crs.to_dict().get("a")
    if a is None:
        wkt = ds.crs.to_wkt()
        import re
        a = float(re.search(r'SPHEROID\["[^"]*",\s*([0-9.]+)', wkt).group(1))
    k = 180.0 / (np.pi * float(a))
    return t.c * k, t.a * k, t.f * k, t.e * k


# ---------------------------------------------------------------- bodies

def moon(raw: Path, out: Path, sums: dict[str, str], log: dict) -> dict:
    import rasterio
    meta: dict = {"id": "moon", "naif": 301, "name": "Moon"}

    c = source("moon-color")
    with rasterio.open(raw / c["file"]) as ds:
        log["moon.color.src"] = {"size": [ds.width, ds.height], "count": ds.count,
                                 "dtype": ds.dtypes[0], "crs": str(ds.crs), "transform": list(ds.transform)[:6]}
        data = ds.read()[:3]
    w, h = data.shape[2], data.shape[1]
    assert w == 2 * h, (w, h)
    # SVS: equirectangular, whole globe, centred on 0 deg longitude (no geotags).
    if (w, h) == (TARGET_W, TARGET_H):
        rgb8 = np.rint(data.astype(np.float64) / 257.0).astype(np.uint8) if data.dtype == np.uint16 else data.astype(np.uint8)
        rgb8 = np.moveaxis(rgb8, 0, -1)
    else:
        ow, oh = target_size(w, h)
        bands = []
        for b in data:
            m, _ = area_resample(b, None, -180.0, 360.0 / w, 90.0, -180.0 / h, ow, oh)
            bands.append(m)
        scale = 257.0 if data.dtype == np.uint16 else 1.0
        rgb8 = np.clip(np.rint(np.stack(bands, -1) / scale), 0, 255).astype(np.uint8)
    del data
    write_png(out / "moon.png", np.ascontiguousarray(rgb8))
    meta["color"] = {
        "file": "moon.png", "width": rgb8.shape[1], "height": rgb8.shape[0],
        "sourceUrl": c["page"], "downloadUrl": c["url"], "sha256": sums[c["file"]],
        "credit": "NASA's Scientific Visualization Studio (Ernie Wright, Noah Petro), CGI Moon Kit 2025 colour map; "
                  "from the LRO LROC WAC Hapke-normalized mosaic (NASA/GSFC/Arizona State University), "
                  "polar caps above 70 deg filled from LOLA LDAM laser albedo",
        "licenseUrl": SVS_FAQ,
        "description": "Natural-colour Moon from LROC WAC 643/566/415 nm bands, white-balanced and gamma-adjusted "
                       "to approximate human vision (SVS: optimized for aesthetics, not science). Latitudes beyond "
                       "+/-70 deg are monochrome LOLA albedo. Converted from 16-bit sRGB TIFF to 8-bit sRGB PNG "
                       "by round(v/257); geometry unchanged (source is already 8192x4096, centred on 0 deg).",
    }

    e = source("moon-elevation")
    with rasterio.open(raw / e["file"]) as ds:
        log["moon.elev.src"] = {"size": [ds.width, ds.height], "dtype": ds.dtypes[0], "crs": str(ds.crs),
                                "transform": list(ds.transform)[:6], "nodata": ds.nodata}
        g = georef(ds)
        v = ds.read(1)
    assert v.dtype == np.uint16 and v.shape[1] == 2 * v.shape[0], (v.dtype, v.shape)
    log["moon.elev.raw_range"] = [int(v.min()), int(v.max())]
    x0, dx, y0, dy = g if g else (-180.0, 360.0 / v.shape[1], 90.0, -180.0 / v.shape[0])
    log["moon.elev.georef"] = {"from_tiff": bool(g), "x0": x0, "dx": dx, "y0": y0, "dy": dy}
    metres = (v.astype(np.float32) - 20000.0) * 0.5  # SVS: half-metres offset by +20000
    del v
    ow, oh = target_size(metres.shape[1], metres.shape[0])
    m, cov = area_resample(metres, None, x0, dx, y0, dy, ow, oh)
    del metres
    stats = write_i16(out / "moon.i16", m, cov)
    log["moon.elev.out"] = stats
    meta["elevation"] = {
        "file": "moon.i16", "width": ow, "height": oh,
        "sourceUrl": e["page"], "downloadUrl": e["url"], "sha256": sums[e["file"]],
        "credit": "NASA/GSFC LRO LOLA Science Team (LDEM_64 gridded topography), "
                  "reformatted by NASA's Scientific Visualization Studio CGI Moon Kit",
        "licenseUrl": SVS_FAQ,
        "description": "LOLA LDEM 64 px/deg (2019 release) via SVS ldem_64_uint.tif (uint16 half-metres + 20000). "
                       "Converted to metres by (v-20000)/2 and area-averaged from 23040x11520 to "
                       f"{ow}x{oh}; rounded to whole metres. Measured laser altimetry, interpolated where tracks are sparse.",
        "datum": "Sphere of radius 1737400 m (LRO/LOLA lunar reference radius); value = planetary radius - 1737400 m. "
                 "Mean Earth/polar axis (ME) body-fixed frame, planetocentric latitude, east-positive longitude.",
    }
    return meta


def mars(raw: Path, out: Path, sums: dict[str, str], log: dict) -> dict:
    import rasterio
    meta: dict = {"id": "mars", "naif": 499, "name": "Mars"}

    c = source("mars-color")
    with rasterio.open(raw / c["file"]) as ds:
        g = georef(ds)
        log["mars.color.src"] = {"size": [ds.width, ds.height], "count": ds.count, "dtype": ds.dtypes[0],
                                 "crs": ds.crs.to_wkt() if ds.crs else None, "transform": list(ds.transform)[:6],
                                 "nodata": ds.nodata, "georef_deg": g}
        assert g is not None, "Viking colour mosaic should carry a geotransform"
        x0, dx, y0, dy = g
        ow, oh = target_size(ds.width, ds.height, 360.0)
        bands, covs = [], []
        nodata = ds.nodata
        allb = ds.read()
    # Nodata is 0 in every band at once (gap); a lone 0 in one band is a real dark value.
    valid = None if nodata is None else (allb != nodata).any(axis=0)
    log["mars.color.src_nodata_pixels"] = 0 if valid is None else int((~valid).sum())
    for b in range(3):
        m, cov = area_resample(allb[b], valid, x0, dx, y0, dy, ow, oh)
        bands.append(m)
        covs.append(cov)
    del allb, valid
    rgb = np.stack(bands, -1)
    cov = np.minimum.reduce(covs)
    holes = ~np.isfinite(rgb).all(-1)
    log["mars.color.out"] = {"size": [ow, oh], "cells_without_data": int(holes.sum()),
                             "cells_cov_lt_0.5": int((cov < 0.5).sum())}
    rgb8 = np.clip(np.rint(np.nan_to_num(rgb, nan=0.0)), 0, 255).astype(np.uint8)
    write_png(out / "mars.png", rgb8)
    meta["color"] = {
        "file": "mars.png", "width": ow, "height": oh,
        "sourceUrl": c["page"], "downloadUrl": c["url"], "sha256": sums[c["file"]],
        "credit": "USGS Astrogeology Science Center; NASA Viking Orbiter images (Planetary Data System)",
        "licenseUrl": USGS_COPYRIGHT,
        "description": "Mars Viking Global Color Mosaic 925 m: ~1000 Viking Orbiter red- and violet-filter images, "
                       "Minnaert-normalized with haze removal and tied to MDIM; green band synthesized by USGS from "
                       "the red/violet average. Area-averaged from 23059x11530 (64.05 px/deg, extent slightly wider "
                       f"than 360 deg) to {ow}x{oh} on the exact -180..180 grid. Source gaps (if any) left black.",
    }

    e = source("mars-elevation")
    lbl = (raw / source("mars-elevation-label")["file"]).read_text()
    for needle in ("LINES                        = 5760", "LINE_SAMPLES                 = 11520",
                   "SAMPLE_TYPE                  = MSB_INTEGER", "UNIT                         = METER",
                   "WESTERNMOST_LONGITUDE        = 0.0", "POSITIVE_LONGITUDE_DIRECTION = \"EAST\"",
                   "LINE_PROJECTION_OFFSET       = 2880.5", "SAMPLE_PROJECTION_OFFSET     = 5760.5",
                   "MAXIMUM_LATITUDE             = 90.0"):
        assert needle in lbl, needle
    v = np.fromfile(raw / e["file"], dtype=">i2").reshape(5760, 11520)
    log["mars.elev.raw_range"] = [int(v.min()), int(v.max())]
    # Source columns span 0..360 E; roll so column 0 starts at 180 E == -180.
    v = np.roll(v, -5760, axis=1).astype(np.float32)
    ow, oh = target_size(11520, 5760)
    m, cov = area_resample(v, None, -180.0, 1 / 32, 90.0, -1 / 32, ow, oh)
    del v
    stats = write_i16(out / "mars.i16", m, cov)
    log["mars.elev.out"] = stats
    meta["elevation"] = {
        "file": "mars.i16", "width": ow, "height": oh,
        "sourceUrl": e["page"], "downloadUrl": e["url"], "sha256": sums[e["file"]],
        "credit": "NASA/GSFC MGS MOLA Science Team (D. E. Smith et al.), MEGDR MGS-M-MOLA-5-MEGDR-L3-V1.0, "
                  "PDS Geosciences Node",
        "licenseUrl": NASA_MEDIA,
        "description": "MOLA Mission Experiment Gridded Data Record MEGT90N000FB (32 px/deg median topography, "
                       "product version 2.0, 2003). Interpolated where no shot lies in a bin. Rolled from 0..360 E to "
                       f"-180..180 and area-averaged from 11520x5760 to {ow}x{oh}; rounded to whole metres.",
        "datum": "MOLA areoid: Goddard GMM3 (mgm1025) gravity equipotential to degree/order 50, mean equatorial "
                 "radius 3396000 m; value = planetary radius - areoid radius. IAU2000 planetocentric, east-positive.",
    }
    return meta


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/lunar-mars"))
    ap.add_argument("--only", choices=["moon", "mars"])
    args = ap.parse_args()
    out = Path(args.out)
    raw = out / "raw"
    sums = load_sums(raw)
    log_path = out / "normalize-log.json"
    log = json.loads(log_path.read_text()) if log_path.exists() else {}
    for name, fn in (("moon", moon), ("mars", mars)):
        if args.only and args.only != name:
            continue
        print(f"{name}...", flush=True)
        meta = fn(raw, out, sums, log)
        (out / f"{name}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
        log_path.write_text(json.dumps(log, indent=2, default=str) + "\n")
    print(json.dumps(log, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
