// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

const { chromium } = require('@playwright/test');

const chromePath = process.env.CHROME_PATH || chromium.executablePath();

const urls = [
  'http://127.0.0.1:4173/',
  'http://127.0.0.1:4173/tools/',
  'http://127.0.0.1:4173/evidence/',
  'http://127.0.0.1:4173/examples/profit-vs-cash-flow/',
  'http://127.0.0.1:4173/tools/coal-lsl-levy/',
  'http://127.0.0.1:4173/tools/accounting-questions/',
  'http://127.0.0.1:4173/tools/business-calculators/',
  'http://127.0.0.1:4173/rates/general-interest-charge/',
  'http://127.0.0.1:4173/tools/individual-tax/super-projection/',
];

// The weekly run adds two pages per shard without lengthening PR checks.
if (process.env.GITHUB_EVENT_NAME === 'schedule') {
  urls.push(
    'http://127.0.0.1:4173/tools/depreciation-rates/',
    'http://127.0.0.1:4173/tools/ozzit/functions/financial/',
    'http://127.0.0.1:4173/tools/business-calculators/div7a/',
    'http://127.0.0.1:4173/tools/depreciation-rates/industry/iron-smelting-and-steel-manufacturing/',
    'http://127.0.0.1:4173/tools/business-calculators/gst/',
    'http://127.0.0.1:4173/about/',
  );
}

// CI runs the pages in parallel jobs. LHCI_SHARD selects one shard as
// "index/total", like Playwright's --shard; unset, every page runs.
const shardMatch = /^([1-9]\d*)\/([1-9]\d*)$/.exec(process.env.LHCI_SHARD ?? '1/1');
const [shard, shards] = shardMatch ? [Number(shardMatch[1]), Number(shardMatch[2])] : [0, 0];
if (shard < 1 || shard > shards || shards > urls.length) {
  throw new Error(`LHCI_SHARD must be "index/total" with 1 <= index <= total <= ${urls.length}`);
}

// The site server is `site-tools serve_site`. CI sets SITE_TOOLS to a prebuilt
// binary; locally Cargo builds it on first use, so build it before a first run
// to stay inside the server's ready timeout.
const siteServerCommand = process.env.SITE_TOOLS
  ? `"${process.env.SITE_TOOLS}" serve_site`
  : 'cargo run --locked --quiet --release --manifest-path scripts/Cargo.toml -- serve_site';

module.exports = {
  ci: {
    collect: {
      chromePath,
      puppeteerScript: 'scripts/lighthouse-browser.cjs',
      puppeteerLaunchOptions: {
        args:
          process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_OS === 'Linux'
            ? ['--no-sandbox']
            : [],
      },
      startServerCommand: siteServerCommand,
      startServerReadyPattern: 'Serving HTTP on',
      startServerReadyTimeout: 10_000,
      url: urls.filter((_, index) => index % shards === shard - 1),
      numberOfRuns: 3,
    },
    assert: {
      aggregationMethod: 'median',
      assertions: {
        'categories:performance': ['error', { minScore: 0.95 }],
        'categories:accessibility': ['error', { minScore: 1 }],
        'categories:best-practices': ['error', { minScore: 1 }],
        'categories:seo': ['error', { minScore: 1 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.01 }],
        'largest-contentful-paint': ['error', { maxNumericValue: 2_500 }],
        'total-blocking-time': ['error', { maxNumericValue: 200 }],
        // Collect warnings until all page types have a measured CI baseline.
        'resource-summary:script:count': ['warn', { maxNumericValue: 30 }],
        'resource-summary:script:size': ['warn', { maxNumericValue: 250_000 }],
        'total-byte-weight': ['warn', { maxNumericValue: 600_000 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: 'work/lighthouse',
    },
  },
};
