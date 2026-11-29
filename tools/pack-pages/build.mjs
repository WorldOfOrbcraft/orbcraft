import { createServer } from "vite";
import { resolve } from "node:path";

const root = resolve(process.argv[2] ?? "public/packs");
const compiler = await createServer({
  configFile: false,
  publicDir: false,
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const { renderPages } = await compiler.ssrLoadModule(
    "/tools/pack-pages/render.tsx",
  );
  await renderPages(root);
} finally {
  await compiler.close();
}
