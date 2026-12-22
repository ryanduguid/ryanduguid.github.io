// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { expect } from '@playwright/test';

/**
 * Waits until accounting-pages.mjs has loaded a calculator's modules and enabled its form.
 * Fields can accept edits during loading. Only Calculate waits for its engine.
 */
export async function waitForCalculator(form) {
  await expect(form.locator('[type="submit"]').first()).toBeEnabled();
}

/** The result's own sentence, without the notice that follows it when example values remain. */
export async function resultText(output) {
  return output.evaluate((element) => {
    const copy = element.cloneNode(true);
    copy.querySelector('.example-values')?.remove();
    return copy.textContent.trimEnd();
  });
}

/**
 * Waits until any calculators on the page have loaded their modules. The calculator
 * engines are imported after the page's load event, so a test that moves to the next
 * page sooner cancels those requests, and a health check then says nothing about them.
 * One wait covers every form: accounting-pages.mjs enables them together.
 */
export async function waitForCalculators(page) {
  const form = page.locator('form[data-calculator]').first();
  if (/^\/tools\/(?:business-calculators|individual-tax)\/[^/]+\//.test(new URL(page.url()).pathname)) {
    await expect(form).toBeAttached();
  }
  if (await form.count()) await waitForCalculator(form);
}
