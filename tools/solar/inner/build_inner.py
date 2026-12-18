# /// script
# requires-python = ">=3.10"
# dependencies = ["rasterio>=1.4", "numpy>=1.26", "pillow>=10"]
# ///
"""Orbcraft Solar: Mercury and Venus measured base maps (USGS Astropedia).

    uv run tools/solar/inner/build_inner.py fetch  [mercury venus]
    uv run tools/solar/inner/build_inner.py build  [mercury venus]
    uv run tools/solar/inner/build_inner.py verify [mercury venus]

Everything lands under .local/solar-source/inner/ (override with --root):
    raw/<body>/<source file>     untouched downloads (fetch)
    <id>.png|jpg  <id>.i16  <id>.json   normalised outputs (build)

Normalised grid: 2:1, <= 8192x4096, pixel EDGES at west -180 / east 180 /
north 90 / south -90 (pixel centres are half a pixel inside), longitude east
positive, planetocentric latitude, row 0 = north. Sources are never enlarged.
Missing data are never filled: colour/SAR no-data stays 0 (black) in the lossless
PNG, elevation no-data is -32768 (Int16 little-endian, metres). Colour/SAR validity
comes only from the source GeoTIFF's own GDAL_NODATA tag (exact value, uncompressed
source, never a colour threshold) and is written as <id>.coverage.png (8-bit L,
255 = observed, 0 = no data; a pixel is observed when >= 50 % of its footprint had
data) next to <id>.nodata.json, which records the tag and the source pixel counts.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[3]
NO_DATA_I16 = -32768
MAX_W, MAX_H = 8192, 4096
UA = "orbcraft-solar-inner/1 (+reproducible dataset fetch)"
LICENSE_USGS = "https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits"
MIRROR = "https://planetarymaps.usgs.gov/mosaic/"
PAGE = "https://astrogeology.usgs.gov/search/map/"

# Each layer: raw file name (== last URL segment), Astropedia record, how to read it.
SOURCES = {
    "mercury": {
        "naif": 199,
        "name": "Mercury",
        "color": {
            "raw": "Mercury_MESSENGER_ClrMosaic_global_665m_v3.tif",
            "page": "mercury_messenger_mdis_global_color_mosaic_665m",
            "kind": "rgb",
            "format": "png",  # lossless: an 8192x4096 JPEG would blur no-data into observed pixels
            "lon0": -180.0,  # GeoTIFF central_meridian 0, extent -180..180
            "credit": (
                "NASA / Johns Hopkins University Applied Physics Laboratory / Arizona State "
                "University / Carnegie Institution of Washington (MESSENGER MDIS WAC); "
                "published by the USGS Astrogeology Science Center (Astropedia)"
            ),
            "description": (
                "MESSENGER MDIS WAC global colour mosaic v3, 665 m/px, 3 narrow-band filters "
                "(1000 nm = R, 750 nm = G, 430 nm = B) as photometrically corrected I/F. "
                "NOT natural colour: the bands extend beyond the visible and the stretch is "
                "arbitrary. Downsampled by area averaging from 23054x11527 over source pixels with data only. "
                "No data (the uncompressed source GeoTIFF declares GDAL_NODATA = 0 for all three bands and "
                "its zero samples always coincide in R, G and B; 3.99 % of source pixels, mainly the north "
                "polar cap above ~75N and a few scattered patches) is not filled: it stays RGB 0,0,0 in "
                "the lossless normalised PNG and is listed as 0 in mercury.coverage.png (255 = at least half "
                "of the output pixel's footprint had data). Observed pixels are never 0 (clipped to >= 1), "
                "and dark observed pixels were not thresholded into no data. The far south edge has mosaic "
                "artefacts. Source sphere R = 2440 km; no elevation encoded."
            ),
        },
        "elevation": {
            "raw": "Mercury_Messenger_USGS_DEM_Global_665m_v2.tif",
            "page": "mercury_messenger_global_dem_665m",
            "kind": "i16",
            "lon0": 0.0,  # GeoTIFF central_meridian 180: column 0 is lon 0..360 domain
            "credit": (
                "USGS Astrogeology Science Center, K. Becker et al. (NASA MESSENGER MDIS NAC/WAC "
                "photogrammetric DEM, ISIS3 jigsaw bundle adjustment); published by USGS Astropedia"
            ),
            "datum": (
                "Metres above the sphere of radius 2439400 m (source A=B=C=2439.4 km), "
                "planetocentric latitude. Not an MLA laser product: stereo/bundle-adjusted from images."
            ),
            "description": (
                "MESSENGER global DEM v2 (Oct 2016, 1-sigma point-cloud filtered), 665 m/px, "
                "photogrammetric from MDIS images (not laser altimetry), so seams/noise exist; the "
                "min/max (-10758/8968 m after downsampling) look larger than the roughly 10 km "
                "total relief published from MLA laser altimetry (not re-checked here), so treat extremes as artefacts. Full coverage, no no-data. "
                "Source longitude domain 0..360 was rotated to "
                "-180..180 (lossless, exact half width). Downsampled by averaging valid cells "
                "from 23040x11520; cells with <50 % valid support are -32768."
            ),
        },
    },
    "venus": {
        "naif": 299,
        "name": "Venus",
        "color": {
            "raw": "Venus_Magellan_C3-MDIR_Global_Mosaic_2025m.tif",
            "page": "venus_magellan_global_c3_mdir_mosaic_2025m",
            "kind": "gray",
            "lon0": -180.0,
            "credit": (
                "NASA / JPL Magellan Team (SAR); C3-MIDR archive from the PDS Geosciences Node; "
                "mosaic published by the USGS Astrogeology Science Center (Astropedia)"
            ),
            "description": (
                "Magellan SAR (S-band radar backscatter, grey levels), C3-MIDR global mosaic, "
                "2025 m/px. This is RADAR, not visible light: brightness is surface roughness / "
                "dielectric response. Downsampled by area averaging from 18775x9388 over source pixels with data only. "
                "No data (the uncompressed source GeoTIFF declares GDAL_NODATA = 0; 8.13 % of source pixels: "
                "unmapped gaps, stripes and polar caps) is not filled: it stays DN 0 in the lossless normalised "
                "PNG and is listed as 0 in venus.coverage.png (255 = at least half of the output pixel's "
                "footprint had data). Observed pixels are never 0 (clipped to >= 1). "
                "Source rows cover 0.46 px more than 180 deg; treated as edge-aligned."
            ),
        },
        "elevation": {
            "raw": "Venus_Magellan_Topography_Global_4641m_v02.tif",
            "page": "venus_magellan_global_topography_4641m",
            "kind": "i16",
            "lon0": -180.0,
            "credit": (
                "NASA Magellan Team (GTDR-SINUS.3;2 altimetry; P. Ford, G. Pettengill, F. Liu, "
                "J. Quigley); published by the USGS Astrogeology Science Center (Astropedia)"
            ),
            "datum": (
                "Metres above the sphere of radius 6051000 m (Radius = DN + 6051000), "
                "planetocentric latitude."
            ),
            "description": (
                "Magellan global topography v02 (1997 GTDR), 4641 m/px, radar altimetry "
                "(not the gap-filled variant): measured samples only, unmeasured cells are -32768 "
                "(source NoData). Used at native 8192x4096 with no resampling."
            ),
        },
    },
}


def out_root(args) -> Path:
    return Path(args.root) if args.root else REPO / ".local" / "solar-source" / "inner"


def sha256(path: Path) -> str:
    cache = path.with_name(path.name + ".sha256")
    if cache.exists() and cache.stat().st_mtime >= path.stat().st_mtime:
        return cache.read_text().split()[0]
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    digest = h.hexdigest()
    cache.write_text(f"{digest}  {path.name}\n")
    return digest


def layers(bodies):
    for body in bodies:
        for key in ("color", "elevation"):
            if key in SOURCES[body]:
                yield body, key, SOURCES[body][key]


# --------------------------------------------------------------------------- fetch
def fetch(args):
    root = out_root(args)
    for body, _key, s in layers(args.bodies):
        dest = root / "raw" / body / s["raw"]
        dest.parent.mkdir(parents=True, exist_ok=True)
        url = MIRROR + s["raw"]
        have = dest.stat().st_size if dest.exists() else 0
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        total = None
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-0"})) as r:
            cr = r.headers.get("Content-Range")
            total = int(cr.split("/")[-1]) if cr else int(r.headers.get("Content-Length", 0))
        if total and have == total:
            print(f"ok   {dest.name} ({have} bytes, already complete)")
        else:
            req = urllib.request.Request(url, headers={"User-Agent": UA, **({"Range": f"bytes={have}-"} if 0 < have < (total or 0) else {})})
            mode = "ab" if "Range" in req.headers else "wb"
            with urllib.request.urlopen(req) as r, open(dest, mode) as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            print(f"got  {dest.name} ({dest.stat().st_size} of {total} bytes)")
            if total and dest.stat().st_size != total:
                sys.exit(f"incomplete download: {dest}")
        print(f"     sha256 {sha256(dest)}")


# --------------------------------------------------------------------------- resample
def _bounds(n_src: int, n_dst: int) -> np.ndarray:
    return np.arange(n_dst + 1, dtype=np.float64) * (n_src / n_dst)


def area_downsample(a: np.ndarray, valid: np.ndarray, n_h: int, n_w: int, min_valid=0.5):
    """Area-weighted box downsample that ignores invalid cells.

    Returns (mean over valid cells, valid fraction). Exact for fractional ratios,
    does not mix no-data into the result and never enlarges (n <= source).
    """
    h, w = a.shape
    assert n_h <= h and n_w <= w, "refusing to upsample"
    xb, yb = _bounds(w, n_w), _bounds(h, n_h)

    def reduce(arr, bounds, axis):
        z = np.zeros([1 if i == axis else s for i, s in enumerate(arr.shape)], dtype=np.float64)
        cs = np.concatenate([z, np.cumsum(arr, axis=axis, dtype=np.float64)], axis=axis)
        pad = np.concatenate([arr, z], axis=axis)  # so index == size is safe
        pos = bounds
        i = np.minimum(np.floor(pos).astype(np.int64), arr.shape[axis])
        frac = pos - i
        shape = [1] * arr.ndim
        shape[axis] = -1
        integral = np.take(cs, i, axis=axis) + np.take(pad, i, axis=axis) * frac.reshape(shape)
        return np.diff(integral, axis=axis) / np.diff(bounds).reshape(shape)

    num = np.empty((h, n_w))
    den = np.empty((h, n_w))
    step = 512
    for r in range(0, h, step):
        sl = slice(r, min(h, r + step))
        v = valid[sl].astype(np.float64)
        num[sl] = reduce(a[sl].astype(np.float64) * v, xb, 1)
        den[sl] = reduce(v, xb, 1)
    num = reduce(num, yb, 0)
    den = reduce(den, yb, 0)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(den > 0, num / np.maximum(den, 1e-12), 0.0)
    return mean, den, den >= min_valid


def target_size(w: int, h: int):
    assert w == 2 * h or abs(w - 2 * h) <= 1, f"not 2:1: {w}x{h}"
    nw = min(w, MAX_W)
    return nw, nw // 2


def read_source(path: Path):
    """Open a source GeoTIFF and check it is a full-globe, edge-aligned equirectangular grid."""
    import rasterio

    d = rasterio.open(path)
    gt = d.transform
    assert gt.b == 0 and gt.d == 0 and gt.e < 0, "expected north-up axis-aligned grid"
    width_m, height_m = d.width * gt.a, d.height * -gt.e
    assert abs(width_m / (2 * height_m) - 1) < 5e-4, f"not a full 2:1 globe: {width_m} x {height_m}"
    assert abs(gt.c + width_m / 2) < gt.a * 0.5, "extent not centred on the central meridian"
    return d, gt


def save_png(img: np.ndarray, path: Path) -> None:
    """Lossless PNG, written atomically so a concurrent reader never sees a partial file."""
    from PIL import Image

    tmp = path.with_name(path.name + ".tmp")
    Image.fromarray(img).save(tmp, format="PNG", optimize=True, compress_level=9)
    os.replace(tmp, path)


def tiff_nodata_tag(raw: Path) -> str | None:
    """The literal GDAL_NODATA (TIFF tag 42113) string of a classic TIFF, read from the file bytes."""
    import struct

    with open(raw, "rb") as f:
        head = f.read(8)
        e = "<" if head[:2] == b"II" else ">"
        f.seek(struct.unpack(e + "I", head[4:8])[0])
        n = struct.unpack(e + "H", f.read(2))[0]
        for _ in range(n):
            tag, typ, cnt, val = struct.unpack(e + "HHII", f.read(12))
            if tag == 42113 and typ == 2:
                if cnt <= 4:
                    return struct.pack(e + "I", val)[:cnt].rstrip(b"\0").decode("ascii")
                pos = f.tell()
                f.seek(val)
                txt = f.read(cnt).rstrip(b"\0").decode("ascii")
                f.seek(pos)
                return txt
    return None


def build_color(s, raw: Path, outdir: Path, body: str):
    d, gt = read_source(raw)
    nw, nh = target_size(d.width, d.height)
    tag = tiff_nodata_tag(raw)
    nodata = d.nodatavals
    if d.compression is not None or tag is None or any(v != 0 for v in nodata):
        sys.exit(f"{raw.name}: expected an uncompressed GeoTIFF with GDAL_NODATA 0 on every band, got "
                 f"compression={d.compression} tag={tag!r} nodata={nodata}")
    chans = d.read()  # (bands, h, w) uint8
    zero = chans == 0
    valid = ~zero.any(axis=0)
    partial = int((zero.any(axis=0) & ~zero.all(axis=0)).sum())
    if partial:  # never guess what a pixel with only some bands missing means
        sys.exit(f"{raw.name}: {partial} pixels are no-data in some bands only; refusing to guess")
    out = []
    ok = None
    for b in range(chans.shape[0]):
        mean, frac, ok = area_downsample(chans[b], valid, nh, nw)
        ch = np.where(ok, np.clip(np.rint(mean), 1, 255), 0).astype(np.uint8)
        out.append(ch)
    img = np.stack(out, axis=-1) if len(out) > 1 else out[0]
    ext = s.get("format", "png")
    assert ext == "png", "colour must be lossless so the coverage mask and no-data value stay exact"
    path = outdir / f"{body}.png"
    save_png(img, path)
    cover = np.where(ok, 255, 0).astype(np.uint8)
    save_png(cover, outdir / f"{body}.coverage.png")
    vmax = chans.max(axis=0)
    evidence = {
        "id": body,
        "source": raw.name,
        "sourceSha256": sha256(raw),
        "gdalNodataTag42113": tag,
        "rasterioNodata": list(nodata),
        "compression": d.compression,
        "bands": int(chans.shape[0]),
        "sourceSize": [d.width, d.height],
        "sourceNoDataPixels": int((~valid).sum()),
        "sourceNoDataFraction": round(float((~valid).mean()), 6),
        "pixelsNoDataInSomeBandsOnly": partial,
        "observedPixelsWithMaxBandAtMost3": int((valid & (vmax <= 3)).sum()),
        "rule": ("source pixel has data iff no band equals the GDAL_NODATA value 0; output pixel observed (255) iff "
                 ">= 50 % of its exact area footprint has data; colour averaged over observed source pixels only"),
        "output": {"file": path.name, "size": [nw, nh], "coverage": f"{body}.coverage.png",
                   "observedFraction": round(float(ok.mean()), 6),
                   "zeroPixelsEqualNoData": bool(np.array_equal(img.reshape(nh, nw, -1).max(axis=-1) == 0, ~ok))},
        "note": ("The Astropedia record page and PDS3 label do not state a no-data value in prose; the GeoTIFF's own "
                 "GDAL_NODATA tag is the source declaration used. Dark observed pixels exist, so no colour threshold "
                 "can stand in for this tag."),
    }
    (outdir / f"{body}.nodata.json").write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    return path, nw, nh, float((~ok).mean())


def build_elev(s, raw: Path, outdir: Path, body: str):
    d, gt = read_source(raw)
    a = d.read(1)
    nodata = int(d.nodata) if d.nodata is not None else NO_DATA_I16
    if s["lon0"] == 0.0:  # 0..360 domain -> -180..180 (exact half-width roll)
        assert a.shape[1] % 2 == 0
        a = np.roll(a, -(a.shape[1] // 2), axis=1)
    valid = a != nodata
    nw, nh = target_size(a.shape[1], a.shape[0])
    if (nw, nh) == a.shape[::-1]:
        res = np.where(valid, a, NO_DATA_I16).astype("<i2")
    else:
        mean, _, ok = area_downsample(a, valid, nh, nw)
        res = np.where(ok, np.clip(np.rint(mean), -32767, 32767), NO_DATA_I16).astype("<i2")
    path = outdir / f"{body}.i16"
    path.write_bytes(np.ascontiguousarray(res).tobytes())
    return path, nw, nh, float((res == NO_DATA_I16).mean()), res


def build(args):
    root = out_root(args)
    for body in args.bodies:
        old = root / f"{body}.json"
        meta = (json.loads(old.read_text(encoding="utf-8")) if old.exists() else
                {"id": body, "naif": SOURCES[body]["naif"], "name": SOURCES[body]["name"]})
        for key in ("color", "elevation"):
            s = SOURCES[body].get(key)
            if not s or key not in args.layers:
                continue
            raw = root / "raw" / body / s["raw"]
            if not raw.exists():
                sys.exit(f"missing {raw}; run fetch first")
            if key == "color":  # one image format per body; the PNG is written below
                for stale in root.glob(f"{body}.jpg"):
                    stale.unlink()
            if key == "color":
                path, w, h, nod = build_color(s, raw, root, body)
            else:
                path, w, h, nod, _ = build_elev(s, raw, root, body)
            print(f"{body}/{key}: {path.name} {w}x{h} no-data {nod:.2%} {path.stat().st_size} bytes")
            entry = {
                "file": path.name,
                "width": w,
                "height": h,
                "sourceUrl": PAGE + s["page"],
                "downloadUrl": MIRROR + s["raw"],
                "sha256": sha256(raw),
                "credit": s["credit"],
                "licenseUrl": LICENSE_USGS,
                "description": s["description"],
            }
            if key == "elevation":
                entry["datum"] = s["datum"]
            meta[key] = entry
        (root / f"{body}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


# --------------------------------------------------------------------------- verify
def verify(args):
    from PIL import Image

    root = out_root(args)
    bad = 0
    for body in args.bodies:
        meta = json.loads((root / f"{body}.json").read_text(encoding="utf-8"))
        assert meta["id"] == body and meta["naif"] == SOURCES[body]["naif"]
        for key in ("color", "elevation"):
            e = meta.get(key)
            if not e:
                continue
            f = root / e["file"]
            assert e["width"] == 2 * e["height"] and e["width"] <= MAX_W and e["height"] <= MAX_H
            if key == "color":
                im = Image.open(f)
                assert im.size == (e["width"], e["height"]), (f, im.size)
                img = np.asarray(im)
                img = img.reshape(img.shape[0], img.shape[1], -1).max(axis=-1)
                cov = np.asarray(Image.open(root / f"{body}.coverage.png"))
                nd = json.loads((root / f"{body}.nodata.json").read_text(encoding="utf-8"))
                assert set(np.unique(cov)) <= {0, 255}, "coverage mask not binary"
                assert np.array_equal(cov == 0, img == 0), "no-data pixels (exactly 0) differ from the coverage mask"
                assert abs((cov == 255).mean() - nd["output"]["observedFraction"]) < 1e-6
                assert nd["sourceSha256"] == e["sha256"] and nd["gdalNodataTag42113"] == "0"
                note = f"{im.mode} observed {(cov == 255).mean():.4%} mask = (pixel != 0)"
            else:
                a = np.fromfile(f, dtype="<i2")
                assert a.size == e["width"] * e["height"], (f, a.size)
                v = a[a != NO_DATA_I16]
                note = f"min {v.min()} max {v.max()} p0.5/p99.5 {np.percentile(v, 0.5):.0f}/{np.percentile(v, 99.5):.0f}"
            raw = root / "raw" / body / SOURCES[body][key]["raw"]
            ok = raw.exists() and sha256(raw) == e["sha256"]
            bad += not ok
            print(f"{'OK ' if ok else 'BAD'} {body}/{key} {f.name} {e['width']}x{e['height']} {note} source-sha256 {'match' if ok else 'MISMATCH'}")
    sys.exit(1 if bad else 0)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["fetch", "build", "verify"])
    p.add_argument("bodies", nargs="*", choices=list(SOURCES))
    p.add_argument("--root", help="override .local/solar-source/inner")
    p.add_argument("--layers", default="color,elevation", help="build only these layers (comma separated)")
    args = p.parse_args()
    args.bodies = args.bodies or list(SOURCES)
    args.layers = set(args.layers.split(","))
    {"fetch": fetch, "build": build, "verify": verify}[args.command](args)


if __name__ == "__main__":
    main()
