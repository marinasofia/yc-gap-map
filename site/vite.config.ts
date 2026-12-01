import { defineConfig } from "vite";

// Relative base so the build works under a GitHub Pages project path. Pages: the explorer, the
// metrics, and the classic map with every layer.
export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: { map: "index.html", metrics: "metrics.html", classic: "classic.html" },
    },
  },
});
