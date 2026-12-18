"""Extract stage water polygons from Palcu et al. 2021 Fig. 1 and write the pack.

Legend classes used (from the figure's own legend):
  * teal outline      -> "lake transgression maximum (+80 m)"
  * light-blue fill   -> "shifting environments (lake areas that dry during lake regressions)"
  * pale / lavender   -> "lowstand lakes (salt and freshwater)", bounded by the
                         "lake regression maximum (-200 m in central basin)" line
Stage "transgression-maximum" = every water pixel enclosed by the teal outline
(shifting environments + lowstand lakes), boundary placed at the outline centre.
Stage "regression-maximum" = the lowstand-lake fill only.

Nothing is drawn by hand. The only manual inputs are seed points that name
basins, the legend-box mask, and colour thresholds, all listed below.

Usage: python tools/paleo/paratethys/extract.py   (after fetch.py and georef.py)
"""
from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (ARTICLE_URL, DOI, EARTH_RADIUS_M, PACK, RAW, WORK,  # noqa: E402
                    dump_json, geometry_area_m2, load_json, lonlat_to_px,
                    px_to_lonlat, ring_area_m2, sha256)

MAP_BOTTOM = 925
LEGEND_BOX = (1520, 650, 1960, 900)  # x0, y0, x1, y1 of the in-map legend panel
UPSAMPLE = 4
SIMPLIFY_PX = 0.25  # Douglas-Peucker tolerance in source pixels (~0.8 km)
DENSIFY_PX = 4.0  # max segment length before inverse projection
MIN_ISLAND_PX = 30  # non-water holes at least this large are kept as islands
MIN_LOWSTAND_PX = 300
LOWSTAND_SAT = 48  # HSV saturation (0-255), Gaussian sigma 2 px
LOWSTAND_VAL = 170

# Seeds (x, y source pixels) naming connected water bodies.
HIGH_SEEDS = {"paratethys": [(1150, 500)], "pannon": [(760, 470)]}
LOW_SEEDS = {"black-sea": [(1150, 500)], "kuban-terek-caspian": [(1700, 520)],
             "dacian": [(905, 505), (976, 461)]}  # Dacian lowstand is split by its own label

STAGES = [
    {
        "id": "transgression-maximum",
        "labelEn": "Paratethys megalake, transgression maximum (+80 m)",
        "labelZh": "副特提斯巨湖 · 海侵最大（+80 米）",
        "levelM": 80,
        "ageMa": None,
        "levelNote": "Legend of Fig. 1: 'lake transgression maximum (+80 m)'. The datum is the source's: Fig. 3 "
                     "plots the adapted Popov et al. water-level curve against present-day Black Sea level.",
        "ageNote": "Fig. 1 is undated. Table S2 pairs +80 m with ~12 Ma (before fragmentation, with the Pannon "
                   "region) and with ~10 Ma (after loss of the Pannon region); the figure cannot be assigned to "
                   "either, so ageMa is null.",
    },
    {
        "id": "regression-maximum",
        "labelEn": "Lowstand lakes at the regression maximum (-200 m in the central basin)",
        "labelZh": "海退最大时的低水位湖（中央盆地 −200 米）",
        "levelM": -200,
        "ageMa": 7.9,
        "levelNote": "Legend of Fig. 1: 'lake regression maximum (-200 m in central basin)'. The level applies to "
                     "the central Black Sea salt lake; peripheral lowstand lakes have no stated level.",
        "ageNote": "The text states Fig. 1 shows the simulated maximum regression (~280 m drop); Table S2 dates "
                   "that simulation ('remaining lakes, partial desiccation of 280 m') at 7.9 Ma. Other "
                   "regressions (9.75, 9.5, 9.0 Ma) are not mapped.",
    },
]

TABLE_S2 = {
    "maxExtentWithPannon_12Ma_km2": 2839545,
    "megalakeWithoutPannon_10Ma_km2": 2573633,
    "remainingLakes_280mDrop_7_9Ma_km2": 807709,
    "blackSeaBasin_minus200m_7_9Ma_km2": 354898,
}


def disk(n):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * n + 1, 2 * n + 1))


def classify(bgr):
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(int)
    H, S, V = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    b, g, r = (bgr[..., i].astype(int) for i in range(3))
    text = (V < 175) & (H >= 100) & (H <= 125) & (S > 70)  # dark-blue labels
    text_zone = cv2.dilate(text.astype(np.uint8), disk(2)).astype(bool)  # glyphs + anti-aliased rim
    teal = (H >= 78) & (H <= 97) & (S >= 45) & (V < 215)  # transgression outline
    blue = (b >= g - 2) & (b >= r + 8)  # blue / lavender / pale-blue fills
    sat = cv2.GaussianBlur(S.astype(np.float32), (0, 0), 2)
    # lowstand fills are pale blue or lavender (blue >= red) and unsaturated
    pale_hue = (b >= g - 4) & (b >= r)
    shift_hue = (H >= 92) & (H <= 112) & (S >= LOWSTAND_SAT)
    return dict(text=text, text_zone=text_zone, teal=teal, blue=blue, sat=sat, val=V,
                pale_hue=pale_hue, shift_hue=shift_hue)


