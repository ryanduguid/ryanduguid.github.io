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
  const expanded = () => doc.querySelector('.site-nav-toggle[aria-expanded="true"]');
  const close = () => expanded()?.setAttribute('aria-expanded', 'false');
  doc.addEventListener('click', (event) => {
    const button = event.target.closest('.site-nav-toggle');
    if (button) button.setAttribute('aria-expanded', String(button !== expanded()));
    else close();
  });
  doc.addEventListener('focusin', (event) => {
    // Closing on pointer focus moves the pressed control before the click lands.
    if (!event.target.closest('.site-header') && !event.target.closest(':active')) close();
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
  const layout = window.matchMedia?.('(max-width: 40rem)');
  if (layout?.addEventListener) {
    const applyLayout = compact => { root.dataset.navReady = compact ? 'compact' : 'wide'; };
    layout.addEventListener('change', ({ matches }) => {
      const active = doc.activeElement;
      close();
      applyLayout(matches);
      if (!active?.closest('.site-header') || active.getClientRects().length) return;
      doc.querySelector(matches ? '.site-nav-toggle' : '.site-nav a').focus();
    });
    applyLayout(layout.matches);
  }

  // A page script that fails to load leaves its form disabled, so say why and offer a retry.
  window.addEventListener?.('error', ({ target, filename }) => {
    if (!(target.src ? /\/accounting-pages\.mjs/ : /\/assets\/[\w-]+\.mjs/).test(target.src || filename)) return;
    for (const form of doc.querySelectorAll('form[data-calculator]')) {
      if (!form.querySelector('fieldset').disabled) continue;
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry loading calculators';
      retry.addEventListener('click', async () => {
        retry.disabled = true;
        // A plain reload can reuse old cached modules, so fetch them again first.
        const modules = performance.getEntriesByType('resource').filter(({ name }) => name.includes('.mjs'));
        await Promise.allSettled(modules.map(({ name }) => fetch(name, { cache: 'reload' })));
        location.reload();
      });
      form.querySelector('output').replaceChildren('Calculators could not load. ', retry);
    }
  }, true);
}
