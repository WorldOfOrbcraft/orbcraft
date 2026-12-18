"""Build the Earth lighting pack (earth.bin) read by src/geodesy/earthLighting.ts.

  rtk uv run --with spiceypy==8.4.0 --with pyerfa==2.0.1.5 --with numpy python -I tools/solar/lighting/build.py \
    --kernel D:/repo/solar-clean/public/data/ephemerides/de440s-2000-01-01-2051-01-01.bsp \
    --finals <finals2000A.all> --out <dir>/earth.bin

The pack holds, per body, Chebyshev series in TT of the apparent geocentric position in the Celestial Intermediate
Reference System (CIRS, IAU 2006/2000A), and the daily IERS UT1 and pole values with the leap-second table. The
reader rotates CIRS to the terrestrial frame by the Earth Rotation Angle at UT1 and by polar motion, so the Earth's
rotation is not tabulated. Output is byte-identical for the same inputs.
"""
import argparse
import datetime as dt
import json
import math
import struct
import sys
from pathlib import Path

import erfa
import numpy as np
import spiceypy as sp

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chain  # noqa: E402
import fit  # noqa: E402

RANGE_UTC_MS = (946688400000.0, 2556140400000.0)  # 2000-01-01T01:00Z .. 2050-12-31T23:00Z, both included
BODIES = {'sun': ('SUN', 32, 16), 'moon': ('MOON', 8, 20)}  # target, nominal segment days, polynomial degree
EOP_START_MJD = 51544.0  # 2000-01-01
LEAP_KNOWN_UNTIL_MS = 1814400000000.0  # 2027-07-01T00:00Z: IERS Bulletin C 72 (2026-07-06) announced no step for 2026-12-31


def body_series(target, tt0, tt1, days, degree):
  count = math.ceil((tt1 - tt0) / (days * 86400.0))
  length = (tt1 - tt0) / count
  x = fit.nodes(degree)
  # Node times of every segment; a segment's end node is the next one's start node at the same instant.
  edges = tt0 + length * np.arange(count + 1)
  times = (edges[:-1, None] + (1 - x[None, :]) / 2 * length)  # x from +1 to -1 -> start to end
  times[:, 0] = edges[:-1]
  times[:, -1] = edges[1:]
  flat = chain.cirs(target, times.reshape(-1)).reshape(count, degree + 1, 3)
  out = np.empty((count, 3, degree + 1), dtype=np.float32)
  for s in range(count):
    # nodes(n) runs from +1 (segment end) to -1 (segment start); flip so values match fit.nodes order.
    out[s] = fit.coefficients(flat[s][::-1]).T.astype(np.float32)
  return out, length


def main():
  p = argparse.ArgumentParser()
  p.add_argument('--kernel', required=True)
  p.add_argument('--finals', required=True)
  p.add_argument('--out', required=True)
  p.add_argument('--retrieved', default='2026-12-17', help='date the finals2000A file was retrieved')
  a = p.parse_args()

  kernel_sha = chain.load_kernel(a.kernel)
  finals_sha = chain.sha256(a.finals)
  eop = chain.Eop(a.finals)
  tt0, tt1 = (float(v) for v in chain.utc_ms_to_tt_seconds(np.array(RANGE_UTC_MS)))

  blobs, header_bodies, offset = [], {}, 0
  for name, (target, days, degree) in BODIES.items():
    coeffs, length = body_series(target, tt0, tt1, days, degree)
    header_bodies[name] = {'segments': int(coeffs.shape[0]), 'degree': degree, 'segmentSeconds': length, 'offset': offset}
    blobs.append(coeffs.reshape(-1))
    offset += coeffs.size

  # Daily EOP from 2000-01-01 to the end of the IERS predictions; UT1-TAI is continuous across leap seconds.
  start = int(np.searchsorted(eop.mjd, EOP_START_MJD))
  if eop.mjd[start] != EOP_START_MJD:
    raise SystemExit('finals2000A does not start on whole days at 2000-01-01')
  sel = slice(start, len(eop.mjd))
  days = eop.mjd[sel]
  if np.any(np.diff(days) != 1):
    raise SystemExit('finals2000A has a gap')
  eop_header = {
    'startMjd': EOP_START_MJD, 'count': int(len(days)),
    'observedEnd': chain.mjd_iso(eop.observed_end), 'predictedEnd': chain.mjd_iso(eop.end),
    'heldUt1MinusUtc': eop.hold_dut1,
    'ut1MinusTai': offset, 'xp': offset + len(days), 'yp': offset + 2 * len(days),
  }
  blobs += [eop.ut1_tai[sel].astype(np.float32), eop.xp[sel].astype(np.float32), eop.yp[sel].astype(np.float32)]

  leaps = []
  for year, month, seconds in erfa.leap_seconds.get():
    if year >= 1972:
      leaps.append([dt.datetime(int(year), int(month), 1, tzinfo=dt.timezone.utc).timestamp() * 1000, float(seconds)])

  header = {
    'format': 'orbcraft-earth-lighting', 'version': 1,
    'range': list(RANGE_UTC_MS), 'rangeIso': [chain.iso(RANGE_UTC_MS[0]), chain.iso(RANGE_UTC_MS[1])],
    'ttStart': tt0, 'ttEnd': tt1,
    'frame': 'CIRS (IAU 2006/2000A) apparent geocentric position, km; TT seconds past J2000 TT',
    'bodies': header_bodies, 'eop': eop_header,
    'leapSeconds': leaps, 'leapSecondsKnownUntil': chain.iso(LEAP_KNOWN_UNTIL_MS),
    'sources': {
      'ephemeris': {'name': 'JPL DE440s (Solar Atlas 2000-2051 subset)', 'file': Path(a.kernel).name, 'sha256': kernel_sha,
                    'url': 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp'},
      'eop': {'name': 'IERS finals2000A (Bulletin A)', 'url': 'https://datacenter.iers.org/data/9/finals2000A.all',
              'sha256': finals_sha, 'retrieved': a.retrieved},
      'leapSeconds': 'ERFA ' + erfa.__version__ + ' table; IERS Bulletin C 72',
      'software': f'CSPICE {sp.tkvrsn("TOOLKIT")} via spiceypy {sp.__version__}; pyerfa {erfa.__version__}; numpy {np.__version__}',
    },
    'model': 'spkpos LT+S (light time, stellar aberration; no deflection, no diurnal aberration, no refraction)',
  }
  text = json.dumps(header, separators=(',', ':'), sort_keys=True).encode('utf-8')
  pad = (-(12 + len(text))) % 4
  out = Path(a.out)
  out.parent.mkdir(parents=True, exist_ok=True)
  with open(out, 'wb') as f:
    f.write(b'OELP' + struct.pack('<II', 1, len(text) + pad) + text + b' ' * pad)
    for b in blobs:
      f.write(np.asarray(b, dtype='<f4').tobytes())
  print(json.dumps({'bytes': out.stat().st_size, 'sha256': chain.sha256(out), 'sun': header_bodies['sun'],
                    'moon': header_bodies['moon'], 'eop': eop_header}, indent=1))


if __name__ == '__main__':
  main()
