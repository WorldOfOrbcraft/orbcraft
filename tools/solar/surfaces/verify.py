"""Verify the published solar surfaces pack against its sources. Exit code 1 on any failure.

    rtk proxy uv run --with numpy --with scipy --with pillow --with rasterio python tools/solar/surfaces/verify.py [--only id,id] [--no-raw]
    rtk proxy python -B tools/solar/surfaces/verify.py --opacity-only [--only id,id]

Checks (independent of build.py where it matters: Pillow BOX reductions and direct source-window reads
instead of the build's sparse area matrices):
  manifest   strict schema, ascending levels, 2:1, file names, sizes < 90 MB, bytes, sha256, no stray files
  source     manifest sha256 = download hash in the source json; downloaded file under raw/ re-hashed when present;
             Earth hashes re-checked against the site's own manifests and docs; NASA GeoTIFF header georeference
  color      decode every level, PSNR vs an independent area reduction of the normalised image, +/-2 px shift test
             (registration), alpha is binary and equals source coverage, nothing transparent that had data, JPEG
             levels are the source bytes, descriptions keep the source text and state lossy re-encoding / missing data
  elevation  bare gzip, exact size, level 8192 = published grid, coarser levels = valid means, direct re-derivation from the
             real DEM at random cells (incl. edges and poles), nodata -32768 fractions, range, orientation anchors
  alignment  colour vs elevation cross-correlation peaks at zero shift (where the two are coupled)
  water      (Earth, optional) pinned source PNG (size, SHA-256, archived SHA-1) and its 16-step grey code, optional stream of the
             86400x43200 binary, every level recomputed in full by row/column integrals, levels vs each other, known places,
             antimeridian and pole, registration against colour and elevation, evidence and descriptions
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402

import common as C  # noqa: E402
from build import load_color, load_color_source  # noqa: E402

PSNR_MIN = 32.0
EDGE_PSNR_MIN = 30.0  # observed pixels within 2 px of no data
SHA_RE = re.compile(r"^[0-9a-f]{64}$")


class Report:
    def __init__(self):
        self.fail, self.warn, self.ok = [], [], 0

    def check(self, cond, name, detail=""):
        if cond:
            self.ok += 1
        else:
            self.fail.append(f"{name} {detail}".strip())
            C.log(f"  FAIL {name} {detail}")
        return bool(cond)

    def note(self, msg):
        C.log(f"  note {msg}")

    def warning(self, msg):
        self.warn.append(msg)
        C.log(f"  WARN {msg}")


R = Report()


# ---------------------------------------------------------------- schema
LEVEL_KEYS = {"file", "width", "height", "bytes", "sha256"}
COLOR_LEVEL_KEYS = LEVEL_KEYS | {"opaque"}
ELEV_LEVEL_KEYS = LEVEL_KEYS | {"decodedSha256"}  # sha256 of the decompressed raw int16 bytes
COLOR_KEYS = {"sourceUrl", "credit", "licenseUrl", "description", "downloadUrl", "sha256", "levels"}


def check_schema(m: dict, only: set | None) -> None:
    R.check(set(m) == {"version", "bodies"} and m["version"] == 1 and isinstance(m["bodies"], list), "manifest top level")
    ids, last = set(), -1
    for b in m["bodies"]:
        i = b.get("id")
        keys = {"id", "naif", "name", "color"} | ({"clouds"} if i == "earth" else set())
        optional = {"elevation"} | ({"water"} if i == "earth" else set())
        R.check(keys <= set(b) <= keys | optional, f"{i} body keys", str(sorted(set(b) ^ keys)))
        R.check(isinstance(b["id"], str) and isinstance(b["naif"], int) and isinstance(b["name"], str), f"{i} body types")
        R.check(i not in ids, f"{i} unique id")
        ids.add(i)
        R.check(b["naif"] > last, f"{i} bodies ordered by naif")
        last = b["naif"]
        for kind in ("color", "elevation", "clouds", "water"):
            if kind not in b:
                continue
            L = b[kind]
            want = COLOR_KEYS | ({"datum"} if kind == "elevation" else set())
            R.check(set(L) == want, f"{i}.{kind} keys", str(set(L) ^ want))
            for k in want - {"levels"}:
                R.check(isinstance(L.get(k), str) and L[k], f"{i}.{kind}.{k} non-empty string")
            R.check(bool(SHA_RE.match(L["sha256"])), f"{i}.{kind}.sha256 format")
            R.check(L["sourceUrl"].startswith("https://") and L["downloadUrl"].startswith("https://") and
                    L["licenseUrl"].startswith("https://"), f"{i}.{kind} https urls")
            ws = [lv["width"] for lv in L["levels"]]
            R.check(ws == sorted(set(ws)) and ws, f"{i}.{kind} levels strictly ascending")
            for lv in L["levels"]:
                want_keys = {"color": COLOR_LEVEL_KEYS, "elevation": ELEV_LEVEL_KEYS, "clouds": LEVEL_KEYS, "water": ELEV_LEVEL_KEYS}[kind]
                R.check(set(lv) == want_keys, f"{i}.{kind} level keys", str(set(lv) ^ want_keys))
                R.check(all(isinstance(lv[k], int) for k in ("width", "height", "bytes")) and bool(SHA_RE.match(lv["sha256"])),
                        f"{i}.{kind} level types")
                if kind == "color":
                    R.check(isinstance(lv.get("opaque"), bool), f"{lv['file']} opaque is boolean")
                if kind in ("elevation", "water"):
                    R.check(bool(SHA_RE.match(str(lv.get("decodedSha256")))), f"{lv['file']} decodedSha256 format")
                    # same limits as src/data/atlasLevel.ts checkAtlasLevel (cell registration)
                    R.check(1 <= lv["bytes"] <= 128 * 1024 * 1024 and 2 <= lv["height"] and lv["width"] == lv["height"] * 2
                            and lv["width"] <= 16384, f"{lv['file']} satisfies checkAtlasLevel limits")
                R.check(lv["height"] * 2 == lv["width"] and lv["width"] % 2 == 0, f"{lv['file']} is 2:1 with even width")
                pat = rf"^{re.escape(i)}/{lv['width']}\.(webp|jpg)$" if kind == "color" else rf"^{re.escape(i)}/{lv['width']}\.i16\.gz$"
                if kind == "clouds":
                    pat = r"^earth/clouds-2048\.jpg$"
                if kind == "water":
                    pat = rf"^{re.escape(i)}/water-{lv['width']}\.u8\.gz$"
                    R.check(1 <= lv["bytes"] <= 128 * 1024 * 1024 and 2 <= lv["height"] and lv["width"] <= 16384,
                            f"{lv['file']} satisfies checkAtlasLevel limits")
                R.check(bool(re.match(pat, lv["file"])), f"{lv['file']} name pattern")
            if kind == "clouds":
                from PIL import Image
                source = json.loads((C.TOOLS / "earth.source.json").read_text(encoding="utf-8"))["clouds"]
                p = C.OUT / L["levels"][0]["file"]
                R.check(ws == [2048] and C.sha256_file(p) == L["sha256"] == source["sha256"] == L["levels"][0]["sha256"]
                        and p.stat().st_size == source["bytes"] == L["levels"][0]["bytes"], "clouds unchanged from NASA source")
                with Image.open(p) as im:
                    im.load()
                    R.check(im.size == (2048, 1024) and im.format == "JPEG", "cloud layer size and format")
            elif kind == "elevation":
                R.check(set(ws) <= set(C.ELEV_STEPS), f"{i} elevation widths in {C.ELEV_STEPS}", str(ws))
            elif kind == "water":
                cw = [lv["width"] for lv in b["color"]["levels"]]
                # src/solar/surface.ts: one water level per width, each with a colour level of the same width
                R.check(ws == C.water_levels(cw) and set(ws) <= set(cw), f"{i} water widths = colour widths among {C.WATER_STEPS}",
                        f"{ws} vs colour {cw}")
            else:
                R.check(ws == C.color_levels(ws[-1]), f"{i} colour widths follow 512/2048/4096/8192 or the native even width", str(ws))
                R.check(ws[-1] <= 8192, f"{i} colour top level <= 8192")


# ---------------------------------------------------------------- source evidence
def tiff_geo(path: Path) -> dict:
    b = path.read_bytes()
    e = "<" if b[:2] == b"II" else ">"
    off = struct.unpack(e + "I", b[4:8])[0]
    n = struct.unpack(e + "H", b[off:off + 2])[0]
    out = {}
    sizes = {1: 1, 3: 2, 4: 4, 12: 8}
    fm = {1: "B", 3: "H", 4: "I", 12: "d"}
    for i in range(n):
        tag, typ, cnt, val = struct.unpack(e + "HHII", b[off + 2 + 12 * i: off + 14 + 12 * i])
        if typ not in sizes:
            continue
        nbytes = sizes[typ] * cnt
        raw = b[off + 10 + 12 * i: off + 14 + 12 * i][:nbytes] if nbytes <= 4 else b[val: val + nbytes]
        if len(raw) == nbytes:
            out[tag] = struct.unpack(e + fm[typ] * cnt, raw)
    return out


def check_earth_evidence(spec: C.Spec, cache: dict) -> None:
    ev = spec.extra["evidence"]
    for kind, key in (("color", "colorSha256In"), ("elevation", "elevationSha256In")):
        sha = (spec.color if kind == "color" else spec.elevation)["sha256"]
        for rel in ev[key]:
            p = spec.root / rel
            R.check(p.is_file() and sha in p.read_text(encoding="utf-8", errors="replace"), f"earth {kind} sha256 appears in site {rel}")
        p = spec.root / (spec.color if kind == "color" else spec.elevation)["file"]
        R.check(C.sha256_file(p, cache) == sha, f"earth {kind} local file sha256 = pinned")
    tags = tiff_geo(spec.root / ev["geotiffHead"])
    R.check(tags.get(256) == (21600,) and tags.get(257) == (10800,), "earth GeoTIFF header size 21600x10800", str(tags.get(256, tags.get(257))))
    scale, tie = tags.get(33550), tags.get(33922)
    R.check(scale is not None and abs(scale[0] - 1 / 60) < 1e-9 and abs(scale[1] - 1 / 60) < 1e-9, "earth GeoTIFF pixel scale 1/60 deg", str(scale))
    R.check(tie is not None and tie[:3] == (0.0, 0.0, 0.0) and abs(tie[3] + 180) < 1e-9 and abs(tie[4] - 90) < 1e-9,
            "earth GeoTIFF tiepoint (-180, 90) at pixel corner", str(tie))
    keys = tags.get(34735, ())
    raster_type = [keys[i + 3] for i in range(4, len(keys) - 3, 4) if keys[i] == 1025]
    R.check(raster_type == [1], "earth GeoTIFF RasterPixelIsArea", str(raster_type))
    import rasterio
    with rasterio.open(spec.elev_path()) as ds:
        t = ds.transform
        R.check(abs(t.a - 1 / 60) < 1e-12 and abs(t.e + 1 / 60) < 1e-12 and abs(t.c + 180) < 1e-9 and abs(t.f - 90) < 1e-9,
                "earth DEM geotransform (-180, 90, 1/60 deg)", str(t))
        R.check(ds.tags().get("AREA_OR_POINT") == "Area" and ds.nodata == -99999.0, "earth DEM PixelIsArea, nodata -99999")


def check_source(spec: C.Spec, body: dict, cache: dict, raw_hash: bool) -> None:
    for kind in ("color", "elevation"):
        if kind not in body:
            continue
        L, S = body[kind], getattr(spec, kind)
        R.check(L["sha256"] == S["sha256"] and L["downloadUrl"] == S["downloadUrl"] and L["sourceUrl"] == S["sourceUrl"]
                and L["credit"] == S["credit"] and L["licenseUrl"] == S["licenseUrl"],
                f"{spec.id}.{kind} manifest source fields = source json")
        if kind == "elevation":
            R.check(body[kind]["datum"] == S["datum"], f"{spec.id} datum = source json")
        R.check(L["description"].startswith(S["description"].rstrip()), f"{spec.id}.{kind} keeps the source description verbatim")
        low = L["description"].lower()
        if kind == "color":
            R.check(("lossy" in low or "lossless" in low) and "webp" in low or all(x["file"].endswith(".jpg") for x in L["levels"]),
                    f"{spec.id} description states the WebP re-encoding")
            R.check("sha256 in this entry identifies the download" in low or "identifies the download" in low,
                    f"{spec.id} description separates download hash from output hashes")
        else:
            R.check("no data" in low and "identifies the original download" in low, f"{spec.id} elevation description states nodata and hash roles")
        if not raw_hash or spec.extra.get("earth"):
            continue
        raw = C.find_raw(spec, S["downloadUrl"])
        if raw is None:
            R.warning(f"{spec.id}.{kind}: downloaded source {S['downloadUrl'].rsplit('/', 1)[-1]} not present locally; hash not re-checked")
        else:
            R.check(C.sha256_file(raw, cache) == S["sha256"], f"{spec.id}.{kind} downloaded file {raw.name} hashes to the json sha256")


# ---------------------------------------------------------------- explicit observation masks
def check_mask(spec: C.Spec, body: dict, prov: dict, arr: np.ndarray, alpha, mask, cache: dict) -> None:
    """A `<id>.coverage.png` mask decides missing data, independently re-read here; black is never the criterion."""
    from PIL import Image
    nd = prov["color"]["noData"]
    if spec.mask_path is None:
        R.check(nd["kind"] != "coverage-mask", f"{spec.id} provenance claims a mask the source does not have")
        return
    R.check(nd["kind"] == "coverage-mask" and "mask" in nd, f"{spec.id} provenance records the explicit coverage mask")
    with Image.open(spec.mask_path) as im:  # independent read, not build.load_mask
        R.check(im.mode in ("L", "1") and im.size == (arr.shape[1], arr.shape[0]), f"{spec.id} mask is a greyscale PNG of the colour size")
        m = np.asarray(im.convert("L"))
    R.check(bool(np.isin(m, (0, 255)).all()), f"{spec.id} mask is strictly binary (0 no data / 255 observed)")
    R.check(alpha is not None and np.array_equal(alpha, m), f"{spec.id} alpha used for the build equals the mask file")
    info = nd["mask"]
    R.check(info["sha256"] == C.sha256_file(spec.mask_path, cache) and info["bytes"] == spec.mask_path.stat().st_size,
            f"{spec.id} provenance mask hash = current mask file")
    ev = [e for e in prov["evidence"] if e["file"] == f"{spec.id}/evidence/{spec.mask_path.name}"]
    R.check(len(ev) == 1 and ev[0]["sha256"] == info["sha256"] and ev[0]["role"] == "coverage-mask",
            f"{spec.id} mask preserved as evidence with its own hash")
    d = body["color"]["description"]
    R.check(info["sha256"] in d and "alpha 0" in d and "not thresholded" in d and "fallback" in d,
            f"{spec.id} description names the mask hash, alpha 0 and that black was not thresholded")
    # the masked fraction must equal what the source's own notes say was observed
    notes = spec.root / f"{spec.id}.notes.json"
    if notes.is_file():
        o = json.loads(notes.read_text(encoding="utf-8")).get("resample", {}).get("observedFraction")
        if o is not None:
            R.check(abs((m == 255).mean() - o) < 1e-6, f"{spec.id} mask observed fraction = source notes",
                    f"{(m == 255).mean():.6f} vs {o}")
    nd_json = spec.root / f"{spec.id}.nodata.json"
    if nd_json.is_file():
        check_nodata_mask(spec, m, nd_json, body, prov)
    top = body["color"]["levels"][-1]
    R.note(f"{spec.id} mask: {info['maskedPixels']} no-data px, {info['maskedPixelsNotBlack']} of them not black, "
           f"{info['blackPixelsObserved']} observed black px; top level {top['width']} wide")


def check_nodata_mask(spec: C.Spec, m: np.ndarray, nd_json: Path, body: dict, prov: dict) -> None:
    """A mask derived from the download's GDAL_NODATA: re-read the tag and recompute sampled mask rows from the raw GeoTIFF."""
    import rasterio
    from rasterio.windows import Window
    ev = json.loads(nd_json.read_text(encoding="utf-8"))
    d = body["color"]["description"]
    R.check("GDAL_NODATA" in d and nd_json.name in d, f"{spec.id} description names the GDAL_NODATA source of the mask")
    R.check(any(e["file"] == f"{spec.id}/evidence/{nd_json.name}" and e["role"] == "nodata-declaration" for e in prov["evidence"]),
            f"{spec.id} nodata declaration preserved as evidence")
    R.check(abs((m == 255).mean() - ev["output"]["observedFraction"]) < 1e-6, f"{spec.id} mask observed fraction = nodata.json")
    raw = C.find_raw(spec, spec.color["downloadUrl"])
    if raw is None:
        R.warning(f"{spec.id}: raw colour GeoTIFF not present; mask not recomputed from it")
        return
    with rasterio.open(raw) as ds:
        R.check(ds.compression is None and all(v == float(ev["gdalNodataTag42113"]) for v in ds.nodatavals),
                f"{spec.id} raw GeoTIFF is uncompressed with GDAL_NODATA = {ev['gdalNodataTag42113']} on every band",
                f"{ds.compression} {ds.nodatavals}")
        nodv = ds.nodatavals[0]
        H, W = ds.height, ds.width
        h, w = m.shape
        rng = np.random.default_rng(spec.naif)
        edge_rows = np.flatnonzero((m[1:] != m[:-1]).any(axis=1))
        rows = sorted(set([0, h - 1] + list(rng.integers(0, h, 24)) + list(rng.choice(edge_rows, min(24, edge_rows.size), replace=False))))
        xb = np.arange(w + 1) * (W / w)
        x0 = np.floor(xb).astype(np.int64)
        wrong = tested = 0
        for j in rows:
            c, e = j * H / h, (j + 1) * H / h
            y0, y1 = int(np.floor(c)), int(np.ceil(e))
            blk = ds.read(window=Window(0, y0, W, y1 - y0))
            ok = ~(blk == nodv).any(axis=0)  # pixel has data iff no band equals the declared value
            wy = np.minimum(np.arange(y0, y1) + 1, e) - np.maximum(np.arange(y0, y1), c)
            col = (ok * wy[:, None]).sum(axis=0) / wy.sum()  # row-weighted share per source column
            P = np.concatenate([[0.0], np.cumsum(col)])
            Pc = np.append(col, 0.0)
            F = P[np.minimum(x0, W)] + Pc[np.minimum(x0, W)] * (xb - x0)  # exact integral of the column profile
            cov = np.diff(F) / (W / w)
            sure = np.abs(cov - 0.5) > 1e-6
            wrong += int(((cov >= 0.5) != (m[j] == 255))[sure].sum())
            tested += int(sure.sum())
    R.check(wrong == 0, f"{spec.id} mask = >=50 % data footprint recomputed from the raw GeoTIFF at {len(rows)} rows ({tested} px)",
            f"{wrong} px differ")


