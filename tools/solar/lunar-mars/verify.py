"""Check the normalized Moon/Mars grids: metadata, source hashes and landmark placement.

Usage (from the repository root, after normalize.py):
    uv run --no-project --with numpy --with pillow python -I tools/solar/lunar-mars/verify.py [--out DIR] [--preview DIR]

Landmarks test orientation (north up, east-positive, 0 deg at the centre
column) independently of the code that wrote the grids: a mirrored, flipped
or half-rolled grid fails them.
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
ROOT = Path(__file__).resolve().parents[3]
KEYS = {"id", "naif", "name", "color", "elevation"}
LAYER_KEYS = {"file", "width", "height", "sourceUrl", "downloadUrl", "sha256", "credit", "licenseUrl", "description"}


def pix(lon: float, lat: float, w: int, h: int) -> tuple[int, int]:
    col = int(np.floor((lon + 180.0) / 360.0 * w)) % w
    row = min(h - 1, max(0, int(np.floor((90.0 - lat) / 180.0 * h))))
    return row, col


def box(a: np.ndarray, lon0: float, lon1: float, lat0: float, lat1: float) -> np.ndarray:
    h, w = a.shape[:2]
    r1, c0 = pix(lon0, lat0, w, h)
    r0, c1 = pix(lon1, lat1, w, h)
    return a[r0:r1 + 1, c0:c1 + 1]


def where(a: np.ndarray, flat: int) -> tuple[float, float]:
    h, w = a.shape
    r, c = divmod(int(flat), w)
    return -180.0 + (c + 0.5) * 360.0 / w, 90.0 - (r + 0.5) * 180.0 / h


def near(got: tuple[float, float], want: tuple[float, float], tol: float) -> bool:
    dlon = (got[0] - want[0] + 180.0) % 360.0 - 180.0
    return abs(dlon) <= tol and abs(got[1] - want[1]) <= tol


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/lunar-mars"))
    ap.add_argument("--preview", default=None, help="write 1024x512 quick-look PNGs here")
    args = ap.parse_args()
    out = Path(args.out)
    sums = dict(l.split()[::-1] for l in (out / "raw/SHA256SUMS").read_text().splitlines())
    fails: list[str] = []

    def check(ok: bool, msg: str) -> None:
        print(("ok   " if ok else "FAIL ") + msg)
        if not ok:
            fails.append(msg)

    # Landmarks: (lon E, lat N) planetocentric.
    elev_marks = {
        # LOLA global extremes (Smith et al. 2010): high on the far-side highlands rim near Korolev,
        # low in Antoniadi crater inside South Pole-Aitken.
        "moon": {"max": ((-158.6, 5.4), 3.0), "min": ((-172.4, -70.4), 3.0)},
        # MOLA extremes: Olympus Mons summit; lowest point anywhere on the Hellas floor
        # (basin centre 70.5E 42.4S, ~2300 km across; deepest part is its north-west floor).
        "mars": {"max": ((-133.8, 18.65), 2.0), "min": ((70.5, -42.4), 12.0)},
    }
    for body in ("moon", "mars"):
        meta = json.loads((out / f"{body}.json").read_text(encoding="utf8"))
        check(set(meta) <= KEYS and {"id", "naif", "name"} <= set(meta), f"{body}.json keys {sorted(meta)}")
        for layer in ("color", "elevation"):
            m = meta.get(layer)
            if not m:
                continue
            need = LAYER_KEYS | ({"datum"} if layer == "elevation" else set())
            check(set(m) == need, f"{body}.{layer} keys")
            check(m["width"] == 2 * m["height"], f"{body}.{layer} 2:1 ({m['width']}x{m['height']})")
            check(m["sha256"] in sums.values(), f"{body}.{layer} sha256 matches a downloaded source")
            raw_name = m["downloadUrl"].rsplit("/", 1)[1]
            check(sums.get(raw_name) == m["sha256"], f"{body}.{layer} sha256 is that of {raw_name}")

        e = meta["elevation"]
        buf = (out / e["file"]).read_bytes()
        check(len(buf) == e["width"] * e["height"] * 2, f"{body}.i16 byte length")
        z = np.frombuffer(buf, dtype="<i2").reshape(e["height"], e["width"])
        valid = z != -32768
        zmax = where(z, np.argmax(np.where(valid, z, -32768)))
        zmin = where(z, np.argmin(np.where(valid, z, 32767)))
        print(f"     {body} elevation range {z[valid].min()}..{z[valid].max()} m, max at {zmax}, min at {zmin}, "
              f"nodata {int((~valid).sum())}")
        (want, tol) = elev_marks[body]["max"]
        check(near(zmax, want, tol), f"{body} highest point near {want}")
        (want, tol) = elev_marks[body]["min"]
        check(near(zmin, want, tol), f"{body} lowest point near {want}")

        c = meta["color"]
        img = np.asarray(Image.open(out / c["file"]).convert("RGB"))
        check(img.shape == (c["height"], c["width"], 3), f"{body}.png shape {img.shape}")
        lum = img.astype(np.float32).mean(-1)
        g = float(lum.mean())
        if body == "moon":
            # Near-side maria are dark; Tycho (ray crater, -11.36E, -43.31N) is bright;
            # far side (around 180) is highland-bright. A half roll would swap them.
            imb = float(box(lum, -25, -5, 28, 42).mean())
            tyc = float(box(lum, -12.5, -10.2, -44.2, -42.4).mean())
            far = float(box(lum, 150, 179.9, -20, 20).mean())
            check(imb < 0.8 * g, f"moon Mare Imbrium dark ({imb:.1f} vs mean {g:.1f})")
            check(tyc > 1.15 * g, f"moon Tycho bright ({tyc:.1f} vs mean {g:.1f})")
            check(far > imb * 1.3, f"moon far-side highlands brighter than Imbrium ({far:.1f})")
            # Mare Crisium (east limb, +59E, +17N) dark; its mirror (-59E) is Oceanus Procellarum-edge,
            # so test against the highlands just south of Crisium instead.
            cri = float(box(lum, 54, 64, 12, 22).mean())
            check(cri < 0.8 * g, f"moon Mare Crisium dark at +59E ({cri:.1f})")
        else:
            syr = float(box(lum, 64, 74, 4, 14).mean())  # Syrtis Major, dark
            ara = float(box(lum, 10, 30, 10, 25).mean())  # Arabia Terra, bright
            mir = float(box(lum, -74, -64, 4, 14).mean())  # mirror of Syrtis (Tharsis/Amazonis side)
            check(syr < 0.8 * ara, f"mars Syrtis Major darker than Arabia ({syr:.1f} vs {ara:.1f})")
            check(syr < mir, f"mars Syrtis at +69E darker than its east/west mirror ({mir:.1f})")
            # Olympus Mons aureole and Tharsis should line up with the elevation high.
            col_r, col_c = pix(-133.8, 18.65, *img.shape[1::-1])
            print(f"     mars colour at Olympus summit {img[col_r, col_c].tolist()}")
        if args.preview:
            p = Path(args.preview)
            p.mkdir(parents=True, exist_ok=True)
            Image.fromarray(img).resize((1024, 512), Image.BOX).save(p / f"{body}-color.png")
            zz = np.where(valid, z, np.nan).astype(np.float32)
            n = (zz - np.nanmin(zz)) / (np.nanmax(zz) - np.nanmin(zz)) * 255
            Image.fromarray(np.nan_to_num(n).astype(np.uint8)).resize((1024, 512), Image.BOX).save(p / f"{body}-elev.png")
        digest = hashlib.sha256((out / c["file"]).read_bytes()).hexdigest()
        print(f"     {c['file']} sha256 {digest}")
        print(f"     {e['file']} sha256 {hashlib.sha256(buf).hexdigest()}")
    print("FAILED: " + "; ".join(fails) if fails else "all checks passed")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
