import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { asciiBundlePlugin, chartsBundleFileName } from "./src/lib/asciiBundle";
import { licenceNoticesPlugin } from "./src/lib/licenceNotices";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), asciiBundlePlugin(), licenceNoticesPlugin(rootDir)],
  define: process.env.VITEST
    ? undefined
    : {
        "process.env.NODE_ENV": '"production"',
      },
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
  build: {
    outDir: path.resolve(rootDir, "../assets/charts"),
    emptyOutDir: false,
    cssCodeSplit: false,
    sourcemap: false,
    minify: false,
    lib: {
      entry: path.resolve(rootDir, "src/index.tsx"),
      formats: ["es"],
      fileName: chartsBundleFileName,
      cssFileName: "bklit-charts",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: false,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: ["src/bklit/**", "src/**/*.test.ts", "src/**/*.test.tsx"],
      thresholds: {
        lines: 100,
      },
    },
  },
});
