import React from "react";

export function EnginesPage() {
  return (
    <>
      <main
        style={{
          fontFamily: "system-ui",
          color: "#e3e8eb",
          background: "#101f2b",
          minHeight: "100vh",
          padding: "24px",
        }}
      >
        <h1>Orbcraft · 可选引擎</h1>
        <p>
          各引擎按自身能力接入。地理适配默认使用地球；程序星球不冒充科学高程。
        </p>
        <select id="engine" aria-label="可选引擎">
          <option value="maplibre">MapLibre · 地球球面</option>
          <option value="cesium">Cesium · 自定义球体</option>
          <option value="openglobus">OpenGlobus · 自定义球体</option>
          <option value="itowns">iTowns · 地球球面</option>
          <option value="itowns-planar">iTowns · 区域平面</option>
          <option value="three-globe">Orbcraft Globe · 点线面</option>
          <option value="procedural">Orbcraft Canvas · 程序星球</option>
        </select>
        <select id="quality" aria-label="引擎画质" defaultValue="balanced">
          <option value="performance">性能优先</option>
          <option value="balanced">均衡</option>
          <option value="quality">高画质</option>
        </select>
        <button id="camera">改变相机</button>
        <button id="vectors">切换示例图层</button>
        <p id="status" role="status">
          加载中
        </p>
        <div
          id="engine-host"
          style={{
            width: "100%",
            height: "65vh",
            position: "relative",
            overflow: "hidden",
          }}
        ></div>
        <a href="/studio.html" style={{ color: "#e0bf8a" }}>
          返回 Studio
        </a>
      </main>
    </>
  );
}
