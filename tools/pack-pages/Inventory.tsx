import React from "react";
import locales from "./inventory-locales.json";
import { Fragment } from "react";
export type Locale = keyof typeof locales;
export function inventoryFile(lang: Locale) {
  return lang === "en" ? "index.html" : "index." + lang + ".html";
}
function Languages({ lang }: { lang: Locale }) {
  const names = {
    en: "English",
    "zh-Hans": "简体中文",
    es: "Español",
    ja: "日本語",
  };
  return (
    <nav id="languages" aria-label="Language">
      {(Object.keys(names) as Locale[]).map((key, i) => (
        <Fragment key={key}>
          {i > 0 ? " · " : ""}
          {lang === key ? (
            names[key]
          ) : (
            <a hrefLang={key} lang={key} href={inventoryFile(key)}>
              {names[key]}
            </a>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
export function Inventory({ lang }: { lang: Locale }) {
  const copy = locales[lang];
  return (
    <main>
      <Languages lang={lang} />
      <h1>{copy.heading}</h1>
      <p>
        <a href={copy.sunHref}>{copy.sun}</a>
      </p>
      <p>
        <a href="../gaia/index.html">{copy.gaia}</a>
      </p>
      <p>{copy.description}</p>
      <form>
        <a href="../sbdb/index.html">{copy.sbdb}</a>
        <a href="../mpcorb/index.html">{copy.mpcorb}</a>
        <label>
          {copy.origin}
          <input id="origin" type="url" />
        </label>
        <label>
          {copy.query}
          <input id="query" type="search" />
        </label>
        <button>{copy.search}</button>
      </form>
      <p>
        <a href={copy.registryHref}>{copy.registry}</a> ·{" "}
        <a data-snapshot-manifest="" href="./snapshot/current.json">
          {copy.snapshot}
        </a>
      </p>
      <label>
        {copy.manifest}
        <input id="manifest" type="file" accept=".json" />
      </label>
      <pre id="provenance" aria-live="polite"></pre>
      <p id="status" role="status"></p>
      <nav aria-label={copy.nav}>
        <button id="previous" disabled>
          {copy.previous}
        </button>
        <button id="next" disabled>
          {copy.next}
        </button>
      </nav>
      <ol id="records"></ol>
      <p>
        <a href="https://github.com/WorldOfOrbcraft/solar/blob/main/docs/all-body-inventory.md">
          {copy.sources}
        </a>
      </p>
    </main>
  );
}
