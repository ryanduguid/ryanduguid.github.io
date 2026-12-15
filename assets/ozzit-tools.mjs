// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { registrar } from './webmcp-register.mjs';

// WebMCP: offer the Ozzit function reference to the browser's agent on the module pages.
// Other browsers skip the import, and a failure leaves the page untouched.
const register = registrar(window);
const reference = document.querySelector('script[data-ozzit-reference]')?.dataset.ozzitReference;

if (register && reference) {
  import('./webmcp-core.mjs').then(async ({ ozzitTools }) => {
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
