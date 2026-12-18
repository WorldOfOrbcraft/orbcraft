"""Offline, independent per-pixel check of public/packs/paleo/juye.

Independent of build.py, gsw.py and the Aral helpers they import: the source
GeoTIFFs are re-read with GDAL (rasterio windowed reads, not the tifffile tile
decoder), the bed is rebuilt from the GDAL-read maximum extent with scipy
labelling, the shipped polygons are burned back with
GDAL rasterize (not PIL) and compared pixel by pixel with the GSW classes
(a full class-by-layer confusion table per stage: every class 0, 2 and 3 pixel
on the bed must be in its own layer and nowhere else; the listed
below-threshold water pixels must be exactly the belowThreshold feature of their
class; all layers together must restore every class 0, 2 and 3 pixel on the bed;
layers must not overlap; vertices must sit on the pixel grid),
areas are recomputed on a spherical Lambert azimuthal equal-area projection
(not the trapezoid sum), cell areas use the midpoint rule (not the sine
difference), and RFC 7946 rules are checked with shapely. Each stage's state
(dry, seasonal-only, ...) is re-derived from the raw classes, and dry stages are
checked against the GSW Monthly History when present.

    rtk proxy .local/paleo/aral/venv/Scripts/python -I tools/paleo/juye/verify.py

Exit status 1 on any failure. Writes public/packs/paleo/juye/verification.json.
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
from scipy import ndimage
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[3]
PACK = ROOT / "public" / "packs" / "paleo" / "juye"
RAW = ROOT / ".local" / "paleo" / "juye" / "raw"
R = 6371008.8
STEP = 0.00025
W, S, E, N = 100.5, 41.9, 101.6, 42.6
failures: list[str] = []


def check(ok: bool, message: str) -> None:
    if not ok:
        failures.append(message)
        print("FAIL", message)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path: Path) -> np.ndarray:
    with rasterio.open(path) as ds:
        check(ds.crs.to_epsg() == 4326, f"{path.name}: CRS {ds.crs}")
        check(abs(ds.res[0] - STEP) < 1e-12 and abs(ds.res[1] - STEP) < 1e-12, f"{path.name}: res {ds.res}")
        win = from_bounds(W, S, E, N, ds.transform).round_offsets().round_lengths()
        a = ds.read(1, window=win)
    check(a.shape == (round((N - S) / STEP), round((E - W) / STEP)), f"{path.name}: window shape {a.shape}")
    return a


def laea_km2(geom) -> float:
    lon0, lat0 = math.radians((W + E) / 2), math.radians((S + N) / 2)

    def fwd(x, y):
        lon, lat = np.radians(x) - lon0, np.radians(y)
        k = np.sqrt(2 / (1 + math.sin(lat0) * np.sin(lat) + math.cos(lat0) * np.cos(lat) * np.cos(lon)))
        return (R * k * np.cos(lat) * np.sin(lon), R * k * (math.cos(lat0) * np.sin(lat) - math.sin(lat0) * np.cos(lat) * np.cos(lon)))
    return shapely.transform(geom, lambda xy: np.column_stack(fwd(xy[:, 0], xy[:, 1]))).area / 1e6


def ccw(ring) -> bool:
    c = np.asarray(ring)
    return float(np.sum(c[:-1, 0] * c[1:, 1] - c[1:, 0] * c[:-1, 1])) > 0


def load_fc(rel: str, digest: str, sid: str):
    path = PACK / rel
    data = path.read_bytes()
    check(len(data) < 4 * 1024 * 1024, f"{sid}: {rel} {len(data)} bytes >= 4 MiB")
    check(hashlib.sha256(data).hexdigest() == digest, f"{sid}: sha256 mismatch {rel}")
    fc = json.loads(data)
    check(fc.get("type") == "FeatureCollection" and isinstance(fc.get("features"), list), f"{sid}: {rel} not a FeatureCollection")
    prec_ok, holes = True, 0
    for f in fc["features"]:
        g = f["geometry"]
        check(f.get("type") == "Feature" and g["type"] in ("Polygon", "MultiPolygon"), f"{sid}: {rel} geometry {g['type']}")
        for poly in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
            check(ccw(poly[0]), f"{sid}: {rel} exterior not CCW")
            for h in poly[1:]:
                holes += 1
                check(not ccw(h), f"{sid}: {rel} hole not CW")
            for ring in poly:
                check(ring[0] == ring[-1] and len(ring) >= 4, f"{sid}: {rel} ring not closed")
                arr = np.asarray(ring)
                prec_ok &= bool(np.all(np.abs(arr * 1e5 - np.round(arr * 1e5)) < 1e-6))
                gx, gy = (arr[:, 0] - W) / STEP, (N - arr[:, 1]) / STEP
                check(bool(np.all(np.abs(gx - np.round(gx)) < 1e-6) and np.all(np.abs(gy - np.round(gy)) < 1e-6)), f"{sid}: {rel} vertex off the pixel grid")
                check(bool(np.all((arr[:, 0] >= -180) & (arr[:, 0] <= 180) & (arr[:, 1] >= -90) & (arr[:, 1] <= 90))), f"{sid}: {rel} out of range")
        check(shape(g).is_valid, f"{sid}: {rel} invalid {shapely.is_valid_reason(shape(g))}")
    check(prec_ok, f"{sid}: {rel} coordinates exceed 5 decimals")
    return fc, [shape(f["geometry"]) for f in fc["features"]], holes, len(data)


def main() -> None:
    index = json.loads((PACK / "index.json").read_text(encoding="utf-8"))
    for key in ("sourceUrl", "credit", "license", "licenseUrl", "limitations", "thirdPartyTerms", "bbox", "focus", "defaultStage", "timeline", "stages", "bed"):
        check(key in index, f"index lacks {key}")
    check(index["licenseUrl"] == "https://creativecommons.org/licenses/by/4.0/", "licenseUrl")
    check(index["planet"]["radiusM"] == R, "planet radius")
    check(index["timeline"] == [s["id"] for s in index["stages"]], "timeline order")
    years = [int(s["dateLabel"]) for s in index["stages"]]
    check(years == sorted(years) and len(set(years)) == len(years), f"stage years {years}")
    check(index["defaultStage"] in index["timeline"], "defaultStage")

    ext_path = RAW / "extent" / "extent_100E_50Nv1_4_2021.tif"
    check(sha(ext_path) == index["dataset"]["maximumExtent"]["sha256"], "extent hash")
    extent = read(ext_path) == 1
    transform = from_origin(W, N, STEP, STEP)
    lat = N - STEP * (np.arange(extent.shape[0]) + 0.5)
    cell = (R * math.radians(STEP)) ** 2 * np.cos(np.radians(lat)) / 1e6
    a = lambda m: float(m.sum(axis=1) @ cell)
    # rebuild the bed independently from the extent and the seed
    lab, _ = ndimage.label(extent, structure=np.ones((3, 3), bool))
    seed = index["bed"]["seed"]
    r, c = int((N - seed[1]) / STEP), int((seed[0] - W) / STEP)
    bed = lab == lab[r, c]
    check(bool(lab[r, c]), "seed outside extent")
    bed_km2 = a(bed)
    check(abs(bed_km2 - index["bed"]["areaKm2"]) < 0.2, f"bed area {bed_km2:.2f} vs {index['bed']['areaKm2']}")
    _, bed_geoms, _, _ = load_fc(index["bed"]["file"], index["bed"]["sha256"], "bed")
    bed_burn = rasterio.features.rasterize(bed_geoms, out_shape=extent.shape, transform=transform, dtype=np.uint8).astype(bool)
    bed_iou = a(bed_burn & bed) / a(bed_burn | bed)
    check(int((bed_burn != bed).sum()) == 0, f"bed burn differs from the rebuilt bed in {int((bed_burn != bed).sum())} pixels")
    bb = index["bbox"]
    ub = shapely.union_all(bed_geoms).bounds
    check(all(abs(x - y) < 1e-3 for x, y in zip(bb, ub)), f"bbox {bb} vs bed {ub}")

    stages, total = [], 0
    for st in index["stages"]:
        sid, year = st["id"], int(st["dateLabel"])
        for k in ("id", "labelZh", "labelEn", "ageMa", "dateLabel", "ageNote", "levelNote", "levelNoteZh", "levelM", "file", "sha256", "areaKm2", "state", "contextFile", "contextSha256"):
            check(k in st, f"{sid}: missing {k}")
        check(st["ageMa"] is None and st["levelM"] is None, f"{sid}: ageMa/levelM must be null")
        tiles = index["dataset"]["tiles"][str(year)]
        check(len(tiles) == 1, f"{sid}: tiles")
        src = RAW / "jrc" / tiles[0]["file"]
        check(sha(src) == tiles[0]["sha256"] and src.stat().st_size == tiles[0]["bytes"], f"{sid}: source hash")
        cls = read(src)
        fc, geoms, holes, nbytes = load_fc(st["file"], st["sha256"], sid)
        cfc, cgeoms, _, cbytes = load_fc(st["contextFile"], st["contextSha256"], sid)
        total += nbytes + cbytes
        perm, seas, nod, notw = (cls == 3) & bed, (cls == 2) & bed, (cls == 0) & bed, (cls == 1) & bed
        observed = 1 - a(nod) / bed_km2
        # monthly history, read here with GDAL, when the pack lists it for this year
        mon = index["dataset"].get("monthlyHistory", {}).get("tiles", {}).get(str(year))
        months = []
        for t in mon or []:
            p = RAW / "monthly" / t["file"]
            check(sha(p) == t["sha256"], f"{sid}: monthly hash {t['file']}")
            check(t["file"].startswith(f"{year}_"), f"{sid}: monthly tile year {t['file']}")
            m = read(p)
            months.append({"month": int(t["file"][5:7]), "observedFraction": round(a(bed & (m > 0)) / bed_km2, 3), "waterKm2": round(a(bed & (m == 2)), 2)})
        ice_free_obs = [x["month"] for x in months if 4 <= x["month"] <= 10 and x["observedFraction"] >= 0.5]
        monthly_dry = len(months) == 12 and all(x["waterKm2"] < 0.05 for x in months) and len(ice_free_obs) >= 2
        # re-derive the state from raw classes only
        if a(perm) >= 0.05:
            state = "permanent-water"
        elif a(seas) >= 0.05:
            state = "seasonal-only"
        elif observed >= 0.75 and a(perm) < 0.05 and a(seas) < 0.05 and monthly_dry:
            state = "no-water-observed"
        else:
            state = "insufficient"
        check(state == st["state"], f"{sid}: state {st['state']} but raw classes say {state}")
        check(st["empty"] == (not fc["features"]), f"{sid}: empty flag")
        check((state == "permanent-water") == bool(fc["features"]), f"{sid}: main layer presence vs state")
        res = {"id": sid, "year": year, "state": state, "bytes": nbytes, "contextBytes": cbytes, "features": len(fc["features"]), "holes": holes,
               "classesOnBedKm2": {"permanent": round(a(perm), 3), "seasonal": round(a(seas), 3), "notWater": round(a(notw), 3), "noData": round(a(nod), 3)},
               "observedFraction": round(observed, 3)}
        burn = lambda gs: rasterio.features.rasterize(gs, out_shape=cls.shape, transform=transform, dtype=np.uint8).astype(bool) if gs else np.zeros(cls.shape, bool)
        layers = {"permanent": burn(geoms)}
        # context features keyed by layer, and belowThreshold additionally by waterClass
        key = lambda p: f"below:{p.get('waterClass')}" if p.get("layer") == "belowThreshold" else p.get("layer")
        for name in ("seasonal", "noData", "below:permanent", "below:seasonal"):
            fs = [(f, g) for f, g in zip(cfc["features"], cgeoms) if key(f["properties"]) == name]
            check(len(fs) <= 1, f"{sid}: more than one {name} feature")
            for f, _ in fs:
                check(f["properties"]["stage"] == sid, f"{sid}: context stage tag")
            layers[name] = burn([g for _, g in fs])
        check(all(isinstance(f["properties"]["layer"], str) and f["properties"]["layer"] in ("seasonal", "noData", "belowThreshold") for f in cfc["features"]), f"{sid}: unexpected context layer")
        check(all(f["properties"].get("waterClass") in ("permanent", "seasonal") for f in cfc["features"] if f["properties"]["layer"] == "belowThreshold"), f"{sid}: belowThreshold waterClass")
        check(all("waterClass" not in f["properties"] for f in cfc["features"] if f["properties"]["layer"] != "belowThreshold"), f"{sid}: waterClass outside belowThreshold")
        check(all(f["properties"]["layer"] == "permanent" for f in fc["features"]), f"{sid}: unexpected main layer")
        # mutual exclusion, in pixels and as polygons
        names = list(layers)
        L = len(names)
        for i in range(L):
            for j in range(i + 1, L):
                k = int((layers[names[i]] & layers[names[j]]).sum())
                check(k == 0, f"{sid}: {names[i]} and {names[j]} overlap in {k} pixels")
        parts = {"permanent": geoms, **{n: [g for f, g in zip(cfc["features"], cgeoms) if key(f["properties"]) == n] for n in names[1:]}}
        for i in range(L):
            for j in range(i + 1, L):
                if parts[names[i]] and parts[names[j]]:
                    ov = laea_km2(shapely.intersection(shapely.union_all(parts[names[i]]), shapely.union_all(parts[names[j]])))
                    check(ov < 1e-9, f"{sid}: {names[i]} and {names[j]} polygons overlap by {ov} km²")
        # disclosed sub-threshold water: rebuilt from the listed pixel centres
        listed = {"permanent": np.zeros(cls.shape, bool), "seasonal": np.zeros(cls.shape, bool)}
        for name, info in (st.get("belowThresholdWater") or {}).items():
            for lon, lat in info["pixelCentres"]:
                listed[name][int((N - lat) / STEP), int((lon - W) / STEP)] = True
            check(int(listed[name].sum()) == info["pixels"], f"{sid}: {name} below-threshold count")
        check(not listed["permanent"].any() or state != "permanent-water", f"{sid}: undrawn class 3 in a permanent-water stage")
        check(not listed["seasonal"].any() or state not in ("permanent-water", "seasonal-only"), f"{sid}: undrawn class 2 in a stage with seasonal water")
        check(a(listed["permanent"]) < 0.05 and a(listed["seasonal"]) < 0.05, f"{sid}: listed water is not below the floor")
        # the belowThreshold features burn back to exactly the listed pixels of their class
        bt_feats = {f["properties"]["waterClass"]: f["properties"] for f in cfc["features"] if f["properties"]["layer"] == "belowThreshold"}
        info_bt = st.get("belowThresholdWater") or {}
        check(set(bt_feats) == set(info_bt), f"{sid}: belowThreshold features {sorted(bt_feats)} vs belowThresholdWater {sorted(info_bt)}")
        for name in ("permanent", "seasonal"):
            d = int((layers[f"below:{name}"] != listed[name]).sum())
            check(d == 0, f"{sid}: belowThreshold {name} burn differs from the listed pixels in {d} pixels")
            if name in bt_feats:
                pr = bt_feats[name]
                check(pr.get("pixels") == info_bt[name]["pixels"] == int(layers[f"below:{name}"].sum()), f"{sid}: belowThreshold {name} pixel count")
                check(pr.get("gswClass") == (3 if name == "permanent" else 2), f"{sid}: belowThreshold {name} gswClass")
        # confusion: GSW class on the bed (and outside it) x drawn layer; 'none' excludes the
        # main/seasonal/noData layers only, so below-threshold pixels still count as undrawn there
        none = ~(layers["permanent"] | layers["seasonal"] | layers["noData"])
        truth = {"3 permanent": perm, "2 seasonal": seas, "1 notWater": notw, "0 noData": nod, "outsideBed": ~bed}
        # every class 0, 2 and 3 pixel on the bed is restored by exactly one shipped layer
        restored = layers["permanent"] | layers["seasonal"] | layers["noData"] | layers["below:permanent"] | layers["below:seasonal"]
        lost = int(((perm | seas | nod) & ~restored).sum())
        extra = int((restored & ~(perm | seas | nod)).sum())
        check(lost == 0 and extra == 0, f"{sid}: layers restore the class 0/2/3 bed pixels with {lost} missing and {extra} extra")
        bt_conf = {t: {n: int((tm & layers[f"below:{n}"]).sum()) for n in ("permanent", "seasonal")} for t, tm in truth.items()}
        bt_wrong = {f"{t} -> belowThreshold:{n}": k for t, row in bt_conf.items() for n, k in row.items()
                    if k and not ((t, n) in (("3 permanent", "permanent"), ("2 seasonal", "seasonal")))}
        check(not bt_wrong, f"{sid}: belowThreshold pixels of the wrong class {bt_wrong}")
        drawn_as = {"permanent": layers["permanent"], "seasonal": layers["seasonal"], "noData": layers["noData"], "none": none}
        conf = {t: {d: int((tm & dm).sum()) for d, dm in drawn_as.items()} for t, tm in truth.items()}
        expected = {"3 permanent": "permanent", "2 seasonal": "seasonal", "1 notWater": "none", "0 noData": "noData", "outsideBed": "none"}
        wrong = {}
        for t, row in conf.items():
            for d, n in row.items():
                if d == expected[t] or not n:
                    continue
                if t == "3 permanent" and d == "none" and int((perm & none & ~listed["permanent"]).sum()) == 0 and n == int(listed["permanent"].sum()):
                    continue  # disclosed in belowThresholdWater
                if t == "2 seasonal" and d == "none" and int((seas & none & ~listed["seasonal"]).sum()) == 0 and n == int(listed["seasonal"].sum()):
                    continue
                wrong[f"{t} -> {d}"] = n
        check(not wrong, f"{sid}: misclassified pixels {wrong}")
        check(not (listed["permanent"] & ~(perm & none)).any() and not (listed["seasonal"] & ~(seas & none)).any(), f"{sid}: listed pixel is not undrawn water of that class")
        res["confusionPixels"] = conf
        res["misclassifiedPixels"] = wrong
        res["belowThresholdPixels"] = {k: int(v.sum()) for k, v in listed.items() if v.any()}
        res["belowThresholdLayerPixels"] = {n: int(layers[f"below:{n}"].sum()) for n in ("permanent", "seasonal") if layers[f"below:{n}"].any()}
        res["belowThresholdConfusion"] = bt_conf
        res["restoredClass023Pixels"] = {"onBed": int((perm | seas | nod).sum()), "missing": lost, "extra": extra}
        if geoms:
            drawn = a(layers["permanent"])
            res.update({"indexAreaKm2": st["areaKm2"], "burnedKm2": round(drawn, 3), "laeaPolygonKm2": round(sum(laea_km2(g) for g in geoms), 3)})
            check(abs(res["laeaPolygonKm2"] - drawn) / drawn < 0.002, f"{sid}: polygon area {res['laeaPolygonKm2']} vs pixels {drawn:.3f}")
            check(abs(drawn - st["areaKm2"]) <= 0.051, f"{sid}: burned {drawn:.3f} vs index {st['areaKm2']}")
        else:
            check(st["areaKm2"] == 0, f"{sid}: empty stage with area {st['areaKm2']}")
        for name in ("seasonal", "noData"):
            if layers[name].any():
                g = shapely.union_all(parts[name])
                res[name] = {"burnedKm2": round(a(layers[name]), 3), "laeaPolygonKm2": round(laea_km2(g), 3)}
                check(abs(res[name]["laeaPolygonKm2"] - res[name]["burnedKm2"]) <= 0.002 * res[name]["burnedKm2"] + 1e-4, f"{sid}: {name} polygon vs pixel area")
        check(bool(st["noDataKm2"]) == bool(layers["noData"].any()) and abs(st["noDataKm2"] - a(nod)) <= 0.006, f"{sid}: noDataKm2 {st['noDataKm2']} vs {a(nod):.3f}")
        check(bool(st["seasonalWaterKm2"]) == bool(layers["seasonal"].any()), f"{sid}: seasonalWaterKm2 vs seasonal layer")
        check(abs(st["observedNotWaterKm2"] - a(notw)) <= 0.051, f"{sid}: observedNotWaterKm2")
        check(st.get("pixels") == {"permanent": int(perm.sum()), "seasonal": int(seas.sum()), "noData": int(nod.sum()), "notWater": int(notw.sum())}, f"{sid}: pixel counts")
        if months:
            res["monthly"] = {"months": months, "iceFreeMonthsHalfObserved": ice_free_obs}
            mo = st.get("monthlyObservation")
            check(mo is not None and all(abs(x - y["waterKm2"]) <= 0.02 for x, y in zip(mo["waterKm2ByMonth"], months)), f"{sid}: monthly water differs from index")
            check(mo is not None and all(abs(x - y["observedFraction"]) <= 0.002 for x, y in zip(mo["observedFractionByMonth"], months)), f"{sid}: monthly coverage differs from index")
        stages.append(res)
        print(sid, state, json.dumps({k: res.get(k) for k in ("burnedKm2", "laeaPolygonKm2", "observedFraction", "misclassifiedPixels", "belowThresholdPixels", "belowThresholdLayerPixels", "restoredClass023Pixels")}))
    fx = shapely.Point(index["focus"]["longitude"], index["focus"]["latitude"])
    dflt = next(s for s in index["stages"] if s["id"] == index["defaultStage"])
    dgeoms = [shape(f["geometry"]) for f in json.loads((PACK / dflt["file"]).read_text(encoding="utf-8"))["features"]]
    check(bool(dgeoms) and shapely.union_all(dgeoms).contains(fx), "focus not inside default-stage water")
    check(set(index["emptyStages"]) == {s["id"] for s in index["stages"] if s["empty"]}, "emptyStages list")
    check(not any(p.suffix.lower() in (".tif", ".tiff") for p in PACK.rglob("*")), "raster in pack")
    out = {"checkedWith": "tools/paleo/juye/verify.py (rasterio/GDAL windowed reads and rasterize, scipy labelling, shapely, numpy); independent of build.py, gsw.py and tools/paleo/aral",
           "bed": {"areaKm2": round(bed_km2, 2), "burnedIoU": round(bed_iou, 4)}, "totalStageBytes": total, "stages": stages, "failures": failures,
           "notes": ["confusionPixels: rows are the GSW class of each pixel on the bed (plus all pixels outside the bed), columns the layer its centre falls in when the shipped polygons are burned back with GDAL; 'none' on the bed is shown as bed without mapped water. Every off-diagonal count must be zero except undrawn class 2/3 pixels that index.json lists in belowThresholdWater.",
                     "belowThresholdConfusion: GSW class x belowThreshold feature (by waterClass). Each feature must burn back to exactly the pixel centres listed for its class, and contain no pixel of another class. restoredClass023Pixels: all shipped layers together (main, seasonal, noData, belowThreshold) must cover every class 0, 2 and 3 pixel on the bed and nothing else.",
                     "State is re-derived here from the raw classes: dry needs ≥ 75% of the bed observed in the yearly product with < 0.05 km² each of class 2 and 3, plus all 12 monthly tiles with < 0.05 km² water on the bed and ≥ 2 April–October months each observing ≥ half the bed. Without monthly tiles a waterless stage is 'insufficient', never dry.",
                     "Cell areas here use the midpoint cos(lat) rule, build.py the exact sine difference; they agree to < 1e-6 relative at this pixel size."]}
    (PACK / "verification.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("OK" if not failures else f"{len(failures)} failure(s)")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
