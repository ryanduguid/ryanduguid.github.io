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
  const menu = () => doc.querySelector('.site-nav-toggle');
  const close = () => menu()?.setAttribute('aria-expanded', 'false');
  doc.addEventListener('click', (event) => {
    const button = event.target.closest('.site-nav-toggle');
    if (button) button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
    else if (event.target.closest('.site-nav a')) close();
  });
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !event.target.closest('.site-header')) return;
    const button = menu();
    if (button?.getAttribute('aria-expanded') === 'true') {
      close();
      button.focus();
    }
  });
  window.matchMedia?.('(min-width: 40.0625rem)').addEventListener?.('change', (event) => {
    if (event.matches) close();
  });
  root.dataset.navReady = 'true';
}
