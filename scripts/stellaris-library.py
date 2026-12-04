"""Build and browse a private, standalone Stellaris game-content archive."""
import argparse
import hashlib
import io
import json
import re
import shutil
from collections import defaultdict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from runpy import run_path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_STORED, ZipFile

from PIL import Image

assignments = run_path(str(Path(__file__).with_name("collect-stellaris-assets.py")))["assignments"]
ROOTS = ("assets common curated_save_games dlc_metadata ebook events flags fonts gfx interface "
         "locales localisation map music prescripted_countries previewer_assets sound soundtrack "
         "unchecked_defines wallpaper").split()


def build(game, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    version = json.loads((game / "launcher-settings.json").read_text("utf-8-sig"))["version"]
    entries = {}
    classes, entities, meshes, animations = {}, {}, {}, {}
    with TemporaryDirectory(dir=destination.parent) as tmp:
        with ZipFile(Path(tmp) / "assets.zip", "w", ZIP_STORED) as archive:
            def add(path, origin, source):
                key = f"{origin}/{path}"
                digest = hashlib.sha256()
                with archive.open(key, "w", force_zip64=True) as target:
                    while chunk := source.read(1024 * 1024):
                        target.write(chunk)
                        digest.update(chunk)
                entries[key] = digest.hexdigest()
                model = path.startswith("gfx/models/") and path.endswith((".asset", ".gfx"))
                if not model and not path.startswith("common/planet_classes/"):
                    return
                if not model and not path.endswith(".txt"):
                    return
                raw = archive.read(key)
                # Some art files contain legacy ANSI comments.
                raw = raw.decode("utf-8-sig", errors="replace").encode("utf8")
                for kind, block in assignments(raw, allow_unclosed=True):
                    if not isinstance(block, list):
                        continue
                    fields = dict(block)
                    if kind.startswith("pc_"):
                        classes[kind] = [v for k, v in block if k == "entity"]
                    elif kind == "objectTypes":
                        for k, group in block:
                            if k == "pdxmesh" and isinstance(group, list):
                                f = dict(group)
                                if "name" in f and "file" in f:
                                    meshes[f["name"]] = (f["file"], [dict(v).get("type") for k,v in group
                                                                    if k == "animation" and isinstance(v,list)])
                    elif kind == "animation" and "file" in fields and "name" in fields:
                        animations[fields["name"]] = absolute(path, fields["file"])
                    elif kind == "entity" and isinstance(fields.get("name"), str):
                        materials = {}
                        for k, group in block:
                            if k == "meshsettings" and isinstance(group, list):
                                f = dict(group)
                                if "name" in f and "texture_diffuse" in f:
                                    materials[f["name"]] = absolute(path, f["texture_diffuse"])
                        entities[fields["name"]] = (fields.get("pdxmesh"), fields.get("clone"), materials)

            for root in ROOTS:
                for file in sorted((game / root).rglob("*")):
                    if file.is_file():
                        with file.open("rb") as stream:
                            add(file.relative_to(game).as_posix(), "base", stream)
            for file in sorted((game / "dlc").rglob("*")):
                if not file.is_file():
                    continue
                if file.suffix.lower() != ".zip":
                    with file.open("rb") as stream:
                        add(file.relative_to(game).as_posix(), "base", stream)
                    continue
                with ZipFile(file) as dlc:
                    for item in dlc.infolist():
                        if not item.is_dir():
                            with dlc.open(item) as stream:
                                add(item.filename, file.relative_to(game).as_posix(), stream)

            models = sorted(k for k in entries if k.lower().endswith(".mesh"))
            by_path = {k.split("/",1)[1].lower(): k for k in entries if k.startswith("base/")}
            for k in entries:
                if ".zip/" in k:
                    by_path[k.split(".zip/",1)[1].lower()] = k
            class_models = {}
            model_anims = defaultdict(set)
            for path, references in meshes.values():
                model = by_path.get(path.lower())
                if model:
                    model_anims[model].update(by_path[animations[a].lower()] for a in references
                                              if a in animations and animations[a].lower() in by_path)
            for cls, prefixes in classes.items():
                variants = []
                for entity in sorted(entities):
                    if not any(re.fullmatch(re.escape(p) + r"(?:_\d+)?(?:_entity)?", entity) for p in prefixes):
                        continue
                    current, seen, materials, mesh = entity, set(), {}, None
                    while current in entities and current not in seen:
                        seen.add(current)
                        m, current, textures = entities[current]
                        mesh = mesh or m
                        materials = {**textures, **materials}
                    if mesh in meshes and (key := by_path.get(meshes[mesh][0].lower())):
                        variants.append(dict(name=entity, model=key, materials={
                            k:by_path[v.lower()] for k,v in materials.items() if v.lower() in by_path}))
                if cls == "pc_ark":
                    variants = [dict(name=Path(k).stem, model=k, materials={}) for k in models
                                if re.search(r"(civilian|military|science)_arkship_01_stage_\d+\.mesh$", k)]
                class_models[cls] = variants
            catalog = dict(version=version, classes=class_models, models=models,
                           animations={k: sorted(v) for k,v in model_anims.items() if v},
                           files=list(entries))
            archive.writestr("catalog.json", json.dumps(catalog))
            archive.writestr("sha256.json", json.dumps(entries))
        (Path(tmp) / "assets.zip").replace(destination)
    print(version, len(entries), "files;", len(models), "models;", len(classes), "planet classes")


def absolute(path, reference):
    reference = reference.replace("\\", "/")
    return reference if reference.startswith("gfx/") else str(PurePosixPath(path).parent / reference)


def serve(pack, port):
    site = Path(__file__).resolve().parents[1] / "demo-dist"
    if not (site / "stellaris.html").exists():
        raise SystemExit("Run bun run build first")
    with ZipFile(pack) as archive:
        class Handler(SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(site), **kwargs)

            def do_GET(self):
                path = unquote(urlsplit(self.path).path)
                if not path.startswith("/local-stellaris/"):
                    return super().do_GET()
                operation, _, key = path.removeprefix("/local-stellaris/").partition("/")
                if operation == "catalog":
                    key = "catalog.json"
                elif operation not in ("asset", "texture"):
                    return self.send_error(404)
                try:
                    stream = archive.open(key)
                except KeyError:
                    return self.send_error(404)
                with stream:
                    if operation == "texture":
                        try:
                            with Image.open(io.BytesIO(stream.read())) as im:
                                im.thumbnail((2048, 2048))
                                image = io.BytesIO()
                                im.convert("RGBA").save(image, "WEBP", quality=90)
                        except (OSError, ValueError):
                            return self.send_error(415)
                        data = image.getvalue()
                        self.send_response(200)
                        self.send_header("Content-Type", "image/webp")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    else:
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json" if operation == "catalog" else "application/octet-stream")
                        self.send_header("Content-Length", str(archive.getinfo(key).file_size))
                        self.end_headers()
                        shutil.copyfileobj(stream, self.wfile)

        with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
            print(f"http://127.0.0.1:{port}/stellaris.html?library=1", flush=True)
            server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    collect = actions.add_parser("build")
    collect.add_argument("game", type=Path)
    collect.add_argument("pack", type=Path)
    browse = actions.add_parser("serve")
    browse.add_argument("pack", type=Path)
    browse.add_argument("--port", type=int, default=4179)
    args = parser.parse_args()
    if args.action == "build":
        build(args.game, args.pack)
    else:
        serve(args.pack, args.port)

