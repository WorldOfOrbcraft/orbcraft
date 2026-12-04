import React from "react";

export function StellarisPage() {
  return (
    <>
      <header>
        <label>
          天体 <select id="body"></select>
        </label>
        <label>
          画质{" "}
          <select id="quality" defaultValue="balanced">
            <option value="performance">性能</option>
            <option value="balanced">均衡</option>
            <option value="quality">高画质</option>
          </select>
        </label>
        <a href="/studio.html">地表编辑器</a>
        <a href="/stellaris.html?pack=stellaris">打开 Orbcraft 资源包</a>
        <a href="/packs/stellaris/stellaris.orbcraft.zip" download>下载 Orbcraft 资源包</a>
        <a href="/graph.html?view=tech">科技依赖图</a>
        <label>本机表面包 <input id="surface-pack" type="file" accept=".json" /></label>
        <label id="surface-choice" hidden>表面变体 <select id="surface-variant" /></label>
        <output id="surface-status" aria-live="polite" />
        <span id="library-controls" hidden>
          <label>搜索全部模型 <input id="library-search" type="search" /></label>
          <label>模型 <select id="library-model" /></label>
          <label>动画 <select id="library-animation" /></label>
          <a id="library-download" download>下载原始模型</a>
          <details>
            <summary>查找原始资源</summary>
            <label>文件路径 <input id="asset-search" type="search" placeholder="例如 localisation 或 .anim" /></label>
            <output id="asset-count" />
            <select id="asset-results" aria-label="资源文件" />
            <a id="asset-download" download>保存文件</a>
          </details>
        </span>
      </header>
      <canvas aria-label="Stellaris 天体预览"></canvas>
    </>
  );
}
