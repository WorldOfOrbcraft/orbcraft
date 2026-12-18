"""Shared paths, sources and projection maths for the Paratethys pack tools.

Coordinates: body-fixed, east-positive longitude and north-positive latitude in
degrees. Lengths in metres. The spherical radius used for areas is explicit.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
RAW = ROOT / ".local" / "paleo" / "paratethys" / "src"
WORK = ROOT / ".local" / "paleo" / "paratethys" / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "paratethys"
TOOLS = Path(__file__).resolve().parent

# Mean Earth radius (IUGG R1) for spherical areas and distances.
EARTH_RADIUS_M = 6371008.8

ARTICLE_URL = "https://www.nature.com/articles/s41598-021-91001-z"
DOI = "10.1038/s41598-021-91001-z"
SOURCES = {
    "fig1": {
        "url": "https://media.springernature.com/full/springer-static/image/art%3A10.1038%2Fs41598-021-91001-z/MediaObjects/41598_2021_91001_Fig1_HTML.png",
        "file": "fig1.png",
        "what": "Palcu et al. 2021, Fig. 1 (full-size PNG), CC BY 4.0",
    },
    "si1": {
        "url": "https://static-content.springer.com/esm/art%3A10.1038%2Fs41598-021-91001-z/MediaObjects/41598_2021_91001_MOESM1_ESM.docx",
        "file": "MOESM1_ESM.docx",
        "what": "Supplementary Information 1 (Table S2 areas and volumes)",
    },
    "si2": {
        "url": "https://static-content.springer.com/esm/art%3A10.1038%2Fs41598-021-91001-z/MediaObjects/41598_2021_91001_MOESM2_ESM.xlsx",
        "file": "MOESM2_ESM.xlsx",
        "what": "Supplementary Information 2 (palaeomagnetic results only; no GIS data)",
    },
    "ne_coast": {
        "url": "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_coastline.geojson",
        "file": "ne/ne_10m_coastline.geojson",
        "what": "Natural Earth 1:10m coastline (public domain); validation only, never output",
    },
}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf8"))


def dump_json(path: Path, data, indent=None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_text(text + "\n", encoding="utf8", newline="\n")


D = np.pi / 180.0

# --- Spherical stereographic projection --------------------------------------
# The fitted map frame of Fig. 1 is a spherical stereographic projection with
# tangent point (lon0, lat0) followed by an image similarity transform
# (scale s px per unit-sphere radian, rotation rot, translation tx, ty).
# Parameter vector P = [s, rot, tx, ty, lon0, lat0].


def stere_fwd(lon, lat, lon0, lat0):
    lam = (np.asarray(lon, float) - lon0) * D
    phi = np.asarray(lat, float) * D
    p0 = lat0 * D
    cosc = np.sin(p0) * np.sin(phi) + np.cos(p0) * np.cos(phi) * np.cos(lam)
    k = 2.0 / (1.0 + cosc)
    x = k * np.cos(phi) * np.sin(lam)
    y = k * (np.cos(p0) * np.sin(phi) - np.sin(p0) * np.cos(phi) * np.cos(lam))
    return x, y


def stere_inv(x, y, lon0, lat0):
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    rho = np.hypot(x, y)
    c = 2.0 * np.arctan(rho / 2.0)
    sc, cc = np.sin(c), np.cos(c)
    p0 = lat0 * D
    safe = np.where(rho > 0, rho, 1.0)
    phi = np.arcsin(np.clip(cc * np.sin(p0) + np.where(rho > 0, y * sc * np.cos(p0) / safe, 0.0), -1, 1))
    lam = np.arctan2(x * sc, rho * np.cos(p0) * cc - y * np.sin(p0) * sc)
    return lon0 + lam / D, phi / D


def to_pixel(x, y, P):
    s, rot, tx, ty = P[:4]
    c, sn = np.cos(rot), np.sin(rot)
    return tx + s * (c * x + sn * y), ty + s * (sn * x - c * y)


def from_pixel(px, py, P):
    s, rot, tx, ty = P[:4]
    c, sn = np.cos(rot), np.sin(rot)
    u = (np.asarray(px, float) - tx) / s
    v = (np.asarray(py, float) - ty) / s
    # inverse of [[c, sn], [sn, -c]] is itself (it is a reflection-rotation)
    return c * u + sn * v, sn * u - c * v


def lonlat_to_px(lon, lat, P):
    return to_pixel(*stere_fwd(lon, lat, P[4], P[5]), P)


def px_to_lonlat(px, py, P):
    return stere_inv(*from_pixel(px, py, P), P[4], P[5])


def metres_per_pixel(lon, lat, P):
    """Local scale of the fitted map at (lon, lat) in metres per pixel."""
    x, y = stere_fwd(lon, lat, P[4], P[5])
    lam = (lon - P[4]) * D
    phi = lat * D
    p0 = P[5] * D
    cosc = np.sin(p0) * np.sin(phi) + np.cos(p0) * np.cos(phi) * np.cos(lam)
    k = 2.0 / (1.0 + cosc)  # stereographic point scale (conformal)
    return EARTH_RADIUS_M / (P[0] * k)


# --- Spherical geometry ------------------------------------------------------


def ring_area_m2(ring, radius=EARTH_RADIUS_M) -> float:
    """Signed spherical area of a lon/lat ring (positive when counter-clockwise)."""
    a = np.asarray(ring, float)
    if len(a) < 4:
        return 0.0
    lon = a[:, 0] * D
    lat = a[:, 1] * D
    lon2 = np.roll(lon, -1)
    lat2 = np.roll(lat, -1)
    dl = (lon2 - lon + np.pi) % (2 * np.pi) - np.pi
    s = np.sum(dl * (2 + np.sin(lat) + np.sin(lat2)))
    return float(s * radius * radius / 2.0)


def polygon_area_m2(rings) -> float:
    outer = abs(ring_area_m2(rings[0]))
    holes = sum(abs(ring_area_m2(r)) for r in rings[1:])
    return outer - holes


def geometry_area_m2(geom) -> float:
    if geom["type"] == "Polygon":
        return polygon_area_m2(geom["coordinates"])
    return sum(polygon_area_m2(p) for p in geom["coordinates"])


def gc_distance_m(lon1, lat1, lon2, lat2, radius=EARTH_RADIUS_M):
    p1, p2 = lat1 * D, lat2 * D
    dl = (lon2 - lon1) * D
    a = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dl / 2) ** 2
    return 2 * radius * np.arcsin(np.sqrt(a))
