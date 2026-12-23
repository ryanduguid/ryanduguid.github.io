// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

/**
 * Records the text a page copies, for tests that run in every browser: Playwright can grant
 * both clipboard permissions in Chromium only. Call it before the page opens. The result
 * reads the last text the current document copied.
 */
export async function recordCopies(page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text) => { window.copiedText = text; } },
  }));
  return () => page.evaluate(() => window.copiedText);
}
