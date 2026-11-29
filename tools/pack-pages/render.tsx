import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import locales from "./inventory-locales.json";
import { inventoryFile, type Locale } from "./Inventory";
import { Directory } from "./Directory";
import { Gaia } from "./Gaia";
import { Mpcorb } from "./Mpcorb";
import { Sbdb } from "./Sbdb";
import { Inventory } from "./Inventory";

export async function renderPages(root: string) {
  const catalog = JSON.parse(
    await readFile(resolve(root, "solar/sbdb/catalog.json"), "utf8"),
  );
  async function emit(
    path: string,
    lang: string,
    title: string,
    style: string,
    script: string,
    main: React.ReactNode,
  ) {
    const css = await readFile(resolve("tools/pack-pages", style), "utf8");
    const page = (
      <html lang={lang}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <style>{css}</style>
        </head>
        <body>
          {main}
          <script type="module" src={script} />
        </body>
      </html>
    );
    await writeFile(
      resolve(root, path),
      "<!doctype html>\n" + renderToStaticMarkup(page) + "\n",
    );
  }
  await emit(
    "index.html",
    "en",
    "Content packs · Orbcraft Studio",
    "directory.css",
    "./browse.mjs",
    <Directory />,
  );
  await emit(
    "solar/gaia/index.html",
    "en",
    "Gaia DR3 ? Orbcraft",
    "gaia.css",
    "catalog.mjs",
    <Gaia />,
  );
  await emit(
    "solar/mpcorb/index.html",
    "en",
    "MPCORB asteroid lookup",
    "mpcorb.css",
    "./browse.mjs",
    <Mpcorb />,
  );
  await emit(
    "solar/sbdb/index.html",
    "en",
    "Solar · JPL small bodies",
    "sbdb.css",
    "./browse.mjs",
    <Sbdb bodies={catalog.bodies} />,
  );
  for (const lang of Object.keys(locales) as Locale[])
    await emit(
      "solar/inventory/" + inventoryFile(lang),
      lang,
      locales[lang].title,
      "inventory.css",
      "./browse.mjs",
      <Inventory lang={lang} />,
    );
}
