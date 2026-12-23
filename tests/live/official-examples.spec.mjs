// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Runs the official tax examples in scripts/official-examples-*.test.mjs against the calculator files the
// published site serves. The examples must come from the published commit: live-site.yml checks it out.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const SCRIPTS = fileURLToPath(new URL('../../scripts/', import.meta.url));
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

for (const name of readdirSync(SCRIPTS).filter((file) => /^official-examples-.+\.test\.mjs$/.test(file))) {
  const kind = name.slice('official-examples-'.length, -'.test.mjs'.length);
  test(`published calculators match the official ${kind} examples`, async ({ request }, testInfo) => {
    const published = async () => (await (await request.get(`/.well-known/deployment.json?t=${Date.now()}`)).json()).sha;
    const commit = await published();
    // The workflow sets LIVE_SHA, empty if it could not read the published commit or confirm it is on main.
    expect(process.env.LIVE_SHA, 'the published commit was read and is on main').not.toBe('');
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    test.skip(commit !== head, 'This checkout is not the published commit: a deployment has finished since, or this is a local run.');

    const seen = new Set();
    /** Saves a published file and everything it imports. @param {string} path @returns {Promise<void>} */
    const download = async (path) => {
      if (seen.has(path)) return;
      seen.add(path);
      const response = await request.get(`/${path}?t=${Date.now()}`);
      expect(response.status(), path).toBe(200);
      const file = testInfo.outputPath(path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, await response.body());
      await imports(path, await response.text());
    };
    /** @param {string} path @param {string} text */
    const imports = (path, text) => Promise.all([...text.matchAll(IMPORT)].map((match) => download(posix.join(posix.dirname(path), match[1]))));

    const examples = testInfo.outputPath('scripts', name);
    mkdirSync(dirname(examples), { recursive: true });
    copyFileSync(`${SCRIPTS}${name}`, examples);
    await imports(`scripts/${name}`, readFileSync(examples, 'utf8'));
    expect(await published(), 'no deployment finished during the download').toBe(commit);

    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', examples], { encoding: 'utf8', timeout: 30_000 });
    const failed = [...run.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((match) => match[1]);
    expect(failed, 'examples the published calculators no longer match').toEqual([]);
    expect(run.status, run.stdout.slice(-2000) + run.stderr.slice(-2000)).toBe(0);
    expect(Number(/^# pass (\d+)$/m.exec(run.stdout)?.[1]), 'examples run').toBeGreaterThan(0);
  });
}
