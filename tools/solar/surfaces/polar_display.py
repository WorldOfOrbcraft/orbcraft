"""Polar display corrections for the published Earth water layer (earth/water-<W>.u8.gz), as reversible XOR runs.

Display-selection data, not observation. It recomputes two narrow structural rules of .local/water-refine/scripts/refine.py
from the NASA BMNG masks and NOAA ETOPO 2022 (SHA-256 checked, read only, no network, no GSHHG/NE/JRC input) and keeps
nothing else of that study (no inland-lake removal, no coast moves):

  P1 polar  source pixel centre latitude <= -88, ETOPO 2022 ice surface > 1000 m, oceanmask count > 0, and the pixel belongs
            to an oceanmask component (8-connected, east-west wrap) other than the main ocean -> water count 0. This is
            the subset of refine.py P1 (orphan ocean, median ETOPO > +100 m) that covers the 90S row and the 89S ring.
  P2 seam   exactly refine.py P2 (window 24 px each side of the antimeridian; the row run of water count < 15 that contains
            the seam, bounded inside the window by water >= 15 at both ends, every pixel ETOPO <= -200 m -> water 16),
            applied only on rows whose centre latitude is in [-79, -67] (Ross Sea) or >= 83 (Arctic Ocean).

Both rules run on the 21600x10800 count grid; each level is resampled exactly like build.py build_water
(common.area_resize, float64, band_rows 256, rint ties-to-even) for the original and the corrected counts. The original
result must equal the published decoded bytes. Output: one TS module mapping each level's published decodedSha256 to a
base64 gzip (level 9, mtime 0) of records <u32 LE start pixel><u16 LE run length L><L bytes original XOR target>.
Runs stay inside one row, ascending and disjoint; zero-XOR gaps of at most GAP bytes inside a row may be merged.

Usage (from the repo root):  python tools/solar/surfaces/polar_display.py [--out-ts src/solar/earthWaterDeltas.ts]
                                                                           [--work .local/polar-display]
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import struct
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import numpy as np  # noqa: E402
from scipy import ndimage  # noqa: E402

import common as C  # noqa: E402
from build import load_water_counts  # noqa: E402

REPO = HERE.parents[2]
BMNG = REPO / ".local/modern-water/raw/bmng-landmask"
ETOPO = REPO.parent / "worldoforbcraft.github.io/.local/elevation/noaa-surface.tif"
PUB = REPO / "public/packs/solar/surfaces/earth"
EVIDENCE = REPO / ".local/water-refine/out/delta.npz"
SOURCES = {
    "watermask": (BMNG / "world.watermask.21600x10800.png", "a409f2595be648ecb85485fae03653cb6ab5e2e8f0d7a90353ff462e4b8e407e"),
    "oceanmask": (BMNG / "world.oceanmask.21600x10800.png", "59da894589c3e4a6a74dc6ddca5668578fecc4ff1830d247d7dbe960fdd1e150"),
    "etopo": (ETOPO, "9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e"),
}
LEVELS = (512, 2048, 4096, 8192)
W0, H0 = 21600, 10800
P = dict(POLE_LAT=-88.0, POLE_ZMIN=1000, SEAM=24, ZDEEP=-200, WET=15, ROSS=(-79.0, -67.0), ARCTIC=83.0, GAP=8)


def sha_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""):
            h.update(b)
    return h.hexdigest()


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def label_wrap(m: np.ndarray) -> np.ndarray:
    """8-connected labels with the east and west edges joined (same as refine.py label_wrap)."""
    lab, n = ndimage.label(m, structure=np.ones((3, 3), int))
    parent = np.arange(n + 1)

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    a, b = lab[:, 0], lab[:, -1]
    for p, q in ((a, b), (a[1:], b[:-1]), (a[:-1], b[1:])):
        for x, y in set(zip(p.tolist(), q.tolist())):
            if x and y:
                rx, ry = find(x), find(y)
                if rx != ry:
                    parent[max(rx, ry)] = min(rx, ry)
    root = np.array([find(i) for i in range(n + 1)])
    return root[lab]


def load_inputs():
    for k, (p, s) in SOURCES.items():
        got = sha_file(p)
        if got != s:
            raise SystemExit(f"{k}: {p} sha256 {got} != {s}")
    w = load_water_counts(SOURCES["watermask"][0], W0, H0)
    o = load_water_counts(SOURCES["oceanmask"][0], W0, H0)
    from PIL import Image
    C.ensure_pil()
    with Image.open(SOURCES["etopo"][0]) as im:
        im.load()
        e = np.asarray(im, dtype=np.float32)
    assert e.shape == (H0, W0)
    e = np.clip(np.rint(e), -32767, 32767).astype(np.int16)  # as .local/water-refine/scripts/prep.py
    return w, o, e


def correct(w, o, e):
    lat = 90 - (np.arange(H0) + 0.5) * 180 / H0
    new = w.copy()
    rule = np.zeros((H0, W0), np.uint8)
    # P1 polar
    lab = label_wrap(o > 0)
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    main = int(sizes.argmax())
    rows = np.flatnonzero(lat <= P["POLE_LAT"])
    sub = (o[rows] > 0) & (e[rows] > P["POLE_ZMIN"]) & (lab[rows] != main) & (lab[rows] != 0)
    ys, xs = np.nonzero(sub)
    ys = rows[ys]
    comps = sorted({int(c) for c in np.unique(lab[ys, xs])})
    new[ys, xs] = 0
    rule[ys, xs] = 1
    p1 = {"pixels": int(ys.size), "rows": [int(ys.min()), int(ys.max())] if ys.size else None,
          "lat_centre_range": [round(float(lat[ys].min()), 4), round(float(lat[ys].max()), 4)] if ys.size else None,
          "components": len(comps), "component_pixels_total": int(sizes[comps].sum()) if comps else 0,
          "etopo_min_m": int(e[ys, xs].min()) if ys.size else None, "water_count_removed": int(w[ys, xs].sum())}
    del lab
    # P2 seam, refine.py logic on rows restricted to Ross Sea and Arctic
    k = P["SEAM"]
    cols = np.r_[W0 - k:W0, 0:k]
    rowsel = np.flatnonzero(((lat >= P["ROSS"][0]) & (lat <= P["ROSS"][1])) | (lat >= P["ARCTIC"]))
    fix_y, fix_x = [], []
    for y in rowsel:
        bw = new[y, cols]
        land = bw < P["WET"]
        if not land[k - 1] and not land[k]:
            continue
        a = k - 1 if land[k - 1] else k
        b = a
        while a > 0 and land[a - 1]:
            a -= 1
        while b < 2 * k - 1 and land[b + 1]:
            b += 1
        if a == 0 or b == 2 * k - 1:
            continue
        if bw[a - 1] >= P["WET"] and bw[b + 1] >= P["WET"] and (e[y, cols[a:b + 1]] <= P["ZDEEP"]).all():
            fix_y += [y] * (b - a + 1)
            fix_x += list(cols[a:b + 1])
    fy, fx = np.asarray(fix_y, int), np.asarray(fix_x, int)
    p2 = {"pixels": int(fy.size), "water_count_added": int((16 - new[fy, fx].astype(int)).sum()) if fy.size else 0}
    for name, m in (("ross", lat[fy] < 0), ("arctic", lat[fy] > 0)):
        p2[name] = {"pixels": int(m.sum()),
                    "lat_centre_range": [round(float(lat[fy[m]].min()), 4), round(float(lat[fy[m]].max()), 4)] if m.any() else None,
                    "max_run": int(max((np.bincount(fy[m]).max() if m.any() else 0), 0))}
    new[fy, fx] = 16
    rule[fy, fx] = 2
    return new, rule, {"P1_polar": p1, "P2_seam": p2}


def check_evidence(w, new, rule):
    """Every change must be a change of the earlier study (.local/water-refine/out/delta.npz) with the same rule and value."""
    z = np.load(EVIDENCE)
    d, r = z["delta"], z["rule"]
    mine = new.astype(np.int8) - w.astype(np.int8)
    idx = np.flatnonzero(rule.ravel())
    ok = bool((r.ravel()[idx] == rule.ravel()[idx]).all() and (d.ravel()[idx] == mine.ravel()[idx]).all())
    if not ok:
        raise SystemExit("correction is not a subset of the water-refine evidence")
    return {"evidence_sha256": sha_file(EVIDENCE), "subset_of_evidence": ok,
            "evidence_rule1_pixels": int((r == 1).sum()), "evidence_rule2_pixels": int((r == 2).sum()),
            "kept_rule1": int((rule == 1).sum()), "kept_rule2": int((rule == 2).sum())}


def resample(count: np.ndarray, w: int) -> np.ndarray:
    h = w // 2
    share = C.area_resize(lambda a, b: count[a:b, :, None] / 16.0, H0, W0, 1, h, w, dtype=np.float64, band_rows=256)[..., 0]
    return np.rint(np.clip(share, 0.0, 1.0) * 255.0).astype(np.uint8)


def footprint(changed: np.ndarray, w: int) -> np.ndarray:
    """Destination cells whose area overlaps any changed source pixel."""
    h = w // 2
    ayc = C.area_matrix(H0, h, np.float64).tocsc()
    axc = C.area_matrix(W0, w, np.float64).tocsc()
    ys, xs = np.nonzero(changed)
    out = np.zeros((h, w), bool)
    rmap = {int(y): ayc[:, y].nonzero()[0] for y in np.unique(ys)}
    cmap = {int(x): axc[:, x].nonzero()[0] for x in np.unique(xs)}
    for y, x in zip(ys.tolist(), xs.tolist()):
        out[np.ix_(rmap[y], cmap[x])] = True
    return out


def encode_runs(orig: np.ndarray, target: np.ndarray, gap: int) -> tuple[bytes, list]:
    h, w = orig.shape
    x = np.bitwise_xor(orig, target)
    buf, runs = io.BytesIO(), []
    for y in np.flatnonzero(x.any(axis=1)):
        nz = np.flatnonzero(x[y])
        s = e = int(nz[0])
        for c in nz[1:].tolist():
            if c - e - 1 <= gap:
                e = c
            else:
                runs.append((y, s, e))
                s = e = c
        runs.append((y, s, e))
    for y, s, e in runs:
        n = e - s + 1
        buf.write(struct.pack("<IH", int(y) * w + s, n))
        buf.write(x[y, s:e + 1].tobytes())
    return buf.getvalue(), runs


def decode_apply(data: bytes, grid: bytes) -> bytes:
    """Independent of encode_runs: parse records and XOR them onto a copy of grid (used both ways)."""
    g = bytearray(grid)
    i, last = 0, -1
    while i < len(data):
        start, n = struct.unpack_from("<IH", data, i)
        i += 6
        assert n > 0 and start > last and start + n <= len(g), "run order/bounds"
        assert start // W_ROW[0] == (start + n - 1) // W_ROW[0], "run crosses a row"
        for j in range(n):
            g[start + j] ^= data[i + j]
        i += n
        last = start + n - 1
    assert i == len(data)
    return bytes(g)


W_ROW = [0]


def gz9(b: bytes) -> bytes:
    bio = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=bio, compresslevel=9, mtime=0) as g:
        g.write(b)
    return bio.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-ts", default=str(REPO / "src/solar/earthWaterDeltas.ts"))
    ap.add_argument("--work", default=str(REPO / ".local/polar-display"))
    a = ap.parse_args()
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    w, o, e = load_inputs()
    new, rule, R = correct(w, o, e)
    R["params"] = {k: list(v) if isinstance(v, tuple) else v for k, v in P.items()}
    R["inputs"] = {k: {"path": C.rel_for_record(p), "sha256": s} for k, (p, s) in SOURCES.items()}
    R["evidence"] = check_evidence(w, new, rule)
    R["counts_sha256"] = {"original": sha(w.tobytes()), "corrected": sha(new.tobytes())}
    changed = rule > 0
    del o, e
    out, levels = {}, {}
    for lw in LEVELS:
        lh = lw // 2
        pub_gz = (PUB / f"water-{lw}.u8.gz").read_bytes()
        pub = gzip.decompress(pub_gz)
        orig = resample(w, lw)
        if orig.tobytes() != pub:
            raise SystemExit(f"water-{lw}: resampled original != published decoded bytes")
        tgt = resample(new, lw)
        blob, runs = encode_runs(orig, tgt, P["GAP"])
        W_ROW[0] = lw
        assert decode_apply(blob, pub) == tgt.tobytes()
        assert decode_apply(blob, tgt.tobytes()) == pub
        diff = orig != tgt
        fp = footprint(changed, lw)
        if (diff & ~fp).any():
            raise SystemExit(f"water-{lw}: change outside the source footprint")
        gz = gz9(blob)
        key = sha(pub)
        out[key] = base64.b64encode(gz).decode()
        ys, xs = np.nonzero(diff)
        lat = 90 - (ys + 0.5) * 180 / lh
        levels[lw] = {"published_gz_sha256": sha(pub_gz), "original_decoded_sha256": key, "target_decoded_sha256": sha(tgt.tobytes()),
                      "cells_changed": int(diff.sum()), "footprint_cells": int(fp.sum()), "runs": len(runs),
                      "merged_zero_bytes": int(sum(r[2] - r[1] + 1 for r in runs) - diff.sum()),
                      "record_bytes": len(blob), "gzip_bytes": len(gz), "gzip_sha256": sha(gz),
                      "south_cells": int((lat < 0).sum()), "north_cells": int((lat > 0).sum()),
                      "lat_centre_range": [round(float(lat.min()), 4), round(float(lat.max()), 4)] if lat.size else None,
                      "class_flips_at_0.5": int(((orig > 127) != (tgt > 127)).sum())}
        print(lw, json.dumps(levels[lw]), round(time.time() - t0, 1), flush=True)
    R["levels"] = levels
    lines = ["// Generated by: python tools/solar/surfaces/polar_display.py (see docs/earth-water-display.md). Do not edit.",
             "// Display-selection polar corrections to public/packs/solar/surfaces/earth/water-<W>.u8.gz; not observations.",
             "// Key: decodedSha256 of the published level. Value: base64(gzip(<u32le start><u16le len><len bytes XOR>...)).",
             "export const earthWaterDeltas: Readonly<Record<string, string>> = {"]
    for k, v in out.items():
        parts = [v[i:i + 120] for i in range(0, len(v), 120)]
        lines.append(f'  "{k}":')
        lines.append("    " + " +\n    ".join(f'"{p}"' for p in parts) + ",")
    lines.append("};")
    ts = "\n".join(lines) + "\n"
    Path(a.out_ts).write_bytes(ts.encode())
    R["ts"] = {"path": "src/solar/earthWaterDeltas.ts", "bytes": len(ts.encode()), "sha256": sha(ts.encode())}
    R["seconds"] = round(time.time() - t0, 1)
    (work / "manifest.json").write_text(json.dumps(R, indent=1) + "\n")
    np.savez_compressed(work / "rule21600.npz", rule=rule)
    print(json.dumps({k: R[k] for k in ("P1_polar", "P2_seam", "evidence", "counts_sha256", "ts")}, indent=1))


if __name__ == "__main__":
    main()
