// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { registrar } from './webmcp-register.mjs';

function openTarget(hash, scroll = true) {
  if (!hash || hash.length < 2) return;
  let id;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  const details = target?.closest('details.function-reference');
  if (details) {
    const wasOpen = details.open;
    details.open = true;
    if (scroll && !wasOpen) target.scrollIntoView();
  }
}

openTarget(window.location.hash);
window.addEventListener('hashchange', () => openTarget(window.location.hash));
document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
  if (!link || (link.target && link.target !== '_self')) return;
  openTarget(link.getAttribute('href'), false);
});

let unfolded;
window.addEventListener('beforeprint', () => {
  if (unfolded) return;
  unfolded = [...document.querySelectorAll('details.function-reference:not([open])')];
  for (const fold of unfolded) fold.open = true;
});
window.addEventListener('afterprint', () => {
  if (!unfolded) return;
  for (const fold of unfolded) fold.open = false;
  unfolded = undefined;
});

// WebMCP: offer the Ozzit function reference to the browser's agent on the module pages.
// Other browsers skip the import, and a failure leaves the page untouched.
const register = registrar(window);
const reference = document.querySelector('script[data-ozzit-reference]')?.dataset.ozzitReference;

if (register && reference) {
  import('./webmcp-ozzit.mjs').then(async ({ ozzitTools }) => {
    let loaded;
    const load = () => (loaded ??= fetch(reference).then(response => {
      if (!response.ok) throw new Error(`Ozzit reference returned HTTP ${response.status}`);
      return response.json();
    }).catch(error => {
      loaded = undefined; // a failed load is retried on the next call, not cached
      throw error;
    }));
    await register(ozzitTools(load).lookup);
  }).catch(error => console.warn('WebMCP tool registration failed:', error));
}
