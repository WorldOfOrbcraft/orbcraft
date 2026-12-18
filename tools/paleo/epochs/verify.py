"""Verify public/packs/paleo/epochs.

Default (no raw sources needed): manifest schema, every file's size and sha256,
gunzip lengths, finite values, level-to-level decimation equality cell by cell,
no unlisted files, provenance agreement.

--sources: additionally compares every cell of every level against the original
archives (Scotese ZIP members, PaleoMIST NetCDFs from Homo's read-only ZIP), and
against Evo's frame locks and Homo's published assets.

    python -I tools/paleo/epochs/verify.py [--sources] [--epochs public/packs/paleo/epochs]
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path

import numpy as np

W_S, H_S = 3601, 1801
SCOTESE_LEVELS = [(361, 181, 10), (1201, 601, 3), (3601, 1801, 1)]
PALEOMIST_LEVELS = [(361, 181), (1441, 721)]
SCOTESE_ARCHIVE_SHA256 = "ab360184d8260a815ef5ed6b8b4e0abdbf99ef5ee8aa87dfd070af323ceb42da"
FRAME_KEYS = ["id", "series", "yearsBP", "ageNote", "credit", "sourceUrl", "license", "encoding", "levels"]
LEVEL_KEYS = ["file", "width", "height", "bytes", "sha256", "decodedSha256"]

errors: list[str] = []
cells_checked = 0


def fail(msg: str) -> None:
    errors.append(msg)
    print("FAIL", msg, flush=True)


def sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def load_level(root: Path, frame: dict, level: dict):
    """Return (planes, packed bytes) after checking size, hash and decoded length."""
    path = root / level["file"]
    if not path.is_file():
        fail(f"{frame['id']}: missing {level['file']}")
        return None
    packed = path.read_bytes()
    if len(packed) != level["bytes"]:
        fail(f"{level['file']}: bytes {len(packed)} != manifest {level['bytes']}")
    if sha(packed) != level["sha256"]:
        fail(f"{level['file']}: sha256 differs from manifest")
    try:
        raw = gzip.decompress(packed)
    except Exception as exc:  # noqa: BLE001
        fail(f"{level['file']}: not valid gzip ({exc})")
        return None
    w, h = level["width"], level["height"]
    if frame["encoding"] == "i16":
        if len(raw) != w * h * 2:
            fail(f"{level['file']}: decoded {len(raw)} != {w * h * 2}")
            return None
        return np.frombuffer(raw, dtype="<i2").reshape(h, w), raw
    if len(raw) != w * h * 8:
        fail(f"{level['file']}: decoded {len(raw)} != {w * h * 8}")
        return None
    planes = np.frombuffer(raw, dtype="<f4").reshape(2, h, w)
    if not np.isfinite(planes).all():
        fail(f"{level['file']}: non-finite float")
    return planes, raw


def check_manifest(root: Path, manifest: dict) -> None:
    if manifest.get("version") != 1 or set(manifest) != {"version", "frames"}:
        fail("manifest top level must be exactly {version:1, frames}")
    ids = set()
    scotese_ages, paleomist_bps = [], []
    for f in manifest["frames"]:
        if list(f) != FRAME_KEYS:
            fail(f"{f.get('id')}: frame keys {list(f)} != {FRAME_KEYS}")
        fid = f["id"]
        if fid in ids:
            fail(f"duplicate id {fid}")
        ids.add(fid)
        for k in ("ageNote", "credit", "sourceUrl", "license"):
            if not isinstance(f[k], str) or not f[k]:
                fail(f"{fid}: {k} empty")
        if f["series"] == "scotese":
            m = re.fullmatch(r"scotese-(\d+)", fid)
            if not m or int(m.group(1)) * 1_000_000 != f["yearsBP"]:
                fail(f"{fid}: id/yearsBP mismatch")
            scotese_ages.append(f["yearsBP"] // 1_000_000)
            if f["encoding"] != "i16":
                fail(f"{fid}: encoding")
            if f["license"] != "CC-BY-4.0" or "zenodo.5460860" not in f["sourceUrl"]:
                fail(f"{fid}: license/source")
            dims = [(w, h) for w, h, _ in SCOTESE_LEVELS]
        elif f["series"] == "paleomist":
            m = re.fullmatch(r"paleomist-(\d+)", fid)
            if not m or int(m.group(1)) != f["yearsBP"]:
                fail(f"{fid}: id/yearsBP mismatch")
            paleomist_bps.append(f["yearsBP"])
            if f["encoding"] != "f32-ice":
                fail(f"{fid}: encoding")
            if f["license"] != "CC-BY-4.0" or "PANGAEA.905800" not in f["sourceUrl"]:
                fail(f"{fid}: license/source")
            dims = PALEOMIST_LEVELS
        else:
            fail(f"{fid}: unknown series")
            continue
        got = [(lv["width"], lv["height"]) for lv in f["levels"]]
        if got != dims:
            fail(f"{fid}: levels {got} != {dims}")
        for lv in f["levels"]:
            if list(lv) != LEVEL_KEYS:
                fail(f"{lv.get('file')}: level keys")
            ext = "i16" if f["encoding"] == "i16" else "f32"
            if lv["file"] != f"{f['series']}/{f['yearsBP'] // 1_000_000 if f['series'] == 'scotese' else f['yearsBP']}-{lv['width']}x{lv['height']}.{ext}.gz":
                fail(f"{lv['file']}: unexpected file name")
    if sorted(scotese_ages) != list(range(0, 541, 5)):
        fail("scotese ages are not exactly 0..540 step 5")
    if sorted(paleomist_bps) != list(range(0, 80001, 2500)):
        fail("paleomist epochs are not exactly 0..80000 step 2500")
    listed = {lv["file"] for f in manifest["frames"] for lv in f["levels"]}
    on_disk = {p.relative_to(root).as_posix() for sub in ("scotese", "paleomist") for p in (root / sub).glob("*") if p.is_file()}
    if on_disk != listed:
        fail(f"unlisted or missing files: {sorted(on_disk ^ listed)[:5]}")


def check_levels(root: Path, manifest: dict, prov: dict) -> dict:
    """Check hashes, levels against each other and provenance. Returns decoded full data keyed by frame id lazily."""
    global cells_checked
    prov_by_id = {p["id"]: p for p in prov["frames"]}
    if set(prov_by_id) != {f["id"] for f in manifest["frames"]}:
        fail("provenance ids differ from manifest ids")
    for f in manifest["frames"]:
        loaded = [load_level(root, f, lv) for lv in f["levels"]]
        if any(x is None for x in loaded):
            continue
        for lv, (_, raw) in zip(f["levels"], loaded):
            pl = {x["file"]: x for x in prov_by_id[f["id"]]["levels"]}[lv["file"]]
            if lv["decodedSha256"] != pl["decodedSha256"] or pl["decodedSha256"] != sha(raw) or pl["decodedBytes"] != len(raw):
                fail(f"{lv['file']}: provenance decoded hash/size differs")
        if f["series"] == "scotese":
            full = loaded[-1][0]
            if full.min() < -32768 or full.max() > 32767:
                fail(f"{f['id']}: range")
            for (w, h, stride), (grid, _) in zip(SCOTESE_LEVELS[:-1], loaded[:-1]):
                if not np.array_equal(grid, full[::stride, ::stride]):
                    fail(f"{f['id']}: {w}x{h} is not the exact stride-{stride} decimation of the full grid")
                cells_checked += grid.size
            cells_checked += full.size
            pv = prov_by_id[f["id"]]
            if pv["elevationM"] != {"min": int(full.min()), "max": int(full.max())}:
                fail(f"{f['id']}: elevation range in provenance")
            if pv["datelineColumnsEqual"] != bool(np.array_equal(full[:, 0], full[:, -1])):
                fail(f"{f['id']}: dateline flag in provenance")
        else:
            for (planes, _), (w, h) in zip(loaded, PALEOMIST_LEVELS):
                if planes.shape != (2, h, w):
                    fail(f"{f['id']}: plane shape")
                if planes[1].min() < -50 or planes[1].max() > 6000:
                    fail(f"{f['id']}: grounded ice thickness outside plausible -50 .. 6000 m")
                if not (-12000 < planes[0].min() and planes[0].max() < 9000):
                    fail(f"{f['id']}: surface outside -12000 .. 9000 m")
                cells_checked += planes.size
    return prov_by_id


def check_sources(root: Path, manifest: dict, prov: dict, args: argparse.Namespace) -> None:
    global cells_checked
    from netCDF4 import Dataset

    by_id = {f["id"]: f for f in manifest["frames"]}
    prov_by_id = {p["id"]: p for p in prov["frames"]}

    # Scotese: original archive.
    h = hashlib.sha256()
    with args.scotese_zip.open("rb") as f:
        while block := f.read(1 << 24):
            h.update(block)
    if h.hexdigest() != SCOTESE_ARCHIVE_SHA256 or prov["series"]["scotese"]["archive"]["sha256"] != SCOTESE_ARCHIVE_SHA256:
        fail("Scotese archive sha256")
    evo = json.loads(args.evo_manifest.read_text(encoding="utf-8"))
    evo_by_age = {fr["archiveNominalAgeMa"]: fr for fr in evo["frames"]}
    tmp = args.work / "verify-frame.nc"
    with zipfile.ZipFile(args.scotese_zip) as z:
        for fid, pv in sorted(prov_by_id.items()):
            if not fid.startswith("scotese-"):
                continue
            age = pv["nominalAgeMa"]
            info = z.getinfo(pv["memberPath"])
            member = z.read(info)
            if sha(member) != pv["memberSha256"] or sha(member) != evo_by_age[age]["memberSha256"]:
                fail(f"{fid}: member sha256")
            tmp.write_bytes(member)
            with Dataset(tmp) as ds:
                src = np.asarray(ds.variables["z"][:])
                desc = str(ds.getncattr("description"))
            if desc != pv["internalDescription"] or desc != evo_by_age[age]["internalDescription"]:
                fail(f"{fid}: internal description")
            if src.shape != (H_S, W_S) or not np.array_equal(src, np.rint(src)):
                fail(f"{fid}: source grid shape/integrality")
            src16 = src.astype("<i2")
            if not np.array_equal(src, src16.astype(src.dtype)):
                fail(f"{fid}: int16 conversion lossy")
            for (w, hh, stride), lv in zip(SCOTESE_LEVELS, by_id[fid]["levels"]):
                got = np.frombuffer(gzip.decompress((root / lv["file"]).read_bytes()), dtype="<i2").reshape(hh, w)
                if not np.array_equal(got, src16[::stride, ::stride]):
                    fail(f"{fid}: {w}x{hh} differs from source")
                cells_checked += got.size
            if sha(src16.tobytes()) != evo_by_age[age]["grid"]["decodedSha256"]:
                fail(f"{fid}: differs from Evo's decoded lock")
            if sha(np.ascontiguousarray(src16[::3, ::3]).tobytes()) != evo_by_age[age]["webPreviewGrid"]["decodedSha256"]:
                fail(f"{fid}: differs from Evo's preview lock")
        tmp.unlink(missing_ok=True)
    print("scotese sources compared cell by cell", flush=True)

    # PaleoMIST: author NetCDFs extracted from Homo's read-only ZIP by the build.
    homo_receipt = json.loads(args.homo_receipt.read_text(encoding="utf-8"))
    homo_files = {f["bp"]: f for f in homo_receipt["files"]}
    for key, (w, hh), li in (("overview", PALEOMIST_LEVELS[0], 0), ("full", PALEOMIST_LEVELS[1], 1)):
        nc = args.work / "raw" / f"paleomist-{key}.nc"
        digest = hashlib.sha256(nc.read_bytes()).hexdigest()
        if digest != prov["series"]["paleomist"]["memberSha256"][key]:
            fail(f"paleomist {key} NetCDF sha256")
        ds = Dataset(nc)
        try:
            time = np.asarray(ds.variables["time"][:], dtype=np.float64)
            for i, t in enumerate(time):
                bp = int(-t)
                surface = np.asarray(ds.variables["paleo_topography"][i])[::-1].astype("<f4")
                thick = np.asarray(ds.variables["ice_thickness"][i])[::-1].astype("<f4")
                lv = by_id[f"paleomist-{bp}"]["levels"][li]
                assert (lv["width"], lv["height"]) == (w, hh)
                planes = np.frombuffer(gzip.decompress((root / lv["file"]).read_bytes()), dtype="<f4").reshape(2, hh, w)
                # Compare raw bit patterns so -0.0 and NaN payloads cannot hide.
                if not (np.array_equal(planes[0].view("<u4"), surface.view("<u4")) and np.array_equal(planes[1].view("<u4"), thick.view("<u4"))):
                    fail(f"paleomist-{bp} {key}: differs from NetCDF")
                cells_checked += planes.size
                if key == "full":
                    if lv["sha256"] != homo_files[bp]["sha256"] or lv["bytes"] != homo_files[bp]["bytes"]:
                        fail(f"paleomist-{bp}: gzip bytes differ from Homo's receipt")
                    homo_raw = gzip.decompress((args.homo_assets / f"{bp}.bin.gz").read_bytes())
                    if homo_raw != planes.tobytes():
                        fail(f"paleomist-{bp}: decoded bytes differ from Homo's published asset")
                else:
                    homo_raw = gzip.decompress((args.homo_assets / "overview" / f"{bp}.bin.gz").read_bytes())
                    if homo_raw != planes.tobytes():
                        fail(f"paleomist-{bp}: overview differs from Homo's published overview")
        finally:
            ds.close()
    print("paleomist sources compared cell by cell", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--epochs", type=Path, default=Path("public/packs/paleo/epochs"))
    ap.add_argument("--work", type=Path, default=Path(".local/paleo/epochs"))
    ap.add_argument("--sources", action="store_true")
    ap.add_argument("--scotese-zip", type=Path,
                    default=Path(".local/paleo/epochs/raw/Scotese_Wright_2018_Maps_1-88_6minX6min_PaleoDEMS_nc.zip"))
    ap.add_argument("--evo-manifest", type=Path,
                    default=Path("D:/repo/evo/data/paleotopography/scotese-wright-2018-v2/manifest.json"))
    ap.add_argument("--homo-assets", type=Path, default=Path("D:/repo/homo/public/geography/paleoterrain/paleomist"))
    ap.add_argument("--homo-receipt", type=Path, default=Path("D:/repo/homo/.local/paleoterrain/receipt.json"))
    args = ap.parse_args()

    root = args.epochs
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    prov = json.loads((root / "provenance.json").read_text(encoding="utf-8"))
    check_manifest(root, manifest)
    check_levels(root, manifest, prov)
    if args.sources:
        check_sources(root, manifest, prov, args)
    receipt = {
        "mode": "sources" if args.sources else "public",
        "frames": len(manifest["frames"]),
        "files": sum(len(f["levels"]) for f in manifest["frames"]),
        "cellsCompared": int(cells_checked),
        "errors": errors,
        "ok": not errors,
    }
    args.work.mkdir(parents=True, exist_ok=True)
    (args.work / ("verify-sources-receipt.json" if args.sources else "verify-public-receipt.json")).write_text(
        json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(receipt, indent=2))
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
