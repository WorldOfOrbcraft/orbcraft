"""Collect research definitions and factual display fields from an installed Stellaris build."""
import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

TOKEN = re.compile(r'#[^\n]*|"(?:\\.|[^"\\])*"|[{}=]|[^\s{}=#"]+')
def block(tokens):
    result = []
    for key in tokens:
        if key == '}':
            break
        if key == '{':
            result.append(block(tokens))
        else:
            result.append(key.strip('"'))
    return result

def fields(items):
    for i in range(1, len(items) - 1):
        if items[i] == '=' and isinstance(items[i-1], str):
            yield items[i-1], items[i+1]

def definitions(text):
    tokens = (m.group() for m in TOKEN.finditer(text) if not m.group().startswith('#'))
    return fields(block(tokens))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('game', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    root = args.game
    files = {p.relative_to(root).as_posix():p.read_bytes() for p in sorted((root/'common/technology').glob('*.txt'))}
    for archive in sorted((root/'dlc').rglob('*.zip')):
        with zipfile.ZipFile(archive) as z:
            for path in z.namelist():
                if re.fullmatch(r'common/technology/[^/]+\.txt', path):
                    data = z.read(path)
                    if path in files and files[path] != data:
                        raise ValueError('Conflicting definition file: '+path)
                    files[path] = data
    macros = {}
    for p in sorted((root/'common/scripted_variables').glob('*.txt')):
        macros.update((k,v) for k,v in definitions(p.read_text(encoding='utf-8-sig')) if k.startswith('@'))
    records = {}
    for path,raw in files.items():
        local = dict(macros)
        for key,body in definitions(raw.decode('utf-8-sig')):
            if key.startswith('@'):
                local[key] = body
                continue
            if not isinstance(body,list):
                continue
            pairs = list(fields(body))
            d = dict(pairs)
            if 'area' not in d:
                continue
            required, groups = [], []
            for prop,values in pairs:
                if prop != 'prerequisites':
                    continue
                i = 0
                while i < len(values):
                    if values[i:i+2] == ['OR','=']:
                        groups.append(values[i+2]);i += 3
                    else:
                        required.append(values[i]);i += 1
            cost = d.get('cost',0)
            if isinstance(cost,list):
                cost=dict(fields(cost)).get('factor','variable')
            cost=local.get(cost,cost)
            swaps=[dict(fields(v)).get('name') for k,v in pairs if k=='technology_swap']
            if key in records:
                raise ValueError('Duplicate technology: '+key)
            records[key]=dict(id=key,area=d['area'],tier=int(local.get(d.get('tier'),d.get('tier',0))),category=d.get('category',['unknown'])[0],cost=int(cost) if str(cost).isdigit() else cost,prerequisites=required,prereq_alts=groups,sourceFile=path,rare=d.get('is_rare')=='yes',repeatable='levels' in d and d['levels']!='1',swaps=[s for s in swaps if s])
    unlocks = {key: set() for key in records}
    for kind in ['buildings','component_templates','districts','ship_sizes','section_templates','armies','starbase_buildings','starbase_modules','megastructures','edicts']:
        for path in sorted((root/'common'/kind).glob('*.txt')):
            for key,body in definitions(path.read_text(encoding='utf-8-sig')):
                if not isinstance(body,list):
                    continue
                d = dict(fields(body))
                item = d.get('key', key)
                for prerequisite in d.get('prerequisites',[]):
                    if isinstance(prerequisite,str) and prerequisite in unlocks:
                        unlocks[prerequisite].add((kind,item))
    wanted=set(records)
    wanted.update(item for group in unlocks.values() for _,item in group)
    wanted.update(k for r in records.values() for k in r['swaps'])
    names={}
    for lang in ['english','simp_chinese']:
        table={}
        for p in sorted((root/'localisation'/lang).rglob('*.yml')):
            for key,val in re.findall(r'^\s*([\w.-]+):\d*\s*"([^"\n]*)"',p.read_text(encoding='utf-8-sig'),re.M):
                if key in wanted or key.startswith('tech_'): table[key]=val
        for key,name in list(table.items()):
            table[key]=re.sub(r'\$([\w.-]+)\$',lambda m:table.get(m[1],m[0]),name)
        names[lang]=table
    for key,r in records.items():
        r['unlocks']=[{'kind':kind,'key':item,'label':names['simp_chinese'].get(item,names['english'].get(item,item))} for kind,item in sorted(unlocks[key])]
        r['name_en']=names['english'].get(key,key)
        r['name']=names['simp_chinese'].get(key,r['name_en'])
        r['swaps']=[names['simp_chinese'].get(k,names['english'].get(k,k)) for k in r['swaps']]
    release=json.loads((root/'launcher-settings.json').read_text(encoding='utf-8-sig'))['version']
    args.output.write_text(json.dumps({'version':release,'source':'Stellaris game definitions','files':{k:hashlib.sha256(v).hexdigest() for k,v in files.items()},'techs':list(records.values())},ensure_ascii=False),encoding='utf8')
    print(release,len(records),'technologies from',len(files),'files')
if __name__=='__main__':
    main()
