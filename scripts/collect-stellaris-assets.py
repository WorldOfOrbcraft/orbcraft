"""Collect local Stellaris planet art; run with Python 3 and Pillow (DDS/WebP)."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_STORED

from PIL import Image


FOLDERS = (
    "common/planet_classes/", "gfx/models/planets/", "gfx/worldgfx/",
    "gfx/models/ships/megastructures/", "gfx/portraits/environments/",
    "gfx/interface/icons/planet_backgrounds/",
)
FILES = {"gfx/interface/icons/planet_type_icons.dds", "gfx/interface/icons/planet_type_big_icons.dds"}
TOKEN = re.compile(r'#.*|"(?:\\.|[^"\\])*"|[{}=]|[^\s#{}="]+')

def selected(name):
    return (name.startswith(FOLDERS) or name in FILES) and not name.endswith(".bak")

def assignments(raw, *, allow_unclosed=False):
    """Keep repeated Clausewitz assignments and ignore commented examples."""
    tokens = [t.strip('"') for t in TOKEN.findall(raw.decode("utf-8-sig")) if not t.startswith("#")]
    stack = [[]]
    i = 0
    while i < len(tokens):
        token = tokens[i]
        if token == "}":
            if len(stack) == 1:
                raise ValueError("unexpected closing brace")
            stack.pop()
        elif token == "{":
            stack.append([])
        elif tokens[i+1:i+2] == ["="] and i+2 < len(tokens):
            value = tokens[i+2]
            if value == "{":
                block = []
                stack[-1].append((token, block))
                stack.append(block)
            else:
                stack[-1].append((token, value))
            i += 2
        i += 1
    if len(stack) != 1 and not allow_unclosed:
        raise ValueError("unclosed block")
    return stack[0]

def main(game, output):
    version = json.loads((game/"launcher-settings.json").read_text("utf-8-sig"))["version"]
    output.mkdir(parents=True, exist_ok=True)
    classes, entities, files, definitions, meshes = {}, {}, {}, {}, {}
    records = []
    with TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        archive = stage/"planet-assets.zip"
        with ZipFile(archive, "w", ZIP_STORED) as pack:
            def add(origin, name, stream):
                member = f"{origin}/{name}"
                digest = hashlib.sha256()
                size = 0
                with pack.open(member, "w", force_zip64=True) as target:
                    while chunk := stream.read(1024*1024):
                        target.write(chunk)
                        digest.update(chunk)
                        size += len(chunk)
                records.append(dict(path=name, member=member, bytes=size, sha256=digest.hexdigest()))
                files.setdefault(name.casefold(), member)
                if name.startswith("gfx/models/") and name.endswith(".gfx"):
                    for key, group in assignments(pack.read(member)):
                        if key != "objectTypes" or not isinstance(group, list):
                            continue
                        for kind, block in group:
                            if kind == "pdxmesh" and isinstance(block, list):
                                fields = dict(block)
                                if fields.get("name") and fields.get("file"):
                                    meshes[fields["name"]] = dict(file=fields["file"], definition=member)
                if name.startswith("common/planet_classes/") and name.endswith(".txt"):
                    for key, body in assignments(pack.read(member)):
                        if key.startswith("pc_") and isinstance(body, list):
                            classes[key] = [v for k, v in body if k == "entity" and isinstance(v, str)]
                if name.startswith("gfx/models/") and name.endswith(".asset"):
                    for key, block in assignments(pack.read(member)):
                        if key != "entity" or not isinstance(block, list):
                            continue
                        entity = dict(block).get("name")
                        if not isinstance(entity, str):
                            continue
                        maps = []
                        materials = []
                        for k, settings in block:
                            if k == "meshsettings" and isinstance(settings, list):
                                fields = dict(settings)
                                materials.append({k: v for k, v in fields.items()
                                                  if isinstance(v, str) and (k == "name" or k.startswith("texture_"))})
                                if fields.get("name") == "planet_geosphereShape" and fields.get("texture_diffuse"):
                                    tex = fields["texture_diffuse"]
                                    maps.append(tex if tex.startswith("gfx/") else str(Path(name).parent/tex).replace("\\", "/"))
                        entities[entity] = maps
                        fields = dict(block)
                        definitions[entity] = dict(definition=member, mesh=fields.get("pdxmesh"),
                                                   clone=fields.get("clone"), materials=materials)
            for folder in (*FOLDERS, *sorted(FILES)):
                path = game/folder
                for item in sorted(path.rglob("*")) if path.is_dir() else [path]:
                    if item.is_file() and selected(item.relative_to(game).as_posix()):
                        with item.open("rb") as source:
                            add("base", item.relative_to(game).as_posix(), source)
            for path in sorted((game/"dlc").glob("*/*.zip")):
                with ZipFile(path) as dlc:
                    for item in dlc.infolist():
                        if selected(item.filename) and not item.is_dir():
                            with dlc.open(item) as source:
                                add(f"dlc/{path.parent.name}/{path.stem}", item.filename, source)

            textures, variants, bindings = {}, {}, {}
            for key, prefixes in sorted(classes.items()):
                found = []
                bindings[key] = []
                for prefix in prefixes:
                    pattern = re.compile(re.escape(prefix) + r"(?:_\d+)?(?:_entity)?$")
                    for entity, paths in entities.items():
                        if not pattern.fullmatch(entity):
                            continue
                        bindings[key].append(entity)
                        # The ark class explicitly ignores its planetary placeholder in game.
                        if key == "pc_ark":
                            continue
                        for path in paths:
                            member = files.get(path.casefold())
                            if member is None or member in found:
                                continue
                            if member not in textures:
                                with Image.open(io.BytesIO(pack.read(member))) as im:
                                    im.thumbnail((1024, 512), Image.Resampling.LANCZOS)
                                    encoded = io.BytesIO()
                                    im.convert("RGB").save(encoded, "WEBP", quality=88)
                                textures[member] = base64.b64encode(encoded.getvalue()).decode("ascii")
                            found.append(member)
                if found:
                    variants[key] = found
            manifest = dict(version=version, classes=classes, classEntities=bindings,
                            entities=definitions, meshes=meshes, files=records)
            pack.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
        preview = dict(format="orbcraft-stellaris-surfaces-v1", version=version, classes=variants, textures=textures)
        for name, data in [("manifest.json", manifest), ("surfaces.json", preview)]:
            (stage/name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf8")
        for item in stage.iterdir():
            item.replace(output/item.name)
    print(f"{version}: {len(records)} files, {len(classes)} classes; {len(variants)} classes link to {len(textures)} surface textures")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    main(args.game.resolve(), args.output.resolve())
