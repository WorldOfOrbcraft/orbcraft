"""Shared setup for the East Juyan Lake (东居延海) pack.

The GSW tile reader, cell areas, hashing, JSON writing, pixel-edge
vectorisation and spherical polygon area are imported from the Aral pack
(tools/paleo/aral/common.py and build.py) rather than copied. Only the
Juyan tile, window, paths and the analysis mask live here. Importing this
module registers the 100-110 E / 40-50 N tile with the Aral reader in memory;
no Aral file is changed.

Module named gsw.py (not common.py/build.py) so the Aral modules resolve.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ARAL = HERE.parent / "aral"
sys.dont_write_bytecode = True  # never write __pycache__ into tools/paleo/aral (or here)
sys.path.insert(0, str(ARAL))
import common as aral_common  # noqa: E402  tools/paleo/aral/common.py
import build as aral_build  # noqa: E402  tools/paleo/aral/build.py

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / ".local" / "paleo" / "juye"
RAW = LOCAL / "raw" / "jrc"
EXTENT_FILE = LOCAL / "raw" / "extent" / "extent_100E_50Nv1_4_2021.tif"
EXTENT_URL = "https://storage.googleapis.com/global-surface-water/downloads2021/extent/extent_100E_50Nv1_4_2021.tif"
WORK = LOCAL / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "juye"

TILE = "0000120000-0001120000"  # JRC pixel offsets (row 120000 -> 50 N, col 1120000 -> 100 E)
aral_common.TILE_ORIGIN.setdefault(TILE, (100.0, 50.0))

STEP = aral_common.STEP
R = aral_common.R
# Analysis window (west, south, east, north) on pixel edges: the Ejina terminal
# basin with East Juyan (Sogo Nuur), West Juyan (Gashun Nuur) and the lower
# Ejina (Heihe) channels. Only the East Juyan bed inside the mask is drawn.
WINDOW = (100.5, 41.9, 101.6, 42.6)
W, S, E, N = WINDOW

tile_name = aral_common.tile_name
tile_url = aral_common.tile_url
sha256 = aral_common.sha256
load_json = aral_common.load_json
dump_json = aral_common.dump_json
row_cell_area_km2 = aral_common.row_cell_area_km2
vectorise = aral_build.vectorise
spherical_km2 = aral_build.spherical_km2
km2 = aral_build.km2


def read_year(year: int) -> np.ndarray:
    return aral_common.read_window({TILE: RAW / tile_name(year, TILE)}, WINDOW)


def read_extent() -> np.ndarray:
    return aral_common.read_window({TILE: EXTENT_FILE}, WINDOW) == 1


def cells(rows: int) -> np.ndarray:
    return row_cell_area_km2(rows, N, STEP)


def pixel(lon: float, lat: float) -> tuple[int, int]:
    return int((N - lat) / STEP), int((lon - W) / STEP)
