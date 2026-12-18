"""Offline, independent check of public/packs/paleo/megachad.

Re-reads the ETOPO 2022 60" hydro tiles with gzip + numpy (checksums from
SHA256SUMS), recomputes every stage with scipy.ndimage.label (4-connectivity,
cells strictly below the level, component holding the Lake Chad seed) and
compares the shipped polygons cell by cell with shapely. Nothing from build.ts
or src/ is imported.

    rtk proxy python -I tools/paleo/megachad/verify.py [hydroDir]

Exit status 1 on any failure. Writes public/packs/paleo/megachad/verification.json.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
import shapely
from scipy import ndimage
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[3]
PACK = ROOT / "public" / "packs" / "paleo" / "megachad"
HYDRO = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / "worldoforbcraft.github.io" / "assets" / "hydro"
R = 6371008.8
TILE = 432
failures: list[str] = []


def check(ok: bool, message: str) -> None:
    if not ok:
        failures.append(message)
        print("FAIL", message)


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


index = json.loads((PACK / "index.json").read_text("utf8"))
stages = index["stages"]

# 1. Index contract (src/paleo/shorelines.ts WaterHistory / WaterStage)
for key in ("credit", "license", "sourceUrl", "limitations"):
    check(key in index and bool(index[key]), f"index missing {key}")
check(isinstance(index["limitations"], list), "limitations must be a list")
ids = [s["id"] for s in stages]
check(len(ids) == len(set(ids)) and len(ids) >= 2, "stage ids must be unique, at least two")
check(index.get("defaultStage") in ids, "defaultStage must name a stage")
for s in stages:
    for key in ("id", "labelEn", "labelZh", "levelM", "ageMa", "file", "sha256", "levelNote", "ageNote"):
        check(key in s, f"{s.get('id')}: missing {key}")
    check(s["levelM"] is None or isinstance(s["levelM"], (int, float)), f"{s['id']}: levelM type")
    check(s["ageMa"] is None or isinstance(s["ageMa"], (int, float)), f"{s['id']}: ageMa type")
    check(s["file"].startswith("stages/") and ".." not in s["file"], f"{s['id']}: file path")
    check(len(s["labelEn"]) <= 32 and len(s["labelZh"]) <= 16, f"{s['id']}: label too long for phones")
areas = [s["areaKm2"] for s in stages]
check(areas[0] == max(areas), "first stage must be the largest water body")

# 2. Hydro window, read independently
manifest_bytes = (HYDRO / "manifest.json").read_bytes()
check(sha(manifest_bytes) == index["dem"]["hydroManifestSha256"], "hydro manifest hash differs from build")
sums = dict(reversed(line.split()) for line in (HYDRO / "SHA256SUMS").read_text().splitlines() if line.strip())
west, south, east, north = index["dem"]["cellBounds"]
x0, x1 = round((west + 180) * 60), round((east + 180) * 60)
y0, y1 = round((90 - north) * 60), round((90 - south) * 60)
h = np.empty((y1 - y0, x1 - x0), np.int32)
for row in range(y0 // TILE, (y1 - 1) // TILE + 1):
    for col in range(x0 // TILE, (x1 - 1) // TILE + 1):
        name = f"{col}-{row}.bin.gz"
        raw = (HYDRO / name).read_bytes()
        check(sums.get(name) == sha(raw), f"tile checksum {name}")
        plane = np.frombuffer(gzip.decompress(raw), "<i2", TILE * TILE).reshape(TILE, TILE)
        gy, gx = row * TILE, col * TILE
        ya, yb, xa, xb = max(y0, gy), min(y1, gy + TILE), max(x0, gx), min(x1, gx + TILE)
        h[ya - y0:yb - y0, xa - x0:xb - x0] = plane[ya - gy:yb - gy, xa - gx:xb - gx]
check(not (h == -32768).any(), "missing elevation in window")
H, W = h.shape
lat_edges = north - np.arange(H + 1) / 60
cell_km2 = (np.sin(np.radians(lat_edges[:-1])) - np.sin(np.radians(lat_edges[1:]))) * math.radians(1 / 60) * R * R / 1e6
lon_c = west + (np.arange(W) + 0.5) / 60
lat_c = north - (np.arange(H) + 0.5) / 60
LON, LAT = np.meshgrid(lon_c, lat_c)


def cell(p):
    return int((north - p[1]) * 60), int((p[0] - west) * 60)


chad, bodele = cell(index["seeds"]["chad"]), cell(index["seeds"]["bodele"])


def lake(level):
    lab, _ = ndimage.label(h < level)  # default structure = 4-connectivity
    return lab, lab == lab[chad]


def touches_edge(m):
    return bool(m[0].any() or m[-1].any() or m[:, 0].any() or m[:, -1].any())


# 3. Critical levels by brute force: first integer level whose lake joins Bodélé / reaches the window edge
join = next(L for L in range(int(h[chad]) + 1, 400) if (lambda lab: lab[chad] == lab[bodele] and lab[chad] > 0)(lake(L)[0]))
overflow = next(L for L in range(int(h[chad]) + 1, 400) if touches_edge(lake(L)[1]))
sill_m, overflow_m = join - 1, overflow - 1  # strict '<': the critical cell height
check(sill_m == index["constraints"]["bahrElGhazalSillM"], f"sill {sill_m} != index")
check(overflow_m == index["constraints"]["overflowM"], f"overflow {overflow_m} != index")
check(abs(sill_m - 287.5) <= 5, f"sill {sill_m} m far from literature 287/288 m")
check(abs(overflow_m - 325) <= 5, f"overflow {overflow_m} m far from literature 325 m")
sc = index["constraints"]["bahrElGhazalSillCell"]; oc = index["constraints"]["overflowCell"]
check(h[cell(sc)] == sill_m and h[cell(oc)] == overflow_m, "constraint cells do not carry the critical height")

# 4. Every stage: file hash, RFC 7946 shape, validity, exact cell agreement, areas
results = []
for s in stages:
    path = PACK / s["file"]
    raw = path.read_bytes()
    check(sha(raw) == s["sha256"], f"{s['id']}: sha256")
    check(len(raw) < 4 * 1024 * 1024, f"{s['id']}: size {len(raw)}")
    fc = json.loads(raw)
    check(fc.get("type") == "FeatureCollection" and fc["features"], f"{s['id']}: not a FeatureCollection")
    geoms = []
    holes = 0
    for f in fc["features"]:
        g = f["geometry"]
        check(g["type"] in ("Polygon", "MultiPolygon"), f"{s['id']}: geometry type")
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        for poly in polys:
            for k, ring in enumerate(poly):
                check(len(ring) >= 4 and ring[0] == ring[-1], f"{s['id']}: ring not closed")
                a = sum(x0_ * y1_ - x1_ * y0_ for (x0_, y0_), (x1_, y1_) in zip(ring, ring[1:]))
                check((a > 0) == (k == 0), f"{s['id']}: RFC 7946 winding (exterior CCW, holes CW)")
                check(all(-180 <= x <= 180 and -90 <= y <= 90 for x, y in ring), f"{s['id']}: coordinate range")
            holes += len(poly) - 1
        geom = shape(g)
        check(geom.is_valid, f"{s['id']}: invalid geometry {shapely.is_valid_reason(geom)}")
        geoms.append(geom)
    geom = shapely.union_all(geoms)
    _, mask = lake(s["levelM"])
    check(not touches_edge(mask), f"{s['id']}: lake reaches window edge")
    inside = shapely.contains_xy(geom, LON, LAT)
    mismatch = int((inside != mask).sum())
    check(mismatch == 0, f"{s['id']}: {mismatch} cell centres disagree with the recomputed lake")
    joined = lake(s["levelM"])[0]
    separate = bool(joined[chad] != joined[bodele])
    check(separate == (s["levelM"] <= sill_m), f"{s['id']}: basin separation inconsistent with sill")
    cell_area = float((mask * cell_km2[:, None]).sum())
    check(abs(cell_area - s["areaKm2"]) / cell_area < 0.005, f"{s['id']}: areaKm2 {s['areaKm2']} vs cells {cell_area:.0f}")
    results.append({
        "id": s["id"], "levelM": s["levelM"], "ageMa": s["ageMa"], "bytes": len(raw), "holes": holes,
        "cellAreaKm2": round(cell_area), "indexAreaKm2": s["areaKm2"], "cellMismatches": mismatch,
        "basins": "chad-only" if separate else "chad+bodele-joined",
        "bboxLonLat": [round(v, 4) for v in geom.bounds],
        "centroidLonLat": [round(geom.centroid.x, 3), round(geom.centroid.y, 3)],
    })

# 5. Cross-check against published areas (not used in the build)
top = results[0]
published = {"Leblanc et al. 2006, 325 ± 5 m (SRTM30)": 340000, "Armitage et al. 2015, Introduction (refs 16–18)": 361000}
cross = {k: {"publishedKm2": v, "thisPackKm2": top["cellAreaKm2"], "relativeDifference": round(top["cellAreaKm2"] / v - 1, 4)} for k, v in published.items()}
for k, v in cross.items():
    check(abs(v["relativeDifference"]) < 0.1, f"highstand area differs >10% from {k}")
sens = {}
for L in (320, 325, 330):
    _, m = lake(L)
    sens[str(L)] = "overflows to the Benue (window edge)" if touches_edge(m) else round(float((m * cell_km2[:, None]).sum()))

report = {
    "checkedWith": "tools/paleo/megachad/verify.py (numpy, scipy.ndimage.label, shapely); independent of build.ts and src/",
    "hydroTiles": str(len(sums)) + " checksums listed; window tiles verified",
    "window": {"cellBounds": [west, south, east, north], "width": W, "height": H},
    "criticalLevels": {
        "bahrElGhazalSillM": sill_m, "literatureSillM": [287, 288],
        "overflowM": overflow_m, "literatureOverflowM": 325,
        "rule": "Lowest integer cell height at which the Lake Chad component (cells < L) joins the Bodélé seed, or reaches the window edge.",
    },
    "stages": results,
    "publishedAreaCrossCheck": cross,
    "highstandSensitivityKm2": sens,
    "failures": failures,
}
(PACK / "verification.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", "utf8")
print(json.dumps(report, ensure_ascii=False, indent=1))
sys.exit(1 if failures else 0)
