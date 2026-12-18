"""Reference chain for the Earth lighting pack: CSPICE apparent geocentric vectors and ERFA Earth orientation.

Shared by build.py (fits the pack) and verify.py (dense truth). Nothing here is fitted or simplified:
UTC -> TAI -> TT through ERFA's leap-second table, TDB - TT from erfa.dtdb at the geocentre, apparent
geocentric positions from spkpos(..., 'J2000', 'LT+S', 'EARTH') on DE440s (light time and stellar aberration,
no gravitational deflection), the IAU 2006/2000A GCRS -> CIRS matrix (erfa.c2i06a, frame bias included; the DE
'J2000' frame is taken as the ICRF/GCRS axes), then for the terrestrial frame erfa.c2t06a with UT1 and polar motion
from IERS finals2000A (linear interpolation of UT1-TAI and of the pole between the daily records).
"""
import datetime as dt
import hashlib
import math

import erfa
import numpy as np
import spiceypy as sp

DE440S_SHA256 = '8724d2d1bac115a75ad1f984c5b474ca778c96ee8be2df83e624cef61c001069'
J2000_JD = 2451545.0
UNIX_EPOCH_JD = 2440587.5
DAY_MS = 86400000.0


def iso(ms):
  return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def mjd_iso(mjd):
  return iso((mjd - 40587.0) * DAY_MS)


def sha256(path):
  h = hashlib.sha256()
  with open(path, 'rb') as f:
    for chunk in iter(lambda: f.read(1 << 20), b''):
      h.update(chunk)
  return h.hexdigest()


def load_kernel(path, check=True):
  digest = sha256(path)
  if check and digest != DE440S_SHA256:
    raise SystemExit(f'unexpected kernel sha256 {digest}')
  sp.kclear()
  sp.furnsh(path)
  return digest


def tt_seconds_to_et(tt):
  """TT seconds past J2000 TT -> TDB seconds past J2000 (SPICE ET), geocentric erfa.dtdb."""
  tt = np.asarray(tt, dtype=float)
  days = tt / 86400.0
  # dtdb's UT argument only matters for the topocentric terms, which are zero at the geocentre.
  return tt + erfa.dtdb(J2000_JD, days, 0.0, 0.0, 0.0, 0.0)


def apparent(target, et):
  """Apparent geocentric position (km) of target in the DE J2000 (ICRF) axes."""
  out = np.empty((len(et), 3))
  for i, t in enumerate(et):
    out[i] = sp.spkpos(target, float(t), 'J2000', 'LT+S', 'EARTH')[0]
  return out


def c2i(tt):
  """GCRS -> CIRS matrices (IAU 2006/2000A) for TT seconds past J2000."""
  return erfa.c2i06a(J2000_JD, np.asarray(tt, dtype=float) / 86400.0)


def cirs(target, tt):
  """Apparent geocentric position of target in CIRS axes, km."""
  tt = np.asarray(tt, dtype=float)
  pos = apparent(target, tt_seconds_to_et(tt))
  return np.einsum('nij,nj->ni', c2i(tt), pos)


# ---------------------------------------------------------------------------- IERS finals2000A (Bulletin A columns)

def read_finals(path):
  """Daily records: mjd, flag of UT1 ('I' or 'P'), UT1-UTC (s), xp, yp (arcsec). Bulletin A values."""
  rows = []
  with open(path, 'r', encoding='ascii') as f:
    for line in f:
      if len(line) < 68 or not line[58:68].strip():
        continue
      mjd = float(line[7:15])
      xp, yp = float(line[18:27]), float(line[37:46])
      rows.append((mjd, line[57], float(line[58:68]), xp, yp))
  return rows


def tai_minus_utc(mjd):
  y, m, d, fd = erfa.jd2cal(2400000.5, mjd)
  return erfa.dat(y, m, d, fd)


