#!/usr/bin/env python3
"""Fill Solar small-body physical parameters from the JPL SBDB API.

Subcommands (run in order; every step is deterministic given the cache):

  fetch   Resolve every asteroid, comet and dwarf-planet frame of the Solar pack
          to an SBDB SPK-ID, reuse identity-checked cached responses and request
          the rest from https://ssd-api.jpl.nasa.gov/sbdb.api one at a time.
          Raw responses and receipts go to .local/solar-source/sbdb/.
  build   Convert the cached raw responses into
          public/packs/solar/small-bodies/catalog.json.
  verify  Re-derive every number from the raw responses, check hashes, identity
          and coverage, and fail on any mismatch.

Identity rules (the reason this tool exists):
  * Bodies are keyed by the Solar frame id and the Solar NAIF code only. Names
    are never used to select an SBDB object, because asteroid names collide with
    planetary satellites (52 Europa / Europa, 85 Io / Io, 617 Patroclus / NAIF
    617 Pan, ...).
  * The SBDB query uses an SPK-ID derived from the Solar NAIF code, and the
    response must echo exactly that SPK-ID.
  * NAIF codes 1xxxxxxxx denote natural satellites of small bodies. SBDB has no
    satellite records, so they are probed by SPK-ID only to record the absence.

Python standard library only. Run with `python -I`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SOLAR = Path("D:/repo/solar-clean/public/packs/solar.json")
CACHE = ROOT / ".local" / "solar-source" / "sbdb"
RAW = CACHE / "raw"
MANIFEST = CACHE / "manifest.json"
LEGACY_RAW = ROOT / "public" / "packs" / "solar" / "sbdb" / "raw"
OUT = ROOT / "public" / "packs" / "solar" / "small-bodies" / "catalog.json"

API = "https://ssd-api.jpl.nasa.gov/sbdb.api"
DOC = "https://ssd-api.jpl.nasa.gov/doc/sbdb.html"
USER_AGENT = "orbcraft-solar-small-bodies/1.0 (+https://ssd-api.jpl.nasa.gov/doc/sbdb.html)"
KINDS = ("asteroid", "comet", "dwarf-planet")
REQUEST_GAP_S = 1.5

# Explicit, reviewed crosswalk for Solar frames whose NAIF code is not an SBDB
# SPK-ID: frame id -> (SBDB SPK-ID, designation the SBDB fullname must contain,
# reason). The designation is an MPC number or provisional designation, never a
# proper name, and is checked against the response, not used to select it.
CROSSWALK = {
    "pluto": (20134340, "134340",
              "Solar uses planetary NAIF 999; SBDB lists the same body as 134340 Pluto (SPK-ID 20134340)."),
    "makemake": (20136472, "136472",
                 "Solar gives no NAIF code for this dwarf-planet frame; Solar frame asteroid:136472 carries NAIF 20136472 for 136472 Makemake."),
    "1998ww31": (50031846, "1998 WW31",
                 "Solar NAIF 953031823 implies SPK 53031823, which SBDB does not know (checked 2026-12-17). SBDB holds 1998 WW31 as SPK 50031846; "
                 "the link rests on the MPC provisional designation, not on a numeric match."),
    "2001qw322": (50092534, "2001 QW322",
                  "Solar NAIF 953092511 implies SPK 53092511, which SBDB does not know (checked 2026-12-17). SBDB holds 2001 QW322 as SPK 50092534; "
                  "the link rests on the MPC provisional designation, not on a numeric match."),
}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_solar(path: Path):
    data = path.read_bytes()
    pack = json.loads(data)
    entities = {e["id"]: e for e in pack["entities"]}
    satellites: dict[str, list[str]] = {}
    for rel in pack.get("relations", []):
        if rel.get("type") == "orbits" and rel.get("from", "").startswith("solar:moon:"):
            satellites.setdefault(rel["to"], []).append(rel["from"].split(":", 2)[2])
    targets = []
    for frame in pack["frames"]:
        if "center" in frame:  # inertial SPK frames
            continue
        ent = entities.get(frame["id"])
        if not ent or ent.get("type") not in KINDS:
            continue
        naif = (ent.get("sameAs") or {}).get("naif")
        targets.append({
            "id": frame["id"],
            "type": ent["type"],
            "naif": naif,
            "label": (frame.get("label") or {}).get("en") or ent["name"].get("en"),
            "ref": ent.get("ref"),
            "satellitesInSolar": sorted(satellites.get(ent.get("ref"), [])),
        })
    return pack, sha256(data), targets


def resolve(t: dict) -> dict:
    """Map a Solar target to an SBDB SPK-ID without consulting names."""
    fid, naif = t["id"], t["naif"]
    if fid in CROSSWALK:
        spk, des, why = CROSSWALK[fid]
        return {"spk": spk, "rule": "crosswalk", "why": why, "designation": des}
    if naif is None:
        return {"spk": None, "rule": "no-naif", "why": "Solar gives no NAIF code."}
    s = str(naif)
    if len(s) == 9 and s[0] == "1":
        return {"spk": naif, "rule": "satellite-probe",
                "why": f"NAIF {naif} is a natural satellite of small body SPK {s[1:]}; SBDB has no satellite records."}
    if len(s) == 9 and s[0] == "9":
        return {"spk": int(s[1:]), "rule": "system-primary",
                "why": f"NAIF {naif} is the primary of a small-body system; SBDB SPK-ID is {s[1:]}."}
    if 2000000 < naif < 3000000:
        return {"spk": 20000000 + naif - 2000000, "rule": "legacy-naif",
                "why": f"Legacy 7-digit asteroid NAIF {naif} equals SPK-ID {20000000 + naif - 2000000}."}
    return {"spk": naif, "rule": "naif-is-spk", "why": "Solar NAIF code is the SBDB SPK-ID."}


def query_url(spk: int) -> str:
    return f"{API}?{urllib.parse.urlencode({'spk': spk, 'phys-par': 1, 'no-orbit': 1})}"


def raw_path(spk: int) -> Path:
    return RAW / f"{spk}.json"


def receipt_path(spk: int) -> Path:
    return RAW / f"{spk}.receipt.json"


def response_spk(body: bytes):
    try:
        obj = json.loads(body).get("object") or {}
    except (ValueError, AttributeError):
        return None
    try:
        return int(obj.get("spkid"))
    except (TypeError, ValueError):
        return None


def seed_from_legacy(spk: int) -> bool:
    """Reuse the earlier repo snapshot when it is the same SPK-ID."""
    src = LEGACY_RAW / f"{spk}.json"
    rec = LEGACY_RAW / f"{spk}.receipt.json"
    if not src.exists() or not rec.exists():
        return False
    body = src.read_bytes()
    if response_spk(body) != spk:
        return False
    old = json.loads(rec.read_bytes())
    RAW.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, raw_path(spk))
    receipt_path(spk).write_text(json.dumps({
        "url": old["url"], "retrievedAt": old["retrievedAt"], "status": 200,
        "sha256": sha256(body), "reusedFrom": src.relative_to(ROOT).as_posix(),
    }, indent=2) + "\n", encoding="utf-8")
    return True


def fetch_one(spk: int) -> None:
    url = query_url(spk)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                status, body = res.status, res.read()
        except urllib.error.HTTPError as err:
            status, body = err.code, err.read()
            if status in (429, 503):
                time.sleep(10 * (attempt + 1))
                continue
        break
    else:
        raise SystemExit(f"SBDB kept refusing {url}")
    RAW.mkdir(parents=True, exist_ok=True)
    raw_path(spk).write_bytes(body)
    receipt_path(spk).write_text(json.dumps({
        "url": url, "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "status": status, "sha256": sha256(body),
    }, indent=2) + "\n", encoding="utf-8")


def cmd_fetch(args) -> None:
    _, solar_sha, targets = load_solar(args.solar)
    plan = []
    for t in targets:
        r = resolve(t)
        if r["spk"] is not None and r["spk"] not in plan:
            plan.append(r["spk"])
    fetched = reused = kept = 0
    for spk in plan:
        if raw_path(spk).exists() and not args.refresh:
            kept += 1
            continue
        if not args.refresh and seed_from_legacy(spk):
            reused += 1
            continue
        fetch_one(spk)
        fetched += 1
        time.sleep(REQUEST_GAP_S)
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps({
        "solar": str(args.solar), "solarSha256": solar_sha, "api": API,
        "spkIds": plan, "userAgent": USER_AGENT, "requestGapSeconds": REQUEST_GAP_S,
    }, indent=2) + "\n", encoding="utf-8")
    print(f"targets={len(targets)} spk={len(plan)} kept={kept} reused={reused} fetched={fetched}")


# ---------------------------------------------------------------- conversion

NUM = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"


def num(text):
    if text is None:
        return None
    s = str(text).strip()
    return Decimal(s) if re.fullmatch(NUM, s) else None


def sigma(text, value):
    """Return (symmetric, lower, upper) sigma in the value's units, or Nones."""
    if text is None or value is None:
        return None, None, None
    s = str(text).strip().replace(" ", "")
    if re.fullmatch(NUM, s):
        return abs(Decimal(s)), None, None
    m = re.fullmatch(rf"-({NUM})/\+({NUM})", s) or re.fullmatch(rf"\+({NUM})/-({NUM})", s)
    if m:
        a, b = Decimal(m.group(1)), Decimal(m.group(2))
        lo, hi = (a, b) if s.startswith("-") else (b, a)
        return None, lo, hi
    m = re.fullmatch(rf"({NUM})%", s)
    if m:
        return abs(value) * Decimal(m.group(1)) / 100, None, None
    return None, None, None


