"""Trace Mediterranean water extents from the CC BY figures of García-Castellanos
et al. (2025) and write the pack under public/packs/paleo/messinian.

Inputs (fetched by fetch.py into .local/paleo/messinian/raw):
  figs/sciadv.ads9752-f1.jpg      Fig. 1, three published stages (750 x 1091 px)
  movies/ads9752_movie_s1.mp4     movie S1, reference model M0 (2312 x 2242 px)
  work/georef.json                plate carree registration from georef.py

Every polygon is a traced pixel mask of model lake / sea fills, vectorised on
pixel edges, transformed px -> model km -> lon/lat, then simplified with a
tolerance below one model cell.  Nothing is drawn by hand.

Usage: python -I tools/paleo/messinian/extract.py
"""
from __future__ import annotations

import hashlib
import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage
from shapely.geometry import MultiPolygon, Polygon, mapping, shape
from shapely.ops import unary_union
from shapely.validation import make_valid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import PACK, RAW, WORK, lonlat_area_m2  # noqa: E402

GEOREF = json.loads((WORK / "georef.json").read_text(encoding="utf-8"))
LON_W, LON_E = GEOREF["lonWest"], GEOREF["lonEast"]
LAT_S, LAT_N = GEOREF["latSouth"], GEOREF["latNorth"]


def km_to_lonlat(x, y):
    return LON_W + np.asarray(x) / 6000.0 * (LON_E - LON_W), LAT_S + np.asarray(y) / 3000.0 * (LAT_N - LAT_S)


def lonlat_to_km(lon, lat):
    return (lon - LON_W) / (LON_E - LON_W) * 6000.0, (lat - LAT_S) / (LAT_N - LAT_S) * 3000.0


class Panel:
    """A map panel: image array plus the pixel positions of its km axes."""

    def __init__(self, img, x0, x1, y_top, y_bottom, name):
        self.img, self.x0, self.x1, self.yt, self.yb, self.name = img, x0, x1, y_top, y_bottom, name
        self.kmpp = 6000.0 / (x1 - x0)

    def px_to_km(self, col, row):
        x = (np.asarray(col, float) - self.x0) / (self.x1 - self.x0) * 6000.0
        y = (self.yb - np.asarray(row, float)) / (self.yb - self.yt) * 3000.0
        return x, y

    def km_to_px(self, x, y):
        col = self.x0 + np.asarray(x) / 6000.0 * (self.x1 - self.x0)
        row = self.yb - np.asarray(y) / 3000.0 * (self.yb - self.yt)
        return col, row


def classify(img, lakes_only):
    m = img.astype(np.int16)
    b, g, r = m[..., 0], m[..., 1], m[..., 2]
    blue = (b > 120) & (b - r > 110) & (b - g > 25)
    if lakes_only:
        # rivers are drawn in saturated blue (G < 45); lakes have G 64..110
        # flat lake fills (0,64,248)/(32,104,248); the cyan 0..-500 m and
        # navy bathymetry classes used for the open ocean are excluded.
        return blue & (r < 90) & (g > 48) & (g < 150)
    return datum_classes(img)[1]


def datum_classes(img):
    """Nearest colour among the colour-bar sea classes and the on-land lake and
    river fills; returns (class code 1..6, is-sea mask).  Lakes/rivers reject."""
    rgb = img[..., ::-1].astype(float)
    refs = np.array([v[0] for v in BATHY_CLASSES.values()] + REJECT_RGB, float)
    d = ((rgb[..., None, :] - refs[None, None]) ** 2).sum(-1)
    k = np.argmin(d, axis=-1)
    sea = (k < len(BATHY_CLASSES)) & (np.sqrt(d.min(-1)) < 40)
    return (k + 1).astype(np.uint8), sea


def clean(mask, kmpp):
    """Close one-cell gaps from labels, contour and river lines; drop specks."""
    it = max(1, round(5.0 / kmpp))            # bridges gaps up to about one 10 km cell
    mask = ndimage.binary_closing(mask, iterations=it)
    mask = ndimage.binary_opening(mask, iterations=1)
    return mask


