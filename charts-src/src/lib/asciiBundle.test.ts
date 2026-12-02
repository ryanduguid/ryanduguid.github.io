// @vitest-environment node
import { describe, expect, it } from "vitest";
import { BUNDLE_HEADER, asciiBundlePlugin, assertAsciiOnly, chartsBundleFileName, escapeNonAscii } from "./asciiBundle";

describe("asciiBundle", () => {
  it("returns the canonical ES module bundle filename", () => {
    expect(chartsBundleFileName()).toBe("bklit-charts.mjs");
  });
  it("escapes non-ASCII code points to \\uXXXX escapes", () => {
    expect(escapeNonAscii("const dash = '\u2014';")).toBe("const dash = '\\u2014';");
    expect(escapeNonAscii("ascii")).toBe("ascii");
  });

  it("verifies ASCII-only text and throws on non-ASCII code points", () => {
    expect(() => {
      assertAsciiOnly("const ok = 1;", "ok.mjs");
    }).not.toThrow();
    expect(() => {
      assertAsciiOnly("const bad = '\u2014';", "bad.mjs");
    }).toThrow(/Non-ASCII codepoint emitted in bad\.mjs/);
  });

  it("minifies and prefixes only .mjs chunk entries cleanly", async () => {
    const plugin = asciiBundlePlugin();
    const generate = plugin.generateBundle as unknown as (
      options: unknown,
      bundle: Record<string, Record<string, unknown>>
    ) => Promise<void>;
    const bundle: Record<string, Record<string, unknown>> = {
      css: { type: "asset", fileName: "bklit-charts.css", source: "/* keep */" },
      other: { type: "chunk", fileName: "other.js", code: "const x = 1;" },
      chunk: {
        type: "chunk",
        fileName: "bklit-charts.mjs",
        code: "export const greeting = 'A\\u2014B';\nexport const n = 1 + 2;\n",
      },
    };
    await generate.call({}, {}, bundle);
    expect(bundle.css.source).toBe("/* keep */");
    expect(bundle.other.code).toBe("const x = 1;");
    const emitted = String(bundle.chunk.code);
    expect(emitted.startsWith(BUNDLE_HEADER)).toBe(true);
    expect(() => {
      assertAsciiOnly(emitted, "bklit-charts.mjs");
    }).not.toThrow();
  });
});
