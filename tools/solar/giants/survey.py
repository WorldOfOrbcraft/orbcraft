"""Rank OPAL colour previews by how much of the globe they actually cover.

Usage (from the repository root):
    uv run --no-project --with numpy --with pillow python -I tools/solar/giants/survey.py DIR

DIR holds the *_globalmap.tif colour previews (any planet, any cycle) that were
downloaded from MAST. A pixel counts as observed when any channel is non-zero;
OPAL writes pure (0,0,0) where nothing was observed. Rows are planetographic
latitude, row 0 = north. Output is a table only; nothing is written.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    rows = []
    for f in sorted(Path(sys.argv[1]).glob("*.tif")):
        m = re.search(r"uvis_([a-z]+)-(\d{4}[a-z])_([a-z0-9-]+)_v1_globalmap\.tif$", f.name)
        if not m:
            continue
        planet, rot, filt = m.groups()
        a = np.asarray(Image.open(f).convert("RGB"))
        h, w = a.shape[:2]
        valid = (a != 0).any(axis=2)
        per_row = valid.mean(axis=1)
        ok = np.flatnonzero(per_row >= 0.5)
        node = h % 2 == 1  # 361 rows = node registered, 360 = cell registered
        step = 180.0 / (h - 1) if node else 180.0 / h
        top = 90.0 - ok[0] * step if len(ok) else float("nan")
        bot = 90.0 - ok[-1] * step if len(ok) else float("nan")
        rows.append((planet, rot, filt, w, h, valid.mean(), top, bot))
    rows.sort()
    print(f"{'planet':8} {'rot':6} {'filters':18} {'size':>10} {'valid%':>7} {'lat>=50% rows':>16}")
    for planet, rot, filt, w, h, frac, top, bot in rows:
        print(f"{planet:8} {rot:6} {filt:18} {w:5}x{h:<4} {frac * 100:7.1f} {top:+7.1f}..{bot:+7.1f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
