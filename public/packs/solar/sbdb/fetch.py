"""Cache JPL's original per-object responses and verify registry identities."""
import collections
import datetime
import hashlib
import json
from pathlib import Path
import time
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parent / "inventory" / "registry.json"


def designation(body):
    number = body["naifId"]
    if body["kind"] == "comet":
        return {1000012: "67P", 1003639: "2I"}[number]
    if 20000000 < number < 21000000:
        assert body["solarId"] == f"asteroid:{number - 20000000}"
        return str(number - 20000000)
    if 50000000 < number < 60000000:
        return body["name"]
    # Solar uses system-specific NAIF IDs for these binary primaries.
    return {
        920050000: "50000", 920090482: "90482", 920120347: "120347",
        953031823: "31823", 953092511: "92511", 920469705: "469705",
        920612095: "612095", 920612687: "612687", 920000617: "617",
    }[number]


def write(path, value):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def main():
    source = SOURCE.read_bytes()
    registry = json.loads(source)
    bodies = [body for body in registry["bodies"] if body["kind"] in ("asteroid", "comet")]
    assert collections.Counter(body["kind"] for body in bodies) == {"asteroid": 172, "comet": 2}
    assert len({body["naifId"] for body in bodies}) == 174
    raw = ROOT / "raw"
    raw.mkdir(exist_ok=True)
    rows = []
    for body in bodies:
        number = body["naifId"]
        des = designation(body)
        url = "https://ssd-api.jpl.nasa.gov/sbdb.api?" + urllib.parse.urlencode(
            {"des": des, "phys-par": 1, "no-orbit": 1}
        )
        path = raw / f"{number}.json"
        receipt = raw / f"{number}.receipt.json"
        if not (path.exists() and receipt.exists()):
            request = urllib.request.Request(url, headers={
                "User-Agent": "Orbcraft-SBDB/1.0 (mikewushuwen@outlook.com)"
            })
            try:
                with urllib.request.urlopen(request, timeout=20) as response:
                    payload = response.read()
            except OSError as error:
                raise SystemExit(f"{number} {url}: {error}; cached records retained. Resume after service recovery.")
            received = datetime.datetime.now(datetime.timezone.utc).isoformat()
            json.loads(payload)
            path.write_bytes(payload)
            write(receipt, {"url": url, "retrievedAt": received})
            time.sleep(0.6)
        data = json.loads(path.read_bytes())
        retrieved = json.loads(receipt.read_bytes())
        assert retrieved["url"] == url
        obj = data["object"]
        # The numbered interstellar designation resolves to the MPC discovery designation.
        primary = "2019 Q4" if des == "2I" else des
        assert obj["des"] == primary, (number, des, obj)
        assert obj["kind"].startswith("c" if body["kind"] == "comet" else "a"), obj
        if body["kind"] == "asteroid":
            expected_spk = 20000000 + int(des) if des.isdecimal() else number
            assert int(obj["spkid"]) == expected_spk, (number, obj)
        else:
            assert int(obj["spkid"]) == number, (number, obj)
        rows.append({**body, **retrieved, "designation": des, "jpl": obj,
                     "raw": f"raw/{number}.json", "parameters": data.get("phys_par", [])})
        if len(rows) % 10 == 0:
            print(f"{len(rows)}/174", flush=True)
    assert len({row["jpl"]["spkid"] for row in rows}) == 174
    fields = sorted({field["name"] for row in rows for field in row["parameters"]})
    for row in rows:
        present = {field["name"] for field in row["parameters"] if field["value"] is not None}
        row["notReported"] = sorted(set(fields) - present)
    write(ROOT / "catalog.json", {
        "registrySha256": hashlib.sha256(source).hexdigest(),
        "registrySource": registry["source"], "count": len(rows),
        "fields": fields, "bodies": rows
    })
    print(f"Verified {len(rows)} identities and {sum(len(r['parameters']) for r in rows)} parameter rows")


if __name__ == "__main__":
    main()
