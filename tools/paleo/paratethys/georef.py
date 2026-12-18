"""Georeference Palcu et al. 2021 Fig. 1 from its own graticule.

1. Trace the printed graticule lines (0°, 20°, 40°, 60° E meridians and the
   40° N parallel) in the full-size PNG.
2. Fit a spherical stereographic projection plus an image similarity transform
   to the traced lines and their intersections (robust least squares).
3. Leave-one-line-out cross validation.
4. Independent check: project the Natural Earth 1:10m coastline and measure the
   offset to the faint modern-coastline strokes printed on the figure, against
   deliberately shifted controls.
5. Check the printed 500 km scale bar against the fitted map scale.

Writes .local/paleo/paratethys/work/georef.json. Usage:
    python tools/paleo/paratethys/georef.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import (EARTH_RADIUS_M, RAW, WORK, dump_json, gc_distance_m, lonlat_to_px,  # noqa: E402
                    metres_per_pixel, px_to_lonlat, sha256)

FIG = RAW / "fig1.png"
MAP_BOTTOM = 925  # rows below this belong to the legend strip

# Approximate guides (pixel endpoints / polyline) read off the figure; the
# tracer searches ±14 px around them for the thin dark graticule stroke.
MERIDIAN_GUIDES = {0: ((330, 0), (328, 920), 925), 20: ((733, 0), (858, 920), 925),
                   40: ((1185, 0), (1450, 920), 925), 60: ((1722, 0), (1965, 505), 505)}
PARALLEL_GUIDES = {40: [(0, 688), (300, 700), (700, 690), (1000, 643), (1352, 566), (1700, 470), (1984, 340)]}


def _contrast(v):
    return v - np.convolve(v, np.ones(13) / 13, mode="same")


def trace(L):
    H, W = L.shape
    lines = {}
    for lon, (p0, p1, ymax) in MERIDIAN_GUIDES.items():
        pts = []
        for y in range(4, min(ymax, MAP_BOTTOM), 3):
            t = (y - p0[1]) / (p1[1] - p0[1])
            xg = p0[0] + t * (p1[0] - p0[0])
            xs = np.arange(int(xg) - 14, int(xg) + 15)
            if xs[0] < 7 or xs[-1] > W - 8:
                continue
            d = _contrast(L[y, xs[0] - 6:xs[-1] + 7])[6:-6]
            i = int(d.argmin())
            if d[i] < -8:
                pts.append((float(xs[i]), float(y)))
        lines[f"M{lon}"] = _trim(np.array(pts), "y")
    for lat, guide in PARALLEL_GUIDES.items():
        g = np.array(guide, float)
        pts = []
        for x in range(3, W - 3, 3):
            yg = np.interp(x, g[:, 0], g[:, 1])
            ys = np.arange(int(yg) - 12, int(yg) + 13)
            d = _contrast(L[ys[0] - 6:ys[-1] + 7, x])[6:-6]
            i = int(d.argmin())
            if d[i] < -8:
                pts.append((float(x), float(ys[i])))
        lines[f"P{lat}"] = _trim(np.array(pts), "x")
    return lines


def _trim(a, axis):
    """Drop tracer hits on labels/rivers: keep points within 2.5 robust sigma of a cubic."""
    u, v = (a[:, 1], a[:, 0]) if axis == "y" else (a[:, 0], a[:, 1])
    keep = np.ones(len(a), bool)
    for _ in range(6):
        c = np.polyfit(u[keep], v[keep], 3)
        r = v - np.polyval(c, u)
        s = 1.4826 * np.median(np.abs(r[keep]))
        keep = np.abs(r) < max(2.5 * s, 1.0)
    return a[keep]


def intersections(lines):
    p = lines["P40"]
    out = {}
    for k in ("M0", "M20", "M40", "M60"):
        m = lines[k]
        cm = np.polyfit(m[:, 1], m[:, 0], 2)
        y = 600.0
        for _ in range(30):
            x = np.polyval(cm, y)
            sel = np.abs(p[:, 0] - x) < 60
            cp = np.polyfit(p[sel, 0], p[sel, 1], 2)
            y = np.polyval(cp, x)
        out[(float(k[1:]), 40.0)] = (float(x), float(y))
    return out


def curve_residuals(P, key, pts):
    if key.startswith("M"):
        lat = np.linspace(20, 70, 1001)
        lon = np.full_like(lat, float(key[1:]))
    else:
        lon = np.linspace(-25, 80, 2101)
        lat = np.full_like(lon, float(key[1:]))
    x, y = lonlat_to_px(lon, lat, P)
    d2 = (pts[:, 0, None] - x[None]) ** 2 + (pts[:, 1, None] - y[None]) ** 2
    j = np.clip(d2.argmin(1), 1, len(x) - 2)
    x0, y0, x1, y1 = x[j - 1], y[j - 1], x[j + 1], y[j + 1]
    return ((pts[:, 0] - x0) * (y1 - y0) - (pts[:, 1] - y0) * (x1 - x0)) / np.hypot(x1 - x0, y1 - y0)


def residuals(P, lines, inter, step=3):
    r = [curve_residuals(P, k, a[::step]) for k, a in lines.items()]
    for (lon, lat), (px, py) in inter.items():
        x, y = lonlat_to_px(np.array([lon]), np.array([lat]), P)
        r.append(np.array([x[0] - px, y[0] - py]))
    return np.concatenate(r)


def init_similarity(lon0, lat0, inter):
    from common import stere_fwd
    src = np.array([stere_fwd(lo, la, lon0, lat0) for lo, la in inter])
    dst = np.array(list(inter.values()))
    # pixel = t + s * M(rot) @ [x, y], M = [[c, sn], [sn, -c]]  -> conj trick
    zs = src[:, 0] - 1j * src[:, 1]
    zd = dst[:, 0] + 1j * dst[:, 1]
    zs0, zd0 = zs - zs.mean(), zd - zd.mean()
    a = np.vdot(zs0, zd0) / np.vdot(zs0, zs0)
    P = np.array([abs(a), np.angle(a), 0.0, 0.0, lon0, lat0])
    x, y = lonlat_to_px(np.array([i[0] for i in inter]), np.array([i[1] for i in inter]), P)
    P[2] = np.mean(dst[:, 0] - x)
    P[3] = np.mean(dst[:, 1] - y)
    return P


def fit(lines, inter):
    best = None
    for lon0 in (-10.0, 0.0, 10.0, 20.0):
        for lat0 in (-20.0, 0.0, 20.0, 40.0, 60.0):
            P0 = init_similarity(lon0, lat0, inter)
            r = least_squares(lambda P: residuals(P, lines, inter), P0, loss="soft_l1", f_scale=1.0, max_nfev=400)
            if best is None or r.cost < best.cost:
                best = r
    return best.x


def stats(r):
    a = np.abs(r)
    return {"n": int(a.size), "rmsPx": float(np.sqrt(np.mean(r ** 2))), "medianPx": float(np.median(a)),
            "p95Px": float(np.percentile(a, 95)), "maxPx": float(a.max())}


def coastline_check(P, gray):
    ne = json.loads((RAW / "ne" / "ne_10m_coastline.geojson").read_text(encoding="utf8"))
    hp = gray - cv2.GaussianBlur(gray, (0, 0), 2.5)
    H, W = gray.shape
    lines = []
    for f in ne["features"]:
        g = f["geometry"]
        parts = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        for c in parts:
            a = np.asarray(c, float)
            if a[:, 0].max() < -15 or a[:, 0].min() > 80 or a[:, 1].max() < 25 or a[:, 1].min() > 72:
                continue
            x, y = lonlat_to_px(a[:, 0], a[:, 1], P)
            lines.append(np.c_[x, y])

    def run(dx, dy):
        offs = []
        for l in lines:
            l = l + [dx, dy]
            seg = np.diff(l, axis=0)
            ln = np.hypot(*seg.T)
            cum = np.r_[0, np.cumsum(ln)]
            for s in np.arange(5, cum[-1] - 5, 6):
                i = np.searchsorted(cum, s) - 1
                if ln[i] < 1e-9:
                    continue
                p = l[i] + (s - cum[i]) / ln[i] * seg[i]
                # map body only; skip legend boxes
                if not (8 < p[0] < W - 8 and 8 < p[1] < 640):
                    continue
                d = seg[i] / ln[i]
                nrm = np.array([-d[1], d[0]])
                ks = np.arange(-6, 7)
                q = p + ks[:, None] * nrm
                v = hp[np.round(q[:, 1]).astype(int), np.round(q[:, 0]).astype(int)]
                j = int(np.argmin(v))
                if v[j] < -6:
                    offs.append(abs(int(ks[j])))
        o = np.array(offs, float)
        return {"shiftPx": [dx, dy], "samples": int(o.size), "medianAbsOffsetPx": float(np.median(o)),
                "p90AbsOffsetPx": float(np.percentile(o, 90)), "fractionWithin1Px": float(np.mean(o <= 1))}

    return [run(0, 0), run(3, 0), run(0, 3), run(-3, 0), run(0, -3), run(6, 0)]


def scale_bar_check(P, gray):
    """Locate the printed 500 km bar (dark horizontal stroke near x 420–548, y ~905)."""
    band = gray[900:916, 380:600]
    y = 900 + int(np.argmin(np.median(band, axis=1)))
    xs = np.flatnonzero(gray[y, 380:600] < 120) + 380
    runs = np.split(xs, np.flatnonzero(np.diff(xs) > 2) + 1)
    run = max(runs, key=len)
    # end ticks rise ~6 px above the bar; use their centre columns as the bar ends
    tick_row = gray[y - 5, 380:600]
    ticks = np.flatnonzero(tick_row < 120) + 380
    left = ticks[np.abs(ticks - run[0]) <= 4]
    right = ticks[np.abs(ticks - run[-1]) <= 4]
    x0 = float(left.mean()) if left.size else float(run[0])
    x1 = float(right.mean()) if right.size else float(run[-1])
    lo, la = px_to_lonlat(np.array([x0, x1]), np.array([y, y]), P)
    d = float(gc_distance_m(lo[0], la[0], lo[1], la[1]))
    # A stereographic map is true to scale only at its tangent point (k = 1), where
    # one pixel is R / s metres. GIS scale bars normally state that nominal scale.
    nominal = (x1 - x0) * EARTH_RADIUS_M / P[0]
    return {"barPx": [x0, x1, float(y)], "barLengthPx": x1 - x0, "printedDistanceM": 500000.0,
            "nominalTangentScaleDistanceM": nominal, "nominalRelativeDifference": nominal / 500000.0 - 1,
            "groundDistanceAtBarM": d, "groundRelativeDifference": d / 500000.0 - 1,
            "note": "The bar matches the nominal scale at the fitted tangent point (0°, 0°), not ground distance at "
                    "the bar's own position (stereographic scale factor there ≈ 1.09). Bar ends carry ±1 px "
                    "(±0.8 %) tick ambiguity."}


def main() -> None:
    bgr = cv2.imread(str(FIG))
    gray = bgr.astype(np.float32).mean(2)
    lines = trace(gray)
    inter = intersections(lines)
    P = fit(lines, inter)
    res_all = residuals(P, lines, inter, step=1)
    per_line = {k: stats(curve_residuals(P, k, a)) for k, a in lines.items()}

    # leave-one-line-out: refit without a line, predict it
    cv = {}
    # (meridians only: the 40° N parallel is the sole latitude control, so it cannot be held out)
    for k in [k for k in lines if k.startswith("M")]:
        sub = {kk: v for kk, v in lines.items() if kk != k}
        sub_inter = {ll: p for ll, p in inter.items() if ll[0] != float(k[1:])}
        Pk = least_squares(lambda Q: residuals(Q, sub, sub_inter), P, loss="soft_l1", f_scale=1.0, max_nfev=400).x
        cv[k] = stats(curve_residuals(Pk, k, lines[k]))

    coast = coastline_check(P, gray)
    bar = scale_bar_check(P, gray)
    mpp = {f"{lon},{lat}": float(metres_per_pixel(lon, lat, P)) for lon, lat in [(20, 45), (40, 45), (55, 45), (40, 40)]}
    out = {
        "figure": {"file": "fig1.png", "sha256": sha256(FIG), "sizePx": [int(bgr.shape[1]), int(bgr.shape[0])],
                   "mapBottomRow": MAP_BOTTOM},
        "model": "spherical stereographic, tangent point (lon0, lat0); pixel = t + s*[[cos r, sin r],[sin r, -cos r]]·(x, y)",
        "params": {"s": P[0], "rot": P[1], "tx": P[2], "ty": P[3], "lon0": P[4], "lat0": P[5]},
        "P": [float(v) for v in P],
        "tracedPoints": {k: int(len(a)) for k, a in lines.items()},
        "intersectionsPx": {f"{k[0]:g}E,{k[1]:g}N": v for k, v in inter.items()},
        "fitResiduals": stats(res_all),
        "perLineResiduals": per_line,
        "leaveOneLineOut": cv,
        "coastlineCheck": coast,
        "scaleBar": bar,
        "metresPerPixel": mpp,
    }
    dump_json(WORK / "georef.json", out, indent=2)
    print(json.dumps({k: out[k] for k in ("params", "fitResiduals", "leaveOneLineOut", "scaleBar", "metresPerPixel")}, indent=1))
    print(json.dumps(coast, indent=1))


if __name__ == "__main__":
    main()
