"""Download the source files into .local/paleo/paratethys/src and write receipts.

Usage: python tools/paleo/paratethys/fetch.py [--force]
Raw files stay under .local; only derived, attributed products enter the pack.
"""
from __future__ import annotations

import datetime as dt
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import RAW, SOURCES, dump_json, sha256  # noqa: E402

UA = "orbcraft-paleo-fetch/1"


def main() -> None:
    force = "--force" in sys.argv
    receipts = {}
    for key, src in SOURCES.items():
        out = RAW / src["file"]
        out.parent.mkdir(parents=True, exist_ok=True)
        if force or not out.exists():
            req = urllib.request.Request(src["url"], headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r:
                out.write_bytes(r.read())
            fetched = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        else:
            fetched = None
        receipts[key] = {
            "url": src["url"],
            "file": src["file"],
            "bytes": out.stat().st_size,
            "sha256": sha256(out),
            "fetchedUtc": fetched,
        }
        print(f"{key:9s} {receipts[key]['bytes']:>9d} {receipts[key]['sha256'][:16]} {src['file']}")
    dump_json(RAW / "receipts.json", receipts, indent=2)


if __name__ == "__main__":
    main()
