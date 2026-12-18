"""Check the normalised giant-planet textures against their source maps.

Usage (from the repository root):
    uv run --no-project --with numpy --with pillow python -I tools/solar/giants/verify.py [--out DIR] [--only ID ...]

For every body: the JSON has exactly the agreed fields and its sha256 equals the
hash of the raw download; the PNG is 8-bit RGB (no alpha), 2:1, never larger than
the source; no observed pixel is black and every no-data pixel of
<id>.coverage.png is black; the longitude roll is checked by correlating column profiles of
the source and the texture; the latitude axis (north up, planetographic ->
planetocentric) is checked against an independent per-row sampling of the source.
Exit code 1 when any check fails.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import warnings
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
warnings.filterwarnings("ignore", message="Mean of empty slice")
FIELDS = ["id", "naif", "name", "color"]
COLOR_FIELDS = ["file", "width", "height", "sourceUrl", "downloadUrl", "sha256", "credit", "licenseUrl", "description"]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/giants"))
    ap.add_argument("--only", nargs="*", default=None)
    args = ap.parse_args()
    out = Path(args.out)
    spec = json.loads((HERE / "sources.json").read_text(encoding="utf8"))
    failures = 0
    log = json.loads((out / "normalize-log.json").read_text(encoding="utf8"))
    lat_kind = log["latitude"]  # "centric" (default) or "graphic"

    def check(name: str, ok: bool, detail: str = "") -> None:
        nonlocal failures
        print(f"  {'ok  ' if ok else 'FAIL'} {name}{(': ' + detail) if detail else ''}")
        failures += 0 if ok else 1

    for body in spec["bodies"]:
        bid = body["id"]
        if args.only and bid not in args.only:
            continue
        print(bid)
        meta = json.loads((out / f"{bid}.json").read_text(encoding="utf8"))
        raw = out / "raw" / bid / body["file"]
        check("json fields", list(meta) == FIELDS and list(meta["color"]) == COLOR_FIELDS)
        check("id/naif/name", (meta["id"], meta["naif"], meta["name"]) == (bid, body["naif"], body["name"]))
        check("sha256 = raw download", meta["color"]["sha256"] == sha256(raw) == body["sha256"])
        check("file name", meta["color"]["file"] == f"{bid}.png")
        check("non-empty text", all(meta["color"][k] for k in COLOR_FIELDS))

        im = Image.open(out / f"{bid}.png")
        check("png is 8-bit RGB", im.mode == "RGB", im.mode)
        w, h = im.size
        check("size matches json", (w, h) == (meta["color"]["width"], meta["color"]["height"]), f"{w}x{h}")
        check("2:1", w == 2 * h)
        geo = body["geometry"]
        check("not enlarged", w <= geo["sourceWidth"], f"{w} <= {geo['sourceWidth']}")
        out_rgb = np.asarray(im).astype(float)
        mask = np.asarray(Image.open(out / f"{bid}.coverage.png")) > 127
        black = (out_rgb == 0).all(axis=2)
        check("no observed pixel is black", not (black & mask).any(), f"{int((black & mask).sum())} pixels")
        check("every no-data pixel is black", bool(black[~mask].all()))

        src = np.asarray(Image.open(raw).convert("RGB")).astype(float)
        sh, sw = src.shape[:2]
        sval = (src != 0).any(axis=2)

        # longitude: column luminance profile of the texture vs. the source rolled by half a turn
        lum_s = np.where(sval, src.mean(axis=2), np.nan)
        lum_o = np.where(mask, out_rgb.mean(axis=2), np.nan)
        band_s = slice(int(sh * 0.30), int(sh * 0.70))
        band_o = slice(int(h * 0.30), int(h * 0.70))
        prof_s = np.nanmean(lum_s[band_s], axis=0)
        prof_o = np.nanmean(lum_o[band_o], axis=0)
        if geo["columns"] == "node":  # 361 columns: drop the duplicate 360 deg column
            prof_s = prof_s[:-1]
        n = len(prof_o)
        # expected: output column i (lon -180 + (i+.5)dx) is source column i + n/2 (cell) or i + n/2 - .5 (node)
        scores = []
        for shift in range(n):
            ps = np.roll(prof_s, -shift)[:n]
            a, b = ps - ps.mean(), prof_o - prof_o.mean()
            scores.append(float((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum())))
        best = int(np.argmax(scores))
        # node-registered sources sit half a column off the output cell centres: 360 and 361 are both right
        allowed = {n // 2, n // 2 + 1} if geo["columns"] == "node" else {n // 2}
        check("longitude roll = half a turn", best in allowed and scores[best] > 0.9, f"best shift {best} of {n} (allowed {sorted(allowed)}), r={scores[best]:.4f}")

        # latitude: independent per-row sampling of the source
        a_eq, b_pol = geo["radiiM"]
        lat_c = 90.0 - (np.arange(h) + 0.5) * (180.0 / h)
        lat_g = np.degrees(np.arctan((a_eq / b_pol) ** 2 * np.tan(np.radians(lat_c)))) if lat_kind == "centric" else lat_c
        if geo["rows"] == "cell":
            r_src = (90.0 - lat_g) / (180.0 / sh) - 0.5
        else:
            r_src = (90.0 - lat_g) / (180.0 / (sh - 1))
        row_s = np.nanmean(lum_s, axis=1)
        okrow = ~np.isnan(row_s)
        # linear interpolation of the source row-mean profile over observed rows only
        rows = np.flatnonzero(okrow)
        pred = np.interp(r_src, rows, row_s[rows])
        pred[(r_src < rows[0] - 1) | (r_src > rows[-1] + 1)] = np.nan
        row_o = np.nanmean(lum_o, axis=1)
        good = ~np.isnan(pred) & ~np.isnan(row_o) & (mask.mean(axis=1) > 0.999)
        err = float(np.abs(pred[good] - row_o[good]).mean())
        check("latitude profile matches independent sampling (mean |dY| < 2.5 of 255)", err < 2.5, f"{err:.3f} over {int(good.sum())} rows")
        # orientation: an inverted texture must fit clearly worse
        both = good & ~np.isnan(row_o[::-1])
        flipped = float(np.abs(pred[both] - row_o[::-1][both]).mean())
        check("north-up (a flipped texture fits worse)", flipped > err * 5, f"north-up {err:.3f}, flipped {flipped:.2f}")

        if bid == "jupiter":
            # landmark: the Great Red Spot is the most orange 25x25 px patch; it sits near 20 deg S (planetocentric)
            r, g, b = out_rgb[..., 0], out_rgb[..., 1], out_rgb[..., 2]
            score = (r - b) * ((r > 150) & (g > 60) & (g < 140))
            k = max(3, w // 144) | 1
            c = np.pad(np.cumsum(np.cumsum(score, axis=0), axis=1), ((1, 0), (1, 0)))
            box = c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]
            j, i = np.unravel_index(int(np.argmax(box)), box.shape)
            lat = 90.0 - (j + k / 2) * 180.0 / h
            lon = -180.0 + (i + k / 2) * 360.0 / w
            lo, hi = (-24.0, -16.0) if lat_kind == "centric" else (-26.0, -18.0)
            check("landmark: Great Red Spot in the southern hemisphere near 20 deg S", lo < lat < hi, f"lat {lat:.2f}, lon {lon:.2f} E (= {(-lon) % 360:.1f} W)")

    print("FAILED" if failures else "all checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
