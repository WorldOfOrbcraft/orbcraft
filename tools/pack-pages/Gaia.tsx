import React from "react";
export function Gaia() {
  return (
    <main>
      <h1>Gaia DR3 source catalogue</h1>
      <p lang="zh-Hans">按 Gaia DR3 源编号或视场查询。</p>
      <p>
        ICRS · J2016.0 TCB · Magnitude-limited snapshots / 有星等限制的视场快照
      </p>
      <p>
        <a href="README.md">Field guide / 字段说明</a> ·{" "}
        <a href="manifest.json">Provenance and coverage / 来源与覆盖</a> ·{" "}
        <a href="sources.json" download>
          Download JSON / 下载数据
        </a>
      </p>
      <label>
        Source ID prefix / 源编号前缀{" "}
        <input id="query" inputMode="numeric" autoComplete="off" />
      </label>
      <label>
        Field / 视场{" "}
        <select id="field">
          <option value="">All / 全部</option>
        </select>
      </label>
      <p id="status" role="status">
        Loading / 正在加载
      </p>
      <nav>
        <button id="prev" disabled>
          Previous / 上一页
        </button>
        <button id="next" disabled>
          Next / 下一页
        </button>
      </nav>
      <section tabIndex={0} aria-label="Gaia data">
        <table>
          <thead id="headers"></thead>
          <tbody id="body"></tbody>
        </table>
      </section>
      <p>
        Data from ESA Gaia, processed by DPAC. / 数据来自 ESA Gaia，由 DPAC
        处理。
        <a href="https://gea.esac.esa.int/archive/">ESA Gaia Archive</a>
      </p>
    </main>
  );
}
