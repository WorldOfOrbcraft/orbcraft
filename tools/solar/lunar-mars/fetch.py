"""Download the pinned Moon/Mars upstream files and verify their SHA-256.

Usage (from the repository root):
    uv run --no-project python -I tools/solar/lunar-mars/fetch.py [--out DIR] [--only KEY ...]

Files go to DIR/raw (default .local/solar-source/lunar-mars/raw). Existing
files are resumed (HTTP Range) and re-hashed. A mismatch against a pinned hash
in sources.json exits non-zero; unpinned hashes are printed so they can be
pinned. Hashes are also written to DIR/raw/SHA256SUMS.
Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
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
    req = urllib.request.Request(url, headers=headers)
    try:
        resp = urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as err:
        if err.code == 416 and have:  # already complete; the hash check decides
            return
        raise
    with resp:
        mode = "ab" if have and resp.status == 206 else "wb"
        if mode == "wb":
            have = 0
        total = resp.headers.get("Content-Length")
        total = int(total) + have if total else None
        done = have
        with dest.open(mode) as f:
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                if total and done % (64 << 20) < (1 << 20):
                    print(f"  {dest.name}: {done / total:6.1%}", flush=True)
    if expected_bytes is not None and dest.stat().st_size != expected_bytes:
        raise SystemExit(f"{dest.name}: size {dest.stat().st_size} != {expected_bytes}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".local/solar-source/lunar-mars"))
    ap.add_argument("--only", nargs="*", default=None)
    args = ap.parse_args()
    raw = Path(args.out) / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    spec = json.loads((HERE / "sources.json").read_text(encoding="utf8"))
    sums: dict[str, str] = {}
    sums_path = raw / "SHA256SUMS"
    if sums_path.exists():
        for line in sums_path.read_text().splitlines():
            digest, name = line.split(maxsplit=1)
            sums[name.strip()] = digest
    bad = 0
    for entry in spec["files"]:
        if args.only and entry["key"] not in args.only:
            continue
        dest = raw / entry["file"]
        print(f"{entry['key']}: {entry['url']}", flush=True)
        download(entry["url"], dest, entry.get("bytes"))
        digest = sha256(dest)
        sums[entry["file"]] = digest
        pinned = entry.get("sha256")
        if pinned and pinned != digest:
            print(f"  MISMATCH {entry['file']}: {digest} != pinned {pinned}", file=sys.stderr)
            bad += 1
        else:
            print(f"  sha256 {digest}{'' if pinned else '  (unpinned)'}")
    sums_path.write_text("".join(f"{d}  {n}\n" for n, d in sorted(sums.items())))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
