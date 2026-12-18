"""Independent CSPICE check of public/packs/solar/states/catalog.json.

Usage (from the Orbcraft root):
  rtk uv run --with spiceypy python -I tools/solar/states/verify.py [SOLAR_ROOT]

For each record the declared kernel pool is furnished in its listed order
(later files take precedence, as in CSPICE and Solar's pool scan) and
spkgeo(naif, et, 'J2000', 0) is compared with the catalog. Kernel bytes are
re-hashed and matched against Solar's manifest. Nothing in Solar is written.
"""
import hashlib
import json
import math
import os
import re
import sys

import spiceypy as sp

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
SOLAR = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.environ.get('SOLAR_ROOT', 'D:/repo/solar-clean'))
CATALOG = os.path.join(ROOT, 'public', 'packs', 'solar', 'states', 'catalog.json')
INTERNAL = os.path.join(ROOT, '.local', 'solar-source', 'states', 'build-internal.json')
OUT = os.path.join(ROOT, 'public', 'packs', 'solar', 'states', 'verification.json')
LOG = os.path.join(ROOT, '.local', 'solar-source', 'states', 'cspice-states.json')

# Position agreement limit: 1 mm, or 1e-15 of the distance for far bodies
# (float64 sums of independently rounded links). Velocity: 1e-9 km/s.
POS_ABS_KM, POS_REL, VEL_KMS = 1e-6, 1e-15, 1e-9

with open(CATALOG, encoding='utf-8') as f:
    cat = json.load(f)
with open(os.path.join(SOLAR, 'src', 'data', 'ephemeris-manifest-full.json'), encoding='utf-8') as f:
    manifest = json.load(f)
files = {x['id']: x for x in manifest['files']}
failures = []

def fail(msg):
    failures.append(msg)

def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()

# Provenance: Solar manifest and pack bytes as recorded.
for key in ('manifest', 'pack'):
    rec = cat['provenance'][key]
    if sha256(os.path.join(SOLAR, rec['path'])) != rec['sha256']:
        fail(f'{key} SHA-256 differs from catalog provenance')

# Contract.
if cat['timeScale'] != 'TDB' or cat['frame'] != 'J2000' or cat['center'] != 0:
    fail('catalog contract is not TDB/J2000/SSB')
et = (cat['epochJd'] - 2451545.0) * 86400.0
if et != cat['epochEt']:
    fail('epochEt does not equal (epochJd - 2451545.0) * 86400')

# Every kernel in any pool: bytes and manifest identity.
needed = sorted({k for ids in cat['pools'].values() for k in ids})
paths = {}
for kid in needed:
    mf = files.get(kid)
    if not mf:
        fail(f'pool kernel {kid} is not in the Solar manifest')
        continue
    path = os.path.join(SOLAR, 'public', 'data', 'ephemerides', mf['path'])
    if os.path.getsize(path) != mf['bytes'] or sha256(path) != mf['sha256']:
        fail(f'kernel {kid} bytes differ from manifest')
    paths[kid] = path
for kid, k in cat['kernels'].items():
    mf = files.get(kid)
    if not mf or k['sha256'] != mf['sha256'] or k['bytes'] != mf['bytes'] or k['source'] != mf['source']:
        fail(f'catalog kernel entry {kid} differs from manifest')

# Independent NAIF small-body system evidence, gathered without the builder:
#  - every segment (target, centre) of every manifest kernel, read from the DAF summaries;
#  - gm_de440.tpc from the Solar checkout (BODY<id>_GM keys);
#  - CSPICE's built-in body names (N0067 knows 20065803 DIDYMOS BARYCENTER, 920065803 DIDYMOS,
#    20000617 PATROCLUS BARYCENTER, 920000617 PATROCLUS).
# NAIF rule: 9XXXXXXXX is the primary, the 8-digit XXXXXXXX its system barycentre.
links = set()
targets = set()
for mf in manifest['files']:
    path = os.path.join(SOLAR, 'public', 'data', 'ephemerides', mf['path'])
    handle = sp.dafopr(path)
    sp.dafbfs(handle)
    while sp.daffna():
        _, ic = sp.dafus(sp.dafgs(2), 2, 6)
        links.add((int(ic[0]), int(ic[1])))
        targets.add(int(ic[0]))
    sp.dafcls(handle)
