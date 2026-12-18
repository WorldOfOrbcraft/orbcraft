"""Download GSC Open File 1574 into .local/paleo/agassiz/src, unpack it and
write SHA-256 receipts.

Usage: python tools/paleo/agassiz/fetch.py [--force]
Raw files stay under .local; only derived, attributed products enter the pack.
The archive is ~125 MB and the NRCan repository can be slow (10+ minutes).
"""
from __future__ import annotations

import datetime as dt
import sys
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import RAW, SOURCES, dump_json, sha256  # noqa: E402

UA = "Mozilla/5.0 (compatible; orbcraft-paleo-fetch/1)"


def main() -> None:
    force = "--force" in sys.argv
    receipts = {}
    for key, src in SOURCES.items():
        out = RAW / src["file"]
        out.parent.mkdir(parents=True, exist_ok=True)
        if force or not out.exists():
            req = urllib.request.Request(src["url"], headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=1800) as r, open(out, "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            fetched = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        else:
            fetched = None
        receipts[key] = {"url": src["url"], "file": src["file"], "bytes": out.stat().st_size,
                         "sha256": sha256(out), "fetchedUtc": fetched, "what": src["what"]}
        print(f"{key:7s} {receipts[key]['bytes']:>10d} {receipts[key]['sha256'][:16]} {src['file']}")
    dest = RAW / "of1574"
    if force or not (dest / "data" / "shp").is_dir():
        with zipfile.ZipFile(RAW / SOURCES["of1574"]["file"]) as z:
            for name in z.namelist():
                target = (dest / name).resolve()
                if not str(target).startswith(str(dest.resolve())):
                    raise RuntimeError(f"unsafe path in archive: {name}")
            z.extractall(dest)
    dump_json(RAW / "receipts.json", receipts, indent=2)


if __name__ == "__main__":
    main()
