// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * Reads the text a page copies, for tests that run in every browser. Playwright can grant both
 * clipboard permissions in Chromium only, so Chromium reads the real clipboard and the others
 * record what the page wrote. Call it before the page opens.
 */
export async function recordCopies(page) {
  if (page.context().browser().browserType().name() === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    return () => page.evaluate(() => navigator.clipboard.readText());
  }
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text) => { window.copiedText = text; } },
  }));
  return () => page.evaluate(() => window.copiedText);
}
