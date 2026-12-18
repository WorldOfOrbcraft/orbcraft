"""Pack unaltered SLW140 classes into per-region histories. Python 3.11+, numpy, Pillow."""
import argparse
import gzip
import hashlib
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUTPUT = ROOT / 'public/packs/paleo/shelves'
CACHE = ROOT / '.local/paleo/shelves/SLW_mosaic.zip'
ARCHIVE_SHA = 'ba39673960f00f83cb882b700aa53b6a55b22675517736fbf79026cb488b69b4'
URL = 'https://ndownloader.figshare.com/files/35772398'
DOI = 'https://doi.org/10.21942/uva.20029220.v1'
YEARS = list(range(26000, -1, -500))
PPD, WIDTH = 30, 10797


def digest(data):
    return hashlib.sha256(data).hexdigest()


def regions():
    items = json.loads((HERE / 'regions.json').read_bytes())
    assert len(set(i['id'] for i in items)) == len(items)
    for r in items:
        w, s, e, n = r['bounds']
        r['width'], r['height'] = (e - w) * PPD, (n - s) * PPD
        assert -180 <= w < e and 0 < e - w < 60 and -90 <= s < n <= 90
        assert 0 < r['width'] * r['height'] <= 2_000_000
    return items


def raw_frames(path):
    if path == CACHE and not path.is_file():
        path.parent.mkdir(exist_ok=True, parents=True)
        with urllib.request.urlopen(URL, timeout=120) as source:
            data = source.read(96911486)
        if digest(data) != ARCHIVE_SHA:
            raise ValueError('SLW140 download differs from the archived v1 product')
        path.write_bytes(data)
    if digest(path.read_bytes()) != ARCHIVE_SHA:
        raise ValueError('Expected the SLW140 2021 v1 mosaic zip')
    with zipfile.ZipFile(path) as source:
        for age in YEARS:
            member = f'SLW{age // 100:03}.tif'
            raw = source.read(member)
            with Image.open(io.BytesIO(raw)) as image:
                assert image.size == (WIDTH, 5400) and image.mode == 'F'
                assert image.tag_v2[33922] == (0, 0, 0, -180, 90, 0)
                assert image.tag_v2[33550] == (1 / PPD, 1 / PPD, 0)
                deep = np.float32(image.tag_v2[42113])
                assert deep < -1e38
                grid = np.asarray(image)
                yield grid, deep, dict(yearsBP=age, member=member, sha256=digest(raw))


def sample(grid, deep, region):
    w, s, e, n = region['bounds']
    columns = np.arange((w + 180) * PPD, (e + 180) * PPD) % (360 * PPD)
    values = grid[(90 - n) * PPD:(90 - s) * PPD, np.minimum(columns, WIDTH - 1)]
    assert ((values == 0) | (values == 1) | (values == deep)).all()
    # The publisher uses TIFF nodata for the deep ocean. The final three
    # missing columns before +180 are outside coverage, a separate code.
    codes = np.where(values == deep, 2, values).astype('u1')
    codes[:, columns >= WIDTH] = 3
    return codes