def components_at(mask, panel, origin, seeds_lonlat):
    lab, n = ndimage.label(mask)
    picked = {}
    for name, (lon, lat) in seeds_lonlat.items():
        x, y = lonlat_to_km(lon, lat)
        col, row = panel.km_to_px(x, y)
        r, c = int(round(row)) - origin[0], int(round(col)) - origin[1]
        rad = int(math.ceil(30.0 / panel.kmpp))  # search 30 km for water
        win = lab[max(0, r - rad): r + rad + 1, max(0, c - rad): c + rad + 1]
        ids = [i for i in np.unique(win) if i]
        if not ids:
            picked[name] = None
            continue
        sizes = ndimage.sum(np.ones_like(lab), lab, ids)
        picked[name] = int(ids[int(np.argmax(sizes))])
    return lab, picked


def vectorize(binary, panel, crop_origin, simplify_km):
    """Pixel mask -> lon/lat polygons via OpenCV contours on pixel corners."""
    up = cv2.resize(binary.astype(np.uint8), None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST)
    contours, hier = cv2.findContours(up, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hier is None:
        return None
    hier = hier[0]
    polys = []
    r0, c0 = crop_origin
    for i, cnt in enumerate(contours):
        if hier[i][3] != -1:
            continue
        rings = [cnt]
        child = hier[i][2]
        while child != -1:
            rings.append(contours[child])
            child = hier[child][0]
        out = []
        for ring in rings:
            pts = ring[:, 0, :].astype(float) / 2.0  # half-pixel grid back to pixels
            col = pts[:, 0] + c0
            row = pts[:, 1] + r0
            x, y = panel.px_to_km(col, row)
            # simplify in km space (isotropic) before projecting
            out.append(np.c_[x, y])
        if len(out[0]) < 4:
            continue
        p = Polygon(out[0], [h for h in out[1:] if len(h) >= 4])
        p = make_valid(p.simplify(simplify_km, preserve_topology=True))
        polys.append(p)
    if not polys:
        return None
    geom = unary_union(polys)
    # km -> lon/lat
    def tx(g):
        if isinstance(g, Polygon):
            ext = np.c_[km_to_lonlat(*np.asarray(g.exterior.coords).T)]
            holes = [np.c_[km_to_lonlat(*np.asarray(h.coords).T)] for h in g.interiors]
            return Polygon(ext, holes)
        return MultiPolygon([tx(q) for q in g.geoms if isinstance(q, Polygon)])
    if geom.geom_type == "GeometryCollection":
        geom = unary_union([g for g in geom.geoms if g.geom_type in ("Polygon", "MultiPolygon")])
    return tx(geom)


def geom_area_km2(g):
    if g is None:
        return 0.0
    polys = [g] if isinstance(g, Polygon) else list(g.geoms)
    a = 0.0
    for p in polys:
        a += lonlat_area_m2(np.asarray(p.exterior.coords))
        for h in p.interiors:
            a -= lonlat_area_m2(np.asarray(h.coords))
    return a / 1e6


def round_geom(g, nd=4):
    def rr(coords):
        return [[round(float(x), nd), round(float(y), nd)] for x, y in coords]
    polys = [g] if isinstance(g, Polygon) else list(g.geoms)
    out = []
    for p in polys:
        ext = rr(p.exterior.coords)
        if not p.exterior.is_ccw:
            ext = ext[::-1]
        rings = [ext]
        for h in p.interiors:
            hc = rr(h.coords)
            if h.is_ccw:
                hc = hc[::-1]
            rings.append(hc)
        out.append(rings)
    if len(out) == 1:
        return {"type": "Polygon", "coordinates": out[0]}
    return {"type": "MultiPolygon", "coordinates": out}


# ---------------------------------------------------------------- sources
def movie_frames(indices):
    cap = cv2.VideoCapture(str(RAW / "movies" / "ads9752_movie_s1.mp4"))
    got, i = {}, 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        if i in indices:
            got[i] = f
        i += 1
    return got, i


def movie_panel(frame, name):
    return Panel(frame, 155.0, 2281.0, 94.5, 1157.0, name)


FIG1_PANELS = {"top": (30.0, 376.0), "middle": (383.0, 728.0), "bottom": (736.0, 1081.0)}


def fig1_panel(img, which):
    yt, yb = FIG1_PANELS[which]
    return Panel(img, 46.5, 736.5, yt, yb, f"fig1-{which}")


def panel_mask(panel, lakes_only):
    r0, r1 = int(math.ceil(panel.yt)) + 2, int(panel.yb) - 1
    c0, c1 = int(math.ceil(panel.x0)) + 2, int(panel.x1) - 1
    sub = panel.img[r0:r1, c0:c1]
    water = classify(sub, lakes_only)
    water = fill_labels(sub, water)
    m = clean(water, panel.kmpp)
    return m, (r0, c0)


def fill_labels(img, water):
    """White label text printed over water counts as water.

    A component of near-white pixels becomes water when at least 60 % of the
    pixels on its one-pixel rim are water; text over land stays land.
    """
    white = img.min(axis=2) > 170
    lab, n = ndimage.label(ndimage.binary_dilation(white))
    if n == 0:
        return water
    rim = ndimage.binary_dilation(lab > 0) & ~(lab > 0)
    rim_lab = ndimage.grey_dilation(lab, size=3) * rim
    tot = np.bincount(rim_lab.ravel(), minlength=n + 1)
    wet = np.bincount(rim_lab.ravel(), weights=water.ravel(), minlength=n + 1)
    frac = np.divide(wet, tot, out=np.zeros(n + 1), where=tot > 0)
    ok = frac >= 0.6
    ok[0] = False
    return water | ok[lab]


# Seeds in deep basins, lon/lat in the registration frame.  A seed selects the
# water component within 30 km of it; seeds sharing a component are merged.
SEEDS = {
    "west": (5.5, 39.5),        # Algero-Provencal abyssal plain
    "tyrrhenian": (12.5, 39.8),
    "ionian": (18.5, 35.0),
    "herodotus": (27.5, 33.6),
    "levant": (31.0, 33.6),
}
WEST_KEYS = ("west", "tyrrhenian")
EAST_KEYS = ("ionian", "herodotus", "levant")

ART = "García-Castellanos et al. 2025, Sci. Adv. 11:eads9752"
STAGES = [
    {
        "id": "msc-initial-full", "source": "movie", "frame": 0, "lakesOnly": False,
        "labelEn": "Full basin on the model's initial surface",
        "labelZh": "模型初始地形上的满盆",
        "ageMa": 5.552, "levelM": 0, "levelWestM": 0, "levelEastM": 0,
        "seedLevels": {k: 0 for k in SEEDS},
        "levelSource": f"{ART}, movie S1 frame labelled -5.552 My; 0 m is the present-sea-level datum of the reconstruction",
        "levelNote": "Below-datum area of the initial palaeotopography connected to the Mediterranean (Gibraltar and Dardanelles cut). "
                     "It is the drawing of the starting surface at 0 m, not a dated shoreline observation.",
    },
    {
        "id": "msc-first-lowstand", "source": "fig1", "panel": "top", "frame": 26, "lakesOnly": True,
        "labelEn": "First dry lowstand after isolation",
        "labelZh": "隔绝后首次干旱低水位",
        "ageMa": 5.546, "levelM": None, "levelWestM": -1795, "levelEastM": -1664,
        "seedLevels": {"west": -1795, "tyrrhenian": -1771, "ionian": -1664, "herodotus": -1664, "levant": -1664},
        "levelSource": f"{ART}, text and Fig. 1 (west -1795 m, east -1664 m); Tyrrhenian -1771 m read from movie S1 frame -5.546 My",
        "levelNote": "Separate endorheic lakes. Smaller marginal lakes (Adriatic about -677 m, Sicily channel about -689 m, "
                     "Aegean about -217 m and -432 m in movie S1) are not included.",
    },
    {
        "id": "msc-last-highstand", "source": "fig1", "panel": "middle", "frame": 256, "lakesOnly": True,
        "labelEn": "Last Lago-Mare highstand",
        "labelZh": "最后一次湖海期高水位",
        "ageMa": 5.352, "levelM": -222, "levelWestM": -222, "levelEastM": -222,
        "seedLevels": {k: -222 for k in SEEDS},
        "levelSource": f"{ART}, text and Fig. 1 (-222 m)",
        "levelNote": "One lake joins the western and eastern basins across the Sicily sill.",
    },
    {
        "id": "msc-last-lowstand", "source": "fig1", "panel": "bottom", "frame": 312, "lakesOnly": True,
        "labelEn": "Last lowstand before the Zanclean reflooding",
        "labelZh": "赞克尔再灌前最后低水位",
        "ageMa": 5.338, "levelM": None, "levelWestM": -864, "levelEastM": -489,
        "seedLevels": {"west": -864, "tyrrhenian": -864, "ionian": -489, "herodotus": -489, "levant": -489},
        "levelSource": f"{ART}, Fig. 1 bottom panel (west annotation -864 m, eastern lake label -489 m)",
        "levelNote": "Movie S1 at the frame labelled -5.338 My prints -455 m for the eastern lake and -575 m near the Sicily channel, "
                     "so the published figure and the movie differ by tens to hundreds of metres.",
    },
    {
        "id": "msc-post-reflooding", "source": "movie", "frame": 357, "lakesOnly": False,
        "labelEn": "Model surface after the Zanclean reflooding",
        "labelZh": "赞克尔再灌后的模型地形",
        "ageMa": 5.328, "levelM": 0, "levelWestM": 0, "levelEastM": 0,
        "seedLevels": {k: 0 for k in SEEDS},
        "levelSource": f"{ART}, movie S1 frame labelled -5.328 My (basin redrawn as sea from -5.336 My)",
        "levelNote": "Eroded and isostatically adjusted model surface at the 0 m datum (Gibraltar and Dardanelles cut). "
                     "The reflooding itself is not simulated by this model.",
    },
]

# Straits where the datum stages are cut so that the Atlantic and the
# Paratethys/Black Sea depression are not counted as Mediterranean water.
CUTS = {
    "gibraltar": ((-5.6, 35.2), (-5.6, 36.6)),
    "dardanelles": ((26.35, 39.7), (26.35, 40.9)),
}
SIMPLIFY_KM = 4.0


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def apply_cuts(mask, panel, origin):
    out = mask.copy().astype(np.uint8)
    for a, b in CUTS.values():
        pts = []
        for lon, lat in (a, b):
            x, y = lonlat_to_km(lon, lat)
            c, r = panel.km_to_px(x, y)
            pts.append((int(round(c - origin[1])), int(round(r - origin[0]))))
        cv2.line(out, pts[0], pts[1], 0, thickness=3)
    return out.astype(bool)


def stage_components(panel, lakes_only):
    """Return [(seed names, shapely lon/lat geometry)] for each seeded component."""
    mask, origin = panel_mask(panel, lakes_only)
    if not lakes_only:
        mask = ndimage.binary_opening(mask, iterations=3)   # break river and canal links
        mask = apply_cuts(mask, panel, origin)
    lab, picked = components_at(mask, panel, origin, SEEDS)
    stage_components.last = (lab, picked, origin)
    groups: dict[int, list[str]] = {}
    for name in SEEDS:
        cid = picked.get(name)
        if cid:
            groups.setdefault(cid, []).append(name)
    comps = []
    for cid, names in groups.items():
        g = vectorize(lab == cid, panel, origin, SIMPLIFY_KM)
        if g is not None:
            comps.append((names, g))
    return comps, picked


# Sea colour classes of the movie S1 colour bar (RGB sampled at the bar centre).
# Code -> (RGB, upper bound m, lower bound m); code 6 is the off-scale navy.
BATHY_CLASSES = {
    1: ((60, 198, 254), 0, -500),
    2: ((0, 147, 255), -500, -1000),
    3: ((0, 100, 250), -1000, -1500),
    4: ((2, 50, 230), -1500, -2000),
    5: ((0, 20, 148), -2000, -2500),
    6: ((0, 0, 112), -2500, None),
}
# Lake fills and river lines as rendered in the frames (RGB); never sea.
REJECT_RGB = [(0, 64, 248), (32, 104, 248), (0, 40, 248), (0, 0, 255)]
NODATA = 255


def write_grid(frame0):
    """Binned depth of the model's initial surface, on the 10 km model grid.

    Pixels of the Mediterranean datum component are matched to the nearest
    colour-bar class; contour lines and labels take the class of the nearest
    classified pixel; each 10 km cell takes the majority class of its pixels.
    """
    panel = movie_panel(frame0, "movie-0")
    stage_components(panel, False)
    lab, picked, origin = stage_components.last
    med = np.isin(lab, [v for v in picked.values() if v])
    r0, c0 = origin
    code, sea = datum_classes(frame0[r0:r0 + med.shape[0], c0:c0 + med.shape[1]])
    good = med & sea
    idx = ndimage.distance_transform_edt(~good, return_distances=False, return_indices=True)
    code = code[idx[0], idx[1]]
    code[~med] = 0
    # 600 x 300 cells of 10 km; pixel centres -> km -> cell
    rows, cols = np.indices(med.shape)
    x, y = panel.px_to_km(cols + c0, rows + r0)
    ci = np.clip((x // 10).astype(int), 0, 599)
    ri = np.clip(((3000 - y) // 10).astype(int), 0, 299)
    counts = np.zeros((300, 600, 7), np.int32)
    np.add.at(counts, (ri, ci, code), 1)
    sea_votes = counts[..., 1:].sum(-1)
    grid = np.where(sea_votes * 2 >= counts.sum(-1), np.argmax(counts[..., 1:], -1) + 1, NODATA).astype(np.uint8)
    grid[counts.sum(-1) == 0] = NODATA
    (PACK / "grids").mkdir(parents=True, exist_ok=True)
    png = PACK / "grids" / "initial-depth-classes.png"
    cv2.imwrite(str(png), grid, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    cells = {str(k): int((grid == k).sum()) for k in BATHY_CLASSES}
    meta = {
        "file": "grids/initial-depth-classes.png",
        "sha256": sha256(png),
        "encoding": "8-bit greyscale PNG, row 0 = north edge; value = depth class code; 255 = outside the Mediterranean below-datum area",
        "classes": {str(k): {"topM": v[1], "bottomM": v[2]} for k, v in BATHY_CLASSES.items()},
        "width": 600, "height": 300, "cellModelKm": 10,
        "cellNote": "model kilometres of the TISC grid; on the globe a cell spans cellDeg (about 10.2 km east-west by 9.7 km north-south at 38 N)",
        "bounds": {"west": LON_W, "east": LON_E, "south": LAT_S, "north": LAT_N},
        "cellDeg": {"lon": (LON_E - LON_W) / 600, "lat": (LAT_N - LAT_S) / 300},
        "datum": "present sea level of the reconstruction (m); intervals are the colour-bar bins of movie S1",
        "represents": "initial palaeotopography of TISC model M0 at 5.55 Ma (movie S1 frame printed -5.552 My), "
                      "binned to 500 m; a model reconstruction, not a measured palaeo-DEM",
        "cellCounts": cells,
    }
    return meta


def basin_of(names):
    w = any(n in WEST_KEYS for n in names)
    e = any(n in EAST_KEYS for n in names)
    return "connected" if w and e else ("west" if w else "east")


def iou(a, b):
    inter = geom_area_km2_any(a.intersection(b))
    uni = geom_area_km2_any(a.union(b))
    return inter / uni if uni else None


def geom_area_km2_any(g):
    if g.is_empty:
        return 0.0
    if g.geom_type in ("Polygon", "MultiPolygon"):
        return geom_area_km2(g)
    return sum(geom_area_km2(q) for q in g.geoms if q.geom_type in ("Polygon", "MultiPolygon"))


def main():
    frames, nframes = movie_frames({s["frame"] for s in STAGES})
    assert nframes == 358, nframes
    fig = cv2.imread(str(RAW / "figs" / "sciadv.ads9752-f1.jpg"))
    (PACK / "stages").mkdir(parents=True, exist_ok=True)
    stages_out = []
    for st in STAGES:
        panel = (fig1_panel(fig, st["panel"]) if st["source"] == "fig1"
                 else movie_panel(frames[st["frame"]], f"movie-{st['frame']}"))
        comps, picked = stage_components(panel, st["lakesOnly"])
        features = []
        for names, g in sorted(comps, key=lambda c: list(SEEDS).index(c[0][0])):
            level = st["seedLevels"][names[0]]
            features.append({
                "type": "Feature",
                "properties": {
                    "stage": st["id"], "basin": basin_of(names), "seeds": names, "levelM": level,
                    "ageMa": st["ageMa"], "areaKm2": round(geom_area_km2(g)),
                    "kind": "model-lake" if st["lakesOnly"] else "model-water-at-datum",
                },
                "geometry": round_geom(g),
            })
        rel = f"stages/{st['id']}.geojson"
        fc = {"type": "FeatureCollection", "features": features}
        (PACK / rel).write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        entry = {k: st[k] for k in ("id", "labelEn", "labelZh", "levelM", "ageMa")}
        entry.update({
            "file": rel, "levelWestM": st["levelWestM"], "levelEastM": st["levelEastM"],
            "levelSource": st["levelSource"], "levelNote": st["levelNote"],
            "areaKm2": {f["properties"]["basin"] + ":" + "+".join(f["properties"]["seeds"]): f["properties"]["areaKm2"]
                        for f in features},
            "trace": ({"figure": "Fig. 1", "panel": st["panel"], "kmPerPixel": round(panel.kmpp, 2)}
                      if st["source"] == "fig1" else
                      {"movie": "S1", "frameIndex": st["frame"], "kmPerPixel": round(panel.kmpp, 2)}),
            "sha256": sha256(PACK / rel),
        })
        if st["source"] == "fig1":
            mcomps, _ = stage_components(movie_panel(frames[st["frame"]], "movie"), True)
            a = unary_union([g for _, g in comps])
            b = unary_union([g for _, g in mcomps])
            entry["crossCheck"] = {"against": f"movie S1 frame index {st['frame']}", "iou": round(iou(a, b), 3),
                                   "areaFigureKm2": round(geom_area_km2_any(a)),
                                   "areaMovieKm2": round(geom_area_km2_any(b))}
        stages_out.append(entry)
        print(st["id"], json.dumps(entry["areaKm2"]), entry.get("crossCheck", {}).get("iou"), flush=True)
    (WORK / "stages.json").write_text(json.dumps(stages_out, ensure_ascii=False, indent=2), encoding="utf-8")
    grid = write_grid(frames[0])
    print("grid cells", grid["cellCounts"], flush=True)
    write_index(stages_out, grid)


def write_index(stages_out, grid):
    meta = json.loads((Path(__file__).resolve().parent / "meta.json").read_text(encoding="utf-8"))
    georef = {k: GEOREF[k] for k in ("method", "lonWest", "lonEast", "latSouth", "latNorth",
                                       "trimmedMeanKm", "medianKm", "p80Km", "bootstrap", "control")}
    index = {
        "schema": "orbcraft.paleo.messinian/1",
        "coordinates": "body-fixed east-positive longitude, north-positive latitude, degrees (Earth); "
                       "levels in metres relative to the present-sea-level datum used by each source",
        **{k: meta[k] for k in ("title", "sourceUrl", "credit", "license")},
        "stages": stages_out,
        "grids": [grid],
        "constraints": meta["constraints"],
        "registration": georef,
        "uncertainty": meta["uncertainty"],
        "sources": meta["sources"],
        "limitations": meta["limitations"],
        "generator": "tools/paleo/messinian/extract.py",
    }
    (PACK / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
