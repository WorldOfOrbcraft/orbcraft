import React from "react";
import { EnginesPage } from "./engines.tsx";
import { GasPage } from "./gas.tsx";
import { HostPage } from "./host.tsx";

export const pages = {
  orbits: {
    title: "Orbcraft · 日食观测台",
    lang: "zh-CN",
    entry: "/demo/orbits.ts",
    css: "/demo/pages/orbits.css",
    body: <main id="observatory" />,
  },
  editing: {
    title: "Orbcraft · 矢量编辑",
    lang: "zh-CN",
    entry: "/demo/editing.ts",
    body: <div />,
  },
  engines: {
    title: "Orbcraft · Engine Modules",
    lang: "zh-CN",
    entry: "/demo/engines.ts",
    body: <EnginesPage />,
  },
  gas: {
    title: "Orbcraft Gas Planets",
    lang: "en",
    entry: "/demo/gas.ts",
    css: "/demo/pages/gas.css",
    body: <GasPage />,
  },
  graph: {
    title: "Orbcraft · 图谱",
    lang: "zh-CN",
    entry: "/demo/graph.tsx",
    body: <div id="root" />,
  },
  host: {
    title: "Orbcraft host composition",
    lang: "zh-CN",
    entry: "/demo/host.ts",
    css: "/demo/pages/host.css",
    body: <HostPage />,
  },
  index: {
    title: "Orbcraft · 星球画布",
    lang: "zh-CN",
    entry: "/demo/main.tsx",
    body: <div id="root" />,
  },
  studio: {
    title: "Orbcraft Studio",
    lang: "zh-CN",
    entry: "/demo/studio.tsx",
    body: <div id="root" />,
  },
  thematic: {
    title: "Orbcraft · 专题图层",
    lang: "zh-CN",
    entry: "/demo/thematic.tsx",
    body: <div id="root" />,
  },
};
