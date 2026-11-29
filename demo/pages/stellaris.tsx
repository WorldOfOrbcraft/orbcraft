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
        <a href="/graph.html?view=tech">科技依赖图</a>
      </header>
      <canvas aria-label="Stellaris 天体预览"></canvas>
    </>
  );
}
