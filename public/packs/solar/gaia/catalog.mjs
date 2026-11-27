const byId = id => document.getElementById(id);
const query = byId("query");
const field = byId("field");
const status = byId("status");
const prev = byId("prev");
const next = byId("next");
const body = byId("body");
const pageSize = 50;

async function load(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path + ": HTTP " + response.status);
  return response.json();
}

function tableRow(parent, tag, values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement(tag);
    if (tag === "th") cell.scope = "col";
    cell.textContent = value ?? "—";
    row.append(cell);
  }
  parent.append(row);
}

try {
  const [manifest, sources] = await Promise.all([load("./manifest.json"), load("./sources.json")]);
  for (const [index, view] of manifest.fields.entries()) {
    field.add(new Option(view.id + " (" + view.rows + ")", index));
  }
  tableRow(byId("headers"), "th", manifest.columns);
  let page = 0;
  let matches = sources;

  function render() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, matches.length);
    status.textContent = (matches.length ? start + 1 : 0) + "–" + end + " / " +
      matches.length.toLocaleString() + " matching sources / 匹配源";
    prev.disabled = page === 0;
    next.disabled = end === matches.length;
    body.replaceChildren();
    for (const row of matches.slice(start, end)) {
      const indices = row.at(-1);
      tableRow(body, "td", [...row.slice(0, -1), indices.map(i => manifest.fields[i].id).join(", ")]);
    }
  }

  function filter() {
    const prefix = query.value.trim();
    matches = sources.filter(row => row[0].startsWith(prefix) &&
      (field.value === "" || row.at(-1).includes(Number(field.value))));
    page = 0;
    render();
  }

  query.addEventListener("input", filter);
  field.addEventListener("change", filter);
  prev.addEventListener("click", () => { page -= 1; render(); });
  next.addEventListener("click", () => { page += 1; render(); });
  render();
} catch (error) {
  status.textContent = "Could not load Gaia data / 无法加载 Gaia 数据 (" + error.message + ")";
}

