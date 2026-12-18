"""Fit the unknown map projection of the TISC model grid (km) to lon/lat.

The paper states a rectangular 10 km grid but not its projection.  We register
the 0 m shoreline of the model's initial reconstruction (movie S1 frame 0,
-5.552 Myr) against the present Natural Earth 1:50m coastline.  The present
coastline is used only as a positional control; none of its geometry enters
the output.  A trimmed chamfer distance tolerates real palaeo differences
(Po plain, Nile delta, Paratethys lakes, the restored African rotation).

Usage: python -I tools/paleo/messinian/georef.py
Writes .local/paleo/messinian/work/georef.json
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy import ndimage, optimize

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CROP, KM_PER_PX, RAW, WORK, px_to_km, water_masks  # noqa: E402

R_KM = 6371.0088


# --- spherical projections, lon/lat degrees -> km before similarity transform
def proj(kind: str, lon, lat, lon0, lat0, extra=0.0):
    lam = np.radians(lon - lon0)
    phi = np.radians(lat)
    phi0 = math.radians(lat0)
    if kind == "equirectangular":
        return R_KM * lam * math.cos(phi0), R_KM * (phi - phi0)
    if kind == "mercator":
        k = math.cos(phi0)
        y = np.log(np.tan(math.pi / 4 + phi / 2)) - math.log(math.tan(math.pi / 4 + phi0 / 2))
        return R_KM * k * lam, R_KM * k * y
    if kind == "transverse_mercator":
        b = np.cos(phi) * np.sin(lam)
        x = 0.5 * R_KM * np.log((1 + b) / (1 - b))
        y = R_KM * (np.arctan2(np.tan(phi), np.cos(lam)) - phi0)
        return x, y
    cosc = math.sin(phi0) * np.sin(phi) + math.cos(phi0) * np.cos(phi) * np.cos(lam)
    X = np.cos(phi) * np.sin(lam)
    Y = math.cos(phi0) * np.sin(phi) - math.sin(phi0) * np.cos(phi) * np.cos(lam)
    if kind == "azimuthal_equidistant":
        c = np.arccos(np.clip(cosc, -1, 1))
        k = np.where(c > 1e-12, c / np.sin(np.maximum(c, 1e-12)), 1.0)
        return R_KM * k * X, R_KM * k * Y
    if kind == "lambert_azimuthal_equal_area":
        k = np.sqrt(2 / (1 + cosc))
        return R_KM * k * X, R_KM * k * Y
    if kind == "stereographic":
        k = 2 / (1 + cosc)
        return R_KM * k * X, R_KM * k * Y
    if kind == "lambert_conformal_conic":
        p1, p2 = math.radians(lat0 - extra), math.radians(lat0 + extra)
        if abs(p1 - p2) < 1e-6:
            n = math.sin(p1)
        else:
            n = math.log(math.cos(p1) / math.cos(p2)) / math.log(
                math.tan(math.pi / 4 + p2 / 2) / math.tan(math.pi / 4 + p1 / 2))
        F = math.cos(p1) * math.tan(math.pi / 4 + p1 / 2) ** n / n
        rho = R_KM * F / np.tan(math.pi / 4 + phi / 2) ** n
        rho0 = R_KM * F / math.tan(math.pi / 4 + phi0 / 2) ** n
        return rho * np.sin(n * lam), rho0 - rho * np.cos(n * lam)
    raise ValueError(kind)


KINDS = ["equirectangular", "mercator", "transverse_mercator", "azimuthal_equidistant",
         "lambert_azimuthal_equal_area", "stereographic", "lambert_conformal_conic"]


def first_frame():
    cap = cv2.VideoCapture(str(RAW / "movies" / "ads9752_movie_s1.mp4"))
    ok, f = cap.read()
    assert ok and f.shape == (2242, 2312, 3), "movie S1 frame 0 not readable"
    return f


def model_coast(f):
    sea = water_masks(f)["sea"]
    sea = ndimage.binary_closing(sea, iterations=2)          # erase contour lines
    sea = ndimage.binary_opening(sea, iterations=1)          # erase river lines
    lab, _ = ndimage.label(sea)
    sizes = np.bincount(lab.ravel())
    sizes[0] = 0
    keep = np.isin(lab, np.where(sizes > 4000)[0])           # large water bodies only
    edge = keep ^ ndimage.binary_erosion(keep)
    rows, cols = np.nonzero(edge)
    return keep, edge, rows + CROP[0].start, cols + CROP[1].start


def modern_coast(path: Path, box=(-12, 66, 18, 52.5), step_km=10.0):
    pts = []
    for feat in json.loads(path.read_text(encoding="utf-8"))["features"]:
        g = feat["geometry"]
        lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        for line in lines:
            a = np.asarray(line, float)
            for p, q in zip(a[:-1], a[1:]):
                d = math.hypot((q[0] - p[0]) * math.cos(math.radians(p[1])), q[1] - p[1]) * 111.2
                n = max(1, int(d / step_km))
                for t in np.arange(n) / n:
                    pts.append(p + (q - p) * t)
    pts = np.asarray(pts)
    m = (pts[:, 0] > box[0]) & (pts[:, 0] < box[1]) & (pts[:, 1] > box[2]) & (pts[:, 1] < box[3])
    return pts[m]


def main_compare():
    frame = "movie S1 frame index 0"
    keep, edge, er, ec = model_coast(first_frame())
    dist = ndimage.distance_transform_edt(~edge) * KM_PER_PX     # km to model coast
    h, w = edge.shape
    coast = modern_coast(RAW / "ne" / "ne_50m_coastline.geojson")
    trim = 0.6

    def to_px(xk, yk):
        col = xk / KM_PER_PX
        row = (3000.0 - yk) / KM_PER_PX
        # model km -> crop pixel index (crop origin is axis + border offset)
        col = col + (155.0 - CROP[1].start)
        row = row + (94.5 - CROP[0].start)
        return col, row

    def forward(params, kind, lon, lat):
        if kind == "lonlat_affine":
            a, b, c, d_, e, f_ = params
            return a * lon + b * lat + c, d_ * lon + e * lat + f_
        lon0, lat0, tx, ty, s, th, extra = params
        x, y = proj(kind, lon, lat, lon0, lat0, extra)
        cth, sth = math.cos(th), math.sin(th)
        return s * (cth * x - sth * y) + tx, s * (sth * x + cth * y) + ty

    def cost(params, kind, ret=False):
        xk, yk = forward(params, kind, coast[:, 0], coast[:, 1])
        col, row = to_px(xk, yk)
        inside = (col >= 0) & (col < w - 1) & (row >= 0) & (row < h - 1)
        d = np.full(len(col), 400.0)
        d[inside] = ndimage.map_coordinates(dist, [row[inside], col[inside]], order=1)
        d = np.minimum(d, 400.0)
        if ret:
            return d, inside
        ds = np.sort(d)
        k = int(len(ds) * trim)
        penalty = 0.02 * (len(d) - inside.sum()) / len(d) * 400
        if kind != "lonlat_affine":
            penalty += 1000 * max(0.0, abs(params[4] - 1) - 0.15)
        return float(np.mean(ds[:k])) + penalty

    def summarize(kind, x, fun, names):
        d, inside = cost(x, kind, ret=True)
        di = np.sort(d[inside])
        return {"kind": kind, "params": dict(zip(names, map(float, x))), "trimmedMeanKm": fun,
                "medianKm": float(np.median(di)), "p60Km": float(di[int(len(di) * 0.6)]),
                "p80Km": float(di[int(len(di) * 0.8)]), "controlPoints": int(len(d)),
                "insideFraction": float(inside.mean())}

    names = ["lon0", "lat0", "tx", "ty", "scale", "rotation", "extra"]
    results = []
    for kind in KINDS:
        best = None
        for lon0 in (20.0, 25.0, 30.0):
            for lat0 in (36.0, 40.0, 44.0):
                # translation guess: Gibraltar ~ (400 km, 1230 km)
                x, y = proj(kind, np.array([-5.6]), np.array([36.0]), lon0, lat0, 8.0)
                p0 = [lon0, lat0, 400 - x[0], 1230 - y[0], 1.0, 0.0, 8.0]
                r = optimize.minimize(cost, p0, args=(kind,), method="Nelder-Mead",
                                      options={"maxiter": 6000, "xatol": 1e-4, "fatol": 1e-4})
                if best is None or r.fun < best.fun:
                    best = r
        res = summarize(kind, best.x, best.fun, names)
        print(json.dumps(res), flush=True)
        results.append(res)
    # general affine in lon/lat, seeded from the best projected fit
    seed = min(results, key=lambda r: r["trimmedMeanKm"])
    glon, glat = np.meshgrid(np.linspace(-10, 60, 15), np.linspace(25, 50, 8))
    gx, gy = forward([seed["params"][n] for n in names], seed["kind"], glon.ravel(), glat.ravel())
    A = np.c_[glon.ravel(), glat.ravel(), np.ones(glon.size)]
    cx = np.linalg.lstsq(A, gx, rcond=None)[0]
    cy = np.linalg.lstsq(A, gy, rcond=None)[0]
    best = None
    for _ in range(3):
        p0 = list(cx) + list(cy) if best is None else best.x
        r = optimize.minimize(cost, p0, args=("lonlat_affine",), method="Nelder-Mead",
                              options={"maxiter": 12000, "xatol": 1e-5, "fatol": 1e-5})
        best = r if best is None or r.fun < best.fun else best
    res = summarize("lonlat_affine", best.x, best.fun, ["a", "b", "c", "d", "e", "f"])
    print(json.dumps(res), flush=True)
    results.append(res)
    results.sort(key=lambda r: r["trimmedMeanKm"])
    return {"frame": frame, "trimFraction": trim,
            "kmPerPixel": KM_PER_PX, "candidates": results}


def plate_carree(argv):
    """Final registration: the panel is a linear lon/lat grid (best family above).

    Parameters are the lon/lat of the panel edges.  A 3 x 3 degree block
    bootstrap of the control coastline gives the registration spread.
    """
    keep, edge, _, _ = model_coast(first_frame())
    dist = ndimage.distance_transform_edt(~edge) * KM_PER_PX
    h, w = edge.shape
    coast = modern_coast(RAW / "ne" / "ne_50m_coastline.geojson")
    trim = 0.6

    def dists(p, pts):
        l0, l1, b0, b1 = p
        xk = (pts[:, 0] - l0) / (l1 - l0) * 6000.0
        yk = (pts[:, 1] - b0) / (b1 - b0) * 3000.0
        col = xk / KM_PER_PX + (155.0 - CROP[1].start)
        row = (3000.0 - yk) / KM_PER_PX + (94.5 - CROP[0].start)
        ins = (col >= 0) & (col < w - 1) & (row >= 0) & (row < h - 1)
        d = np.full(len(col), 400.0)
        d[ins] = ndimage.map_coordinates(dist, [row[ins], col[ins]], order=1)
        return np.minimum(d, 400.0), ins

    def cost(p, pts):
        d, _ = dists(p, pts)
        ds = np.sort(d)
        return float(ds[: int(len(ds) * trim)].mean())

    def fit(pts, p0):
        best = None
        for _ in range(2):
            r = optimize.minimize(cost, p0 if best is None else best.x, args=(pts,), method="Nelder-Mead",
                                  options={"maxiter": 4000, "xatol": 1e-5, "fatol": 1e-5})
            best = r if best is None or r.fun < best.fun else best
        return best

    p0 = [-9.95, 60.09, 25.28, 51.36]
    best = fit(coast, p0)
    d, ins = dists(best.x, coast)
    rng = np.random.default_rng(20261217)
    tiles = np.floor(coast[:, 0] / 3).astype(int) * 1000 + np.floor(coast[:, 1] / 3).astype(int)
    uniq = np.unique(tiles)
    boot = []
    for _ in range(40):
        pick = rng.choice(uniq, size=len(uniq), replace=True)
        pts = np.concatenate([coast[tiles == t] for t in pick])
        boot.append(fit(pts, best.x).x)
    boot = np.asarray(boot)
    # displacement of a grid of points between the best fit and each bootstrap fit
    gx, gy = np.meshgrid(np.linspace(0, 6000, 25), np.linspace(0, 3000, 13))

    def inv(p, x, y):
        l0, l1, b0, b1 = p
        return l0 + x / 6000 * (l1 - l0), b0 + y / 3000 * (b1 - b0)

    lon_b, lat_b = inv(best.x, gx, gy)
    disp = []
    for q in boot:
        lo, la = inv(q, gx, gy)
        dx = (lo - lon_b) * 111.195 * np.cos(np.radians(lat_b))
        dy = (la - lat_b) * 111.195
        disp.append(np.hypot(dx, dy))
    disp = np.asarray(disp)
    di = np.sort(d[ins])
    out = {
        "method": "plate carree: lon = lonWest + xKm/6000*(lonEast-lonWest), lat = latSouth + yKm/3000*(latNorth-latSouth)",
        "frame": "movie S1 frame index 0 (printed -5.552 My), initial reconstruction",
        "control": "Natural Earth 1:50m coastline, 10 km sampling, box 12W-66E 18N-52.5N; positional control only",
        "trimFraction": trim,
        "lonWest": float(best.x[0]), "lonEast": float(best.x[1]),
        "latSouth": float(best.x[2]), "latNorth": float(best.x[3]),
        "trimmedMeanKm": float(best.fun), "medianKm": float(np.median(di)),
        "p80Km": float(di[int(len(di) * 0.8)]), "controlPoints": int(len(coast)),
        "bootstrap": {"replicates": len(boot), "blockDeg": 3, "seed": 20261217,
                      "paramStd": dict(zip(["lonWest", "lonEast", "latSouth", "latNorth"],
                                            map(float, boot.std(axis=0)))),
                      "displacementKmP50": float(np.percentile(disp.max(axis=(1, 2)), 50)),
                      "displacementKmP95": float(np.percentile(disp.max(axis=(1, 2)), 95))},
        "kmPerPixel": KM_PER_PX,
    }
    WORK.mkdir(parents=True, exist_ok=True)
    (WORK / "georef.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    if "--compare" in sys.argv:
        r = main_compare()
        (WORK / "georef-compare.json").write_text(json.dumps(r, indent=2), encoding="utf-8")
    else:
        plate_carree(sys.argv)
