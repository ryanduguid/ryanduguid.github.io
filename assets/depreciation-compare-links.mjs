// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Adds cross-industry asset-name compare links above effective-life search results.
import { compareEntries, searchCompare } from './depreciation-rates.mjs';

/** @typedef {import('./depreciation-rates.mjs').CompareName} CompareName */

const NAMES_URL = '/tools/depreciation-rates/effective-life-names.json';

/** Reads the compact compare-page index, degrading cleanly on error or invalid JSON.
 * @param {Response | null} response @returns {Promise<CompareName[]>} */
export async function readCompareNames(response) {
  if (!response?.ok) return [];
  const raw = await response.json().catch(() => null);
  return Array.isArray(raw) ? compareEntries(raw) : [];
}

/** Builds the compare-matches navigation bar, or null when no compare page matches.
 * @param {Document} doc @param {CompareName[]} matches @returns {HTMLElement | null} */
export function buildCompareNav(doc, matches) {
  if (!matches.length) return null;
  const nav = doc.createElement('nav');
  nav.className = 'compare-matches';
  nav.setAttribute('aria-label', 'Compare across industries');
  const label = doc.createElement('span');
  label.className = 'compare-matches__label';
  label.textContent = 'Compare across industries:';
  const list = doc.createElement('ul');
  for (const item of matches) {
    const li = doc.createElement('li');
    const link = doc.createElement('a');
    link.setAttribute('href', item.url);
    link.textContent = `${item.label} (${item.rows} rows)`;
    li.append(link);
    list.append(li);
  }
  nav.append(label, list);
  return nav;
}

/** Prepends matching compare-page links when search results are shown without them.
 * @param {Document} doc @param {CompareName[]} names */
export function syncCompareMatches(doc, names) {
  const results = doc.getElementById('finder-results');
  const queryInput = doc.getElementById('asset-query');
  const statusLine = doc.getElementById('finder-status');
  if (!results || !queryInput || !statusLine || !names.length) return false;
  if (!/^\d[\d,]* rows? match/.test(statusLine.textContent)) return false;
  if (results.querySelector('.compare-matches')) return false;
  const query = /** @type {HTMLInputElement} */ (queryInput).value.trim();
  const nav = buildCompareNav(doc, searchCompare(names, query));
  if (!nav) return false;
  results.prepend(nav);
  return true;
}

/** Loads the compare-page index and keeps search results in sync as the finder redraws.
 * @param {Document} doc @param {typeof fetch} fetchFn @param {typeof MutationObserver} Observer */
export async function initCompareLinks(doc, fetchFn, Observer) {
  const results = doc.getElementById('finder-results');
  if (!results) return [];
  const response = await fetchFn(NAMES_URL).catch(() => null);
  const names = await readCompareNames(response);
  if (!names.length) return [];
  syncCompareMatches(doc, names);
  const observer = new Observer(() => { syncCompareMatches(doc, names); });
  observer.observe(results, { childList: true });
  return names;
}

/** Starts compare-link syncing when running in a browser environment.
 * @param {{document?: Document, fetch?: typeof fetch, MutationObserver?: typeof MutationObserver}} env */
export function bootCompareLinks(env) {
  if (typeof env.document !== 'undefined' && typeof env.fetch === 'function' && typeof env.MutationObserver === 'function') {
    return initCompareLinks(env.document, env.fetch, env.MutationObserver);
  }
  return null;
}

await bootCompareLinks(globalThis);
