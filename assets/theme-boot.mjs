// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Loaded without defer at the top of the body, so a stored Light Mode choice
// applies before the first paint and the header's theme switch is laid out
// from the start. view-mode.mjs wires the switch once the page has parsed.
{
  let theme = 'dark';
  try {
    if (localStorage.getItem('duguid-theme') === 'light') theme = 'light';
  } catch { /* Keep the pure-black default when storage is unavailable. */ }
  const doc = document;
  const root = doc.documentElement;
  root.dataset.theme = theme;
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('DOMContentLoaded', () => {
      if (doc.querySelector('script[src^="/assets/view-mode.mjs"]') && root.dataset.navReady !== 'true') {
        root.dataset.navFailed = 'true';
      }
    }, { once: true });
  }
}
