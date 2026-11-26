import { defineConfig } from "vite";

// Relative base so the build works under a GitHub Pages project path. Two pages: the map and the metrics.
export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: { map: "index.html", metrics: "metrics.html" },
    },
  },
});
