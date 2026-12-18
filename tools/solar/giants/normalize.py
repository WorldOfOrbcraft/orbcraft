"""Turn the pinned OPAL colour maps into Orbcraft equirectangular textures.

Usage (from the repository root):
    uv run --no-project --with numpy --with pillow python -I tools/solar/giants/normalize.py \
        [--out DIR] [--only jupiter saturn ...] [--latitude centric|graphic] [--preview DIR]

Reads DIR/raw/<id>/ (written by fetch.py) and writes, in DIR (default
.local/solar-source/giants/):
    <id>.png             8-bit sRGB RGB, no alpha
    <id>.json            {id,naif,name,color:{...}} metadata for the Solar pipeline
    <id>.coverage.png    8-bit mask, 255 = observed, 0 = no data (same grid)
    <id>.notes.json      machine-readable provenance: epoch, geometry, coverage
    normalize-log.json   run log

Output grid: equirectangular, body-fixed, east-positive longitude -180..180,
north-positive latitude +90..-90, W x H with W = 2H. Pixel (col,row) covers
lon [-180+col*dx, -180+(col+1)*dx], lat [90-(row+1)*dy, 90-row*dy]; row 0 is
north, column 0 starts at -180. The size is the source sampling, never larger.

Method: every source sample is a box of constant colour; each output pixel is
the exact area average of the source boxes it overlaps (separable cumulative
integral), normalised over observed samples only. Pure black (0,0,0) in the
OPAL previews is "not observed". An output pixel with less than half of its
footprint observed stays black; nothing is filled or inpainted.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
VALID_MIN = 0.5  # share of an output pixel's footprint that must be observed


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    return h.hexdigest()


def cum_integral(values: np.ndarray, edges: np.ndarray, x: np.ndarray) -> np.ndarray:
    """Integral from edges[0] to x of the piecewise-constant `values` (axis 0).

    values has shape (n, ...) and edges (n+1,), strictly increasing; x is (m,).
    Returns (m, ...). Exact for box samples.
    """
    width = np.diff(edges).reshape((-1,) + (1,) * (values.ndim - 1))
    cum = np.concatenate([np.zeros((1,) + values.shape[1:]), np.cumsum(values * width, axis=0)])
    x = np.clip(x, edges[0], edges[-1])
    idx = np.clip(np.searchsorted(edges, x, side="right") - 1, 0, len(values) - 1)
    frac = (x - edges[idx]).reshape((-1,) + (1,) * (values.ndim - 1))
    return cum[idx] + values[idx] * frac


def box_average(values: np.ndarray, edges: np.ndarray, out_edges: np.ndarray) -> np.ndarray:
    """Sum over [out_edges[k], out_edges[k+1]] of values*dx (not divided by width)."""
    c = cum_integral(values, edges, out_edges)
    return c[1:] - c[:-1]


def tiled_columns(geo: dict, ncols: int) -> np.ndarray:
    """East-longitude edges (degrees) of the source columns, tiled -360/0/+360."""
    dx = 360.0 / ncols
    base = np.arange(ncols + 1) * dx
    if geo["columns"] == "node":
        base = base - dx / 2  # node centred: column c is centred on c*dx
    edges = np.concatenate([base[:-1] - 360.0, base[:-1], base[:-1] + 360.0, [base[-1] + 360.0]])
    return edges


def source_rows(geo: dict, nrows: int) -> np.ndarray:
    """Latitude edges (planetographic, increasing = south->north) of the source rows."""
    if geo["rows"] == "cell":
        edges = 90.0 - np.arange(nrows + 1) * (180.0 / nrows)
    else:  # node registered: row r is centred on 90 - r*dy; the two pole rows are half height
        dy = 180.0 / (nrows - 1)
        edges = np.concatenate([[90.0], 90.0 - (np.arange(1, nrows) - 0.5) * dy, [-90.0]])
    return edges[::-1].copy()


def centric_to_graphic(lat_c: np.ndarray, a: float, b: float) -> np.ndarray:
    """tan(phi_g) = (a/b)^2 tan(phi_c); exact at the poles."""
    out = np.degrees(np.arctan((a / b) ** 2 * np.tan(np.radians(np.clip(lat_c, -89.999999999, 89.999999999)))))
    out = np.where(lat_c >= 90.0, 90.0, out)
    return np.where(lat_c <= -90.0, -90.0, out)


def resample(rgb: np.ndarray, geo: dict, lat_kind: str) -> tuple[np.ndarray, np.ndarray, dict]:
    assert geo["eastIncreases"] == "right", "only east-to-the-right sources are implemented"
    h, w = rgb.shape[:2]
    info: dict = {}
    src = rgb.astype(np.float64)
    valid = (rgb != 0).any(axis=2).astype(np.float64)
    if geo["columns"] == "node" and geo.get("wrapColumn"):
        # columns 0 and w-1 are the same meridian (0 and 360 deg): merge them, observed samples only
        info["wrapColumnMaxAbsDiff"] = float(np.abs(src[:, 0] - src[:, -1]).max())
        v0, v1 = valid[:, :1], valid[:, -1:]
        both = v0 + v1
        merged = (src[:, :1] * v0[..., None] + src[:, -1:] * v1[..., None]) / np.maximum(both, 1)[..., None]
        src = np.concatenate([merged, src[:, 1:-1]], axis=1)
        valid = np.concatenate([(both > 0).astype(np.float64), valid[:, 1:-1]], axis=1)
        w -= 1

    out_w = w
    out_h = out_w // 2
    # rows (planetocentric output -> planetographic source coordinates)
    lat_edges_out = 90.0 - np.arange(out_h + 1) * (180.0 / out_h)  # north -> south
    if lat_kind == "centric":
        lat_g = centric_to_graphic(lat_edges_out, *geo["radiiM"])
    else:
        lat_g = lat_edges_out
    rows_e = source_rows(geo, h)  # south -> north, increasing
    pos_r = lat_g[::-1]  # south -> north
    src_r = src[::-1]
    val_r = valid[::-1]
    cols_e = tiled_columns(geo, w)
    e_out = 180.0 + np.arange(out_w + 1) * (360.0 / out_w)  # lon -180.. -> E 180..540

    def tile(a: np.ndarray) -> np.ndarray:
        return np.concatenate([a, a, a], axis=1)

    # vertical pass first (axis 0), then horizontal on the transposed result
    chan_v = [box_average(src_r[..., c] * val_r, rows_e, pos_r) for c in range(3)]
    mask_v = box_average(val_r, rows_e, pos_r)
    height_g = np.abs(np.diff(pos_r))[:, None]  # graphic height of each output row (south -> north)

    num = np.empty((out_h, out_w, 3))
    for c in range(3):
        t = tile(chan_v[c]).T  # (3w, out_h)
        num[..., c] = box_average(t, cols_e, e_out).T[::-1]
    mt = tile(mask_v).T
    den = box_average(mt, cols_e, e_out).T[::-1]
    footprint = height_g[::-1] * (360.0 / out_w)
    cover = den / footprint
    ok = cover >= VALID_MIN
    out = np.zeros((out_h, out_w, 3))
    safe = np.where(den > 0, den, 1.0)[..., None]
    out[ok] = (num / safe)[ok]
    # output column 0 starts at lon -180 = E 180; rows already north -> south
    img = np.floor(np.clip(out, 0, 255) + 0.5).astype(np.uint8)
    # a pixel that rounds to pure black while observed would read as a gap; keep it observed
    # by raising the darkest channel to 1 only where the source itself had a non-zero value.
    dark = ok & (img == 0).all(axis=2)
    img[dark, 0] = 1
    info["observedFraction"] = float(ok.mean())
    info["darkObservedPixels"] = int(dark.sum())
    return img, ok, info


def coverage_rows(ok: np.ndarray) -> dict:
    h = ok.shape[0]
    share = ok.mean(axis=1)
    dy = 180.0 / h
    lat = 90.0 - (np.arange(h) + 0.5) * dy
    mostly = np.flatnonzero(share >= 0.5)
    full = np.flatnonzero(share >= 0.999)
    w = np.cos(np.radians(lat))
    return {
        "latRangeRowsMostlyObserved": [round(float(lat[mostly[0]]), 3), round(float(lat[mostly[-1]]), 3)] if len(mostly) else None,
        "latRangeRowsFullyObserved": [round(float(lat[full[0]]), 3), round(float(lat[full[-1]]), 3)] if len(full) else None,
        "observedFraction": round(float(ok.mean()), 4),
        "observedAreaFraction": round(float((share * w).sum() / w.sum()), 4),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/giants"))
    ap.add_argument("--only", nargs="*", default=None)
    ap.add_argument("--latitude", choices=["centric", "graphic"], default="centric")
    ap.add_argument("--preview", default=None, help="also write 1024-wide previews here")
    args = ap.parse_args()
    out = Path(args.out)
    spec = json.loads((HERE / "sources.json").read_text(encoding="utf8"))
    log = {"latitude": args.latitude, "bodies": {}}
    for body in spec["bodies"]:
        bid = body["id"]
        if args.only and bid not in args.only:
            continue
        src = out / "raw" / bid / body["file"]
        if not src.exists():
            print(f"{bid}: missing {src}; run fetch.py first", file=sys.stderr)
            return 1
        digest = sha256(src)
        if digest != body["sha256"]:
            print(f"{bid}: sha256 {digest} != pinned {body['sha256']}", file=sys.stderr)
            return 1
        rgb = np.asarray(Image.open(src).convert("RGB"))
        geo = body["geometry"]
        assert rgb.shape[1] == geo["sourceWidth"] and rgb.shape[0] == geo["sourceHeight"], (bid, rgb.shape)
        img, ok, info = resample(rgb, geo, args.latitude)
        h, w = img.shape[:2]
        assert w == 2 * h
        Image.fromarray(img, "RGB").save(out / f"{bid}.png", optimize=True)
        Image.fromarray((ok * 255).astype(np.uint8), "L").save(out / f"{bid}.coverage.png", optimize=True)
        if args.preview:
            pv = Path(args.preview)
            pv.mkdir(parents=True, exist_ok=True)
            im = Image.fromarray(img, "RGB")
            s = max(1, 1024 // w)
            im = im.resize((w * s, h * s), Image.NEAREST) if s > 1 else im.resize((1024, 512), Image.LANCZOS)
            im.save(pv / f"{bid}.png")
        cov = coverage_rows(ok)
        lat_note = (
            f"Latitude is planetocentric on the ellipsoid a={geo['radiiM'][0]} m, b={geo['radiiM'][1]} m "
            f"(converted from the source's planetographic latitude: tan(phi_c) = (b/a)^2 tan(phi_g))."
            if args.latitude == "centric"
            else "Latitude is left planetographic, exactly as in the source (no conversion)."
        )
        description = " ".join(
            [
                body["description"],
                f"Rotation {body['rotation']}, observed {body['observed']}.",
                lat_note,
                f"Longitude: east-positive, {geo['eastNote']}",
                f"Output {w}x{h} is the source sampling ({geo['sourceWidth']}x{geo['sourceHeight']}), not enlarged.",
                f"No data is left black (0,0,0), not filled: {100 * (1 - cov['observedFraction']):.1f} % of pixels "
                f"({body['gaps']}).",
                f"Latitudes outside about {body['reliableLatDeg'][0]:+d}..{body['reliableLatDeg'][1]:+d} deg (estimated) are streaked or noisy "
                "grazing-view data; they are kept as published, not removed.",
            ]
        )
        meta = {
            "id": bid,
            "naif": body["naif"],
            "name": body["name"],
            "color": {
                "file": f"{bid}.png",
                "width": w,
                "height": h,
                "sourceUrl": body["sourceUrl"],
                "downloadUrl": body["downloadUrl"],
                "sha256": digest,
                "credit": body["credit"],
                "licenseUrl": spec["licenseUrl"],
                "description": description,
            },
        }
        (out / f"{bid}.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
        notes = {
            "id": bid,
            "rotation": body["rotation"],
            "observed": body["observed"],
            "epoch": body.get("epoch"),
            "filters": body["filters"],
            "geometry": geo,
            "latitude": args.latitude,
            "coverage": cov,
            "resample": info,
            "gaps": body["gaps"],
            "reliableLatDeg": body["reliableLatDeg"],
            "limits": body["limits"],
        }
        (out / f"{bid}.notes.json").write_text(json.dumps(notes, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
        log["bodies"][bid] = {"width": w, "height": h, **cov, **info}
        print(f"{bid}: {w}x{h} observed {cov['observedFraction']:.1%} rows>=50% {cov['latRangeRowsMostlyObserved']}", flush=True)
    (out / "normalize-log.json").write_text(json.dumps(log, indent=2) + "\n", encoding="utf8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
