"""Truth samples for the Earth lighting pack, and an independent check of the reference chain with Skyfield.

  rtk uv run --with spiceypy==8.4.0 --with pyerfa==2.0.1.5 --with numpy --with skyfield==1.55 python -I \
    tools/solar/lighting/verify.py --kernel <de440s subset> --finals <finals2000A.all> \
    --reference tools/solar/lighting/reference.json --dense <dir>/dense.json

reference.json (committed, read by tests/unit/earth-lighting.spec.ts) holds noon on 1 January and 1 July of every
year and a few boundary instants; dense.json holds uniformly random instants for tools/solar/lighting/measure.ts.
Both come from chain.terrestrial (CSPICE + ERFA, no Chebyshev series). The Skyfield comparison is a second,
independent implementation of the same physics (its own nutation, Earth rotation, polar motion and aberration,
plus gravitational deflection, which the chain omits); it checks the chain, not the pack.
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chain  # noqa: E402
from build import RANGE_UTC_MS  # noqa: E402


def ms(*args):
  return dt.datetime(*args, tzinfo=dt.timezone.utc).timestamp() * 1000


def records(times, eop):
  times = np.asarray(times, dtype=float)
  sun = chain.terrestrial('SUN', times, eop)
  moon = chain.terrestrial('MOON', times, eop)
  slon, slat, sr = chain.lonlat(sun)
  mlon, mlat, mr = chain.lonlat(moon)
  lit = chain.illuminated(sun, moon)
  mjd = times / chain.DAY_MS + 40587.0
  state = np.where(mjd > eop.end, 'held', np.where(mjd > eop.observed_end, 'predicted', 'observed'))
  return [{'utcMs': float(t), 'iso': dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).isoformat(timespec='milliseconds'),
           'sun': [round(float(a), 9), round(float(b), 9)], 'moon': [round(float(c), 9), round(float(d), 9)],
           'illuminated': round(float(e), 9), 'sunDistanceKm': round(float(f), 3), 'moonDistanceKm': round(float(g), 4), 'eop': str(s)}
          for t, a, b, c, d, e, f, g, s in zip(times, slon, slat, mlon, mlat, lit, sr, mr, state)]


def skyfield_check(kernel, finals, eop, count=600):
  from skyfield import almanac
  from skyfield.api import Loader
  from skyfield.framelib import itrs
  from skyfield.data import iers
  folder = str(Path(finals).parent)
  load = Loader(folder)
  ts = load.timescale(builtin=False)  # reads finals2000A.all from that folder
  with load.open('finals2000A.all') as f:
    finals_data = iers.parse_x_y_dut1_from_finals_all(f)
  iers.install_polar_motion_table(ts, finals_data)
  planets = load(kernel)
  earth, sun, moon = planets['earth'], planets['sun'], planets['moon']
  rng = np.random.default_rng(2026)
  end = min(RANGE_UTC_MS[1], (eop.end - 40587.0) * chain.DAY_MS)
  times = np.sort(rng.uniform(RANGE_UTC_MS[0], end, count))
  ours_sun = chain.terrestrial('SUN', times, eop)
  ours_moon = chain.terrestrial('MOON', times, eop)
  t = ts.from_datetimes([dt.datetime.fromtimestamp(v / 1000, dt.timezone.utc) for v in times])
  sky = {}
  for name, body in (('sun', sun), ('moon', moon)):
    lat, lon, _ = earth.at(t).observe(body).apparent().frame_latlon(itrs)
    sky[name] = np.stack([np.cos(lat.radians) * np.cos(lon.radians), np.cos(lat.radians) * np.sin(lon.radians), np.sin(lat.radians)], axis=-1)
  lit = almanac.fraction_illuminated(planets, 'moon', t)
  return {
    'samples': count, 'window': [chain.iso(RANGE_UTC_MS[0]), chain.iso(end)],
    'sunMaxDeg': float(chain.angle_deg(ours_sun, sky['sun']).max()),
    'moonMaxDeg': float(chain.angle_deg(ours_moon, sky['moon']).max()),
    'illuminatedMaxAbs': float(np.abs(chain.illuminated(ours_sun, ours_moon) - lit).max()),
  }


def main():
  p = argparse.ArgumentParser()
  p.add_argument('--kernel', required=True)
  p.add_argument('--finals', required=True)
  p.add_argument('--reference', required=True)
  p.add_argument('--dense', required=True)
  p.add_argument('--count', type=int, default=20000)
  p.add_argument('--skip-skyfield', action='store_true')
  a = p.parse_args()
  kernel_sha = chain.load_kernel(a.kernel)
  eop = chain.Eop(a.finals)

  fixed = [ms(y, m, 1, 12) for y in range(2000, 2051) for m in (1, 7)]
  fixed += [RANGE_UTC_MS[0], RANGE_UTC_MS[1], ms(2016, 12, 31, 23, 59, 59, 999000), ms(2017, 1, 1), ms(2026, 12, 17, 6),
            (eop.observed_end - 40587.0) * chain.DAY_MS, (eop.end - 40587.0) * chain.DAY_MS,
            (eop.end - 40587.0) * chain.DAY_MS + 3600000.0]
  reference = {
    'note': 'chain.terrestrial (CSPICE LT+S on DE440s, ERFA IAU 2006/2000A, IERS finals2000A); geocentric apparent; degrees, km',
    'kernelSha256': kernel_sha, 'finalsSha256': chain.sha256(a.finals),
    'eopObservedEnd': chain.mjd_iso(eop.observed_end),
    'records': records(sorted(fixed), eop),
  }
  Path(a.reference).write_text(json.dumps(reference, indent=1) + '\n', encoding='utf-8')
  rng = np.random.default_rng(1217)
  dense = {'kernelSha256': kernel_sha, 'finalsSha256': chain.sha256(a.finals),
           'records': records(np.sort(rng.uniform(RANGE_UTC_MS[0], RANGE_UTC_MS[1], a.count)), eop)}
  Path(a.dense).parent.mkdir(parents=True, exist_ok=True)
  Path(a.dense).write_text(json.dumps(dense), encoding='utf-8')
  report = {'reference': len(reference['records']), 'dense': len(dense['records'])}
  if not a.skip_skyfield:
    report['skyfield'] = skyfield_check(a.kernel, a.finals, eop)
  print(json.dumps(report, indent=1))


if __name__ == '__main__':
  main()
