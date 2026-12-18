"""Download the open inputs of the Lake Bonneville pack into .local/paleo/bonneville/raw.

Sources (both declare CC BY 4.0):
  * UGRC "Utah Historic Lake Bonneville" feature service (one polygon, high shoreline)
  * Zenodo 10.5281/zenodo.3576251 (Austermann et al. 2019): README, shoreline elevations,
    and the GIA model output with lake thickness through time (385 MB)

Existing files are only re-hashed; partial downloads resume.  Writes raw/receipts.json.

With --crosscheck also fetches the Adams & Bills (2016) rebound-corrected polygons from Utah DNR
ArcGIS Online (licence unclear: kept in .local for verify.py only, never published).

Usage: python -I tools/paleo/bonneville/fetch.py [--skip-mat] [--crosscheck]
"""
from __future__ import annotations

import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import RAW, md5, sha256  # noqa: E402

UGRC_SERVICE = "https://services1.arcgis.com/99lidPhWCzftIe9K/ArcGIS/rest/services/HistoricLakeBonneville/FeatureServer/0"
UGRC_ITEM = "https://www.arcgis.com/sharing/rest/content/items/fb95503ddf904428af3f308eca0eff6e?f=json"
GSL_SERVICE = "https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/GSLWaterLevel2016/FeatureServer/0"
GSL_ITEM = "https://www.arcgis.com/sharing/rest/content/items/015723bdb92447f788471450c8fcab16?f=json"
LIDAR_PAGE = "https://gis.utah.gov/products/sgid/elevation/lidar/"
ZENODO = "https://zenodo.org/api/records/3576251"
UA = {"User-Agent": "orbcraft-paleo-fetch"}


def intact(dest: Path, expect_md5: str | None) -> bool:
    """A present file counts only when it matches its md5 or (for JSON) parses completely."""
    if not dest.exists():
        return False
    if expect_md5 is not None:
        return md5(dest) == expect_md5
    if dest.suffix in (".json", ".geojson"):
        try:
            json.loads(dest.read_text(encoding="utf-8"))
        except ValueError:
            return False
    return True


def get(url: str, dest: Path, expect_md5: str | None = None, resume: bool = False, attempts: int = 60) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    for _ in range(attempts):
        if intact(dest, expect_md5):
            return
        have = dest.stat().st_size if (resume and dest.exists()) else 0
        req = urllib.request.Request(url, headers={**UA, **({"Range": f"bytes={have}-"} if have else {})})
        try:
            with urllib.request.urlopen(req, timeout=600) as r:
                mode = "ab" if have and r.status == 206 else "wb"
                with dest.open(mode) as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
                # http.client ends a short body silently; r.length is what was still owed
                if r.length:
                    print(f"short read of {dest.name}, {r.length} bytes missing; retrying")
        except OSError as e:
            print(f"{dest.name}: {e}; retrying")
        if not resume and not intact(dest, expect_md5):
            dest.unlink(missing_ok=True)
    if not intact(dest, expect_md5):
        raise SystemExit(f"could not fetch a complete {dest.name}")


def main():
    skip_mat = "--skip-mat" in sys.argv
    receipts: dict[str, dict] = {}

    def note(rel: str, url: str, **extra):
        p = RAW / rel
        receipts[rel] = {"url": url, "bytes": p.stat().st_size, "sha256": sha256(p), **extra}
        print(rel, receipts[rel]["bytes"])

    # UGRC polygon, GeoJSON in WGS84, exactly as served
    q = urllib.parse.urlencode({"where": "1=1", "outFields": "*", "outSR": "4326", "f": "geojson"})
    get(f"{UGRC_SERVICE}/query?{q}", RAW / "ugrc/HistoricLakeBonneville.geojson")
    note("ugrc/HistoricLakeBonneville.geojson", f"{UGRC_SERVICE}/query?{q}")
    get(UGRC_ITEM, RAW / "ugrc/item.json")
    note("ugrc/item.json", UGRC_ITEM)
    get(f"{UGRC_SERVICE}?f=json", RAW / "ugrc/layer.json")
    note("ugrc/layer.json", f"{UGRC_SERVICE}?f=json")

    # Great Salt Lake as mapped by the autumn-2016 LiDAR project: modern reference only
    q = urllib.parse.urlencode({"where": "1=1", "outFields": "*", "outSR": "4326", "f": "geojson"})
    get(f"{GSL_SERVICE}/query?{q}", RAW / "ugrc/GSLWaterLevel2016.geojson")
    note("ugrc/GSLWaterLevel2016.geojson", f"{GSL_SERVICE}/query?{q}")
    get(GSL_ITEM, RAW / "ugrc/gsl-item.json")
    note("ugrc/gsl-item.json", GSL_ITEM)
    get(f"{GSL_SERVICE}?f=json", RAW / "ugrc/gsl-layer.json")
    note("ugrc/gsl-layer.json", f"{GSL_SERVICE}?f=json")
    get(LIDAR_PAGE, RAW / "ugrc/lidar-page.html")
    note("ugrc/lidar-page.html", LIDAR_PAGE)

    if "--crosscheck" in sys.argv:
        base = "https://services.arcgis.com/ZzrwjTRez6FJiOq4/ArcGIS/rest/services"
        for name in ("Provo_Level_Lake_Bonneville", "Bonneville_Level_Lake_Bonneville"):
            url = f"{base}/{name}/FeatureServer/0/query?{q}"
            get(url, RAW / f"crosscheck/{name}.geojson")
            note(f"crosscheck/{name}.geojson", url)

    get(ZENODO, RAW / "zenodo/record.json")
    note("zenodo/record.json", ZENODO)
    rec = json.loads((RAW / "zenodo/record.json").read_text(encoding="utf-8"))
    for f in rec["files"]:
        key = f["key"]
        if skip_mat and key.endswith(".mat") and "Lahontan" not in key:
            continue
        if "Lahontan" in key:
            continue  # Lake Lahontan is outside this pack
        # the /records/ download URL honours Range requests; the API content URL does not
        url = f"https://zenodo.org/records/3576251/files/{urllib.parse.quote(key)}?download=1"
        md5_ = f["checksum"].split(":", 1)[1]
        get(url, RAW / "zenodo" / key, md5_, resume=True)
        note(f"zenodo/{key}", url, md5=md5_)

    out = {"retrieved": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "files": receipts}
    (RAW / "receipts.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
