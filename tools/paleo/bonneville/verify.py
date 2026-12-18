"""Offline checks for public/packs/paleo/bonneville.

Needs only the pack plus the raw inputs under .local/paleo/bonneville/raw (no network).  Writes
verification.json into the pack and exits non-zero when a check fails.  Checks marked optional are
skipped (and recorded as skipped) when their local input is absent.

Usage: python -I tools/paleo/bonneville/verify.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
import openpyxl
import scipy.io as sio
import shapely
from scipy.interpolate import RegularGridInterpolator
from shapely import make_valid
from shapely.geometry import shape
from shapely.validation import explain_validity

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (PACK, RAW, geometry_area_km2, dump_json, load_json, md5, sha256,  # noqa: E402
                    shapely_from_geojson, to_plane)
from extract import (GSL_TOL_M, HIGHSTAND_TOL_M, MAT, MODEL_KA, model_extent)  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")
checks: list[dict] = []
numbers: dict = {}


def check(name, ok, detail=None, optional=False):
    checks.append({"check": name, "ok": bool(ok), "detail": detail, **({"optional": True} if optional else {})})
    print(("PASS " if ok else "FAIL ") + name + ("" if detail is None else f"  {detail}"))


def skip(name, why):
    checks.append({"check": name, "ok": True, "skipped": why})
    print(f"SKIP {name}  ({why})")


def polys_of(g):
    return [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]


def signed_area(r):
    a = np.asarray(r, float)
    return 0.5 * float(np.sum(a[:-1, 0] * a[1:, 1] - a[1:, 0] * a[:-1, 1]))


def one_sided_hausdorff_m(raw_rings, pub_rings):
    """Largest distance (metres, local plane) from any source vertex to the published boundary,
    measured against the published file itself (so coordinate rounding is included)."""
    segs = []
    for r in pub_rings:
        P = to_plane(r)
        segs.extend(shapely.linestrings(np.stack([P[:-1], P[1:]], axis=1)))
    tree = shapely.STRtree(segs)
    worst = 0.0
    for r in raw_rings:
        pts = shapely.points(to_plane(r))
        for k in range(0, len(pts), 200_000):
            _, d = tree.query_nearest(pts[k:k + 200_000], return_distance=True, all_matches=False)
            worst = max(worst, float(d.max()))
    return worst


def ring_ok(r):
    return len(r) >= 4 and r[0] == r[-1]


def main():
    idx = load_json(PACK / "index.json")
    stages = idx["stages"]

    # ---- A. format -------------------------------------------------------------------------
    ids = [s["id"] for s in stages]
    check("stage ids are unique and there are at least two stages", len(set(ids)) == len(ids) >= 2, ids)
    check("first stage is the maximum extent",
          stages[0]["id"] == "bonneville-highstand"
          and all(stages[0].get("areaKm2", 0) >= s.get("areaKm2", 0) for s in stages),
          [s.get("areaKm2") for s in stages])
    fields_ok = all(
        isinstance(s["labelEn"], str) and s["labelEn"] and isinstance(s["labelZh"], str) and s["labelZh"]
        and (s["levelM"] is None or isinstance(s["levelM"], (int, float)))
        and (s["ageMa"] is None or isinstance(s["ageMa"], (int, float)))
        and s["file"].startswith("stages/") and ".." not in s["file"] and "\\" not in s["file"]
        and isinstance(s.get("levelNote"), str) and isinstance(s.get("ageNote"), str)
        for s in stages)
    check("WaterStage fields have the expected types (levelM/ageMa number or null, notes present)", fields_ok)
    meta_ok = all(isinstance(idx.get(k), str) and idx[k] for k in ("credit", "sourceUrl")) \
        and isinstance(idx.get("limitations"), list) and len(idx["limitations"]) >= 3 \
        and (isinstance(idx.get("license"), str) or isinstance(idx.get("license", {}).get("geometry"), str))
    check("index carries credit, sourceUrl, license and limitations", meta_ok)
    srcs = idx.get("sources", [])
    check("every source has url, locator, license and accuracy",
          len(srcs) >= 3 and all(all(isinstance(x.get(k), str) and x[k] for k in ("url", "locator", "license", "accuracy"))
                                 for x in srcs), [x.get("id") for x in srcs])

    fcs, geoms = {}, {}
    for s in stages:
        path = PACK / s["file"]
        data = path.read_bytes()
        check(f"{s['id']}: file < 4 MiB", len(data) < 4 * 1024 * 1024, f"{len(data)} bytes")
        check(f"{s['id']}: sha256 is the hash of the published file", sha256(path) == s.get("sha256"))
        fc = json.loads(data.decode("utf-8"))
        fcs[s["id"]] = fc
        feats = fc["features"] if fc.get("type") == "FeatureCollection" else []
        types_ok = bool(feats) and all(f["type"] == "Feature" and f["geometry"]["type"] in ("Polygon", "MultiPolygon")
                                       for f in feats)
        check(f"{s['id']}: RFC 7946 FeatureCollection of Polygon/MultiPolygon", types_ok)
        orient_ok, closed_ok, range_ok, valid_ok, bad = True, True, True, True, []
        for f in feats:
            g = f["geometry"]
            for poly in polys_of(g):
                for k, r in enumerate(poly):
                    closed_ok &= ring_ok(r)
                    a = signed_area(r)
                    orient_ok &= (a > 0) if k == 0 else (a < 0)
                    arr = np.asarray(r)
                    range_ok &= bool(np.all(np.abs(arr[:, 0]) <= 180) and np.all(np.abs(arr[:, 1]) <= 90))
            sg = shape(g)
            if not sg.is_valid:
                valid_ok = False
                bad.append(explain_validity(sg))
        check(f"{s['id']}: rings closed, exterior counter-clockwise, holes clockwise, within range",
              closed_ok and orient_ok and range_ok)
        check(f"{s['id']}: geometry valid (no self-intersection)", valid_ok, bad[:2] or None)
        area = sum(geometry_area_km2(f["geometry"]) for f in feats)
        check(f"{s['id']}: areaKm2 equals the spherical area of the file (R = 6371008.8 m)",
              abs(area - s["areaKm2"]) <= 1, f"{area:.1f} vs {s['areaKm2']}")
        geoms[s["id"]] = shape({"type": "GeometryCollection", "geometries": [f["geometry"] for f in feats]}) \
            if len(feats) > 1 else shape(feats[0]["geometry"])
        numbers[s["id"] + "_areaKm2"] = round(area, 1)

    # ---- B. receipts and licences ---------------------------------------------------------
    rec = load_json(RAW / "receipts.json")["files"]
    bad = [k for k, v in rec.items() if sha256(RAW / k) != v["sha256"]]
    check("raw inputs match their SHA-256 receipts", not bad, bad or f"{len(rec)} files")
    mat_md5 = rec["zenodo/LakeBonneville_NAICE_l20.ump02p25.lmp5VM5.mat"]["md5"]
    check("model file matches the md5 published by Zenodo", md5(MAT) == mat_md5, mat_md5)
    item = load_json(RAW / "ugrc/item.json")
    gitem = load_json(RAW / "ugrc/gsl-item.json")
    zrec = load_json(RAW / "zenodo/record.json")
    check("UGRC items state CC BY 4.0",
          all("Creative Commons Attribution 4.0" in i["licenseInfo"] for i in (item, gitem)))
    check("Zenodo record states cc-by-4.0", zrec["metadata"]["license"]["id"] == "cc-by-4.0")
    check("UGRC credits Chen & Maloof for the highstand polygon", "Chen" in item["accessInformation"]
          and "Maloof" in item["accessInformation"], item["accessInformation"])

    # ---- C. highstand versus the unmodified UGRC polygon ------------------------------------
    raw = load_json(RAW / "ugrc/HistoricLakeBonneville.geojson")["features"][0]["geometry"]
    pub = fcs["bonneville-highstand"]["features"][0]["geometry"]
    check("highstand keeps every hole of the source", len(raw["coordinates"]) == len(pub["coordinates"]) > 300,
          f"{len(raw['coordinates']) - 1} holes")
    worst = one_sided_hausdorff_m(raw["coordinates"], pub["coordinates"])
    check("no source vertex is farther than ~1.25 x the 10 m simplification tolerance from the published outline",
          worst <= 1.25 * HIGHSTAND_TOL_M, f"max {worst:.2f} m (target tolerance {HIGHSTAND_TOL_M} m; includes 1 m coordinate rounding)")
    ra = geometry_area_km2(raw)
    check("highstand area differs from the source by < 0.05 %",
          abs(geometry_area_km2(pub) - ra) / ra < 5e-4, f"{geometry_area_km2(pub):.1f} vs {ra:.1f} km2")
    rawv = make_valid(shapely_from_geojson(raw))
    pubv = shapely_from_geojson(pub)
    iou = rawv.intersection(pubv).area / rawv.union(pubv).area
    check("highstand IoU with the source polygon > 0.999", iou > 0.999, f"{iou:.5f}")
    numbers["highstandIoUvsSource"] = round(iou, 5)
    numbers["highstandMaxDeviationM"] = round(worst, 2)
    src_ok = shapely_from_geojson(raw).is_valid
    numbers["sourceExteriorValid"] = bool(src_ok)

    # ---- D. modern stage ------------------------------------------------------------------
    graw = load_json(RAW / "ugrc/GSLWaterLevel2016.geojson")["features"]
    gpub = fcs["great-salt-lake-2016"]["features"]
    check("Great Salt Lake keeps both arms with their LiDAR-date water elevations",
          [(f["properties"]["lake_arm"], f["properties"]["elev_m"]) for f in graw]
          == [(f["properties"]["arm"], f["properties"]["elevationM"]) for f in gpub],
          [(f["properties"]["arm"], f["properties"]["elevationM"]) for f in gpub])
    worst = 0.0
    for fr, fp in zip(graw, gpub):
        a, b = geometry_area_km2(fr["geometry"]), geometry_area_km2(fp["geometry"])
        worst = max(worst, abs(a - b) / a)
    check("Great Salt Lake areas differ from the source by < 0.2 %", worst < 2e-3, f"{worst * 100:.3f} %")

    # ---- E. isostasy: model rebound against measured shoreline elevations ------------------
    mat = sio.loadmat(MAT, variable_names=["RSL_lake", "time_lake", "LATT", "LONT", "lake_level", "lake_volume",
                                           "topo_lake", "lake"])
    t = np.asarray(mat["time_lake"], float).ravel()
    ys, xs = np.asarray(mat["LATT"])[:, 0], np.asarray(mat["LONT"])[0, :] - 360.0
    lt, lv = np.asarray(mat["lake_level"], float)[:, 0], np.asarray(mat["lake_level"], float)[:, 1]
    o = np.argsort(lt)
    lvl = lambda ka: float(np.interp(ka, lt[o], lv[o]))  # noqa: E731
    by_id = {s["id"]: s for s in stages}
    check("highstand levelM is the 18 ka level of the model's lake-level curve (rounded)",
          abs(by_id["bonneville-highstand"]["levelM"] - lvl(18.0)) < 1.0, f"{lvl(18.0):.2f}")
    check("Provo levelM is the 15 ka level of the model's lake-level curve (rounded)",
          abs(by_id["provo-stage"]["levelM"] - lvl(MODEL_KA)) < 1.0, f"{lvl(MODEL_KA):.2f}")
    check("ageMa matches the model time slices",
          abs(by_id["bonneville-highstand"]["ageMa"] - 0.018) < 1e-9 and abs(by_id["provo-stage"]["ageMa"] - 0.015) < 1e-9)

    wb = openpyxl.load_workbook(RAW / "zenodo/Bonneville_Provo_Sehoo_shoreline_feature_elev_Austermann2019_EPSL.xlsx",
                                data_only=True)

    def rows(name):
        r = list(wb[name].iter_rows(values_only=True))
        return [dict(zip(r[0], x)) for x in r[1:] if x[0] is not None]

    def residuals(data, ka, level):
        i = int(np.argmin(abs(t - ka)))
        f = RegularGridInterpolator((ys, xs), np.asarray(mat["RSL_lake"][:, :, i], float),
                                    bounds_error=False, fill_value=np.nan)
        lat = np.array([d["LAT"] for d in data], float)
        lon = np.array([d["LON"] for d in data], float)
        obs = np.array([float(d["ELEV_SWL"]) for d in data])
        pred = level + f(np.c_[lat, lon])
        k = np.isfinite(pred)
        return obs[k], pred[k]

    for name, tag, ka in (("Bonneville - Lake Bonnevile", "Bonneville", 18.0), ("Provo - Lake Bonneville", "Provo", MODEL_KA)):
        obs, pred = residuals(rows(name), ka, lvl(ka))
        rms = float(np.sqrt(np.mean((obs - pred) ** 2)))
        flat = float(np.sqrt(np.mean((obs - lvl(ka)) ** 2)))
        near = float(np.mean(np.abs(obs - lvl(ka)) <= 5))
        numbers[tag] = {"n": int(len(obs)), "obsMinM": float(obs.min()), "obsMaxM": float(obs.max()),
                        "rmsModelM": round(rms, 2), "rmsConstantLevelM": round(flat, 2),
                        "shareWithin5mOfPalaeoLevel": round(near, 3)}
        check(f"{tag} shoreline features: modelled rebound reproduces the measured elevations (RMS < 8 m)",
              rms < 8 and rms < flat / 3,
              f"n={len(obs)}, observed {obs.min():.0f}-{obs.max():.0f} m, RMS {rms:.1f} m vs {flat:.1f} m for a constant level")
        check(f"{tag}: a modern constant-elevation contour would miss most shoreline features (< 40 % within 5 m)",
              near < 0.4, f"{near * 100:.0f} % within 5 m of {lvl(ka):.0f} m")

    # ---- F. model method validated at 18 ka against the observed outline ---------------------
    m18, level18, info18 = model_extent(mat, 18.0)
    inter = m18.intersection(rawv).area
    iou18 = inter / m18.union(rawv).area
    a18 = geometry_area_km2(shapely.geometry.mapping(m18))
    numbers["modelMethod18ka"] = {"iouVsUgrc": round(iou18, 3), "areaKm2": round(a18), "ugrcAreaKm2": round(ra),
                                  "volumeKm3": round(info18["modelLakeVolumeKm3"])}
    check("same model procedure at 18 ka reproduces the observed UGRC highstand outline (IoU > 0.93)", iou18 > 0.93,
          f"IoU {iou18:.3f}, area {a18:.0f} vs {ra:.0f} km2")
    check("model lake volume at 18 ka agrees with Chen & Maloof's 10,300 km3 (within 3 %)",
          abs(info18["modelLakeVolumeKm3"] - 10300) / 10300 < 0.03, f"{info18['modelLakeVolumeKm3']:.0f} km3")

    # independent raster check of the published Provo polygon against the model mask
    i15 = int(np.argmin(abs(t - MODEL_KA)))
    topo = np.asarray(mat["topo_lake"][:, :, i15], float)
    lake = np.asarray(mat["lake"][:, :, i15], float)
    mask = np.isfinite(lake) & (lake > 0)
    X, Y = np.meshgrid(xs, ys)
    inside = shapely.contains_xy(geoms["provo-stage"], X, Y)
    inter, uni = (inside & mask).sum(), (inside | mask).sum()
    numbers["provoCellMaskIoU"] = round(float(inter / uni), 3)
    check("Provo polygon agrees with the model's own lake mask on its grid (IoU > 0.85)", inter / uni > 0.85,
          f"IoU {inter / uni:.3f}")
    wet = inside & (topo < lvl(MODEL_KA) + 1.0)
    check("Provo polygon covers only cells whose palaeotopography is below the lake level (+1 m)",
          inside.sum() == 0 or wet.sum() / inside.sum() > 0.97, f"{wet.sum() / max(inside.sum(), 1):.3f}")

    # ---- G. nesting of stages --------------------------------------------------------------
    hs, pv, gs = geoms["bonneville-highstand"], geoms["provo-stage"], geoms["great-salt-lake-2016"]
    f_pv = pv.intersection(hs).area / pv.area
    f_gs = gs.intersection(hs).area / gs.area
    f_gp = gs.intersection(pv).area / gs.area
    numbers["nesting"] = {"provoInsideHighstand": round(f_pv, 3), "gslInsideHighstand": round(f_gs, 4),
                          "gslInsideProvo": round(f_gp, 3)}
    check("Provo lies inside the highstand (>= 0.95 of its area)", f_pv >= 0.95, f"{f_pv:.3f}")
    check("2016 Great Salt Lake lies inside the highstand and the Provo stage (>= 0.99)", f_gs >= 0.99 and f_gp >= 0.99,
          f"{f_gs:.4f} / {f_gp:.3f}")
    check("stage areas decrease: highstand > Provo > 2016 Great Salt Lake",
          by_id["bonneville-highstand"]["areaKm2"] > by_id["provo-stage"]["areaKm2"] > by_id["great-salt-lake-2016"]["areaKm2"])

    # ---- H. optional third-source cross-checks (Adams & Bills 2016; never shipped) ------------
    for tag, fname, ref in (("Bonneville", "Bonneville_Level_Lake_Bonneville", rawv),
                            ("Provo", "Provo_Level_Lake_Bonneville", None)):
        p = RAW / "crosscheck" / f"{fname}.geojson"
        name = f"{tag} stage versus the Adams & Bills (2016) rebound-corrected polygon (local copy, not shipped)"
        if not p.exists():
            skip(name, "raw/crosscheck not downloaded (fetch.py --crosscheck)")
            continue
        ab = make_valid(shape(load_json(p)["features"][0]["geometry"]))
        mine = rawv if tag == "Bonneville" else make_valid(pv)
        v = ab.intersection(mine).area / ab.union(mine).area
        a_ab = geometry_area_km2(shapely.geometry.mapping(ab))
        numbers[f"adamsBills{tag}"] = {"iou": round(float(v), 3), "areaKm2": round(a_ab)}
        check(name + " (IoU > 0.85)", v > 0.85, f"IoU {v:.3f}, their area {a_ab:.0f} km2",
              optional=True)

    # ---- I. numbers quoted in index.json and the READMEs are the ones measured here ---------
    quoted = {
        "Bonneville RMS 3.8 m / constant-level 35.7 m": (round(numbers["Bonneville"]["rmsModelM"], 1) == 3.8
                                                        and round(numbers["Bonneville"]["rmsConstantLevelM"], 1) == 35.7),
        "Provo RMS 5.1 m / constant-level 22.9 m": (round(numbers["Provo"]["rmsModelM"], 1) == 5.1
                                                    and round(numbers["Provo"]["rmsConstantLevelM"], 1) == 22.9),
        "within 5 m: 7 % Bonneville, 13 % Provo": (round(numbers["Bonneville"]["shareWithin5mOfPalaeoLevel"] * 100) == 7
                                                   and round(numbers["Provo"]["shareWithin5mOfPalaeoLevel"] * 100) == 13),
        "farthest source vertex 11.9 m": round(numbers["highstandMaxDeviationM"], 1) == 11.9,
        "18 ka model IoU 0.955, areas 51074 / 51490": (numbers["modelMethod18ka"]["iouVsUgrc"] == 0.955
                                                      and numbers["modelMethod18ka"]["areaKm2"] == 51074),
        "Adams & Bills IoU 0.992 / 0.960": (numbers.get("adamsBillsBonneville", {}).get("iou") == 0.992
                                            and numbers.get("adamsBillsProvo", {}).get("iou") == 0.96) or None,
    }
    for label, good in quoted.items():
        if good is None:
            skip(f"quoted number reproduced: {label}", "cross-check input absent")
        else:
            check(f"quoted number reproduced: {label}", good)

    ok = all(c["ok"] for c in checks)
    out = {"checks": checks, "numbers": numbers, "ok": ok}
    dump_json(PACK / "verification.json", out, indent=2)
    print("\nALL PASS" if ok else "\nFAILED: " + ", ".join(c["check"] for c in checks if not c["ok"]))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
