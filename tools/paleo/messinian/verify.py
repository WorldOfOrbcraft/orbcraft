"""Offline checks for public/packs/paleo/messinian.  Needs no network and no
.local inputs (input receipts are re-hashed only when .local is present).

Usage: python -I tools/paleo/messinian/verify.py
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from shapely.geometry import shape
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import PACK, RAW, lonlat_area_m2  # noqa: E402

problems: list[str] = []


def check(cond, msg):
    if not cond:
        problems.append(msg)
    return cond


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def area_km2(geom) -> float:
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    a = 0.0
    for p in polys:
        a += lonlat_area_m2(np.asarray(p.exterior.coords))
        a -= sum(lonlat_area_m2(np.asarray(h.coords)) for h in p.interiors)
    return a / 1e6


def ring_ccw(ring) -> bool:
    a = np.asarray(ring)
    return float(np.sum(a[:-1, 0] * a[1:, 1] - a[1:, 0] * a[:-1, 1])) > 0


index = json.loads((PACK / "index.json").read_text(encoding="utf-8"))
for key in ("stages", "sourceUrl", "credit", "license", "limitations", "registration", "constraints", "grids"):
    check(key in index, f"index.json lacks {key}")
check(index["sourceUrl"].startswith("https://doi.org/"), "sourceUrl is not a DOI link")
check(isinstance(index["limitations"], list) and len(index["limitations"]) >= 5, "limitations too thin")

reg = index["registration"]
W, E, S, N = reg["lonWest"], reg["lonEast"], reg["latSouth"], reg["latNorth"]
check(-11 < W < -9 and 59 < E < 61 and 24.5 < S < 26 and 50.5 < N < 52, "registration bounds drifted")
check(reg["medianKm"] < 20 and reg["bootstrap"]["displacementKmP95"] < 60, "registration misfit too large")

grid_meta = index["grids"][0]
grid_path = PACK / grid_meta["file"]
check(sha256(grid_path) == grid_meta["sha256"], "grid sha256 mismatch")
grid = cv2.imread(str(grid_path), cv2.IMREAD_UNCHANGED)
check(grid is not None and grid.shape == (300, 600) and grid.dtype == np.uint8, "grid shape/dtype")
check(set(np.unique(grid)) <= {1, 2, 3, 4, 5, 6, 255}, "grid has unknown class codes")
classes = grid_meta["classes"]
for k, v in classes.items():
    check(v["topM"] <= 0 and (v["bottomM"] is None or v["bottomM"] < v["topM"]), f"class {k} interval")


def grid_codes(geom, step=0.05):
    """Grid class codes under sample points inside geom."""
    minx, miny, maxx, maxy = geom.bounds
    xs, ys = np.meshgrid(np.arange(minx, maxx, step), np.arange(miny, maxy, step))
    from shapely import contains_xy
    inside = contains_xy(geom, xs, ys)
    cx = ((xs[inside] - W) / (E - W) * 600).astype(int).clip(0, 599)
    cy = ((N - ys[inside]) / (N - S) * 300).astype(int).clip(0, 299)
    return grid[cy, cx]


stages = index["stages"]
ages = [s["ageMa"] for s in stages]
check(ages == sorted(ages, reverse=True), "stages not ordered old to young")
ids = [s["id"] for s in stages]
check(len(set(ids)) == len(ids), "duplicate stage id")
union_by_stage = {}
for st in stages:
    sid = st["id"]
    for k in ("labelEn", "labelZh", "file"):
        check(isinstance(st.get(k), str) and st[k], f"{sid}: {k}")
    for k in ("levelM", "ageMa", "levelWestM", "levelEastM"):
        check(st.get(k) is None or isinstance(st[k], (int, float)), f"{sid}: {k} not number|null")
    if st["levelM"] is None:
        check(st["levelWestM"] is not None and st["levelEastM"] is not None, f"{sid}: split levels missing")
    path = PACK / st["file"]
    check(path.exists() and not Path(st["file"]).is_absolute(), f"{sid}: file path")
    check(sha256(path) == st["sha256"], f"{sid}: sha256 mismatch")
    fc = json.loads(path.read_text(encoding="utf-8"))
    check(fc.get("type") == "FeatureCollection" and fc["features"], f"{sid}: empty collection")
    geoms = []
    for f in fc["features"]:
        g = f["geometry"]
        check(g["type"] in ("Polygon", "MultiPolygon"), f"{sid}: geometry type {g['type']}")
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        for poly in polys:
            for i, ring in enumerate(poly):
                check(len(ring) >= 4 and ring[0] == ring[-1], f"{sid}: ring not closed")
                check(ring_ccw(ring) == (i == 0), f"{sid}: RFC 7946 winding")
                a = np.asarray(ring)
                check(a[:, 0].min() >= W - 1e-6 and a[:, 0].max() <= E + 1e-6
                      and a[:, 1].min() >= S - 1e-6 and a[:, 1].max() <= N + 1e-6, f"{sid}: outside model domain")
        geom = shape(g)
        check(geom.is_valid, f"{sid}: invalid geometry")
        p = f["properties"]
        check(p["basin"] in ("west", "east", "connected"), f"{sid}: basin")
        check(abs(area_km2(geom) - p["areaKm2"]) <= max(1.0, 1e-4 * p["areaKm2"]), f"{sid}: area property")
        if p["basin"] == "west":
            check(p["levelM"] == st["levelWestM"] or "tyrrhenian" in p["seeds"], f"{sid}: west level")
        if p["basin"] == "east":
            check(p["levelM"] == st["levelEastM"], f"{sid}: east level")
        geoms.append(geom)
    u = unary_union(geoms)
    union_by_stage[sid] = u
    if "crossCheck" in st:
        check(st["crossCheck"]["iou"] >= 0.9, f"{sid}: figure/movie IoU {st['crossCheck']['iou']}")

full = union_by_stage["msc-initial-full"]
a_full = area_km2(full)
a_hi = area_km2(union_by_stage["msc-last-highstand"])
a_lo1 = area_km2(union_by_stage["msc-first-lowstand"])
a_lo2 = area_km2(union_by_stage["msc-last-lowstand"])
check(2.0e6 < a_full < 2.8e6, f"initial full basin area {a_full:.0f} km2 implausible")
check(a_lo1 < a_lo2 < a_hi < a_full, "area ordering lowstand1 < lowstand2 < highstand < full fails")
report = {"areaKm2": {k: round(area_km2(v)) for k, v in union_by_stage.items()}}

# Lakes should sit on the initial surface's below-datum area, and deep lakes
# on deep classes (allowing for flexural rebound and sediment in the model).
for sid, deep_class, min_frac in (("msc-first-lowstand", 3, 0.85), ("msc-last-lowstand", 2, 0.85),
                                  ("msc-last-highstand", 1, 0.9)):
    codes = grid_codes(union_by_stage[sid])
    on_basin = float(np.mean(codes != 255))
    deep = float(np.mean((codes != 255) & (codes >= deep_class)))
    report[sid] = {"onInitialBasin": round(on_basin, 3), f"inClass>={deep_class}": round(deep, 3)}
    check(on_basin >= 0.9, f"{sid}: only {on_basin:.2f} of lake on initial basin")
    check(deep >= min_frac, f"{sid}: only {deep:.2f} of lake deeper than class {deep_class}")

# Inputs unchanged (only when the local raw copy exists)
receipts = RAW / "receipts.json"
if receipts.exists():
    rec = json.loads(receipts.read_text(encoding="utf-8"))
    for rel, r in rec["files"].items():
        p = RAW / rel
        if p.exists():
            check(sha256(p) == r["sha256"], f"raw input changed: {rel}")
    report["rawInputsChecked"] = len(rec["files"])

print(json.dumps(report, indent=2))
if problems:
    print("FAILED:\n- " + "\n- ".join(problems))
    sys.exit(1)
print(f"ok: {len(stages)} stages, {len(index['constraints'])} constraints, grid {grid.shape[1]}x{grid.shape[0]}")
