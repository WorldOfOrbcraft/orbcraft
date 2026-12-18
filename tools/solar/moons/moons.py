"""Fetch and regrid official global mosaics of the Galilean and Saturnian moons.

Usage (from the Orbcraft checkout root):

    uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py fetch [ids...]
    uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py build [ids...]
    uv run --with rasterio --with scipy --with pillow python -I tools/solar/moons/moons.py verify [ids...]

fetch  downloads each source into .local/solar-source/moons/raw/<id>/, resumes
       partial downloads, checks the USGS md5 when one is published and records
       the sha256 of the downloaded file.
build  resamples each source onto a global equirectangular grid whose pixel
       centres run west -180 to east +180 and north +90 to south -90 in
       east-positive body-fixed degrees (2:1, at most 4096x2048, never enlarged).
       Each output pixel is the area-weighted mean of the source pixels it
       covers. Source no-data (value 0 in every band) is excluded; an output
       pixel with less than half of its area covered becomes transparent.
       Nothing is filled, sharpened or colour-adjusted.
verify writes a reduced preview with IAU Gazetteer feature centres overlaid,
       so longitude sign, seam position and latitude can be checked by eye, and
       prints a seam continuity statistic.

Source files are never modified.
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT = ROOT / ".local" / "solar-source" / "moons"
RAW = OUT / "raw"
CHECK = OUT / "check"
SOURCES = json.loads((HERE / "sources.json").read_text(encoding="utf-8"))
GAZETTEER = "https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/{}_nomenclature_center_pts.kmz"
UA = {"User-Agent": "orbcraft-solar-moons/1"}


def entries(ids: list[str]) -> list[dict]:
    moons = SOURCES["moons"]
    if not ids:
        return moons
    known = {m["id"]: m for m in moons}
    missing = [i for i in ids if i not in known]
    if missing:
        sys.exit(f"unknown ids: {missing}")
    return [known[i] for i in ids]


def raw_path(moon: dict) -> Path:
    return RAW / moon["id"] / moon["downloadUrl"].rsplit("/", 1)[1]


def download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    head = urllib.request.Request(url, method="HEAD", headers=UA)
    with urllib.request.urlopen(head, timeout=60) as r:
        size = int(r.headers["Content-Length"])
    part = dest.with_suffix(dest.suffix + ".part")
    if dest.exists() and dest.stat().st_size == size:
        return
    have = part.stat().st_size if part.exists() else 0
    if have > size:
        part.unlink()
        have = 0
    if have < size:
        req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={have}-"})
        with urllib.request.urlopen(req, timeout=120) as r, open(part, "ab") as f:
            if have and r.status != 206:
                f.truncate(0)
            while chunk := r.read(1 << 20):
                f.write(chunk)
    if part.stat().st_size != size:
        sys.exit(f"size mismatch for {url}: {part.stat().st_size} != {size}")
    part.replace(dest)


def digest(path: Path, name: str) -> str:
    h = hashlib.new(name)
    with open(path, "rb") as f:
        while chunk := f.read(1 << 22):
            h.update(chunk)
    return h.hexdigest()


def fetch(moon: dict) -> dict:
    dest = raw_path(moon)
    download(moon["downloadUrl"], dest)
    record = {"file": dest.name, "bytes": dest.stat().st_size, "sha256": digest(dest, "sha256")}
    if moon.get("md5Url"):
        with urllib.request.urlopen(urllib.request.Request(moon["md5Url"], headers=UA), timeout=60) as r:
            expected = r.read().decode().split()[0].lower()
        actual = digest(dest, "md5")
        if actual != expected:
            sys.exit(f"{moon['id']}: md5 {actual} != published {expected}")
        record["md5"] = actual
        record["md5Verified"] = True
    if moon.get("labelUrl"):
        download(moon["labelUrl"], dest.parent / moon["labelUrl"].rsplit("/", 1)[1])
    gz = dest.parent / f"{moon['gazetteer']}_nomenclature_center_pts.kmz"
    download(GAZETTEER.format(moon["gazetteer"]), gz)
    (dest.parent / "fetch.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(f"{moon['id']}: {record['bytes']} bytes sha256 {record['sha256']}" + (" md5 ok" if record.get("md5Verified") else ""))
    return record


def open_source(moon: dict):
    import rasterio

    path = raw_path(moon)
    if moon.get("zipMember"):
        return rasterio.open(f"/vsizip/{path.as_posix()}/{moon['zipMember']}")
    return rasterio.open(path)


def source_geometry(ds) -> dict:
    """Edge longitude/latitude of source columns and rows, east-positive degrees.

    All products here are east-to-the-right maps; the PDS3 'positive west'
    labels only change how longitudes are written, which sources.json records
    and this function cross-checks via expectedLeftEdgeEast.
    """
    t = ds.transform
    if t.b != 0 or t.d != 0:
        raise ValueError("rotated grids are not supported")
    crs = ds.crs
    if crs.is_geographic:
        x0, dx, y0, dy = t.c, t.a, t.f, t.e
        to_deg = 1.0
        lon0 = 0.0
    else:
        wkt = crs.to_wkt()
        import re

        radius = float(re.search(r'SPHEROID\["[^"]*",\s*([0-9.]+)', wkt).group(1))
        cm = float(re.search(r'PARAMETER\["central_meridian",\s*(-?[0-9.]+)', wkt).group(1))
        sp = re.search(r'PARAMETER\["standard_parallel_1",\s*(-?[0-9.]+)', wkt)
        if sp and abs(float(sp.group(1))) > 1e-9:
            raise ValueError("non-zero standard parallel not supported")
        x0, dx, y0, dy = t.c, t.a, t.f, t.e
        to_deg = 180.0 / (math.pi * radius)
        lon0 = cm
    if dx <= 0 or dy >= 0:
        raise ValueError("expected east-right, north-up grid")
    return {
        "left": lon0 + x0 * to_deg,
        "dlon": dx * to_deg,
        "top": y0 * to_deg,
        "dlat": -dy * to_deg,
        "width": ds.width,
        "height": ds.height,
    }


def overlap_matrix(out_edges, src_start: float, src_step: float, src_n: int, period: float | None):
    """Sparse (len(out_edges)-1, src_n) matrix of overlap lengths in degrees.

    src_step must be positive; callers express descending axes as distances.
    """
    if src_step <= 0:
        raise ValueError("src_step must be positive")
    import numpy as np
    from scipy import sparse

    rows, cols, vals = [], [], []
    shifts = (-period, 0.0, period) if period else (0.0,)
    for k in range(len(out_edges) - 1):
        a, b = out_edges[k], out_edges[k + 1]
        lo_, hi_ = min(a, b), max(a, b)
        for s in shifts:
            lo, hi = lo_ - s, hi_ - s
            i0 = max(0, int(math.floor((lo - src_start) / src_step)))
            i1 = min(src_n, int(math.ceil((hi - src_start) / src_step)))
            for i in range(i0, i1):
                e0 = src_start + i * src_step
                w = min(hi, e0 + src_step) - max(lo, e0)
                if w > 1e-12:
                    rows.append(k)
                    cols.append(i)
                    vals.append(w)
    n = len(out_edges) - 1
    return sparse.csr_matrix((np.array(vals), (rows, cols)), shape=(n, src_n))


def regrid(moon: dict):
    import numpy as np
    from rasterio.windows import Window

    with open_source(moon) as ds:
        g = source_geometry(ds)
        left = ((g["left"] + 180.0) % 360.0) - 180.0
        expected = moon["expectedLeftEdgeEast"]
        if abs(((left - expected + 180.0) % 360.0) - 180.0) > g["dlon"]:
            raise SystemExit(f"{moon['id']}: left edge {left:.4f} E does not match label-derived {expected} E")
        span_lon = g["width"] * g["dlon"]
        span_lat = g["height"] * g["dlat"]
        if not (359.0 < span_lon < 361.0 and 179.0 < span_lat < 181.0 and abs(g["top"] - 90.0) < g["dlat"]):
            raise SystemExit(f"{moon['id']}: not a global grid ({span_lon:.3f} x {span_lat:.3f}, top {g['top']:.3f})")
        native_w = int(round(360.0 / g["dlon"]))
        width = min(SOURCES["target"]["maxWidth"], native_w - native_w % 2)
        height = width // 2
        lon_edges = np.linspace(-180.0, 180.0, width + 1)
        lat_edges = np.linspace(90.0, -90.0, height + 1)
        wx = overlap_matrix(lon_edges, g["left"], g["dlon"], g["width"], 360.0).T.tocsr()
        wy = overlap_matrix(g["top"] - lat_edges, 0.0, g["dlat"], g["height"], None)
        bands = min(ds.count, 3)
        nodata = ds.nodata if ds.nodata is not None else 0
        num = np.zeros((bands, g["height"], width), dtype=np.float32)
        den = np.zeros((g["height"], width), dtype=np.float32)
        step = 512
        for r0 in range(0, g["height"], step):
            n = min(step, g["height"] - r0)
            block = ds.read(list(range(1, bands + 1)), window=Window(0, r0, g["width"], n)).astype(np.float64)
            valid = np.any(block != nodata, axis=0).astype(np.float64)
            den[r0 : r0 + n] = valid @ wx
            for b in range(bands):
                num[b, r0 : r0 + n] = (block[b] * valid) @ wx
        cover = wy @ den
        area = (wy @ np.ones((g["height"], 1))) @ (np.ones((1, g["width"])) @ wx)
        frac = np.divide(cover, area, out=np.zeros_like(cover), where=area > 0)
        out = np.zeros((bands, height, width), dtype=np.float64)
        for b in range(bands):
            out[b] = np.divide(wy @ num[b], cover, out=np.zeros_like(cover), where=cover > 0)
        mask = frac >= 0.5
        img = np.clip(np.rint(out), 0, 255).astype(np.uint8)
        img[:, ~mask] = 0
        stats = {
            "sourceWidth": g["width"],
            "sourceHeight": g["height"],
            "sourceLeftEdgeEast": round(left, 6),
            "sourcePixelDegrees": round(g["dlon"], 9),
            "sourceBands": ds.count,
            "coveredFraction": float(mask.mean()),
            "coveredAreaFraction": float((mask * np.cos(np.radians((lat_edges[:-1] + lat_edges[1:]) / 2))[:, None]).sum()
                                         / (np.cos(np.radians((lat_edges[:-1] + lat_edges[1:]) / 2)).sum() * width)),
        }
        return img, mask, stats, width, height


def build(moon: dict) -> None:
    from PIL import Image

    fetched = json.loads((RAW / moon["id"] / "fetch.json").read_text(encoding="utf-8"))
    if digest(raw_path(moon), "sha256") != fetched["sha256"]:
        sys.exit(f"{moon['id']}: raw file changed since fetch")
    img, mask, stats, width, height = regrid(moon)
    bands = img.shape[0]
    has_gaps = not mask.all()
    if bands == 1:
        planes = [img[0]] + ([mask.astype("uint8") * 255] if has_gaps else [])
        mode = "LA" if has_gaps else "L"
    else:
        planes = [img[0], img[1], img[2]] + ([mask.astype("uint8") * 255] if has_gaps else [])
        mode = "RGBA" if has_gaps else "RGB"
    import numpy as np

    pil = Image.fromarray(np.dstack(planes) if len(planes) > 1 else planes[0], mode)
    name = f"{moon['id']}.png"
    pil.save(OUT / name, optimize=True)
    gap = (
        f" {100 * (1 - stats['coveredAreaFraction']):.3f}% of the surface area has no source data and is transparent (alpha 0); nothing was filled."
        if has_gaps
        else " The source has no no-data pixels at this resolution; no filling was done."
    )
    description = (
        f"{moon['notes']} Regridded by Orbcraft tools/solar/moons/moons.py from the {stats['sourceWidth']}x{stats['sourceHeight']} "
        f"{'colour' if bands == 3 else 'monochrome'} USGS source by area-weighted averaging to {width}x{height} "
        f"({'reduced' if width < stats['sourceWidth'] - 1 else 'native resolution, not enlarged'}); no contrast, colour or sharpening changes."
        f"{gap} Grid: pixel centres from -180 to +180 east-positive longitude and +90 to -90 planetocentric latitude on the "
        f"product's sphere; source left edge was {stats['sourceLeftEdgeEast']} E and was rolled to -180 E."
    )
    meta = {
        "id": moon["id"],
        "naif": moon["naif"],
        "name": moon["name"],
        "color": {
            "file": name,
            "width": width,
            "height": height,
            "sourceUrl": moon["sourceUrl"],
            "downloadUrl": moon["downloadUrl"],
            "sha256": fetched["sha256"],
            "credit": moon["credit"],
            "licenseUrl": moon.get("licenseUrl", SOURCES["licenseUrl"]),
            "description": description,
        },
    }
    (OUT / f"{moon['id']}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    stats_path = CHECK / f"{moon['id']}.stats.json"
    stats_path.parent.mkdir(parents=True, exist_ok=True)
    stats_path.write_text(json.dumps({**stats, "mode": mode, "md5Verified": fetched.get("md5Verified", False)}, indent=2) + "\n", encoding="utf-8")
    print(f"{moon['id']}: {name} {width}x{height} {mode} covered {stats['coveredAreaFraction']:.4f}")


def gazetteer_points(moon: dict, limit: int = 40) -> list[tuple[str, float, float, float]]:
    import re

    kmz = RAW / moon["id"] / f"{moon['gazetteer']}_nomenclature_center_pts.kmz"
    with zipfile.ZipFile(kmz) as z:
        kml = z.read(next(n for n in z.namelist() if n.endswith(".kml"))).decode("utf-8", "replace")
    pts = []
    for pm in re.findall(r"<Placemark.*?</Placemark>", kml, re.S):
        def field(k):
            m = re.search(rf'<SimpleData name="{k}">(.*?)</SimpleData>', pm)
            return m.group(1) if m else ""
        try:
            d = float(field("diameter") or 0)
            lon = float(field("center_lon"))
            lat = float(field("center_lat"))
        except ValueError:
            continue
        if field("code") in ("AA", "PE", "MA", "FA", "CH", "LA", "RE"):
            pts.append((field("clean_name"), lon, lat, d))
    pts.sort(key=lambda p: -p[3])
    return pts[:limit]


def verify(moon: dict) -> None:
    import numpy as np
    from PIL import Image, ImageDraw

    src = Image.open(OUT / f"{moon['id']}.png")
    arr = np.asarray(src.convert("L"), dtype=np.float64)
    alpha = np.asarray(src.getchannel("A")) if src.mode in ("LA", "RGBA") else np.full(arr.shape, 255)
    ok = (alpha[:, 0] > 0) & (alpha[:, -1] > 0)
    seam = float(np.abs(arr[ok, 0] - arr[ok, -1]).mean()) if ok.any() else float("nan")
    inner = float(np.abs(arr[ok, 1:] - arr[ok, :-1]).mean()) if ok.any() else float("nan")
    w = 2048
    prev = src.convert("RGB").resize((w, w // 2), Image.Resampling.BOX)
    draw = ImageDraw.Draw(prev)
    pts = gazetteer_points(moon)
    for name, lon, lat, _ in pts:
        lon = ((lon + 180.0) % 360.0) - 180.0
        x = (lon + 180.0) / 360.0 * w
        y = (90.0 - lat) / 180.0 * (w // 2)
        draw.ellipse((x - 5, y - 5, x + 5, y + 5), outline=(255, 40, 40), width=2)
        draw.text((x + 7, y - 6), name, fill=(255, 220, 0))
    CHECK.mkdir(parents=True, exist_ok=True)
    prev.save(CHECK / f"{moon['id']}.gazetteer.jpg", quality=88)
    print(f"{moon['id']}: seam mean |diff| {seam:.2f} vs adjacent-column {inner:.2f}; {len(pts)} gazetteer features drawn")


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ("fetch", "build", "verify"):
        sys.exit(__doc__)
    cmd, ids = argv[0], argv[1:]
    OUT.mkdir(parents=True, exist_ok=True)
    for moon in entries(ids):
        {"fetch": fetch, "build": build, "verify": verify}[cmd](moon)


if __name__ == "__main__":
    main(sys.argv[1:])
