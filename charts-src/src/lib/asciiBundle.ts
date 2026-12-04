import { transform as esbuildTransform } from "esbuild";
import type { Plugin } from "vitest/config";

export const BUNDLE_HEADER =
  "/* Bklit UI chart components (bklit/bklit-ui@76299da6981e), React, Motion and d3: licence notices in THIRD-PARTY-LICENSES.txt; site integration: Apache-2.0 */\n";

export function chartsBundleFileName(): string {
  return "bklit-charts.mjs";
}

export function escapeNonAscii(code: string): string {
  let out = "";
  for (let i = 0; i < code.length; i += 1) {
    const codeUnit = code.charCodeAt(i);
    out += codeUnit < 0x80 ? code.charAt(i) : `\\u${codeUnit.toString(16).padStart(4, "0")}`;
  }
  return out;
}

export function assertAsciiOnly(code: string, fileName: string): void {
  for (let i = 0; i < code.length; i += 1) {
    if (code.charCodeAt(i) > 0x7f) {
      throw new Error(`Non-ASCII codepoint emitted in ${fileName}`);
    }
  }
}

export function asciiBundlePlugin(): Plugin {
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
