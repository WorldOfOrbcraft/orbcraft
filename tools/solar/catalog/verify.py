"""Independent CSPICE check of every src/solar/records.ts state row.

    rtk uv run --with spiceypy python -I tools/solar/catalog/verify.py

For each state row it furnishes the declared kernel pool of the matching record in
public/packs/solar/states/catalog.json (later files take precedence), re-hashes each
kernel against that catalog, and compares spkgeo(target, et, 'J2000', 0) with the row.
It also checks that each row's basis agrees with the states record (0 body, 1 primary
of a small-body system whose chain runs through the system barycentre, 2 system
barycentre only) and that the primary offsets equal spkgeo(primary, et, 'J2000', system).
Exits non-zero on any failure. Reads SOLAR_ROOT (default D:/repo/solar-clean); writes nothing.
"""
import hashlib
import json
import math
import os
import sys
from pathlib import Path

import spiceypy as sp

ORBCRAFT = Path(__file__).resolve().parents[3]
SOLAR = Path(os.environ.get("SOLAR_ROOT", "D:/repo/solar-clean"))
states = json.loads((ORBCRAFT / "public/packs/solar/states/catalog.json").read_text("utf8"))
text = (ORBCRAFT / "src/solar/records.ts").read_text("utf8")


def block(name):
    start = text.index(f"export const {name}")
    return json.loads(text[text.index("= [", start) + 2:text.index("\n]", start) + 2])


rows = block("STATE_ROWS")
offsets = {o["id"]: o for o in block("PRIMARY_OFFSETS")}
manifest = {f["id"]: f for f in json.loads((SOLAR / "src/data/ephemeris-manifest-full.json").read_text("utf8"))["files"]}
by_id = {r["id"]: r for r in states["records"]}
systems = {s["id"]: s for s in states["systems"]}
et = states["epochEt"]
failures = []
worst = [0.0, 0.0]
hashed = {}

by_pool = {}
for row in rows:
    src = by_id.get(row[0])
    if src is None:
        failures.append(f"{row[0]}: no states record")
        continue
    by_pool.setdefault(src["source"]["pool"], []).append((row, src))

for pool_key, items in by_pool.items():
    sp.kclear()
    for kid in states["pools"][pool_key]:
        # Every pool member, including those no chain selected, so CSPICE precedence sees the whole pool.
        meta = manifest[kid]
        path = SOLAR / "public/data/ephemerides" / meta["path"]
        listed = states["kernels"].get(kid)
        if kid not in hashed:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            hashed[kid] = digest == meta["sha256"] and (listed is None or listed["sha256"] == digest)
        if not hashed[kid]:
            failures.append(f"{kid}: SHA-256 mismatch")
        sp.furnsh(str(path))
    for row, src in items:
        rid, target, *vec, basis = row
        want = 2 if src["target"] == "system-barycentre" else 1 if "systemNaif" in src else 0
        if basis != want or target != src["naif"]:
            failures.append(f"{rid}: basis {basis} / target {target} disagree with the states record")
        if basis == 1:
            sysrec, off = systems[rid], offsets.get(rid)
            o, _ = sp.spkgeo(target, et, "J2000", sysrec["system"])
            if off is None or off["system"] != sysrec["system"] or math.dist(o[:3], off["offsetKm"]) > 1e-6 or math.dist(o[3:], off["offsetKmS"]) > 1e-9:
                failures.append(f"{rid}: primary offset differs from CSPICE")
        state, _ = sp.spkgeo(target, et, "J2000", 0)
        dp = math.dist(state[:3], vec[:3])
        dv = math.dist(state[3:], vec[3:])
        worst = [max(worst[0], dp), max(worst[1], dv)]
        if dp > 1e-6 + 1e-15 * math.hypot(*vec[:3]) or dv > 1e-9:
            failures.append(f"{rid}: CSPICE differs by {dp} km, {dv} km/s")
        if [*src["positionKm"], *src["velocityKmS"]] != vec:
            failures.append(f"{rid}: row differs from the states catalog")
sp.kclear()

print(json.dumps({"rows": len(rows), "pools": len(by_pool), "primaryRows": sum(r[-1] == 1 for r in rows),
                  "systemBarycentreRows": sum(r[-1] == 2 for r in rows),
                  "maxDeltaPositionKm": worst[0], "maxDeltaVelocityKmS": worst[1],
                  "toolkit": sp.tkvrsn("TOOLKIT"), "failures": failures, "passed": not failures}, indent=1))
sys.exit(1 if failures else 0)
