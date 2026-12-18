"""Independent checks for public/packs/paleo/paratethys.

Re-derives everything it can from the source figure and the published files,
prints a report, writes verification.json into the pack and exits non-zero on
any failed check.

Usage: python tools/paleo/paratethys/verify.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from shapely.geometry import shape
from shapely.validation import explain_validity

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (PACK, RAW, WORK, dump_json, geometry_area_m2, load_json,  # noqa: E402
                    lonlat_to_px, px_to_lonlat, ring_area_m2, sha256)

checks: list[dict] = []
sys.stdout.reconfigure(encoding="utf-8")


def check(name, ok, detail=None):
    checks.append({"check": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + ("" if detail is None else f"  {detail}"))


def polys_of(geom):
    return [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]


def rasterize(fc, P, shape_hw):
    m = np.zeros(shape_hw, np.uint8)
    for f in fc["features"]:
        for poly in polys_of(f["geometry"]):
            rings = []
            for ring in poly:
                a = np.asarray(ring)
                x, y = lonlat_to_px(a[:, 0], a[:, 1], P)
                rings.append(np.round(np.c_[x, y] * 8).astype(np.int32))
            # even-odd fill of exterior + holes, 3 fractional bits
            tmp = np.zeros(shape_hw, np.uint8)
            cv2.fillPoly(tmp, [rings[0]], 1, shift=3)
            for h in rings[1:]:
                cv2.fillPoly(tmp, [h], 0, shift=3)
            m |= tmp
    return m.astype(bool)


def boundary_px(fc, P):
    pts = []
    for f in fc["features"]:
        for poly in polys_of(f["geometry"]):
            a = np.asarray(poly[0])
            x, y = lonlat_to_px(a[:, 0], a[:, 1], P)
            pts.append(np.c_[x, y])
    return np.vstack(pts)


def main() -> None:
    index = load_json(PACK / "index.json")
    geo = load_json(WORK / "georef.json")
    P = np.array(geo["P"])
    receipts = load_json(RAW / "receipts.json")

    # --- provenance -----------------------------------------------------------
    fig = RAW / "fig1.png"
    check("figure hash matches fetch receipt", sha256(fig) == receipts["fig1"]["sha256"] == geo["figure"]["sha256"])
    check("license and credit present", index.get("license") == "CC-BY-4.0" and "Palcu" in index.get("credit", "")
          and index.get("sourceUrl", "").startswith("https://www.nature.com/articles/s41598-021-91001-z"))
    check("no DEM claimed without data", index.get("dem") is None and bool(index.get("demNote")))

    # --- index schema ---------------------------------------------------------
    stages = index["stages"]
    ok = isinstance(stages, list) and len(stages) >= 1
    for s in stages:
        ok &= isinstance(s["id"], str) and isinstance(s["labelEn"], str) and isinstance(s["labelZh"], str)
        ok &= s["levelM"] is None or isinstance(s["levelM"], (int, float))
        ok &= s["ageMa"] is None or isinstance(s["ageMa"], (int, float))
        ok &= isinstance(s["file"], str) and not s["file"].startswith("/") and ".." not in s["file"]
        ok &= (PACK / s["file"]).is_file()
    check("index.json stage schema", ok)
    check("limitations listed", isinstance(index.get("limitations"), list) and len(index["limitations"]) >= 3)

    # --- projection maths -----------------------------------------------------
    gx, gy = np.meshgrid(np.linspace(0, 1983, 40), np.linspace(0, 924, 20))
    lon, lat = px_to_lonlat(gx.ravel(), gy.ravel(), P)
    bx, by = lonlat_to_px(lon, lat, P)
    err = float(np.max(np.hypot(bx - gx.ravel(), by - gy.ravel())))
    check("pixel->lon/lat->pixel round trip < 1e-6 px", err < 1e-6, f"max {err:.2e} px")
    check("graticule fit RMS < 0.6 px", geo["fitResiduals"]["rmsPx"] < 0.6, f"{geo['fitResiduals']['rmsPx']:.3f} px")
    cvmax = max(v["rmsPx"] for v in geo["leaveOneLineOut"].values())
    check("leave-one-meridian-out RMS < 1 px", cvmax < 1.0, f"max {cvmax:.3f} px")
    c0 = geo["coastlineCheck"][0]
    shifted = max(c["fractionWithin1Px"] for c in geo["coastlineCheck"][1:])
    check("modern coastline aligns better than ±3 px shifted controls",
          c0["fractionWithin1Px"] > 0.5 and c0["fractionWithin1Px"] - shifted > 0.25,
          f"within 1 px: fitted {c0['fractionWithin1Px']:.2f} vs best shifted {shifted:.2f}; median {c0['medianAbsOffsetPx']} px")
    sb = geo["scaleBar"]["nominalRelativeDifference"]
    check("500 km scale bar matches nominal map scale within 1.5 %", abs(sb) < 0.015, f"{sb * 100:+.2f} %")
    check("graticule intersections land on stated lon/lat",
          all(np.hypot(*(np.array(lonlat_to_px(np.array([float(k.split('E')[0])]), np.array([40.0]), P)).ravel() - v)) < 1.5
              for k, v in geo["intersectionsPx"].items()))

    # --- geometry -------------------------------------------------------------
    bgr = cv2.imread(str(fig))[: geo["figure"]["mapBottomRow"]]
    H, W = bgr.shape[:2]
    shapes = {}
    report = {"stages": {}}
    for s in stages:
        fc = load_json(PACK / s["file"])
        good = fc.get("type") == "FeatureCollection" and len(fc["features"]) > 0
        orient = True
        closed = True
        rng = True
        valid = True
        total = 0.0
        for f in fc["features"]:
            g = f["geometry"]
            good &= g["type"] in ("Polygon", "MultiPolygon")
            for poly in polys_of(g):
                for i, ring in enumerate(poly):
                    a = np.asarray(ring)
                    closed &= len(a) >= 4 and np.array_equal(a[0], a[-1])
                    rng &= bool(np.all(np.abs(a[:, 0]) <= 180) and np.all(np.abs(a[:, 1]) <= 90))
                    sa = ring_area_m2(a)
                    orient &= (sa > 0) if i == 0 else (sa < 0)
            shp = shape(g)
            if not shp.is_valid:
                valid = False
                print("   invalid:", f["id"], explain_validity(shp))
            a_km2 = geometry_area_m2(g) / 1e6
            total += a_km2
            if abs(a_km2 - f["properties"]["areaKm2"]) > 1:
                good = False
        shapes[s["id"]] = shape({"type": "GeometryCollection", "geometries": [f["geometry"] for f in fc["features"]]})
        check(f"{s['id']}: FeatureCollection of Polygon/MultiPolygon with matching areas", good)
        check(f"{s['id']}: rings closed, lon/lat in range", closed and rng)
        check(f"{s['id']}: RFC 7946 winding (exterior CCW, holes CW)", orient)
        check(f"{s['id']}: geometries valid", valid)
        check(f"{s['id']}: stage area equals index", abs(total - s["areaKm2"]) <= len(fc["features"]),
              f"{total:,.0f} km²")

        # back-projection against the pixel mask the polygons came from
        mask = np.load(WORK / f"mask_{s['id'].split('-')[0]}.npy")
        back = rasterize(fc, P, (H, W))
        inter = np.logical_and(mask, back).sum()
        iou = inter / np.logical_or(mask, back).sum()
        check(f"{s['id']}: back-projected polygons vs source mask IoU ≥ 0.98", iou >= 0.98, f"IoU {iou:.4f}")
        report["stages"][s["id"]] = {"areaKm2": round(total), "maskIoU": round(float(iou), 4),
                                     "features": {f["properties"]["basin"]: f["properties"]["areaKm2"] for f in fc["features"]}}

    # boundary placement against the printed outlines
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(int)
    teal = (hsv[..., 0] >= 78) & (hsv[..., 0] <= 97) & (hsv[..., 1] >= 45) & (hsv[..., 2] < 215)
    gray = bgr.astype(np.float32).mean(2)
    ridge = (gray - cv2.GaussianBlur(gray, (0, 0), 2.5)) < -6
    for sid, target, label in (("transgression-maximum", teal, "teal transgression outline"),
                               ("regression-maximum", ridge, "regression outline stroke")):
        fc = load_json(PACK / f"stages/{sid}.geojson")
        pts = boundary_px(fc, P)
        pts = pts[(pts[:, 0] > 2) & (pts[:, 0] < W - 3) & (pts[:, 1] > 2) & (pts[:, 1] < H - 3)]
        dt = cv2.distanceTransform((~target).astype(np.uint8), cv2.DIST_L2, 5)
        d = dt[np.round(pts[:, 1]).astype(int), np.round(pts[:, 0]).astype(int)]
        med, p90 = float(np.median(d)), float(np.percentile(d, 90))
        check(f"{sid}: exterior boundary median distance to {label} ≤ 1.5 px", med <= 1.5, f"median {med:.2f}, p90 {p90:.2f} px")
        report["stages"][sid]["boundaryToOutlinePx"] = {"median": round(med, 2), "p90": round(p90, 2)}

    # lowstand lakes lie inside the transgression extent
    low, high = shapes["regression-maximum"], shapes["transgression-maximum"]
    outside = low.difference(high).area / low.area
    check("regression-maximum lies within transgression-maximum (< 0.5 % outside, planar degrees)", outside < 0.005,
          f"{outside * 100:.3f} %")

    # comparison with the paper's Table S2 (reported, loosely bounded)
    t = index["tableS2Km2"]
    hi = report["stages"]["transgression-maximum"]
    lo = report["stages"]["regression-maximum"]
    cmp = {
        "transgressionWithPannon_vs_maxExtent12Ma": hi["areaKm2"] / t["maxExtentWithPannon_12Ma_km2"],
        "transgressionWithoutPannon_vs_megalake10Ma": hi["features"]["paratethys"] / t["megalakeWithoutPannon_10Ma_km2"],
        "regression_vs_remainingLakes7_9Ma": lo["areaKm2"] / t["remainingLakes_280mDrop_7_9Ma_km2"],
        "blackSea_vs_blackSeaBasinMinus200m": lo["features"]["black-sea"] / t["blackSeaBasin_minus200m_7_9Ma_km2"],
    }
    for k, v in cmp.items():
        check(f"Table S2 ratio {k} within 0.75–1.25", 0.75 <= v <= 1.25, f"{v:.3f}")
    report["tableS2Ratios"] = {k: round(v, 3) for k, v in cmp.items()}

    lat0 = np.mean([np.mean(np.asarray(p[0])[:, 1]) for f in load_json(PACK / "stages/transgression-maximum.geojson")["features"]
                    for p in polys_of(f["geometry"])])
    report["meanLatitude"] = round(float(lat0), 2)
    report["checks"] = checks
    report["passed"] = all(c["ok"] for c in checks)
    dump_json(PACK / "verification.json", report, indent=2)
    print("ALL PASS" if report["passed"] else "FAILURES PRESENT")
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
