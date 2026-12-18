import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { pages } from "./routes.tsx";

const documents = new Map(
  Object.entries(pages).map(([name, page]) => {
    const markup = renderToStaticMarkup(
      <html lang={page.lang}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{page.title}</title>
          {"css" in page && <link rel="stylesheet" href={page.css} />}
        </head>
        <body>
          {page.body}
          <script type="module" src={page.entry} />
        </body>
      </html>,
    );
    return [
      resolve(name + ".html").replaceAll("\\", "/"),
      "<!doctype html>" + markup,
    ];
  }),
);

export const pageInputs = [...documents.keys()];

export function showcasePages(): Plugin {
  return {
    name: "orbcraft-showcase-pages",
    enforce: "pre",
    resolveId(id) {
      if (documents.has(id)) return id;
    },
    load(id) {
      return documents.get(id);
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = new URL(request.url ?? "/", "http://localhost").pathname;
        const route = path === "/" ? "/index.html" : path;
        const document = documents.get(
          resolve("." + route).replaceAll("\\", "/"),
        );
        if (!document) return next();
        try {
          const html = await server.transformIndexHtml(route, document);
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.end(html);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
