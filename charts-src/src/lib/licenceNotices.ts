import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vitest/config";

export const NOTICES_FILE_NAME = "THIRD-PARTY-LICENSES.txt";

export interface Notice {
  name: string;
  version: string;
  text: string;
}

/** The package each rollup module id sits in, innermost node_modules folder first, sorted and unique. */
export function bundledPackages(moduleIds: Iterable<string>): string[] {
  const names = new Set<string>();
  for (const id of moduleIds) {
    const matches = [...id.replace(/\\/g, "/").matchAll(/\/node_modules\/((?:@[^/]+\/)?[^/]+)(?=\/)/g)];
    const last = matches.at(-1);
    if (last?.[1]) {
      names.add(last[1]);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b, "en"));
}

/** One bundled package's name, version and licence text, read from its folder under `node_modules`. */
export function readNotice(rootDir: string, name: string): Notice {
  const folder = path.join(rootDir, "node_modules", name);
  const { version } = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")) as { version: string };
  const file = readdirSync(folder).find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry));
  if (!file) {
    throw new Error(`No licence file in ${name}`);
  }
  return { name, version, text: readFileSync(path.join(folder, file), "utf8").trim() };
}

export function renderNotices(notices: Notice[]): string {
  const rule = "=".repeat(72);
  const head =
    "Licence notices for the code bundled into bklit-charts.mjs. MIT and ISC licences\n" +
    "require each copyright and permission notice to travel with every copy.\n";
  const body = notices.map(({ name, version, text }) => `${rule}\n${[name, version].filter(Boolean).join(" ")}\n${rule}\n\n${text}\n`);
  return [head, ...body].join("\n").replace(/\r\n/g, "\n");
}

/** Emits the notices of every package in the bundle, and of the vendored Bklit components, beside it. */
export function licenceNoticesPlugin(rootDir: string): Plugin {
  return {
    name: "duguid-licence-notices",
    generateBundle(_options, bundle) {
      const ids = Object.values(bundle).flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []));
      const bklit: Notice = {
        name: "Bklit UI chart components (bklit/bklit-ui, vendored in charts-src/src/bklit)",
        version: "",
        text: readFileSync(path.join(rootDir, "src/bklit/LICENSE"), "utf8").trim(),
      };
      const notices = [bklit, ...bundledPackages(ids).map((name) => readNotice(rootDir, name))];
      this.emitFile({ type: "asset", fileName: NOTICES_FILE_NAME, source: renderNotices(notices) });
    },
  };
}
