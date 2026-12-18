#!/usr/bin/env python3
"""Normalize the raw source rasters into Orbcraft equirectangular maps.

Run through uv so the scientific stack is isolated:

    uv run --with rasterio --with numpy --with scipy --with pillow python tools/solar/minor/normalize.py

For every body in sources.json this writes (default: <work>/out/)

    <id>.png | <id>.jpg   2:1 equirectangular, pixel-edge extent lon -180..180 (east positive,
                          column 0 = west edge), lat 90..-90 (row 0 = north edge)
    <id>.json             {id, naif, name, color:{file,width,height,sourceUrl,downloadUrl,sha256,
                          credit,licenseUrl,description}}   (sha256 = hash of the downloaded source file)
    qa/<id>.qa.json       measured source geometry, coverage and resampling facts (not published)

Rules enforced here:
  * geometry (longitude origin, extent, radius, projection) is read from the file's own
    georeferencing and compared with sources.json (taken from the PDS/ISIS labels); a mismatch aborts;
  * never upsample: output width = min(4096, source pixels per 360 degrees);
  * resampling is exact area averaging over valid pixels only, so source gaps never bleed dark
    fringes into data; an output pixel is valid when >= 50 % of its footprint is valid source;
  * pixels without source data stay missing: alpha = 0 in PNG output (and RGB 0). Nothing is
    inpainted, extrapolated or synthesized. Pixel values are never stretched or recoloured.
"""
import argparse, hashlib, json, math, os, re, sys

import numpy as np
import rasterio
from rasterio.windows import Window
from scipy import sparse
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_WORK = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".local", "solar-source", "minor"))
TARGET_W = 4096
COVER_MIN = 0.5


def source_geometry(ds):
    """Return (lon_left, dlon, lat_top, dlat, radius_m) from the raster's own georeferencing."""
    wkt = ds.crs.to_wkt() if ds.crs else ""
    m = re.search(r'SPHEROID\["[^"]*",([0-9.]+),', wkt)
    if not m:
        raise SystemExit("no spheroid radius in CRS")
    radius = float(m.group(1))
    cm = re.search(r'central_meridian",(-?[0-9.]+)', wkt)
    sp = re.search(r'standard_parallel_1",(-?[0-9.]+)', wkt)
    if "Equirectangular" not in wkt or (sp and float(sp.group(1)) != 0.0):
        raise SystemExit("source is not a plain (standard parallel 0) equirectangular raster")
    t = ds.transform
    if t.b or t.d:
        raise SystemExit("rotated geotransform")
    mdeg = radius * math.pi / 180.0
    central = float(cm.group(1)) if cm else 0.0
    lon_left = central + t.c / mdeg
    dlon = t.a / mdeg
    lat_top = t.f / mdeg
    dlat = -t.e / mdeg  # positive: degrees per row going south
    return lon_left, dlon, lat_top, dlat, radius


def interval_weights(lo, hi, size, period, wrap):
    """Overlap (in source-pixel units) of [lo,hi) (source pixel coordinates) with each source pixel.

    Returns (indices, weights). With wrap, the interval is folded modulo `period` pixels."""
    pieces = []
    if wrap:
        u = lo % period
        v = u + (hi - lo)
        pieces.append((u, min(v, period)))
        if v > period:
            pieces.append((0.0, v - period))
    else:
        pieces.append((lo, hi))
    idx, w = [], []
    for a, b in pieces:
        a = max(a, 0.0)
        b = min(b, float(size))
        if b <= a:
            continue
        i0, i1 = int(math.floor(a)), int(math.ceil(b))
        for i in range(i0, min(i1, size)):
            ov = min(b, i + 1) - max(a, i)
            if ov > 1e-12:
                idx.append(i)
                w.append(ov)
    return idx, w


def build_matrix(out_n, out_lo, out_step, src_origin, src_step, src_n, wrap_period_deg):
    """Sparse (out_n x src_n) longitude area-average matrix with wrap-around; rows are normalised by the
    full footprint length so a footprint partly outside the source has weight sum < 1."""
    rows, cols, vals = [], [], []
    for j in range(out_n):
        a = out_lo + j * out_step
        b = a + out_step
        lo, hi = (a - src_origin) / src_step, (b - src_origin) / src_step
        period = wrap_period_deg / src_step
        idx, w = interval_weights(lo, hi, src_n, period, True)
        total = hi - lo
        for i, ww in zip(idx, w):
            rows.append(j)
            cols.append(i)
            vals.append(ww / total)
    return sparse.csr_matrix((vals, (rows, cols)), shape=(out_n, src_n), dtype=np.float64)


