"""Select Lake Agassiz (and Barlow-Ojibway) polygons from the GSC Open File
1574 time slices and write public/packs/paleo/agassiz/{index.json,stages/*}.

Usage: python tools/paleo/agassiz/extract.py

Method (no hand drawing, no DEM):
1. Read each slice's polygon coverage (SYMB = ICE/LAND/LAKE/WATER) in its
   native Lambert conformal conic (Clarke 1866 / NAD27) metres.
2. Dissolve LAKE polygons that share edges into connected water bodies.
3. Lake Agassiz = the dissolved body that contains one of the seed points in
   the Red River / Lake Winnipeg / Hudson Bay Lowland basin and exceeds
   50,000 km2 (modern Lake Winnipeg is ~24,500 km2, so it cannot qualify).
4. Barlow-Ojibway = other bodies > 5,000 km2 whose interior point lies in
   the Abitibi-Timiskaming / James Bay box. When the Agassiz body itself
   reaches into that box the two are confluent and named together.
5. Every vertex is converted to geographic degrees with the exact LCC inverse;
   coordinates are rounded to 1e-6 deg (~0.1 m). No vertex is removed.
The input files are read only; nothing is written next to them.
"""
from __future__ import annotations

import sys
from pathlib import Path

from shapely.geometry import MultiPolygon, Point, Polygon, box, mapping
from shapely.geometry.polygon import orient
from shapely.ops import transform, unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (DOI, PACK, RAW, RECORD_URL, SHP, SLICES, WORK, dump_json,  # noqa: E402
                    geometry_area_m2, lcc_forward, lcc_inverse, load_json, read_dbf,
                    read_shp_polygons, sha256)

AGASSIZ_SEEDS_LONLAT = [(-96.8, 47.5), (-96.5, 48.5), (-97.0, 49.0), (-97.0, 50.5), (-97.5, 52.0), (-98.0, 53.0),
                        (-96.0, 54.5), (-93.5, 52.0), (-92.0, 50.5), (-90.0, 52.5)]
AGASSIZ_MIN_KM2 = 50_000
OJIBWAY_BOX_LONLAT = (-82.0, 46.8, -72.0, 52.0)
OJIBWAY_MIN_KM2 = 5_000
DEFAULT_STAGE = "ice78k"


def lake_bodies(stem: str):
    recs = read_shp_polygons(SHP / f"{stem}.shp")
    rows = read_dbf(SHP / f"{stem}.dbf")
    if len(recs) != len(rows):
        raise RuntimeError(f"{stem}: {len(recs)} shapes vs {len(rows)} attribute rows")
    parts = [Polygon(r[0], r[1:]).buffer(0) for r, a in zip(recs, rows)
             if a["SYMB"] == "LAKE" and r and not a["_deleted"]]
    u = unary_union(parts)
    return list(u.geoms) if hasattr(u, "geoms") else [u]


def ojibway_box_xy():
    w, s, e, n = OJIBWAY_BOX_LONLAT
    pts = [lcc_forward(w + (e - w) * i / 20, s) for i in range(21)]
    pts += [lcc_forward(e, s + (n - s) * i / 20) for i in range(21)]
    pts += [lcc_forward(e - (e - w) * i / 20, n) for i in range(21)]
    pts += [lcc_forward(w, n - (n - s) * i / 20) for i in range(21)]
    return Polygon(pts)


def to_lonlat(geom):
    g = transform(lambda x, y, z=None: tuple(zip(*[lcc_inverse(a, b) for a, b in zip(x, y)])), geom)
    g = transform(lambda x, y, z=None: ([round(v, 6) for v in x], [round(v, 6) for v in y]), g)
    g = g.buffer(0) if not g.is_valid else g
    if isinstance(g, Polygon):
        return orient(g, 1.0)
    return MultiPolygon([orient(p, 1.0) for p in g.geoms])