ALBEDO_DERIVED = re.compile(r"\b(based on|assum\w*)\b.*\balbedo\b|\balbedo\b.*\bassum", re.I)
THERMAL = re.compile(r"neowise|IRAS|AKARI|Spitzer|Herschel|NEOWISEDIAM", re.I)


SHAPE = re.compile(r"occult|radar|arecibo|goldstone|volume|shape model|spheroid|equivalent diameter", re.I)
# basis -> record field prefix. Only the first three populate diameterM.
DIAMETER_FIELD = {
    "thermal-infrared": "diameter",
    "occultation-radar-or-shape": "diameter",
    "reported-with-uncertainty": "diameter",
    "absolute-magnitude-and-albedo": "diameterFromMagnitude",
    "method-unstated": "diameterMethodUnstated",
}


def diameter_basis(p) -> str:
    text = f"{p.get('notes') or ''} {p.get('ref') or ''}"
    if ALBEDO_DERIVED.search(p.get("notes") or ""):
        return "absolute-magnitude-and-albedo"
    if THERMAL.search(text):
        return "thermal-infrared"
    if SHAPE.search(text):
        return "occultation-radar-or-shape"
    if str(p.get("sigma") or "").strip():
        return "reported-with-uncertainty"
    return "method-unstated"


def param(rows, name):
    hits = [p for p in rows if p.get("name") == name]
    return hits[0] if hits else None


