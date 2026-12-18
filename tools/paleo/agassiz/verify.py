"""Independent offline checks for public/packs/paleo/agassiz.

Re-derives what it can without reusing extract.py: shapefile bytes are read
straight from the archive, the Lambert conformal conic is re-implemented from
EPSG Guidance Note 7-2 and tested on its worked example, areas are compared
with the source's own planar AREA attribute, and each stage is registered to
the published map raster of the same slice. Prints a report, writes
verification.json into the pack and exits non-zero on any failed check.

Usage: python tools/paleo/agassiz/verify.py
Needs numpy, opencv-python and shapely; no network.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import struct
import sys
import zipfile
from pathlib import Path

import cv2
import numpy as np
from shapely.geometry import Point, shape
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (PACK, RAW, SHP, SLICE_BMP, SLICES, dump_json, geometry_area_m2,  # noqa: E402
                    lcc_inverse, load_json, read_dbf, read_shp_polygons, ring_area_m2, sha256)

sys.stdout.reconfigure(encoding="utf-8")
checks: list[dict] = []


def check(name, ok, detail=None):
    checks.append({"check": name, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + name + ("" if detail is None else f"  {detail}"))


# --- independent LCC 2SP (EPSG GN 7-2, method 9802) --------------------------
def lcc2sp(a, invf, lat1, lat2, lat0, lon0, fe, fn):
    f = 1 / invf
    e = math.sqrt(f * (2 - f))
    r = math.radians

    def m(p):
        return math.cos(p) / math.sqrt(1 - e * e * math.sin(p) ** 2)

    def t(p):
        return math.tan(math.pi / 4 - p / 2) / ((1 - e * math.sin(p)) / (1 + e * math.sin(p))) ** (e / 2)

    n = (math.log(m(r(lat1))) - math.log(m(r(lat2)))) / (math.log(t(r(lat1))) - math.log(t(r(lat2))))
    F = m(r(lat1)) / (n * t(r(lat1)) ** n)
    rf = a * F * t(r(lat0)) ** n

    def fwd(lon, lat):
        rho = a * F * t(r(lat)) ** n
        th = n * (r(lon) - r(lon0))
        return fe + rho * math.sin(th), fn + rf - rho * math.cos(th)

    def scale(lat):
        return m(r(lat1)) / m(r(lat)) * (t(r(lat)) / t(r(lat1))) ** n

    return fwd, scale


def dms(d, m_, s=0.0):
    return d + m_ / 60 + s / 3600


def main() -> None:
    index = load_json(PACK / "index.json")
    receipts = load_json(RAW / "receipts.json")
    report = {"stages": {}}

    # --- provenance -------------------------------------------------------
    zpath = RAW / receipts["of1574"]["file"]
    check("archive hash matches fetch receipt and index",
          sha256(zpath) == receipts["of1574"]["sha256"] == index["sourceArchive"]["sha256"])
    with zipfile.ZipFile(zpath) as z:
        names = {Path(n).name: n for n in z.namelist()}
        bad = [k for k, v in index["sourceArchive"]["shapefileSha256"].items()
               if hashlib.sha256(z.read(names[k])).hexdigest() != v]
        prj = z.read(names["ice78k.prj"]).decode("ascii")
    check("shapefiles used match archive members byte for byte", not bad, bad or None)
    item = load_json(RAW / receipts["record"]["file"])
    lic = [v["value"] for v in item["metadata"].get("dc.rights.license", [])]
    check("repository record states OGL-Canada and pack says so",
          lic == ["https://open.canada.ca/en/open-government-licence-canada"]
          and index["license"] == "OGL-Canada-2.0" and index["licenseUrl"] == lic[0], lic)
    check("credit, attribution and DOI present",
          "Dyke" in index["credit"] and "Open Government Licence" in index["attribution"]
          and index["doi"] == "10.4095/214399" and index["sourceUrl"].startswith("https://ostrnrcan-dostrncan.canada.ca/"))
    check("no DEM claimed", index.get("dem") is None and bool(index.get("demNote")))
    check("limitations listed", isinstance(index.get("limitations"), list) and len(index["limitations"]) >= 5)

    # --- projection -------------------------------------------------------
    nums = {k: float(v) for k, v in re.findall(r'PARAMETER\["(\w+)",(-?[\d.]+)\]', prj)}
    sph = re.search(r'SPHEROID\["[^"]+",([\d.]+),([\d.]+)\]', prj)
    a, invf = float(sph.group(1)), float(sph.group(2))
    check(".prj is LCC Clarke 1866, 49/77 N, 95 W, origin 49 N",
          "Lambert_Conformal_Conic" in prj and (a, invf) == (6378206.4, 294.9786982)
          and nums["Standard_Parallel_1"] == 49 and nums["Standard_Parallel_2"] == 77
          and nums["Central_Meridian"] == -95 and nums["Latitude_Of_Origin"] == 49
          and nums["False_Easting"] == 0 and nums["False_Northing"] == 0)
    # EPSG GN 7-2 worked example (NAD27 / Texas South Central), US survey feet.
    usft = 1200 / 3937
    tx, _ = lcc2sp(6378206.4, 294.9786982, dms(28, 23), dms(30, 17), dms(27, 50), -99.0, 2000000 * usft, 0.0)
    E, N = tx(-96.0, dms(28, 30))
    err = math.hypot(E / usft - 2963503.91, N / usft - 254759.80)
    check("independent LCC reproduces EPSG GN 7-2 example within 0.05 ft", err < 0.05, f"{err:.4f} ft")
    fwd, scale = lcc2sp(a, invf, 49, 77, 49, -95, 0, 0)
    rng = np.random.default_rng(7)
    worst = 0.0
    for x, y in zip(rng.uniform(-2.5e6, 3e6, 400), rng.uniform(-1.2e6, 4e6, 400)):
        lon, lat = lcc_inverse(x, y)
        bx, by = fwd(lon, lat)
        worst = max(worst, math.hypot(bx - x, by - y))
    check("pack inverse vs independent forward round trip < 1 mm", worst < 1e-3, f"max {worst:.2e} m")

    # --- index schema -----------------------------------------------------
    stages = index["stages"]
    ids = [s["id"] for s in stages]
    check("at least two stages, unique ids", len(stages) >= 2 and len(set(ids)) == len(ids), f"{len(stages)} stages")
    ok = True
    for s in stages:
        ok &= all(isinstance(s[k], str) and s[k].strip() for k in ("id", "labelEn", "labelZh", "levelNote", "ageNote"))
        ok &= re.fullmatch(r"stages/[a-z0-9-]+\.geojson", s["file"]) is not None and (PACK / s["file"]).is_file()
        ok &= s["levelM"] is None
        ok &= s["ageMa"] is None or isinstance(s["ageMa"], (int, float))
        ok &= len(s["labelEn"]) <= 70 and len(s["labelZh"]) <= 40
    check("stage schema (WaterStage), levelM null with note, labels concise", ok)
    check("default stage is first", index["defaultStage"] == stages[0]["id"])
    check("timeline runs from older to younger including the default", index["timeline"] ==
          [s["id"] for s in sorted(stages, key=lambda s: -s["ageRangeBP"][0])])

    # --- per stage geometry, provenance and published-map agreement ------
    by_stem = {s["sourceSlice"][:-4]: s for s in stages}
    totals = {}
    for s in stages:
        stem = s["sourceSlice"][:-4]
        path = PACK / s["file"]
        raw = path.read_bytes()
        fc = json.loads(raw)
        rep = {"bytes": len(raw)}
        hok = hashlib.sha256(raw).hexdigest() == s["sha256"]
        geo = fc.get("type") == "FeatureCollection" and fc["features"] and len(raw) < 4 * 1024 * 1024
        rings_ok, inrange = True, True
        geoms = []
        for f in fc["features"]:
            g = f["geometry"]
            geo &= g["type"] in ("Polygon", "MultiPolygon") and set(f) == {"type", "properties", "geometry"}
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for poly in polys:
                for k, ring in enumerate(poly):
                    rings_ok &= len(ring) >= 4 and ring[0] == ring[-1]
                    sa = ring_area_m2(ring)
                    rings_ok &= (sa > 0) if k == 0 else (sa < 0)
                    inrange &= all(-180 <= p[0] <= 180 and -90 <= p[1] <= 90 for p in ring)
            sg = shape(g)
            geo &= sg.is_valid
            geoms.append(sg)
            geo &= f["properties"]["c14ka"] == SLICES[stem][0] and f["properties"]["source"].endswith(f"{stem}.shp")
        c14, (cal0, cal1) = SLICES[stem]
        check("calendar age interval " + stem, s["ageRangeBP"] == [round(cal0 * 1000), round(cal1 * 1000)])
        age_ok = (s["ageMa"] is None) if cal0 != cal1 else abs(s["ageMa"] - cal0 / 1000) < 1e-9
        check(f"{s['id']}: hash, RFC 7946 FC, valid, CCW shells/CW holes, one slice, age rule",
              hok and geo and rings_ok and inrange and age_ok, f"{len(raw):,} B")

        # area vs the source's own planar AREA attribute (independent of reprojection)
        recs = read_shp_polygons(SHP / f"{stem}.shp")
        rows = read_dbf(SHP / f"{stem}.dbf")
        union = unary_union(geoms)
        planar_expected = 0.0
        sph_from_attr = 0.0
        attr_vs_shoelace = []
        for r, a_ in zip(recs, rows):
            if a_["SYMB"] != "LAKE" or not r:
                continue
            xs = np.array(r[0])
            px, py = xs.mean(0)
            lon, lat = lcc_inverse(px, py)
            # use an interior sample: first try ring centroid, else skip tiny slivers
            from shapely.geometry import Polygon
            pr = Polygon(r[0], r[1:])
            ip = pr.representative_point()
            lon, lat = lcc_inverse(ip.x, ip.y)
            if not union.contains(Point(lon, lat)):
                continue
            area = float(a_["AREA"])
            shoelace = abs(pr.area)
            attr_vs_shoelace.append(abs(shoelace - area) / max(area, 1))
            planar_expected += area
            sph_from_attr += area / scale(lat) ** 2
        pub = sum(geometry_area_m2(f["geometry"]) for f in fc["features"])
        rel = sph_from_attr / pub - 1
        worst_rec = max(attr_vs_shoelace) if attr_vs_shoelace else 1
        check(f"{s['id']}: area from source AREA attribute ÷ k² within 1.5 % of published spherical area",
              abs(rel) < 0.015 and worst_rec < 0.01,
              f"{rel * 100:+.2f} %; {len(attr_vs_shoelace)} LAKE records; worst record shoelace vs AREA {worst_rec * 100:.2f} %")
        totals[s["id"]] = pub / 1e6
        rep.update({"areaKm2": round(pub / 1e6), "attributeAreaRelDiff": round(rel, 5)})

        # registration against the published raster of the same slice
        rep["publishedMap"] = map_agreement(stem, fc, recs, rows, fwd)
        m = rep["publishedMap"]
        check(f"{s['id']}: matches published map {SLICE_BMP[stem]} (water within lake ≥ 0.9, beats 6 px shift)",
              m["ecc"] > 0.9 and m["precision"] >= 0.9 and m["recall"] >= 0.85 and m["precision"] - m["shifted6pxPrecision"] > 0.03,
              f"ECC {m['ecc']:.3f}; precision {m['precision']:.3f}, recall {m['recall']:.3f}; shifted {m['shifted6pxPrecision']:.3f}")
        report["stages"][s["id"]] = rep

    # --- stage set semantics ---------------------------------------------
    widest = max(totals, key=totals.get)
    check("first stage is the widest water surface", widest == stages[0]["id"], f"{widest} {totals[widest]:,.0f} km²")
    gone = index["selection"]["slicesWithoutAgassiz"]
    check("no Agassiz body after drainage (7.6, 7.2, 7.0 14C ka slices) and before 12 14C ka",
          {"ice76k", "ice72k", "ice7k"} <= set(gone) and not any(st in by_stem for st in gone))
    conf = [s["id"] for s in stages if "Ojibway" in s["labelEn"] and "+" not in s["labelEn"]]
    check("confluent Agassiz–Ojibway only from 8.0 14C ka", set(conf) == {"c14-8-0ka", "c14-7-8ka", "c14-7-7ka"}, conf)

    report["checks"] = checks
    report["passed"] = all(c["ok"] for c in checks)
    dump_json(PACK / "verification.json", report, indent=2)
    print(("ALL PASS" if report["passed"] else "FAILURES") + f" ({sum(c['ok'] for c in checks)}/{len(checks)})")
    sys.exit(0 if report["passed"] else 1)


def map_agreement(stem, fc, recs, rows, fwd):
    """Register source water (LAKE+WATER) to the published BMP of the slice by
    ECC (affine) and score the published lake polygon against the map's water
    colour. Pixels that are dots, labels or lines (not water/land/ice colours)
    are ignored."""
    im = cv2.imread(str(RAW / "of1574" / "pub" / "BMP" / SLICE_BMP[stem]))
    H, W = im.shape[:2]
    d = im.astype(int)
    water = np.abs(d - [255, 211, 55]).sum(2) < 40
    land = np.abs(d - [225, 225, 225]).sum(2) < 12
    ice = d.min(2) > 245
    known = water | land | ice
    shp = (SHP / f"{stem}.shp").read_bytes()
    x0, y0, x1, y1 = struct.unpack("<4d", shp[36:68])
    s = min((W - 20) / (x1 - x0), (H - 20) / (y1 - y0))
    M0 = np.array([[s, 0, 10 - x0 * s], [0, -s, 10 + y1 * s], [0, 0, 1]])

    def fill(rings_xy_list, M):
        m = np.zeros((H, W), np.uint8)
        for rings in rings_xy_list:
            for k, ring in enumerate(rings):
                p = np.asarray(ring, float)
                q = p @ M[:2, :2].T + M[:2, 2]
                cv2.fillPoly(m, [np.round(q * 8).astype(np.int32)], 0 if k else 1, shift=3)
        return m.astype(bool)

    src = fill([r for r, a in zip(recs, rows) if a["SYMB"] in ("LAKE", "WATER") and r], M0).astype(np.float32)
    warp = np.eye(2, 3, dtype=np.float32)
    ecc, warp = cv2.findTransformECC(cv2.GaussianBlur(water.astype(np.float32), (0, 0), 2),
                                     cv2.GaussianBlur(src, (0, 0), 2), warp, cv2.MOTION_AFFINE,
                                     (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 300, 1e-7), None, 5)
    Wm = np.vstack([warp, [0, 0, 1]]).astype(float)
    M = np.linalg.inv(Wm) @ M0  # source metres -> published-map pixels

    polys_xy = []
    for f in fc["features"]:
        g = f["geometry"]
        for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
            polys_xy.append([[fwd(lon, lat) for lon, lat in ring] for ring in poly])
    lake = fill(polys_xy, M)
    core = cv2.erode(lake.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    zone = cv2.dilate(lake.astype(np.uint8), np.ones((25, 25), np.uint8)).astype(bool)
    other_water = cv2.dilate(fill([r for r, a in zip(recs, rows) if a["SYMB"] in ("LAKE", "WATER") and r], M)
                             .astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & ~cv2.dilate(
        lake.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    precision = float((water & core & known).sum() / max((core & known).sum(), 1))
    rec_zone = zone & water & known & ~other_water
    rec_zone_interior = cv2.erode(rec_zone.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    recall = float((rec_zone_interior & lake).sum() / max(rec_zone_interior.sum(), 1))
    shifted = []
    for dx, dy in ((6, 0), (-6, 0), (0, 6), (0, -6)):
        c2 = np.roll(np.roll(core, dy, 0), dx, 1)
        shifted.append(float((water & c2 & known).sum() / max((c2 & known).sum(), 1)))
    return {"bmp": SLICE_BMP[stem], "ecc": round(float(ecc), 4), "precision": round(precision, 4),
            "recall": round(recall, 4), "shifted6pxPrecision": round(max(shifted), 4),
            "lakePixels": int(lake.sum()), "kmPerPixel": round(1 / math.sqrt(abs(np.linalg.det(M[:2, :2]))) / 1000, 2)}


if __name__ == "__main__":
    main()