def webp_chunks(data: bytes) -> list[str]:
    """FourCCs of the RIFF chunks of a WebP file."""
    out, i = [], 12
    while i + 8 <= len(data):
        n = struct.unpack("<I", data[i + 4:i + 8])[0]
        out.append(data[i:i + 4].decode("latin-1"))
        i += 8 + n + (n & 1)
    return out


def edge_stats(dec: np.ndarray, ref3: np.ndarray, valid: np.ndarray) -> dict:
    """Independent of build.edge_metrics: PSNR of observed pixels within 2 px (Chebyshev) of no data, and the luminance step an
    observed edge pixel takes to its transparent 4-neighbour (what bilinear filtering blends in) vs observed-observed steps."""
    inv = ~valid
    grow = inv.copy()
    for _ in range(2):
        g = grow.copy()
        g[1:] |= grow[:-1]
        g[:-1] |= grow[1:]
        g = g | np.roll(g, 1, axis=1) | np.roll(g, -1, axis=1)
        grow = g
    near = valid & grow
    d = dec[..., :3][near].astype(np.float64) - ref3[near]
    lum = 0.299 * dec[..., 0] + 0.587 * dec[..., 1] + 0.114 * dec[..., 2]
    halo, grad = [], []
    for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
        vn, ln = np.roll(valid, sh, ax), np.roll(lum, sh, ax)
        a, b = valid & ~vn, near & vn
        if ax == 0:
            a[0 if sh == 1 else -1] = b[0 if sh == 1 else -1] = False
        halo.append(np.abs(ln[a] - lum[a]))
        grad.append(np.abs(ln[b] - lum[b]))
    halo, grad = np.concatenate(halo), np.concatenate(grad)
    return {"edgePsnr": C.psnr(float((d * d).mean())) if d.size else None,
            "halo": float(halo.mean()) if halo.size else 0.0, "grad": float(grad.mean()) if grad.size else 0.0,
            "haloP95": float(np.percentile(halo, 95)) if halo.size else 0.0}