def fill_label_holes(mask, waterlike):
    """Fill enclosed holes that are mostly water-like (label text, halos, pins, strokes).

    Holes that are mostly not water-like are kept as islands when they cover at
    least MIN_ISLAND_PX source pixels; smaller ones cannot be resolved and are filled.
    """
    holes, n = ndi.label(ndi.binary_fill_holes(mask) & ~mask)
    if n == 0:
        return mask, 0
    idx = np.arange(1, n + 1)
    frac = ndi.mean(waterlike.astype(float), holes, idx)
    size = ndi.sum(np.ones_like(holes), holes, idx)
    island = np.zeros(n + 1, bool)
    island[1:] = (frac < 0.5) & (size >= MIN_ISLAND_PX)
    return mask | ((holes > 0) & ~island[holes]), int(island.sum())


def highstand_mask(c):
    barrier = cv2.dilate(c["teal"].astype(np.uint8), disk(1)).astype(bool)
    cand = ((c["blue"] | c["text"]) & ~barrier).astype(np.uint8)
    x0, y0, x1, y1 = LEGEND_BOX
    cand[y0:y1, x0:x1] = 0
    lab, _ = ndi.label(cand)
    ids = [int(lab[y, x]) for pts in HIGH_SEEDS.values() for x, y in pts]
    assert all(ids), ids
    water = np.isin(lab, ids)
    # Put the boundary on the centre line of the teal outline: a teal pixel is water
    # when it is nearer to this water than to anything else that is not teal.
    other = ~water & ~c["teal"]
    dw = ndi.distance_transform_edt(~water)
    do = ndi.distance_transform_edt(~other)
    water = water | (c["teal"] & (dw <= do) & (dw <= 4))
    water, islands = fill_label_holes(water, c["blue"] | c["text_zone"])
    return water, islands


def drop_small(mask, min_px):
    lab, n = ndi.label(mask)
    if n == 0:
        return mask
    sizes = ndi.sum(np.ones_like(lab), lab, np.arange(1, n + 1))
    keep = np.zeros(n + 1, bool)
    keep[1:] = sizes >= min_px
    return keep[lab]


def lowstand_mask(c, inside):
    """Split the water inside the transgression outline into lowstand fill and
    shifting-environment fill. Overprints (labels, graticule, pin, river strokes,
    the regression outline itself) are given to whichever fill is nearer, which
    puts the boundary on the centre of the regression outline."""
    clean = inside & ~c["text_zone"]
    pale = clean & c["pale_hue"] & (c["sat"] < LOWSTAND_SAT) & (c["val"] > LOWSTAND_VAL)
    shifting = clean & c["shift_hue"]
    # opening with r = 2 removes the <=4 px anti-aliased blend fringe outside the outline
    pale = drop_small(cv2.morphologyEx(pale.astype(np.uint8), cv2.MORPH_OPEN, disk(2)).astype(bool), MIN_LOWSTAND_PX)
    shifting = cv2.morphologyEx(shifting.astype(np.uint8), cv2.MORPH_OPEN, disk(1)).astype(bool)
    d_pale = ndi.distance_transform_edt(~pale)
    d_shift = ndi.distance_transform_edt(~shifting)
    low = inside & (d_pale < d_shift)
    low = drop_small(low, MIN_LOWSTAND_PX)
    # Only true land (holes of the transgression mask) stays a hole inside a lowstand lake.
    low, islands = fill_label_holes(low, inside)
    return low, islands


