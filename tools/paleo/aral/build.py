"""Aral Sea, observed water 1989-2021, from JRC Global Surface Water (CC BY 4.0).

Each stage is the GSW v1.4 (VER5-0) Yearly Water Classification of one calendar
year: pixels of class 3 "permanent water" (water in every valid Landsat
observation that year) inside an authored analysis mask that only separates the
sea bed from the river deltas (stages.json "clip"). Connected components smaller
than minComponentKm2 are dropped. The mask is vectorised along exact pixel
edges (rasterio.features.shapes), simplified by simplifyDeg (under one pixel)
for display, snapped to precisionDeg and wound per RFC 7946. Nothing is drawn
by hand, dyed by appearance or inferred from elevation.

Seasonal water (class 2) and missing observations (class 0 inside the GSW
1984-2021 maximum water extent) are NOT shipped as geometry; their areas per
basin are written to the index and to .local work files so a dry-looking basin
can be told apart from an unobserved one.

    rtk proxy .local/paleo/aral/venv/Scripts/python -I tools/paleo/aral/build.py

Inputs (see fetch.sh): .local/paleo/aral/raw/jrc/yearlyClassification<YEAR>-<tile>.tif
and .local/paleo/aral/raw/extent/extent_{50,60}E_50Nv1_4_2021.tif.
Outputs: public/packs/paleo/aral/{index.json,stages/*.geojson},
.local/paleo/aral/work/build.json (diagnostics).
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import rasterio.features
import shapely
from affine import Affine
from PIL import Image, ImageDraw
from scipy import ndimage
from shapely.geometry import MultiPolygon, Polygon, mapping, shape

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (GCS_BASE, HERE, PACK, RAW, STEP, TILE_ORIGIN, WINDOW, WORK, LOCAL,  # noqa: E402
                    dump_json, load_json, read_window, row_cell_area_km2, sha256, tile_name, tile_url)

CFG = load_json(HERE / "stages.json")
W, S, E, N = WINDOW
EIGHT = np.ones((3, 3), bool)
EXTENT = {"0000120000-0000920000": LOCAL / "raw" / "extent" / "extent_50E_50Nv1_4_2021.tif",
          "0000120000-0000960000": LOCAL / "raw" / "extent" / "extent_60E_50Nv1_4_2021.tif"}
EXTENT_URL = "https://storage.googleapis.com/global-surface-water/downloads2021/extent/"


def pixel(lon: float, lat: float) -> tuple[int, int]:
    return int((N - lat) / STEP), int((lon - W) / STEP)


def clip_mask(shape_rc) -> np.ndarray:
    img = Image.new("1", (shape_rc[1], shape_rc[0]), 0)
    ring = [((lon - W) / STEP, (N - lat) / STEP) for lon, lat in CFG["clip"]]
    ImageDraw.Draw(img).polygon(ring, fill=1)
    return np.array(img, bool)


def km2(mask: np.ndarray, cell: np.ndarray) -> float:
    return float(mask.sum(axis=1) @ cell)


def vectorise(mask: np.ndarray, transform: Affine):
    polys = [shape(g) for g, v in rasterio.features.shapes(mask.astype(np.uint8), mask=mask, connectivity=8, transform=transform) if v == 1]
    return polys


def spherical_km2(geom) -> float:
    """Area on the sphere R (km^2) of lon/lat polygons: exact for rhumb-free small edges via the
    trapezoid formula sum (lon2-lon1)(sin lat1 + sin lat2)/2 * R^2."""
    from common import R

    def ring(c):
        c = np.asarray(c)
        lon, lat = np.radians(c[:, 0]), np.radians(c[:, 1])
        return abs(float(np.sum((lon[1:] - lon[:-1]) * (np.sin(lat[1:]) + np.sin(lat[:-1])) / 2)))
    polys = geom.geoms if hasattr(geom, "geoms") else [geom]
    total = 0.0
    for p in polys:
        total += ring(p.exterior.coords) - sum(ring(h.coords) for h in p.interiors)
    return total * R * R / 1e6


def main() -> None:
    WORK.mkdir(parents=True, exist_ok=True)
    (PACK / "stages").mkdir(parents=True, exist_ok=True)
    extent = read_window(EXTENT) == 1
    rows, cols = extent.shape
    cell = row_cell_area_km2(rows, N, STEP)
    clip = clip_mask(extent.shape)
    transform = Affine(STEP, 0, W, 0, -STEP, N)
    seeds = {k: pixel(*v["lonLat"]) for k, v in CFG["seeds"].items()}
    min_px_km2 = CFG["minComponentKm2"]
    names = CFG["seeds"]
    diag = {"window": WINDOW, "extentKm2InClip": km2(extent & clip, cell), "stages": []}
    stages_out, sources = [], {}
    only = {int(a) for a in sys.argv[1:]}  # optional: trial run on some years, no index written
    for st in CFG["stages"]:
        year = st["year"]
        if only and year not in only:
            continue
        paths = {t: RAW / tile_name(year, t) for t in TILE_ORIGIN}
        cls = read_window(paths)
        sources[str(year)] = [{"file": tile_name(year, t), "url": tile_url(year, t), "bytes": p.stat().st_size, "sha256": sha256(p)} for t, p in paths.items()]
        water_all = cls == CFG["waterClass"]
        water = water_all & clip
        lab, n = ndimage.label(water, structure=EIGHT)
        ys = np.nonzero(lab)[0]
        comp_km2 = np.bincount(lab[lab > 0], weights=cell[ys], minlength=n + 1)
        keep = comp_km2 >= CFG["minComponentKm2"]
        keep[0] = False
        kept = keep[lab]
        dropped_small = float(comp_km2[1:][~keep[1:]].sum())
        del lab, ys
        # Minimum mapping unit for holes: enclosed non-water patches (4-connected, the dual of
        # 8-connected water) smaller than holeFillKm2 become water. Reported, never silent.
        bg, nb = ndimage.label(~kept)
        ys = np.nonzero(bg)[0]
        bg_km2 = np.bincount(bg[bg > 0], weights=cell[ys], minlength=nb + 1)
        border = np.unique(np.concatenate([bg[0], bg[-1], bg[:, 0], bg[:, -1]]))
        small_hole = bg_km2 < CFG["holeFillKm2"]
        small_hole[border] = False
        small_hole[0] = False
        filled = small_hole[bg]
        del bg, ys
        shipped = kept | filled
        seasonal = (cls == 2) & clip
        nodata = (cls == 0) & extent & clip
        filled_stats = {"km2": round(km2(filled, cell), 1), "seasonalKm2": round(km2(filled & (cls == 2), cell), 1),
                        "notWaterKm2": round(km2(filled & (cls == 1), cell), 1), "noDataKm2": round(km2(filled & (cls == 0), cell), 2),
                        "outsideMaskKm2": round(km2(filled & ~clip, cell), 2), "holesFilled": int(small_hole.sum())}
        lab, n = ndimage.label(shipped, structure=EIGHT)
        comp_seeds: dict[int, list[str]] = {}
        for k, (r, c) in seeds.items():
            if shipped[r, c]:
                comp_seeds.setdefault(int(lab[r, c]), []).append(k)
        groups: dict[str, list[int]] = {}
        for comp in range(1, n + 1):
            key = "+".join(comp_seeds.get(comp, [])) or "other"
            groups.setdefault(key, []).append(comp)
        objects = ndimage.find_objects(lab)
        features, basins = [], {}
        order = ["small", "west", "east", "tshchebas", "central"]
        def sort_key(key):
            first = key.split("+")[0]
            return order.index(first) if first in order else 99
        for key in sorted(groups, key=sort_key):
            polys, raw_km2, kept_km2 = [], 0.0, 0.0
            for comp in groups[key]:
                sl = objects[comp - 1]
                sub = lab[sl] == comp
                r0, c0 = sl[0].start, sl[1].start
                raw_km2 += float(sub.sum(axis=1) @ cell[sl[0]])
                kept_km2 += float((sub & kept[sl]).sum(axis=1) @ cell[sl[0]])
                t = Affine(STEP, 0, W + c0 * STEP, 0, -STEP, N - r0 * STEP)
                polys += vectorise(sub, t)
            geom = MultiPolygon(polys) if len(polys) > 1 else polys[0]
            simp = shapely.simplify(geom, CFG["simplifyDeg"], preserve_topology=True)
            simp = shapely.set_precision(simp, CFG["precisionDeg"])
            if not simp.is_valid:
                simp = shapely.make_valid(simp)
            parts = [g for g in getattr(simp, "geoms", [simp]) if isinstance(g, Polygon) and not g.is_empty]
            mp = MultiPolygon([shapely.orient_polygons(p, exterior_cw=False) for p in parts])
            if not mp.is_valid:
                raise ValueError(f"{year} {key}: invalid geometry {shapely.is_valid_reason(mp)}")
            poly_km2 = spherical_km2(mp)
            label_en = " + ".join(names[s]["en"] for s in key.split("+")) if key != "other" else "Other sea-bed water (no basin seed)"
            label_zh = "＋".join(names[s]["zh"] for s in key.split("+")) if key != "other" else "其他湖床水体（不含盆地种子点）"
            features.append({"type": "Feature", "properties": {
                "stage": st["id"], "year": year, "basin": key, "nameEn": label_en, "nameZh": label_zh,
                "waterRule": CFG["waterRule"], "source": "Source: EC JRC/Google (GSW v1.4, CC BY 4.0)",
                "components": len(groups[key]), "permanentKm2": round(kept_km2, 1), "pixelAreaKm2": round(raw_km2, 1),
                "polygonAreaKm2": round(poly_km2, 1)},
                "geometry": mapping(mp)})
            basins[key] = {"permanentKm2": round(kept_km2, 1), "pixelAreaKm2": round(raw_km2, 1), "polygonKm2": round(poly_km2, 1),
                           "components": len(groups[key]), "polygons": len(mp.geoms), "holes": sum(len(p.interiors) for p in mp.geoms)}
        del lab
        fc = {"type": "FeatureCollection", "features": features}
        text = json.dumps(fc, ensure_ascii=False, separators=(",", ":"))
        out = PACK / "stages" / f"{st['id']}.geojson"
        out.write_bytes(text.encode("utf-8"))
        poly_total = sum(f["properties"]["polygonAreaKm2"] for f in features)
        record = {
            "id": st["id"], "year": year, "bytes": out.stat().st_size, "sha256": sha256(out),
            "permanentKm2": round(km2(kept, cell), 1), "shippedPixelKm2": round(km2(shipped, cell), 1), "polygonKm2": round(poly_total, 1),
            "droppedSmallComponentsKm2": round(dropped_small, 2), "filledHoles": filled_stats,
            "permanentOutsideMaskKm2": round(km2(water_all & ~clip, cell), 1),
            "seasonalKm2": round(km2(seasonal, cell), 1),
            "noDataInMaxExtentKm2": round(km2(nodata, cell), 2),
            "maxExtentInMaskKm2": round(diag["extentKm2InClip"], 1),
            "basins": basins,
        }
        diag["stages"].append(record)
        print(year, json.dumps({k: record[k] for k in ("bytes", "permanentKm2", "shippedPixelKm2", "polygonKm2", "filledHoles", "seasonalKm2", "noDataInMaxExtentKm2", "droppedSmallComponentsKm2", "permanentOutsideMaskKm2")}), {k: (v["permanentKm2"], v["holes"]) for k, v in basins.items()})
        # quicklook for humans (not shipped)
        k = 8
        ql = np.full((rows // k, cols // k, 3), 235, np.uint8)
        sub = lambda m: m[: rows // k * k: k, : cols // k * k: k]
        ql[sub(extent)] = (215, 205, 175)
        ql[sub(seasonal)] = (130, 190, 250)
        ql[sub(shipped)] = (10, 60, 160)
        ql[sub(nodata)] = (255, 0, 255)
        Image.fromarray(ql).save(WORK / f"quicklook-{year}.png")
        stages_out.append((st, record, features))
    if only:
        return
    dump_json(WORK / "build.json", {"diag": diag, "sources": sources})
    write_index(stages_out, sources, diag)


def write_index(stages_out, sources, diag) -> None:
    lit = CFG["literature"]["areasKm2"]
    stages = []
    lons, lats = [], []
    for st, rec, feats in stages_out:
        for f in feats:
            b = shape(f["geometry"]).bounds
            lons += [b[0], b[2]]; lats += [b[1], b[3]]
        basin_txt_en = "; ".join(f"{f['properties']['nameEn']} {f['properties']['pixelAreaKm2']:,} km²" for f in feats)
        basin_txt_zh = "；".join(f"{f['properties']['nameZh']} {f['properties']['pixelAreaKm2']:,} km²" for f in feats)
        level_en = (f"No water level: geometry is GSW class 3 (permanent water) for {st['year']}: {rec['permanentKm2']:,} km² of class-3 pixels, {rec['shippedPixelKm2']:,} km² drawn after filling enclosed gaps < {CFG['holeFillKm2']} km² ({rec['filledHoles']['km2']:,} km², mostly seasonal pixels). "
                    f"Separate water bodies: {basin_txt_en}. Seasonal water (class 2, not drawn) {rec['seasonalKm2']:,} km²; "
                    f"missing observations inside the GSW maximum extent {rec['noDataInMaxExtentKm2']:,} km².")
        level_zh = (f"无水位：几何为 {st['year']} 年 GSW 第 3 类（永久水体），第 3 类像元 {rec['permanentKm2']:,} km²，填补 < {CFG['holeFillKm2']} km² 的封闭空隙（{rec['filledHoles']['km2']:,} km²，多为季节性像元）后绘出 {rec['shippedPixelKm2']:,} km²。"
                    f"分离水体：{basin_txt_zh}。季节性水体（第 2 类，未绘出）{rec['seasonalKm2']:,} km²；GSW 最大范围内缺测 {rec['noDataInMaxExtentKm2']:,} km²。")
        if str(st["year"]) in lit:
            L = lit[str(st["year"])]
            parts = ", ".join(f"{k} {v:,}" for k, v in L.items() if k != "date")
            level_en += f" Cross-check, Micklin et al. 2020 Table 4.1 ({L['date']}, km²): {parts}."
            level_zh += f" 对照 Micklin 等 2020 表 4.1（{L['date']}，km²）：{parts}。"
        stages.append({
            "id": st["id"], "labelZh": st["labelZh"], "labelEn": st["labelEn"], "ageMa": None,
            "dateLabel": str(st["year"]), "ageNote": st["ageNote"], "levelNote": level_en, "levelNoteZh": level_zh,
            "levelM": None, "file": f"stages/{st['id']}.geojson", "sha256": rec["sha256"], "areaKm2": round(rec["shippedPixelKm2"]),
            "permanentClassKm2": round(rec["permanentKm2"]), "filledHolesKm2": rec["filledHoles"]["km2"],
            "seasonalWaterKm2": round(rec["seasonalKm2"]), "noDataKm2": rec["noDataInMaxExtentKm2"],
            "sources": [s["url"] for s in sources[str(st["year"])]],
        })
    default = CFG["defaultStage"]
    dflt = next(f for st, rec, feats in stages_out if st["id"] == default for f in feats if f["properties"]["basin"].startswith("west"))
    pt = shape(dflt["geometry"]).representative_point()
    index = {
        "id": CFG["id"], "version": 1, "nameEn": CFG["nameEn"], "nameZh": CFG["nameZh"],
        "planet": {"id": "earth", "radiusM": 6371008.8, "coordinates": "body-fixed-east-north-degrees",
                   "frame": "WGS 84 geographic (EPSG:4326) as distributed by JRC; Landsat geolocation, no shift applied"},
        "kind": "satellite-observation",
        "defaultStage": default,
        "timeline": [s["id"] for s in stages],
        "bbox": [round(min(lons), 4), round(min(lats), 4), round(max(lons), 4), round(max(lats), 4)],
        "focus": {"longitude": round(pt.x, 3), "latitude": round(pt.y, 3), "note": "an interior point of the Western Basin in the default stage"},
        "stages": stages,
        "sourceUrl": "https://global-surface-water.appspot.com/download",
        "credit": "Source: EC JRC/Google. Pekel, J.-F., Cottam, A., Gorelick, N. & Belward, A. S. High-resolution mapping of global surface water and its long-term changes. Nature 540, 418–422 (2016), doi:10.1038/nature20584. Global Surface Water Yearly Water Classification History v1.4 (VER5-0), © European Union 1995–2021, CC BY 4.0. Changes: clipped to the Aral Sea bed, class 3 only, components < 1 km² removed, vectorised and simplified by Orbcraft.",
        "license": {"geometry": "CC-BY-4.0", "geometryNote": "Derived from JRC GSW (CC BY 4.0, copyright.txt of the JRC FTP); attribution 'Source: EC JRC/Google' and the Pekel et al. 2016 citation must travel with the polygons. Literature areas are quoted only as numbers for cross-checking."},
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "dataset": {
            "name": "JRC Global Surface Water, Yearly Water Classification History, v1.4 (VER5-0, 1984–2021)",
            "landingPage": "https://global-surface-water.appspot.com/download",
            "ftp": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/VER5-0/",
            "copyright": "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/copyright.txt",
            "copyrightSha256": sha256(LOCAL / "raw" / "copyright.txt") if (LOCAL / "raw" / "copyright.txt").exists() else None,
            "copyrightText": "(c) European Union, 1995-2021. Any copyright and/or sui generis right on the dataset is licensed under the Creative Commons Attribution 4.0 International (CC BY 4.0) licence. Reuse is allowed provided appropriate credit is given and any changes are indicated.",
            "retrieved": "2026-12-17",
            "classes": {"0": "no data", "1": "not water", "2": "seasonal water", "3": "permanent water"},
            "grid": "0.00025° (≈ 28 m N–S, ≈ 19 m E–W at 45° N) EPSG:4326 GeoTIFF tiles, origin 50° E / 60° E, 50° N",
            "maximumExtent": {"files": [EXTENT_URL + p.name for p in EXTENT.values()], "sha256": {p.name: sha256(p) for p in EXTENT.values()}, "use": "only to tell missing observations (class 0 inside the maximum extent) from never-water land (class 0 outside)"},
            "tiles": sources,
        },
        "method": {
            "waterRule": CFG["waterRule"],
            "clip": CFG["clip"], "clipNote": CFG["clipNote"],
            "seeds": {k: v["lonLat"] for k, v in CFG["seeds"].items()},
            "seedNote": "Seeds only name the separate water bodies (a feature lists every seed its connected water holds). They do not select or add water.",
            "vectorisation": f"rasterio.features.shapes on the exact pixel mask (8-connectivity), shapely simplify (Douglas–Peucker, preserve topology) with tolerance {CFG['simplifyDeg']}° (1.6 pixels, ≤ 45 m), snapped to {CFG['precisionDeg']}°, exteriors counter-clockwise and holes clockwise (RFC 7946).",
            "areas": "areaKm2 counts the drawn pixels (class 3 plus filled gaps; permanentClassKm2 is class 3 alone) on the sphere R = 6 371 008.8 m (pixelAreaKm2 per feature); polygonAreaKm2 is the simplified polygon area on the same sphere.",
            "season": "Each stage is a calendar-year aggregate, not one acquisition: 'permanent' means water in every valid observation of that year, so it is the year's minimum persistent extent and is comparable between years. Different years use different Landsat sensors (5, 7, 8), and Landsat 7 SLC-off stripes after 2003 reduce observation counts.",
        },
        "limitations": [
            "Yearly aggregates, not single dates: no stage shows a particular day or season. Shallow areas that flood in spring and dry by summer (most of the 2014–2021 Eastern Basin) are seasonal water and are not drawn; their total is given as seasonalWaterKm2.",
            "Class 0 inside the GSW maximum water extent means no valid observation, not dry land. noDataKm2 reports it per stage; it is never drawn as water and never treated as dry.",
            "Landsat 30 m pixels; shoreline pixels are mixed and very shallow, turbid or saline water is the hardest case for the classifier. See Pekel et al. 2016 (Methods, validation) for the global commission and omission errors; no Aral-specific accuracy assessment was made here.",
            "The analysis mask is authored: it cuts the Amu Darya and Syr Darya deltas and river channels with straight lines. Water outside it is reported in verification.json, not shipped. The Small Aral feature can include a short stretch of the Syr Darya channel inside the mask.",
            "Display generalisation: water patches < 1 km² are dropped, enclosed gaps < 0.25 km² are filled (in 1989 about 230 000 speckle gaps, 686 km², 97% of them seasonal pixels in the shallow eastern margin), and edges are simplified by up to 0.0004° (≤ 45 m). Every amount is listed per stage in the index and in verification.json; the source rasters are unchanged.",
            "Literature areas (Micklin et al. 2020) come from single-date MODIS/Landsat image measurements and use slightly different basin boundaries; they are a cross-check, not ground truth."
        ],
        "references": [
            {"cite": "Pekel, Cottam, Gorelick & Belward 2016, Nature 540:418–422", "doi": "10.1038/nature20584", "used": "Dataset description and class definitions; geometry source."},
            {"cite": CFG["literature"]["cite"], "doi": CFG["literature"]["doi"], "url": CFG["literature"]["url"], "used": "Table 4.1 areas for 1989, 2009, 2014, 2018, cross-check only. " + CFG["literature"]["method"]},
        ],
        "candidatesNotUsed": [
            {"name": "GSW Monthly Water History (same FTP)", "why": "Not downloaded: one calendar month has far fewer valid Landsat observations than a year (clouds, Landsat 7 SLC-off gaps, sparse 1980s–1990s acquisitions), so a same-month series would need gap handling that cannot assert dryness. The yearly classes give one consistent rule for every year."},
            {"name": "NASA Earth Observatory 'World of Change: Shrinking Aral Sea' images", "why": "Natural-colour imagery without a water classification; using them would mean dyeing by appearance."},
            {"name": "GSW 2022–2024 (Landsat Collection 2)", "why": "Different processing chain from the 1984–2021 v1.4 series; not mixed into one timeline."}
        ],
        "verification": "verification.json",
        "tools": ["tools/paleo/aral/fetch.sh", "tools/paleo/aral/build.py", "tools/paleo/aral/verify.py"],
    }
    dump_json(PACK / "index.json", index)


if __name__ == "__main__":
    main()