# ---------------------------------------------------------------- colour
def box_reference(arr: np.ndarray, alpha: np.ndarray | None, w: int):
    """Independent Pillow BOX area reduction. Returns (float32 (h,w,nc), coverage (h,w) | None)."""
    from PIL import Image
    h = w // 2
    nc = arr.shape[2]
    if alpha is None:
        ch = [np.asarray(Image.fromarray(arr[..., c]).resize((w, h), Image.BOX), dtype=np.float32) for c in range(nc)]
        return np.stack(ch, axis=2), None
    a = (alpha == 255).astype(np.float32)
    cov = np.asarray(Image.fromarray(a, "F").resize((w, h), Image.BOX), dtype=np.float32)
    ch = []
    for c in range(nc):
        pm = Image.fromarray(arr[..., c].astype(np.float32) * a, "F").resize((w, h), Image.BOX)
        ch.append(np.asarray(pm, dtype=np.float32) / np.maximum(cov, 1e-6))
    return np.stack(ch, axis=2), cov


def exact_coverage(valid: np.ndarray, w: int, h: int) -> np.ndarray:
    """Exact fractional-area share of observed source pixels in each (w, h) output pixel, computed independently of
    build.py: a 2-D prefix table of the binary mask, bilinearly interpolated at the (fractional) output pixel corners
    (the cumulative integral of a piecewise-constant raster is exactly bilinear inside a source pixel)."""
    H, W = valid.shape
    P = np.zeros((H + 1, W + 1), np.float64)
    P[1:, 1:] = valid.astype(np.float64).cumsum(0).cumsum(1)

    def F(x, y):  # integral over [0, x) x [0, y)
        x0 = np.minimum(np.floor(x).astype(np.int64), W - 1)
        y0 = np.minimum(np.floor(y).astype(np.int64), H - 1)
        fx, fy = x - x0, y - y0
        return (P[y0, x0] * (1 - fx) * (1 - fy) + P[y0, x0 + 1] * fx * (1 - fy)
                + P[y0 + 1, x0] * (1 - fx) * fy + P[y0 + 1, x0 + 1] * fx * fy)
    xs = np.arange(w + 1) * (W / w)
    ys = np.arange(h + 1) * (H / h)
    X, Y = np.meshgrid(xs, ys)
    G = F(X, Y)
    return (G[1:, 1:] - G[1:, :-1] - G[:-1, 1:] + G[:-1, :-1]) / ((W / w) * (H / h))