def select(stem: str):
    bodies = lake_bodies(stem)
    seeds = [Point(lcc_forward(*p)) for p in AGASSIZ_SEEDS_LONLAT]
    obox = ojibway_box_xy()
    agassiz = [b for b in bodies if b.area / 1e6 > AGASSIZ_MIN_KM2 and any(b.contains(s) for s in seeds)]
    if len(agassiz) > 1:
        raise RuntimeError(f"{stem}: {len(agassiz)} Agassiz candidates")
    a = agassiz[0] if agassiz else None
    confluent = bool(a is not None and a.intersection(obox).area / 1e6 > OJIBWAY_MIN_KM2)
    ojibway = [b for b in bodies if b is not a and b.area / 1e6 > OJIBWAY_MIN_KM2
               and obox.contains(b.representative_point())]
    return a, confluent, ojibway, bodies


def km2(g):
    return round(geometry_area_m2(g) / 1e6)


def extent(ordered):
    """bbox [W, S, E, N] over all stages and the default stage's interior point."""
    from shapely.geometry import shape
    shapes = [[shape(f["geometry"]) for f in load_json(PACK / s["file"])["features"]] for s in ordered]
    all_ = unary_union([g for gs in shapes for g in gs])
    first = unary_union(shapes[0])
    w, s, e, n = all_.bounds
    p = first.representative_point()
    return {"bbox": [round(w, 3), round(s, 3), round(e, 3), round(n, 3)],
            "focus": {"longitude": round(p.x, 2), "latitude": round(p.y, 2),
                      "note": "an interior point of the default stage; its bbox centre may lie on dry land"}}


