import React from "react";
import { Body, type SmallBody } from "./small-body";
export function Sbdb({ bodies }: { bodies: SmallBody[] }) {
  return (
    <main>
      <h1>
        JPL small bodies
        <br />
        <span lang="zh-Hans">小天体物理参数</span>
      </h1>
      <p>
        {bodies.filter((b) => b.kind === "asteroid").length} asteroids and{" "}
        {bodies.filter((b) => b.kind === "comet").length} comets from Orbcraft’s
        Solar inventory. Expand a body for source values and provenance.
      </p>
      <p lang="zh-Hans">
        涵盖 Orbcraft 太阳系清单中的{" "}
        {bodies.filter((b) => b.kind === "asteroid").length} 个小行星类条目及{" "}
        {bodies.filter((b) => b.kind === "comet").length}{" "}
        颗彗星。展开条目可查看原值与来源。
      </p>
      <p>
        <a href="README.md">English notes</a> ·{" "}
        <a href="README.zh-Hans.md">中文说明</a> ·{" "}
        <a href="catalog.json">JSON</a>
      </p>
      <label htmlFor="search">
        Search by name, designation or SPK ID / 按名称、编号或 SPK ID 搜索
      </label>
      <input id="search" type="search" />
      <p id="count" role="status">
        {bodies.length} / {bodies.length}
      </p>
      {bodies.map((body) => (
        <Body key={body.naifId} body={body} />
      ))}
    </main>
  );
}