def utc_ms_to_tt_seconds(ms):
  """UTC unix ms (no leap-second labels) -> TT seconds past J2000 TT."""
  ms = np.asarray(ms, dtype=float)
  mjd = ms / DAY_MS + (UNIX_EPOCH_JD - 2400000.5)
  dat = tai_minus_utc(np.floor(mjd))
  # (UTC days past J2000 as seconds) + TAI-UTC + 32.184
  return (ms - (J2000_JD - UNIX_EPOCH_JD) * DAY_MS) / 1000.0 + dat + 32.184


class Eop:
  """UT1-UTC and the pole from finals2000A, interpolated as UT1-TAI (continuous across leap seconds)."""

  def __init__(self, path, hold_after=None):
    rows = read_finals(path)
    self.mjd = np.array([r[0] for r in rows])
    self.flag = [r[1] for r in rows]
    dut1 = np.array([r[2] for r in rows])
    self.ut1_tai = dut1 - tai_minus_utc(self.mjd)
    self.xp = np.array([r[3] for r in rows])
    self.yp = np.array([r[4] for r in rows])
    self.observed_end = max(m for m, f in zip(self.mjd, self.flag) if f == 'I')
    self.end = self.mjd[-1]
    self.hold_dut1 = float(dut1[-1])

  def at(self, mjd_utc):
    """UT1-UTC (s), xp, yp (arcsec), and whether the value is held beyond the predictions."""
    mjd_utc = np.asarray(mjd_utc, dtype=float)
    inside = mjd_utc <= self.end
    ut1_tai = np.interp(mjd_utc, self.mjd, self.ut1_tai)
    dut1 = np.where(inside, ut1_tai + tai_minus_utc(np.floor(mjd_utc)), self.hold_dut1)
    xp = np.where(inside, np.interp(mjd_utc, self.mjd, self.xp), 0.0)
    yp = np.where(inside, np.interp(mjd_utc, self.mjd, self.yp), 0.0)
    return dut1, xp, yp, ~inside


def earth_axes(utc_ms, eop):
  """Inertial to terrestrial orientation at each given instant, with Earth rotation and polar motion."""
  utc_ms = np.asarray(utc_ms, dtype=float)
  tt = utc_ms_to_tt_seconds(utc_ms)
  mjd = utc_ms / DAY_MS + (UNIX_EPOCH_JD - 2400000.5)
  dut1, xp, yp, _ = eop.at(mjd)
  ut1_days = (utc_ms / DAY_MS + UNIX_EPOCH_JD - J2000_JD) + dut1 / 86400.0
  arcsec = math.pi / 648000.0
  return erfa.c2t06a(J2000_JD, tt / 86400.0, J2000_JD, ut1_days, xp * arcsec, yp * arcsec)

def terrestrial(target, utc_ms, eop):
  """Body-fixed (ITRS) apparent geocentric position, km, for UTC unix ms: the full reference chain."""
  tt = utc_ms_to_tt_seconds(utc_ms)
  pos = apparent(target, tt_seconds_to_et(tt))
  return np.einsum('nij,nj->ni', earth_axes(utc_ms, eop), pos)


def lonlat(v):
  v = np.asarray(v, dtype=float)
  r = np.linalg.norm(v, axis=-1)
  return np.degrees(np.arctan2(v[..., 1], v[..., 0])), np.degrees(np.arcsin(v[..., 2] / r)), r


def illuminated(sun, moon):
  """Illuminated fraction of the Moon's disc from geocentric vectors of the Sun and the Moon."""
  to_sun, to_earth = sun - moon, -moon
  c = np.sum(to_sun * to_earth, axis=-1) / (np.linalg.norm(to_sun, axis=-1) * np.linalg.norm(to_earth, axis=-1))
  return (1 + c) / 2


def angle_deg(a, b):
  """Angle between two arrays of vectors, degrees (atan2 form)."""
  cross = np.linalg.norm(np.cross(a, b), axis=-1)
  return np.degrees(np.arctan2(cross, np.sum(a * b, axis=-1)))
