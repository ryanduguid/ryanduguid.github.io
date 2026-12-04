// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { NOTICES_FILE_NAME, bundledPackages, licenceNoticesPlugin, readNotice, renderNotices } from "./licenceNotices";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("licenceNotices", () => {
  it("names each package in the module ids once, innermost folder first", () => {
    expect(
      bundledPackages([
        "/r/node_modules/react/index.js",
        "C:\\r\\node_modules\\react\\cjs\\react.js",
        "/r/node_modules/@scope/pkg/dist/a.js",
        "/r/node_modules/outer/node_modules/inner/b.js",
        "/r/src/index.tsx",
      ]),
    ).toEqual(["@scope/pkg", "inner", "react"]);
  });

  it("reads the version and the licence text of an installed package", () => {
    const notice = readNotice(rootDir, "clsx");
    expect(notice.name).toBe("clsx");
    expect(notice.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(notice.text).toContain("Permission is hereby granted");
  });

  it("refuses a package with no licence file", () => {
    const temp = mkdtempSync(path.join(tmpdir(), "notices-"));
    mkdirSync(path.join(temp, "node_modules/bare"), { recursive: true });
    writeFileSync(path.join(temp, "node_modules/bare/package.json"), '{"version":"1.0.0"}');
    expect(() => readNotice(temp, "bare")).toThrow("No licence file in bare");
  });

  it("renders every notice under a heading, with LF line ends", () => {
    const text = renderNotices([{ name: "a", version: "1.0.0", text: "Licence A\r\nline" }]);
    expect(text).toContain("a 1.0.0");
    expect(text).toContain("Licence A\nline");
    expect(text).not.toContain("\r");
  });

  it("emits the Bklit notice and each bundled package's notice as one asset", () => {
    const emitFile = vi.fn();
    const generate = licenceNoticesPlugin(rootDir).generateBundle as unknown as (
      this: { emitFile: typeof emitFile },
      options: unknown,
      bundle: Record<string, unknown>,
    ) => void;
    generate.call(
      { emitFile },
      {},
      {
        chunk: { type: "chunk", modules: { [`${rootDir}/node_modules/clsx/dist/clsx.mjs`]: {} } },
        css: { type: "asset" },
      },
    );
    const [call] = emitFile.mock.calls[0] as [{ type: string; fileName: string; source: string }];
    expect(call.fileName).toBe(NOTICES_FILE_NAME);
    expect(call.source).toContain("Bklit UI chart components");
    expect(call.source).toContain("uixmat");
    expect(call.source).toContain("clsx ");
  });
});
