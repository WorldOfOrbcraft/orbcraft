import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { graphViewport, type GraphScene } from "../src/graph";
import {
  file,
  row,
  searchCatalogue,
  preloadAncestors,
  type Catalogue,
  type Row,
} from "./graph-data";
import "./graph.css";

const settings = [
  ["density", "标签密度", "labelDensity", 0, 2, 0.1, 1],
  ["radius", "节点大小", "nodeRadius", 2, 9, 1, 4],
  ["opacity", "连线强度", "edgeOpacity", 0, 1, 0.05, 0.4],
] as const;
function Explorer() {
  const canvas = useRef<HTMLCanvasElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<Awaited<ReturnType<typeof graphViewport>>>();
  const [catalogue, setCatalogue] = useState<Catalogue>();
  const [rows, setRows] = useState(new Map<number, Row>()),
    [loaded, setLoaded] = useState(new Map<number, number>());
  const [query, setQuery] = useState(""),
    [selected, select] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ id: number } | null>(null);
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
    graphViewport(canvas.current!, select)
      .then((v) => {
        if (!active) {
          v.dispose();
          return;
        }
        mounted = v;
        setView(v);
      })
      .catch(report);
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
    return () => {
      active = false;
      mounted?.dispose();
    };
  }, []);
  useEffect(() => {
    view?.setAppearance(appearance);
  }, [view, appearance]);
  const scene = useMemo<GraphScene | undefined>(
    () =>
      catalogue
        ? {
            tree: true,
            nodes: [...rows]
              .sort(([a], [b]) => a - b)
              .map(([id, r]) => ({ id, label: r[1], parent: r[3] })),
          }
        : undefined,
    [catalogue, rows],
  );
  useEffect(() => {
    if (view && scene) {
      view.setScene(scene);
      if (rows.size === catalogue?.roots) view.fit();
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
  const taxon = selected === null ? undefined : rows.get(selected);
  const status = catalogue
    ? catalogue.release +
      " · " +
      catalogue.count.toLocaleString() +
      " 个分类节点"
    : "正在读取目录…";
  return (
    <>
      <header>
        <a className="brand" href="/">
          ◉ Orbcraft
        </a>
      </header>
      <main>
        <aside className="library">
          <h1>生命分类图谱</h1>
          <p id="status" role="status">
            {error || status}
          </p>
          <input
            id="query"
            ref={input}
            type="search"
            aria-label="搜索节点"
            placeholder="输入学名，例如 Homo sapiens"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
            }}
          />
          <div id="results" aria-label="节点索引">
            {hits.map(([name, id]) => (
              <button key={id} onClick={() => void reveal(id).catch(report)}>
                {name}
              </button>
            ))}
            {catalogue && q && !hits.length ? "无匹配节点" : null}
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
              onClick={() => view?.fit()}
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
              </>
            )}
          </section>
        </section>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Explorer />);
