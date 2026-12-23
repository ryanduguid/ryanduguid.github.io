// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test, expect } from '@playwright/test';
import {
  PATTERNS,
  assembleScanResult,
  buildPageEvaluateScript,
  triggeredPatterns,
} from 'slop-detect-core';

// Route-scoped allowances for intentional duguid.com.au design primitives that
// slop-detect's generic landing-page heuristics flag: pure-black OLED default
// (with an explicit Light toggle), left-ruled boundary/register accents and
// <details> FAQs.
const ROUTES = [
  {
    path: '/reformed-agent/',
    theme: 'dark',
    maxDesignScore: 12,
    allowedPatterns: ['accent_stripe', 'faq_accordion', 'perma_dark_mode'],
  },
  {
    path: '/reformed-agent/',
    theme: 'light',
    maxDesignScore: 8,
    allowedPatterns: ['accent_stripe', 'faq_accordion'],
  },
  {
    path: '/',
    theme: 'dark',
    maxDesignScore: 6,
    allowedPatterns: ['accent_stripe', 'perma_dark_mode'],
  },
  {
    path: '/tools/',
    theme: 'dark',
    maxDesignScore: 12,
    allowedPatterns: ['accent_stripe', 'perma_dark_mode'],
  },
  {
    path: '/about/',
    theme: 'dark',
    maxDesignScore: 12,
    allowedPatterns: ['accent_stripe', 'perma_dark_mode'],
  },
  {
    path: '/tools/australian-tax-ai-agents/',
    theme: 'dark',
    maxDesignScore: 12,
    allowedPatterns: ['accent_stripe', 'perma_dark_mode'],
  },
];

const evaluateScript = buildPageEvaluateScript(PATTERNS, {
  includeCopy: true,
  includeCraft: true,
});

for (const route of ROUTES) {
  test(`slop-detect stays clean on ${route.path} (${route.theme})`, async ({ page, baseURL }, testInfo) => {
    test.skip(testInfo.project.name.startsWith('mobile'), 'slop-detect evaluates at the desktop scan viewport');
    await page.goto(route.path);
    await expect(page.locator('main:visible')).toBeVisible();
    await page.evaluate(theme => {
      if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
      else document.documentElement.removeAttribute('data-theme');
    }, route.theme);
    await page.evaluate(() => document.fonts.ready);

    const raw = await page.evaluate(evaluateScript);
    const url = new URL(route.path, baseURL).toString();
    const result = assembleScanResult(raw, {
      url,
      finalUrl: page.url(),
      axes: ['design', 'copy', 'craft'],
      patterns: PATTERNS,
    });

    expect(result.blocked, `slop-detect blocked on ${route.path}: ${result.error}`).toBeFalsy();
    expect(result.axes.copy.score, `${route.path} copy slop score`).toBe(0);
    expect(result.axes.design.score, `${route.path} (${route.theme}) design slop score`)
      .toBeLessThanOrEqual(route.maxDesignScore);
    expect(result.axes.craft.score, `${route.path} (${route.theme}) craft score`)
      .toBeGreaterThanOrEqual(85);

    const allowed = new Set(route.allowedPatterns);
    const unexpected = triggeredPatterns(result)
      .filter(hit => !allowed.has(hit.id))
      .map(hit => `${hit.id} (${hit.label})`);
    expect(unexpected, `${route.path} (${route.theme}) unexpected slop patterns`).toEqual([]);
  });
}