def shift_errors(level: np.ndarray, ref: np.ndarray, mask: np.ndarray) -> dict:
    """Mean abs luminance difference when the level is moved by (dx, dy) px (x wraps, y crops)."""
    lv = level.mean(axis=2) if level.ndim == 3 else level
    rf = ref.mean(axis=2) if ref.ndim == 3 else ref
    h = lv.shape[0]
    m = 4
    out = {}
    for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1), (2, 0), (-2, 0), (0, 2), (0, -2)):
        s = np.roll(lv, dx, axis=1)
        a, b = s[m + dy:h - m + dy], rf[m:h - m]
        mk = mask[m:h - m] & np.roll(mask, dx, axis=1)[m + dy:h - m + dy]
        out[(dx, dy)] = float(np.abs(a - b)[mk].mean()) if mk.any() else 0.0
    return out


def exact_color_points(spec, arr, alpha, dec, w, h, name, n=300, lossless=False):
    """Exact fractional-overlap area mean of the normalised image at random output pixels vs the decoded level."""
    rng = np.random.default_rng(spec.naif + w)
    H, W, nc = arr.shape
    pts = [(int(rng.integers(w)), int(rng.integers(h))) for _ in range(n)] + [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (w - 1, h // 2), (0, h // 2)]
    sq, cnt, hide, invent, worst = 0.0, 0, 0, 0, 0.0
    for i, j in pts:
        a, b, c, d = i * W / w, (i + 1) * W / w, j * H / h, (j + 1) * H / h
        x0, x1, y0, y1 = int(np.floor(a)), int(np.ceil(b)), int(np.floor(c)), int(np.ceil(d))
        xs, ys = np.arange(x0, x1), np.arange(y0, y1)
        wgt = (np.minimum(ys + 1, d) - np.maximum(ys, c))[:, None] * (np.minimum(xs + 1, b) - np.maximum(xs, a))[None, :]
        ok = np.ones_like(wgt, bool) if alpha is None else alpha[y0:y1, x0:x1] == 255
        cov = float((wgt * ok).sum() / wgt.sum())
        got = dec[j, i]
        if alpha is not None and abs(cov - 0.5) > 0.03:
            if cov > 0.5 and got[3] != 255:
                hide += 1
            if cov < 0.5 and got[3] != 0:
                invent += 1
        if cov >= 0.55:
            blk = arr[y0:y1, x0:x1].astype(np.float64)
            mean = (blk * (wgt * ok)[..., None]).sum(axis=(0, 1)) / (wgt * ok).sum()
            g = got[:3].astype(np.float64)
            if nc == 1:
                g = np.repeat(g.mean(), 1)
            sq += float(np.mean((g - mean) ** 2))
            worst = max(worst, float(np.max(np.abs(g - mean))))
            cnt += 1
    R.check(hide == 0 and invent == 0, f"{name} exact fractional check: no data hidden / none invented at {len(pts)} pixels",
            f"hidden {hide} invented {invent}")
    ps = C.psnr(sq / max(cnt, 1))
    R.check(ps >= 30.0, f"{name} exact area-mean check at {cnt} pixels PSNR >= 30 dB", f"{ps:.2f}")
    if lossless:
        R.check(worst <= 0.51, f"{name} lossless: every sampled pixel is the exact area mean rounded (|err| <= 0.5)", f"max {worst:.3f}")


def check_color_level(lv: dict, pl: dict):
    """Verify both metadata records against the full decoded alpha plane, including copied JPEGs."""
    from PIL import Image
    name = lv["file"]
    data = (C.OUT / name).read_bytes()
    R.check(all(lv[k] == pl.get(k) for k in LEVEL_KEYS), f"{name} level identity = provenance")
    R.check(len(data) == lv["bytes"] and C.sha256_bytes(data) == lv["sha256"], f"{name} bytes/sha256 = manifest")
    R.check(len(data) < C.MAX_FILE_BYTES, f"{name} < 90 MB")
    with Image.open(io.BytesIO(data)) as im:
        R.check(im.size == (lv["width"], lv["height"]), f"{name} decoded size")
        R.check(im.format == ("WEBP" if name.endswith(".webp") else "JPEG")
                and getattr(im, "n_frames", 1) == 1, f"{name} still image container")
        has_alpha = im.mode in ("RGBA", "LA")
        dec = np.asarray(im.convert("RGBA"))
    alpha = dec[..., 3]
    opaque = bool(np.all(alpha == 255))
    R.check(lv.get("opaque") is opaque and pl.get("opaque") is opaque,
            f"{name} manifest and provenance opaque = decoded alpha", f"expected {opaque}")
    if not opaque:
        R.check(np.all((alpha == 0) | (alpha == 255)), f"{name} alpha is binary")
    return data, has_alpha, dec


def check_color(spec: C.Spec, body: dict, prov: dict, cache: dict) -> dict:
    C.ensure_pil()
    arr, alpha, fmt, mode, mask = load_color(spec)
    H, W, nc = arr.shape
    cprov = prov["color"]
    check_mask(spec, body, prov, arr, alpha, mask, cache)
    R.check(prov["color"]["input"]["sha256"] == C.sha256_file(spec.color_path(), cache),
            f"{spec.id} provenance input hash = current normalised file (else re-run build.py)")
    R.check(W == spec.color["width"] and H == spec.color["height"], f"{spec.id} source json size = file size")
    src_valid = None if alpha is None else alpha == 255
    decoded = {}
    for lv, pl in zip(body["color"]["levels"], cprov["levels"], strict=True):
        data, has_alpha, dec = check_color_level(lv, pl)
        w, h = lv["width"], lv["height"]
        if lv["file"].endswith(".jpg"):
            R.check(data == spec.color_path().read_bytes() and w == W, f"{lv['file']} is the normalised JPEG byte-for-byte")
        # libwebp drops an alpha plane that is fully opaque, so a masked source may yield an RGB file when nothing is missing
        R.check((alpha is not None) or not has_alpha, f"{lv['file']} alpha channel only where the source has a mask")
        if alpha is not None and not has_alpha:
            R.check(True, f"{lv['file']} fully opaque level of a masked source")
        dalpha = dec[..., 3] if alpha is not None else None
        if dalpha is not None and mask is not None and w == W:
            R.check(np.array_equal(dalpha, alpha), f"{lv['file']} decoded alpha equals the mask pixel for pixel")
        drgb = dec[..., :3].astype(np.float32)
        if lv["file"].endswith(".jpg"):
            continue
        # independent reference
        if w == W:
            ref, cov = arr.astype(np.float32), None if alpha is None else src_valid.astype(np.float32)
        else:
            ref, cov = box_reference(arr, alpha, w)
        exact = (W % w == 0)
        valid = np.ones((h, w), bool) if dalpha is None else (dalpha == 255)
        if nc == 1:
            r3 = np.repeat(ref, 3, axis=2)
        else:
            r3 = ref
        both = valid if cov is None else (valid & (cov >= 0.5))
        d = drgb[both] - r3[both]
        mse = float((d * d).mean()) if d.size else 0.0
        ps = C.psnr(mse)
        R.check(ps >= PSNR_MIN, f"{lv['file']} PSNR vs independent reference >= {PSNR_MIN} dB", f"{ps:.2f}")
        enc = pl.get("encode", "")
        # Pillow BOX is only an exact area average at integer ratios; a lossless level is checked against the exact
        # fractional area mean pixel by pixel in exact_color_points instead
        if pl.get("psnrDb") is not None and ("lossless" not in enc or exact):
            R.check(abs(ps - pl["psnrDb"]) <= (0.5 if exact else 3.0), f"{lv['file']} PSNR agrees with build record",
                    f"verify {ps:.2f} build {pl['psnrDb']}")
        if "lossless" in enc:
            ch = webp_chunks(data)
            R.check("VP8L" in ch and "VP8 " not in ch and "ALPH" not in ch, f"{lv['file']} is a lossless (VP8L) WebP as recorded", str(ch))
            if w == W:
                R.check(np.array_equal(drgb[valid], r3[valid]), f"{lv['file']} lossless: observed pixels equal the normalised image exactly")
        elif lv["file"].endswith(".webp"):
            R.check("VP8 " in webp_chunks(data), f"{lv['file']} is a lossy (VP8) WebP as recorded")
        if alpha is not None and dalpha is not None and (~valid).any():
            es = edge_stats(dec, np.asarray(r3, np.float64), valid)
            if es["edgePsnr"] is not None:
                R.check(es["edgePsnr"] >= EDGE_PSNR_MIN, f"{lv['file']} observed edge (2 px from no data) PSNR >= {EDGE_PSNR_MIN} dB",
                        f"{es['edgePsnr']:.2f}")
            R.check(es["halo"] <= 2 * es["grad"] + 4, f"{lv['file']} no dark/foreign halo: observed->hidden step <= 2x natural gradient + 4",
                    f"halo {es['halo']:.2f} (p95 {es['haloP95']:.1f}) vs gradient {es['grad']:.2f}")
            R.check("hiddenRgb" in pl and "exact" in enc, f"{lv['file']} hidden RGB bled and kept exact (provenance)")
        # registration: shift test
        se = shift_errors(drgb, r3, both)
        e0 = se[(0, 0)]
        best_other = min(v for k, v in se.items() if k != (0, 0))
        R.check(e0 <= best_other + 1e-6 and e0 < 6.0, f"{lv['file']} pixel registration (error at zero shift is the minimum)",
                f"e0={e0:.3f} min_shifted={best_other:.3f}")
        # missing data
        if cov is not None:
            # Pillow BOX samples at pixel centres (binary at a hard mask edge unless the ratio is integral), so it is
            # only used for colour; transparency is compared with the exact fractional-area coverage computed above.
            ecov = exact_coverage(src_valid, w, h) if w != W else src_valid.astype(np.float64)
            wrong = int(np.count_nonzero((valid != (ecov >= 0.5)) & (np.abs(ecov - 0.5) > 1e-4)))
            R.check(wrong == 0, f"{lv['file']} transparency = exact source coverage (no pixel with data hidden, none invented)", f"{wrong} px")
            frac_ref = float((ecov < 0.5).mean())
            R.check(abs(frac_ref - float((~valid).mean())) < 0.002, f"{lv['file']} transparent fraction", f"{(~valid).mean():.5f} vs {frac_ref:.5f}")
        if w != W:
            exact_color_points(spec, arr, alpha, dec, w, h, lv["file"], lossless="lossless" in enc)
        decoded[w] = (dec, valid)
    # source description facts
    if alpha is not None:
        R.check("transparen" in body["color"]["description"].lower() and "alpha 0" in body["color"]["description"],
                f"{spec.id} description explains transparent = missing data")
        R.check("not data" in body["color"]["description"], f"{spec.id} description says RGB under alpha 0 is not data")
        if "left black" in spec.color["description"]:
            R.check("transparent (alpha 0), not black" in body["color"]["description"],
                    f"{spec.id} description reconciles the source's 'left black' with the published alpha")
    else:
        R.check("no transparency" in body["color"]["description"].lower(), f"{spec.id} description states there is no mask")
    encs = [p.get("encode", "") for p in cprov["levels"]]
    low = body["color"]["description"].lower()
    R.check(all(("lossless" in low) if "lossless" in e else ("lossy" in low) if "lossy" in e else True for e in encs),
            f"{spec.id} description names each level's lossy/lossless encoding")
    return decoded


# ---------------------------------------------------------------- elevation
def open_raw_dem(spec: C.Spec):
    """-> (read_rows(y0,y1)->float64 array with NaN for nodata in the -180..180 frame, W, H) or None."""
    import rasterio
    sid = spec.id
    if sid == "earth":
        ds = rasterio.open(spec.elev_path())

        def rd(y0, y1):
            from rasterio.windows import Window
            a = ds.read(1, window=Window(0, y0, ds.width, y1 - y0)).astype(np.float64)
            a[a == -99999.0] = np.nan
            return a
        return rd, ds.width, ds.height
    raw = C.find_raw(spec, spec.elevation["downloadUrl"])
    if raw is None:
        return None
    if sid == "mars":
        W, H = 11520, 5760
        mm = np.memmap(raw, dtype=">i2", mode="r", shape=(H, W))

        def rd(y0, y1):
            return np.roll(np.asarray(mm[y0:y1]).astype(np.float64), -W // 2, axis=1)
        return rd, W, H
    ds = rasterio.open(raw)
    W, H = ds.width, ds.height
    if sid == "moon":
        def rd(y0, y1):
            from rasterio.windows import Window
            return (ds.read(1, window=Window(0, y0, W, y1 - y0)).astype(np.float64) - 20000.0) * 0.5
        return rd, W, H
    if sid in ("mercury", "venus"):
        shift = -W // 2 if sid == "mercury" else 0

        def rd(y0, y1):
            from rasterio.windows import Window
            a = ds.read(1, window=Window(0, y0, W, y1 - y0)).astype(np.float64)
            a[a == -32768.0] = np.nan
            return np.roll(a, shift, axis=1)
        return rd, W, H
    return None


def direct_cell(rd, W, H, w, h, i, j):
    """Valid-mean of the real DEM over output cell (col i,row j) of a w x h grid; (value, coverage)."""
    a, b = i * W / w, (i + 1) * W / w
    c, d = j * H / h, (j + 1) * H / h
    x0, x1, y0, y1 = int(np.floor(a)), int(np.ceil(b)), int(np.floor(c)), int(np.ceil(d))
    blk = rd(y0, y1)[:, x0:x1]
    xs, ys = np.arange(x0, x1), np.arange(y0, y1)
    wx = np.minimum(xs + 1, b) - np.maximum(xs, a)
    wy = np.minimum(ys + 1, d) - np.maximum(ys, c)
    wgt = wy[:, None] * wx[None, :]
    ok = np.isfinite(blk)
    cov = float((wgt * ok).sum() / wgt.sum())
    if cov == 0:
        return np.nan, 0.0
    return float((np.where(ok, blk, 0) * wgt).sum() / (wgt * ok).sum()), cov


ANCHORS = {  # (lon0, lon1, lat0, lat1, 'max'|'min', bound m, what): the box's max must be >= bound / its min <= bound
    "earth": [(86, 88, 27, 29, "max", 6000, "Himalaya (Everest)"), (141, 144, 10, 12.5, "min", -8000, "Mariana Trench (Challenger Deep)"),
              (-50, -30, 65, 80, "max", 2500, "Greenland ice sheet"), (-180, 180, -90, -85, "mean", 1500, "Antarctic plateau row band")],
    "mars": [(-140, -128, 14, 22, "max", 20000, "Olympus Mons (226E = -134E, 18N)"), (55, 85, -55, -30, "min", -7000, "Hellas basin")],
    "venus": [(0, 8, 62, 68, "max", 9000, "Maxwell Montes (3E, 65N)")],
}


def check_elevation(spec: C.Spec, body: dict, prov: dict, cache: dict, raw: bool) -> dict:
    E, ep = body["elevation"], prov["elevation"]
    levels = {}
    in_arr = None
    if not spec.extra.get("earth"):
        in_arr = np.fromfile(spec.elev_path(), dtype="<i2").reshape(spec.elevation["height"], spec.elevation["width"])
        R.check(prov["elevation"]["input"]["sha256"] == C.sha256_file(spec.elev_path(), cache), f"{spec.id} elevation provenance input hash current")
    reader = open_raw_dem(spec) if raw else None
    if raw and reader is None and not spec.extra.get("earth"):
        R.warning(f"{spec.id}: raw DEM not available locally; direct re-derivation skipped")
    rng = np.random.default_rng(399 + spec.naif)
    for lv, pl in zip(E["levels"], ep["levels"]):
        p = C.OUT / lv["file"]
        data = p.read_bytes()
        R.check(len(data) == lv["bytes"] and C.sha256_bytes(data) == lv["sha256"] == pl["sha256"], f"{lv['file']} bytes/sha256")
        R.check(len(data) < C.MAX_FILE_BYTES, f"{lv['file']} < 90 MB")
        R.check(data[:2] == b"\x1f\x8b" and data[3] == 0, f"{lv['file']} bare gzip (no name/extra/comment header)")
        raw_bytes = gzip.decompress(data)
        R.check(C.sha256_bytes(raw_bytes) == lv["decodedSha256"] == pl["decodedSha256"],
                f"{lv['file']} decodedSha256 = SHA-256 of the decompressed int16 bytes = provenance")
        w, h = lv["width"], lv["height"]
        R.check(len(raw_bytes) == w * h * 2, f"{lv['file']} decompressed size = width*height*2")
        a = np.frombuffer(raw_bytes, dtype="<i2").reshape(h, w)
        nd = a == C.NODATA
        R.check(abs(float(nd.mean()) - pl["noDataFraction"]) < 1e-6, f"{lv['file']} nodata fraction = build record")
        v = a[~nd]
        R.check(v.size > 0 and int(v.min()) == pl["min"] and int(v.max()) == pl["max"], f"{lv['file']} valid range = record")
        levels[w] = a
        # relation to published grid (non-Earth)
        if in_arr is not None:
            jw = in_arr.shape[1]
            if w == jw:
                R.check(np.array_equal(a, in_arr), f"{lv['file']} identical to the published {jw}-wide grid")
            elif jw % w == 0:
                f = jw // w
                ok = (in_arr != C.NODATA).reshape(h, f, w, f)
                vals = np.where(ok, in_arr.reshape(h, f, w, f), 0).astype(np.float64)
                cnt = ok.sum(axis=(1, 3))
                mean = vals.sum(axis=(1, 3)) / np.maximum(cnt, 1)
                good = cnt >= 0.5 * f * f
                exp = np.where(good, np.rint(mean), C.NODATA)
                R.check(np.array_equal(a == C.NODATA, ~good), f"{lv['file']} no-data pattern = <50% valid support rule")
                dd = np.abs(a[good].astype(np.int64) - exp[good].astype(np.int64))
                R.check(dd.max() <= 1, f"{lv['file']} equals block valid-mean of the published grid", f"max diff {dd.max()}")
        # direct from real DEM
        if reader is not None:
            rd, W, H = reader
            pts = [(int(rng.integers(w)), int(rng.integers(h))) for _ in range(260)]
            pts += [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1), (0, h // 2), (w - 1, h // 2), (w // 2, 0), (w // 2, h - 1)]
            worst, nbad, tested = 0.0, 0, 0
            for (i, j) in pts:
                val, cov = direct_cell(rd, W, H, w, h, i, j)
                got = int(a[j, i])
                if abs(cov - 0.5) < 0.03:
                    continue
                tested += 1
                if cov < 0.5:
                    nbad += got != C.NODATA
                else:
                    if got == C.NODATA:
                        nbad += 1
                    else:
                        worst = max(worst, abs(got - val))
            tol = 0.501 if spec.extra.get("earth") else 1.01
            R.check(nbad == 0 and worst <= tol, f"{lv['file']} matches the real DEM at {tested} random/edge/pole cells", f"max |err| {worst:.3f} m, bad {nbad}")
    # range consistency across levels
    top = E["levels"][-1]["width"]
    tv = levels[top][levels[top] != C.NODATA]
    for w, a in levels.items():
        v = a[a != C.NODATA]
        R.check(v.min() >= tv.min() - 1 and v.max() <= tv.max() + 1, f"{spec.id} {w}-wide range lies within the top level's range",
                f"{v.min()}..{v.max()} vs {tv.min()}..{tv.max()}")
    if spec.extra.get("earth"):
        R.check(tv.min() >= -10693 and tv.max() <= 7534, "earth 8192 range within the site's finer 12288 grid range -10692..7533", f"{tv.min()}..{tv.max()}")
    for lo0, lo1, la0, la1, kind, bound, what in ANCHORS.get(spec.id, []):
        a = levels[top]
        i0, i1 = int((lo0 + 180) / 360 * top), min(top, int(np.ceil((lo1 + 180) / 360 * top)))
        j0, j1 = int((90 - la1) / 180 * (top // 2)), min(top // 2, int(np.ceil((90 - la0) / 180 * (top // 2))))
        win = a[j0:j1, i0:i1].astype(np.int64)
        win = win[win != C.NODATA]
        val = {"max": win.max(), "min": win.min(), "mean": win.mean()}[kind]
        good = val <= bound if kind == "min" else val >= bound
        R.check(good, f"{spec.id} orientation anchor (north up, east positive): {what}",
                f"lon {lo0}..{lo1} lat {la0}..{la1} {kind}={val:.0f} m, need {'<=' if kind == 'min' else '>='} {bound}")
    return levels


# ---------------------------------------------------------------- colour vs elevation alignment
def align_check(spec: C.Spec, dec: dict, elev: dict) -> None:
    from PIL import Image
    if 2048 not in dec or 1024 not in elev:
        return
    rgba = dec[2048][0]
    lum = Image.fromarray(rgba[..., :3]).convert("L").resize((1024, 512), Image.BOX)
    lum = np.asarray(lum, dtype=np.float64)
    el = elev[1024].astype(np.float64)
    ok = elev[1024] != C.NODATA
    if spec.id == "earth":
        sig = np.asarray(Image.fromarray(rgba[..., 2]).resize((1024, 512), Image.BOX), dtype=np.float64) - \
            np.asarray(Image.fromarray(rgba[..., 0]).resize((1024, 512), Image.BOX), dtype=np.float64)
        el = np.sign(el)
        what = "ocean-ness (B-R) vs sea/land sign"
    else:
        sig, what = lum, "luminance vs elevation"
    vis = ok.copy()
    if rgba.shape[2] == 4:
        al = np.asarray(Image.fromarray(rgba[..., 3]).resize((1024, 512), Image.BOX))
        vis &= al > 250
    res = {}
    for dy in range(-4, 5):
        for dx in range(-4, 5):
            s, e, m = np.roll(sig, dx, axis=1), el, vis & np.roll(vis, dx, axis=1)
            a, b, mk = s[4 + dy:508 + dy], e[4:508], m[4:508] & np.roll(m, dx, axis=1)[4 + dy:508 + dy]
            if mk.sum() < 1000:
                continue
            res[(dx, dy)] = float(np.corrcoef(a[mk], b[mk])[0, 1])
    if not res:
        return
    peak = max(res, key=lambda k: abs(res[k]))
    r0 = res.get((0, 0), 0.0)
    if abs(r0) < 0.12:
        R.warning(f"{spec.id}: colour vs elevation alignment inconclusive ({what}: |r|={abs(r0):.3f} at zero shift)")
        return
    R.check(abs(peak[0]) <= 1 and abs(peak[1]) <= 1, f"{spec.id} colour/elevation alignment ({what}) peaks at zero shift",
            f"peak {peak} r={res[peak]:.3f}, r0={r0:.3f}")
    R.note(f"{spec.id} alignment {what}: r0={r0:.3f}, peak {peak}")


# ---------------------------------------------------------------- water (Earth, optional)
WATER_PLACES = [  # (what, lat, lon, test, min width): fixed geography the BMNG mask must show, north up and east positive
    ("Pacific at 179.9E on the equator", 0.0, 179.9, "water", 512), ("Pacific at 179.9W on the equator", 0.0, -179.9, "water", 512),
    ("Caspian Sea", 42.0, 50.5, "water", 512), ("Arctic Ocean at 85N (sea ice not represented)", 85.0, 0.0, "water", 512),
    ("Lake Victoria", -1.0, 33.0, "water", 512), ("Lake Superior", 47.7, -87.5, "water", 2048), ("Lake Baikal", 53.5, 108.0, "water", 2048),
    ("Rio de la Plata estuary", -35.0, -57.0, "water", 2048), ("Ob estuary", 68.0, 73.5, "water", 2048), ("Dead Sea", 31.5, 35.5, "water", 4096),
    ("Qattara Depression (below sea level, dry)", 29.5, 27.0, "land", 4096), ("Sahara", 23.0, 10.0, "land", 4096),
    ("Greenland ice sheet", 72.0, -40.0, "land", 512), ("Antarctic plateau", -85.0, 0.0, "land", 512),
    ("Ross Ice Shelf (ice shelf = land)", -81.0, -175.0, "land", 512), ("Ronne Ice Shelf", -78.0, -60.0, "land", 512),
    ("Filchner Ice Shelf", -79.0, -40.0, "land", 512), ("Amery Ice Shelf", -70.5, 70.0, "land", 512), ("Larsen C Ice Shelf", -67.5, -62.0, "land", 512),
    ("Strait of Gibraltar (partial)", 35.95, -5.6, "partial", 512), ("Nile at Cairo (partial)", 30.05, 31.23, "partial", 2048),
]


def water_reference(share: np.ndarray, w: int) -> np.ndarray:
    """Exact area share of water in each cell of a (w/2, w) grid, independent of build.py's sparse matrices: per output row,
    a row-weighted column profile, then its exact column integral sampled at the fractional cell edges."""
    H, W = share.shape
    h = w // 2
    xb = np.arange(w + 1) * (W / w)
    x0 = np.minimum(np.floor(xb).astype(np.int64), W)
    out = np.empty((h, w), np.float64)
    for j in range(h):
        c, e = j * H / h, (j + 1) * H / h
        y0, y1 = int(np.floor(c)), min(H, int(np.ceil(e)))
        ys = np.arange(y0, y1)
        wy = np.minimum(ys + 1, e) - np.maximum(ys, c)
        col = (share[y0:y1] * wy[:, None]).sum(axis=0) / wy.sum()
        P = np.concatenate([[0.0], np.cumsum(col)])
        F = P[x0] + np.append(col, 0.0)[x0] * (xb - x0)
        out[j] = np.diff(F) / (W / w)
    return out


def check_water(spec: C.Spec, body: dict, prov: dict, cache: dict, raw: bool) -> None:
    import base64
    import hashlib
    from PIL import Image
    C.ensure_pil()
    L, wl, wp = body["water"], spec.extra.get("water"), prov.get("water")
    if not R.check(wl is not None and wp is not None, f"{spec.id} water has a source record and provenance"):
        return
    R.check(all(L[k] == wl[k] for k in ("sha256", "downloadUrl", "sourceUrl", "credit", "licenseUrl")),
            f"{spec.id}.water manifest source fields = {C.WATER_SOURCE}")
    d = L["description"]
    R.check(d.startswith(wl["description"].rstrip()), f"{spec.id}.water keeps the source description verbatim")
    R.check("0 = land, 255 = water" in d and "never" in d and "missing colour" in d and "Ice shelves" in d and "artefacts" in d,
            f"{spec.id}.water description states the value code, that it never overrides missing colour, ice shelves and artefacts")
    for lv in body["color"]["levels"]:
        R.note(f"{lv['file']} opaque={lv['opaque']} (water never stands in for transparent colour)")
    # source: pinned bytes, SHA-256 and the SHA-1 the Internet Archive records for the retired NASA URL
    src = C.water_input(spec)
    if not R.check(src is not None, f"{spec.id} water source {wl['file']} present locally"):
        return
    blob = src.read_bytes()
    R.check(len(blob) == wl["bytes"] and C.sha256_bytes(blob) == wl["sha256"] == wp["input"]["sha256"],
            f"{spec.id} water source size/sha256 = pinned = provenance")
    R.check(base64.b32encode(hashlib.sha1(blob).digest()).decode() == wl["archive"]["sha1Base32"],
            f"{spec.id} water source SHA-1 = Internet Archive digest of {wl['originalUrl']}")
    evs = {e["file"]: e for e in prov["evidence"]}
    for e in wl["evidence"]:
        rec = evs.get(f"{spec.id}/evidence/{e['file']}")
        R.check(rec is not None and rec["sha256"] == e["sha256"] and rec["bytes"] == e["bytes"] and rec["role"].startswith("water-"),
                f"{spec.id} water evidence {e['file']} published with its pinned hash")
    rec = evs.get(f"{spec.id}/evidence/{C.WATER_SOURCE}")
    R.check(rec is not None and rec["sha256"] == C.sha256_file(spec.extra["water_json"]), f"{spec.id} water source record published unchanged")
    with Image.open(io.BytesIO(blob)) as im:
        R.check(im.format == "PNG" and im.mode == "L" and im.size == (wl["width"], wl["height"]), f"{spec.id} water source is an L PNG")
        v = np.asarray(im)
    lut = (255 * np.arange(17)) // 16
    n = np.searchsorted(lut, v)
    R.check(bool(np.array_equal(lut[np.minimum(n, 16)], v)), f"{spec.id} water source values are exactly floor(255*n/16), n = 0..16")
    share = (16 - n).astype(np.float64) / 16.0  # 0 land .. 1 water
    del v
    H, W = share.shape
    lat = np.cos(np.radians(90 - (np.arange(H) + 0.5) * 180 / H))
    src_share = float((share * lat[:, None]).sum() / (lat.sum() * W))
    R.check(abs(src_share - wp["input"]["waterAreaShare"]) < 2e-6 and 0.70 <= src_share <= 0.73,
            f"{spec.id} water area share of the source = provenance and within 70-73 %", f"{src_share:.6f}")
    rc = wl.get("rawCheck")
    rp = C.find_in(rc["search"], rc["file"]) if rc and raw else None
    if rc and raw and rp is None:
        R.warning(f"{spec.id}: {rc['file']} not present; PNG grey code not re-derived from the 86400x43200 binary")
    elif rp is not None:
        rb = rp.read_bytes()
        R.check(len(rb) == rc["bytes"] and C.sha256_bytes(rb) == rc["sha256"]
                and base64.b32encode(hashlib.sha1(rb).digest()).decode() == rc["sha1Base32"], f"{spec.id} {rc['file']} = pinned archive file")
        bad = nonbin = 0
        with gzip.GzipFile(fileobj=io.BytesIO(rb)) as g:
            for r in range(H):
                a = np.frombuffer(g.read(W * 16), np.uint8).reshape(4, W * 4)
                nonbin += int(np.count_nonzero((a != 0) & (a != 255)))
                land = (a == 255).reshape(4, W, 4).sum(axis=(0, 2))
                bad += int(np.count_nonzero(land != n[r]))
            tail = g.read(1)
        R.check(nonbin == 0 and bad == 0 and tail == b"", f"{spec.id} every PNG pixel = 4x4 land count of the 86400x43200 binary",
                f"{bad} px differ, {nonbin} non-binary")
    del n
    levels = {}
    for lv, pl in zip(L["levels"], wp["levels"], strict=True):
        data = (C.OUT / lv["file"]).read_bytes()
        R.check(all(lv[k] == pl[k] for k in ELEV_LEVEL_KEYS), f"{lv['file']} level identity = provenance")
        R.check(len(data) == lv["bytes"] and C.sha256_bytes(data) == lv["sha256"], f"{lv['file']} bytes/sha256")
        R.check(data[:2] == b"\x1f\x8b" and data[3] == 0, f"{lv['file']} bare gzip (no name/extra/comment header)")
        rawb = gzip.decompress(data)
        w, h = lv["width"], lv["height"]
        R.check(len(rawb) == w * h and C.sha256_bytes(rawb) == lv["decodedSha256"],
                f"{lv['file']} decompressed size = width*height and decodedSha256 matches")
        a = np.frombuffer(rawb, np.uint8).reshape(h, w)
        ref = water_reference(share, w) * 255.0
        exp = np.rint(ref)
        tie = np.abs(ref - np.floor(ref) - 0.5) < 1e-6
        diff = np.abs(a.astype(np.float64) - exp)
        R.check(int(np.count_nonzero(diff[~tie])) == 0 and float(diff.max()) <= 1,
                f"{lv['file']} every cell = rounded 255 * exact area share of water (independent integral, {w * h} cells)",
                f"{int(np.count_nonzero(diff[~tie]))} cells differ, {int(tie.sum())} ties")
        cl = np.cos(np.radians(90 - (np.arange(h) + 0.5) * 180 / h))[:, None]
        R.check(abs(float((a / 255.0 * cl).sum() / (cl.sum() * w)) - pl["waterAreaShare"]) < 2e-6
                and abs(pl["waterAreaShare"] - src_share) < 0.001, f"{lv['file']} water area share = record = source within 0.1 %")
        R.check(abs(float(((a > 0) & (a < 255)).mean()) - pl["partialCells"]) < 2e-6, f"{lv['file']} partial-cell share = record")
        levels[w] = a
    top = max(levels)
    for w, a in levels.items():  # integer block means of the finest level reproduce each coarser level within rounding
        if w == top or top % w:
            continue
        f = top // w
        bm = levels[top].astype(np.float64).reshape(w // 2, f, w, f).mean(axis=(1, 3))
        dd = np.abs(bm - a)
        R.check(float(dd.max()) <= 1.0, f"earth/water-{w} = {f}x{f} block mean of water-{top} within 1", f"max {dd.max():.3f}")
    for what, la, lo, test, minw in WATER_PLACES:
        got = {w: int(a[min(w // 2 - 1, int((90 - la) / 180 * (w // 2))), int((lo + 180) / 360 * w) % w]) for w, a in levels.items() if w >= minw}
        ok = all(v == 255 if test == "water" else v == 0 if test == "land" else 0 < v < 255 for v in got.values())
        R.check(ok, f"{spec.id} water at {what} ({la}, {lo}) is {test}", str(got))
    # antimeridian: compare the edge columns with ordinary neighbouring columns, outside the documented source wedge
    for w, a in levels.items():
        la = 90 - (np.arange(w // 2) + 0.5) * 180 / (w // 2)
        ai = a.astype(np.int64)
        seam = np.abs(ai[:, 0] - ai[:, -1])
        nb = np.abs(np.diff(ai, axis=1)).mean(axis=0)
        ok = (la > -66) & (la < 79)
        R.check(seam[ok].mean() <= np.percentile(nb, 90), f"earth/water-{w} antimeridian continuous outside the documented wedge",
                f"seam {seam[ok].mean():.2f} vs neighbour p90 {np.percentile(nb, 90):.2f}")
        R.note(f"earth/water-{w}: seam |d| {seam.mean():.2f} overall, {seam[ok].mean():.2f} outside 66S-79N; "
               f"south pole row mean {a[-1].mean():.1f} max {a[-1].max()}; north pole row min {a[0].min()}")
    # registration against the colour (ocean blue) and elevation (below sea level) of the same body
    from PIL import Image as _I
    cw = 2048 if 2048 in levels else None
    if cw:
        clv = next(lv for lv in body["color"]["levels"] if lv["width"] == cw)
        with _I.open(C.OUT / clv["file"]) as im:
            rgb = np.asarray(im.convert("RGB")).astype(np.float64)
        sig = (rgb[..., 2] - rgb[..., 0])
        for name, other in (("colour B-R", sig), ("elevation < 0", None)):
            a = levels[cw].astype(np.float64)
            if other is None:
                if "elevation" not in body:
                    continue
                e = next(lv for lv in body["elevation"]["levels"] if lv["width"] == 1024)
                el = np.frombuffer(gzip.decompress((C.OUT / e["file"]).read_bytes()), "<i2").reshape(512, 1024)
                other = (el < 0).astype(np.float64)
                a = a.reshape(512, 2, 1024, 2).mean(axis=(1, 3))
            hh = a.shape[0]
            res = {}
            for dy in range(-3, 4):
                for dx in range(-3, 4):
                    s = np.roll(a, dx, axis=1)[3 + dy:hh - 3 + dy]
                    res[(dx, dy)] = float(np.corrcoef(s.ravel(), other[3:hh - 3].ravel())[0, 1])
            peak = max(res, key=res.get)
            R.check(peak == (0, 0) and res[peak] > 0.5, f"earth water registration vs {name} peaks at zero shift",
                    f"peak {peak} r={res[peak]:.3f} r0={res[(0, 0)]:.3f}")


# ---------------------------------------------------------------- stray files / evidence
def check_tree(manifest: dict, prov: dict) -> None:
    expect = {"manifest.json", "provenance.json", "README.md"}
    for b in manifest["bodies"]:
        for kind in ("color", "elevation", "clouds", "water"):
            for lv in b.get(kind, {}).get("levels", []):
                expect.add(lv["file"])
        for ev in prov["bodies"][b["id"]]["evidence"]:
            expect.add(ev["file"])
            p = C.OUT / ev["file"]
            R.check(p.is_file() and C.sha256_file(p) == ev["sha256"], f"evidence {ev['file']} present and unchanged")
    have = {p.relative_to(C.OUT).as_posix() for p in C.OUT.rglob("*") if p.is_file()}
    R.check(have == expect, "no stray or missing files in the pack", f"extra {sorted(have - expect)[:5]} missing {sorted(expect - have)[:5]}")
    big = max((C.OUT / f).stat().st_size for f in have)
    C.log(f"pack: {len(have)} files, {sum((C.OUT / f).stat().st_size for f in have) / 1e6:.0f} MB, largest {big / 1e6:.1f} MB")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only")
    ap.add_argument("--no-raw", action="store_true", help="skip re-hashing downloads and direct DEM re-derivation")
    ap.add_argument("--opacity-only", action="store_true", help="check schema and decoded colour levels without source rasters")
    args = ap.parse_args()
    only = set(args.only.split(",")) if args.only else None
    manifest = json.loads((C.OUT / "manifest.json").read_text(encoding="utf-8"))
    prov = json.loads((C.OUT / "provenance.json").read_text(encoding="utf-8"))
    check_schema(manifest, only)
    if args.opacity_only:
        count = 0
        for body in manifest["bodies"]:
            if only and body["id"] not in only:
                continue
            levels = prov["bodies"][body["id"]]["color"]["levels"]
            for lv, pl in zip(body["color"]["levels"], levels, strict=True):
                check_color_level(lv, pl)
                count += 1
        R.check(count > 0, "at least one colour level checked")
        C.log(f"{count} colour levels, {R.ok} checks passed, {len(R.fail)} failed")
        return 1 if R.fail else 0
    specs = {s.id: s for s in C.discover()[0]}
    cache = C.load_cache()
    for b in manifest["bodies"]:
        if only and b["id"] not in only:
            continue
        sid = b["id"]
        C.log(f"[{sid}]")
        spec = specs.get(sid)
        if not R.check(spec is not None, f"{sid} has a source json"):
            continue
        R.check(b["naif"] == spec.naif and b["name"] == spec.name, f"{sid} naif/name = source")
        check_source(spec, b, cache, not args.no_raw)
        if spec.extra.get("earth"):
            check_earth_evidence(spec, cache)
        pe = prov["bodies"][sid]
        dec = check_color(spec, b, pe, cache)
        elev = check_elevation(spec, b, pe, cache, not args.no_raw) if "elevation" in b else {}
        if elev:
            align_check(spec, dec, elev)
        if "water" in b:
            check_water(spec, b, pe, cache, not args.no_raw)
        C.save_cache(cache)
    if not only:
        check_tree(manifest, prov)
        missing = [s for s in specs if s not in {b["id"] for b in manifest["bodies"]}]
        for s in missing:
            R.warning(f"{s}: has a source json but is not in the manifest yet (build.py has not published it)")
    C.save_cache(cache)
    C.write_json(C.WORK / "verify-report.json", {"ok": R.ok, "failures": R.fail, "warnings": R.warn})
    C.log(f"\n{R.ok} checks passed, {len(R.fail)} failed, {len(R.warn)} warnings")
    for f in R.fail:
        C.log(f"FAIL: {f}")
    return 1 if R.fail else 0


if __name__ == "__main__":
    sys.exit(main())
