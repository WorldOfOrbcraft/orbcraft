import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { graphViewport, type GraphScene } from "../src/graph";
import {
  file,
  row,
  searchCatalogue,
  preloadAncestors,
  type Technology,
  type Catalogue,
  type Row,
} from "./graph-data";
import "./graph.css";

const evo = new URLSearchParams(location.search).get("view") === "evo";
const areas: Record<string, string> = {
  physics: "物理学",
  engineering: "工程学",
  society: "社会学",
};
const settings = [
  ["density", "标签密度", "labelDensity", 0, 2, 0.1, 1],
  ["radius", "节点大小", "nodeRadius", 2, 9, 1, 4],
  ["opacity", "连线强度", "edgeOpacity", 0, 1, 0.05, 0.4],
] as const;
function Explorer() {
  const canvas = useRef<HTMLCanvasElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<Awaited<ReturnType<typeof graphViewport>>>();
  const [data, setData] = useState<Technology>(),
    [catalogue, setCatalogue] = useState<Catalogue>();
  const [rows, setRows] = useState(new Map<number, Row>()),
    [loaded, setLoaded] = useState(new Map<number, number>());
  const [query, setQuery] = useState(""),
    [area, setArea] = useState(""),
    [tier, setTier] = useState("");
  const [limit, setLimit] = useState(18),
    [selected, select] = useState<number | null>(null);
  const [neighbor, setNeighbor] = useState<number | null>(null),
    [focus, setFocus] = useState<{ id: number } | null>(null);
  const [error, fail] = useState(""),
    [hits, setHits] = useState<[string, number][]>([]);
  const [appearance, change] = useState(() =>
    Object.fromEntries(
      settings.map(([, , key, , , , value]) => [
        key,
        Number(localStorage.getItem("orbcraft.graph." + key) ?? value),
      ]),
    ),
  );
  const report = (e: unknown) => fail(String(e));
  useEffect(() => {
    let active = true,
      mounted: Awaited<ReturnType<typeof graphViewport>> | undefined;
    graphViewport(canvas.current!, (id) => {
      select(id);
      setNeighbor((previous) => (previous === null ? null : id));
    })
      .then((v) => {
        if (!active) {
          v.dispose();
          return;
        }
        mounted = v;
        setView(v);
      })
      .catch(report);
    if (evo)
      file<Catalogue>("catalogue")
        .then(async (c) => {
          const roots = await Promise.all(
            Array.from({ length: c.roots }, (_, i) => row(i)),
          );
          if (active) {
            setRows(new Map(roots.map((r, i) => [i, r])));
            setCatalogue(c);
          }
        })
        .catch(report);
    else
      file<Technology>("technology")
        .then((d) => {
          if (active) {
            setData(d);
            const first =
              d.nodes.find((n) => n.key === "tech_growth_chamber_1") ??
              d.nodes[0];
            select(first.id);
            setFocus({ id: first.id });
          }
        })
        .catch(report);
    return () => {
      active = false;
      mounted?.dispose();
    };
  }, []);
  useEffect(() => {
    view?.setAppearance(appearance);
  }, [view, appearance]);
  const scope = useMemo(
    () =>
      data?.nodes.filter(
        (n) => (!area || n.area === area) && (!tier || n.tier === Number(tier)),
      ) ?? [],
    [data, area, tier],
  );
  const scene = useMemo<GraphScene | undefined>(() => {
    if (evo)
      return catalogue
        ? {
            tree: true,
            nodes: [...rows]
              .sort(([a], [b]) => a - b)
              .map(([id, r]) => ({ id, label: r[1], parent: r[3] })),
          }
        : undefined;
    if (!data) return;
    if (neighbor !== null) {
      const edges = data.edges.filter(
        ([a, b]) => a === neighbor || b === neighbor,
      );
      const ids = new Set([neighbor, ...edges.flatMap(([a, b]) => [a, b])]);
      return { edges, nodes: data.nodes.filter((n) => ids.has(n.id)) };
    }
    const ids = new Set(scope.map((n) => n.id));
    return {
      nodes: scope,
      edges: data.edges.filter(([a, b]) => ids.has(a) && ids.has(b)),
    };
  }, [catalogue, rows, data, scope, neighbor]);
  useEffect(() => {
    if (view && scene) {
      view.setScene(scene);
      if (!evo || rows.size === catalogue?.roots) view.fit();
    }
  }, [view, scene]);
  useEffect(() => {
    if (view && focus) view.focus(focus.id);
  }, [view, focus]);
  const q = query.trim().toLowerCase();
  useEffect(() => {
    let active = true;
    setHits([]);
    if (catalogue && q)
      searchCatalogue(q, catalogue.pages)
        .then((result) => {
          if (active) setHits(result);
        })
        .catch(report);
    return () => {
      active = false;
    };
  }, [catalogue, q]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "/" && e.target !== input.current) {
        e.preventDefault();
        input.current?.focus();
      }
      if (e.key === "Escape") {
        select(null);
        (document.getElementById("settings") as HTMLDetailsElement).open =
          false;
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  function filter(a: string, t: string) {
    setArea(a);
    setTier(t);
    setNeighbor(null);
    select(null);
    setFocus(null);
    setLimit(18);
  }
  function locate(id: number) {
    const n = data!.nodes[id];
    if (area && area !== n.area) setArea("");
    if (tier && Number(tier) !== n.tier) setTier("");
    if (neighbor !== null) setNeighbor(id);
    select(id);
    setFocus({ id });
  }
  async function reveal(id: number) {
    if (!rows.has(id)) await preloadAncestors(id);
    const path = new Map<number, Row>();
    let p: number | null = id;
    while (p !== null && !rows.has(p)) {
      const r = await row(p);
      path.set(p, r);
      p = r[3];
    }
    if (path.size) setRows((prev) => new Map([...prev, ...path]));
    select(id);
    setFocus({ id });
  }
  async function expand(id: number, r: Row) {
    const start = loaded.get(id) ?? 0,
      end = Math.min(start + 64, r[5]);
    const batch = await Promise.all(
      Array.from({ length: end - start }, async (_, i) => {
        const k = r[4] + start + i;
        return [k, await row(k)] as const;
      }),
    );
    setRows((prev) => new Map([...prev, ...batch]));
    setLoaded((prev) =>
      new Map(prev).set(id, Math.max(end, prev.get(id) ?? 0)),
    );
  }
  const {levels, counts} = useMemo(() => {
    const tiers = new Set<number>()
    const counts = new Map<string, number>()
    for (const node of data?.nodes ?? []) {
      tiers.add(node.tier)
      const key = node.area + '/' + node.tier
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return {levels: [...tiers].sort((a,b) => a-b), counts}
  }, [data])
  const matches = useMemo(
    () =>
      scope.filter((n) =>
        [n.label, n.key, n.english, ...(n.swaps ?? [])].some((s) =>
          s.toLowerCase().includes(q),
        ),
      ),
    [scope, q],
  );
  const tech = selected === null ? undefined : data?.nodes[selected],
    taxon = selected === null ? undefined : rows.get(selected);
  const status = catalogue
    ? catalogue.release +
      " · " +
      catalogue.count.toLocaleString() +
      " 个分类节点"
    : data
      ? data.revision +
        " · " +
        data.nodes.length +
        " 项科技 · " +
        data.edges.length +
        " 条依赖"
      : "正在读取目录…";
  return (
    <>
      <header>
        <a className="brand" href="/">
          ◉ Orbcraft
        </a>
        <nav aria-label="图谱">
          <a href="?view=tech" aria-current={evo ? undefined : "page"}>
            群星科技
          </a>
          <a href="?view=evo" aria-current={evo ? "page" : undefined}>
            生命分类
          </a>
        </nav>
      </header>
      <main>
        <aside className="library">
          <h1>{evo ? "生命分类图谱" : "群星科技依赖"}</h1>
          <p id="status" role="status">
            {error || status}
          </p>
          <input
            id="query"
            ref={input}
            type="search"
            aria-label="搜索节点"
            placeholder={evo ? "输入学名，例如 Homo sapiens" : "科技名称或 ID"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(18);
            }}
          />
          {!evo && (
            <section id="facets">
              <div className="filters">
                <label>
                  研究学科
                  <select
                    id="area"
                    value={area}
                    onChange={(e) => filter(e.target.value, tier)}
                  >
                    <option value="">全部学科</option>
                    {Object.entries(areas).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  等级
                  <select
                    id="tier"
                    value={tier}
                    onChange={(e) => filter(area, e.target.value)}
                  >
                    <option value="">全部等级</option>
                    {levels.map((l) => (
                      <option key={l} value={l}>
                        T{l}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <details className="distribution">
                <summary>按学科与等级浏览</summary>
                <div
                  id="matrix"
                  style={{
                    gridTemplateColumns:
                      "auto repeat(" + levels.length + ",1fr)",
                  }}
                >
                  <span />
                  {levels.map((l) => (
                    <span key={l}>T{l}</span>
                  ))}
                  {Object.entries(areas).map(([a, label]) => (
                    <Fragment key={a}>
                      <span>{label.slice(0, 2)}</span>
                      {levels.map((l) => {
                        const count = counts.get(a + '/' + l) ?? 0;
                        const title =
                          label + " · T" + l + " · " + count + " 项科技";
                        return (
                          <button
                            key={l}
                            title={title}
                            aria-label={title}
                            disabled={!count}
                            style={{
                              background:
                                "rgba(99,175,139," +
                                Math.min(0.7, 0.08 + count / 160) +
                                ")",
                            }}
                            onClick={() => filter(a, String(l))}
                          >
                            {count}
                          </button>
                        );
                      })}
                    </Fragment>
                  ))}
                </div>
              </details>
            </section>
          )}
          <div id="results" aria-label="节点索引">
            {evo
              ? hits.map(([name, id]) => (
                  <button
                    key={id}
                    onClick={() => void reveal(id).catch(report)}
                  >
                    {name}
                  </button>
                ))
              : matches.slice(0, limit).map((n) => (
                  <button
                    key={n.id}
                    data-id={n.id}
                    aria-pressed={n.id === selected}
                    onClick={() => locate(n.id)}
                  >
                    {n.label} · T{n.tier}
                  </button>
                ))}
            {!evo && limit < matches.length && (
              <button onClick={() => setLimit(limit + 30)}>
                继续显示（{limit}/{matches.length}）
              </button>
            )}
            {data && !matches.length
              ? "无匹配科技"
              : catalogue && q && !hits.length
                ? "无匹配节点"
                : null}
          </div>
        </aside>
        <section className="map" aria-label="图谱视口">
          <canvas
            ref={canvas}
            aria-label="交互图谱，方向键平移，加减键缩放，Home 查看全图"
          />
          <div className="tools">
            <button
              id="fit"
              onClick={() => {
                if (!evo) filter("", "");
                view?.fit();
              }}
            >
              全图
            </button>
            <button
              id="minus"
              aria-label="缩小"
              onClick={() => view?.zoom(1 / 1.5)}
            >
              −
            </button>
            <button id="plus" aria-label="放大" onClick={() => view?.zoom(1.5)}>
              ＋
            </button>
            <details id="settings">
              <summary>显示设置</summary>
              <div className="options">
                {settings.map(([id, label, key, min, max, step]) => (
                  <label key={id}>
                    {label}
                    <input
                      {...{ id, min, max, step }}
                      type="range"
                      value={appearance[key]}
                      onChange={(e) => {
                        const v = e.target.valueAsNumber;
                        change({ ...appearance, [key]: v });
                        localStorage.setItem(
                          "orbcraft.graph." + key,
                          String(v),
                        );
                      }}
                    />
                  </label>
                ))}
                <button
                  id="reset"
                  onClick={() =>
                    change(
                      Object.fromEntries(
                        settings.map(([, , key, , , , v]) => {
                          localStorage.removeItem("orbcraft.graph." + key);
                          return [key, v];
                        }),
                      ),
                    )
                  }
                >
                  恢复默认
                </button>
              </div>
            </details>
          </div>
          <section id="detail" aria-live="polite">
            {selected !== null && (
              <>
                <button
                  className="close"
                  aria-label="关闭详情"
                  onClick={() => select(null)}
                >
                  ×
                </button>
                {taxon && (
                  <>
                    <h2>{taxon[1]}</h2>
                    <p>
                      {taxon[2]} · COL {taxon[0]} · {taxon[5]} 个直接子类群
                    </p>
                    {(loaded.get(selected) ?? 0) < taxon[5] && (
                      <button
                        onClick={() =>
                          void expand(selected, taxon).catch(report)
                        }
                      >
                        展开子类群（{loaded.get(selected) ?? 0}/{taxon[5]}）
                      </button>
                    )}
                  </>
                )}
                {tech && (
                  <>
                    <h2>{tech.label}</h2>
                    <p>
                      {tech.english} · {areas[tech.area]} / {tech.category} · T
                      {tech.tier} · 成本 {tech.cost}
                    </p>
                    <button
                      onClick={() => {
                        setNeighbor(neighbor === null ? selected : null);
                        setFocus({ id: selected });
                      }}
                    >
                      {neighbor === null ? "只看相邻科技" : "恢复完整网络"}
                    </button>
                    <small>
                      {[
                        tech.rare ? "稀有" : "",
                        tech.repeatable ? "可重复" : "",
                        ...tech.swaps,
                        tech.key,
                        tech.sourceFile?.split("/").pop(),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    {data!.edges
                      .filter(([a, b]) => a === selected || b === selected)
                      .map(([a, b, g]) => {
                        const next = a === selected ? b : a;
                        return (
                          <button
                            key={[a, b, g].join("/")}
                            onClick={() => locate(next)}
                          >
                            {a === selected
                              ? "解锁"
                              : g
                                ? "任选组 " + g
                                : "必需前置"}{" "}
                            · {data!.nodes[next].label}
                          </button>
                        );
                      })}
                    {!!tech.unlocks?.length && (
                      <details>
                        <summary>
                          所需此科技的项目 · {tech.unlocks.length}
                        </summary>
                        {tech.unlocks.map((u) => (
                          <small key={u.kind + "/" + u.key}>
                            {u.label} · {u.kind}
                          </small>
                        ))}
                      </details>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </section>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Explorer />);