def resample(ds, geom, out_w, out_h):
    lon_left, dlon, lat_top, dlat, _ = geom
    bands = ds.count
    wx = build_matrix(out_w, -180.0, 360.0 / out_w, lon_left, dlon, ds.width, 360.0)
    out_step_lat = 180.0 / out_h
    value = np.zeros((bands, out_h, out_w), np.float32)
    cover = np.zeros((out_h, out_w), np.float32)
    band_rows = 32
    for r0 in range(0, out_h, band_rows):
        r1 = min(out_h, r0 + band_rows)
        # rows: output row r covers latitudes [90 - (r+1)s, 90 - r s]; distance below the source top edge:
        rows, cols, vals = [], [], []
        lo_all = (lat_top - (90.0 - r0 * out_step_lat)) / dlat
        hi_all = (lat_top - (90.0 - r1 * out_step_lat)) / dlat
        s0 = max(0, int(math.floor(lo_all)))
        s1 = min(ds.height, int(math.ceil(hi_all)))
        if s1 <= s0:
            continue
        for k, r in enumerate(range(r0, r1)):
            lo = (lat_top - (90.0 - r * out_step_lat)) / dlat
            hi = (lat_top - (90.0 - (r + 1) * out_step_lat)) / dlat
            idx, w = interval_weights(lo, hi, ds.height, None, False)
            for i, ww in zip(idx, w):
                rows.append(k)
                cols.append(i - s0)
                vals.append(ww / (hi - lo))
        wy = sparse.csr_matrix((vals, (rows, cols)), shape=(r1 - r0, s1 - s0))
        data = ds.read(window=Window(0, s0, ds.width, s1 - s0)).astype(np.float32)  # bands x rows x cols
        if bands == 1:
            valid = data[0] != 0
        else:
            valid = (data != 0).any(axis=0)
        validf = valid.astype(np.float32)
        cov = (wy @ (wx @ validf.T).T)
        cover[r0:r1] = cov
        with np.errstate(invalid="ignore", divide="ignore"):
            for b in range(bands):
                num = wy @ (wx @ (data[b] * validf).T).T
                value[b, r0:r1] = np.where(cov > 0, num / np.maximum(cov, 1e-9), 0)
    return value, cover


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default=DEFAULT_WORK)
    ap.add_argument("--out", help="output dir (default <work>/out)")
    ap.add_argument("--only")
    a = ap.parse_args()
    cfg = json.load(open(os.path.join(HERE, "sources.json"), encoding="utf8"))
    only = set(a.only.split(",")) if a.only else None
    out_dir = a.out or os.path.join(a.work, "out")
    os.makedirs(os.path.join(out_dir, "qa"), exist_ok=True)
    manifest = json.load(open(os.path.join(a.work, "raw", "manifest.json")))
    for s in cfg["bodies"]:
        if only and s["id"] not in only:
            continue
        f = s["files"][0]
        name = os.path.basename(f["downloadUrl"])
        raw = os.path.join(a.work, "raw", name)
        digest = manifest[name]["sha256"]
        if sha256_file(raw) != digest:
            raise SystemExit(f"{name}: raw file does not match its recorded sha256; run fetch.py")
        with rasterio.open(raw) as ds:
            geom = source_geometry(ds)
            lon_left, dlon, lat_top, dlat, radius = geom
            exp = s["geometry"]
            span_lon, span_lat = ds.width * dlon, ds.height * dlat
            checks = {
                "lonLeft": (lon_left, exp["lonLeft"]), "lonSpan": (span_lon, 360.0),
                "latTop": (lat_top, 90.0), "latSpan": (span_lat, 180.0), "radiusM": (radius, exp["radiusM"]),
            }
            for k, (got, want) in checks.items():
                tol = 1e-6 * abs(want) + (max(0.02, 1.5 * max(dlon, dlat)) if k != "radiusM" else 0.5)  # one source pixel
                if abs(got - want) > tol:
                    raise SystemExit(f"{s['id']}: {k} file={got} labels={want}")
            per360 = ds.width * 360.0 / span_lon
            out_w = int(min(TARGET_W, math.floor(per360 / 2) * 2))
            out_h = out_w // 2
            bands = ds.count
            value, cover = resample(ds, geom, out_w, out_h)
            src_w, src_h = ds.width, ds.height
            native_m = dlon * math.pi / 180 * radius
        valid = cover >= COVER_MIN
        any_gap = bool((~valid).any())
        arr = np.clip(np.rint(value), 0, 255).astype(np.uint8)
        arr[:, ~valid] = 0
        rgb = np.moveaxis(arr, 0, -1) if bands > 1 else arr[0]
        fmt = s.get("format") or ("png" if any_gap else "jpg")
        if fmt == "jpg" and any_gap:
            raise SystemExit(f"{s['id']}: jpg cannot carry missing data")
        if fmt == "png":
            alpha = (valid * 255).astype(np.uint8)
            if bands == 1:
                img = Image.fromarray(np.dstack([rgb, alpha]), "LA")
            else:
                img = Image.fromarray(np.dstack([rgb, alpha]), "RGBA")
            fn = f"{s['id']}.png"
            img.save(os.path.join(out_dir, fn), optimize=True)
        else:
            img = Image.fromarray(rgb, "L" if bands == 1 else "RGB")
            fn = f"{s['id']}.jpg"
            img.save(os.path.join(out_dir, fn), quality=93, subsampling=0, optimize=True)
        miss = 100.0 * (1.0 - valid.mean())
        factor = src_w / out_w
        desc = s["description"].rstrip()
        if not desc.endswith("."):
            desc += "."
        desc += (
            f" Source raster {src_w}x{src_h} px (~{native_m:.0f} m/px), area-averaged to {out_w}x{out_h} "
            f"(x{factor:.2f} reduction, no upsampling)."
        )
        if any_gap:
            empty_rows = ~valid.any(axis=1)
            north = int(np.argmin(empty_rows)) if empty_rows[0] else 0
            south = int(np.argmin(empty_rows[::-1])) if empty_rows[-1] else 0
            lat_of = lambda r: 90.0 - r * 180.0 / out_h
            bands_txt = []
            if north:
                bands_txt.append(f"no rows at all north of {lat_of(north):.1f} deg")
            if south:
                bands_txt.append(f"no rows at all south of {lat_of(out_h - south):.1f} deg")
            desc += (
                f" Pixels without source data ({miss:.2f}% of the map"
                + (f"; {', '.join(bands_txt)}" if bands_txt else "")
                + ") are transparent (alpha 0) and carry no values; nothing was filled or invented."
            )
        else:
            desc += " The source has no unobserved pixels."
        body = {
            "id": s["id"], "naif": s["naif"], "name": s["name"],
            "color": {
                "file": fn, "width": out_w, "height": out_h,
                "sourceUrl": s["sourceUrl"], "downloadUrl": f["downloadUrl"], "sha256": digest,
                "credit": s["credit"], "licenseUrl": s["licenseUrl"], "description": desc,
            },
        }
        json.dump(body, open(os.path.join(out_dir, s["id"] + ".json"), "w", encoding="utf8"), indent=2, ensure_ascii=False)
        qa = {
            "id": s["id"], "sourceFile": name, "sourceSize": [src_w, src_h], "bands": bands,
            "sourceLonLeft": lon_left, "sourceDLon": dlon, "sourceLatTop": lat_top, "sourceDLat": dlat, "radiusM": radius,
            "outSize": [out_w, out_h], "missingPercent": round(miss, 3), "coverMin": COVER_MIN,
            "outputBytes": os.path.getsize(os.path.join(out_dir, fn)),
        }
        json.dump(qa, open(os.path.join(out_dir, "qa", s["id"] + ".qa.json"), "w"), indent=2)
        print(f"{s['id']:8s} {fn} {out_w}x{out_h} bands={bands} missing={miss:.2f}% bytes={qa['outputBytes']}")


if __name__ == "__main__":
    main()
