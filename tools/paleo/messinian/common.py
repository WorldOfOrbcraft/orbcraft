"""Shared helpers for the Messinian lake-extent extraction.

All pixel geometry here refers to frames of movie S1 of García-Castellanos et al.
(2025, Sci. Adv. 11:eads9752, CC BY 4.0).  The frame is 2312 x 2242 pixels.  The
map panel is drawn on the model's rectangular TISC grid, labelled in kilometres
from 0 to 6000 (x, east) and 0 to 3000 (y, north).
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / ".local" / "paleo" / "messinian"
RAW = LOCAL / "raw"
WORK = LOCAL / "work"
PACK = ROOT / "public" / "packs" / "paleo" / "messinian"

# Axis lines of the map panel, measured as the centre of the 3-4 px dark border
# lines in frame 0 (see probe in README).  x0/x1 carry the 0 and 6000 km ticks,
# y0/y1 the 3000 and 0 km ticks.
AXIS_X0, AXIS_X1 = 155.0, 2281.0
AXIS_Y_TOP, AXIS_Y_BOTTOM = 94.5, 1157.0
KM_W, KM_H = 6000.0, 3000.0
# Interior crop that excludes the border lines themselves.
CROP = (slice(98, 1155), slice(159, 2279))

EARTH_RADIUS_M = 6_371_008.8  # IUGG mean radius, used for areas and projections


def px_to_km(col: np.ndarray, row: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Full-frame pixel centres to model kilometres (x east, y north)."""
    x = (np.asarray(col, float) - AXIS_X0) / (AXIS_X1 - AXIS_X0) * KM_W
    y = (AXIS_Y_BOTTOM - np.asarray(row, float)) / (AXIS_Y_BOTTOM - AXIS_Y_TOP) * KM_H
    return x, y


KM_PER_PX = KM_W / (AXIS_X1 - AXIS_X0)


def water_masks(frame_bgr: np.ndarray) -> dict[str, np.ndarray]:
    """Classify the map crop of one frame.

    Returns boolean masks over CROP:
      lake  - flat lake fills (endorheic light blue or exorheic blue)
      sea   - bathymetric palette (cyan to navy) used for connected ocean
      water - union of the two
    Colours were sampled from the frames (RGB):
      lakes (0,64,248) and (32,104,248);
      bathymetry (56,192,248) (0,144,248) (0,96,248) (0,64,248) (0,40,248)
      (0,16,144) (0,0,112).
    Exposed sub-sea-level ground uses a purple palette (R high) and land uses
    greens, yellows and browns (G or R high), so blue-dominant pixels are water.
    """
    m = frame_bgr[CROP].astype(np.int16)
    b, g, r = m[..., 0], m[..., 1], m[..., 2]
    blue = (b > 120) & (b - r > 110) & (b - g > 25)
    navy = (b > 90) & (r < 40) & (g < 40)
    lake = blue & (r < 80) & (g > 40) & (g < 140)
    sea = blue | navy
    return {"lake": lake, "sea": sea, "water": sea}


def lonlat_area_m2(ring: np.ndarray) -> float:
    """Spherical polygon area (absolute) of a lon/lat ring in degrees."""
    lon = np.radians(ring[:, 0])
    lat = np.radians(ring[:, 1])
    a = 0.0
    n = len(ring)
    for i in range(n - 1):
        a += (lon[i + 1] - lon[i]) * (2 + math.sin(lat[i]) + math.sin(lat[i + 1]))
    return abs(a) * EARTH_RADIUS_M**2 / 2
