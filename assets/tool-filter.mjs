// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { directoryResults, matches, words } from './directory-search.mjs';

// Filters the Tools register by keyword and delivery. Without JavaScript the
// form stays hidden and every tool shows.
const form = document.querySelector('#tool-filter');
if (form) {
  const search = form.querySelector('#tool-search');
  const count = form.querySelector('#tool-count');
  const groups = [...document.querySelectorAll('.collection-register .collection-group')];
  const entries = groups.flatMap(group => [...group.querySelectorAll('.collection-entry')]);
  const results = directoryResults(form.querySelector('#directory-results'), form.querySelector('#directory-status'));
  // An entry also matches its group's label, heading and optional keywords.
  const text = new Map(entries.map(entry => {
    const header = entry.closest('.collection-group').querySelector('header');
    const kwEl = entry.querySelector('[data-keywords]');
    const keywords = entry.dataset.keywords || (kwEl ? kwEl.dataset.keywords : '') || '';
    return [entry, words(`${header.textContent} ${entry.textContent} ${keywords}`)];
  }));
  const delivery = new Map(entries.map(entry => {
    const term = [...entry.querySelectorAll('dt')].find(dt => dt.textContent === 'Delivery');
    return [entry, term ? term.nextElementSibling.textContent.trim() : ''];
  }));
  let countTimer;
  const describe = shown => shown === entries.length
    ? `Showing all ${shown} tools in the software register.`
    : shown
      ? `Showing ${shown} of ${entries.length} tools in the software register.`
      : '';

  // Seek, and ye shall find. Matthew 7:7 (KJV)
  const filter = () => {
    const query = words(search.value);
    const kinds = form.elements.delivery?.value.split('|').filter(Boolean) ?? [];
    for (const entry of entries) {
      entry.hidden = !matches(text.get(entry), query)
        || (kinds.length > 0 && !kinds.includes(delivery.get(entry)));
    }
    for (const group of groups) group.hidden = !group.querySelector('.collection-entry:not([hidden])');
    const shown = entries.filter(entry => !entry.hidden).length;
    // Announce once typing pauses rather than on every keystroke.
    clearTimeout(countTimer);
    countTimer = setTimeout(() => {
      if (count) count.textContent = describe(shown);
      void results(query, kinds);
    }, 180);
  };

  form.addEventListener('input', filter);
  form.addEventListener('submit', event => event.preventDefault());
  // Written whilst the form is still hidden, so it is not announced on load.
  if (count) count.textContent = describe(entries.length);
  form.hidden = false;
  // A restored back-navigation can bring earlier choices with it.
  if (!search.value && !count && /^\/(tools|rates)\/.+\//.test(location.pathname)) {
    const slug = location.pathname.split('/').filter(Boolean).at(-1);
    if (/^[a-z][a-z0-9-]{1,60}$/.test(slug)) search.value = slug.replaceAll('-', ' ');
  }
  if (search.value || form.elements.delivery?.value) filter();
}