def main() -> None:
    receipts = load_json(RAW / "receipts.json")
    stages, survey = [], {}
    for stem, (c14, (cal0, cal1)) in SLICES.items():
        a, confluent, ojib, bodies = select(stem)
        survey[stem] = {"c14ka": c14, "calKa": [cal0, cal1], "lakeBodies": len(bodies),
                        "agassizPlanarKm2": None if a is None else round(a.area / 1e6),
                        "confluent": confluent, "ojibwayPlanarKm2": [round(o.area / 1e6) for o in ojib]}
        if a is None:
            continue
        feats = []
        name_en = "Lake Agassiz–Ojibway" if confluent else "Lake Agassiz"
        name_zh = "阿加西—奥吉布韦湖" if confluent else "阿加西湖"
        for geom, en, zh in [(a, name_en, name_zh)] + [(o, "Lake Barlow–Ojibway", "巴洛—奥吉布韦湖") for o in ojib]:
            gj = mapping(to_lonlat(geom))
            gj = {"type": gj["type"], "coordinates": gj["coordinates"]}
            feats.append({"type": "Feature", "properties": {
                "name": en, "nameZh": zh, "c14ka": c14, "calKaBP": cal0 if cal0 == cal1 else [cal0, cal1],
                "symb": "LAKE", "source": f"GSC OF 1574 {stem}.shp", "areaKm2": km2(gj)}, "geometry": gj})
        fc = {"type": "FeatureCollection", "features": feats}
        sid = f"c14-{str(c14).replace('.', '-')}ka"
        out = PACK / "stages" / f"{sid}.geojson"
        dump_json(out, fc)
        cal = f"{cal0:g}" if cal0 == cal1 else f"{cal0:g}–{cal1:g}"
        merged = " (confluent with Ojibway)" if confluent else (" + Barlow–Ojibway" if ojib else "")
        mergedZh = "（与奥吉布韦湖汇合）" if confluent else ("＋巴洛—奥吉布韦湖" if ojib else "")
        total = sum(f["properties"]["areaKm2"] for f in feats)
        stage = {
            "id": sid,
            "labelEn": f"{name_en if confluent else 'Lake Agassiz'}{'' if confluent else merged} · {cal} cal ka BP",
            "labelZh": f"{name_zh if confluent else '阿加西湖'}{'' if confluent else mergedZh} · 距今 {cal} 千年",
            "levelM": None,
            "ageMa": round(cal0 / 1000, 5) if cal0 == cal1 else None,
            "ageRangeBP": [round(cal0 * 1000), round(cal1 * 1000)],
            "levelNote": ("No single level: the source maps extent, not elevation, and the Agassiz water plane "
                          "was tilted by differential isostatic rebound (strandlines rise north-eastward)."),
            "ageNote": (f"Time slice {c14:g} 14C ka BP; calendar age printed on the OF 1574 sheet: {cal} cal ka BP"
                        + ("" if cal0 == cal1 else " (a range, so ageMa is null)")
                        + ". Conversion is the 2003 one; post-2003 calibrations and chronologies differ."),
            "file": f"stages/{sid}.geojson",
            "sha256": sha256(out),
            "areaKm2": total if len(feats) == 1 else {
                "agassiz": feats[0]["properties"]["areaKm2"],
                "barlowOjibway": sum(f["properties"]["areaKm2"] for f in feats[1:]), "total": total},
            "sourceSlice": f"{stem}.shp",
        }
        stages.append((stem, stage))

    default = [s for stem, s in stages if stem == DEFAULT_STAGE]
    ordered = default + [s for stem, s in stages if stem != DEFAULT_STAGE]
    widest = max(stages, key=lambda t: t[1]["areaKm2"] if isinstance(t[1]["areaKm2"], int) else t[1]["areaKm2"]["total"])
    if widest[0] != DEFAULT_STAGE:
        raise RuntimeError(f"widest stage is {widest[0]}, expected {DEFAULT_STAGE}")
    shp_hashes = {f"{stem}.{ext}": sha256(SHP / f"{stem}.{ext}") for stem, _ in stages for ext in ("shp", "shx", "dbf", "prj")}
    dump_json(WORK / "survey.json", survey, indent=2)
    meta = load_json(Path(__file__).resolve().parent / "meta.json")
    index = {
        "id": "agassiz-ojibway-deglacial",
        "version": 1,
        "nameEn": "Glacial Lake Agassiz and Lake Ojibway",
        "nameZh": "阿加西冰湖与奥吉布韦冰湖",
        "planet": {"id": "earth", "radiusM": 6371008.8, "coordinates": "body-fixed-east-north-degrees",
                   "frame": "present-day geographic coordinates (source datum NAD27, not shifted; <0.1 km here); no isostatic or tectonic horizontal restoration"},
        "defaultStage": ordered[0]["id"],
        "timeline": [s["id"] for _, s in stages],
        **extent(ordered),
        "stages": ordered,
        "sourceUrl": RECORD_URL,
        "doi": DOI,
        **meta,
        "sourceArchive": {"file": "of_1574.zip", "url": receipts["of1574"]["url"], "bytes": receipts["of1574"]["bytes"],
                          "sha256": receipts["of1574"]["sha256"], "layers": "data/shp/icexxk.shp, attribute SYMB = 'LAKE'",
                          "shapefileSha256": shp_hashes},
        "selection": {"agassizSeedsLonLat": AGASSIZ_SEEDS_LONLAT, "agassizMinKm2": AGASSIZ_MIN_KM2,
                      "ojibwayBoxLonLat": OJIBWAY_BOX_LONLAT, "ojibwayMinKm2": OJIBWAY_MIN_KM2,
                      "slicesWithoutAgassiz": [k for k, v in survey.items() if v["agassizPlanarKm2"] is None]},
        "verification": "verification.json",
        "tools": "tools/paleo/agassiz/ (fetch.py, extract.py, verify.py; common.py, meta.json)",
    }
    dump_json(PACK / "index.json", index, indent=2)
    for stem, s in stages:
        print(f"{s['id']:14s} {stem:9s} {str(s['areaKm2']):60s} {s['labelEn']}")


if __name__ == "__main__":
    main()