with open(os.path.join(SOLAR, 'src', 'data', 'gm_de440.tpc'), encoding='utf-8') as f:
    gm_keys = {int(k) for k in re.findall(r'BODY(\d+)_GM\s*=', f.read())}

def cspice_name(n):
    try:
        return sp.bodc2n(n)
    except Exception:
        return None

def is_system_barycentre(n):
    if 1 <= n <= 9:
        return True
    if not 20_000_001 <= n < 100_000_000:
        return False
    primary = 900_000_000 + n
    name = cspice_name(n) or ''
    return (primary, n) in links or primary in gm_keys or name.endswith('BARYCENTER')

ids = set()
by_pool = {}
for r in cat['records']:
    if r['id'] in ids:
        fail(f'duplicate record id {r["id"]}')
    ids.add(r['id'])
    kind = r.get('target')
    if kind == 'body':
        if is_system_barycentre(r['naif']):
            fail(f'{r["id"]}: body record NAIF {r["naif"]} is a system barycentre')
        if 900_000_000 <= r['naif'] < 1_000_000_000 and r.get('systemNaif') != r['naif'] - 900_000_000:
            fail(f'{r["id"]}: primary {r["naif"]} lacks systemNaif {r["naif"] - 900_000_000}')
    elif kind == 'system-barycentre':
        if not is_system_barycentre(r['naif']) or r.get('systemNaif') != r['naif'] or r.get('bodyNaif') != 900_000_000 + r['naif']:
            fail(f'{r["id"]}: system-barycentre record identity is inconsistent')
        if r.get('bodyNaif') in targets:
            fail(f'{r["id"]}: a manifest kernel has the body {r.get("bodyNaif")}, so the barycentre must not stand in')
    else:
        fail(f'{r["id"]}: unknown target kind {kind!r}')
    chain = r['source']['chain']
    if chain[0]['target'] != r['naif'] or chain[-1]['center'] != 0:
        fail(f'{r["id"]}: chain does not run from the body to the SSB')
    for a, b in zip(chain, chain[1:]):
        if a['center'] != b['target']:
            fail(f'{r["id"]}: chain link centres do not connect')
    pool = cat['pools'][r['source']['pool']]
    for link in chain:
        if link['kernel'] not in pool or link['kernel'] not in cat['kernels']:
            fail(f'{r["id"]}: chain kernel {link["kernel"]} outside declared pool')
        if not (link['segmentEt'][0] <= et <= link['segmentEt'][1]):
            fail(f'{r["id"]}: chain segment does not cover the epoch')
    by_pool.setdefault(r['source']['pool'], []).append(r)

systems_checked = []
system_naifs = {s['system'] for s in cat['systems']}
for r in cat['records']:
    n = r['naif']
    if 20_000_001 <= n < 100_000_000 and is_system_barycentre(n) and r.get('target') != 'system-barycentre':
        fail(f'{r["id"]}: NAIF {n} is a system barycentre but not marked so')

results = []
worst_pos = worst_rel = worst_vel = 0.0
for key, recs in by_pool.items():
    sp.kclear()
    for kid in cat['pools'][key]:
        sp.furnsh(paths[kid])
    for r in recs:
        try:
            state, _ = sp.spkgeo(r['naif'], et, 'J2000', 0)
        except Exception as error:  # SPICE(SPKINSUFFDATA) and similar
            fail(f'{r["id"]}: CSPICE could not evaluate: {str(error).splitlines()[0]}')
            continue
        dp = math.dist(state[:3], r['positionKm'])
        dv = math.dist(state[3:], r['velocityKmS'])
        rn = math.hypot(*r['positionKm'])
        worst_pos = max(worst_pos, dp)
        worst_rel = max(worst_rel, dp / rn if rn else dp)
        worst_vel = max(worst_vel, dv)
        if dp > POS_ABS_KM + POS_REL * rn or dv > VEL_KMS:
            fail(f'{r["id"]}: CSPICE differs by {dp:.3e} km, {dv:.3e} km/s')
        results.append({'id': r['id'], 'naif': r['naif'], 'positionKm': list(state[:3]), 'velocityKmS': list(state[3:]), 'deltaPositionKm': dp, 'deltaVelocityKmS': dv})
        for system in (x for x in cat['systems'] if x['id'] == r['id']):
            off, _ = sp.spkgeo(system['primary'], et, 'J2000', system['system'])
            bary, _ = sp.spkgeo(system['system'], et, 'J2000', 0)
            d_off = math.dist(off[:3], system['offsetKm'])
            if d_off > POS_ABS_KM or math.dist(off[3:], system['offsetKmS']) > VEL_KMS:
                fail(f'{r["id"]}: primary offset differs from CSPICE by {d_off:.3e} km')
            if (system['primary'], system['system']) not in links or (system['system'], 10) not in links:
                fail(f'{r["id"]}: segment table lacks {system["primary"]} -> {system["system"]} -> 10')
            systems_checked.append({
                'id': r['id'], 'primary': system['primary'], 'system': system['system'], 'kernel': system['kernel'],
                'cspiceNames': {str(system['primary']): cspice_name(system['primary']), str(system['system']): cspice_name(system['system'])},
                'segments': sorted(f'{t} -> {c}' for t, c in links if t % 100_000_000 == system['system'] and t >= 100_000_000 and c == system['system']) + [f'{system["system"]} -> 10'],
                'gmDe440Keys': sorted(k for k in gm_keys if k % 100_000_000 == system['system']),
                'primaryOffsetKm': math.hypot(*off[:3]),
                'primaryMinusBarycentreKm': math.dist(state[:3], bary[:3]),
            })
