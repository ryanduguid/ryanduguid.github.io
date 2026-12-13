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
  // Capture focus before the new layout can hide a button or navigation link.
  const layout = window.matchMedia?.('(max-width: 56rem)');
  if (layout?.addEventListener) {
    const applyLayout = compact => { root.dataset.navReady = compact ? 'compact' : 'wide'; };
    layout.addEventListener('change', ({ matches }) => {
      const active = doc.activeElement;
      close();
      applyLayout(matches);
      if (!active?.closest('.site-header') || active.getClientRects().length) return;
      const wideTarget = root.dataset.controlsReady ? '.site-display-toggle' : '.site-nav a';
      doc.querySelector(matches ? '.site-nav-toggle' : wideTarget).focus();
    });
    applyLayout(layout.matches);
  }
}
