// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

// The whole suite in Firefox. Weekly CI runs it. Firefox 162 has scroll timelines, so
// it shows the same table cue as Chromium. The edge cue tests in site-quality.spec.mjs
// turn them off to check the rule that older versions show. Playwright's Firefox has no
// phone emulation, so this is one desktop project; the width sweep there still checks
// every page at 320 and 390px. It reuses the main configuration, and the screenshot
// comparisons skip because their committed baselines are Chromium renders. Also run
// `npm run test:browser:firefox` after a table or layout change.
export default defineConfig({
  ...base,
  projects: [
    {
      name: 'desktop-firefox',
      use: { browserName: 'firefox', viewport: { width: 1440, height: 1000 } },
    },
  ],
});
