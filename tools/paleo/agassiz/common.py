"""Shared paths, sources, shapefile reading and projection maths for the
Lake Agassiz pack tools.

Coordinates: body-fixed, east-positive longitude and north-positive latitude in
degrees. Lengths in metres. The spherical radius used for areas is explicit.
No third-party GIS library is required: the ESRI shapefile, dBASE and the
Lambert conformal conic (Clarke 1866) inverse are implemented here so every
step can be audited.
"""
from __future__ import annotations

import hashlib
import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
RAW = ROOT / ".local" / "paleo" / "agassiz" / "src"
WORK = ROOT / ".local" / "paleo" / "agassiz" / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "agassiz"
TOOLS = Path(__file__).resolve().parent
SHP = RAW / "of1574" / "data" / "shp"

# Mean Earth radius (IUGG R1) for spherical areas and distances.
EARTH_RADIUS_M = 6371008.8

RECORD_URL = "https://ostrnrcan-dostrncan.canada.ca/handle/1845/187029"
DOI = "10.4095/214399"
OSTR_API = "https://ostr-backend-prod.azure.cloud.nrcan-rncan.gc.ca/server/api"
SOURCES = {
    "of1574": {
        "url": OSTR_API + "/core/bitstreams/d2cb4ec4-5fd9-4c2e-aa49-457d066081b9/content",
        "file": "of_1574.zip",
        "what": "GSC Open File 1574 digital release (shapefiles, e00, map PDFs/BMPs), 124,697,722 bytes",
    },
    "record": {
        "url": OSTR_API + "/pid/find?id=hdl:1845/187029",
        "file": "item.json",
        "what": "NRCan Open Science and Technology Repository item metadata (dc.rights.license = OGL-Canada)",
    },
}

# Time slices: file stem -> (14C ka BP, calendar ka BP as printed on the map
# sheet, lower-right corner). Ranges are printed as "a - b"; we keep both ends.
SLICES = {
    "ice12k": (12.0, (14.1, 14.1)),
    "ice115k": (11.5, (13.45, 13.45)),
    "ice11k": (11.0, (13.0, 13.0)),
    "ice105k": (10.5, (12.65, 12.75)),
    "ice1025k": (10.25, (11.95, 12.05)),
    "ice10k": (10.0, (11.35, 11.55)),
    "ice96k": (9.6, (10.95, 11.05)),
    "ice95k": (9.5, (10.7, 10.75)),
    "ice9k": (9.0, (10.2, 10.2)),
    "ice85k": (8.5, (9.5, 9.5)),
    "ice8k": (8.0, (8.98, 8.98)),
    "ice78k": (7.8, (8.6, 8.6)),
    "ice77k": (7.7, (8.45, 8.45)),
    "ice76k": (7.6, (8.4, 8.4)),
    "ice72k": (7.2, (8.0, 8.0)),
    "ice7k": (7.0, (7.8, 7.8)),
}
SLICE_BMP = {k: "ice" + k[3:-1] + ".bmp" for k in SLICES}

# --- Lambert conformal conic, 2SP, Clarke 1866 (NAD27) as stated in the .prj
A_CLARKE = 6378206.4
INVF_CLARKE = 294.9786982
LCC = {"lon0": -95.0, "lat0": 49.0, "lat1": 49.0, "lat2": 77.0, "fe": 0.0, "fn": 0.0}


def _lcc_consts():
    f = 1 / INVF_CLARKE
    e = math.sqrt(2 * f - f * f)
    p1, p2, p0 = (math.radians(LCC[k]) for k in ("lat1", "lat2", "lat0"))

    def m(p):
        return math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)

    def t(p):
        s = e * math.sin(p)
        return math.tan(math.pi / 4 - p / 2) / ((1 - s) / (1 + s)) ** (e / 2)

    n = (math.log(m(p1)) - math.log(m(p2))) / (math.log(t(p1)) - math.log(t(p2)))
    F = m(p1) / (n * t(p1) ** n)
    rho0 = A_CLARKE * F * t(p0) ** n
    return e, n, F, rho0, t


_E, _N, _F, _RHO0, _T = _lcc_consts()


