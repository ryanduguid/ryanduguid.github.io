// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test } from 'node:test';
import assert from 'node:assert/strict';

let run = 0;

/** Runs theme-boot.mjs afresh against a stub document and storage; returns the theme it set. */
async function boot(storage) {
  const saved = { document: globalThis.document, localStorage: globalThis.localStorage };
  const root = { dataset: {} };
  globalThis.document = { documentElement: root };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => storage() });
  const restore = () => {
    globalThis.document = saved.document;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: saved.localStorage });
  };
  try {
    run += 1;
    await import(`../assets/theme-boot.mjs?run=${run}`); // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this run's cache suffix
  } catch (error) {
    restore();
    throw error;
  }
  restore();
  return root.dataset.theme;
}

const stored = (value) => () => ({ getItem: (key) => (key === 'duguid-theme' ? value : null) });

test('theme boot applies a stored Light Mode choice before first paint', async () => {
  assert.equal(await boot(stored('light')), 'light');
});

test('theme boot keeps pure black for no choice, a Dark choice or an unknown value', async () => {
  assert.equal(await boot(stored(null)), 'dark');
  assert.equal(await boot(stored('dark')), 'dark');
  assert.equal(await boot(stored('sepia')), 'dark');
});

test('theme boot keeps pure black when storage access throws', async () => {
  assert.equal(await boot(() => { throw new Error('SecurityError'); }), 'dark');
});
