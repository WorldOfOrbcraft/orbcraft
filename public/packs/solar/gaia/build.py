"""Build the Gaia pack from the eleven Solar snapshots."""
import csv
import hashlib
import io
import json
import sys
from collections import Counter
from decimal import Decimal
from itertools import combinations
from pathlib import Path

out = Path(__file__).resolve().parent
root = Path(sys.argv[1])
inputs = sorted(root.glob("*/manifest.json"))
assert len(inputs) == 11
fields = {}
records = {}
memberships = {}
views = []
for index, path in enumerate(inputs):
    manifest = json.loads(path.read_bytes())
    assert (manifest["table"], manifest["frame"], manifest["referenceEpochJulianYear"],
            manifest["referenceEpochTimeScale"]) == ("gaiadr3.gaia_source", "ICRS", 2016, "TCB")
    source, = [s for s in manifest["sources"] if s["path"] == "rows.csv"]
    raw = (path.parent / "rows.csv").read_bytes()
    assert len(raw) == source["bytes"]
    assert hashlib.sha256(raw).hexdigest() == source["sha256"]
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    assert reader.fieldnames == manifest["columns"]
    fields.update(dict.fromkeys(reader.fieldnames))
    ids = set()
    for row in reader:
        sid = row["source_id"]
        assert sid.isascii() and sid.isdecimal() and str(int(sid)) == sid
        assert 0 < int(sid) < 2**63 and sid not in ids
        assert Decimal(row["ref_epoch"]) == 2016
        assert 0 <= Decimal(row["ra"]) < 360 and -90 <= Decimal(row["dec"]) <= 90
        assert Decimal(row["phot_g_mean_mag"]) <= Decimal(str(manifest["settings"]["maxMagnitude"]))
        ids.add(sid)
        memberships.setdefault(sid, []).append(index)
        record = records.setdefault(sid, {})
        for key, value in row.items():
            assert value is not None and (key == "source_id" or not value or Decimal(value).is_finite())
            assert key not in record or record[key] == value, (sid, key)
            record[key] = value
    assert len(ids) == manifest["rows"]
    views.append({
        "id": path.parent.name, "rows": len(ids), "settings": manifest["settings"],
        "rowCountEvidence": manifest.get("rowCountEvidence"), "columns": reader.fieldnames,
        "manifestSha256": hashlib.sha256(path.read_bytes()).hexdigest(), "source": source,
    })

columns = list(fields)
rows = [[records[sid].get(key) or None for key in columns] + [indices]
        for sid, indices in sorted(memberships.items(), key=lambda item: int(item[0]))]
pairs = Counter(pair for indices in memberships.values() for pair in combinations(indices, 2))
histogram = Counter(map(len, memberships.values()))
total = sum(view["rows"] for view in views)
assert sum(size * count for size, count in histogram.items()) == total

def write_json(name, data, **options):
    (out / name).write_text(json.dumps(data, **options) + "\n", encoding="utf-8")

write_json("sources.json", rows, separators=(",", ":"))
write_json("manifest.json", {
    "table": "gaiadr3.gaia_source", "frame": "ICRS", "referenceEpoch": "J2016.0 TCB",
    "columns": columns + ["fields"], "fields": views,
    "inputRows": total, "uniqueSources": len(rows), "duplicateRows": total - len(rows),
    "membershipHistogram": dict(sorted(histogram.items())),
    "pairwiseOverlap": [[a, b, count] for (a, b), count in sorted(pairs.items())],
    "missingByColumn": {key: sum(row[i] is None for row in rows) for i, key in enumerate(columns)},
    "sha256": hashlib.sha256((out / "sources.json").read_bytes()).hexdigest(),
}, indent=2)

# Read the published artifact back and verify every input cell and membership.
published = json.loads((out / "sources.json").read_bytes())
by_id = {row[0]: row for row in published}
assert len(by_id) == len(published) == len(records)
for index, path in enumerate(inputs):
    with (path.parent / "rows.csv").open(encoding="utf-8-sig", newline="") as stream:
        count = 0
        for original in csv.DictReader(stream):
            row = by_id[original["source_id"]]
            assert index in row[-1]
            assert all(original[key] == (row[i] or "") for i, key in enumerate(columns) if key in original)
            count += 1
        assert sum(index in row[-1] for row in published) == count
print(f"{total} input rows, {len(rows)} unique, {total - len(rows)} duplicates")
print("Membership histogram:", dict(sorted(histogram.items())))
print("Pairwise overlaps:", sorted(pairs.items()))

