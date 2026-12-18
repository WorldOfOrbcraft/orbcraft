"""Shared constants and a windowed GeoTIFF reader for the Aral Sea pack.

The JRC Global Surface Water (GSW) Yearly Water Classification History,
VER5-0 (v1.4, 1984-2021), is distributed as 40000 x 40000 uint8 GeoTIFF
tiles on a 0.00025 degree (about 30 m) EPSG:4326 grid. Only the two tiles
covering 50-70 E, 40-50 N are needed. This module reads only the internal
256 x 256 TIFF tiles that intersect the Aral window, without GDAL.

Class values (Pekel et al. 2016, Data Users Guide v2):
    0 no data, 1 not water, 2 seasonal water, 3 permanent water.
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

import numpy as np
import tifffile

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
LOCAL = ROOT / ".local" / "paleo" / "aral"
RAW = LOCAL / "raw" / "jrc"
RAW_GCS = LOCAL / "raw" / "gcs2021"
WORK = LOCAL / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "aral"

R = 6371008.8  # metres, mean Earth radius (IUGG), same as the other paleo packs
STEP = 0.00025  # degrees per GSW pixel
TILE_ORIGIN = {  # upper-left corner (lon, lat) of each source tile
    "0000120000-0000920000": (50.0, 50.0),
    "0000120000-0000960000": (60.0, 50.0),
}
JRC_BASE = "https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GSWE/YearlyClassification/VER5-0/tiles"
GCS_BASE = "https://storage.googleapis.com/global-surface-water/downloads2021/yearly/yearlyClassification2021"

# Analysis window in degrees (west, south, east, north), on pixel edges.
WINDOW = (58.0, 43.25, 62.25, 47.0)


def tile_name(year: int, tile: str) -> str:
    # The JRC FTP names 1984-2019 tiles "...<year>-<tile>.tif" and 2021 "...<year>_<tile>.tif".
    return f"yearlyClassification{year}{'_' if year >= 2021 else '-'}{tile}.tif"


def tile_url(year: int, tile: str) -> str:
    return f"{JRC_BASE}/yearlyClassification{year}/{tile_name(year, tile)}"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def read_window(paths: dict[str, Path], window=WINDOW) -> np.ndarray:
    """Mosaic the class raster for `window` from the source tiles.

    Returns uint8 array (rows north->south, cols west->east). Pixel (r, c)
    covers lon [w + c*STEP, w + (c+1)*STEP], lat [n - (r+1)*STEP, n - r*STEP].
    """
    w, s, e, n = window
    cols = round((e - w) / STEP)
    rows = round((n - s) / STEP)
    out = np.full((rows, cols), 255, np.uint8)
    for tile, path in paths.items():
        ox, oy = TILE_ORIGIN[tile]
        with tifffile.TiffFile(path) as tif:
            page = tif.pages[0]
            scale = page.tags["ModelPixelScaleTag"].value
            tie = page.tags["ModelTiepointTag"].value
            if abs(scale[0] - STEP) > 1e-12 or abs(scale[1] - STEP) > 1e-12:
                raise ValueError(f"{path}: unexpected pixel scale {scale}")
            if abs(tie[3] - ox) > 1e-9 or abs(tie[4] - oy) > 1e-9:
                raise ValueError(f"{path}: unexpected origin {tie}")
            th, tw = page.tilelength, page.tilewidth
            H, W = page.shape
            # window in this tile's pixel coordinates
            c0 = round((w - ox) / STEP)
            r0 = round((oy - n) / STEP)
            c1, r1 = c0 + cols, r0 + rows
            cc0, cc1 = max(c0, 0), min(c1, W)
            rr0, rr1 = max(r0, 0), min(r1, H)
            if cc0 >= cc1 or rr0 >= rr1:
                continue
            across = math.ceil(W / tw)
            fh = tif.filehandle
            for ty in range(rr0 // th, (rr1 - 1) // th + 1):
                for tx in range(cc0 // tw, (cc1 - 1) // tw + 1):
                    idx = ty * across + tx
                    fh.seek(page.dataoffsets[idx])
                    data = fh.read(page.databytecounts[idx])
                    block = page.decode(data, idx)[0]
                    block = np.asarray(block).reshape(th, tw)
                    y0, x0 = ty * th, tx * tw
                    ya, yb = max(y0, rr0), min(y0 + th, rr1, H)
                    xa, xb = max(x0, cc0), min(x0 + tw, cc1, W)
                    out[ya - r0:yb - r0, xa - c0:xb - c0] = block[ya - y0:yb - y0, xa - x0:xb - x0]
    if (out == 255).any():
        raise ValueError("window not fully covered by the given tiles")
    return out


def row_cell_area_km2(rows: int, north: float, step: float) -> np.ndarray:
    """Spherical area (km^2) of one cell in each row of a `step`-degree grid."""
    lat_top = north - step * np.arange(rows)
    lat_bot = lat_top - step
    return (R * R * math.radians(step) * (np.sin(np.radians(lat_top)) - np.sin(np.radians(lat_bot)))) / 1e6


def load_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def dump_json(path: Path, obj, indent=2) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_bytes((text + ("\n" if indent else "")).encode("utf-8"))
