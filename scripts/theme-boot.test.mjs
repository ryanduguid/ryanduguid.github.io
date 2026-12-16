// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { test } from 'node:test';
import assert from 'node:assert/strict';

let run = 0;

async function bootWithDoc(storage, doc = {}, win = {}) {
  const saved = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage };
  globalThis.document = { documentElement: { dataset: {} }, addEventListener() {}, ...doc };
  globalThis.window = win;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => storage() });
  try {
    run += 1;
    await import(`../assets/theme-boot.mjs?run=${run}`); // eslint-disable-line no-unsanitized/method -- a fixed same-origin module path with this run's cache suffix
    return globalThis.document.documentElement.dataset;
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: saved.localStorage });
  }
}

async function boot(storage) {
  return (await bootWithDoc(storage)).theme;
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

test('Menu works as the header parses, before the view module runs', async () => {
  const events = {};
  let button;
  let expanded = 'false';
  let focused = false;
  const activeElement = { closest: () => null, getClientRects: () => [] };
  let target;
  const doc = {
    addEventListener(type, fn) { events[type] = fn; },
    activeElement,
    querySelector(selector) {
      if (selector !== '.site-nav-toggle[aria-expanded="true"]') {
        target = selector;
        return button;
      }
      return expanded === 'true' ? button : null;
    },
  };
  const win = { matchMedia: () => ({ addEventListener(type, fn) { events[type] = fn; } }) };
  const root = await bootWithDoc(stored(null), doc, win);
  assert.equal(root.navReady, 'wide');
  events.change({ matches: true });
  assert.equal(root.navReady, 'compact');
  button = {
    closest: (selector) => selector === '.site-nav-toggle' || selector === '.site-header' ? button : null,
    getAttribute: () => expanded,
    setAttribute(name, value) { assert.equal(name, 'aria-expanded'); expanded = value; },
    focus() { focused = true; },
  };
  const link = { closest: (selector) => selector === '.site-nav a' || selector === '.site-header' ? link : null };
  events.click({ target: button });
  events.focusin({ target: link });
  events.keydown({ target: link, key: 'Enter' });
  assert.equal(expanded, 'true');
  events.keydown({ target: link, key: 'Escape' });
  assert.equal(expanded, 'false');
  assert.equal(focused, true);
  focused = false;
  events.keydown({ target: button, key: 'Escape' });
  assert.equal(focused, false);
  events.click({ target: button });
  events.click({ target: link });
  assert.equal(expanded, 'false');
  events.click({ target: button });
  events.click({ target: button });
  assert.equal(expanded, 'false');
  events.click({ target: button });
  const controls = { closest: selector => selector === '.site-header' };
  events.click({ target: controls });
  assert.equal(expanded, 'false');
  events.click({ target: button });
  const outside = { closest: () => null };
  events.focusin({ target: outside });
  assert.equal(expanded, 'false');
  events.click({ target: button });
  const pressed = { closest: selector => selector === ':active' ? pressed : null };
  events.focusin({ target: pressed });
  assert.equal(expanded, 'true');
  events.click({ target: pressed });
  assert.equal(expanded, 'false');
  events.click({ target: button });
  events.click({ target: outside });
  assert.equal(expanded, 'false');
  activeElement.closest = selector => selector === '.site-header';
  for (const matches of [true, false]) {
    focused = false;
    events.click({ target: button });
    events.change({ matches });
    assert.equal(expanded, 'false');
    assert.equal(focused, true);
    assert.equal(target, matches ? '.site-nav-toggle' : '.site-nav a');
  }
  focused = false;
  activeElement.getClientRects = () => [{}];
  events.change({ matches: true });
  assert.equal(focused, false);
});

test('Menu stays unenhanced when listener registration fails', async () => {
  const root = { dataset: {} };
  await assert.rejects(bootWithDoc(stored(null), {
    documentElement: root,
    addEventListener(type) { if (type === 'keydown') throw new Error('listener failure'); },
  }), /listener failure/);
  assert.equal(root.dataset.navReady, undefined);
});
