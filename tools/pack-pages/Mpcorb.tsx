import React from "react";
export function Mpcorb() {
  return (
    <main>
      <h1>MPCORB asteroid lookup</h1>
      <p lang="zh">MPCORB 小行星查询</p>
      <p>
        1,561,171 records from Solar's pinned MPCORB release. Search by exact
        identifier.
      </p>
      <p lang="zh">
        数据来自 Solar 锁定的 MPCORB 发布版本，共 1,561,171
        条记录。请输入完整编号。
      </p>
      <form>
        <label htmlFor="query">Identifier / 编号</label>
        <input id="query" required maxLength={32} placeholder="433, 2024 YR4" />
        <select aria-label="Identifier type / 编号类型">
          <option value="primary">
            Number or designation / 编号或临时编号
          </option>
          <option value="packed">Packed designation / 压缩编号</option>
        </select>
        <button disabled>Search / 查询</button>
      </form>
      <p role="status"></p>
      <section aria-label="Results / 查询结果"></section>
      <p>
        <a href="provenance.json">Provenance / 来源</a> ·{" "}
        <a href="comparison.json">JPL comparison / JPL 对比</a>
      </p>
    </main>
  );
}
