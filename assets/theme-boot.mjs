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

  // The header has yet to parse. Keep Menu usable even if the view module stalls.
  const toggles = '.site-nav-toggle, .site-display-toggle';
  const expanded = () => doc.querySelector('.site-header [aria-expanded="true"]');
  const close = () => expanded()?.setAttribute('aria-expanded', 'false');
  doc.addEventListener('click', (event) => {
    const button = event.target.closest(toggles);
    if (button) button.setAttribute('aria-expanded', String(button !== expanded()));
    else if (!event.target.closest('.display-options')) close();
  });
  doc.addEventListener('focusin', (event) => {
    if (!event.target.closest('.site-header')) close();
  });
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !event.target.closest('.site-header')) return;
    const button = expanded();
    if (button) {
      close();
      button.focus();
    }
  });
  window.matchMedia?.('(max-width: 56rem)').addEventListener?.('change', event => {
    const restoreFocus = expanded() && doc.activeElement?.closest('.display-options');
    close();
    if (restoreFocus) doc.querySelector(event.matches ? '.site-nav-toggle' : '.site-display-toggle').focus();
  });
  root.dataset.navReady = 'true';
}
