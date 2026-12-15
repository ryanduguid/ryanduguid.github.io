// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

const aliases = new Map(Object.entries({
  'study-loan': 'HECS HELP debt',
  'study-loan-repayment': 'HECS HELP debt',
  'help-indexation': 'HECS debt',
  'work-expenses': 'WFH working from home home office',
  'luxury-car-tax': 'LCT',
  'wine-equalisation-tax': 'WET',
  'workers-compensation': 'WorkCover',
  'transfer-duty': 'stamp duty NSW VIC QLD SA WA TAS ACT NT',
  'ftb-part-b': 'FTB family tax benefit',
  'ess-discount': 'employee shares ESS',
  'income-tax': 'medicare levy',
}));

export const words = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function searchable(key, text) {
  return words(`${key} ${aliases.get(key) ?? ''} ${text}`);
}

export const matches = (terms, query) => query.every(word =>
  terms.some(term => term === word || (word.length > 2 && word !== 'bas' && term.startsWith(word))));

let catalogue;
async function loadDirectory() {
  const response = await fetch('/assets/directory.json');
  if (!response.ok) throw new Error('Directory unavailable');
  const rows = await response.json();
  return rows.map(([href, title, type, keywords]) => {
    if (!href.startsWith('/') || new URL(href, location.origin).origin !== location.origin) {
      throw new Error('Unexpected directory destination');
    }
    return {
      href, title, type,
      terms: searchable(href.split('/').at(-2), `${title} ${type} ${keywords || ''}`),
    };
  });
}

// Only the public index is requested. The query stays in this page.
export function directoryResults(list, status) {
  // Cached pages from before the directory was added still have their local filters.
  if (!list || !status) return () => undefined;
  let revision = 0;
  return async (query, types = [], exclude = '') => {
    const current = ++revision;
    list.replaceChildren();
    status.textContent = '';
    if (!query.length && !types.length) return;
    try {
      catalogue ??= loadDirectory();
      const rows = await catalogue;
      if (current !== revision) return;
      const results = rows.filter(item => (!exclude || !item.href.startsWith(exclude))
        && (!types.length || types.includes(item.type)) && matches(item.terms, query));
      status.textContent = results.length
        ? `${results.length} ${results.length === 1 ? 'result' : 'results'}.`
        : 'No matches. Try fewer words or browse a collection.';
      let target = list;
      for (const [index, item] of results.entries()) {
        if (index === 8) {
          const rest = document.createElement('li');
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = `Show ${results.length - index} more`;
          target = document.createElement('ul');
          target.className = 'directory-results';
          details.append(summary, target);
          rest.append(details);
          list.append(rest);
        }
        const link = document.createElement('a');
        link.href = item.href;
        link.textContent = item.title;
        const row = document.createElement('li');
        row.append(link, ` · ${item.type}`);
        target.append(row);
      }
    } catch {
      catalogue = undefined;
      if (current === revision) status.textContent = 'Search is unavailable. Browse the links below.';
    }
  };
}
