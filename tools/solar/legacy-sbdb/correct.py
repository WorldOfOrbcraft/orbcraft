"""Repair the legacy SBDB snapshot for the two Solar codes that were resolved to the wrong object.

Reads the reviewed crosswalk in public/packs/solar/sbdb/identity.json and the original SBDB responses
already cached under .local/solar-source/sbdb/raw. It contacts no server and invents no value.

For each crosswalk entry it
  1. checks the evidence file against its recorded SHA-256 and against the registry identity,
  2. moves the mislabelled response out of the pack into .local/solar-source/sbdb/quarantine-legacy,
  3. installs the evidence bytes unchanged as raw/<naifId>.json with the receipt it came with,
  4. rewrites only that body's row in catalog.json.
Running it again changes nothing. Re-render index.html afterwards with tools/pack-pages/build.ts.
"""
import hashlib
import json
from pathlib import Path
import sys

REPO = Path(__file__).resolve().parents[3]
PACK = REPO / "public" / "packs" / "solar" / "sbdb"
EVIDENCE = REPO / ".local" / "solar-source" / "sbdb"
QUARANTINE = EVIDENCE / "quarantine-legacy"
sys.path.insert(0, str(PACK))
import identity  # noqa: E402


def dump(value):
    # catalog.json and the receipts are stored with the line endings Python's write_text gave them.
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").replace("\n", "\r\n").encode("utf-8")


def main():
    registry = json.loads((PACK.parent / "inventory" / "registry.json").read_bytes())
    bodies = {body["naifId"]: body for body in registry["bodies"]}
    catalog_path = PACK / "catalog.json"
    catalog = json.loads(catalog_path.read_bytes())
    ledger = {entry["naifId"]: entry for entry in identity.RULES["corrections"]}
    fields = set(catalog["fields"])
    changed = 0
    for number, row in identity.CROSSWALK.items():
        body = bodies[number]
        source = EVIDENCE / "raw" / f"{row['sbdbSpkId']}.json"
        evidence = source.read_bytes()
        assert hashlib.sha256(evidence).hexdigest() == row["evidenceSha256"], source
        receipt = json.loads(source.with_suffix(".receipt.json").read_bytes())
        assert receipt["sha256"] == row["evidenceSha256"] and receipt["status"] == 200, receipt
        data = json.loads(evidence)
        identity.check(body, data["object"])  # the evidence really is the registry body
        target = PACK / "raw" / f"{number}.json"
        current = json.loads(target.read_bytes())["object"]
        if int(current["spkid"]) != row["sbdbSpkId"]:
            entry = ledger[number]
            assert int(current["spkid"]) == entry["wrongSbdbSpkId"], (number, current)
            assert current["fullname"] == entry["wrongSbdbFullname"], (number, current)
            QUARANTINE.mkdir(parents=True, exist_ok=True)
            wrong = QUARANTINE / Path(entry["quarantine"]).name
            assert not wrong.exists(), wrong
            wrong.write_bytes(target.read_bytes())
            wrong.with_suffix(".receipt.json").write_bytes(target.with_suffix(".receipt.json").read_bytes())
            wrong.with_suffix(".why.txt").write_text(
                f"Solar NAIF {number} ({body['name']}) was queried as {entry['wrongQuery']} and this response is "
                f"{entry['wrongSbdbFullname']}, a different body. Kept for audit only; never ship it.\n", encoding="utf-8")
            target.write_bytes(evidence)
            target.with_suffix(".receipt.json").write_bytes(dump(receipt))
            changed += 1
        assert target.read_bytes() == evidence
        index = next(i for i, item in enumerate(catalog["bodies"]) if item["naifId"] == number)
        parameters = data.get("phys_par", [])
        present = {item["name"] for item in parameters if item["value"] is not None}
        fresh = {**body, **receipt, "designation": row["designation"], "jpl": data["object"],
                 "raw": f"raw/{number}.json", "parameters": parameters, "notReported": sorted(fields - present)}
        assert {item["name"] for item in parameters} <= fields
        catalog["bodies"][index] = fresh
    catalog_path.write_bytes(dump(catalog))
    print(f"{changed} raw responses replaced; catalog rows rewritten for {sorted(identity.CROSSWALK)}")


if __name__ == "__main__":
    main()
