import React from "react";
export function Directory() {
  return (
    <main>
      <h1>Content packs · 内容包</h1>
      <p>
        Download a project, then open it in <a href="../studio.html">Studio</a>{" "}
        under 保存与加载 → 打开项目。选择语言后，下载项目即可导入。
      </p>
      <label>
        Project language · 项目语言 <select id="language"></select>
      </label>
      <p id="status" role="status"></p>
      <div id="list"></div>
      <p>
        <a href="solar/inventory/index.html">Solar source catalogues</a> ·{" "}
        <a href="solar/inventory/index.zh-Hans.html">天体来源目录</a>
      </p>
    </main>
  );
}
