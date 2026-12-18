"""Independent check of src/solar/earthWaterDeltas.ts against the published earth/water-<W>.u8.gz levels.

For every level: parse the TS, base64 -> gunzip -> records; records ascending, disjoint, inside one row, in bounds, non-empty;
apply XOR to the published grid -> target; target sha256 equals .local/polar-display/manifest.json; applying again restores
the published bytes exactly; every changed cell lies in the allowed geometry (south of 89S, or within 0.4 deg + one cell of the
antimeridian at Ross Sea -79..-67 or Arctic >= 83); no other byte differs. --rebuild also reruns polar_display.py into a
scratch directory and requires a byte-identical TS. Usage: python tools/solar/surfaces/verify_polar_display.py [--rebuild]
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import json
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
TS = REPO / "src/solar/earthWaterDeltas.ts"
PUB = REPO / "public/packs/solar/surfaces/earth"
MAN = REPO / ".local/polar-display/manifest.json"
sha = lambda b: hashlib.sha256(b).hexdigest()  # noqa: E731


def parse_ts(text: str) -> dict[str, str]:
    body = text.split("export const earthWaterDeltas: Readonly<Record<string, string>> = {", 1)[1].rsplit("};", 1)[0]
    out = {}
    for m in re.finditer(r'"([0-9a-f]{64})":\s*((?:"[A-Za-z0-9+/=]*"\s*\+?\s*)+),', body):
        out[m.group(1)] = "".join(re.findall(r'"([A-Za-z0-9+/=]*)"', m.group(2)))
    assert text.count("export ") == 1 and len(out) == body.count('":'), "unexpected TS shape"
    return out


def records(data: bytes, w: int, n: int):
    i, last = 0, -1
    while i < len(data):
        start, ln = struct.unpack_from("<IH", data, i)
        i += 6
        assert ln > 0 and start > last and start + ln <= n and start // w == (start + ln - 1) // w, (start, ln)
        yield start, data[i:i + ln]
        i += ln
        last = start + ln - 1
    assert i == len(data)


def allowed(w: int) -> np.ndarray:
    h = w // 2
    top = 90 - np.arange(h) * 180 / h
    bot = top - 180 / h
    lw, le = -180 + np.arange(w) * 360 / w, -180 + (np.arange(w) + 1) * 360 / w
    pole = bot < -89.0
    band = ((top > -79 - 1 / 120) & (bot < -67 + 1 / 120)) | (top > 83 - 1 / 120)
    seam = (lw < -180 + 0.4) | (le > 180 - 0.4)
    return pole[:, None] | (band[:, None] & seam[None, :])


def main() -> int:
    text = TS.read_text()
    deltas = parse_ts(text)
    man = json.loads(MAN.read_text())
    ok = True
    for lw_s, L in man["levels"].items():
        w = int(lw_s)
        h = w // 2
        pub_gz = (PUB / f"water-{w}.u8.gz").read_bytes()
        pub = gzip.decompress(pub_gz)
        key = sha(pub)
        assert key in deltas, f"{w}: no delta for published decodedSha256 {key}"
        gz = base64.b64decode(deltas[key], validate=True)
        assert gz[4:8] == b"\0\0\0\0", "gzip mtime must be 0"
        g = bytearray(pub)
        nrun = 0
        for start, x in records(gzip.decompress(gz), w, len(pub)):
            nrun += 1
            for j, b in enumerate(x):
                g[start + j] ^= b
        tgt = bytes(g)
        back = bytearray(tgt)
        for start, x in records(gzip.decompress(gz), w, len(pub)):
            for j, b in enumerate(x):
                back[start + j] ^= b
        a = np.frombuffer(pub, np.uint8).reshape(h, w)
        t = np.frombuffer(tgt, np.uint8).reshape(h, w)
        diff = a != t
        outside = int((diff & ~allowed(w)).sum())
        res = {"published_gz_sha256": sha(pub_gz) == L["published_gz_sha256"], "key_is_published_decoded": key == L["original_decoded_sha256"],
               "target_sha256": sha(tgt) == L["target_decoded_sha256"], "reverse_restores": bytes(back) == pub,
               "cells_changed": int(diff.sum()) == L["cells_changed"], "outside_allowed": outside == 0, "runs": nrun == L["runs"]}
        print(w, res, {"changed": int(diff.sum()), "outside": outside})
        ok &= all(res.values())
    if "--rebuild" in sys.argv:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "earthWaterDeltas.ts"
            subprocess.run([sys.executable, str(HERE / "polar_display.py"), "--out-ts", str(p), "--work", d], check=True,
                           stdout=subprocess.DEVNULL)
            same = p.read_bytes() == TS.read_bytes()
            print("rebuild byte-identical:", same)
            ok &= same
    print("OK" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
