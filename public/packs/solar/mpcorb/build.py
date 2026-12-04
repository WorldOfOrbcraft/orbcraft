import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import tarfile
import zlib

ROOT = Path(__file__).resolve().parent
VERSION = 'mpcorb-26bbcb75e45b7cbb-full'
SHA = 'bcf692808b7b9ba8ab8c556efff7d4f0ec1b4034b2d45fb027070059dca955f2'
ASSET = f'https://github.com/WorldOfOrbcraft/solar/releases/download/dataset-{VERSION}/asteroid-dataset.tar.gz'
PROVISIONAL = re.compile(r'(?:[0-9]{4}(?:[A-Z]{2}[0-9]*|(?:P-L|T-[123]))|A/[0-9]{4}[A-Z]{1,2}[0-9]+)', re.ASCII)
PREFIX = f'releases/{VERSION}/'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def identity(value):
    normalized = ''.join(value.upper().split())
    if re.fullmatch(r'[0-9]+', normalized):
        return 'number:' + str(int(normalized))
    if PROVISIONAL.fullmatch(normalized):
        return 'provisional:' + normalized
    return None


def write_json(name, value):
    (ROOT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf8')


def tally(mpc, jpl, kind):
    left = {k for k in mpc if k.startswith(kind + ':')}
    right = {k for k in jpl if k.startswith(kind + ':')}
    overlap = left & right
    return {
        'mpcKeys': len(left), 'jplKeys': len(right), 'intersectionKeys': len(overlap),
        'mpcOnlyKeys': len(left - right), 'jplOnlyKeys': len(right - left),
        'oneToOneKeys': sum(mpc[k] == jpl[k] == 1 for k in overlap),
        'ambiguousKeys': {k: [mpc[k], jpl[k]] for k in sorted(left | right)
                          if mpc[k] > 1 or jpl[k] > 1},
    }


def main(archive, inventory):
    if digest(archive) != SHA:
        raise ValueError('Archive SHA-256 differs from Solar pin')
    for name in ('meta', 'binary', 'index'):
        (ROOT / name).mkdir(exist_ok=True)
    counts = Counter()
    missing = Counter()
    unclassified = []
    mpc = Counter()
    indices = [gzip.GzipFile(ROOT / 'index' / f'{i:02x}.gz', 'wb', compresslevel=3, mtime=0)
               for i in range(256)]
    try:
        with tarfile.open(archive, 'r|gz') as dataset:
            for member in dataset:
                name = member.name.removeprefix(PREFIX)
                if not member.isfile() or not (name in ('manifest.json', 'provenance.json') or
                        re.fullmatch(r'(meta/chunk-[0-9]+\.json|binary/chunk-[0-9]+\.bin)', name)):
                    continue
                source = dataset.extractfile(member)
                with (ROOT / name).open('wb') as dest:
                    shutil.copyfileobj(source, dest)
                if not name.startswith('meta/'):
                    continue
                rows = json.loads((ROOT / name).read_bytes())
                chunk = Path(name).stem
                if (ROOT / 'binary' / (chunk + '.bin')).stat().st_size != len(rows) * 64:
                    raise ValueError(f'Invalid binary length for {chunk}')
                counts['mpc'] += len(rows)
                for i, row in enumerate(rows):
                    if row['rowIndex'] != i or row['chunkId'] != chunk:
                        raise ValueError(f'Invalid locator for {chunk}:{i}')
                    key = identity(str(row['permanentNumber'])) if row.get('permanentNumber') else identity(row['label'])
                    if key:
                        mpc[key] += 1
                    else:
                        missing['mpc'] += 1
                        unclassified.append({'source': 'mpc', 'id': row['id'], 'designation': row['label']})
                    for alias in filter(None, (key, 'packed:' + row['packedDesignation'])):
                        line = f'{alias}\t{chunk}\t{i}\n'.encode('ascii')
                        indices[zlib.crc32(alias.encode('ascii')) % 256].write(line)
    finally:
        for index in indices:
            index.close()
    manifest = json.loads((ROOT / 'manifest.json').read_bytes())
    if manifest['version'] != VERSION or counts['mpc'] != manifest['totalCount'] or counts['mpc'] != 1561171:
        raise ValueError('Unexpected MPCORB count or version')

    jpl = Counter()
    snapshot = json.loads((inventory / 'manifest.json').read_bytes())
    for shard in snapshot['shards']:
        path = inventory / shard['file']
        if digest(path) != shard['sha256']:
            raise ValueError(f'JPL shard checksum mismatch: {path.name}')
        shard_rows = 0
        with gzip.open(path, 'rb') as stream:
            for line in stream:
                shard_rows += 1
                record = json.loads(line)
                source = record['source']
                counts[source] += 1
                if source in ('numbered', 'unnumbered'):
                    key = identity(record['designation'])
                    expected = 'number:' if source == 'numbered' else 'provisional:'
                    if key and key.startswith(expected):
                        jpl[key] += 1
                    else:
                        missing[source] += 1
                        unclassified.append({'source': source, 'id': record['id'],
                                             'designation': record['designation']})
        if shard_rows != shard['count']:
            raise ValueError(f'JPL shard row mismatch: {path.name}')
    if sum(v for k, v in counts.items() if k != 'mpc') != snapshot['totalRecords']:
        raise ValueError('JPL total row mismatch')

    write_json('comparison.json', {
        'mpc': {'version': VERSION, 'asset': ASSET, 'assetSha256': SHA},
        'jpl': {'manifestSha256': digest(inventory / 'manifest.json'),
                'elementTableUpdated': snapshot['elementTableUpdated'],
                'snapshot': snapshot['snapshot']},
        'sourceRows': dict(counts), 'rowsWithoutSupportedKey': dict(missing),
        'unclassifiedRows': unclassified,
        'number': tally(mpc, jpl, 'number'),
        'provisional': tally(mpc, jpl, 'provisional'),
    })


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('archive', type=Path)
    parser.add_argument('inventory', type=Path)
    args = parser.parse_args()
    main(args.archive, args.inventory)
