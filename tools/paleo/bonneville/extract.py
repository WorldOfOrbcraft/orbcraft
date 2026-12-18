"""Build the Lake Bonneville water-history pack from the downloaded open inputs.

Stages (see public/packs/paleo/bonneville/README.md for the evidence behind each):
  bonneville-highstand  UGRC "Utah Historic Lake Bonneville" polygon (Chen & Maloof 2017 shoreline
                        polylines).  Only simplified (Douglas-Peucker, 10 m) to fit the 4 MB file cap.
  provo-stage           Lake extent at 15 ka from the Austermann et al. (2019) glacial-isostatic
                        model: lake level curve minus the model's palaeotopography (modern surface
                        minus the modelled rebound), traced at sub-cell resolution.
  great-salt-lake-2016  UGRC Great Salt Lake water polygons from the autumn-2016 LiDAR project,
                        a dated modern reference only.

Usage (after tools/paleo/bonneville/fetch.py):
  python -I tools/paleo/bonneville/extract.py
Writes public/packs/paleo/bonneville/{index.json,stages/*.geojson} and
.local/paleo/bonneville/work/extract-report.json.  Then run verify.py.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import scipy.io as sio
import shapely
from scipy import ndimage as ndi
from shapely import transform
from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contourpy  # noqa: E402
from common import (EARTH_RADIUS_M, KX, KY, PACK, RAW, WORK, dump_json, geometry_area_km2,  # noqa: E402
                    load_json, rfc7946_geometry, sha256, shapely_from_geojson)

MAT = RAW / "zenodo" / "LakeBonneville_NAICE_l20.ump02p25.lmp5VM5.mat"
MAX_BYTES = 4 * 1024 * 1024
HIGHSTAND_TOL_M = 10.0   # Douglas-Peucker tolerance for the 1.2 M-vertex UGRC polygon
GSL_TOL_M = 5.0
MIN_PART_KM2 = 10.0      # model components below ~4 grid cells are dropped
MODEL_KA = 15.0          # Provo stage time slice (Austermann et al. 2019 compare Provo at 15 ka)
DIGITS = 5               # ~1 m


def from_plane(geom):
    return transform(geom, lambda a: np.c_[a[:, 0] / KX, a[:, 1] / KY])


def simplify_lonlat(geom_lonlat, tol_m: float):
    """Topology-preserving Douglas-Peucker in a local metric plane; input is not modified."""
    plane = shapely_from_geojson(shapely.geometry.mapping(geom_lonlat), plane=True)
    return from_plane(plane.simplify(tol_m, preserve_topology=True))


def level_curve(mat) -> tuple[np.ndarray, np.ndarray]:
    lc = np.asarray(mat["lake_level"], float)
    order = np.argsort(lc[:, 0])
    return lc[order, 0], lc[order, 1]


def model_extent(mat, t_ka: float):
    """Water polygon at `t_ka` from the GIA model, sub-cell shoreline.

    water = {palaeotopography < lake level}, restricted to the model's own lake mask (`lake` > 0)
    grown by one cell so the sub-cell shoreline is not clipped, then components below
    MIN_PART_KM2 dropped.  Returns (shapely geometry in lon/lat, level_m, info).
    """
    t = np.asarray(mat["time_lake"], float).ravel()
    i = int(np.argmin(abs(t - t_ka)))
    assert abs(t[i] - t_ka) < 1e-6, (t_ka, t[i])
    lt, lv = level_curve(mat)
    level = float(np.interp(t_ka, lt, lv))
    lat = np.asarray(mat["LATT"], float)
    lon = np.asarray(mat["LONT"], float) - 360.0
    xs, ys = lon[0, :], lat[:, 0]
    topo = np.asarray(mat["topo_lake"][:, :, i], float)
    lake = np.asarray(mat["lake"][:, :, i], float)
    region = np.isfinite(lake) & (lake > 0)
    grown = ndi.binary_dilation(region, structure=np.ones((3, 3)), iterations=1)
    pts, offs = contourpy.contour_generator(xs, ys, level - topo,
                                            fill_type=contourpy.FillType.OuterOffset).filled(0.0, np.inf)
    polys = [Polygon(p[o[0]:o[1]], [p[o[k]:o[k + 1]] for k in range(1, len(o) - 1)]).buffer(0)
             for p, o in zip(pts, offs)]
    dx, dy = abs(xs[1] - xs[0]) / 2, abs(ys[1] - ys[0]) / 2
    ii, jj = np.where(grown)
    cells = unary_union(shapely.box(xs[jj] - dx, ys[ii] - dy, xs[jj] + dx, ys[ii] + dy))
    water = unary_union(polys).intersection(cells)
    parts = list(water.geoms) if hasattr(water, "geoms") else [water]
    kept, dropped = [], []
    for p in parts:
        a = geometry_area_km2(shapely.geometry.mapping(p))
        (kept if a >= MIN_PART_KM2 else dropped).append((a, p))
    geom = MultiPolygon([p for _, p in kept]) if len(kept) > 1 else kept[0][1]
    info = {
        "modelTimeKa": float(t[i]),
        "gridCells": [int(lat.shape[0]), int(lat.shape[1])],
        "cellDegrees": [float(abs(ys[1] - ys[0])), float(abs(xs[1] - xs[0]))],
        "droppedParts": len(dropped),
        "droppedAreaKm2": round(sum(a for a, _ in dropped), 2),
        "keptParts": len(kept),
        "modelLakeVolumeKm3": float(np.asarray(mat["lake_volume"], float).ravel()[i]),
    }
    return geom, level, info


def feature(geom_lonlat, props: dict):
    return {"type": "Feature", "properties": props, "geometry": rfc7946_geometry(geom_lonlat, DIGITS)}


def write_stage(name: str, features: list[dict]) -> dict:
    fc = {"type": "FeatureCollection", "features": features}
    path = PACK / "stages" / f"{name}.geojson"
    dump_json(path, fc)
    size = path.stat().st_size
    assert size < MAX_BYTES, f"{name} is {size} bytes"
    area = sum(geometry_area_km2(f["geometry"]) for f in features)
    nverts = sum(len(r) for f in features
                 for p in ([f["geometry"]["coordinates"]] if f["geometry"]["type"] == "Polygon"
                           else f["geometry"]["coordinates"]) for r in p)
    for f in features:
        assert shape(f["geometry"]).is_valid, f"{name}: invalid geometry after rounding"
    return {"file": f"stages/{name}.geojson", "sha256": sha256(path), "bytes": size,
            "areaKm2": round(area), "vertices": nverts}


def main():
    report: dict = {}
    mat = sio.loadmat(MAT, variable_names=["lake", "topo_lake", "time_lake", "lake_level", "lake_volume",
                                           "LATT", "LONT"])
    lt, lv = level_curve(mat)
    level18 = float(np.interp(18.0, lt, lv))
    flood_level = float(np.interp(17.9, lt, lv)) if 17.9 in lt else None

    # --- 1. highstand: UGRC polygon ------------------------------------------------------------
    raw = load_json(RAW / "ugrc/HistoricLakeBonneville.geojson")
    g = raw["features"][0]["geometry"]
    raw_geom = shape(g)
    simp = simplify_lonlat(raw_geom, HIGHSTAND_TOL_M)
    s1 = write_stage("bonneville-highstand", [feature(simp, {
        "stage": "bonneville-highstand",
        "source": "UGRC Utah Historic Lake Bonneville (Chen & Maloof 2017)",
        "geometry": "observed high-shoreline outline, as deformed today; Douglas-Peucker 10 m"})])
    report["bonneville-highstand"] = {**s1, "rawVertices": int(shapely.get_num_coordinates(raw_geom)),
                                      "rawRings": 1 + len(g["coordinates"]) - 1,
                                      "rawAreaKm2": round(geometry_area_km2(g), 1), "toleranceM": HIGHSTAND_TOL_M}

    # --- 2. Provo: GIA model --------------------------------------------------------------------
    provo, level15, info = model_extent(mat, MODEL_KA)
    s2 = write_stage("provo-stage", [feature(provo, {
        "stage": "provo-stage",
        "source": "Austermann et al. 2019 GIA model output (Zenodo 10.5281/zenodo.3576251)",
        "geometry": "model reconstruction at 15 ka: lake level minus rebound-corrected palaeotopography"})])
    report["provo-stage"] = {**s2, **info, "levelM": level15}

    # --- 3. modern Great Salt Lake -------------------------------------------------------------
    gsl = load_json(RAW / "ugrc/GSLWaterLevel2016.geojson")
    gfeats = []
    for f in gsl["features"]:
        p = f["properties"]
        gfeats.append(feature(simplify_lonlat(shape(f["geometry"]), GSL_TOL_M), {
            "stage": "great-salt-lake-2016", "arm": p["lake_arm"],
            "elevationM": p["elev_m"], "elevationFt": p["elev_ft"]}))
    s3 = write_stage("great-salt-lake-2016", gfeats)
    report["great-salt-lake-2016"] = {**s3, "armsKm2": {
        f["properties"]["arm"]: round(geometry_area_km2(f["geometry"]), 1) for f in gfeats}}

    report["levels"] = {"highstand18kaM": level18, "provo15kaM": level15, "afterFloodM": flood_level}
    dump_json(WORK / "extract-report.json", report, indent=2)
    print(json.dumps(report, indent=2))
    print("stages written; now run tools/paleo/bonneville/index.py")


if __name__ == "__main__":
    main()
