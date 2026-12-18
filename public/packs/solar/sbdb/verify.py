"""Check the finished snapshot without contacting JPL."""
from collections import Counter
from datetime import datetime
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
import urllib.parse

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
import identity  # noqa: E402
source = (root.parent / "inventory" / "registry.json").read_bytes()
registry = json.loads(source)
snapshot = json.loads((root / "catalog.json").read_bytes())
rows = snapshot["bodies"]
expected = [body for body in registry["bodies"] if body["kind"] in {"asteroid", "comet"}]
assert snapshot["registrySource"] == registry["source"]
assert snapshot["registrySha256"] == sha256(source).hexdigest()
assert snapshot["count"] == len(rows) == len(expected) == 174
assert Counter(row["kind"] for row in rows) == {"asteroid": 172, "comet": 2}
assert len({row["jpl"]["spkid"] for row in rows}) == 174

parameters = Counter()
for row, body in zip(rows, expected, strict=True):
    assert all(row[key] == value for key, value in body.items())
    path = root / row["raw"]
    raw = json.loads(path.read_bytes())
    receipt = json.loads(path.with_suffix(".receipt.json").read_bytes())
    assert row["jpl"] == raw["object"]
    assert row["parameters"] == raw.get("phys_par", [])
    assert row["url"] == receipt["url"]
    # The identity is checked against the registry, not against a value derived from the cached answer.
    want = identity.expected(body)
    identity.check(body, raw["object"])
    assert row["url"] == "https://ssd-api.jpl.nasa.gov/sbdb.api?" + urllib.parse.urlencode(
        {**want["params"], "phys-par": 1, "no-orbit": 1})
    assert row["designation"] == want["designation"]
    if "sha256" in receipt:
        assert receipt["sha256"] == sha256(path.read_bytes()).hexdigest()
    assert row["retrievedAt"] == receipt["retrievedAt"]
    assert datetime.fromisoformat(receipt["retrievedAt"]).utcoffset().total_seconds() == 0
    populated = {param["name"] for param in row["parameters"] if param["value"] is not None}
    assert set(row["notReported"]) == set(snapshot["fields"]) - populated
    parameters.update(param["name"] for param in row["parameters"])
assert set(snapshot["fields"]) == set(parameters)
assert len(list((root / "raw").glob("*.json"))) == 348

# Every correction in the ledger stays corrected: the wrong object is gone from the pack.
by_naif = {row["naifId"]: row for row in rows}
for entry in identity.RULES["corrections"]:
    row = by_naif[entry["naifId"]]
    assert row["jpl"]["spkid"] == str(identity.CROSSWALK[entry["naifId"]]["sbdbSpkId"])
    assert int(row["jpl"]["spkid"]) != entry["wrongSbdbSpkId"]
    assert entry["wrongSbdbFullname"] not in json.dumps(row, ensure_ascii=False)


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.details = 0
        self.links = set()

    def handle_starttag(self, tag, attrs):
        if tag == "details":
            self.details += 1
        if tag == "a":
            self.links.add(dict(attrs)["href"])


page = Page()
page.feed((root / "index.html").read_text(encoding="utf-8"))
assert page.details == len(rows)
assert {row["raw"] for row in rows} <= page.links
assert {row["url"] for row in rows} <= page.links
assert all((root / link).is_file() for link in page.links if not link.startswith("https://"))
print(f"{len(rows)} bodies, {parameters.total()} parameter rows, {len(parameters)} field names")
print(f"{sum(not row['parameters'] for row in rows)} bodies with no physical parameters")