def lcc_forward(lon: float, lat: float) -> tuple[float, float]:
    p = math.radians(lat)
    rho = A_CLARKE * _F * _T(p) ** _N
    th = _N * math.radians(lon - LCC["lon0"])
    return LCC["fe"] + rho * math.sin(th), LCC["fn"] + _RHO0 - rho * math.cos(th)


def lcc_inverse(x: float, y: float) -> tuple[float, float]:
    dx, dy = x - LCC["fe"], _RHO0 - (y - LCC["fn"])
    rho = math.copysign(math.hypot(dx, dy), _N)
    th = math.atan2(dx * (1 if _N > 0 else -1), dy * (1 if _N > 0 else -1))
    t = (rho / (A_CLARKE * _F)) ** (1 / _N)
    phi = math.pi / 2 - 2 * math.atan(t)
    for _ in range(30):
        s = _E * math.sin(phi)
        nxt = math.pi / 2 - 2 * math.atan(t * ((1 - s) / (1 + s)) ** (_E / 2))
        if abs(nxt - phi) < 1e-14:
            phi = nxt
            break
        phi = nxt
    return math.degrees(th / _N) + LCC["lon0"], math.degrees(phi)


# --- ESRI shapefile (polygon, type 5) and dBASE readers ----------------------
def read_dbf(path: Path) -> list[dict]:
    b = Path(path).read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    hl, rl = struct.unpack("<HH", b[8:12])
    fields, o = [], 32
    while b[o] != 0x0D:
        name = b[o:o + 11].split(b"\0")[0].decode("ascii")
        fields.append((name, chr(b[o + 11]), b[o + 16]))
        o += 32
    rows = []
    for i in range(n):
        r = b[hl + i * rl: hl + (i + 1) * rl]
        p, row = 1, {}
        for name, _t, ln in fields:
            row[name] = r[p:p + ln].decode("latin1").strip()
            p += ln
        row["_deleted"] = r[:1] == b"*"
        rows.append(row)
    return rows


def read_shp_polygons(path: Path) -> list[list[list[tuple[float, float]]]]:
    """Return a list of records; each record is a list of rings (x, y)."""
    b = Path(path).read_bytes()
    if struct.unpack(">I", b[:4])[0] != 9994:
        raise ValueError("not a shapefile")
    shape_type = struct.unpack("<I", b[32:36])[0]
    if shape_type != 5:
        raise ValueError(f"expected polygon shapefile, got type {shape_type}")
    flen = struct.unpack(">I", b[24:28])[0] * 2
    o, out = 100, []
    while o < flen:
        _rec, clen = struct.unpack(">II", b[o:o + 8])
        c = b[o + 8: o + 8 + clen * 2]
        o += 8 + clen * 2
        st = struct.unpack("<I", c[:4])[0]
        if st == 0:
            out.append([])
            continue
        nparts, npts = struct.unpack("<II", c[36:44])
        parts = list(struct.unpack(f"<{nparts}I", c[44:44 + 4 * nparts]))
        base = 44 + 4 * nparts
        xy = struct.unpack(f"<{2 * npts}d", c[base: base + 16 * npts])
        pts = list(zip(xy[0::2], xy[1::2]))
        parts.append(npts)
        out.append([pts[parts[i]:parts[i + 1]] for i in range(nparts)])
    return out


# --- spherical geometry ------------------------------------------------------
def ring_area_m2(ring) -> float:
    """Signed spherical area of a lon/lat ring (positive = counter-clockwise)."""
    s = 0.0
    n = len(ring)
    for i in range(n - 1):
        l1, p1 = map(math.radians, ring[i])
        l2, p2 = map(math.radians, ring[i + 1])
        dl = l2 - l1
        if dl > math.pi:
            dl -= 2 * math.pi
        elif dl < -math.pi:
            dl += 2 * math.pi
        s += dl * (2 + math.sin(p1) + math.sin(p2))
    return -s * EARTH_RADIUS_M ** 2 / 2


def geometry_area_m2(geom) -> float:
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    total = 0.0
    for poly in polys:
        total += abs(ring_area_m2(poly[0]))
        for hole in poly[1:]:
            total -= abs(ring_area_m2(hole))
    return total


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf8"))


def dump_json(path: Path, obj, indent=None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_text(text + "\n", encoding="utf8", newline="\n")
