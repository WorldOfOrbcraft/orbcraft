#!/usr/bin/env python3
"""Download the original source rasters listed in sources.json (stdlib only).

Raw files go to <work>/raw/<filename>; a <filename>.sha256 sidecar and the
HTTP Last-Modified / Content-Length are recorded in <work>/raw/manifest.json.
Existing files whose size matches Content-Length are kept (resumable, idempotent).

usage: python fetch.py [--work DIR] [--only id,id] [--list]
"""
import argparse, hashlib, json, os, sys, urllib.request, time

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_WORK = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".local", "solar-source", "minor"))
UA = "orbcraft-solar-minor-fetch/1 (public scientific data retrieval)"


def head(url):
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        return {"length": int(r.headers.get("Content-Length", -1)),
                "lastModified": r.headers.get("Last-Modified"), "finalUrl": r.geturl()}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def download(url, dest, expect):
    have = os.path.getsize(dest) if os.path.exists(dest) else 0
    if expect > 0 and have == expect:
        return False
    part = dest + ".part"
    start = os.path.getsize(part) if os.path.exists(part) else 0
    for attempt in range(5):
        try:
            hdr = {"User-Agent": UA}
            if start:
                hdr["Range"] = f"bytes={start}-"
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=120) as r:
                mode = "ab" if (start and r.status == 206) else "wb"
                with open(part, mode) as f:
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        f.write(b)
            break
        except Exception as e:  # network hiccup: resume
            print("  retry", attempt, e, file=sys.stderr)
            start = os.path.getsize(part) if os.path.exists(part) else 0
            time.sleep(3)
    else:
        raise SystemExit("download failed: " + url)
    if expect > 0 and os.path.getsize(part) != expect:
        raise SystemExit(f"size mismatch {url}: {os.path.getsize(part)} != {expect}")
    os.replace(part, dest)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", default=DEFAULT_WORK)
    ap.add_argument("--only")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    sources = json.load(open(os.path.join(HERE, "sources.json"), encoding="utf8"))["bodies"]
    only = set(a.only.split(",")) if a.only else None
    raw = os.path.join(a.work, "raw")
    os.makedirs(raw, exist_ok=True)
    mpath = os.path.join(raw, "manifest.json")
    manifest = json.load(open(mpath)) if os.path.exists(mpath) else {}
    for s in sources:
        if only and s["id"] not in only:
            continue
        for f in s["files"]:
            url, name = f["downloadUrl"], os.path.basename(f["downloadUrl"])
            if a.list:
                print(s["id"], url)
                continue
            h = head(url)
            dest = os.path.join(raw, name)
            got = download(url, dest, h["length"])
            digest = sha256_file(dest)
            manifest[name] = {"url": url, "bytes": os.path.getsize(dest), "sha256": digest,
                              "lastModified": h["lastModified"], "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
            print(("fetched " if got else "kept    ") + name, manifest[name]["bytes"], digest)
            json.dump(manifest, open(mpath, "w"), indent=1)


if __name__ == "__main__":
    main()
