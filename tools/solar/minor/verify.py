#!/usr/bin/env python3
"""Independent check of the normalized outputs against the raw source files.

    uv run --with rasterio --with numpy --with pillow python tools/solar/minor/verify.py [--out DIR]

For every <id>.json in the output dir it verifies:
  * JSON shape (id lower-case ascii, naif int, color fields), file exists, size == declared, 2:1, <= 4096 wide;
  * sha256 equals the hash of the downloaded raw file (recomputed, not trusted from the manifest);
  * the declared downloadUrl matches sources.json and the raw filename;
  * geometry/orientation: a few hundred random (lon, lat) points are looked up in the raw raster with
    nearest-pixel lookups (independently of normalize.py's resampling code, using each file's own
    georeferencing and longitude wrap) and compared with the output pixel at that (lon, lat):
    median abs difference must be small, and valid/missing status must agree;
  * a deliberately wrong longitude (shifted 90 deg) is checked to give a clearly larger error,
    proving the comparison is sensitive to orientation.
"""
import argparse, hashlib, json, math, os, re, sys
import numpy as np
import rasterio
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_WORK = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".local", "solar-source", "minor"))
KEYS = ["file", "width", "height", "sourceUrl", "downloadUrl", "sha256", "credit", "licenseUrl", "description"]


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def lookup(ds, lons, lats):
    wkt = ds.crs.to_wkt()
    R = float(re.search(r'SPHEROID\["[^"]*",([0-9.]+),', wkt).group(1))
    cm = re.search(r'central_meridian",(-?[0-9.]+)', wkt)
    central = float(cm.group(1)) if cm else 0.0
    m = R * math.pi / 180
    t = ds.transform
    lon0 = central + t.c / m
    x = ((((lons - lon0) % 360.0)) * m) / t.a
    y = (lats * m - t.f) / t.e
    xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
    ok = (xi >= 0) & (xi < ds.width) & (yi >= 0) & (yi < ds.height)
    out = np.zeros((ds.count, len(lons)), np.float32)
    for k in np.where(ok)[0]:
        out[:, k] = ds.read(window=((yi[k], yi[k] + 1), (xi[k], xi[k] + 1))).reshape(ds.count)
    return out, ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default=DEFAULT_WORK)
    ap.add_argument("--out")
    a = ap.parse_args()
    out = a.out or os.path.join(a.work, "out")
    cfg = {b["id"]: b for b in json.load(open(os.path.join(HERE, "sources.json"), encoding="utf8"))["bodies"]}
    bad = 0
    rng = np.random.default_rng(7)
    for jf in sorted(f for f in os.listdir(out) if f.endswith(".json")):
        j = json.load(open(os.path.join(out, jf), encoding="utf8"))
        c = j["color"]
        errs = []
        if not re.fullmatch(r"[a-z]+", j["id"]) or not isinstance(j["naif"], int) or not j["name"]:
            errs.append("id/naif/name")
        if sorted(c) != sorted(KEYS):
            errs.append("color keys " + str(sorted(set(KEYS) ^ set(c))))
        img = Image.open(os.path.join(out, c["file"]))
        if img.size != (c["width"], c["height"]) or c["width"] != 2 * c["height"] or c["width"] > 4096:
            errs.append(f"size {img.size}")
        name = os.path.basename(c["downloadUrl"])
        raw = os.path.join(a.work, "raw", name)
        if sha(raw) != c["sha256"]:
            errs.append("sha256 mismatch")
        if c["downloadUrl"] != cfg[j["id"]]["files"][0]["downloadUrl"]:
            errs.append("url differs from sources.json")
        arr = np.array(img.convert("RGBA" if img.mode in ("LA", "RGBA") else "RGB" if img.mode == "RGB" else "L"))
        has_alpha = img.mode in ("LA", "RGBA")
        if arr.ndim == 2:
            arr = arr[..., None]
        W, H = c["width"], c["height"]
        n = 400
        lons = rng.uniform(-179.9, 179.9, n)
        lats = rng.uniform(-89.9, 89.9, n)
        px = np.clip(((lons + 180) / 360 * W).astype(int), 0, W - 1)
        py = np.clip(((90 - lats) / 180 * H).astype(int), 0, H - 1)
        with rasterio.open(raw) as ds:
            src, ok = lookup(ds, lons, lats)
            src2, _ = lookup(ds, lons + 90.0, lats)
        nb = ds_bands = src.shape[0]
        outv = arr[py, px][:, :nb].astype(np.float32).T
        outm = arr[py, px][:, -1] > 0 if has_alpha else np.ones(n, bool)
        srcm = (src != 0).any(axis=0) & ok
        both = outm & srcm
        agree = float((outm == srcm).mean())
        # Compare on a smoothed basis: a source point sample vs a footprint average differs by local texture, so
        # use the median absolute difference over many points.
        med = float(np.median(np.abs(outv[:, both] - src[:, both]))) if both.sum() else float("nan")
        src2m = (src2 != 0).any(axis=0) & ok
        both2 = outm & src2m
        med2 = float(np.median(np.abs(outv[:, both2] - src2[:, both2]))) if both2.sum() else float("nan")
        if agree < 0.97:
            errs.append(f"valid/missing agreement {agree:.3f}")
        if not (med < 0.6 * med2 or med < 4):
            errs.append(f"orientation test weak: med={med:.1f} shifted={med2:.1f}")
        print(f"{j['id']:8s} {'FAIL ' + '; '.join(errs) if errs else 'ok'}  size={img.size} mode={img.mode} "
              f"agree={agree:.3f} medDiff={med:.1f} medDiff(shift90)={med2:.1f}  points={int(both.sum())}")
        bad += bool(errs)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
