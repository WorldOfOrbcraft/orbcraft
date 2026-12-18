"""Download the pinned OPAL colour maps and check them against sources.json.

Usage (from the repository root):
    uv run --no-project python -I tools/solar/giants/fetch.py [--out DIR] [--only ID ...] [--epoch]

Files go to DIR/raw/<id>/ (default DIR = .local/solar-source/giants). A partial
file is resumed (HTTP Range) and every file is re-hashed. The byte count and
SHA-256 pinned in sources.json must match, otherwise the exit code is 1.
Unless --no-epoch is given, the FITS headers of the three filter mosaics behind
each colour map are re-read (first 28,800 bytes only) and their EXPSTART /
EXPEND must equal the pinned epoch. DIR/raw/SHA256SUMS records the hashes.
Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
UA = "orbcraft-solar-fetch/1"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 22), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url: str, dest: Path, expected_bytes: int | None) -> None:
    have = dest.stat().st_size if dest.exists() else 0
    if expected_bytes is not None and have == expected_bytes:
        return
    if expected_bytes is not None and have > expected_bytes:
        dest.unlink()
        have = 0
    headers = {"User-Agent": UA}
    if have:
        headers["Range"] = f"bytes={have}-"
    for attempt in range(4):
        try:
            resp = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=300)
            break
        except urllib.error.HTTPError as err:
            if err.code == 416 and have:  # already complete; the hash check decides
                return
            if err.code < 500 or attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))
    with resp:
        mode = "ab" if have and resp.status == 206 else "wb"
        with dest.open(mode) as f:
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
    if expected_bytes is not None and dest.stat().st_size != expected_bytes:
        raise SystemExit(f"{dest.name}: size {dest.stat().st_size} != {expected_bytes}")


def fits_header(url: str) -> dict[str, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Range": "bytes=0-28799"})
    for attempt in range(4):  # MAST answers 503 now and then
        try:
            data = urllib.request.urlopen(req, timeout=120).read()
            break
        except urllib.error.HTTPError as err:
            if err.code < 500 or attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))
    out: dict[str, str] = {}
    for i in range(0, len(data), 80):
        card = data[i : i + 80].decode("ascii", "replace")
        if card.startswith("END"):
            break
        if card[8:10] == "= ":
            out[card[:8].strip()] = card[10:].split("/")[0].strip().strip("'").strip()
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/giants"))
    ap.add_argument("--only", nargs="*", default=None)
    ap.add_argument("--no-epoch", action="store_true", help="skip the FITS header epoch check")
    args = ap.parse_args()
    raw = Path(args.out) / "raw"
    spec = json.loads((HERE / "sources.json").read_text(encoding="utf8"))
    sums: dict[str, str] = {}
    sums_path = raw / "SHA256SUMS"
    if sums_path.exists():
        for line in sums_path.read_text().splitlines():
            digest, name = line.split(maxsplit=1)
            sums[name.strip()] = digest
    bad = 0
    for body in spec["bodies"]:
        if args.only and body["id"] not in args.only:
            continue
        folder = raw / body["id"]
        folder.mkdir(parents=True, exist_ok=True)
        dest = folder / body["file"]
        print(f"{body['id']}: {body['downloadUrl']}", flush=True)
        download(body["downloadUrl"], dest, body["bytes"])
        digest = sha256(dest)
        sums[f"{body['id']}/{body['file']}"] = digest
        if digest != body["sha256"]:
            print(f"  MISMATCH sha256 {digest} != pinned {body['sha256']}", file=sys.stderr)
            bad += 1
        else:
            print(f"  sha256 {digest}  ({dest.stat().st_size} bytes)")
        if args.no_epoch:
            continue
        for fits in body["epoch"]["fits"]:
            hdr = fits_header(fits["url"])
            got = (hdr.get("DATE-OBS"), float(hdr["EXPSTART"]), float(hdr["EXPEND"]), hdr.get("FILTER"))
            want = (fits["dateObs"], fits["expStartMjd"], fits["expEndMjd"], fits["filter"])
            if got != want:
                print(f"  EPOCH MISMATCH {fits['filter']}: {got} != {want}", file=sys.stderr)
                bad += 1
            else:
                print(f"  epoch {fits['filter']}: {got[0]}  MJD {got[1]}..{got[2]}  ok")
    sums_path.write_text("".join(f"{d}  {n}\n" for n, d in sorted(sums.items())))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
