// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.mjs';

// The whole suite in WebKit, the closest stand-in for iOS Safari. Weekly CI runs it.
// It reuses the main configuration and runs every spec: the tests branch on project
// capability (tests/browser/project-kind.mjs), so the desktop-only checks skip as they
// do in mobile Chromium, and the screenshot comparisons skip because their committed
// baselines are Chromium renders. Also run `npm run test:browser:webkit` after a
// layout or form change.
export default defineConfig({
  ...base,
  projects: [
    {
      name: 'mobile-webkit',
      use: { ...devices['iPhone 13'] },
    },
  ],
});