def write_series(r, packed):
    # Group cells with identical histories, including reversals. Nothing is
    # inferred from the first or last transition.
    patterns, inverse = np.unique(packed.view('V14').ravel(), return_inverse=True)
    count = len(patterns)
    if count > 65536:
        raise ValueError(f"{r['id']} exceeds the 16-bit pattern index")
    rows = patterns.view('u1').reshape(count, 14)
    dictionary = np.array([(rows[:, i // 4] >> ((i % 4) * 2)) & 3 for i in range(len(YEARS))])
    plain = inverse.astype('<u2').tobytes() + dictionary.tobytes()
    data = gzip.compress(plain, 9, mtime=0)
    filename = r['id'] + '.bin.gz'
    (OUTPUT / filename).write_bytes(data)
    return dict(r, file=filename, patterns=count, bytes=len(data), sha256=digest(data), decodedSha256=digest(plain))


def build(path):
    items = regions()
    planes = [np.zeros((r['height'], r['width'], 14), 'u1') for r in items]
    provenance = []
    for frame, (grid, deep, source) in enumerate(raw_frames(path)):
        provenance.append(source)
        for packed, r in zip(planes, items):
            packed[:, :, frame // 4] |= sample(grid, deep, r) << ((frame % 4) * 2)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    files = [write_series(r, planes[i]) for i, r in enumerate(items)]
    manifest = dict(version=1, yearsBP=YEARS, arcSeconds=120, regions=files,
                    sourceUrl=DOI, credit='De Groeve et al. (2022) · SLW140 2021 · University of Amsterdam',
                    license='CC BY 4.0', licenseUrl='https://creativecommons.org/licenses/by/4.0/',
                    articleUrl='https://doi.org/10.1111/geb.13573', sourceZip=URL, sourceSha256=ARCHIVE_SHA,
                    classes=['land', 'shelf sea (0–140 m)', 'deeper than 140 m', 'outside the source grid'],
                    sources=provenance)
    (OUTPUT / 'manifest.json').write_bytes((json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode())
    print(f"{len(files)} areas, {len(YEARS)} instants, {sum(r['bytes'] for r in files):,} bytes")


def verify(path=None):
    manifest = json.loads((OUTPUT / 'manifest.json').read_bytes())
    assert manifest['version'] == 1 and manifest['sourceSha256'] == ARCHIVE_SHA
    assert manifest['yearsBP'] == YEARS and len(manifest['sources']) == len(YEARS)
    assert manifest['sourceUrl'] == DOI and manifest['license'] == 'CC BY 4.0'
    checked = 0
    layers = []
    for r, entry in zip(regions(), manifest['regions'], strict=True):
        assert all(entry[k] == v for k, v in r.items())
        blob = (OUTPUT / entry['file']).read_bytes()
        assert len(blob) == entry['bytes'] and digest(blob) == entry['sha256']
        raw = gzip.decompress(blob)
        keys = entry['patterns']
        w, h = r['width'], r['height']
        assert len(raw) == w*h*2 + keys*len(YEARS) and digest(raw) == entry['decodedSha256']
        indices = np.frombuffer(raw, dtype='<u2', count=w*h).reshape(h, w)
        histories = np.frombuffer(raw, dtype='u1', offset=2*w*h).reshape(len(YEARS), keys)
        assert indices.max() < keys and histories.max() < 4
        west, south, east, north = r['bounds']
        xx = (west + (np.arange(w) + .5) / PPD + 180) % 360
        yy = (90 - north) + (np.arange(h) + .5) / PPD
        x, y = np.floor(xx * PPD).astype(int), np.floor(yy * PPD).astype(int)
        assert np.array_equal(np.all(histories == 3, axis=0)[indices], np.broadcast_to(x >= WIDTH, (h, w)))
        assert np.any(histories[0] != histories[-1])
        layers.append((indices, histories, x, y))
        checked += w*h*len(YEARS)
    if path:
        # Verify the inverse mapping from cell centres, using only original values.
        for i, (grid, deep, source) in enumerate(raw_frames(path)):
            assert manifest['sources'][i] == source
            for indices, histories, x, y in layers:
                valid = x < WIDTH
                plane = histories[i][indices]
                assert np.all(plane[:, ~valid] == 3) and np.all(plane[:, valid] != 3)
                decoded = np.array([0., 1., deep], dtype='f4')[plane[:, valid]]
                assert np.array_equal(grid[np.ix_(y, x[valid])], decoded)
    print(f"{checked:,} cell times across {len(layers)} regions verified, source comparison: {bool(path)}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['build', 'verify'])
    parser.add_argument('--zip', type=Path, help='Pinned local mosaic archive (read only)')
    parser.add_argument('--sources', action='store_true', help='Compare all published values with source cells')
    args = parser.parse_args()
    if not __debug__:
        sys.exit('Run with assertions enabled')
    if args.action == 'build':
        build(args.zip or CACHE)
    verify((args.zip or CACHE) if args.sources else None)
