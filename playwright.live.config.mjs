// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// The published site, read as a visitor's browser reads it. live-site.yml runs this every day.
// LIVE_SITE points the same checks at another copy.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/live',
  forbidOnly: Boolean(process.env.CI),
  // A dropped connection is not a fault in the site: a check has to fail 3 times.
  retries: 2,
  workers: 2,
  timeout: 60_000,
  outputDir: 'work/live-results',
  reporter: [['list'], ['json', { outputFile: 'work/live-report.json' }]],
  use: { baseURL: process.env.LIVE_SITE ?? 'https://duguid.com.au', browserName: 'chromium', actionTimeout: 15_000 },
});
