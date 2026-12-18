"""East Juyan Lake (东居延海), dried and refilled, from JRC Global Surface Water (CC BY 4.0).

Each stage is the GSW v1.4 (VER5-0) Yearly Water Classification of one calendar
year inside the East Juyan bed. The bed is not drawn by hand: it is the
8-connected component of the GSW 1984-2021 maximum water extent that contains
one seed point (stages.json "bed"). Three things are written per stage:

  stages/<id>.geojson          class 3 "permanent water" (water in every valid
                               observation that year). EMPTY FeatureCollection
                               when the stage has no permanent water body.
  stages/<id>.context.geojson  class 2 "seasonal water" and class 0 "no data"
                               on the bed, one feature each when present, so a
                               dry stage can be told from an unobserved one;
                               plus, per water class, one "belowThreshold"
                               feature with the sub-threshold pixels of a class
                               the stage state says is absent (see below).
  stages/bed.geojson           the bed itself (shared by every stage); bed
                               pixels in none of the layers are class 1 "not
                               water" (observed, never water that year).

Every polygon follows the exact GSW pixel edges (4-connected components, no
simplification, no dropped specks, no filled gaps): each layer burns back to
exactly its source pixels, and the layers are mutually exclusive because the
source classes are. Pixel corners lie on the 0.00025° grid from 100.5° E,
42.6° N, so 5 decimals represent them exactly.

Each stage gets a "state" decided only from the classes on the bed:
  permanent-water     class 3 >= waterFloorKm2 on the bed
  seasonal-only       class 3 below that floor, class 2 >= the floor
  no-water-observed   class 2 and 3 each below the floor, >= dryObservedFraction
                      of the bed observed, and monthly evidence (dryEvidence)
  insufficient        anything else (never asserted dry)
Class 3 pixels of a stage that is not permanent-water, and class 2 pixels of a
no-water-observed or insufficient stage, are below the detection floor: they
stay out of the main and seasonal layers (an empty main layer stays empty) but
are drawn along their exact pixel edges in the context layer "belowThreshold"
(one MultiPolygon per class, properties.waterClass "permanent" | "seasonal")
and each one is listed with its pixel centre in index.json, so nothing observed
is silently turned into dry bed.
If GSW Monthly Water History tiles for the year are in .local (fetch.sh
JUYE_MONTHLY=...), the valid-observation months on the bed are counted and
written to the index as supporting evidence. Nothing is inferred from
elevation or dyed by appearance, and no water level is estimated.

The GSW reader, cell areas, hashing, JSON writing, pixel-edge vectorisation and
spherical area come from tools/paleo/aral (see gsw.py); nothing there is changed.

    rtk proxy .local/paleo/aral/venv/Scripts/python -I tools/paleo/juye/build.py

Inputs: .local/paleo/juye/raw/{jrc,extent,monthly}/ (fetch.sh).
Outputs: public/packs/paleo/juye/{index.json,stages/*.geojson},
.local/paleo/juye/work/{build.json,quicklook-*.png}. Everything is first written
to .local/paleo/juye/work/publish/; only files whose bytes changed then replace
their published copy (os.replace, one file at a time), and published stage files
no longer produced are removed last, so readers never see a missing file.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

import numpy as np
import rasterio.features
import shapely
import tifffile
from affine import Affine
from PIL import Image
from scipy import ndimage
from shapely.geometry import MultiPolygon, Polygon, mapping, shape

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import gsw  # noqa: E402

CFG = gsw.load_json(gsw.HERE / "stages.json")
EIGHT = np.ones((3, 3), bool)
SOURCE = "Source: EC JRC/Google (GSW v1.4, CC BY 4.0)"
MONTHLY = gsw.LOCAL / "raw" / "monthly"
MONTHLY_BASE = "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/MonthlyHistory/VER5-0/tiles"
OUT = gsw.WORK / "publish"  # staged copy of the pack; see publish()
BELOW_NAMES = {"permanent": ("Permanent-class water below the detection floor (GSW class 3, isolated pixels; the stage has no permanent water)",
                             "低于检出阈值的永久类水像元（GSW 第 3 类零散像元；该期无永久水体）"),
               "seasonal": ("Seasonal-class water below the detection floor (GSW class 2, isolated pixels; the stage has no seasonal water)",
                            "低于检出阈值的季节类水像元（GSW 第 2 类零散像元；该期无季节性水体）")}


def bed_mask(extent: np.ndarray) -> np.ndarray:
    lab, _ = ndimage.label(extent, structure=EIGHT)
    r, c = gsw.pixel(*CFG["bed"]["seed"])
    if not lab[r, c]:
        raise ValueError("bed seed is not inside the GSW maximum extent")
    return lab == lab[r, c]


def to_multipolygon(mask: np.ndarray):
    """Exact pixel edges -> RFC 7946-wound MultiPolygon (or None). Nothing is simplified,
    dropped or filled. 4-connectivity keeps every ring simple, so the result is valid
    without repair; diagonal neighbours become separate parts that touch at a corner."""
    if not mask.any():
        return None
    rows = np.nonzero(mask.any(axis=1))[0]
    cols = np.nonzero(mask.any(axis=0))[0]
    r0, r1, c0, c1 = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    t = Affine(gsw.STEP, 0, gsw.W + c0 * gsw.STEP, 0, -gsw.STEP, gsw.N - r0 * gsw.STEP)
    sub = np.ascontiguousarray(mask[r0:r1, c0:c1])
    polys = [shape(g) for g, v in rasterio.features.shapes(sub.astype(np.uint8), mask=sub, connectivity=4, transform=t) if v == 1]
    # simplify(0) removes only exactly collinear vertices on the axis-aligned pixel edges;
    # set_precision snaps the float grid corners to their exact 5-decimal values.
    polys = [shapely.set_precision(shapely.simplify(p, 0), CFG["precisionDeg"]) for p in polys]
    if not all(isinstance(p, Polygon) and p.is_valid and not p.is_empty for p in polys):
        raise ValueError("pixel polygon changed type or became invalid")
    mp = MultiPolygon([shapely.orient_polygons(p, exterior_cw=False) for p in polys])
    if not mp.is_valid:
        raise ValueError(f"invalid geometry {shapely.is_valid_reason(mp)}")
    burned = rasterio.features.rasterize([mp], out_shape=mask.shape, dtype=np.uint8,
                                         transform=Affine(gsw.STEP, 0, gsw.W, 0, -gsw.STEP, gsw.N)).astype(bool)
    if (burned != mask).any():
        raise ValueError(f"polygons do not burn back to the mask ({int((burned != mask).sum())} pixels differ)")
    return mp


def pixel_list(mask: np.ndarray) -> list:
    """Pixel centres (lon, lat), 6 decimals (exact on the 0.00025° grid)."""
    ys, xs = np.nonzero(mask)
    return [[round(gsw.W + (x + 0.5) * gsw.STEP, 6), round(gsw.N - (y + 0.5) * gsw.STEP, 6)] for y, x in zip(ys, xs)]


def write_fc(path: Path, features: list) -> dict:
    data = json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path.write_bytes(data)
    return {"bytes": len(data), "sha256": gsw.sha256(path)}


def monthly_evidence(year: int, bed: np.ndarray, cell: np.ndarray):
    files = {m: MONTHLY / f"{year}_{m:02d}-{gsw.TILE}.tif" for m in range(1, 13)}
    if not all(p.exists() for p in files.values()):
        return None
    bed_km2 = gsw.km2(bed, cell)
    months, tiles = [], []
    for m, p in files.items():
        with tifffile.TiffFile(p) as tif:
            page = tif.pages[0]
            tie = page.tags["ModelTiepointTag"].value
            if abs(tie[3] - 100.0) > 1e-9 or abs(tie[4] - 50.0) > 1e-9:
                raise ValueError(f"{p}: unexpected origin {tie}")
        # same tile layout as the yearly product, so the Aral windowed reader applies
        cls = gsw.aral_common.read_window({gsw.TILE: p}, gsw.WINDOW)
        obs = gsw.km2(bed & (cls > 0), cell)
        wat = gsw.km2(bed & (cls == 2), cell)
        months.append({"month": m, "observedKm2": round(obs, 2), "observedFraction": round(obs / bed_km2, 3), "waterKm2": round(wat, 2)})
        tiles.append({"file": p.name, "url": f"{MONTHLY_BASE}/{year}/{year}_{m:02d}/{p.name if year < 2021 else gsw.TILE + '.tif'}", "bytes": p.stat().st_size, "sha256": gsw.sha256(p)})
    dry = CFG["dryEvidence"]
    well = [x["month"] for x in months if x["observedFraction"] >= dry["minObservedFraction"]]
    return {"months": months, "monthsHalfObserved": len(well), "monthsObserved": well,
            "openWaterSeasonMonthsObserved": [m for m in well if m in dry["months"]],
            "monthsWithWater": [x["month"] for x in months if x["waterKm2"] >= CFG["waterFloorKm2"]], "tiles": tiles}


def publish() -> None:
    """Copy the staged pack over the published one: changed files only, each via a
    temporary sibling and os.replace, then drop published stage files that the build
    no longer produces (stages removed from stages.json must not linger)."""
    staged = sorted(p.relative_to(OUT) for p in OUT.rglob("*") if p.is_file())
    changed = []
    for rel in staged:
        src, dst = OUT / rel, gsw.PACK / rel
        if dst.exists() and dst.read_bytes() == src.read_bytes():
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(dst.name + ".tmp")
        shutil.copyfile(src, tmp)
        os.replace(tmp, dst)
        changed.append(str(rel).replace("\\", "/"))
    keep = {gsw.PACK / rel for rel in staged}
    removed = [p for p in (gsw.PACK / "stages").glob("*.geojson") if p not in keep]
    for p in removed:
        p.unlink()
    print("published:", changed or "no change", "removed:", [p.name for p in removed] or "none")


def main() -> None:
    gsw.WORK.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / "stages").mkdir(parents=True)
    extent = gsw.read_extent()
    rows, cols = extent.shape
    cell = gsw.cells(rows)
    bed = bed_mask(extent)
    bed_km2 = gsw.km2(bed, cell)
    bed_geom = to_multipolygon(bed)
    bed_file = write_fc(OUT / "stages" / "bed.geojson", [{"type": "Feature", "properties": {
        "layer": "bed", "nameEn": CFG["bed"]["nameEn"], "nameZh": CFG["bed"]["nameZh"], "rule": CFG["bed"]["rule"],
        "source": SOURCE, "pixelAreaKm2": round(bed_km2, 2), "polygonAreaKm2": round(gsw.spherical_km2(bed_geom), 2)},
        "geometry": mapping(bed_geom)}])
    window_water_ever = gsw.km2(extent, cell)
    diag = {"window": gsw.WINDOW, "bedKm2": round(bed_km2, 3), "extentInWindowKm2": round(window_water_ever, 2), "stages": [], "survey": []}
    # Full-year survey of the bed (every downloaded year), so the stage choice is reproducible.
    for p in sorted(gsw.RAW.glob(f"yearlyClassification*{gsw.TILE}.tif")):
        year = int(p.name[20:24])
        cls = gsw.read_year(year)
        row = {"year": year}
        for k, name in ((3, "permanent"), (2, "seasonal"), (1, "notWater"), (0, "noData")):
            row[name + "Km2"] = round(gsw.km2(bed & (cls == k), cell), 2)
        row["observedFraction"] = round(1 - row["noDataKm2"] / bed_km2, 3)
        diag["survey"].append(row)
    stages_out, sources = [], {}
    for st in CFG["stages"]:
        year = st["year"]
        p = gsw.RAW / gsw.tile_name(year, gsw.TILE)
        sources[str(year)] = [{"file": p.name, "url": gsw.tile_url(year, gsw.TILE), "bytes": p.stat().st_size, "sha256": gsw.sha256(p)}]
        cls = gsw.read_year(year)
        perm = (cls == CFG["waterClass"]) & bed
        seasonal = (cls == 2) & bed
        nodata = (cls == 0) & bed
        notwater = (cls == 1) & bed
        a = lambda m: round(gsw.km2(m, cell), 2)
        exact = lambda m: gsw.km2(m, cell)
        floor = CFG["waterFloorKm2"]
        rec = {"permanentKm2": a(perm), "seasonalKm2": a(seasonal), "noDataKm2": a(nodata), "notWaterKm2": a(notwater),
               "pixels": {"permanent": int(perm.sum()), "seasonal": int(seasonal.sum()), "noData": int(nodata.sum()), "notWater": int(notwater.sum())},
               "observedFraction": round(1 - exact(nodata) / bed_km2, 3),
               "permanentOutsideBedKm2": a((cls == 3) & ~bed), "seasonalOutsideBedKm2": a((cls == 2) & ~bed)}
        rec["monthly"] = monthly_evidence(year, bed, cell)
        dry = CFG["dryEvidence"]
        if exact(perm) >= floor:
            state = "permanent-water"
        elif exact(seasonal) >= floor:  # same floor as the dry test
            state = "seasonal-only"
        elif (rec["observedFraction"] >= CFG["dryObservedFraction"] and rec["monthly"]
              and not rec["monthly"]["monthsWithWater"] and len(rec["monthly"]["openWaterSeasonMonthsObserved"]) >= dry["minMonths"]):
            state = "no-water-observed"
        else:
            state = "insufficient"
        rec["state"] = state
        # Every pixel of every class is drawn, except water below the detection floor in a
        # stage whose state says that class is absent: those go to the belowThreshold layer.
        shipped = perm if state == "permanent-water" else np.zeros_like(perm)
        seasonal_drawn = seasonal if state in ("permanent-water", "seasonal-only") else np.zeros_like(seasonal)
        nodata_drawn = nodata
        below = {}
        for name, m, drawn_m in (("permanent", perm, shipped), ("seasonal", seasonal, seasonal_drawn)):
            rest = m & ~drawn_m
            if rest.any():
                lab, n = ndimage.label(rest, structure=EIGHT)
                below[name] = {"pixels": int(rest.sum()), "km2": round(exact(rest), 4), "components8": int(n),
                               "largestComponentPixels": int(np.bincount(lab[lab > 0]).max()), "pixelCentres": pixel_list(rest)}
        rec["belowThresholdWater"] = below
        rec["shippedPixelKm2"] = a(shipped)
        mp = to_multipolygon(shipped)
        features = []
        if mp is not None:
            features.append({"type": "Feature", "properties": {
                "stage": st["id"], "year": year, "layer": "permanent", "nameEn": CFG["bed"]["nameEn"], "nameZh": CFG["bed"]["nameZh"],
                "waterRule": CFG["waterRule"], "source": SOURCE, "permanentKm2": rec["permanentKm2"],
                "pixels": int(shipped.sum()), "pixelAreaKm2": rec["shippedPixelKm2"], "polygonAreaKm2": round(gsw.spherical_km2(mp), 2)},
                "geometry": mapping(mp)})
        rec["main"] = write_fc(OUT / "stages" / f"{st['id']}.geojson", features)
        context = []
        for layer, m, en, zh in (("seasonal", seasonal_drawn, "Seasonal water (GSW class 2: water in only part of the valid observations)", "季节性水体（GSW 第 2 类：仅部分有效观测为水）"),
                                 ("noData", nodata_drawn, "No valid observation all year (GSW class 0 inside the maximum extent): unknown, neither water nor dry", "全年无有效观测（最大范围内 GSW 第 0 类）：未知，既非水体也非干涸")):
            g = to_multipolygon(m)
            if g is None:
                continue
            context.append({"type": "Feature", "properties": {"stage": st["id"], "year": year, "layer": layer, "nameEn": en, "nameZh": zh,
                                                              "source": SOURCE, "pixels": int(m.sum()), "pixelAreaKm2": round(exact(m), 3), "polygonAreaKm2": round(gsw.spherical_km2(g), 3)},
                            "geometry": mapping(g)})
        # Sub-threshold water, drawn on its own so it can be shown apart from the seasonal
        # and permanent layers: one feature per class, exact pixel edges, nothing merged.
        for name, m, drawn_m in (("permanent", perm, shipped), ("seasonal", seasonal, seasonal_drawn)):
            if name not in below:
                continue
            rest = m & ~drawn_m
            g = to_multipolygon(rest)
            en, zh = BELOW_NAMES[name]
            context.append({"type": "Feature", "properties": {
                "stage": st["id"], "year": year, "layer": "belowThreshold", "waterClass": name, "gswClass": 3 if name == "permanent" else 2,
                "nameEn": en, "nameZh": zh, "source": SOURCE, "pixels": below[name]["pixels"], "components8": below[name]["components8"],
                "largestComponentPixels": below[name]["largestComponentPixels"], "detectionFloorKm2": floor,
                "pixelAreaKm2": round(exact(rest), 4), "polygonAreaKm2": round(gsw.spherical_km2(g), 4), "indexKey": f"belowThresholdWater.{name}"},
                "geometry": mapping(g)})
        rec["context"] = write_fc(OUT / "stages" / f"{st['id']}.context.geojson", context)
        rec["features"] = features
        diag["stages"].append({"id": st["id"], "year": year, **{k: v for k, v in rec.items() if k != "features"}})
        print(year, state, json.dumps({k: rec[k] for k in ("permanentKm2", "shippedPixelKm2", "seasonalKm2", "noDataKm2", "notWaterKm2", "observedFraction", "pixels")}),
              {k: v["pixels"] for k, v in below.items()}, rec["main"]["bytes"], rec["context"]["bytes"],
              "monthly" if rec["monthly"] else "", (rec["monthly"] or {}).get("monthsHalfObserved"), (rec["monthly"] or {}).get("monthsWithWater"))
        k = 1
        ys, xs = np.nonzero(bed)
        sl = (slice(ys.min() - 20, ys.max() + 20), slice(xs.min() - 20, xs.max() + 20))
        ql = np.full((rows, cols, 3), 240, np.uint8)
        ql[bed] = (200, 170, 110)
        ql[seasonal_drawn] = (130, 200, 250)
        ql[nodata_drawn] = (255, 0, 255)
        ql[shipped] = (10, 60, 160)
        for name, colour in (("permanent", (230, 30, 30)), ("seasonal", (255, 140, 0))):
            for lon, lat in below.get(name, {}).get("pixelCentres", []):
                ql[gsw.pixel(lon, lat)] = colour
        Image.fromarray(ql[sl][::k, ::k]).save(gsw.WORK / f"quicklook-{year}.png")
        stages_out.append((st, rec))
    gsw.dump_json(gsw.WORK / "build.json", {"diag": diag, "sources": sources})
    write_index(stages_out, sources, diag, bed_file, bed_geom)
    publish()


def fmt(x: float) -> str:
    return f"{x:,.1f}"


def write_index(stages_out, sources, diag, bed_file, bed_geom) -> None:
    lit = CFG["literature"]["areasKm2"]
    bed_km2 = diag["bedKm2"]
    stages = []
    for st, rec in stages_out:
        y = st["year"]
        drawn = rec["shippedPixelKm2"]
        bt = rec["belowThresholdWater"]
        bt_px = sum(v["pixels"] for v in bt.values())
        bt_km2 = sum(v["km2"] for v in bt.values())
        bt_en = (f" {bt_px} scattered water pixels ({bt_km2:.3f} km²: " + ", ".join(f"{v['pixels']} class {3 if k == 'permanent' else 2}" for k, v in bt.items())
                 + f") lie below the {CFG['waterFloorKm2']} km² detection floor; they are listed separately: drawn in the context layer 'belowThreshold' (one feature per class) and each pixel centre given in belowThresholdWater.") if bt_px else ""
        bt_zh = (f"另有 {bt_px} 个零散水像元（{bt_km2:.3f} km²：" + "，".join(f"第 {3 if k == 'permanent' else 2} 类 {v['pixels']} 个" for k, v in bt.items())
                 + f"）低于 {CFG['waterFloorKm2']} km² 检出阈值，另列：在背景图层 belowThreshold 中按类各绘一个要素，像元中心逐个列于 belowThresholdWater。") if bt_px else ""
        en = {"permanent-water": f"Permanent water drawn: {fmt(drawn)} km², every GSW class 3 pixel on the bed along exact pixel edges (nothing dropped, filled or simplified).",
              "seasonal-only": "No permanent water: nothing drawn in the main layer. All water on the bed this year is seasonal (context layer).",
              "no-water-observed": f"No lake surface reaching the detection floor in the observed months (class 2 and 3 each < {CFG['waterFloorKm2']} km²): no permanent or seasonal water drawn.{bt_en} {fmt(rec['notWaterKm2'])} km² of the bed was observed and never water; {fmt(rec['noDataKm2'])} km² had no valid observation and is drawn as no data: unknown, not dry.",
              "insufficient": "Too little of the bed was observed to say whether it held water; nothing drawn and no dryness asserted."}[rec["state"]]
        zh = {"permanent-water": f"绘出永久水体 {fmt(drawn)} km²，即湖床内全部 GSW 第 3 类像元，沿像元边界精确绘制（不删碎斑、不填空隙、不简化）。",
              "seasonal-only": "无永久水体：主图层为空。当年湖床上的水均为季节性水体（见背景图层）。",
              "no-water-observed": f"有观测的月份未见达到检出阈值的湖面（第 2、3 类各 < {CFG['waterFloorKm2']} km²）：不绘永久或季节性水体。{bt_zh}湖床 {fmt(rec['notWaterKm2'])} km² 有观测且从未为水；{fmt(rec['noDataKm2'])} km² 无有效观测，绘为缺测：属未知而非干涸。",
              "insufficient": "湖床观测不足，无法判断有无水体；不绘水体，也不断言干涸。"}[rec["state"]]
        if rec["state"] != "no-water-observed":
            en += bt_en
            zh += bt_zh
        en = (f"No water level (none measured or modelled). {en} Seasonal water {fmt(rec['seasonalKm2'])} km², observed not-water {fmt(rec['notWaterKm2'])} km², "
              f"no valid observation {fmt(rec['noDataKm2'])} km² of the {fmt(bed_km2)} km² bed ({round(rec['observedFraction'] * 100)}% observed).")
        zh = (f"无水位（未测量、未模拟）。{zh}湖床 {fmt(bed_km2)} km² 中，季节性水体 {fmt(rec['seasonalKm2'])} km²，有观测非水 {fmt(rec['notWaterKm2'])} km²，"
              f"无有效观测 {fmt(rec['noDataKm2'])} km²（观测覆盖 {round(rec['observedFraction'] * 100)}%）。")
        mon = rec["monthly"]
        if mon:
            wm = mon["monthsWithWater"]
            ob = mon["monthsObserved"]
            en += (f" GSW Monthly History {y}: months observing at least half the bed: {', '.join(map(str, ob)) or 'none'}"
                   f" ({len(mon['openWaterSeasonMonthsObserved'])} of them April–October); months with water on the bed: {', '.join(map(str, wm)) or 'none'}.")
            zh += (f" GSW 月度历史 {y}：观测到一半以上湖床的月份：{'、'.join(map(str, ob)) or '无'}"
                   f"（其中 4–10 月 {len(mon['openWaterSeasonMonthsObserved'])} 个）；湖床有水的月份：{'、'.join(map(str, wm)) or '无'}。")
        if str(y) in lit:
            both = rec["permanentKm2"] + rec["seasonalKm2"]
            en += f" Cross-check: Ma et al. 2024 give {lit[str(y)]} km² for {y} (NDWI lake extent); GSW permanent + seasonal on the bed is {fmt(both)} km²."
            zh += f" 对照：Ma 等 2024 给出 {y} 年 {lit[str(y)]} km²（NDWI 湖泊范围）；本湖床 GSW 永久＋季节性为 {fmt(both)} km²。"
        stage = {
            "id": st["id"], "labelZh": st["labelZh"], "labelEn": st["labelEn"], "ageMa": None, "dateLabel": str(y),
            "ageNote": st["ageNote"], "levelNote": en, "levelNoteZh": zh, "levelM": None,
            "state": rec["state"], "empty": not rec["features"],
            "file": f"stages/{st['id']}.geojson", "sha256": rec["main"]["sha256"],
            "contextFile": f"stages/{st['id']}.context.geojson", "contextSha256": rec["context"]["sha256"],
            "areaKm2": round(drawn, 1), "permanentClassKm2": round(rec["permanentKm2"], 1), "filledHolesKm2": 0,
            "seasonalWaterKm2": round(rec["seasonalKm2"], 1) if rec["state"] in ("permanent-water", "seasonal-only") else 0, "noDataKm2": rec["noDataKm2"],
            "observedNotWaterKm2": round(rec["notWaterKm2"], 1), "observedFraction": rec["observedFraction"], "pixels": rec["pixels"],
            "sources": [s["url"] for s in sources[str(y)]],
        }
        if rec["belowThresholdWater"]:
            stage["belowThresholdWater"] = rec["belowThresholdWater"]
        # the UI keys legend rows and layer checks on these numbers being truthy
        layers = {f["properties"]["layer"] for f in json.loads((OUT / stage["contextFile"]).read_text(encoding="utf-8"))["features"]}
        if bool(stage["seasonalWaterKm2"]) != ("seasonal" in layers) or bool(stage["noDataKm2"]) != ("noData" in layers) or stage["empty"] != (stage["areaKm2"] == 0):
            raise ValueError(f"{st['id']}: index numbers disagree with the layers drawn")
        if mon:
            stage["monthlyObservation"] = {"monthsObserved": mon["monthsObserved"], "openWaterSeasonMonthsObserved": mon["openWaterSeasonMonthsObserved"], "monthsWithWater": mon["monthsWithWater"],
                                           "observedFractionByMonth": [x["observedFraction"] for x in mon["months"]],
                                           "waterKm2ByMonth": [x["waterKm2"] for x in mon["months"]]}
        stages.append(stage)
    default = CFG["defaultStage"]
    dflt = next(rec for st, rec in stages_out if st["id"] == default)
    pt = shape(dflt["features"][0]["geometry"]).representative_point()
    b = bed_geom.bounds
    monthly_tiles = {str(d["year"]): d["monthly"]["tiles"] for d in diag["stages"] if d["monthly"]}
    index = {
        "id": CFG["id"], "version": 1, "nameEn": CFG["nameEn"], "nameZh": CFG["nameZh"],
        "planet": {"id": "earth", "radiusM": 6371008.8, "coordinates": "body-fixed-east-north-degrees",
                   "frame": "WGS 84 geographic (EPSG:4326) as distributed by JRC; Landsat geolocation, no shift applied"},
        "kind": "satellite-observation",
        "defaultStage": default,
        "timeline": [s["id"] for s in stages],
        "bbox": [round(b[0], 4), round(b[1], 4), round(b[2], 4), round(b[3], 4)],
        "focus": {"longitude": round(pt.x, 3), "latitude": round(pt.y, 3), "note": "an interior point of the permanent lake in the default stage"},
        "bed": {"file": "stages/bed.geojson", "sha256": bed_file["sha256"], "areaKm2": round(bed_km2, 1), "seed": CFG["bed"]["seed"], "rule": CFG["bed"]["rule"]},
        "stateLegend": {
            "permanent-water": "main layer has GSW class 3 water",
            "seasonal-only": "main layer EMPTY; water existed for part of the year (context layer 'seasonal')",
            "no-water-observed": "main layer EMPTY; no water reaching the detection floor in any valid observation of the year (sub-threshold pixels in the context layer 'belowThreshold'), backed by the monthly history (method.dryEvidence); the unobserved rest of the bed is in the context layer 'noData'",
            "insufficient": "main layer EMPTY and dryness NOT asserted (no water class, but too little observed or no monthly evidence)",
        },
        "emptyStages": [s["id"] for s in stages if s["empty"]],
        "stages": stages,
        "sourceUrl": "https://global-surface-water.appspot.com/download",
        "credit": "Source: EC JRC/Google. Pekel, J.-F., Cottam, A., Gorelick, N. & Belward, A. S. High-resolution mapping of global surface water and its long-term changes. Nature 540, 418–422 (2016), doi:10.1038/nature20584. Global Surface Water Yearly Water Classification History and Monthly Water History v1.4 (VER5-0), © European Union 1995–2021, CC BY 4.0. Changes: restricted to the East Juyan bed (a GSW maximum-extent component), classes split into permanent / seasonal / no-data layers and vectorised along exact pixel edges by Orbcraft; isolated water pixels below the detection floor in stages without that water class are kept out of those layers and listed separately (belowThreshold layer and pixel centres).",
        "license": {"geometry": "CC-BY-4.0", "geometryNote": "Derived from JRC GSW (CC BY 4.0, copyright.txt of the JRC FTP); attribution 'Source: EC JRC/Google' and the Pekel et al. 2016 citation must travel with the polygons. Literature areas (Ma et al. 2024, CC BY 4.0) are quoted only as numbers for cross-checking; no third-party geometry is included."},
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "thirdPartyTerms": [
            {"name": "JRC Global Surface Water v1.4", "terms": "CC BY 4.0; credit 'Source: EC JRC/Google' plus Pekel et al. 2016, and indicate changes", "url": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/copyright.txt"},
            {"name": "Ma et al. 2024, Sustainability 16(1):211", "terms": "CC BY 4.0; cited, numbers only", "url": CFG["literature"]["url"]},
        ],
        "dataset": {
            "name": "JRC Global Surface Water, Yearly Water Classification History, v1.4 (VER5-0, 1984–2021)",
            "landingPage": "https://global-surface-water.appspot.com/download",
            "ftp": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/VER5-0/",
            "copyright": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/copyright.txt",
            "copyrightSha256": gsw.sha256(gsw.LOCAL / "raw" / "copyright.txt") if (gsw.LOCAL / "raw" / "copyright.txt").exists() else None,
            "copyrightText": "(c) European Union, 1995-2021. Any copyright and/or sui generis right on the dataset is licensed under the Creative Commons Attribution 4.0 International (CC BY 4.0) licence. Reuse is allowed provided appropriate credit is given and any changes are indicated.",
            "retrieved": "2026-12-18",
            "classes": {"0": "no data", "1": "not water", "2": "seasonal water", "3": "permanent water"},
            "grid": "0.00025° (≈ 28 m N–S, ≈ 21 m E–W at 42.3° N) EPSG:4326 GeoTIFF tile, origin 100° E, 50° N",
            "maximumExtent": {"file": gsw.EXTENT_URL, "sha256": gsw.sha256(gsw.EXTENT_FILE),
                              "use": "defines the bed (component containing the seed) and tells missing observations (class 0 inside) from never-water land"},
            "tiles": sources,
            "monthlyHistory": {"ftp": MONTHLY_BASE + "/", "classes": {"0": "no data", "1": "not water", "2": "water"},
                               "use": "evidence only (valid-observation months on the bed); never drawn", "tiles": monthly_tiles},
        },
        "method": {
            "waterRule": CFG["waterRule"],
            "bed": CFG["bed"]["rule"],
            "layers": "Main file: permanent water (class 3) only, compatible with the other paleo packs; EMPTY when the stage has no permanent water. contextFile: seasonal water (class 2), no data (class 0) and, where present, belowThreshold (one feature per water class, properties.waterClass 'permanent' | 'seasonal') on the bed. bed.geojson: the bed. Every layer is the exact set of its source pixels, so the layers never overlap and together restore every class 0, 2 and 3 pixel on the bed; bed area in none of them is class 1 (observed, never water).",
            "belowThresholdWater": f"A stage is permanent-water only with >= {CFG['waterFloorKm2']} km² of class 3 on the bed, and dry (no-water-observed) only with < {CFG['waterFloorKm2']} km² of class 2 and of class 3. Water pixels of a class that the stage state says is absent (all isolated specks) stay out of the main and seasonal layers, so an empty stage stays empty; they are drawn separately along exact pixel edges in the context layer 'belowThreshold' (one MultiPolygon per class), each one is also listed with its pixel centre, and they are never counted as dry.",
            "states": "permanent-water / seasonal-only / no-water-observed / insufficient, decided from the GSW classes on the bed only.",
            "dryEvidence": CFG["dryEvidence"],
            "vectorisation": f"rasterio.features.shapes on the exact pixel mask with 4-connectivity (pixels touching only at a corner become separate parts, so every ring is simple and valid without repair); only exactly collinear vertices are removed; no simplification, no speck removal, no gap filling. Pixel corners lie on the 0.00025° grid, so {CFG['precisionDeg']}° (5 decimals) stores them exactly; build.py burns each layer back and refuses to write it unless it reproduces its source pixels exactly. Exteriors counter-clockwise, holes clockwise (RFC 7946). Same GeoTIFF reader as the Aral pack (imported from tools/paleo/aral).",
            "areas": "Pixel areas on the sphere R = 6 371 008.8 m (exact per-row cell area); polygonAreaKm2 is the polygon area on the same sphere and equals the pixel area to rounding.",
            "season": "Each stage is a calendar-year aggregate, not one acquisition: 'permanent' means water in every valid observation of that year, so it is the year's minimum persistent extent. Landsat 5 only before 1999; Landsat 7 SLC-off stripes after 2003 reduce observation counts.",
            "survey": diag["survey"],
        },
        "limitations": [
            "Yearly aggregates, not single dates. The lake is fed by managed Heihe releases and its margins flood and dry within a year; those margins are seasonal water (context layer), not permanent.",
            "Class 0 on the bed means no valid observation, not dry land. Every class 0 pixel on the bed is drawn in the noData layer (including specks of a few pixels), never as water and never counted as dry. A stage is called dry only with monthly evidence (method.dryEvidence). Even then 'dry' means dry in the months that were observed: in the 1990s Landsat 5 saw the bed in only a few months a year (monthlyObservation per stage), so a short wet spell in an unobserved month cannot be ruled out.",
            "1984–1989 are not shown: GSW has no valid observation on the bed in 1984–1986 and 1989, and in 1987–1988 about half of the bed, including the centre, is unobserved. The 1970s–1980s lake, and West Juyan (Gashun Nuur, dry since about 1961), predate usable Landsat coverage and are not drawn.",
            "The GSW Monthly History never observes the bed in November, December or January in any stage year (winter), and February only in some years, so every 'permanent' class means water in the observed February/March–October months.",
            "Landsat 5 rarely imaged the bed in the 1990s: the GSW Monthly History observes it in only August–September 1990, August–September 1992 and September 1998 (monthlyObservation per stage). 'Permanent' in 1990 and 1998 therefore means water in those few months, not a measured year-round lake; 1998 also has an unobserved band across the lake, so its area is a lower bound. 1997 has no valid observation on the bed and is not shown.",
            "2002 shows regular diagonal stripes inside the July–October lake that GSW never classes as water although they are observed; they look like a source-scene artefact and are left as published, so the 2002 seasonal area is a lower bound.",
            "About 6 km² on the outer rim of the bed is class 0 in every year 1990–2014 (0.5 km² from 2015). These pixels became water only in the 2015–2021 high stands that set the maximum extent; they are reported as no data, not as dry.",
            "The bed is the GSW maximum-extent component containing a seed: it includes the last few hundred metres of the Donghe inlet and excludes reed marsh never classed as water. It is not a surveyed lake boundary.",
            "Landsat 30 m pixels; very shallow, turbid or saline water and wet salt crust are the hardest cases for the classifier (Pekel et al. 2016, validation). No Juyan-specific accuracy assessment was made here.",
            "No water level is given: no gauge or altimetry series was used, and none is modelled.",
            "Literature areas (Ma et al. 2024) are NDWI annual lake extents with their own boundary; they are a cross-check, not ground truth.",
        ],
        "references": [
            {"cite": "Pekel, Cottam, Gorelick & Belward 2016, Nature 540:418–422", "doi": "10.1038/nature20584", "used": "Dataset description and class definitions; geometry source."},
            {"cite": CFG["literature"]["cite"], "doi": CFG["literature"]["doi"], "url": CFG["literature"]["url"],
             "used": "Areas for 1990, 1991, 2002, 2019–2021 and the listed dry years, cross-check only. " + CFG["literature"]["method"] + " " + CFG["literature"]["dryYearsNote"]},
        ],
        "candidatesNotUsed": [
            {"name": "Lop Nur (罗布泊)", "why": "Dry since about 1972, before Landsat-era water classification; within GSW 1984–2021 the only persistent water in the basin is the Luobupo potash evaporation ponds, which are industrial brine, not the lake. Earlier extents exist only on scanned survey maps and expedition sketches whose licences and georeferencing would have to be authored by hand."},
            {"name": "West Juyan Lake (Gashun Nuur, 嘎顺淖尔)", "why": "Dried about 1961; no observed water in the GSW period, so no stage could be drawn from evidence."},
            {"name": "Ma et al. 2024 lake polygons", "why": "Not published as data; only their areas are used, as numbers."},
            {"name": "GSW 2022–2024 (Landsat Collection 2)", "why": "Different processing chain from the 1984–2021 v1.4 series; not mixed into one timeline."},
        ],
        "uiNotes": [
            "Stages listed in emptyStages have an EMPTY FeatureCollection as their main file. Readers that reject empty collections (src/paleo/shorelines.ts readShoreline currently throws 'No shoreline features') must treat it as 'no permanent water' and use state to tell dry (no-water-observed) from seasonal-only.",
            "contextFile and bed.geojson are optional overlays with layer = 'seasonal' | 'noData' | 'belowThreshold' | 'bed'; they are not water to be filled like the main layer.",
            "layer 'belowThreshold' (context file, y1992 only) holds the sub-threshold water pixels, one MultiPolygon per class with properties.waterClass 'permanent' | 'seasonal' and pixels; show it apart from the seasonal layer and never merge it into the main layer or the stage state.",
        ],
        "verification": "verification.json",
        "tools": ["tools/paleo/juye/fetch.sh", "tools/paleo/juye/gsw.py", "tools/paleo/juye/build.py", "tools/paleo/juye/verify.py"],
    }
    for st, rec in stages_out:
        bt = rec["belowThresholdWater"]
        if bt:
            parts = "; ".join(f"{v['pixels']} class {3 if k == 'permanent' else 2} pixels ({v['km2']:.3f} km²) in {v['components8']} 8-connected specks, the largest {v['largestComponentPixels']} pixels" for k, v in bt.items())
            index["limitations"].insert(2, f"Isolated sub-threshold water in {st['id']}: {parts}. That is below the {CFG['waterFloorKm2']} km² floor used for the stage state, so they stay out of the main and seasonal layers (the {st['id']} main layer stays empty) and are listed separately: drawn in the context layer 'belowThreshold' (one feature per class) and each pixel centre given in belowThresholdWater. They are not counted as observed dry bed (observedNotWaterKm2 is class 1 only).")
    gsw.dump_json(OUT / "index.json", index)


if __name__ == "__main__":
    main()
