// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import { directoryResults, directoryRows, ranked, words } from './directory-search.mjs';

// The questions and calculators indexes once held every answer and form under
// a fragment id. Each old id is still on the index entry that links to the new
// page, so a bookmark lands on a link without JavaScript; with it, follow that
// link straight away so the answer or form opens as it used to.
// An empty hash is a string, not null, so it must not reach the optional chain.
const entry = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
const link = entry?.matches('.calculator-list > li, .question-index > li')
  ? entry.querySelector(':scope > a[href]') : null;
if (link) {
  window.location.replace(link.href);
} else {
  const notice = document.getElementById('question-search-context');
  if (notice) {
    const params = new URLSearchParams(window.location.search);
    const search = params.get('q') || '';
    const topic = params.get('topic') || '';
    const groups = [...document.querySelectorAll('.question-group')];
    const selected = groups.find(group => group.id === topic);
    if (selected) {
      const destination = new URL(selected.querySelector('h2 a').href);
      if (search) destination.searchParams.set('q', search);
      window.location.replace(destination.href);
    } else if (search || topic) {
      // Treat saved search text as text, never markup or a destination URL.
      notice.textContent = search
        ? `Saved search: ${search}. Choose a topic below to search its ten questions.`
        : 'This saved topic is no longer available. Choose a topic below.';
      if (search && topic) notice.append(' The saved topic was not recognised.');
      notice.hidden = false;
      for (const topicLink of document.querySelectorAll('.question-group h2 a')) {
        const destination = new URL(topicLink.href);
        if (search) destination.searchParams.set('q', search);
        topicLink.href = destination.href;
      }
    }
  }
}

const calcForm = document.getElementById('calc-filter');
const siteMatches = directoryResults(document.getElementById('directory-results'), document.getElementById('directory-status'));
const questions = document.getElementById('question-filter');
if (questions) {
  const input = questions.querySelector('input');
  let waiting;
  const search = () => {
    clearTimeout(waiting);
    waiting = setTimeout(() => siteMatches(words(input.value), ['Question']), 180);
  };
  questions.addEventListener('submit', event => event.preventDefault());
  input.addEventListener('input', search);
  questions.hidden = false;
  if (input.value) search();
}
const calcInput = calcForm?.querySelector('#calc-search');
const calcCount = calcForm?.querySelector('#calc-count');
if (calcForm && calcInput && calcCount) {
  const lists = [...document.querySelectorAll('.calculator-list')];
  const categoryLinks = [...document.querySelectorAll('.calc-category-bar a')];
  const categories = categoryLinks[0]?.closest('details');
  const summary = categories?.querySelector('summary');
  const allCategories = summary?.textContent;
  const headings = new Map(lists.map(list => [list, list.previousElementSibling?.tagName === 'H2' ? list.previousElementSibling : null]));
  const items = lists.flatMap(list => [...list.querySelectorAll(':scope > li')]);
  const rows = items.map(item => {
    const { pathname } = item.querySelector('a');
    const title = item.querySelector('a').textContent.trim();
    const [row] = directoryRows([[pathname, title, 'Calculator', `${headings.get(item.parentElement)?.textContent ?? ''} ${item.textContent}`]]);
    return { ...row, item };
  });
  const end = document.createComment('');
  lists.at(-1).after(end);
  const describe = shown => shown === items.length
    ? `Showing all ${shown} calculators.`
    : shown
      ? `Showing ${shown} of ${items.length} calculators.`
      : `No calculators match. Clear the search to show all ${items.length}.`;
  let timer;
  let order = items;
  const filter = () => {
    const query = words(calcInput.value);
    const found = query.length ? ranked(rows, query).map(row => row.item) : items;
    for (const item of items) item.hidden = !found.includes(item);
    const foundLists = new Set(found.map(item => item.parentElement));
    // The best match leads its category and the best category leads the page. Moving a link takes focus
    // from it, so Back leaves an unchanged order alone.
    if (found.length !== order.length || found.some((item, index) => item !== order.at(index))) {
      order = found;
      for (const item of found) item.parentElement.append(item);
      for (const list of new Set([...foundLists, ...lists])) end.before(...[headings.get(list), list].filter(Boolean));
    }
    for (const list of lists) {
      list.hidden = !foundLists.has(list);
      if (headings.get(list)) headings.get(list).hidden = list.hidden;
    }
    const shown = found.length;
    for (const link of categoryLinks) link.hidden = Boolean(document.getElementById(link.hash.slice(1))?.hidden);
    if (categories && summary) {
      categories.hidden = !shown;
      summary.textContent = shown === items.length ? allCategories : 'Browse matching categories';
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      calcCount.textContent = describe(shown);
      void siteMatches(shown ? [] : query, [], location.pathname);
    }, 180);
  };
  // Keep the directory search and position on this history entry. No calculator inputs
  // or search terms go into a URL, a cookie or shared browser storage.
  const remember = calculatorScroll => {
    try {
      history.replaceState({ ...history.state, calculatorSearch: calcInput.value, calculatorScroll }, '');
    } catch { /* Filtering also works when history updates are unavailable. */ }
  };
  const restore = () => {
    if (typeof history.state?.calculatorSearch === 'string') calcInput.value = history.state.calculatorSearch;
    else remember();
    filter();
  };
  calcInput.addEventListener('input', () => {
    filter();
    remember();
  });
  // WebKit can restore the scroll position before filtering has settled.
  window.addEventListener('pagehide', () => remember(window.scrollY));
  window.addEventListener('pageshow', () => setTimeout(() => {
    restore();
    const top = history.state?.calculatorScroll;
    if (Number.isFinite(top)) window.scrollTo({ top, behavior: 'instant' });
  }, 0));
  // Same-page category links keep their own scroll targets.
  window.addEventListener('popstate', () => setTimeout(restore, 0));
  calcForm.addEventListener('submit', event => event.preventDefault());
  calcCount.textContent = describe(items.length);
  restore();
  calcInput.disabled = false;
}
