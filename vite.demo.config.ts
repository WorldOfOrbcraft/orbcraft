import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { pageInputs, showcasePages } from "./demo/pages/entries.tsx";

export default defineConfig({
  plugins: [showcasePages(), react()],
  build: {
    outDir: "demo-dist",
    rollupOptions: {
      input: pageInputs,
    },
  },
});