def rings_from_mask(mask, P):
    """Pixel mask -> list of polygons [[exterior, hole, ...], ...] in lon/lat."""
    up = cv2.resize(mask.astype(np.uint8), None, fx=UPSAMPLE, fy=UPSAMPLE, interpolation=cv2.INTER_NEAREST)
    contours, hier = cv2.findContours(up, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if hier is None:
        return []
    hier = hier[0]

    def to_lonlat(cnt):
        a = cnt[:, 0, :].astype(float)
        a = cv2.approxPolyDP(a.astype(np.float32).reshape(-1, 1, 2), SIMPLIFY_PX * UPSAMPLE, True)[:, 0, :].astype(float)
        px = (a + 0.5) / UPSAMPLE - 0.5
        if len(px) < 3:
            return None
        closed = np.vstack([px, px[:1]])
        dense = [closed[0]]
        for p, q in zip(closed[:-1], closed[1:]):
            n = int(np.ceil(np.hypot(*(q - p)) / DENSIFY_PX))
            for t in np.arange(1, n + 1) / max(n, 1):
                dense.append(p + t * (q - p))
        d = np.array(dense)
        lon, lat = px_to_lonlat(d[:, 0], d[:, 1], P)
        ring = np.round(np.c_[lon, lat], 5)
        ring[-1] = ring[0]
        return ring

    polys = []
    for i, h in enumerate(hier):
        if h[3] != -1:
            continue
        ext = to_lonlat(contours[i])
        if ext is None:
            continue
        if ring_area_m2(ext) < 0:
            ext = ext[::-1]
        rings = [ext]
        j = h[2]
        while j != -1:
            hole = to_lonlat(contours[j])
            if hole is not None:
                if ring_area_m2(hole) > 0:
                    hole = hole[::-1]
                rings.append(hole)
            j = hier[j][0]
        polys.append(rings)
    return polys


def components(mask, seeds):
    """Name connected components by seed points; keep unseeded ones as 'unnamed-k'."""
    lab, n = ndi.label(mask)
    out, used = {}, set()
    for name, pts in seeds.items():
        ids = sorted({int(lab[y, x]) for x, y in pts})
        if 0 in ids:
            raise SystemExit(f"a seed of {name} is not inside the mask")
        if used & set(ids):
            raise SystemExit(f"seed {name} shares a component with another basin")
        used |= set(ids)
        out[name] = ids
    k = 0
    for i in range(1, n + 1):
        if i not in used:
            k += 1
            out[f"unnamed-{k}"] = [i]
    return lab, out


def feature(name, polys, stage, extra):
    coords = [[r.tolist() for r in p] for p in polys]
    geom = {"type": "Polygon", "coordinates": coords[0]} if len(coords) == 1 else {"type": "MultiPolygon", "coordinates": coords}
    area = geometry_area_m2(geom)
    return {"type": "Feature", "id": f"{stage}/{name}",
            "properties": {"basin": name, "stage": stage, "areaKm2": round(area / 1e6), **extra},
            "geometry": geom}, area


def overlay(bgr, P, fcs, path):
    vis = bgr.copy()
    colours = {"transgression-maximum": (40, 140, 0), "regression-maximum": (0, 0, 230)}
    for stage, fc in fcs.items():
        for f in fc["features"]:
            g = f["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for p in polys:
                for ring in p:
                    a = np.asarray(ring)
                    x, y = lonlat_to_px(a[:, 0], a[:, 1], P)
                    cv2.polylines(vis, [np.round(np.c_[x, y]).astype(np.int32)], True, colours[stage], 1, cv2.LINE_AA)
    cv2.imwrite(str(path), vis)


def main() -> None:
    geo = load_json(WORK / "georef.json")
    P = np.array(geo["P"])
    fig = RAW / "fig1.png"
    assert sha256(fig) == geo["figure"]["sha256"], "fig1.png changed since georef.py ran"
    bgr = cv2.imread(str(fig))[:MAP_BOTTOM]
    c = classify(bgr)
    high, high_islands = highstand_mask(c)
    hl, _ = ndi.label(high)
    px, py = HIGH_SEEDS["pannon"][0]
    # The Pannon lake is excluded from the lowstand search (see limitations).
    low, low_islands = lowstand_mask(c, high & (hl != hl[py, px]))
    np.save(WORK / "mask_transgression.npy", high)
    np.save(WORK / "mask_regression.npy", low)

    out_dir = PACK / "stages"
    fcs, summary = {}, {}
    for stage, mask, seeds in (("transgression-maximum", high, HIGH_SEEDS), ("regression-maximum", low, LOW_SEEDS)):
        lab, ids = components(mask, seeds)
        feats, total = [], 0.0
        for name, comp in ids.items():
            m = np.isin(lab, comp)
            polys = rings_from_mask(m, P)
            f, a = feature(name, polys, stage, {"sourcePixels": int(m.sum())})
            feats.append(f)
            total += a
        fcs[stage] = {"type": "FeatureCollection", "features": feats}
        summary[stage] = {"areaKm2": round(total / 1e6), "features": {f["properties"]["basin"]: f["properties"]["areaKm2"] for f in feats}}
        dump_json(out_dir / f"{stage}.geojson", fcs[stage])
    summary["islandsKept"] = {"transgression-maximum": high_islands, "regression-maximum": low_islands}
    overlay(cv2.imread(str(fig)), P, fcs, WORK / "qa_overlay.png")
    dump_json(WORK / "extract_summary.json", summary, indent=2)

    stages = []
    for s in STAGES:
        stages.append({**s, "file": f"stages/{s['id']}.geojson", "areaKm2": summary[s["id"]]["areaKm2"]})
    index = {
        "id": "paratethys-late-miocene",
        "version": 1,
        "nameEn": "Late Miocene Paratethys megalake",
        "nameZh": "晚中新世副特提斯巨湖",
        "planet": {"id": "earth", "radiusM": EARTH_RADIUS_M, "coordinates": "body-fixed-east-north-degrees",
                   "frame": "present-day geographic coordinates; no plate rotation applied"},
        "stages": stages,
        "sourceUrl": ARTICLE_URL,
        "doi": DOI,
        "credit": "Derived from Palcu, D. V., Patina, I. S., Şandric, I., Lazarev, S., Vasiliev, I., Stoica, M. & "
                  "Krijgsman, W. Late Miocene megalake regressions in Eurasia. Sci. Rep. 11, 11471 (2021), Fig. 1 "
                  "(map generated by the authors in ArcGIS Pro). Polygons traced from the figure by Orbcraft; changes: "
                  "georeferenced, classified by legend colour and vectorised.",
        "license": "CC-BY-4.0",
        "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
        "dem": None,
        "demNote": "The authors' ANUDEM palaeo-DEMs are not published (data statement: 'All data are available in "
                   "the main text or supplementary materials'; the supplements hold no grids). No DEM is shipped and "
                   "no modern elevation model is substituted.",
        "georeference": {
            "method": "Spherical stereographic fitted to the printed graticule (0/20/40/60° E, 40° N)",
            "params": geo["params"],
            "graticuleRmsPx": round(geo["fitResiduals"]["rmsPx"], 3),
            "leaveOneMeridianOutMaxRmsPx": round(max(v["rmsPx"] for v in geo["leaveOneLineOut"].values()), 3),
            "coastlineMedianOffsetPx": geo["coastlineCheck"][0]["medianAbsOffsetPx"],
            "coastlineWithin1PxFraction": round(geo["coastlineCheck"][0]["fractionWithin1Px"], 3),
            "scaleBarNominalRelativeDifference": round(geo["scaleBar"]["nominalRelativeDifference"], 4),
            "metresPerPixel": {k: round(v) for k, v in geo["metresPerPixel"].items()},
        },
        "tableS2Km2": TABLE_S2,
        "tableS2Note": "Areas from the authors' 3D model (ArcGIS Surface Volume, 2D area); projection of that "
                       "calculation is not stated. Pack areas are spherical (R = 6371008.8 m).",
        "verification": "verification.json",
        "tools": "tools/paleo/paratethys/ (fetch.py, georef.py, extract.py, verify.py)",
        "candidatesNotUsed": [
            {"url": "https://zenodo.org/records/24837810",
             "reason": "Anonymous CC-BY-4.0 deposit with late Serravallian / late Tortonian .shp outlines but no "
                       ".dbf/.prj or attributes and no stated source; land/water meaning and provenance cannot be "
                       "verified."},
            {"url": "https://www.nature.com/articles/s41598-021-91001-z#Fig5",
             "reason": "Fig. 5 maps the partial-recovery and multi-age regression stages schematically without a "
                       "graticule or coordinates; georeferencing it would invent precision."},
        ],
        "limitations": [
            "Polygons reproduce a published small-scale figure (about 2.7–3.3 km per source pixel). They are a "
            "reconstruction by the authors, not observed shorelines; the authors' own DEM resolution and errors are "
            "not stated.",
            "Registration error is sub-pixel (graticule RMS ≈0.35 px ≈1 km); boundary placement adds about ±1–1.5 px "
            "(3–5 km) from outline stroke width and colour classification.",
            "Only two configurations are mapped: the +80 m transgression maximum and the regression maximum. "
            "Partial-recovery stages (9.6, 9.3, 8.7, 7.65 Ma) and the 9.75/9.5/9.0 Ma regressions appear only in "
            "the schematic, ungridded Fig. 5 and are not included.",
            "The transgression-maximum stage keeps the Pannon lake as its own feature and includes the Aegean lake "
            "joined through the Marmara corridor as drawn; compare with Table S2 accordingly.",
            "Lowstand levels other than the central Black Sea (-200 m) are not stated in the source; peripheral "
            "lowstand lakes therefore carry no level. The pale interior of the Pannon lake is not classified as a "
            "lowstand lake because the figure does not outline it with the regression line.",
            "Coordinates are present-day geographic positions as drawn; tectonic displacement since ~8 Ma is not "
            "restored.",
            "Small islands under about 30 source pixels (~300 km²) and label/pin overprints are not resolved.",
        ],
    }
    dump_json(PACK / "index.json", index, indent=2)
    print(summary)


if __name__ == "__main__":
    main()
