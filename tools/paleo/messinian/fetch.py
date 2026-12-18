"""Download the open-access inputs into .local/paleo/messinian/raw and record
SHA-256 receipts.  Already present files are only re-hashed.

Usage: python -I tools/paleo/messinian/fetch.py
Then:  python -I tools/paleo/messinian/georef.py
       python -I tools/paleo/messinian/extract.py
       python -I tools/paleo/messinian/verify.py
"""
from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import RAW  # noqa: E402

PMC = "https://pmc-oa-opendata.s3.amazonaws.com"
FILES = {
    "figs/sciadv.ads9752-f1.jpg": f"{PMC}/PMC12248288.1/sciadv.ads9752-f1.jpg",
    "figs/PMC12248288.1.xml": f"{PMC}/PMC12248288.1/PMC12248288.1.xml",
    "movies/movies.zip": f"{PMC}/PMC12248288.1/sciadv.ads9752_movies_s1_to_s3.zip",
    "aloisi/PMC11573988.1.xml": f"{PMC}/PMC11573988.1/PMC11573988.1.xml",
    "ne/ne_50m_coastline.geojson":
        "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_coastline.geojson",
}
# PMC publishes MD5 checksums in its per-article JSON manifest.
EXPECTED_MD5 = {
    "figs/sciadv.ads9752-f1.jpg": "72346e5dd77430983af3050fbe5d8044",
    "movies/movies.zip": "e11dc676033e7a551e58f51674abe7cb",
    "figs/PMC12248288.1.xml": "19a9dce19813ea071a41b2c1cb78d6c1",
}


def digest(path: Path, algo: str) -> str:
    h = hashlib.new(algo)
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    receipts = {}
    for rel, url in FILES.items():
        path = RAW / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists():
            req = urllib.request.Request(url, headers={"User-Agent": "orbcraft-paleo-fetch"})
            with urllib.request.urlopen(req, timeout=300) as r:
                path.write_bytes(r.read())
        if rel in EXPECTED_MD5:
            assert digest(path, "md5") == EXPECTED_MD5[rel], f"md5 mismatch {rel}"
        receipts[rel] = {"url": url, "bytes": path.stat().st_size, "sha256": digest(path, "sha256")}
        print(rel, receipts[rel]["bytes"])
    movie = RAW / "movies" / "ads9752_movie_s1.mp4"
    if not movie.exists():
        with zipfile.ZipFile(RAW / "movies" / "movies.zip") as z:
            z.extract("ads9752_movie_s1.mp4", RAW / "movies")
    receipts["movies/ads9752_movie_s1.mp4"] = {"from": "movies/movies.zip", "bytes": movie.stat().st_size,
                                               "sha256": digest(movie, "sha256")}
    out = {"retrieved": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "files": receipts}
    (RAW / "receipts.json").write_text(json.dumps(out, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
