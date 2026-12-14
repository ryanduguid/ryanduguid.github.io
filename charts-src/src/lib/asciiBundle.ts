import { transform as esbuildTransform } from "esbuild";
import type { Plugin } from "vitest/config";

export const BUNDLE_HEADER =
  "/* Bklit UI chart components (bklit/bklit-ui@76299da6981e), React, Motion and d3: licence notices in THIRD-PARTY-LICENSES.txt; site integration: Apache-2.0 */\n";

export function escapeNonAscii(code: string): string {
  let out = "";
  for (let i = 0; i < code.length; i += 1) {
    const codeUnit = code.charCodeAt(i);
    out += codeUnit < 0x80 ? code.charAt(i) : `\\u${codeUnit.toString(16).padStart(4, "0")}`;
  }
  return out;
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
        item.code = `${BUNDLE_HEADER}${asciiBody}`;
      }
    },
  };
}
