# Solar small-body SBDB fill

`small_bodies.py` fills diameter, GM and rotation period for every asteroid,
comet and dwarf-planet frame of the Solar pack (`solar.json`, non-inertial
frames) from the JPL Small-Body Database API. Python standard library only.

```sh
rtk python -I tools/solar/small-bodies/small_bodies.py fetch   # network, sequential
rtk python -I tools/solar/small-bodies/small_bodies.py build   # offline
rtk python -I tools/solar/small-bodies/small_bodies.py verify  # offline, exit 1 on error
# options: --solar <path to solar.json> (default D:/repo/solar-clean/public/packs/solar.json), --refresh
```

- `fetch` derives an SPK-ID from each Solar NAIF code, reuses an existing raw
  response in `.local/solar-source/sbdb/raw/` or in the earlier
  `public/packs/solar/sbdb/raw/` snapshot when its `object.spkid` equals that
  SPK-ID, and requests the rest one at a time with a 1.5 s gap, backing off on
  429/503. `--refresh` re-requests everything.
- `build` writes `public/packs/solar/small-bodies/catalog.json`.
- `verify` re-derives every value from the raw responses and checks hashes,
  the Solar pack hash, id/NAIF coverage and identity.

Identity is by Solar frame id and NAIF code, never by name. NAIF `9xxxxxxxx` is
a system primary (SPK = digits after the 9), legacy `2xxxxxx` maps to
`2xxxxxxx`, NAIF `1xxxxxxxx` is a satellite (SBDB has none; probed and recorded
as `not-in-sbdb`). Four frames go through the reviewed `CROSSWALK` table, which
also requires the SBDB fullname to contain an MPC number or provisional
designation. Raw responses stay in `.local/` and are not published.