sp.kclear()

internal = {}
if os.path.exists(INTERNAL):
    with open(INTERNAL, encoding='utf-8') as f:
        internal = json.load(f)

report = {
    'format': 'orbcraft.solar.states.verification/v1',
    'catalogSha256': sha256(CATALOG),
    'epochEt': et,
    'cspice': {
        'toolkit': sp.tkvrsn('TOOLKIT'),
        'spiceypy': sp.__version__,
        'call': "spkgeo(naif, et, 'J2000', 0) with each record's declared pool furnished in order",
        'records': len(results),
        'maxDeltaPositionKm': worst_pos,
        'maxRelativeDeltaPosition': worst_rel,
        'maxDeltaVelocityKmS': worst_vel,
        'limits': {'positionKm': f'{POS_ABS_KM} + {POS_REL} * |r|', 'velocityKmS': VEL_KMS},
    },
    'systemIdentity': {
        'rule': 'NAIF: 9XXXXXXXX is the primary body, 8-digit XXXXXXXX the system barycentre, 1XXXXXXXX.. satellites. Evidence per system: segment table of every manifest kernel, gm_de440.tpc keys and CSPICE built-in names.',
        'primaries': systems_checked,
        'systemBarycentreRecords': [{'id': r['id'], 'naif': r['naif'], 'bodyNaif': r.get('bodyNaif'), 'cspiceNames': {str(r['naif']): cspice_name(r['naif']), str(r.get('bodyNaif')): cspice_name(r.get('bodyNaif'))}, 'bodyInAnyKernel': r.get('bodyNaif') in targets, 'gmDe440Keys': sorted(k for k in gm_keys if k % 100_000_000 == r['naif'])} for r in cat['records'] if r.get('target') == 'system-barycentre'],
        'gapNames': {str(n): cspice_name(n) for g in cat['gaps'] for n in (g.get('naif'), g.get('systemNaif')) if n},
    },
    'kernelHashes': {'checked': len(paths), 'source': 'Solar src/data/ephemeris-manifest-full.json'},
    'solarInternal': internal.get('internal'),
    'alternativeSolutions': {
        'note': 'Other non-dependency kernels that also cover a body, each evaluated in its own declared pool with Solar\'s reader. Differences are between source solutions, not error bounds. The catalog keeps Solar\'s selected root.',
        'entries': internal.get('alternatives', []),
    },
    'failures': failures,
    'passed': not failures,
}
os.makedirs(os.path.dirname(LOG), exist_ok=True)
with open(LOG, 'w', encoding='utf-8') as f:
    json.dump(results, f, indent=1)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(report, f, indent=1)
    f.write('\n')
print(json.dumps({k: report['cspice'][k] for k in ('records', 'maxDeltaPositionKm', 'maxRelativeDeltaPosition', 'maxDeltaVelocityKmS')}), 'failures', len(failures))
for line in failures[:20]:
    print('FAIL', line)
sys.exit(1 if failures else 0)
