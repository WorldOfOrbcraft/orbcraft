"""Build the Orbcraft solar surfaces release pack (incremental).

    rtk proxy uv run --with numpy --with scipy --with pillow --with rasterio python tools/solar/surfaces/build.py
        [--only id,id] [--force] [--jobs N] [--dry-run]
    rtk proxy python -B tools/solar/surfaces/build.py --opacity-only [--dry-run]

Reads (read-only) .local/solar-source/{lunar-mars,inner,moons,minor/out,giants,giants/out}/<id>.json plus the
normalised rasters they name, and the Earth sources in the Worldoforbcraft site checkout. Writes only
public/packs/solar/surfaces/ (manifest.json, provenance.json, README.md, <id>/<width>.webp|jpg|i16.gz,
earth/water-<width>.u8.gz) and .local/solar-source/surfaces/ (state + hash cache; ORBCRAFT_SURFACES_WORK overrides). Re-running only rebuilds a body layer whose input
file, parameters or outputs changed; bodies still being collected (missing or truncated files) are skipped.
See tools/solar/surfaces/README.md.
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np  # noqa: E402

import common as C  # noqa: E402

# ---------------------------------------------------------------- color


def load_color_source(path: Path):
    """-> (rgb-or-gray uint8 (H,W,nc), alpha uint8 (H,W) | None, format, mode)."""
    from PIL import Image
    C.ensure_pil()
    with Image.open(path) as im:
        fmt, mode = im.format, im.mode
        im.load()
        if mode == "L":
            arr, alpha = np.asarray(im)[..., None], None
        elif mode == "LA":
            a = np.asarray(im)
            arr, alpha = a[..., :1], a[..., 1]
        elif mode == "RGB":
            arr, alpha = np.asarray(im), None
        elif mode == "RGBA":
            a = np.asarray(im)
            arr, alpha = a[..., :3], a[..., 3]
        else:
            raise ValueError(f"unsupported image mode {mode}")
    return np.ascontiguousarray(arr), (None if alpha is None else np.ascontiguousarray(alpha)), fmt, mode


def load_mask(spec: C.Spec, shape: tuple[int, int]) -> np.ndarray:
    """Explicit observation mask (uint8 255 = observed, 0 = no data). Never inferred from pixel values."""
    from PIL import Image
    C.ensure_pil()
    with Image.open(spec.mask_path) as im:
        if im.mode not in ("L", "1"):
            raise ValueError(f"{spec.mask_path.name} must be a greyscale mask (mode L), got {im.mode}")
        im.load()
        m = np.asarray(im.convert("L"))
    if m.shape != shape:
        raise ValueError(f"{spec.mask_path.name} is {m.shape[1]}x{m.shape[0]} but the colour raster is {shape[1]}x{shape[0]}")
    if not np.isin(m, (0, 255)).all():
        raise ValueError(f"{spec.mask_path.name} is not binary (0/255); refusing to guess coverage")
    return np.ascontiguousarray(m)


def load_color(spec: C.Spec):
    """-> (pixels, alpha, format, mode, maskInfo | None). alpha comes from the source's own alpha channel or from the
    explicit `<id>.coverage.png` mask, never from black pixels; both together are refused as ambiguous."""
    arr, alpha, fmt, mode = load_color_source(spec.color_path())
    if spec.mask_path is None:
        return arr, alpha, fmt, mode, None
    if alpha is not None:
        raise ValueError(f"{spec.id}: the colour raster has its own alpha and a {spec.mask_path.name} mask; refusing to combine")
    alpha = load_mask(spec, arr.shape[:2])
    observed = alpha == 255
    dark = arr.max(axis=2) == 0
    info = {"path": C.rel_for_record(spec.mask_path), "format": "PNG", "mode": "L", "bytes": spec.mask_path.stat().st_size,
            "sha256": C.sha256_file(spec.mask_path), "semantics": "255 observed, 0 no data",
            "maskedPixels": int((~observed).sum()),
            # reported only; the mask alone decides, black is never thresholded into missing data
            "maskedPixelsNotBlack": int(((~observed) & ~dark).sum()),
            "blackPixelsObserved": int((observed & dark).sum())}
    return arr, alpha, fmt, mode, info


BLEED_RING = 3


def bleed(rgb: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Fill RGB under alpha 0 by pull-push from observed pixels only, so neither the encoder (4:2:0 chroma, DCT ringing) nor a
    renderer's straight-alpha bilinear filter mixes black into the observed edge. Observed pixels are returned unchanged; the
    filled values carry no meaning (alpha stays 0 there) and are never reported as data. Longitude wraps (x is periodic)."""
    if valid.all() or not valid.any():
        return rgb
    pad = 8  # wrap a few columns so the antimeridian edge is filled from both sides
    c = np.concatenate([rgb[:, -pad:], rgb, rgb[:, :pad]], axis=1).astype(np.float32)
    w = np.concatenate([valid[:, -pad:], valid, valid[:, :pad]], axis=1).astype(np.float32)
    levels = []
    c = c * w[..., None]
    while True:
        levels.append((c, w))
        h, wd = w.shape
        if h <= 1 and wd <= 1:
            break
        ph, pw = h + (h & 1), wd + (wd & 1)
        c2 = np.zeros((ph, pw, c.shape[2]), np.float32)
        w2 = np.zeros((ph, pw), np.float32)
        c2[:h, :wd], w2[:h, :wd] = c, w
        c = c2.reshape(ph // 2, 2, pw // 2, 2, -1).sum(axis=(1, 3))
        w = w2.reshape(ph // 2, 2, pw // 2, 2).sum(axis=(1, 3))
    filled = None
    for c, w in reversed(levels):
        avg = c / np.maximum(w, 1e-12)[..., None]
        if filled is None:
            filled = avg
            continue
        h, wd = w.shape
        up = np.repeat(np.repeat(filled, 2, axis=0), 2, axis=1)[:h, :wd]
        filled = np.where((w > 0)[..., None], avg, up)
    out = np.clip(np.rint(filled[:, pad:-pad]), 0, 255).astype(np.uint8)
    # within BLEED_RING px of observed data copy the nearest observed pixel exactly (Euclidean, x wraps), so the hidden
    # pixel a bilinear tap or a 2x2 chroma block shares with the edge carries that edge's own colour
    from scipy import ndimage
    vp = np.concatenate([valid[:, -pad:], valid, valid[:, :pad]], axis=1)
    dist, (iy, ix) = ndimage.distance_transform_edt(~vp, return_indices=True)
    dist, iy, ix = dist[:, pad:-pad], iy[:, pad:-pad], (ix[:, pad:-pad] - pad) % rgb.shape[1]
    ring = (dist > 0) & (dist <= BLEED_RING)
    out[ring] = rgb[iy[ring], ix[ring]]
    out[valid] = rgb[valid]
    return out


def encode_webp(rgb: np.ndarray, alpha: np.ndarray | None, lossless: bool = False) -> bytes:
    """WebP with `exact` so the bled RGB under alpha 0 is kept as written (libwebp would otherwise flatten it)."""
    from PIL import Image
    nc = rgb.shape[2]
    if nc == 1:
        rgb = np.repeat(rgb, 3, axis=2)
    if alpha is not None:
        rgb = bleed(rgb, alpha == 255)
        im = Image.fromarray(np.dstack([rgb, alpha]), "RGBA")
    else:
        im = Image.fromarray(rgb, "RGB")
    buf = io.BytesIO()
    if lossless:
        im.save(buf, "WEBP", lossless=True, quality=100, method=C.WEBP_METHOD, exact=True)
    else:
        im.save(buf, "WEBP", quality=C.WEBP_QUALITY, method=C.WEBP_METHOD, alpha_quality=100, exact=alpha is not None)
    return buf.getvalue()


def edge_metrics(dec: np.ndarray, ref: np.ndarray, valid: np.ndarray) -> dict:
    """Quality at the observed/no-data boundary of a decoded RGBA level (ref is the float reference, (h, w, 3)).
    edgePsnrDb: observed pixels within 2 px of a transparent one. haloMean: mean luminance step from an observed edge pixel to
    its transparent 4-neighbour, which is what a straight-alpha bilinear tap blends in; validGradMean: the same step between
    neighbouring observed pixels near the edge, the natural texture gradient it should be compared with. No row wrap (poles)."""
    from scipy import ndimage
    if valid.all() or not valid.any():
        return {}
    near = valid & ndimage.binary_dilation(~valid, structure=np.ones((3, 3), bool), iterations=2)
    d = dec[..., :3][near].astype(np.float64) - ref[near]
    lum = dec[..., :3].astype(np.float64) @ np.array([0.299, 0.587, 0.114])
    halo, grad = [], []
    for ax, sh in ((0, 1), (0, -1), (1, 1), (1, -1)):
        vn, ln = np.roll(valid, sh, ax), np.roll(lum, sh, ax)
        m, g = valid & ~vn, near & vn
        if ax == 0:
            m[0 if sh == 1 else -1] = g[0 if sh == 1 else -1] = False
        halo.append(np.abs(ln[m] - lum[m]))
        grad.append(np.abs(ln[g] - lum[g]))
    halo, grad = np.concatenate(halo), np.concatenate(grad)
    eps = C.psnr(float((d * d).mean())) if d.size else None
    return {"edgePsnrDb": None if eps is None or eps == float("inf") else round(eps, 2),
            "haloMean": round(float(halo.mean()), 2) if halo.size else 0.0,
            "validGradMean": round(float(grad.mean()), 2) if grad.size else 0.0}


def fully_opaque(im) -> bool:
    """Only decoded alpha counts. RGB and greyscale JPEG/WebP have implicit alpha 255."""
    im.load()
    if im.mode in ("RGB", "L"):
        return True
    return im.getchannel("A").getextrema() == (255, 255)


def decode_opacity(data: bytes, lv: dict) -> bool:
    from PIL import Image
    name = lv["file"]
    with Image.open(io.BytesIO(data)) as im:
        if (im.size != (lv["width"], lv["height"]) or im.format != ("JPEG" if name.endswith(".jpg") else "WEBP")
                or getattr(im, "n_frames", 1) != 1):
            raise ValueError(f"{name}: unexpected size or container")
        return fully_opaque(im)


def decode_check(data: bytes, ref: np.ndarray, valid: np.ndarray | None, expect_alpha: np.ndarray | None,
                 exact_rgb: np.ndarray | None = None):
    """Decode the written WebP and compare with the float reference; returns metrics and opacity. psnrDb is None when the decode is
    exact (lossless at the native width), never Infinity, so provenance stays strict JSON. exact_rgb (lossless only): the
    uint8 pixels that were encoded, which must come back unchanged wherever alpha is 255."""
    from PIL import Image
    with Image.open(io.BytesIO(data)) as im:
        opaque = fully_opaque(im)
        dec = np.asarray(im.convert("RGBA" if expect_alpha is not None else "RGB"))
    if ref.shape[2] == 1:
        ref = np.broadcast_to(ref, ref.shape[:2] + (3,))
    m = valid if valid is not None else np.ones(ref.shape[:2], dtype=bool)
    sq = ab = 0.0
    mx = 0.0
    n = 0
    for y in range(0, ref.shape[0], 256):
        mm = m[y:y + 256]
        d = dec[y:y + 256, :, :3][mm].astype(np.float32) - ref[y:y + 256][mm]
        if d.size:
            sq += float(np.sum(d * d, dtype=np.float64))
            ab += float(np.sum(np.abs(d), dtype=np.float64))
            mx = max(mx, float(np.max(np.abs(d))))
            n += d.size
    mse = sq / n if n else 0.0
    ps = C.psnr(mse)
    out = {"psnrDb": None if ps == float("inf") else round(ps, 2), "meanAbsErr": round(ab / n if n else 0.0, 3),
           "maxAbsErr": round(mx, 1)}
    if exact_rgb is not None:
        e3 = exact_rgb if exact_rgb.shape[2] == 3 else np.repeat(exact_rgb, 3, axis=2)
        if not np.array_equal(dec[..., :3][m], e3[m]):
            raise RuntimeError("lossless WebP did not round-trip the observed pixels")
        out["losslessRoundTrip"] = True
    if expect_alpha is not None:
        out.update(edge_metrics(dec, np.asarray(ref, dtype=np.float64), expect_alpha == 255))
        mism = int(np.count_nonzero(dec[..., 3] != expect_alpha))
        out["alphaMismatch"] = mism
        if mism:
            raise RuntimeError(f"decoded alpha differs from the intended mask at {mism} pixels")
    return out, opaque


def build_color(spec: C.Spec, out_dir: Path, plan: dict) -> dict:
    path = spec.color_path()
    arr, alpha, fmt, mode, mask = load_color(spec)
    H, W, nc = arr.shape
    jw, jh = spec.color["width"], spec.color["height"]
    if (W, H) != (jw, jh):
        raise ValueError(f"{path.name} is {W}x{H} but its json says {jw}x{jh}")
    if W != 2 * H:
        raise ValueError(f"{path.name} is not 2:1 ({W}x{H})")
    if alpha is not None and not np.isin(alpha, (0, 255)).all():
        raise ValueError("source alpha is not binary (0/255); refusing to guess coverage")
    levels, records = C.color_levels(W), []
    top_even = W if W % 2 == 0 else W - 1
    src_valid = None if alpha is None else alpha == 255
    for w in levels:
        h = w // 2
        keep_jpeg = (w == W and fmt == "JPEG" and alpha is None)
        name = f"{w}.jpg" if keep_jpeg else f"{w}.webp"
        rec = {"file": f"{spec.id}/{name}", "width": w, "height": h}
        if keep_jpeg:
            data = path.read_bytes()
            rec.update(encode="copy-of-normalised-jpeg", resample="none", psnrDb=None)
            opaque = decode_opacity(data, rec)
            valid_out = None
        else:
            if w == W:
                rgb_f, valid_out = arr.astype(np.float32), src_valid
                rec["resample"] = "none"
            else:
                if alpha is None:
                    res = C.area_resize(lambda a, b: arr[a:b], H, W, nc, h, w)
                    rgb_f, valid_out = res, None
                else:
                    wv = src_valid.astype(np.float32)

                    def band(a, b):
                        v = wv[a:b, :, None]
                        return np.concatenate([arr[a:b].astype(np.float32) * v, v], axis=2)
                    res = C.area_resize(band, H, W, nc + 1, h, w)
                    cov = res[..., nc]
                    valid_out = cov >= 0.5
                    rgb_f = np.where(valid_out[..., None], res[..., :nc] / np.maximum(cov, 1e-9)[..., None], 0.0)
                rec["resample"] = "area-average" if W != w else "none"
            rgb8 = np.clip(np.rint(rgb_f), 0, 255).astype(np.uint8)
            alpha8 = None if valid_out is None else (valid_out.astype(np.uint8) * 255)
            lossless = False
            if alpha8 is not None and nc == 3 and lossless_colour(spec):
                data = encode_webp(rgb8, alpha8, lossless=True)
                lossless = len(data) <= C.LOSSLESS_MAX_BYTES
            if not lossless:
                data = encode_webp(rgb8, alpha8)
            rec.update(encode=(f"webp-lossless-exact-m{C.WEBP_METHOD}" if lossless else
                               f"webp-lossy-q{C.WEBP_QUALITY}-m{C.WEBP_METHOD}" + ("-exact" if alpha8 is not None else "")))
            if alpha8 is not None:
                rec["hiddenRgb"] = f"bleed-nearest-{BLEED_RING}px-then-pull-push"
            metrics, opaque = decode_check(data, rgb_f, valid_out, alpha8, rgb8 if lossless else None)
            rec.update(metrics)
            del rgb_f, rgb8
        if len(data) >= C.MAX_FILE_BYTES:
            raise RuntimeError(f"{rec['file']} is {len(data)} bytes (>= 90 MB)")
        C.write_atomic(out_dir / rec["file"], data)
        rec["bytes"], rec["sha256"] = len(data), C.sha256_bytes(data)
        rec["transparentFraction"] = (0.0 if valid_out is None else round(1.0 - float(valid_out.mean()), 6))
        rec["opaque"] = opaque
        records.append(rec)
    # remove stale color levels of this body
    for p in (out_dir / spec.id).glob("*"):
        if re.fullmatch(r"\d+\.(webp|jpg)", p.name) and f"{spec.id}/{p.name}" not in {r["file"] for r in records}:
            p.unlink()
    return {"fingerprint": plan["fingerprint"],
            "input": {"path": C.rel_for_record(path), "format": fmt, "mode": mode, "width": W, "height": H,
                      "bytes": path.stat().st_size, "sha256": plan["input_sha"]},
            "noData": {"kind": "coverage-mask" if mask else "alpha" if alpha is not None else "none",
                       "fractionAtInput": 0.0 if src_valid is None else round(1.0 - float(src_valid.mean()), 6),
                       **({"mask": mask} if mask else {})},
            "levels": records, "topLevelWidth": top_even}


# ---------------------------------------------------------------- elevation


def build_elevation(spec: C.Spec, out_dir: Path, plan: dict) -> dict:
    el = spec.elevation
    path = spec.elev_path()
    jw, jh = el["width"], el["height"]
    earth = bool(spec.extra.get("earth"))
    if earth:
        import rasterio
        from rasterio.windows import Window
        ds = rasterio.open(path)
        if (ds.width, ds.height) != (jw, jh) or ds.nodata != -99999.0:
            raise ValueError(f"unexpected Earth DEM geometry/nodata: {ds.width}x{ds.height} nodata={ds.nodata}")
        nodata_src = -99999.0

        def band_values(a, b):
            return ds.read(1, window=Window(0, a, jw, b - a)).astype(np.float64)
        src_arr = None
    else:
        raw = np.fromfile(path, dtype="<i2")
        if raw.size != jw * jh:
            raise ValueError(f"{path.name} has {raw.size} samples, json says {jw}x{jh}")
        src_arr = raw.reshape(jh, jw)

        def band_values(a, b):
            return src_arr[a:b].astype(np.float64)
        nodata_src = C.NODATA
    levels, records = C.elev_levels(jw), []
    for w in levels:
        h = w // 2
        if src_arr is not None and w == jw:
            out = src_arr.copy()
            method = "identity"
        else:
            def band(a, b):
                v = band_values(a, b)
                ok = (v != nodata_src) & np.isfinite(v)
                return np.stack([np.where(ok, v, 0.0), ok.astype(np.float64)], axis=2)
            res = C.area_resize(band, jh, jw, 2, h, w, dtype=np.float64, band_rows=64 if earth else 256)
            cov = res[..., 1]
            good = cov >= 0.5
            mean = np.where(good, res[..., 0] / np.maximum(cov, 1e-12), 0.0)
            rounded = np.rint(mean)  # ties to even
            if good.any() and (rounded[good].min() <= C.NODATA or rounded[good].max() > 32767):
                raise ValueError("elevation outside int16 range")
            out = np.where(good, rounded, C.NODATA).astype("<i2")
            method = "valid-mean-area" + ("-from-source-dem" if earth else "-from-published-8192-grid")
        nd = out == C.NODATA
        data = C.gzip_i16(out)
        if len(data) >= C.MAX_FILE_BYTES:
            raise RuntimeError(f"{spec.id}/{w}.i16.gz is {len(data)} bytes (>= 90 MB)")
        name = f"{spec.id}/{w}.i16.gz"
        C.write_atomic(out_dir / name, data)
        valid_vals = out[~nd]
        records.append({"file": name, "width": w, "height": h, "bytes": len(data), "sha256": C.sha256_bytes(data),
                        "decodedSha256": C.sha256_bytes(np.ascontiguousarray(out, dtype="<i2").tobytes()),
                        "resample": method, "noDataFraction": round(float(nd.mean()), 6),
                        "min": int(valid_vals.min()) if valid_vals.size else None,
                        "max": int(valid_vals.max()) if valid_vals.size else None})
    if earth:
        ds.close()
    for p in (out_dir / spec.id).glob("*"):
        if p.name.endswith(".i16.gz") and f"{spec.id}/{p.name}" not in {r["file"] for r in records}:
            p.unlink()
    return {"fingerprint": plan["fingerprint"],
            "input": {"path": C.rel_for_record(path), "format": "GeoTIFF float32" if earth else "int16-le raw",
                      "width": jw, "height": jh, "bytes": path.stat().st_size, "sha256": plan["input_sha"]},
            "levels": records}


# ---------------------------------------------------------------- water (Earth, optional)


def load_water_counts(path: Path, width: int, height: int) -> np.ndarray:
    """BMNG watermask PNG (land 255, water 0, 16 grey steps) -> uint8 count of water pixels (0..16) in the 4x4 block of the
    86400x43200 binary mask behind each pixel. Every value must be floor(255*n/16) for a whole land count n; anything else
    is refused instead of guessed."""
    from PIL import Image
    C.ensure_pil()
    with Image.open(path) as im:
        if im.format != "PNG" or im.mode != "L" or im.size != (width, height):
            raise ValueError(f"{path.name}: expected an 8-bit greyscale PNG of {width}x{height}, got {im.format} {im.mode} {im.size}")
        im.load()
        v = np.asarray(im)
    land = np.rint(v.astype(np.float32) * (16 / 255)).astype(np.uint8)
    if not np.array_equal((land.astype(np.uint16) * 255) // 16, v):
        raise ValueError(f"{path.name}: grey values are not floor(255*n/16) land counts; refusing to guess coverage")
    return 16 - land


def build_water(spec: C.Spec, out_dir: Path, plan: dict) -> dict:
    wl = spec.extra["water"]
    path = C.water_input(spec)
    count = load_water_counts(path, wl["width"], wl["height"])
    H, W = count.shape
    levels, records = C.water_levels(C.color_levels(spec.color["width"])), []
    lat = np.radians(90 - (np.arange(H) + 0.5) * 180 / H)
    for w in levels:
        h = w // 2
        share = C.area_resize(lambda a, b: count[a:b, :, None] / 16.0, H, W, 1, h, w, dtype=np.float64, band_rows=256)[..., 0]
        out = np.rint(np.clip(share, 0.0, 1.0) * 255.0).astype(np.uint8)  # ties to even
        data = C.gzip_u8(out)
        if len(data) >= C.MAX_FILE_BYTES:
            raise RuntimeError(f"{spec.id}/water-{w}.u8.gz is {len(data)} bytes (>= 90 MB)")
        name = f"{spec.id}/water-{w}.u8.gz"
        C.write_atomic(out_dir / name, data)
        cl = np.cos(np.radians(90 - (np.arange(h) + 0.5) * 180 / h))[:, None]
        records.append({"file": name, "width": w, "height": h, "bytes": len(data), "sha256": C.sha256_bytes(data),
                        "decodedSha256": C.sha256_bytes(out.tobytes()), "resample": "exact-area-share-of-water",
                        "waterAreaShare": round(float((out / 255.0 * cl).sum() / (cl.sum() * w)), 6),
                        "landCells": round(float((out == 0).mean()), 6), "waterCells": round(float((out == 255).mean()), 6),
                        "partialCells": round(float(((out > 0) & (out < 255)).mean()), 6)})
    src_share = float(((count / 16.0) * np.cos(lat)[:, None]).sum() / (np.cos(lat).sum() * W))
    for p in (out_dir / spec.id).glob("water-*.u8.gz"):
        if f"{spec.id}/{p.name}" not in {r["file"] for r in records}:
            p.unlink()
    return {"fingerprint": plan["fingerprint"],
            "input": {"path": C.rel_for_record(path), "format": "PNG", "mode": "L", "width": W, "height": H,
                      "bytes": path.stat().st_size, "sha256": plan["input_sha"],
                      "semantics": "land 255, water 0; value = floor(255*n/16), n = land pixels in the 4x4 block of the "
                                   "86400x43200 binary mask", "waterAreaShare": round(src_share, 6)},
            "encoding": C.WATER_ENCODING, "levels": records}


# ---------------------------------------------------------------- orchestration


def _task(kind: str, spec: C.Spec, plan: dict):
    t0 = time.time()
    try:
        fn = {"color": build_color, "elevation": build_elevation, "water": build_water}[kind]
        return spec.id, kind, fn(spec, C.OUT, plan), None, time.time() - t0
    except Exception as e:  # noqa: BLE001 - surfaced to the user, previous outputs are kept
        return spec.id, kind, None, f"{type(e).__name__}: {e}\n{traceback.format_exc(limit=3)}", time.time() - t0


def lossless_colour(spec: C.Spec) -> bool:
    """Colour (3-channel) sources with an explicit coverage mask are stored losslessly when the file stays under
    LOSSLESS_MAX_BYTES: their observed edges border no-data, where 4:2:0 lossy chroma produced red/green fringes."""
    return spec.mask_path is not None


def has_alpha(spec: C.Spec) -> bool:
    """Header-only: does this colour layer carry no-data alpha (own alpha channel or a coverage mask)?"""
    from PIL import Image
    C.ensure_pil()
    if spec.mask_path is not None:
        return True
    with Image.open(spec.color_path()) as im:
        return im.mode in ("LA", "RGBA")


def fingerprint(kind: str, spec: C.Spec, layer: dict, input_sha: str, mask_sha: str | None = None,
                alpha: bool = False) -> str:
    levels = (C.color_levels(layer["width"]) if kind == "color" else
              C.water_levels(C.color_levels(spec.color["width"])) if kind == "water" else C.elev_levels(layer["width"]))
    key = {"alg": C.ALGORITHM, "kind": kind, "input": input_sha, "w": layer["width"], "h": layer["height"],
           "levels": levels, "q": C.WEBP_QUALITY, "m": C.WEBP_METHOD, "nodata": C.NODATA}
    if kind == "water":  # only the new layer carries this key; existing fingerprints are unchanged
        key["encoding"] = C.WATER_ENCODING
    if mask_sha:  # layers without a mask keep their previous fingerprint and are not re-encoded
        key["mask"] = mask_sha
    if alpha:  # only layers with no-data alpha changed encoding (hidden-RGB bleed, exact, lossless policy)
        key["alphaEncoding"] = C.ALPHA_ENCODING
    return C.sha256_bytes(json.dumps(key, sort_keys=True).encode())


def outputs_intact(rec: dict, cache: dict) -> bool:
    for lv in rec.get("levels", []):
        p = C.OUT / lv["file"]
        if not p.is_file() or p.stat().st_size != lv["bytes"] or C.sha256_file(p, cache) != lv["sha256"]:
            return False
    return True


COLOR_LEVEL_FIELDS = ("file", "width", "height", "bytes", "sha256")


def published_opaque(lv: dict) -> bool:
    """Decode the same bytes we hash, without consulting the source or the hash cache."""
    name = lv["file"]
    data = (C.OUT / name).read_bytes()
    if len(data) != lv["bytes"] or C.sha256_bytes(data) != lv["sha256"]:
        raise ValueError(f"{name}: published colour bytes or sha256 differ")
    return decode_opacity(data, lv)


def refresh_opacity(dry_run: bool) -> None:
    """Update only the published metadata. Keep layer records, evidence and original tool versions intact."""
    paths = [C.OUT / name for name in ("manifest.json", "provenance.json", "README.md")]
    before = [p.read_bytes() for p in paths]
    manifest, prov = map(json.loads, before[:2])
    total = opaque = 0
    manifest_changed = prov_changed = False
    for body in manifest["bodies"]:
        records = prov["bodies"][body["id"]]["color"]["levels"]
        for lv, rec in zip(body["color"]["levels"], records, strict=True):
            if any(lv[k] != rec[k] for k in COLOR_LEVEL_FIELDS):
                raise ValueError(f"{lv['file']}: manifest and provenance differ")
            value = published_opaque(lv)
            manifest_changed |= lv.get("opaque") is not value
            prov_changed |= rec.get("opaque") is not value
            lv["opaque"] = rec["opaque"] = value
            total += 1
            opaque += value
    C.log(f"{opaque}/{total} published colour levels are fully opaque")
    if dry_run:
        return
    if any(p.read_bytes() != original for p, original in zip(paths, before)):
        raise RuntimeError("Surface metadata changed during scan, refusing to overwrite")
    if prov_changed:
        C.write_json(paths[1], prov)
    if b"`color.levels[].opaque`" not in before[2]:
        write_readme(manifest, prov["bodies"])
    if manifest_changed:
        C.write_json(paths[0], manifest)


def missing_opacity(state: dict):
    for st in state.values():
        for lv in (st.get("color") or {}).get("levels", []):
            if not isinstance(lv.get("opaque"), bool):
                yield lv


def missing_decoded(state: dict) -> list[tuple[str, dict]]:
    return [(sid, lv) for sid, st in state.items() for lv in (st.get("elevation") or {}).get("levels", [])
            if "decodedSha256" not in lv]


def backfill_decoded(state: dict, cache: dict) -> int:
    """Record decodedSha256 for already-published elevation levels without re-encoding them: the published .i16.gz bytes
    are not touched, only decompressed once to hash the raw little-endian int16 grid (size must be width*height*2)."""
    n = 0
    for sid, lv in missing_decoded(state):
        p = C.OUT / lv["file"]
        if not p.is_file() or p.stat().st_size != lv["bytes"] or C.sha256_file(p, cache) != lv["sha256"]:
            continue  # not intact: left for build to regenerate, never hashed from a damaged file
        raw = C.gunzip(p.read_bytes())
        if len(raw) != lv["width"] * lv["height"] * 2:
            raise ValueError(f"{lv['file']} decompresses to {len(raw)} bytes, expected {lv['width'] * lv['height'] * 2}")
        lv["decodedSha256"] = C.sha256_bytes(raw)
        n += 1
    return n


def check_water_input(spec: C.Spec, cache: dict) -> Path:
    """The water source must be the pinned file: size, SHA-256 and the SHA-1 the Internet Archive records for the NASA URL."""
    import base64
    import hashlib
    wl = spec.extra["water"]
    p = C.water_input(spec)
    if p is None:
        raise FileNotFoundError(f"{wl['file']} not found under {', '.join(wl['search'])}")
    if p.stat().st_size != wl["bytes"] or C.sha256_file(p, cache) != wl["sha256"]:
        raise ValueError(f"{p.name} size or sha256 differs from {C.WATER_SOURCE}")
    if base64.b32encode(hashlib.sha1(p.read_bytes()).digest()).decode() != wl["archive"]["sha1Base32"]:
        raise ValueError(f"{p.name} SHA-1 differs from the archived NASA capture")
    return p


def check_earth_inputs(spec: C.Spec, cache: dict) -> None:
    """Refuse to publish Earth from anything but the pinned source files."""
    for kind in ("color", "elevation"):
        layer = spec.color if kind == "color" else spec.elevation
        p = spec.root / layer["file"]
        if p.stat().st_size != layer["bytes"]:
            raise ValueError(f"earth {kind}: {p.name} is {p.stat().st_size} bytes, pinned {layer['bytes']}")
        if C.sha256_file(p, cache) != layer["sha256"]:
            raise ValueError(f"earth {kind}: {p.name} sha256 differs from the pinned source hash")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma-separated body ids")
    ap.add_argument("--force", action="store_true", help="rebuild even when fingerprints match")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--opacity-only", action="store_true", help="refresh colour opacity from the published pack alone")
    ap.add_argument("--earth-site", help="Worldoforbcraft site checkout (default env ORBCRAFT_EARTH_SITE)")
    args = ap.parse_args()
    if args.opacity_only:
        if args.only or args.force or args.earth_site:
            ap.error("--opacity-only reads the entire published pack and takes no build options")
        refresh_opacity(args.dry_run)
        return 0
    if args.earth_site:
        os.environ["ORBCRAFT_EARTH_SITE"] = args.earth_site
    only = set(args.only.split(",")) if args.only else None

    C.WORK.mkdir(parents=True, exist_ok=True)
    cache = C.load_cache()
    state_path = C.WORK / "state.json"
    try:
        state = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        state = {}
    specs, notes = C.discover(only)
    for n in notes:
        C.log(f"note: {n}")

    todo, plans = [], {}
    for spec in specs:
        st = state.setdefault(spec.id, {})
        if spec.extra.get("earth"):
            try:
                check_earth_inputs(spec, cache)
            except Exception as e:  # noqa: BLE001
                C.log(f"{spec.id}: SKIPPED, {e}")
                continue
        kinds = [("color", spec.color), ("elevation", spec.elevation)]
        if spec.extra.get("water"):
            kinds.append(("water", spec.extra["water"]))
        for kind, layer in kinds:
            if layer is None:
                st.pop(kind, None)
                continue
            if kind == "water":
                try:
                    p = check_water_input(spec, cache)
                except Exception as e:  # noqa: BLE001 - optional layer; previous outputs are kept
                    C.log(f"{spec.id}.water: SKIPPED, {e}")
                    continue
            else:
                p = spec.root / layer["file"]
            if not p.is_file():
                C.log(f"{spec.id}.{kind}: waiting, {p.name} not present yet")
                continue
            if kind == "elevation" and p.stat().st_size != layer["width"] * layer["height"] * 2 and not spec.extra.get("earth"):
                C.log(f"{spec.id}.{kind}: waiting, {p.name} size {p.stat().st_size} != expected (still writing?)")
                continue
            input_sha = C.sha256_file(p, cache)
            mask_sha = None
            if kind == "color" and spec.mask_path is not None:
                mask_sha = C.sha256_file(spec.mask_path, cache)
            fp = fingerprint(kind, spec, layer, input_sha, mask_sha, kind == "color" and has_alpha(spec))
            plans[(spec.id, kind)] = {"fingerprint": fp, "input_sha": input_sha}
            rec = st.get(kind)
            if not args.force and rec and rec.get("fingerprint") == fp and outputs_intact(rec, cache):
                C.log(f"{spec.id}.{kind}: up to date")
                continue
            todo.append((kind, spec))
    C.save_cache(cache)
    if args.dry_run:
        for kind, spec in todo:
            C.log(f"would build {spec.id}.{kind}")
        for sid, lv in missing_decoded(state):
            C.log(f"would record decodedSha256 for {lv['file']} (no re-encode)")
        for lv in missing_opacity(state):
            C.log(f"would record opaque for {lv['file']} (no re-encode)")
        return 0

    failures = 0
    rebuilt: set[str] = set()  # bodies whose colour or elevation was rebuilt now; only they refresh evidence copies
    # the manifest always covers every body that has valid outputs, not only the ones built this run
    by_id = {s.id: s for s in (C.discover()[0] if only else specs)}
    if todo:
        # heaviest first (Earth) so the pool stays busy
        todo.sort(key=lambda t: -(t[1].color["width"] * t[1].color["height"]))
        with ProcessPoolExecutor(max_workers=max(1, args.jobs)) as pool:
            futs = [pool.submit(_task, k, s, plans[(s.id, k)]) for k, s in todo]
            for f in as_completed(futs):
                sid, kind, rec, err, dt = f.result()
                if err:
                    failures += 1
                    C.log(f"{sid}.{kind}: FAILED (kept previous outputs) {err}")
                else:
                    state.setdefault(sid, {})[kind] = rec
                    if kind in ("color", "elevation"):
                        rebuilt.add(sid)
                    ws = "/".join(str(lv["width"]) for lv in rec["levels"])
                    C.log(f"{sid}.{kind}: built {ws} in {dt:.0f}s")
                    C.write_json(state_path, state)  # persist progress per task

    for lv in missing_opacity(state):
        if outputs_intact({"levels": [lv]}, cache):
            lv["opaque"] = published_opaque(lv)
    nb = backfill_decoded(state, cache)
    if nb:
        C.log(f"decodedSha256 recorded for {nb} existing elevation levels (files untouched)")
    C.write_json(state_path, state)
    write_release(by_id, state, cache, rebuilt)
    C.save_cache(cache)
    return 1 if failures else 0


# ---------------------------------------------------------------- manifest / provenance / README


def describe_color(spec: C.Spec, rec: dict) -> str:
    levels = rec["levels"]
    ws = ", ".join(str(lv["width"]) for lv in levels)
    top = levels[-1]
    psnrs = [lv["psnrDb"] for lv in levels if lv.get("psnrDb") is not None]
    inp = rec["input"]
    parts = [spec.color["description"].rstrip()]
    pub = (f" Orbcraft published levels (widths {ws}, each 2:1, sRGB assumed, pixel-is-area with edges on -180/+180 "
           f"east-positive longitude and +90/-90 latitude, north up): ")
    if spec.extra.get("earth"):
        src_line = (f"area-averaged directly from the {inp['width']}x{inp['height']} NASA JPEG whose sha256 is in this entry, "
                    f"never upsampled")
    else:
        src_line = (f"derived from the Orbcraft-normalised {Path(inp['path']).name} ({inp['width']}x{inp['height']}, {inp['format']} "
                    f"{inp['mode']}, sha256 {inp['sha256']}), which is itself the product of the processing described above "
                    f"from the download whose sha256 is in this entry; levels narrower than the normalised image are exact "
                    f"area averages of it, none is upsampled")
    parts.append(pub + src_line + ".")
    jpeg_kept = any(lv["file"].endswith(".jpg") for lv in levels)
    if jpeg_kept:
        parts.append(f" The {top['width']}-wide level is the normalised JPEG kept byte-for-byte; the other levels are lossy WebP "
                     f"(quality {C.WEBP_QUALITY}) of area-averaged decodes of it. Values are therefore not identical to the "
                     f"download: sha256 in this entry identifies the download, each level's own sha256 identifies the published bytes.")
    else:
        lossy = [lv for lv in levels if "lossy" in lv.get("encode", "lossy")]
        lossless = [lv for lv in levels if "lossless" in lv.get("encode", "")]
        lp = [lv["psnrDb"] for lv in lossy if lv.get("psnrDb") is not None]
        if lossless:
            parts.append(f" Levels {', '.join(str(lv['width']) for lv in lossless)} are lossless WebP: every observed pixel "
                         f"decodes to exactly the 8-bit value written (the exact area average rounded to an integer, or the "
                         f"normalised pixel itself at full width).")
        if lossy:
            parts.append(f" Levels {', '.join(str(lv['width']) for lv in lossy)} are lossy WebP (quality {C.WEBP_QUALITY}, "
                         f"method {C.WEBP_METHOD}, 4:2:0 chroma"
                         + (f", PSNR {min(lp):.1f}-{max(lp):.1f} dB against the exact area average" if lp else "")
                         + "), so their pixels differ slightly from the source.")
        parts.append(" The sha256 in this entry identifies the download, each level's own sha256 identifies the published bytes."
                     + (" Greyscale sources are stored as equal-channel RGB." if inp["mode"] in ("L", "LA") else ""))
    hidden = (f" RGB under alpha 0 is not data: it is filled from observed pixels only (a copy of the nearest observed pixel "
              f"within {BLEED_RING} px, a smooth pull-push average beyond; longitude wraps) and kept by WebP exact mode, so that "
              f"chroma subsampling and a renderer's bilinear filter do not pull black into the observed edge. Alpha is strictly "
              f"0 or 255; use it, not colour, to tell observed from missing.")
    if rec["noData"]["kind"] == "coverage-mask":
        m = rec["noData"]["mask"]
        frac = top["transparentFraction"] * 100
        if re.search(r"(?i)no.?data[^.]*left black|left black", spec.color["description"]):
            parts.append(" Where the source text above says no data is left black, that describes the normalised source "
                         "raster; in these published levels those pixels are transparent (alpha 0), not black.")
        nd = spec.root / f"{spec.id}.nodata.json"
        if nd.is_file():
            ev = json.loads(nd.read_text(encoding="utf-8"))
            parts.append(f" The mask was derived only from the download's own no-data declaration: the uncompressed GeoTIFF "
                         f"tag GDAL_NODATA = {ev['gdalNodataTag42113']} ({ev['sourceNoDataFraction'] * 100:.2f}% of its "
                         f"{ev['sourceSize'][0]}x{ev['sourceSize'][1]} pixels; {ev['observedPixelsWithMaxBandAtMost3']} "
                         f"observed pixels are at most 3 in every band and stay observed), recorded in {nd.name} under "
                         f"{spec.id}/evidence/ together with the PDS3 label and the Astropedia record page.")
        parts.append(f" Missing data is kept as transparency: alpha 0 means the observation mask {Path(m['path']).name} (sha256 "
                     f"{m['sha256']}, 8-bit PNG, 255 = observed, 0 = no data, kept unchanged under {spec.id}/evidence/) marks that pixel "
                     f"unobserved ({frac:.2f}% of the {top['width']}-wide level). The mask is the explicit source of this "
                     f"transparency: black pixels were not thresholded into missing data (in the normalised raster {m['maskedPixels']} masked "
                     f"pixels, of which {m['maskedPixelsNotBlack']} are not black, and {m['blackPixelsObserved']} observed pixels are black). "
                     f"A level pixel is transparent only when under half of its footprint was observed, colours are averaged over "
                     f"observed pixels only, and nothing was filled or invented. A renderer should show its fallback layer "
                     f"where alpha is 0." + hidden)
    elif rec["noData"]["kind"] == "alpha":
        frac = top["transparentFraction"] * 100
        parts.append(f" Missing data is kept as transparency: alpha 0 means the source had no data there ({frac:.2f}% of the "
                     f"{top['width']}-wide level); a level pixel is transparent only when under half of its footprint had data, "
                     f"colours are averaged over observed pixels only, and nothing was filled or invented." + hidden)
    else:
        parts.append(" The normalised source carries no per-pixel mask, so these levels have no transparency; any unobserved "
                     "or near-black regions noted above are still present as pixel values, not flagged.")
    parts.append(" Not a true-colour photograph unless the description above says so; observational coverage, resolution and "
                 "illumination limits noted above apply unchanged.")
    return "".join(parts)


def describe_elev(spec: C.Spec, rec: dict) -> str:
    levels = rec["levels"]
    ws = ", ".join(str(lv["width"]) for lv in levels)
    inp = rec["input"]
    parts = [spec.elevation["description"].rstrip()]
    if spec.extra.get("earth"):
        how = (f"area-weighted valid means taken directly from the source DEM ({inp['width']}x{inp['height']}), "
               f"rounded to whole metres (ties to even)")
    else:
        how = (f"derived from the published Orbcraft {inp['width']}x{inp['height']} int16 grid ({Path(inp['path']).name}, sha256 "
               f"{inp['sha256']}) by exact valid-mean area averaging (cells with under 50% valid support become no-data, "
               f"values rounded to whole metres, ties to even); the {inp['width']}-wide level is that grid unchanged")
    parts.append(f" Orbcraft published levels (widths {ws}, 2:1, pixel-is-area, edges on -180/+180 and +90/-90): {how}. "
                 f"Raw little-endian int16 metres, row-major from the north-west cell, wrapped in a bare gzip stream; "
                 f"-32768 means no data (never invented). The sha256 in this entry identifies the original download; each "
                 f"level's sha256 identifies the published .i16.gz bytes and its decodedSha256 identifies the decompressed raw "
                 f"little-endian int16 grid (width*height*2 bytes), so a client whose HTTP stack already gunzipped the response "
                 f"can still verify it. Only measured/DEM-derived values are present; no elevation is synthesised from colour.")
    top = levels[-1]
    if top["noDataFraction"]:
        parts.append(f" No-data share of the {top['width']}-wide level: {top['noDataFraction'] * 100:.2f}%.")
    return "".join(parts)


def describe_water(spec: C.Spec, rec: dict) -> str:
    wl = spec.extra["water"]
    levels = rec["levels"]
    ws = ", ".join(str(lv["width"]) for lv in levels)
    top = levels[-1]
    return "".join([
        wl["description"].rstrip(),
        f" Orbcraft published levels (widths {ws}, each the width of a colour level of this body, 2:1, pixel-is-area, edges on "
        f"-180/+180 east-positive longitude and +90/-90 latitude, cell centres at -180 + (x + 0.5) * 360 / width east and "
        f"90 - (y + 0.5) * 180 / height north): raw unsigned 8-bit, one byte per cell, row-major from the north-west cell "
        f"(west to east, north to south), wrapped in a bare gzip stream. 0 = land, 255 = water, a value between is the exact "
        f"share of the cell's longitude-latitude footprint that the source marks as water, times 255, rounded to the nearest "
        f"integer (ties to even); shares under 1/510 round to 0 and over 509/510 to 255. Computed directly from the "
        f"{rec['input']['width']}x{rec['input']['height']} PNG whose sha256 is in this entry by exact area weights, never "
        f"upsampled; there is no no-data value because the source covers every pixel.",
        " The sha256 in this entry identifies that source PNG; each level's sha256 identifies the published .u8.gz bytes and its "
        "decodedSha256 the decompressed grid (width*height bytes), for a client whose HTTP stack already gunzipped it.",
        " Meaning and limits: water here is a fixed geographic class (ocean, seas, lakes and the rivers the 500 m mask resolves), "
        "for showing open water where the colour layer is shown. It is independent of the colour image and its alpha: it never "
        "marks, fills or overrides missing colour, and where a colour level is transparent the renderer's no-data treatment "
        "wins. Ice shelves (Ross, Ronne-Filchner, Amery, Larsen) are land in this mask; perennial and seasonal sea ice are not "
        "represented, so the Arctic Ocean is water. Lakes and coastlines are those of the source epoch (for example the Aral "
        "Sea and Lake Eyre are drawn as water), not today's.",
        " Known source artefacts, kept unedited: " + wl["knownSourceArtifacts"].split(": ", 1)[-1],
        f" Water covers {top['waterAreaShare'] * 100:.2f}% of the sphere's area at the {top['width']}-wide level "
        f"({rec['input']['waterAreaShare'] * 100:.2f}% in the source, area-weighted by cos(latitude)).",
        " Source documentation and the archived NEO directory listing are preserved under earth/evidence/."])


EVIDENCE_MAX = 5 * 1000 * 1000


def collect_evidence(spec: C.Spec) -> list[tuple[Path, str, str]]:
    """(source path, name under <id>/evidence, role) for the supporting files that sit beside a body's json."""
    found: list[tuple[Path, str, str]] = []
    own = {spec.color["file"], (spec.elevation or {}).get("file")}
    if spec.extra.get("earth"):
        ev = spec.extra.get("evidence", {})
        found.append((spec.json_path, "earth.source.json", "source-record"))
        for rel in ev.get("docs", []):
            found.append((spec.root / rel, "site-" + Path(rel).name, "site-documentation"))
        if ev.get("geotiffHead"):
            found.append((spec.root / ev["geotiffHead"], Path(ev["geotiffHead"]).name, "geotiff-header-of-nasa-product"))
        found = [f for f in found if f[0].is_file()]
        if wl := spec.extra.get("water"):
            found.append((spec.extra["water_json"], C.WATER_SOURCE, "water-source-record"))
            for e in wl["evidence"]:
                # a fresh checkout may only have the published copy; either way it must be the pinned file
                src = C.find_in(wl["evidenceSearch"], e["file"]) or C.OUT / spec.id / "evidence" / e["file"]
                if not src.is_file() or src.stat().st_size != e["bytes"] or C.sha256_file(src) != e["sha256"]:
                    raise ValueError(f"water evidence {e['file']} missing or not the pinned file")
                found.append((src, e["file"], "water-" + e["role"]))
        return found
    found.append((spec.json_path, spec.json_path.name, "normalised-record"))
    for sub, pattern in (("", f"{spec.id}.*"), ("qa", f"{spec.id}.*"), ("check", f"{spec.id}.*"), ("labels", f"{spec.id}_*"),
                         ("pages", f"{spec.id}_*")):
        d = spec.root / sub if sub else spec.root
        if d.is_dir():
            for p in sorted(d.glob(pattern)):
                if p.is_file() and p.name not in own and p != spec.json_path:
                    role = ("coverage-mask" if spec.mask_path is not None and p == spec.mask_path else
                            "nodata-declaration" if p.name == f"{spec.id}.nodata.json" else
                            "source-record-page" if sub == "pages" else "supporting-" + (sub or "sidecar"))
                    found.append((p, p.name, role))
    for logname in ("normalize-log.json", "fetch.log"):
        p = spec.root / logname
        if p.is_file():
            found.append((p, "group-" + logname, "processing-log"))
    return found


def sync_evidence(spec: C.Spec, refresh: bool = True) -> list[dict]:
    """Copy supporting files beside the published layers. A published copy is a snapshot of what the layers were built from:
    without `refresh` (this body's colour/elevation was not rebuilt in this run) a copy whose source has since changed is kept.
    Water evidence always follows its source record, because the water entry's text is regenerated from it on every run."""
    dest = C.OUT / spec.id / "evidence"
    keep, recs = set(), []
    for src, name, role in collect_evidence(spec):
        if src.stat().st_size > EVIDENCE_MAX:
            C.log(f"{spec.id}: evidence {src.name} larger than 5 MB, not copied")
            continue
        data = src.read_bytes()
        target = dest / name
        if target.is_file() and not refresh and not role.startswith("water-") and target.read_bytes() != data:
            C.log(f"{spec.id}: evidence {name} changed at {C.rel_for_record(src)} since publication; kept the published copy")
            data = target.read_bytes()
        if not target.is_file() or target.read_bytes() != data:
            C.write_atomic(target, data)
        keep.add(name)
        recs.append({"file": f"{spec.id}/evidence/{name}", "bytes": len(data), "sha256": C.sha256_bytes(data),
                     "role": role, "from": C.rel_for_record(src)})
    if dest.is_dir():
        for p in dest.iterdir():
            if p.is_file() and p.name not in keep:
                p.unlink()
    return recs


def write_release(by_id: dict, state: dict, cache: dict, rebuilt: set[str] | None = None) -> None:
    bodies, prov = [], {}
    for spec in sorted(by_id.values(), key=lambda s: s.naif):
        st = state.get(spec.id, {})
        crec, erec = st.get("color"), st.get("elevation")
        if not crec or not outputs_intact(crec, cache):
            if st:
                C.log(f"{spec.id}: not in manifest (color layer missing or incomplete)")
            continue
        color = {"sourceUrl": spec.color["sourceUrl"], "credit": spec.color["credit"], "licenseUrl": spec.color["licenseUrl"],
                 "description": describe_color(spec, crec), "downloadUrl": spec.color["downloadUrl"],
                 "sha256": spec.color["sha256"],
                 "levels": [{k: lv[k] for k in (*COLOR_LEVEL_FIELDS, "opaque")} for lv in crec["levels"]]}
        body = {"id": spec.id, "naif": spec.naif, "name": spec.name, "color": color}
        entry = {"spec": C.rel_for_record(spec.json_path), "color": crec,
                 "evidence": sync_evidence(spec, rebuilt is None or spec.id in rebuilt)}
        if entry["evidence"]:
            color["description"] += (f" Supporting evidence (normalised record, coverage maps, notes, QA and logs where they exist) "
                                     f"is preserved unchanged under {spec.id}/evidence/ and listed in provenance.json.")
        if spec.elevation and erec and outputs_intact(erec, cache):
            body["elevation"] = {"sourceUrl": spec.elevation["sourceUrl"], "credit": spec.elevation["credit"],
                                 "licenseUrl": spec.elevation["licenseUrl"], "description": describe_elev(spec, erec),
                                 "downloadUrl": spec.elevation["downloadUrl"], "sha256": spec.elevation["sha256"],
                                 "levels": [{k: lv[k] for k in ("file", "width", "height", "bytes", "sha256", "decodedSha256")}
                                            for lv in erec["levels"]],
                                 "datum": spec.elevation["datum"]}
            entry["elevation"] = erec
        elif spec.elevation:
            C.log(f"{spec.id}: elevation not in manifest yet")
        if clouds := spec.extra.get("clouds"):
            level = {k: clouds[k] for k in ("bytes", "sha256", "width", "height")}
            level["file"] = f"{spec.id}/clouds-{level['width']}.jpg"
            target, src = C.OUT / level["file"], spec.root / clouds["file"]
            # Keep the licensed source bytes intact. A second checkout may
            # already have the verified copy but no local download cache.
            blob = (src if src.is_file() else target).read_bytes()
            if len(blob) != clouds["bytes"] or C.sha256_bytes(blob) != clouds["sha256"]:
                raise ValueError("Cloud composite does not match the locked source")
            if not target.exists() or target.read_bytes() != blob:
                C.write_atomic(target, blob)
            layer = {k: clouds[k] for k in ("sourceUrl", "credit", "licenseUrl", "description", "downloadUrl", "sha256")}
            body["clouds"] = {**layer, "levels": [level]}
            entry["clouds"] = {"method": "source-byte-copy", "levels": [level]}
        wl, wrec = spec.extra.get("water"), st.get("water")
        if wl and wrec and outputs_intact(wrec, cache):
            want = C.water_levels([lv["width"] for lv in crec["levels"]])
            if [lv["width"] for lv in wrec["levels"]] != want:
                C.log(f"{spec.id}: water levels do not match the colour widths {want}; water not in manifest")
            else:
                body["water"] = {"sourceUrl": wl["sourceUrl"], "credit": wl["credit"], "licenseUrl": wl["licenseUrl"],
                                 "description": describe_water(spec, wrec), "downloadUrl": wl["downloadUrl"],
                                 "sha256": wl["sha256"],
                                 "levels": [{k: lv[k] for k in ("file", "width", "height", "bytes", "sha256", "decodedSha256")}
                                            for lv in wrec["levels"]]}
                entry["water"] = wrec
        elif wl:
            C.log(f"{spec.id}: water not in manifest yet")
        bodies.append(body)
        prov[spec.id] = entry
    manifest = {"version": 1, "bodies": bodies}
    C.write_json(C.OUT / "manifest.json", manifest)
    import PIL
    from PIL import features
    C.write_json(C.OUT / "provenance.json", {
        "version": 1,
        "generator": {"tool": "tools/solar/surfaces/build.py", "toolVersion": C.TOOL_VERSION, "algorithm": C.ALGORITHM,
                      "pillow": PIL.__version__, "libwebp": features.version("webp"), "numpy": np.__version__,
                      "color": {"format": "WebP lossy; masked colour sources lossless when <= LOSSLESS_MAX_BYTES",
                                "quality": C.WEBP_QUALITY, "method": C.WEBP_METHOD,
                                "alphaQuality": 100, "levelSteps": C.COLOR_STEPS,
                                "alphaEncoding": C.ALPHA_ENCODING, "losslessMaxBytes": C.LOSSLESS_MAX_BYTES,
                                "hiddenRgb": (f"RGB under alpha 0 = nearest observed pixel within {BLEED_RING} px (x wraps), "
                                              "pull-push average beyond; WebP exact keeps it; not data"),
                                "resample": "exact separable area average of sRGB-encoded values (no gamma conversion); "
                                            "invalid pixels excluded and output valid when footprint coverage >= 0.5",
                                "masks": "<id>.coverage.png beside the source json is an explicit observation mask (255 observed, "
                                         "0 no data) written as WebP alpha; black pixels are never inferred as missing. Mercury and "
                                         "Venus masks come from the source GeoTIFF GDAL_NODATA tag (<id>.nodata.json)"},
                      "elevation": {"format": "bare gzip of little-endian int16, metres", "nodata": C.NODATA,
                                    "levelSteps": C.ELEV_STEPS, "decodedSha256": "SHA-256 of the decompressed raw int16 bytes",
                                    "resample": "exact valid-mean area average, valid when coverage >= 0.5, round half to even"},
                      **({"water": {"format": "bare gzip of uint8, row-major from the north-west cell", "encoding": C.WATER_ENCODING,
                                    "values": "0 land, 255 water, between = rounded 255 * area share of water",
                                    "levelSteps": C.WATER_STEPS, "decodedSha256": "SHA-256 of the decompressed raw uint8 bytes",
                                    "resample": "exact separable area average of the source's 1/16 water shares, round half to even"}}
                         if any("water" in b for b in bodies) else {})},
        "bodies": prov})
    write_readme(manifest, prov)
    C.log(f"manifest: {len(bodies)} bodies -> {C.OUT / 'manifest.json'}")


def write_readme(manifest: dict, prov: dict) -> None:
    lines = [
        "# Solar surfaces pack", "",
        "Generated by `tools/solar/surfaces/build.py`; do not edit. `manifest.json` is the interface "
        "(`{version:1, bodies:[{id, naif, name, color{...levels}, clouds?{...levels}, water?{...levels}, elevation?{...levels, datum}}]}`), "
        "`provenance.json` records inputs, processing and per-file quality, `<id>/<width>.webp|jpg` is colour and `<id>/<width>.i16.gz` "
        "elevation.", "",
        "- Grids are 2:1 equirectangular, pixel-is-area, edges on -180/+180 east-positive longitude and +90/-90 north-positive "
        "latitude, north up, row 0 north. Elevation: little-endian int16 metres, bare gzip, -32768 = no data.",
        "- `color.sha256` / `elevation.sha256` identify the original download; each level's `sha256` identifies the published file. "
        "Colour levels are lossy WebP q90 or a kept normalised JPEG, except masked colour maps (giant planets, Mercury), which are "
        "lossless WebP; none is bit-identical to the download. Each level's `encode` is in `provenance.json`.",
        "- `color.levels[].opaque` is true only when every decoded pixel at that resolution has alpha 255. "
        "RGB and greyscale files have implicit alpha 255. Coarser levels can be opaque even when finer levels have gaps. "
        "This flag describes the published pixels and makes no claim about original observation coverage.",
        "- Earth's optional clouds layer preserves the 2048 × 1024 NASA Blue Marble 2002 cloud composite as supplied. "
        "These 2001 observations are an illustration of cloud brightness. Display height, shadows and opacity are renderer choices.",
        "- Elevation levels also carry `decodedSha256`, the SHA-256 of the decompressed raw int16 bytes (width*height*2), so a response "
        "that HTTP already gunzipped can still be verified; `sha256` covers the stored `.i16.gz` bytes.",
        "- Transparent colour pixels (alpha 0, strictly binary) are source pixels with no data; nothing is filled. Giant-planet maps use "
        "their explicit `<id>.coverage.png` observation masks; Mercury and Venus masks come from the source GeoTIFF's GDAL_NODATA tag "
        "(`<id>.nodata.json`). All are kept under `<id>/evidence/`. Black was never thresholded. RGB under alpha 0 is bled from "
        "observed neighbours only so filtering does not darken the edge; it is not data. Most colour maps are image mosaics, "
        "false/enhanced colour or radar, not true-colour photographs: read each `description`.",
        "- Elevation datums differ by body; read each `datum`. Earth uses the EGM2008 geoid, not a sphere.",
        *(["- Earth's optional `water` layer is static water coverage from the NASA Blue Marble Next Generation watermask: "
            "`earth/water-<width>.u8.gz`, one level per colour width, bare-gzip raw uint8 row-major from the north-west cell, "
            "0 = land, 255 = water, values between = area share of water. Each level has `sha256` (stored bytes) and "
            "`decodedSha256` (width*height bytes). It is a fixed land/water class, not sea ice, tides, sea level or depth; it is "
            "independent of colour alpha and never fills or overrides missing colour. Ice shelves are land. Known source "
            "artefacts are kept: false land on the antimeridian's east edge (Ross Sea, Arctic) and partial water along 89S "
            "and the South Pole row; read its `description`."]
          if any("water" in b for b in manifest["bodies"]) else []), "",
        "| id | NAIF | colour widths | transparent (top) | elevation widths | elevation no-data (top) |",
        "| --- | ---: | --- | ---: | --- | ---: |"]
    for b in manifest["bodies"]:
        c = prov[b["id"]]["color"]["levels"]
        e = prov[b["id"]].get("elevation", {}).get("levels")
        lines.append(f"| {b['id']} | {b['naif']} | {'/'.join(str(l['width']) for l in c)} | {c[-1]['transparentFraction'] * 100:.2f}% | "
                     f"{'/'.join(str(l['width']) for l in e) if e else '-'} | "
                     f"{(e[-1]['noDataFraction'] * 100):.2f}% |" if e else
                     f"| {b['id']} | {b['naif']} | {'/'.join(str(l['width']) for l in c)} | {c[-1]['transparentFraction'] * 100:.2f}% | - | - |")
    lines += ["", "Verify with `tools/solar/surfaces/verify.py`; rebuild incrementally by re-running `build.py`.", ""]
    C.write_atomic(C.OUT / "README.md", "\n".join(lines).encode("utf-8"))


if __name__ == "__main__":
    sys.exit(main())
