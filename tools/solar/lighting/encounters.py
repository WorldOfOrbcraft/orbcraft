"""Geometric, free-running initial conditions for two shadow passages.

Freeze the attitude matrix at the start. A time derivative of Earth-fixed
positions would introduce a fictitious rotation into the orbital velocities.
"""
import argparse
from datetime import datetime
import json
from pathlib import Path
import sys
import math
import numpy as np
import spiceypy as spice

sys.path.insert(0, str(Path(__file__).resolve().parent))
import chain

CASES = (
  ('total-2024', '2024-04-08T17:54:00Z'),
  ('annular-2023', '2023-10-14T16:30:00Z'),
)

def encounter(event, date, eop):
  t0 = int(datetime.fromisoformat(date.replace('Z', '+00:00')).timestamp() * 1000)
  tt = chain.utc_ms_to_tt_seconds(t0)
  et = float(chain.tt_seconds_to_et(tt))
  meridian = math.radians(-80)  # framing, chosen so a near overhead Moon does not hide the view
  c, s = math.cos(meridian), math.sin(meridian)
  orient = np.array([[-s,c,0], [0,0,-1], [c,s,0]]) @ chain.earth_axes(t0,eop)
  assert np.allclose(orient @ orient.T, np.eye(3), rtol=0, atol=1e-12)
  assert abs(np.linalg.det(orient) + 1) < 1e-12  # screen +Y is down

  def state(target):
    vector = spice.spkezr(target,et,'J2000','NONE','EARTH')[0]
    projected = (orient @ vector[:3]).tolist() + (orient @ vector[3:]).tolist()
    # Verify velocity in this frozen frame by differentiating geometric positions.
    p = lambda dt: orient @ spice.spkpos(target,et+dt,'J2000','NONE','EARTH')[0]
    assert np.linalg.norm((p(1)-p(-1))/2-projected[3:]) < 1e-6
    return projected

  return dict(event=event, utc=date, meridianRad=meridian, moon=state('MOON'), sun=state('SUN'))

def main():
  ap=argparse.ArgumentParser(description=__doc__)
  ap.add_argument('--kernel',required=True)
  ap.add_argument('--finals',required=True)
  ap.add_argument('--out',required=True,type=Path)
  ap.add_argument('--check',action='store_true')
  args=ap.parse_args()
  kernel_hash=chain.load_kernel(args.kernel)
  eop=chain.Eop(args.finals)
  data=dict(kernel='JPL DE440s 2000-2051',sha256=kernel_hash,finals2000ASha256=chain.sha256(args.finals),
            coordinates='J2000 geometric states relative to Earth at t0, fixed east/south/outward axes, km and km/s',
            events=[encounter(*case,eop) for case in CASES])
  raw=(json.dumps(data,indent=2)+'\n').encode()
  if args.check:
    if raw != args.out.read_bytes():
      raise SystemExit('initial conditions changed')
  else:
    args.out.write_bytes(raw)
  print(len(data['events']), 'initial conditions',chain.sha256(args.out))

if __name__=='__main__':
  main()