SCALE = {("diameter", "km"): Decimal(1000), ("GM", "km^3/s^2"): Decimal(10) ** 9, ("rot_per", "h"): Decimal(1)}


def convert(rows, name):
    p = param(rows, name)
    if p is None:
        return None
    factor = SCALE.get((name, p.get("units")))
    v = num(p.get("value"))
    if factor is None or v is None:
        return {"raw": p, "value": None, "problem": f"unparsed value or units {p.get('value')!r} {p.get('units')!r}"}
    s, lo, hi = sigma(p.get("sigma"), v)
    out = {"raw": p, "value": float(v * factor)}
    if s is not None:
        out["sigma"] = float(s * factor)
    if lo is not None:
        out["lower"], out["upper"] = float(lo * factor), float(hi * factor)
    if p.get("sigma") not in (None, "") and s is None and lo is None:
        out["problem"] = f"unparsed sigma {p.get('sigma')!r}"
    return out


def source_block(p):
    out = {"value": p.get("value"), "sigma": p.get("sigma"), "units": p.get("units")}
    if p.get("ref"):
        out["reference"] = p["ref"]
    if p.get("notes"):
        out["notes"] = p["notes"]
    return out


def build_record(t, r, cache):
    rec = {"id": t["id"], "naif": t["naif"], "kind": t["type"], "label": t["label"],
           "sbdbSpkId": r["spk"], "resolution": r["rule"], "resolutionNote": r["why"]}
    if t["satellitesInSolar"]:
        rec["satellitesInSolar"] = t["satellitesInSolar"]
    warnings = []
    if r["spk"] is None:
        rec["status"] = "unresolved"
        return rec, warnings
    receipt = json.loads(receipt_path(r["spk"]).read_bytes())
    body = raw_path(r["spk"]).read_bytes()
    rec["sourceUrl"] = receipt["url"]
    rec["retrieved"] = receipt["retrievedAt"]
    rec["sourceSha256"] = sha256(body)
    data = json.loads(body)
    obj = data.get("object")
    if not obj:
        rec["status"] = "not-in-sbdb"
        rec["sbdbMessage"] = data.get("message") or data.get("error") or "no object"
        if r["rule"] != "satellite-probe":
            warnings.append(f"{t['id']}: SBDB returned no object for SPK {r['spk']}")
        return rec, warnings
    if response_spk(body) != r["spk"]:
        raise SystemExit(f"{t['id']}: SBDB answered SPK {obj.get('spkid')} for request {r['spk']}")
    if r["rule"] == "satellite-probe":
        raise SystemExit(f"{t['id']}: satellite probe unexpectedly matched {obj.get('fullname')}")
    if r.get("designation") and r["designation"] not in (obj.get("fullname") or ""):
        raise SystemExit(f"{t['id']}: SBDB SPK {r['spk']} is {obj.get('fullname')!r}, not designation {r['designation']!r}")
    rec["status"] = "matched"
    rec["sbdbFullname"] = obj.get("fullname")
    rec["sbdbKind"] = obj.get("kind")
    label = re.sub(r"[^a-z0-9]", "", (t["label"] or "").lower())
    full = re.sub(r"[^a-z0-9]", "", (obj.get("fullname") or "").lower())
    if label and label not in full and not any(label in re.sub(r"[^a-z0-9]", "", a.lower()) for a in [obj.get("shortname") or ""]):
        rec["labelConflict"] = f"Solar label {t['label']!r} does not appear in SBDB fullname {obj.get('fullname')!r}; record follows the NAIF/SPK identity."
        warnings.append(f"{t['id']}: {rec['labelConflict']}")
    rows = data.get("phys_par") or []
    refs = []

    d = convert(rows, "diameter")
    if d:
        basis = diameter_basis(d["raw"])
        rec["diameterBasis"] = basis
        prefix = DIAMETER_FIELD[basis]
        if d["value"] is not None:
            rec[prefix + "M"] = d["value"]
            if "sigma" in d:
                rec[prefix + "SigmaM"] = d["sigma"]
            if "lower" in d:
                rec[prefix + "SigmaLowerM"], rec[prefix + "SigmaUpperM"] = d["lower"], d["upper"]
        if "problem" in d:
            warnings.append(f"{t['id']} diameter: {d['problem']}")
        rec["diameterSource"] = source_block(d["raw"])
        refs.append(d["raw"].get("ref"))
    g = convert(rows, "GM")
    if g:
        if g["value"] is not None:
            rec["gmM3S2"] = g["value"]
            if "sigma" in g:
                rec["gmSigmaM3S2"] = g["sigma"]
            if "lower" in g:
                rec["gmSigmaLowerM3S2"], rec["gmSigmaUpperM3S2"] = g["lower"], g["upper"]
        if "problem" in g:
            warnings.append(f"{t['id']} GM: {g['problem']}")
        rec["gmSource"] = source_block(g["raw"])
        refs.append(g["raw"].get("ref"))
    rp = convert(rows, "rot_per")
    if rp:
        if rp["value"] is not None:
            rec["rotationHours"] = rp["value"]
            if "sigma" in rp:
                rec["rotationSigmaHours"] = rp["sigma"]
            if "lower" in rp:
                rec["rotationSigmaLowerHours"], rec["rotationSigmaUpperHours"] = rp["lower"], rp["upper"]
        if "problem" in rp:
            warnings.append(f"{t['id']} rot_per: {rp['problem']}")
        rec["rotationSource"] = source_block(rp["raw"])
        refs.append(rp["raw"].get("ref"))
    for name, key in (("extent", "extentKm"), ("density", "densityGcm3"), ("albedo", "albedo"), ("H", "absoluteMagnitudeH")):
        p = param(rows, name)
        if p:
            rec[key] = source_block(p)
    refs = [x for x in dict.fromkeys(refs) if x]
    if refs:
        rec["reference"] = " | ".join(refs)
    return rec, warnings


