"""Build the shared paleo epoch grids under public/packs/paleo/epochs.

Two source series, both kept as published numeric grids (no temporal or spatial
interpolation, no modern relief added):

* scotese  - PALEOMAP PaleoDEMs (Scotese & Wright 2018), 109 frames, 0.1 degree,
             3601 x 1801 north-first nodes, signed int16 metres, little endian.
             Smaller levels are exact row/column decimation (every 3rd / 10th
             node, edges included); nothing is averaged.
* paleomist - PaleoMIST ice-sheet reconstruction (Gowan 2019, 2021-04-19 update),
             33 epochs, float32 little endian: paleo_topography plane followed by
             grounded ice thickness plane. 1441 x 721 is the author's 0.25 degree
             grid, 361 x 181 the author's separate 1 degree grid.

Raw archives and scratch live in .local/paleo/epochs. Homo's raw ZIP is read
only. Run `python -I tools/paleo/epochs/build.py --help`.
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
from netCDF4 import Dataset

SCOTESE_ARCHIVE_NAME = "Scotese_Wright_2018_Maps_1-88_6minX6min_PaleoDEMS_nc.zip"
SCOTESE_BYTES = 207_273_848
SCOTESE_SHA256 = "ab360184d8260a815ef5ed6b8b4e0abdbf99ef5ee8aa87dfd070af323ceb42da"
SCOTESE_MD5 = "89eb50d8645707ab221b023078535bda"
SCOTESE_W, SCOTESE_H = 3601, 1801
SCOTESE_STRIDES = (10, 3, 1)  # ascending width: 361, 1201, 3601

PALEOMIST_BYTES = 3_706_381_549
PALEOMIST_SHA256 = "e413799140fa1062bfe1c6ae6e4f9ce983e13553c6fa12866f4804bd633cdd57"
PALEOMIST_NC = {
    "full": "ice_reconstruction/global_grid/reconstruction_0.25_degree.nc",
    "overview": "ice_reconstruction/global_grid/reconstruction_1_degree.nc",
}
PALEOMIST_DIMS = {"overview": (361, 181), "full": (1441, 721)}
PALEOMIST_EPOCHS = list(range(0, 80001, 2500))

AGE_RE = re.compile(r"_(\d+)Ma\.nc$")
DESC_AGE_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)\s*Ma\s*$")


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path: Path, algo: str = "sha256") -> str:
    h = hashlib.new(algo)
    with path.open("rb") as f:
        while block := f.read(1 << 24):
            h.update(block)
    return h.hexdigest()


def gz(payload: bytes) -> bytes:
    # Deterministic: level 9, no filename, mtime 0.
    return gzip.compress(payload, compresslevel=9, mtime=0)


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def scotese_credit() -> str:
    return (
        "Scotese, C. R. & Wright, N. (2018). PALEOMAP Paleodigital Elevation Models "
        "(PaleoDEMs) for the Phanerozoic. PALEOMAP Project. Zenodo, "
        "doi:10.5281/zenodo.5460860. CC BY 4.0."
    )


def paleomist_credit() -> str:
    return (
        "Gowan, E. J. (2019, updated 2021-04-19). Global ice sheet reconstruction for the past "
        "80000 years (PaleoMIST). PANGAEA, doi:10.1594/PANGAEA.905800, CC BY 4.0; "
        "Gowan et al. (2021), Nature Communications 12, 1199, doi:10.1038/s41467-021-21469-w."
    )


def scotese_note(ma: int, description: str, internal_age: float | None) -> str:
    base = (
        f"Nominal archive age {ma} Ma from the member file name; the NetCDF description reads "
        f"\"{description}\""
    )
    if internal_age is not None and internal_age != ma:
        base += f", so the internal age {internal_age:g} Ma differs from the nominal {ma} Ma"
    base += (
        ". Modelled PaleoDEM interpretation of land elevation and ocean depth in metres at "
        "the stated age, not measured; one independent frame, never interpolated in time."
    )
    return base


def paleomist_note(bp: int) -> str:
    if bp == 0:
        head = "Model epoch at 0 BP (time axis 0 years since 1950): the reconstruction's present-day end point"
    else:
        head = f"Model epoch at {bp} BP (time axis -{bp} years since 1950, 2,500-year steps)"
    return (
        head + ". Gowan (2019) ICESHEET reconstruction: paleo_topography already includes grounded-ice "
        "thickness, sea-level change and deformation, followed by the grounded ice thickness plane. "
        "Modelled, not observed; modern coordinates, no plate rotation."
    )


def decimate(grid: np.ndarray, stride: int) -> np.ndarray:
    return grid[::stride, ::stride]


def scotese_frames(zip_path: Path, work: Path):
    """Yield (age_ma, member_info, description, values int16 view source) one at a time."""
    with zipfile.ZipFile(zip_path) as z:
        members = []
        for info in z.infolist():
            base = os.path.basename(info.filename)
            if info.filename.startswith("__MACOSX/") or base.startswith("._") or not base.endswith(".nc"):
                continue
            m = AGE_RE.search(base)
            if not m:
                raise ValueError(f"unexpected member name {info.filename}")
            members.append((int(m.group(1)), info))
        members.sort(key=lambda item: item[0])
        if [a for a, _ in members] != list(range(0, 541, 5)):
            raise ValueError("expected exactly one member for every 5 Ma from 0 to 540")
        tmp = work / "scotese-frame.nc"
        for age, info in members:
            h = hashlib.sha256()
            with z.open(info) as src, tmp.open("wb") as dst:
                while block := src.read(1 << 22):
                    dst.write(block)
                    h.update(block)
            if tmp.stat().st_size != info.file_size:
                raise ValueError(f"{info.filename}: size differs from ZIP directory")
            with Dataset(tmp) as ds:
                lat = np.asarray(ds.variables["latitude"][:], dtype=np.float64)
                lon = np.asarray(ds.variables["longitude"][:], dtype=np.float64)
                zmask = np.ma.asarray(ds.variables["z"][:])
                description = str(ds.getncattr("description"))
                if lat.shape != (SCOTESE_H,) or lon.shape != (SCOTESE_W,) or zmask.shape != (SCOTESE_H, SCOTESE_W):
                    raise ValueError(f"{info.filename}: unexpected dimensions")
                if not np.allclose(lat, 90 - np.arange(SCOTESE_H) * 0.1, atol=1e-8):
                    raise ValueError(f"{info.filename}: latitude is not 90 .. -90 north-first")
                if not np.allclose(lon, -180 + np.arange(SCOTESE_W) * 0.1, atol=1e-8):
                    raise ValueError(f"{info.filename}: longitude is not -180 .. 180")
                if np.ma.count_masked(zmask):
                    raise ValueError(f"{info.filename}: masked cells")
                values = np.asarray(zmask)
            if not np.isfinite(values).all() or not np.array_equal(values, np.rint(values)):
                raise ValueError(f"{info.filename}: non-integral or non-finite metres")
            if values.min() < -32768 or values.max() > 32767:
                raise ValueError(f"{info.filename}: outside int16")
            yield age, info, h.hexdigest(), description, values.astype("<i2")
        tmp.unlink(missing_ok=True)


def extract_member(zip_path: Path, member: str, dest: Path) -> str:
    h = hashlib.sha256()
    with zipfile.ZipFile(zip_path) as z, z.open(member) as src, dest.open("wb") as out:
        while block := src.read(1 << 22):
            out.write(block)
            h.update(block)
    return h.hexdigest()


def read_planes(nc_path: Path, expect_w: int, expect_h: int):
    ds = Dataset(nc_path)
    topo = ds.variables["paleo_topography"]
    ice = ds.variables["ice_thickness"]
    lat = np.asarray(ds.variables["lat"][:], dtype=np.float64)
    lon = np.asarray(ds.variables["lon"][:], dtype=np.float64)
    time = np.asarray(ds.variables["time"][:], dtype=np.float64)
    assert topo.shape == (33, expect_h, expect_w), topo.shape
    assert np.allclose(lat, np.linspace(-90, 90, expect_h)), "latitude axis"
    assert np.allclose(lon, np.linspace(-180, 180, expect_w)), "longitude axis"
    assert lat[0] < lat[-1], "source latitude ascends south to north; output is flipped north-first"
    return ds, topo, ice, time


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, default=Path("public/packs/paleo/epochs"))
    ap.add_argument("--work", type=Path, default=Path(".local/paleo/epochs"))
    ap.add_argument("--scotese-zip", type=Path, default=Path(".local/paleo/epochs/raw") / SCOTESE_ARCHIVE_NAME)
    ap.add_argument(
        "--paleomist-zip",
        type=Path,
        default=Path("D:/repo/homo/.local/paleoterrain/raw/paleomist.zip"),
        help="Homo's verified PaleoMIST archive; opened read-only",
    )
    ap.add_argument("--homo-assets", type=Path, default=Path("D:/repo/homo/public/geography/paleoterrain/paleomist"),
                    help="Homo's published bin.gz files, compared (read-only) after rebuild")
    ap.add_argument("--homo-receipt", type=Path, default=Path("D:/repo/homo/.local/paleoterrain/receipt.json"))
    ap.add_argument("--evo-manifest", type=Path,
                    default=Path("D:/repo/evo/data/paleotopography/scotese-wright-2018-v2/manifest.json"))
    ap.add_argument("--retrieved-at", default="2026-12-17")
    args = ap.parse_args()

    out, work = args.out, args.work
    (work / "raw").mkdir(parents=True, exist_ok=True)
    log = (work / "build.log").open("w", encoding="utf-8")

    def say(msg: str) -> None:
        print(msg, flush=True)
        log.write(msg + "\n")
        log.flush()

    # ---- source locks -------------------------------------------------------
    zp = args.scotese_zip
    if zp.stat().st_size != SCOTESE_BYTES or sha256_file(zp) != SCOTESE_SHA256 or sha256_file(zp, "md5") != SCOTESE_MD5:
        raise SystemExit("Scotese archive does not match the pinned Zenodo 5460860 bytes/sha256/md5")
    say("scotese archive verified: bytes, sha256 and md5 match the Zenodo record")

    pz = args.paleomist_zip
    receipt = json.loads(args.homo_receipt.read_text(encoding="utf-8"))
    if pz.stat().st_size != PALEOMIST_BYTES:
        raise SystemExit("PaleoMIST archive byte count differs from Homo's receipt")
    pz_sha = work / "raw" / "paleomist.zip.sha256"
    if pz_sha.exists() and pz_sha.read_text().split()[0] == PALEOMIST_SHA256:
        say("paleomist archive sha256 cached from a previous verified run")
    else:
        digest = sha256_file(pz)
        if digest != PALEOMIST_SHA256 or digest != receipt["archive_sha256"]:
            raise SystemExit("PaleoMIST archive sha256 differs from Homo's receipt")
        pz_sha.write_text(digest + "  paleomist.zip (read-only source, Homo .local)\n")
        say("paleomist archive sha256 verified against Homo's receipt")
    with zipfile.ZipFile(pz) as z:
        for name in PALEOMIST_NC.values():
            z.getinfo(name)  # presence
        paleomist_readme = z.read("ice_reconstruction/readme.txt")
    (work / "raw" / "paleomist-readme.txt").write_bytes(paleomist_readme)

    evo = json.loads(args.evo_manifest.read_text(encoding="utf-8"))
    evo_by_age = {f["archiveNominalAgeMa"]: f for f in evo["frames"]}
    if evo["archive"]["sha256"] != SCOTESE_SHA256:
        raise SystemExit("Evo manifest archive lock differs from the pinned sha256")

    frames: list[dict] = []
    prov_frames: list[dict] = []

    # ---- scotese ------------------------------------------------------------
    for age, info, member_sha, description, grid in scotese_frames(zp, work):
        evo_frame = evo_by_age[age]
        if member_sha != evo_frame["memberSha256"]:
            raise SystemExit(f"{age} Ma: member sha256 differs from Evo's lock")
        dm = DESC_AGE_RE.search(description)
        internal_age = float(dm.group(1)) if dm else None
        levels, prov_levels = [], []
        for stride in SCOTESE_STRIDES:
            sub = np.ascontiguousarray(decimate(grid, stride))
            h_, w_ = sub.shape
            if stride == 1:
                assert (w_, h_) == (SCOTESE_W, SCOTESE_H)
            decoded = sub.tobytes(order="C")
            packed = gz(decoded)
            rel = f"scotese/{age}-{w_}x{h_}.i16.gz"
            write_atomic(out / rel, packed)
            levels.append({"file": rel, "width": w_, "height": h_, "bytes": len(packed), "sha256": sha256_bytes(packed), "decodedSha256": sha256_bytes(decoded)})
            prov_levels.append({
                "file": rel, "stride": stride, "decodedBytes": len(decoded), "decodedSha256": sha256_bytes(decoded),
                "derivation": "source grid (unmodified)" if stride == 1 else
                              f"exact decimation: every {stride}th row and column of the 0.1 degree grid starting at the north-west node; edges included; no averaging",
            })
            if stride == 1:
                if sha256_bytes(decoded) != evo_frame["grid"]["decodedSha256"]:
                    raise SystemExit(f"{age} Ma: decoded full grid differs from Evo's lock")
            if stride == 3 and sha256_bytes(decoded) != evo_frame["webPreviewGrid"]["decodedSha256"]:
                raise SystemExit(f"{age} Ma: 0.3 degree decimation differs from Evo's lock")
        if description != evo_frame["internalDescription"]:
            raise SystemExit(f"{age} Ma: internal description differs from Evo's record")
        frames.append({
            "id": f"scotese-{age}",
            "series": "scotese",
            "yearsBP": age * 1_000_000,
            "ageNote": scotese_note(age, description, internal_age),
            "credit": scotese_credit(),
            "sourceUrl": "https://doi.org/10.5281/zenodo.5460860",
            "license": "CC-BY-4.0",
            "encoding": "i16",
            "levels": levels,
        })
        prov_frames.append({
            "id": f"scotese-{age}",
            "nominalAgeMa": age,
            "memberPath": info.filename,
            "memberBytes": info.file_size,
            "memberSha256": member_sha,
            "internalDescription": description,
            "internalAgeMa": internal_age,
            "ageAgreesWithNominal": internal_age == age,
            "elevationM": {"min": int(grid.min()), "max": int(grid.max())},
            "datelineColumnsEqual": bool(np.array_equal(grid[:, 0], grid[:, -1])),
            "datelineMaxAbsDifferenceM": int(np.abs(grid[:, 0].astype(np.int32) - grid[:, -1].astype(np.int32)).max()),
            "northRowDistinctValues": int(np.unique(grid[0]).size),
            "southRowDistinctValues": int(np.unique(grid[-1]).size),
            "levels": prov_levels,
        })
        say(f"scotese {age:>3} Ma  desc={description!r}  full={levels[-1]['bytes']}")

    # ---- paleomist ----------------------------------------------------------
    ncs: dict[str, Path] = {}
    for key, member in PALEOMIST_NC.items():
        dest = work / "raw" / f"paleomist-{key}.nc"
        digest = extract_member(pz, member, dest)
        ncs[key] = dest
        say(f"paleomist {key}: extracted {member} sha256={digest}")

    homo_files = {f["bp"]: f for f in receipt["files"]}
    paleomist_prov: dict[int, dict] = {}
    for key in ("overview", "full"):
        w_, h_ = PALEOMIST_DIMS[key]
        ds, topo, ice, time = read_planes(ncs[key], w_, h_)
        try:
            assert [int(-t) for t in time] == PALEOMIST_EPOCHS[::-1], "time axis is -80000 .. 0 years"
            for i, t in enumerate(time):
                bp = int(-t)
                surface = np.asarray(topo[i])[::-1].astype("<f4")
                thick = np.asarray(ice[i])[::-1].astype("<f4")
                if not (np.isfinite(surface).all() and np.isfinite(thick).all()):
                    raise SystemExit(f"{bp} BP {key}: non-finite values")
                decoded = surface.tobytes(order="C") + thick.tobytes(order="C")
                assert len(decoded) == w_ * h_ * 8
                packed = gz(decoded)
                rel = f"paleomist/{bp}-{w_}x{h_}.f32.gz"
                write_atomic(out / rel, packed)
                entry = {"file": rel, "width": w_, "height": h_, "bytes": len(packed), "sha256": sha256_bytes(packed), "decodedSha256": sha256_bytes(decoded)}
                p = paleomist_prov.setdefault(bp, {"levels": [], "epochs": {}})
                p["levels"].append((w_, entry, {
                    "file": rel, "decodedBytes": len(decoded), "decodedSha256": sha256_bytes(decoded),
                    "derivation": "author's 0.25 degree grid, nodes unchanged (north-first, both dateline columns kept)"
                    if key == "full" else
                    "author's separate 1 degree reconstruction grid (reconstruction_1_degree.nc), not decimated from 0.25 degree",
                }))
                p["epochs"][key] = {
                    "surfaceM": {"min": float(surface.min()), "max": float(surface.max())},
                    "iceThicknessM": {"min": float(thick.min()), "max": float(thick.max())},
                    "datelineSurfaceColumnsEqual": bool(np.array_equal(surface[:, 0], surface[:, -1])),
                    "datelineIceColumnsEqual": bool(np.array_equal(thick[:, 0], thick[:, -1])),
                    "timeAxisValue": float(t),
                }
                if key == "full":
                    h = homo_files[bp]
                    # Same bytes as Homo's published asset, whose receipt records its hash.
                    if sha256_bytes(packed) != h["sha256"] or len(packed) != h["bytes"]:
                        homo = args.homo_assets / f"{bp}.bin.gz"
                        same = gzip.decompress(homo.read_bytes()) == decoded
                        say(f"  note {bp} BP: gzip bytes differ from Homo's receipt; decoded planes identical={same}")
                        if not same:
                            raise SystemExit(f"{bp} BP full level differs from Homo's published asset")
                else:
                    homo = args.homo_assets / "overview" / f"{bp}.bin.gz"
                    if gzip.decompress(homo.read_bytes()) != decoded:
                        raise SystemExit(f"{bp} BP overview differs from Homo's published overview")
        finally:
            ds.close()
        say(f"paleomist {key} level written for {len(PALEOMIST_EPOCHS)} epochs")

    for bp in PALEOMIST_EPOCHS:
        p = paleomist_prov[bp]
        levels = [e for _, e, _ in sorted(p["levels"], key=lambda x: x[0])]
        prov_levels = [pl for _, _, pl in sorted(p["levels"], key=lambda x: x[0])]
        frames.append({
            "id": f"paleomist-{bp}",
            "series": "paleomist",
            "yearsBP": bp,
            "ageNote": paleomist_note(bp),
            "credit": paleomist_credit(),
            "sourceUrl": "https://doi.pangaea.de/10.1594/PANGAEA.905800",
            "license": "CC-BY-4.0",
            "encoding": "f32-ice",
            "levels": levels,
        })
        prov_frames.append({
            "id": f"paleomist-{bp}",
            "nominalAgeBP": bp,
            "timeAxis": "years since 1950 (negative before), 365_day calendar, from the NetCDF time variable",
            "perLevel": p["epochs"],
            "levels": prov_levels,
        })

    # ---- manifest -----------------------------------------------------------
    frames.sort(key=lambda f: (0 if f["series"] == "scotese" else 1, f["yearsBP"]))
    prov_order = {f["id"]: i for i, f in enumerate(frames)}
    prov_frames.sort(key=lambda f: prov_order[f["id"]])
    manifest = {"version": 1, "frames": frames}
    write_atomic(out / "manifest.json", (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode())

    sc_frames = [f for f in prov_frames if "nominalAgeMa" in f]
    n_age_diff = sum(1 for f in sc_frames if not f["ageAgreesWithNominal"])
    n_dateline_diff = sum(1 for f in sc_frames if not f["datelineColumnsEqual"])
    max_dateline_diff = max(f["datelineMaxAbsDifferenceM"] for f in sc_frames)
    assert all(f["perLevel"][k]["datelineSurfaceColumnsEqual"] and f["perLevel"][k]["datelineIceColumnsEqual"]
               for f in prov_frames if "perLevel" in f for k in f["perLevel"]), "PaleoMIST dateline columns"

    provenance = {
        "version": 1,
        "generatedFor": "shared high-resolution paleo-Earth epochs for Evo, Homo and Doomsday",
        "generator": "tools/paleo/epochs/build.py",
        "retrievedAt": args.retrieved_at,
        "series": {
            "scotese": {
                "title": "PALEOMAP Paleodigital Elevation Models for the Phanerozoic (6 arc-minute NetCDF)",
                "authors": ["Christopher R. Scotese", "Nicky M. Wright"],
                "publishedYear": 2018,
                "doi": "10.5281/zenodo.5460860",
                "recordUrl": "https://zenodo.org/records/5460860",
                "earthByteResourceUrl": "https://www.earthbyte.org/paleodem-resource-scotese-and-wright-2018/",
                "license": "CC-BY-4.0",
                "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
                "licenseEvidenceUrl": "https://www.earthbyte.org/webdav/ftp/Data_Collections/Scotese_Wright_2018_PaleoDEM/License.txt",
                "archive": {"fileName": SCOTESE_ARCHIVE_NAME, "bytes": SCOTESE_BYTES, "sha256": SCOTESE_SHA256, "md5": SCOTESE_MD5,
                            "contentUrl": f"https://zenodo.org/api/records/5460860/files/{SCOTESE_ARCHIVE_NAME}/content",
                            "redistributed": False},
                "frameLockCrossCheck": "member sha256, full-grid decoded sha256, 0.3 degree decoded sha256 and internal description of every frame equal the values recorded in Evo data/paleotopography/scotese-wright-2018-v2/manifest.json (read only)",
                "grid": {"width": SCOTESE_W, "height": SCOTESE_H, "stepDegrees": 0.1, "rows": "north (90) to south (-90), both pole rows kept",
                         "columns": "west (-180) to east (180), both dateline columns kept", "encoding": "signed int16 little endian metres, row-major, gzip"},
            },
            "paleomist": {
                "title": "Global ice sheet reconstruction for the past 80000 years (PaleoMIST), global_grid",
                "authors": ["Evan J. Gowan"],
                "publishedYear": 2019,
                "updated": "2021-04-19 (corrected Antarctic and Alaska geographical grids)",
                "doi": "10.1594/PANGAEA.905800",
                "recordUrl": "https://doi.pangaea.de/10.1594/PANGAEA.905800",
                "paper": "Gowan et al. (2021), Nature Communications 12, 1199, doi:10.1038/s41467-021-21469-w",
                "license": "CC-BY-4.0",
                "licenseUrl": "https://creativecommons.org/licenses/by/4.0/",
                "scenario": "minimal North America MIS 3 scenario (not the separate a1 maximal scenario)",
                "archive": {"fileName": "paleomist.zip", "bytes": PALEOMIST_BYTES, "sha256": PALEOMIST_SHA256,
                            "zipCrc": "all 2359 entries passed (Homo receipt)", "readFrom": "Homo .local/paleoterrain/raw (read only)",
                            "redistributed": False},
                "members": {k: v for k, v in PALEOMIST_NC.items()},
                "memberSha256": {k: sha256_file(ncs[k]) for k in ncs},
                "homoCrossCheck": "every 0.25 degree level equals the Homo published 1441x721 asset decoded bytes; every 1 degree level equals Homo's overview asset decoded bytes",
                "grid": {"fullWidth": 1441, "fullHeight": 721, "fullStepDegrees": 0.25, "overviewWidth": 361, "overviewHeight": 181,
                         "overviewStepDegrees": 1, "planes": ["paleo_topography (m)", "ice_thickness (grounded ice, m)"],
                         "encoding": "float32 little endian, surface plane then ice plane, north-first, both dateline columns kept, gzip"},
            },
        },
        "interpretation": [
            "Scotese frames are modelled PaleoDEM interpretations, not measured ancient elevation or bathymetry, and carry no uncertainty surface.",
            "The Zenodo record describes the PaleoDEM product at 1 x 1 degree; the 0.1 degree nodes here preserve the supplied 6 arc-minute numbers, but 0.1 degree spacing is not evidence of 0.1 degree paleo-observation.",
            f"The nominal age is the member file name. For {n_age_diff} of {len(sc_frames)} Scotese frames the NetCDF description age differs from it (for example 480 Ma is described as 481.6 Ma); both are stored per frame in ageNote and in this file.",
            "No temporal interpolation or invented intermediate age exists in this pack. Consumers that blend frames must label the result as blending of two published epochs.",
            "No modern relief was added to any level. Fine modern DEM fusion, if a consumer applies it, is a separate modern-detail layer and not paleo observation.",
            "PaleoMIST paleo_topography already accounts for ice thickness, sea-level change and deformation. Do not subtract another sea-level or isostatic field. The second plane is grounded ice thickness for ice classification.",
            "The PaleoMIST ice plane is the author's grid as published and contains small negative thickness values (down to about -26 m at 72.5 ka on the 0.25 degree grid). They are kept unmodified; a consumer classifying grounded ice should treat thickness at or below 0 m as no ice rather than editing the source.",
            "PaleoMIST covers 0-80 ka BP only. Nothing here extends it, and no estimate was produced for older ages.",
            "PaleoMIST nodes are on modern EPSG:4326 coordinates (east-positive longitude, north-positive latitude), no plate rotation. Scotese nodes are on the PALEOMAP reconstruction grid for that age (paleo-longitude/latitude), so they are not co-registered with modern coordinates or with modern-coordinate overlays.",
            f"The dateline columns and pole rows are copied from the source without forcing agreement. In {n_dateline_diff} of {len(sc_frames)} Scotese frames the -180 and 180 degree columns differ (largest difference {max_dateline_diff} m), so the 3601st column is not a copy of the first; a wrapping consumer must choose a column or blend explicitly. The PaleoMIST dateline columns are equal in every epoch and level.",
        ],
        "frames": prov_frames,
    }
    write_atomic(out / "provenance.json", (json.dumps(provenance, indent=2, ensure_ascii=False) + "\n").encode())
    say(f"manifest frames: {len(frames)}  provenance frames: {len(prov_frames)}")
    total = sum(lv["bytes"] for f in frames for lv in f["levels"])
    say(f"total published gzip bytes: {total}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
