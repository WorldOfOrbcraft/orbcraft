"""Shared helpers for the Lake Bonneville water-history pack.

Paths, hashing and spherical area helpers.  Nothing here reads a network.
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / ".local" / "paleo" / "bonneville"
RAW = LOCAL / "raw"
WORK = LOCAL / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "bonneville"
EARTH_RADIUS_M = 6_371_008.8  # same mean radius the other paleo packs use


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def md5(path: Path) -> str:
    h = hashlib.md5()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def dump_json(path: Path, obj, indent=None) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, indent=indent, separators=(",", ":") if indent is None else None)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")


def ring_area_m2(ring) -> float:
    """Absolute spherical area of one lon/lat ring (degrees), R = EARTH_RADIUS_M."""
    n = len(ring)
    a = 0.0
    for i in range(n - 1):
        lon0, lat0 = math.radians(ring[i][0]), math.radians(ring[i][1])
        lon1, lat1 = math.radians(ring[i + 1][0]), math.radians(ring[i + 1][1])
        a += (lon1 - lon0) * (2 + math.sin(lat0) + math.sin(lat1))
    return abs(a) * EARTH_RADIUS_M**2 / 2


def polygon_area_m2(rings) -> float:
    """Polygon area with holes subtracted (first ring exterior)."""
    return ring_area_m2(rings[0]) - sum(ring_area_m2(r) for r in rings[1:])


def geometry_area_km2(geom) -> float:
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return sum(polygon_area_m2(p) for p in polys) / 1e6


# ---------------------------------------------------------------------------
# Geometry helpers shared by extract.py and verify.py
# ---------------------------------------------------------------------------
LAT0 = 40.2  # basin centre; the local plane below is only used for tolerances and distances
M_PER_DEG = math.pi * EARTH_RADIUS_M / 180.0
KX = math.cos(math.radians(LAT0)) * M_PER_DEG
KY = M_PER_DEG


def to_plane(lonlat):
    """lon/lat degrees (N,2) -> metres in a local equirectangular plane (tolerances only)."""
    import numpy as np
    a = np.asarray(lonlat, float)
    return np.c_[a[:, 0] * KX, a[:, 1] * KY]


def shapely_from_geojson(geom, plane=False):
    from shapely.geometry import Polygon, MultiPolygon
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    conv = (lambda r: to_plane(r)) if plane else (lambda r: r)
    out = [Polygon(conv(p[0]), [conv(h) for h in p[1:]]) for p in polys]
    return out[0] if len(out) == 1 else MultiPolygon(out)


def rfc7946_geometry(geom_lonlat, digits=5):
    """shapely (lon/lat) -> RFC 7946 geometry: exterior CCW, holes CW, rounded to `digits`."""
    from shapely.geometry import MultiPolygon, Polygon, mapping
    from shapely.geometry.polygon import orient
    polys = list(geom_lonlat.geoms) if isinstance(geom_lonlat, MultiPolygon) else [geom_lonlat]
    out = []
    for p in polys:
        if p.is_empty:
            continue
        p = orient(p, sign=1.0)
        rings = [list(p.exterior.coords)] + [list(r.coords) for r in p.interiors]
        rings = [[[round(x, digits), round(y, digits)] for x, y in r] for r in rings]
        out.append(rings)
    return {"type": "Polygon", "coordinates": out[0]} if len(out) == 1 else {"type": "MultiPolygon", "coordinates": out}