def solar_commit(path: Path):
    import subprocess
    try:
        out = subprocess.run(["git", "-C", str(path.parent), "rev-parse", "HEAD"], capture_output=True, text=True, timeout=30)
        dirty = subprocess.run(["git", "-C", str(path.parent), "status", "--porcelain", "--", str(path)], capture_output=True, text=True, timeout=30)
    except OSError:
        return None
    head = out.stdout.strip() or None
    return f"{head}+dirty" if head and dirty.stdout.strip() else head


def cmd_build(args) -> None:
    _, solar_sha, targets = load_solar(args.solar)
    records, warnings = [], []
    for t in targets:
        rec, w = build_record(t, resolve(t), None)
        records.append(rec)
        warnings.extend(w)
    retrieved = sorted({r["retrieved"] for r in records if r.get("retrieved")})
    catalog = {
        "sourceUrl": API,
        "documentation": DOC,
        "retrieved": retrieved[-1] if retrieved else None,
        "retrievedRange": [retrieved[0], retrieved[-1]] if retrieved else None,
        "solar": {"path": "public/packs/solar.json", "commit": solar_commit(args.solar), "sha256": solar_sha,
                  "selection": "non-inertial frames (no 'center') whose entity type is asteroid, comet or dwarf-planet"},
        "generator": "tools/solar/small-bodies/small_bodies.py",
        "units": {
            "diameterM": "metre, SBDB 'diameter' (km) x 1000; effective (volume- or area-equivalent) diameter as reported",
            "gmM3S2": "m^3 s^-2, SBDB 'GM' (km^3/s^2) x 1e9",
            "rotationHours": "hour, SBDB 'rot_per'; synodic rotation period",
            "*SigmaM / *SigmaM3S2 / rotationSigmaHours": "SBDB 1-sigma as reported, same scaling; percentages converted to absolute; asymmetric '-a/+b' given as *SigmaLower*/*SigmaUpper*",
        },
        "constraints": [
            "Only values present in the SBDB response are given; nothing is estimated or filled from other catalogues.",
            "diameterM holds only SBDB diameters whose source states or implies a measurement: thermal-infrared fits (NEOWISE, IRAS, AKARI), occultation, radar or shape/volume models, or a value published with an uncertainty. Diameters whose notes say they were derived from absolute magnitude with an assumed or adopted albedo go to diameterFromMagnitudeM; diameters with no uncertainty and no stated method go to diameterMethodUnstatedM. Neither is ever copied into diameterM. diameterBasis names the class. SBDB itself does not compute H-based diameters.",
            "Thermal-infrared diameters (NEOWISE, IRAS, AKARI) are model fits (NEATM etc.) to measured fluxes; their sigma is the catalogue fit uncertainty.",
            "GM for a body listed with satellitesInSolar, or whose source notes mention a binary, may be a system value derived from the satellite orbit; consult gmSource.",
            "Rotation periods are synodic as SBDB labels them; LCDB-sourced values carry quality codes only in rotationSource.notes.",
            "Identity: records are keyed by Solar frame id and Solar NAIF code; SBDB is queried by SPK-ID and the response must echo it. Names are never used for selection.",
            "Each record's sourceSha256 hashes the exact raw response kept under .local/solar-source/sbdb/raw (not published).",
        ],
        "count": len(records),
        "coverage": {
            "matched": sum(r.get("status") == "matched" for r in records),
            "diameterM": sum("diameterM" in r for r in records),
            "diameterFromMagnitudeM": sum("diameterFromMagnitudeM" in r for r in records),
            "diameterMethodUnstatedM": sum("diameterMethodUnstatedM" in r for r in records),
            "gmM3S2": sum("gmM3S2" in r for r in records),
            "rotationHours": sum("rotationHours" in r for r in records),
            "byKind": {k: sum(r["kind"] == k for r in records) for k in KINDS},
        },
        "warnings": warnings,
        "records": records,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(catalog["coverage"]))
    for w in warnings:
        print("warning:", w)


