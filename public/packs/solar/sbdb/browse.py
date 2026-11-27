"""Build the offline-capable bilingual catalog page from catalog.json."""
from html import escape
import json
from pathlib import Path

root = Path(__file__).resolve().parent
catalog = json.loads((root / "catalog.json").read_bytes())


def show(value):
    return escape(str(value)) if value not in (None, "") else "—"


def body(record):
    headings = ("Field 字段", "Value 原值", "Unit 单位", "1σ", "Reference 依据", "Notes 备注")
    columns = ("name", "value", "units", "sigma", "ref", "notes")
    table = "".join(
        "<tr>" + "".join(f"<td>{show(parameter.get(key))}</td>" for key in columns) + "</tr>"
        for parameter in record["parameters"]
    )
    title = f'{record["name"]} · {record["designation"]} · SPK {record["jpl"]["spkid"]}'
    return f"""<details>
<summary>{show(title)}</summary>
<p>{show(record['jpl']['fullname'].strip())} · {show(record['retrievedAt'])}
· Solar NAIF {show(record['naifId'])}
· <a href="{show(record['raw'])}">Raw JSON 原始记录</a>
· <a href="{show(record['url'])}">JPL API</a></p>
<div class="table"><table><thead><tr>{''.join(f'<th scope="col">{h}</th>' for h in headings)}</tr></thead>
<tbody>{table}</tbody></table></div>
<p>Not reported by SBDB / SBDB 未提供：{show(', '.join(record['notReported']))}</p>
</details>"""


page = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Solar · JPL small bodies</title>
<style>
body{margin:0;background:#0b1320;color:#e8edf5;font:16px/1.55 system-ui,sans-serif}
main{max-width:68rem;margin:auto;padding:3rem 1.2rem}
h1{line-height:1.15;font-size:clamp(2rem,6vw,3.6rem);margin:0 0 1rem}
a{color:#a6dcff} p{max-width:75ch}
input{display:block;box-sizing:border-box;width:100%;max-width:34rem;padding:.6rem;color:inherit;
background:#162336;border:1px solid #7992ad;border-radius:.35rem;font:inherit}
details{padding:.65rem 0;border-bottom:1px solid #34465d}
summary{cursor:pointer;font-weight:600}
.table{overflow:auto}table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:.45rem;border-bottom:1px solid #34465d;vertical-align:top;overflow-wrap:anywhere}
</style></head><body><main>
<h1>JPL small bodies<br><span lang="zh-Hans">小天体物理参数</span></h1>
<p>172 asteroids and 2 comets from Orbcraft’s Solar inventory. Expand a body for source values and provenance.</p>
<p lang="zh-Hans">涵盖 Orbcraft 太阳系清单中的 172 个小行星类条目及 2 颗彗星。展开条目可查看原值与来源。</p>
<p><a href="README.md">English notes</a> · <a href="README.zh-Hans.md">中文说明</a> · <a href="catalog.json">JSON</a></p>
<label for="search">Search by name, designation or SPK ID / 按名称、编号或 SPK ID 搜索</label>
<input id="search" type="search">
<p id="count" role="status">174 / 174</p>
""" + "\n".join(map(body, catalog["bodies"])) + """
<script>
const search = document.getElementById('search');
const bodies = Array.from(document.querySelectorAll('details'));
search.addEventListener('input', () => {
  const query = search.value.trim().toLowerCase();
  let shown = 0;
  for (const body of bodies) {
    body.hidden = !body.querySelector('summary').textContent.toLowerCase().includes(query);
    if (!body.hidden) shown++;
  }
  document.getElementById('count').textContent = shown + ' / ' + bodies.length;
});
</script></main></body></html>
"""
(root / "index.html").write_text(page, encoding="utf-8")
