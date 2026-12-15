// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { renderSocialCards } from './render-social-cards.mjs';

const OUTPUTS = Object.values(
  JSON.parse(await readFile(new URL('../_data/social_cards.json', import.meta.url), 'utf8')),
).map((card) => card.output);

test('renders all contextual social cards reproducibly without touching assets', async ({ browser }) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'duguid-social-'));
  // A promise's finally, not a try block: Codacy's ESLint rule security-node/detect-unhandled-async-errors
  // crashes on a try without a catch, and that stops its analysis of other files.
  await (async () => {
    expect(await renderSocialCards(browser, directory)).toEqual(OUTPUTS);

    for (const output of OUTPUTS) {
      const rendered = await readFile(path.join(directory, output));
      const committed = await readFile(
        new URL(`../assets/${output}`, import.meta.url),
      );
      // CI and the committed cards use Windows Chromium. Other font rasterisers
      // can change the pixels, but the PNG signature and image dimensions must agree.
      expect(rendered.subarray(0, 24)).toEqual(committed.subarray(0, 24));
      if (process.platform === 'win32') expect(rendered).toEqual(committed);
    }
  })().finally(() => rm(directory, { recursive: true, force: true }));
});
