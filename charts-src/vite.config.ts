import { transform as esbuildTransform } from "esbuild";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

const BUNDLE_HEADER =
  "/* Bklit UI chart components: MIT (bklit/bklit-ui@76299da6981e); site integration: Apache-2.0 */\n";

function escapeNonAscii(code: string): string {
  let out = "";
  for (let i = 0; i < code.length; i += 1) {
    const codeUnit = code.charCodeAt(i);
    out += codeUnit < 0x80 ? code.charAt(i) : `\\u${codeUnit.toString(16).padStart(4, "0")}`;
  }
  return out;
}

function assertAsciiOnly(code: string, fileName: string): void {
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) > 0x7f) {
      throw new Error(`Non-ASCII codepoint emitted in ${fileName}`);
    }
  }
}

function asciiBundlePlugin(): Plugin {
  return {
    name: "duguid-ascii-bundle",
    enforce: "post",
    async generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.fileName.endsWith(".mjs")) {
          continue;
        }
        const minified = await esbuildTransform(item.code, {
          loader: "js",
          format: "esm",
          minify: true,
          charset: "ascii",
          legalComments: "none",
        });
        const asciiBody = escapeNonAscii(minified.code);
        await esbuildTransform(asciiBody, { loader: "js", format: "esm" });
        assertAsciiOnly(asciiBody, item.fileName);
        item.code = `${BUNDLE_HEADER}${asciiBody}`;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), asciiBundlePlugin()],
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
      fileName: () => "bklit-charts.mjs",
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
      exclude: ["src/bklit/**", "src/lib/utils.ts", "src/**/*.test.ts", "src/**/*.test.tsx"],
      thresholds: {
        lines: 100,
      },
    },
  },
});
