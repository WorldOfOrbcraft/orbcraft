"""Offline, independent check of public/packs/paleo/aral.

Independent of build.py: the source GeoTIFFs are re-read with GDAL (rasterio
windowed reads, not the tile decoder in common.py), the shipped polygons are
burned back with GDAL rasterize (not PIL) and compared pixel by pixel with the
GSW classes, areas are recomputed on a spherical Lambert azimuthal equal-area
projection (not the trapezoid sum), and RFC 7946 rules are checked with
shapely. Areas are also compared with Micklin et al. 2020, Table 4.1.

    rtk proxy .local/paleo/aral/venv/Scripts/python -I tools/paleo/aral/verify.py

Exit status 1 on any failure. Writes public/packs/paleo/aral/verification.json.
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
import rasterio
import rasterio.features
import shapely
from rasterio.transform import from_origin
from rasterio.windows import from_bounds
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
PACK = ROOT / "public" / "packs" / "paleo" / "aral"
RAW = ROOT / ".local" / "paleo" / "aral" / "raw"
R = 6371008.8
STEP = 0.00025
W, S, E, N = 58.0, 43.25, 62.25, 47.0
failures: list[str] = []


def check(ok: bool, message: str) -> None:
    if not ok:
        failures.append(message)
        print("FAIL", message)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def mosaic(paths: list[Path]) -> np.ndarray:
    rows, cols = round((N - S) / STEP), round((E - W) / STEP)
    out = np.full((rows, cols), 255, np.uint8)
    for p in paths:
        with rasterio.open(p) as ds:
            check(ds.crs.to_epsg() == 4326, f"{p.name}: CRS {ds.crs}")
            check(abs(ds.res[0] - STEP) < 1e-12 and abs(ds.res[1] - STEP) < 1e-12, f"{p.name}: res {ds.res}")
            l, b, r, t = ds.bounds
            ww, ss, ee, nn = max(W, l), max(S, b), min(E, r), min(N, t)
            if ww >= ee or ss >= nn:
                continue
            win = from_bounds(ww, ss, ee, nn, ds.transform).round_offsets().round_lengths()
            a = ds.read(1, window=win)
            r0, c0 = round((N - nn) / STEP), round((ww - W) / STEP)
            out[r0:r0 + a.shape[0], c0:c0 + a.shape[1]] = a
    check(not (out == 255).any(), "window not covered")
    return out


def laea_km2(geom) -> float:
    """Area via spherical Lambert azimuthal equal-area centred on the window."""
    lon0, lat0 = math.radians((W + E) / 2), math.radians((S + N) / 2)

    def fwd(x, y):
        lon, lat = np.radians(x) - lon0, np.radians(y)
        k = np.sqrt(2 / (1 + math.sin(lat0) * np.sin(lat) + math.cos(lat0) * np.cos(lat) * np.cos(lon)))
        return (R * k * np.cos(lat) * np.sin(lon),
                R * k * (math.cos(lat0) * np.sin(lat) - math.sin(lat0) * np.cos(lat) * np.cos(lon)))
    return shapely.transform(geom, lambda xy: np.column_stack(fwd(xy[:, 0], xy[:, 1]))).area / 1e6


def ccw(ring) -> bool:
    c = np.asarray(ring)
    return float(np.sum(c[:-1, 0] * c[1:, 1] - c[1:, 0] * c[:-1, 1])) > 0


def main() -> None:
    index = json.loads((PACK / "index.json").read_text(encoding="utf-8"))
    cfg = json.loads((HERE / "stages.json").read_text(encoding="utf-8"))
    lit = cfg["literature"]["areasKm2"]
    ext_files = [RAW / "extent" / n for n in index["dataset"]["maximumExtent"]["sha256"]]
    for p in ext_files:
        check(sha(p) == index["dataset"]["maximumExtent"]["sha256"][p.name], f"extent hash {p.name}")
    extent = mosaic(ext_files) == 1
    transform = from_origin(W, N, STEP, STEP)
    lat = N - STEP * (np.arange(extent.shape[0]) + 0.5)
    cell = (R * math.radians(STEP)) ** 2 * np.cos(np.radians(lat)) / 1e6  # midpoint rule, independent of build
    clip = rasterio.features.rasterize([shapely.Polygon(index["method"]["clip"])], out_shape=extent.shape, transform=transform, dtype=np.uint8).astype(bool)

    # index contract
    for key in ("licenseUrl", "bbox", "focus", "defaultStage", "stages", "credit", "license"):
        check(key in index, f"index lacks {key}")
    check(index["licenseUrl"] == "https://creativecommons.org/licenses/by/4.0/", "licenseUrl")
    years = [int(s["dateLabel"]) for s in index["stages"]]
    check(years == sorted(years) and len(years) >= 4 and 2014 in years, f"stage years {years}")
    check(index["defaultStage"] in [s["id"] for s in index["stages"]], "defaultStage")
    total_bytes, stages, bounds = 0, [], []
    for st in index["stages"]:
        sid, year = st["id"], int(st["dateLabel"])
        for k in ("id", "labelZh", "labelEn", "ageMa", "dateLabel", "ageNote", "levelNote", "levelM", "file", "sha256", "areaKm2"):
            check(k in st, f"{sid}: missing {k}")
        check(st["ageMa"] is None and st["levelM"] is None, f"{sid}: ageMa/levelM must be null")
        path = PACK / st["file"]
        data = path.read_bytes()
        total_bytes += len(data)
        check(len(data) < 4 * 1024 * 1024, f"{sid}: {len(data)} bytes >= 4 MiB")
        check(hashlib.sha256(data).hexdigest() == st["sha256"], f"{sid}: sha256 mismatch")
        fc = json.loads(data)
        check(fc.get("type") == "FeatureCollection" and fc["features"], f"{sid}: not a FeatureCollection")
        geoms, holes, prec_ok = [], 0, True
        for f in fc["features"]:
            g = f["geometry"]
            check(g["type"] in ("Polygon", "MultiPolygon"), f"{sid}: geometry {g['type']}")
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for poly in polys:
                check(ccw(poly[0]), f"{sid}: exterior not CCW")
                for h in poly[1:]:
                    holes += 1
                    check(not ccw(h), f"{sid}: hole not CW")
                for ring in poly:
                    check(ring[0] == ring[-1] and len(ring) >= 4, f"{sid}: ring not closed")
                    arr = np.asarray(ring)
                    prec_ok &= bool(np.all(np.abs(arr * 1e5 - np.round(arr * 1e5)) < 1e-6))
            gs = shape(g)
            check(gs.is_valid, f"{sid}: invalid {shapely.is_valid_reason(gs)}")
            geoms.append(gs)
        check(prec_ok, f"{sid}: coordinates exceed 5 decimals")
        allg = shapely.union_all(geoms)
        check(sum(g.area for g in geoms) - allg.area < 1e-9, f"{sid}: features overlap")
        bounds.append(allg.bounds)
        # source rasters: hashes + independent read
        tiles = index["dataset"]["tiles"][str(year)]
        paths = []
        for t in tiles:
            p = RAW / "jrc" / t["file"]
            check(sha(p) == t["sha256"] and p.stat().st_size == t["bytes"], f"{sid}: source hash {t['file']}")
            paths.append(p)
        cls = mosaic(paths)
        burned = rasterio.features.rasterize(geoms, out_shape=cls.shape, transform=transform, dtype=np.uint8).astype(bool)
        a = lambda m: float(m.sum(axis=1) @ cell)
        perm = (cls == 3) & clip
        drawn = a(burned)
        inter = a(burned & perm)
        res = {
            "id": sid, "year": year, "bytes": len(data), "features": len(fc["features"]), "holes": holes,
            "indexAreaKm2": st["areaKm2"], "burnedKm2": round(drawn, 1), "laeaPolygonKm2": round(sum(laea_km2(g) for g in geoms), 1),
            "class3InMaskKm2": round(a(perm), 1),
            "precision": round(inter / drawn, 4), "recall": round(inter / a(perm), 4),
            "drawnOverSeasonalKm2": round(a(burned & (cls == 2)), 1), "drawnOverNotWaterKm2": round(a(burned & (cls == 1)), 1),
            "drawnOverNoDataKm2": round(a(burned & (cls == 0) & extent), 2), "drawnOverNeverWaterKm2": round(a(burned & (cls == 0) & ~extent), 2),
            "drawnOutsideMaskKm2": round(a(burned & ~clip), 3),
            "seasonalInMaskKm2": round(a((cls == 2) & clip), 1), "noDataInMaskKm2": round(a((cls == 0) & extent & clip), 2),
            "basins": {f["properties"]["basin"]: f["properties"]["pixelAreaKm2"] for f in fc["features"]},
        }
        check(abs(res["laeaPolygonKm2"] - st["areaKm2"]) / st["areaKm2"] < 0.005, f"{sid}: polygon area {res['laeaPolygonKm2']} vs index {st['areaKm2']}")
        check(abs(drawn - st["areaKm2"]) / st["areaKm2"] < 0.01, f"{sid}: burned area {drawn:.1f} vs index {st['areaKm2']}")
        check(res["precision"] >= 0.97, f"{sid}: precision {res['precision']}")
        check(res["recall"] >= 0.97, f"{sid}: recall {res['recall']}")
        check(res["drawnOutsideMaskKm2"] < 1, f"{sid}: drawn outside mask")
        check(res["drawnOverNoDataKm2"] <= 0.01 * drawn, f"{sid}: too much no-data drawn as water")
        if str(year) in lit:
            L = lit[str(year)]
            ours = res["basins"]
            comp = {"literatureDate": L["date"], "literatureKm2": {k: v for k, v in L.items() if k != "date"}, "gswAnnualPermanentKm2": ours,
                    "allRatio": round(st["areaKm2"] / L["all"], 3)}
            for b in ("small", "west", "tshchebas", "east"):
                if b in L and b in ours and L[b]:
                    comp[b + "Ratio"] = round(ours[b] / L[b], 3)
            if L.get("east") == 0:
                comp["eastPermanentPresent"] = any("east" in k.split("+") for k in ours)
                check(not comp["eastPermanentPresent"], f"{sid}: literature says Eastern Basin dry, GSW shows permanent water")
            check(0.8 <= comp["allRatio"] <= 1.3, f"{sid}: total area ratio {comp['allRatio']}")
            res["literatureCrossCheck"] = comp
        stages.append(res)
        print(sid, json.dumps({k: res[k] for k in ("bytes", "indexAreaKm2", "burnedKm2", "laeaPolygonKm2", "precision", "recall", "drawnOverNoDataKm2", "drawnOverSeasonalKm2")}))
    check(total_bytes < 12_000_000, f"total {total_bytes} bytes")
    bb = index["bbox"]
    ub = [min(b[0] for b in bounds), min(b[1] for b in bounds), max(b[2] for b in bounds), max(b[3] for b in bounds)]
    check(all(abs(x - y) < 1e-3 for x, y in zip(bb, ub)), f"bbox {bb} vs {ub}")
    fx = shapely.Point(index["focus"]["longitude"], index["focus"]["latitude"])
    dflt = next(s for s in index["stages"] if s["id"] == index["defaultStage"])
    check(shapely.union_all([shape(f["geometry"]) for f in json.loads((PACK / dflt["file"]).read_text(encoding="utf-8"))["features"]]).contains(fx), "focus not in default stage water")
    check(not any(p.suffix.lower() in (".tif", ".tiff") for p in PACK.rglob("*")), "raster in pack")
    out = {"checkedWith": "tools/paleo/aral/verify.py (rasterio/GDAL windowed reads and rasterize, shapely, numpy); independent of build.py and common.py",
           "totalBytes": total_bytes, "stages": stages, "failures": failures,
           "notes": ["precision = share of drawn area that is GSW class 3; recall = share of class-3 area inside the mask that is drawn. Losses come from dropped < 1 km² patches and edge simplification; gains from filled < 0.25 km² gaps.",
                     "Cell areas here use the midpoint cos(lat) rule, build.py uses the exact sin difference; they agree to < 1e-6 relative at this pixel size.",
                     "Literature figures are single-date image measurements with their own basin boundaries; GSW stages are annual 'permanent water'. Ratios are expected to differ from 1, most in years when the shallow Eastern Basin fluctuates within the year."]}
    (PACK / "verification.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("OK" if not failures else f"{len(failures)} failure(s)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