def cmd_verify(args) -> None:
    _, solar_sha, targets = load_solar(args.solar)
    cat = json.loads(OUT.read_bytes())
    errors = []
    if cat["solar"]["sha256"] != solar_sha:
        errors.append("Solar pack changed since build; rerun fetch/build")
    by_id = {r["id"]: r for r in cat["records"]}
    if len(by_id) != len(cat["records"]):
        errors.append("duplicate record ids")
    want = {t["id"]: t for t in targets}
    if set(by_id) != set(want):
        errors.append(f"id set differs: missing={sorted(set(want) - set(by_id))} extra={sorted(set(by_id) - set(want))}")
    for fid, rec in by_id.items():
        t = want.get(fid)
        if not t:
            continue
        if rec["naif"] != t["naif"]:
            errors.append(f"{fid}: naif {rec['naif']} != Solar {t['naif']}")
        r = resolve(t)
        if rec["sbdbSpkId"] != r["spk"]:
            errors.append(f"{fid}: spk {rec['sbdbSpkId']} != resolved {r['spk']}")
        if r["spk"] is None:
            continue
        body = raw_path(r["spk"]).read_bytes()
        if rec.get("sourceSha256") != sha256(body):
            errors.append(f"{fid}: raw hash mismatch")
        receipt = json.loads(receipt_path(r["spk"]).read_bytes())
        if receipt.get("sha256") != sha256(body):
            errors.append(f"{fid}: receipt hash mismatch")
        if rec.get("sourceUrl") != receipt["url"]:
            errors.append(f"{fid}: sourceUrl differs from receipt")
        data = json.loads(body)
        if rec["status"] == "matched":
            if response_spk(body) != r["spk"]:
                errors.append(f"{fid}: SBDB object SPK differs")
            if r["rule"] == "satellite-probe":
                errors.append(f"{fid}: satellite resolved to an SBDB object")
            if r.get("designation") and r["designation"] not in (data["object"].get("fullname") or ""):
                errors.append(f"{fid}: crosswalk designation {r['designation']} absent from SBDB fullname")
        elif r["rule"] != "satellite-probe":
            errors.append(f"{fid}: no SBDB object for a non-satellite target")
        rows = data.get("phys_par") or []
        for name, key, sig in (("diameter", None, None), ("GM", "gmM3S2", "gmSigmaM3S2"), ("rot_per", "rotationHours", "rotationSigmaHours")):
            c = convert(rows, name)
            if name == "diameter":
                if c is None:
                    if any(k.startswith("diameter") and k not in ("diameterBasis",) for k in rec):
                        errors.append(f"{fid}: diameter without source")
                    continue
                prefix = DIAMETER_FIELD[diameter_basis(c["raw"])]
                key, sig = prefix + "M", prefix + "SigmaM"
                for other in set(DIAMETER_FIELD.values()) - {prefix}:
                    if other + "M" in rec:
                        errors.append(f"{fid}: diameter in wrong field {other}M")
            if c is None or c["value"] is None:
                if key in rec:
                    errors.append(f"{fid}: {key} present without parseable source")
                continue
            if rec.get(key) != c["value"]:
                errors.append(f"{fid}: {key} {rec.get(key)} != {c['value']}")
            if rec.get(sig) != c.get("sigma"):
                errors.append(f"{fid}: {sig} {rec.get(sig)} != {c.get('sigma')}")
        for key in ("diameterM", "gmM3S2", "rotationHours"):
            if key in rec and not (isinstance(rec[key], float) and rec[key] > 0):
                errors.append(f"{fid}: {key} not a positive number")
    # Explicit identity traps: numbered-asteroid/satellite collisions.
    for fid, rec in by_id.items():
        if rec.get("status") == "matched" and rec["kind"] in ("asteroid", "dwarf-planet") and rec.get("sbdbKind", "").startswith("c"):
            errors.append(f"{fid}: asteroid matched a comet record")
        if rec.get("status") == "matched" and rec["kind"] == "comet" and not rec.get("sbdbKind", "").startswith("c"):
            errors.append(f"{fid}: comet matched a non-comet record")
    for e in errors:
        print("error:", e)
    print(f"records={len(by_id)} errors={len(errors)} warnings={len(cat['warnings'])}")
    if errors:
        sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=("fetch", "build", "verify", "all"))
    ap.add_argument("--solar", type=Path, default=DEFAULT_SOLAR, help="Solar pack solar.json (read only)")
    ap.add_argument("--refresh", action="store_true", help="fetch: ignore caches and request every SPK-ID again")
    args = ap.parse_args()
    if args.command in ("fetch", "all"):
        cmd_fetch(args)
    if args.command in ("build", "all"):
        cmd_build(args)
    if args.command in ("verify", "all"):
        cmd_verify(args)


if __name__ == "__main__":
    main()
