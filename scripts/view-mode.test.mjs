// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  THEME_KEY,
  VIEW_MODE_KEY,
  collectTocEntries,
  decodeFragment,
  initTocDisclosure,
  initTocScrollSpy,
  initViewMode,
  measureHeaderThreshold,
  normalizeMode,
  normalizeTheme,
  selectActiveTocTarget,
} from '../assets/view-mode.mjs';

class FakeElement {
  constructor(tag, doc, attrs = {}) {
    this.tag = tag;
    this.doc = doc;
    this.attrs = new Map(Object.entries(attrs));
    this.children = [];
    this.parent = null;
    this.classList = new Set(String(attrs.class ?? '').split(/\s+/).filter(Boolean));
    this.dataset = {};
    this.style = { setProperty: (k, v) => { this.styles.set(k, v); } };
    this.styles = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.hidden = false;
    this.inert = false;
    this.checked = false;
    this.open = false;
    this.value = attrs.value ?? '';
    this.href = attrs.href ?? '';
    this.id = attrs.id ?? '';
    this.focused = false;
    this.rect = { top: 0, bottom: 72, height: 72 };
  }

  get parentElement() {
    return this.parent;
  }

  set className(value) {
    this.attrs.set('class', value);
    this.classList = new Set(String(value).split(/\s+/).filter(Boolean));
  }

  get className() {
    return [...this.classList].join(' ');
  }

  getAttribute(name) {
    return this.attrs.has(name) ? this.attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === 'id') this.id = String(value);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) {
        const index = node.parent.children.indexOf(node);
        if (index >= 0) node.parent.children.splice(index, 1);
      }
      node.parent = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }

  focus() {
    this.focused = true;
    this.doc.activeElement = this;
  }

  getClientRects() {
    return this.hidden ? [] : [this.rect];
  }

  getBoundingClientRect() {
    return this.rect;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  dispatch(type, event = {}) {
    event.target ??= this;
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }

  matches(selector) {
    return selector.split(',').map((s) => s.trim()).some((part) => {
      if (part.startsWith(':scope > ')) {
        return this.parent !== null && this.matches(part.slice(9));
      }
      if (part === 'meta[name="theme-color"]') return this.tag === 'meta' && this.getAttribute('name') === 'theme-color';
      if (part === 'meta[name="color-scheme"]') return this.tag === 'meta' && this.getAttribute('name') === 'color-scheme';
      if (part === 'link[rel="canonical"]') return this.tag === 'link' && this.getAttribute('rel') === 'canonical';
      if (part === '.site-footer__inner > p:not(.site-footer__motto)') {
        return this.tag === 'p' && this.parent?.classList.has('site-footer__inner') && !this.classList.has('site-footer__motto');
      }
      if (part === '[data-theme-value]') return Boolean(this.dataset.themeValue);
      if (part === 'input[value="human"]') return this.tag === 'input' && this.value === 'human';
      if (part.startsWith('#')) return this.id === part.slice(1);
      if (part.startsWith('.')) return this.classList.has(part.slice(1));
      return this.tag === part;
    });
  }

  closest(selector) {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    if (selector.includes(':scope >')) {
      return this.children.filter((child) => selector.split(',').map((s) => s.trim().slice(9)).some((p) => child.matches(p)));
    }
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class FakeDocument extends FakeElement {
  constructor() {
    super('#document', null);
    this.doc = this;
    this.title = 'Test Page';
    this.readyState = 'complete';
    this.documentElement = new FakeElement('html', this);
    this.documentElement.scrollHeight = 2000;
    this.children.push(this.documentElement);
    this.documentElement.parent = this;
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  getElementById(id) {
    return this.querySelector(`#${id}`);
  }
}

function makeHarness({ canonical = 'https://duguid.com.au/evidence/', storage = {}, readyState = 'complete', hasObservers = true } = {}) {
  const doc = new FakeDocument();
  doc.readyState = readyState;
  const themeMeta = new FakeElement('meta', doc, { name: 'theme-color' });
  const schemeMeta = new FakeElement('meta', doc, { name: 'color-scheme' });
  doc.documentElement.append(themeMeta, schemeMeta);
  if (canonical) {
    doc.documentElement.append(new FakeElement('link', doc, { rel: 'canonical', href: canonical }));
  }

  const skip = new FakeElement('a', doc, { class: 'skip-link', href: '#main' });
  const header = new FakeElement('header', doc, { class: 'site-header' });
  const themeMode = new FakeElement('div', doc, { class: 'theme-mode' });
  const lightBtn = new FakeElement('button', doc, { class: 'theme-mode__option' });
  lightBtn.dataset.themeValue = 'light';
  const darkBtn = new FakeElement('button', doc, { class: 'theme-mode__option' });
  darkBtn.dataset.themeValue = 'dark';
  themeMode.append(darkBtn, lightBtn);

  const navToggle = new FakeElement('button', doc, { class: 'site-nav-toggle' });
  const nav = new FakeElement('nav', doc, { class: 'site-nav' });
  const navLink = new FakeElement('a', doc, { href: '#sec-1' });
  nav.append(navLink);

  const viewMode = new FakeElement('div', doc, { class: 'view-mode' });
  const humanRadio = new FakeElement('input', doc, { value: 'human' });
  const machineRadio = new FakeElement('input', doc, { value: 'machine' });
  viewMode.append(humanRadio, machineRadio);
  header.append(themeMode, navToggle, nav, viewMode);

  const main = new FakeElement('main', doc, { id: 'main' });
  main.textContent = 'Human body copy';
  const sec1 = new FakeElement('section', doc, { id: 'sec-1' });
  sec1.rect = { top: 200, bottom: 500, height: 300 };
  const sec2 = new FakeElement('section', doc, { id: 'sec-2' });
  sec2.rect = { top: 700, bottom: 1100, height: 400 };
  const toc = new FakeElement('nav', doc, { class: 'article-toc' });
  const tocHeading = new FakeElement('p', doc);
  tocHeading.textContent = 'On this page';
  const tocLink1 = new FakeElement('a', doc, { href: '#sec-1' });
  const tocLink2 = new FakeElement('a', doc, { href: '#sec-2' });
  const tocExternal = new FakeElement('a', doc, { href: '/evaluate/payday-super-evidence/' });
  const tocMissing = new FakeElement('a', doc, { href: '#missing' });
  toc.append(tocHeading, tocLink1, tocLink2, tocExternal, tocMissing);
  main.append(toc, sec1, sec2);

  const footer = new FakeElement('footer', doc, { class: 'site-footer' });
  const footerInner = new FakeElement('div', doc, { class: 'site-footer__inner' });
  const legal = new FakeElement('p', doc, { class: 'site-footer__legal' });
  legal.textContent = 'Advice notice';
  const motto = new FakeElement('p', doc, { class: 'site-footer__motto' });
  motto.textContent = 'Ex fide fiducia';
  const abn = new FakeElement('p', doc);
  abn.textContent = 'ABN 59 834 031 764';
  footerInner.append(legal, motto, abn);
  footer.append(footerInner);

  const machineView = new FakeElement('section', doc, { id: 'machine-view' });
  const machineText = new FakeElement('pre', doc, { class: 'machine-view__text' });
  const machineError = new FakeElement('p', doc, { class: 'machine-view__error' });
  const machineStatus = new FakeElement('p', doc, { class: 'machine-view__status' });
  const returnButton = new FakeElement('button', doc, { class: 'machine-view__return' });
  machineView.append(returnButton, machineStatus, machineText, machineError);

  doc.documentElement.append(skip, header, main, footer, machineView);

  const winListeners = new Map();
  const scrollCalls = [];
  const ioInstances = [];
  const roInstances = [];
  const roCallbacks = [];
  const moInstances = [];
  const mediaListeners = [];
  const rafQueue = [];
  const store = new Map(Object.entries(storage));

  const win = {
    location: { href: 'https://duguid.com.au/evidence/', pathname: '/evidence/' },
    scrollY: 0,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    },
    scrollTo: ({ top }) => {
      win.scrollY = top;
      scrollCalls.push(top);
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatch: (type, event = {}) => {
      for (const fn of winListeners.get(type) ?? []) fn(event);
    },
    matchMedia: (query) => {
      const mql = {
        matches: query.includes('56.0625rem'),
        addEventListener: (_type, fn) => mediaListeners.push({ query, fn }),
      };
      return mql;
    },
    fetch: async () => ({ ok: true, text: async () => '# Evidence\r\nLine two' }),
    ...(hasObservers ? {
      requestAnimationFrame: (fn) => {
        rafQueue.push(fn);
        return rafQueue.length;
      },
      ResizeObserver: class {
        constructor(cb) {
          this.cb = cb;
          this.observed = [];
          roCallbacks.push(cb);
          roInstances.push(this);
        }
        observe(el) { this.observed.push(el); }
      },
      MutationObserver: class {
        constructor(cb) {
          this.cb = cb;
          this.observed = [];
          moInstances.push(this);
        }
        observe(el, options) { this.observed.push({ el, options }); }
      },
      IntersectionObserver: class {
        constructor(cb, options) {
          this.cb = cb;
          this.options = options;
          this.observed = [];
          this.disconnected = false;
          ioInstances.push(this);
        }
        observe(el) { this.observed.push(el); }
        disconnect() { this.disconnected = true; }
      },
    } : {}),
  };

  return {
    doc,
    win,
    themeMeta,
    schemeMeta,
    skip,
    header,
    themeMode,
    lightBtn,
    darkBtn,
    navToggle,
    nav,
    navLink,
    viewMode,
    humanRadio,
    machineRadio,
    main,
    sec1,
    sec2,
    toc,
    tocLink1,
    tocLink2,
    footer,
    machineView,
    machineText,
    machineError,
    machineStatus,
    returnButton,
    store,
    scrollCalls,
    ioInstances,
    roInstances,
    roCallbacks,
    moInstances,
    mediaListeners,
    flushRaf: () => {
      while (rafQueue.length) rafQueue.shift()();
    },
  };
}

test('pure normalisation, fragment decoding and scroll-spy helpers', () => {
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('sepia'), 'dark');
  assert.equal(normalizeMode('machine'), 'machine');
  assert.equal(normalizeMode('other'), 'human');

  assert.equal(decodeFragment(null), null);
  assert.equal(decodeFragment('/evidence/'), null);
  assert.equal(decodeFragment('#'), null);
  assert.equal(decodeFragment('#sec-1'), 'sec-1');
  assert.equal(decodeFragment('#a%20b'), 'a b');
  assert.equal(decodeFragment('#%E0%A4%A'), '%E0%A4%A');

  assert.equal(measureHeaderThreshold(null), 32);
  assert.equal(measureHeaderThreshold({ getBoundingClientRect: () => ({ bottom: 72 }) }), 104);
  assert.equal(measureHeaderThreshold({ getBoundingClientRect: () => ({ bottom: -20 }) }), 32);

  assert.equal(selectActiveTocTarget([], { scrollY: 0, innerHeight: 800, scrollHeight: 2000 }, 104), -1);
  assert.equal(selectActiveTocTarget([{ top: 300 }, { top: 700 }], { scrollY: 0, innerHeight: 800, scrollHeight: 2000 }, 104), 0);
  assert.equal(selectActiveTocTarget([{ top: -200 }, { top: 90 }, { top: 400 }], { scrollY: 400, innerHeight: 800, scrollHeight: 2000 }, 104), 1);
  assert.equal(selectActiveTocTarget([{ top: -500 }, { top: -100 }, { top: 450 }], { scrollY: 1200, innerHeight: 800, scrollHeight: 2000 }, 104), 2);
  assert.equal(selectActiveTocTarget([{ top: 200 }, { top: 500 }], { scrollY: 0, innerHeight: 800, scrollHeight: 800 }, 104), 0);

  // Unreachable short tail sections (e.g. /privacy/ #ato-canary -> #accessibility) ramp smoothly
  // so every section is reached monotonically without skipping the second-last heading.
  for (const scenario of [
    { docTops: [260, 620, 1080, 1480, 1780, 2020, 2190], innerHeight: 900, scrollHeight: 2600 },
    { docTops: [260, 560, 820, 1010], innerHeight: 900, scrollHeight: 1320 },
    { docTops: [240, 480, 680], innerHeight: 844, scrollHeight: 1080 },
  ]) {
    const maxScroll = scenario.scrollHeight - scenario.innerHeight;
    const seen = [];
    for (let y = 0; y <= maxScroll; y += 8) {
      const idx = selectActiveTocTarget(
        scenario.docTops.map((top) => ({ top: top - y })),
        { scrollY: y, innerHeight: scenario.innerHeight, scrollHeight: scenario.scrollHeight },
        104,
      );
      if (seen.at(-1) !== idx) seen.push(idx);
    }
    const endIdx = selectActiveTocTarget(
      scenario.docTops.map((top) => ({ top: top - maxScroll })),
      { scrollY: maxScroll, innerHeight: scenario.innerHeight, scrollHeight: scenario.scrollHeight },
      104,
    );
    if (seen.at(-1) !== endIdx) seen.push(endIdx);
    assert.deepEqual(seen, scenario.docTops.map((_, i) => i));
  }

  // Above the bottom ramp zone, effectiveThreshold remains the exact header threshold.
  assert.equal(
    selectActiveTocTarget(
      [{ top: 100 }, { top: 250 }, { top: 1950 }, { top: 2150 }],
      { scrollY: 100, innerHeight: 900, scrollHeight: 2600 },
      104,
    ),
    0,
  );
});

test('a late disclosure leaves an active question index in place', () => {
  const { toc, tocLink1, win, doc } = makeHarness();
  toc.classList.add('question-sticky-index');
  toc.scrollTop = 100;
  initTocDisclosure(toc, win, doc);
  assert.equal(toc.querySelector('details'), null);
  toc.scrollTop = 0;
  tocLink1.focus();
  initTocDisclosure(toc, win, doc);
  assert.equal(toc.querySelector('details'), null);
});

test('collectTocEntries and initTocDisclosure handle empty, pre-wrapped and no-heading lists', () => {
  const h = makeHarness();
  const emptyEntries = collectTocEntries(new FakeElement('nav', h.doc), h.doc);
  assert.deepEqual(emptyEntries, []);
  const spyNoop = initTocScrollSpy(new FakeElement('nav', h.doc), h.win, h.doc, h.header);
  assert.equal(spyNoop, null);

  const headingOnlyToc = new FakeElement('nav', h.doc);
  headingOnlyToc.append(new FakeElement('p', h.doc));
  initTocDisclosure(headingOnlyToc, h.win, h.doc);
  assert.equal(headingOnlyToc.querySelector('details'), null);

  const noHeadingToc = new FakeElement('nav', h.doc);
  noHeadingToc.append(new FakeElement('a', h.doc, { href: '#sec-1' }));
  initTocDisclosure(noHeadingToc, { matchMedia: null }, h.doc);
  const details = noHeadingToc.querySelector('details');
  assert.equal(details.open, true);
  assert.equal(details.querySelector('summary').textContent, 'On this page');
  initTocDisclosure(noHeadingToc, h.win, h.doc);
});

test('initViewMode coordinates persistent header, button theme toggle, mobile nav and Machine flow', async () => {
  const h = makeHarness({ readyState: 'loading' });
  initViewMode(h.win, h.doc);
  assert.equal(h.doc.documentElement.dataset.viewMode, 'human');
  assert.equal(h.doc.documentElement.dataset.theme, 'dark');

  h.doc.dispatch('DOMContentLoaded');
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');
  assert.equal(h.tocLink2.getAttribute('aria-current'), null);
  assert.equal(h.ioInstances.length, 1);

  // Desktop-to-mobile TOC disclosure media query toggle.
  h.mediaListeners.find((m) => m.query.includes('56.0625rem')).fn({ matches: false });
  assert.equal(h.toc.querySelector('details').open, false);

  // Clicking non-button element inside .theme-mode is ignored; clicking Light switches theme cleanly with 0 scrollTo calls.
  h.themeMode.dispatch('click', { target: h.themeMode });
  h.themeMode.dispatch('click', { target: h.lightBtn });
  assert.equal(h.doc.documentElement.dataset.theme, 'light');
  assert.equal(h.lightBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(h.darkBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(h.themeMeta.getAttribute('content'), '#e5e4e2');
  assert.equal(h.schemeMeta.getAttribute('content'), 'light');
  assert.deepEqual(h.scrollCalls, []);

  h.navToggle.setAttribute('aria-expanded', 'true');

  // Switch Human -> Machine whilst scrolled: header stays unhidden and non-inert!
  h.win.scrollY = 460;
  h.machineRadio.focus();
  h.viewMode.dispatch('change', { target: h.machineRadio });
  assert.equal(h.machineText.getAttribute('aria-busy'), 'true');
  assert.equal(h.machineStatus.textContent, 'Loading page text…');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(h.header.hidden, false);
  assert.equal(h.header.inert, false);
  assert.equal(h.main.hidden, true);
  assert.equal(h.main.inert, true);
  assert.equal(h.nav.hidden, false);
  assert.equal(h.nav.inert, false);
  assert.equal(h.navToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(h.navToggle.hidden, false);
  assert.equal(h.navToggle.inert, false);
  assert.equal(h.themeMode.hidden, false);
  assert.equal(h.viewMode.inert, false);
  assert.equal(h.machineView.getAttribute('role'), 'main');
  assert.equal(h.doc.activeElement, h.machineRadio);
  assert.equal(h.machineStatus.textContent, 'Page text loaded.');
  assert.equal(h.machineText.getAttribute('aria-busy'), null);
  assert.equal(h.machineText.textContent, '# Evidence\nLine two\n\nAdvice notice\n\nABN 59 834 031 764');
  assert.deepEqual(h.scrollCalls, [0]);

  // Repeated Machine enter skips duplicate fetch; switch back restores Human scrollY.
  h.returnButton.dispatch('click');
  assert.equal(h.main.hidden, false);
  assert.equal(h.main.inert, false);
  assert.equal(h.machineView.getAttribute('role'), null);
  assert.deepEqual(h.scrollCalls, [0, 460]);
  assert.equal(h.doc.activeElement, h.humanRadio);
  assert.equal(h.navToggle.inert, false);

  // Storage event cross-tab sync + storage.clear() null key reset.
  h.win.dispatch('storage', { key: THEME_KEY, newValue: 'dark' });
  assert.equal(h.doc.documentElement.dataset.theme, 'dark');
  h.win.dispatch('storage', { key: VIEW_MODE_KEY, newValue: 'machine' });
  assert.equal(h.doc.documentElement.dataset.viewMode, 'machine');
  h.win.dispatch('storage', { key: null, newValue: null });
  assert.equal(h.doc.documentElement.dataset.viewMode, 'human');
  assert.equal(h.doc.documentElement.dataset.theme, 'dark');

  // Scroll-spy rAF coalescing + resize observer observer refresh when header height changes.
  h.sec1.rect = { top: -300, bottom: 0, height: 300 };
  h.sec2.rect = { top: 80, bottom: 480, height: 400 };
  h.win.dispatch('scroll');
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  assert.equal(h.tocLink1.getAttribute('aria-current'), null);

  h.roCallbacks[0]([{ borderBoxSize: [{ blockSize: 72 }] }]);
  h.roCallbacks[0]([{}]);
  assert.equal(h.ioInstances.length, 1);
  h.header.rect = { top: 0, bottom: 96, height: 96 };
  h.roCallbacks[0]();
  assert.equal(h.ioInstances.length, 2);
  assert.equal(h.ioInstances[0].disconnected, true);

  // Stationary-viewport reflow: #main ResizeObserver updates aria-current without any scroll event.
  assert.equal(h.doc.documentElement.dataset.controlsReady, 'true');
  h.sec1.rect = { top: 40, bottom: 600, height: 560 };
  h.sec2.rect = { top: 620, bottom: 1020, height: 400 };
  h.roCallbacks[1]();
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');
  assert.equal(h.tocLink2.getAttribute('aria-current'), null);

  h.sec1.hidden = true;
  h.roCallbacks[1]();
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  h.sec2.hidden = true;
  h.roCallbacks[1]();
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), null);
  assert.equal(h.tocLink2.getAttribute('aria-current'), null);
  h.sec1.hidden = false;
  h.roCallbacks[1]();
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');

  h.win.dispatch('resize');
  h.flushRaf();
});

test('initViewMode handles 404 unindexed fallback, fetch failure retry, storage errors and no observers', async () => {
  const errHarness = makeHarness({ canonical: '', hasObservers: false });
  errHarness.win.localStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
  };
  errHarness.themeMode.remove();
  errHarness.footer.remove();
  errHarness.navToggle.remove();
  errHarness.win.matchMedia = null;
  errHarness.win.location.pathname = '//evidence/';
  initViewMode(errHarness.win, errHarness.doc);
  errHarness.viewMode.dispatch('change', { target: { value: 'machine' } });
  await Promise.resolve();
  assert.equal(errHarness.machineText.textContent, '# Test Page\n\nSource: https://duguid.com.au/evidence/\n\nHuman body copy');
  // Calling setMode('machine') again when loaded skips refetch.
  errHarness.win.dispatch('storage', { key: VIEW_MODE_KEY, newValue: 'machine' });
  errHarness.win.dispatch('scroll');
  errHarness.win.dispatch('resize');
  assert.equal(errHarness.doc.documentElement.styles.get('--measured-header-height'), '72px');
  assert.equal(errHarness.doc.documentElement.dataset.controlsReady, 'true');

  // Fetch 503 failure path + retry without win.fetch override, plus storage error on theme click and sparse scroll state.
  const failHarness = makeHarness({ hasObservers: false });
  delete failHarness.win.fetch;
  failHarness.win.localStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('denied'); },
  };
  delete failHarness.win.scrollY;
  delete failHarness.win.innerHeight;
  delete failHarness.doc.documentElement.scrollHeight;
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, text: async () => '' });
  try {
    initViewMode(failHarness.win, failHarness.doc);
    failHarness.themeMode.dispatch('click', { target: failHarness.lightBtn });
    assert.equal(failHarness.doc.documentElement.dataset.theme, 'light');
    failHarness.viewMode.dispatch('change', { target: { value: 'machine' } });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(failHarness.machineError.hidden, false);
    assert.match(failHarness.machineStatus.textContent, /could not be loaded/);
    assert.equal(failHarness.machineText.getAttribute('aria-busy'), null);
    assert.equal(failHarness.machineText.hidden, true);
    globalThis.fetch = async () => ({ ok: true, text: async () => 'Recovered text' });
    failHarness.viewMode.dispatch('change', { target: { value: 'machine' } });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(failHarness.machineError.hidden, true);
    assert.equal(failHarness.machineText.textContent, 'Recovered text\n\nAdvice notice\n\nABN 59 834 031 764');
  } finally {
    globalThis.fetch = savedFetch;
  }

  // Sparse documentElement absent branch in sync, and missing #main with ResizeObserver present.
  const emptyDocTocHarness = makeHarness({ hasObservers: false });
  emptyDocTocHarness.doc.documentElement = null;
  initTocScrollSpy(emptyDocTocHarness.toc, { addEventListener: () => 0, matchMedia: null }, emptyDocTocHarness.doc, null);

  const noMainTocHarness = makeHarness({ hasObservers: true });
  noMainTocHarness.main.remove();
  initTocScrollSpy(noMainTocHarness.toc, noMainTocHarness.win, noMainTocHarness.doc, noMainTocHarness.header);

  // Height-neutral internal reflow updates heading-targeted TOC without scrolling or changing #main height.
  const neutralHarness = makeHarness({ hasObservers: true });
  neutralHarness.sec1.remove();
  neutralHarness.sec2.remove();
  const wrap1 = new FakeElement('section', neutralHarness.doc);
  const heading1 = new FakeElement('h2', neutralHarness.doc, { id: 'sec-1' });
  heading1.rect = { top: -40, bottom: 0, height: 40 };
  wrap1.append(heading1);
  const wrap2 = new FakeElement('section', neutralHarness.doc);
  const heading2 = new FakeElement('h2', neutralHarness.doc, { id: 'sec-2' });
  heading2.rect = { top: 80, bottom: 120, height: 40 };
  wrap2.append(heading2);
  neutralHarness.main.rect = { top: 0, bottom: 1200, height: 1200 };
  neutralHarness.main.append(wrap1, wrap2);
  initTocScrollSpy(neutralHarness.toc, neutralHarness.win, neutralHarness.doc, neutralHarness.header);
  assert.deepEqual(
    neutralHarness.roInstances[0].observed,
    [neutralHarness.main, heading1, wrap1, heading2, wrap2],
  );
  assert.equal(neutralHarness.moInstances[0].observed[0].el, neutralHarness.main);
  assert.ok(neutralHarness.moInstances[0].observed.every(({ options }) => !options.subtree && !options.childList));
  neutralHarness.flushRaf();
  assert.equal(neutralHarness.tocLink2.getAttribute('aria-current'), 'location');
  heading2.rect = { top: 380, bottom: 420, height: 40 };
  neutralHarness.roInstances[0].cb();
  assert.equal(neutralHarness.tocLink2.getAttribute('aria-current'), 'location');
  neutralHarness.flushRaf();
  assert.equal(neutralHarness.main.getBoundingClientRect().height, 1200);
  assert.equal(neutralHarness.tocLink1.getAttribute('aria-current'), 'location');
  assert.equal(neutralHarness.tocLink2.getAttribute('aria-current'), null);
  heading2.rect = { top: 80, bottom: 120, height: 40 };
  neutralHarness.moInstances[0].cb();
  neutralHarness.flushRaf();
  assert.equal(neutralHarness.tocLink2.getAttribute('aria-current'), 'location');
  assert.deepEqual(neutralHarness.scrollCalls, []);

  // Targets present when #main is absent (null layoutTarget + null parentElement) still observe targets safely.
  const detachedTargetHarness = makeHarness({ hasObservers: true });
  detachedTargetHarness.main.remove();
  const orphanTarget = new FakeElement('section', detachedTargetHarness.doc, { id: 'sec-1' });
  orphanTarget.parent = null;
  detachedTargetHarness.doc.documentElement.append(orphanTarget);
  initTocScrollSpy(detachedTargetHarness.toc, detachedTargetHarness.win, detachedTargetHarness.doc, detachedTargetHarness.header);
  assert.deepEqual(
    detachedTargetHarness.roInstances[0].observed,
    [orphanTarget, detachedTargetHarness.doc.documentElement],
  );
  assert.equal(detachedTargetHarness.moInstances.length, 0);

  const partialHarness = makeHarness();
  partialHarness.viewMode.addEventListener = () => { throw new Error('listener failure'); };
  assert.throws(() => initViewMode(partialHarness.win, partialHarness.doc), /listener failure/);
  assert.equal(partialHarness.doc.documentElement.dataset.controlsReady, undefined);

  const fallback = makeHarness();
  delete fallback.win.ResizeObserver;
  initViewMode(fallback.win, fallback.doc);
  fallback.header.rect.height = 120;
  fallback.moInstances.at(-1).cb([]);
  assert.equal(fallback.doc.documentElement.styles.get('--measured-header-height'), '120px');

  // Missing DOM shell guard + direct window/document auto-bootstrap guard.
  const sparseDoc = new FakeDocument();
  initViewMode(failHarness.win, sparseDoc);

  const saved = { window: globalThis.window, document: globalThis.document };
  globalThis.window = makeHarness().win;
  globalThis.document = new FakeDocument();
  try {
    await import('../assets/view-mode.mjs?boot=1');
  } finally {
    globalThis.window = saved.window;
    globalThis.document = saved.document;
  }
});

test('initTocScrollSpy honours clicked and hashed TOC targets then releases on manual scroll', () => {
  const h = makeHarness();
  const sec3 = new FakeElement('section', h.doc, { id: 'sec-3' });
  const tocLink3 = new FakeElement('a', h.doc, { href: '#sec-3' });
  h.toc.append(tocLink3);
  h.main.append(sec3);

  // Tail sections sec-2 and sec-3 both sit beyond maxScroll + threshold (1200 + 104 = 1304).
  const docTops = { 'sec-1': 200, 'sec-2': 1550, 'sec-3': 1750 };
  const setScroll = (y) => {
    h.win.scrollY = y;
    h.sec1.rect = { top: docTops['sec-1'] - y, bottom: docTops['sec-1'] - y + 300, height: 300 };
    h.sec2.rect = { top: docTops['sec-2'] - y, bottom: docTops['sec-2'] - y + 180, height: 180 };
    sec3.rect = { top: docTops['sec-3'] - y, bottom: docTops['sec-3'] - y + 180, height: 180 };
  };
  h.win.getComputedStyle = (el) => (
    el === h.doc.documentElement
      ? { scrollPaddingTop: '88px', scrollMarginTop: '0px' }
      : { scrollPaddingTop: '', scrollMarginTop: el === h.sec2 ? '16px' : 'auto' }
  );

  // Initial URL hash matching a TOC target pins it immediately on init.
  h.win.location.hash = '#sec-2';
  setScroll(1200);
  initTocScrollSpy(h.toc, h.win, h.doc, h.header);
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  assert.equal(tocLink3.getAttribute('aria-current'), null);

  // Scrolling away from the settled target clears the pin and restores scroll-spy.
  setScroll(200);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');

  // Modifier clicks, defaultPrevented clicks, and non-TOC clicks are ignored.
  for (const event of [
    { target: h.tocLink2, defaultPrevented: true },
    { target: h.tocLink2, button: 1 },
    { target: h.tocLink2, metaKey: true },
    { target: h.tocLink2, ctrlKey: true },
    { target: h.tocLink2, shiftKey: true },
    { target: h.tocLink2, altKey: true },
    { target: h.toc },
  ]) {
    h.toc.dispatch('click', event);
  }
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');

  // Clicking sec-2 from near the top tracks smooth scrolling toward maxScroll, settles, and releases on scroll up.
  h.toc.dispatch('click', { target: h.tocLink2 });
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(700);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(1200);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  // Small jitter within 4px stays settled; scrolling further away releases pin.
  setScroll(1198);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(1100);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location'); // ramp selects sec-2 here too
  setScroll(1200);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');

  // Interrupting an unsettled smooth scroll by drifting away in small 1-2px increments
  // must not ratchet minDist upward; once total drift exceeds 2px past minDist, pin releases.
  setScroll(100);
  h.win.dispatch('scroll');
  h.flushRaf();
  h.toc.dispatch('click', { target: h.tocLink2 });
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  // Move partway toward target (minDist shrinks from 1100 to 10), staying unsettled (> 4px).
  setScroll(1190);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  // Drift away in 1px steps: +1px and +2px stay pinned without ratcheting, +3px releases.
  setScroll(1189);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(1188);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(1187);
  h.win.dispatch('scroll');
  h.flushRaf();
  // Because pin cleared at 1187 (not ratcheted), scrolling to 1200 now selects sec-3 via scroll-spy.
  setScroll(1200);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');

  // Repeating slow 1px/2px drift from scrollY=100 directly releases pin at 97 -> sec-1.
  setScroll(100);
  h.win.dispatch('scroll');
  h.flushRaf();
  h.toc.dispatch('click', { target: h.tocLink2 });
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(98);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  setScroll(97);
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');

  // hashchange/click to a hidden TOC target clears pin cleanly via pinEntry's hidden-target guard.
  setScroll(1200);
  h.win.location.hash = '#sec-3';
  h.win.dispatch('hashchange');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');
  h.win.location.hash = '#sec-2';
  h.win.dispatch('hashchange');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  h.sec2.hidden = true;
  h.win.dispatch('scroll');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');
  h.toc.dispatch('click', { target: h.tocLink2 });
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');
  h.sec2.hidden = false;
  h.win.location.hash = '#sec-2';
  h.win.dispatch('hashchange');
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  h.win.location.hash = '#top';
  h.win.dispatch('hashchange');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');
  h.win.location.hash = '';
  h.win.dispatch('hashchange');
  h.flushRaf();
  assert.equal(tocLink3.getAttribute('aria-current'), 'location');

  // Sparse window/doc (missing getComputedStyle, scrollY, innerHeight, documentElement) still pins/unpins safely.
  const sparse = makeHarness({ hasObservers: false });
  sparse.doc.documentElement = null;
  delete sparse.win.scrollY;
  delete sparse.win.innerHeight;
  initTocScrollSpy(sparse.toc, sparse.win, sparse.doc, null);
  sparse.toc.dispatch('click', { target: sparse.tocLink2 });
  assert.equal(sparse.tocLink2.getAttribute('aria-current'), 'location');
  sparse.win.dispatch('scroll');
  assert.equal(sparse.tocLink2.getAttribute('aria-current'), 'location');

  // getComputedStyle present with null documentElement or non-numeric scrollPaddingTop falls back to 0.
  sparse.win.getComputedStyle = () => ({ scrollPaddingTop: 'auto', scrollMarginTop: 'auto' });
  sparse.toc.dispatch('click', { target: sparse.tocLink1 });
  assert.equal(sparse.tocLink1.getAttribute('aria-current'), 'location');
  const autoPad = makeHarness({ hasObservers: false });
  autoPad.win.getComputedStyle = () => ({ scrollPaddingTop: 'auto', scrollMarginTop: 'auto' });
  initTocScrollSpy(autoPad.toc, autoPad.win, autoPad.doc, autoPad.header);
  autoPad.toc.dispatch('click', { target: autoPad.tocLink2 });
  assert.equal(autoPad.tocLink2.getAttribute('aria-current'), 'location');
});

test('initTocScrollSpy releases settled pins on stationary resize reflow whilst preserving clamped and in-flight pins', () => {
  // Exact stationary-resize regression: settled pin at #sec-2 releases when resize moves sec-2 away.
  const h = makeHarness();
  h.win.scrollY = 600;
  h.sec1.rect = { top: -400, bottom: -100, height: 300 };
  h.sec2.rect = { top: 0, bottom: 300, height: 300 };
  h.win.location.hash = '#sec-2';
  initTocScrollSpy(h.toc, h.win, h.doc, h.header);
  h.flushRaf();
  assert.equal(h.tocLink2.getAttribute('aria-current'), 'location');
  assert.equal(h.tocLink1.getAttribute('aria-current'), null);

  h.sec2.rect = { top: 280, bottom: 580, height: 300 };
  h.win.dispatch('resize');
  h.flushRaf();
  assert.equal(h.win.scrollY, 600);
  assert.equal(h.tocLink1.getAttribute('aria-current'), 'location');
  assert.equal(h.tocLink2.getAttribute('aria-current'), null);

  // Complementary cases:
  // 1) Settled clamped tail pin stays pinned on resize when nextTargetY stays within 4px of targetY.
  const tail = makeHarness();
  const sec3 = new FakeElement('section', tail.doc, { id: 'sec-3' });
  const tocLink3 = new FakeElement('a', tail.doc, { href: '#sec-3' });
  tail.toc.append(tocLink3);
  tail.main.append(sec3);
  tail.win.scrollY = 1200;
  tail.sec1.rect = { top: -1000, bottom: -700, height: 300 };
  tail.sec2.rect = { top: 350, bottom: 530, height: 180 };
  sec3.rect = { top: 550, bottom: 730, height: 180 };
  tail.win.location.hash = '#sec-2';
  initTocScrollSpy(tail.toc, tail.win, tail.doc, tail.header);
  tail.flushRaf();
  assert.equal(tail.tocLink2.getAttribute('aria-current'), 'location');

  // Target shifts slightly whilst still clamped at maxScroll=1200 (|nextTargetY - targetY| <= 4).
  tail.sec2.rect = { top: 420, bottom: 600, height: 180 };
  tail.win.dispatch('resize');
  tail.flushRaf();
  assert.equal(tail.tocLink2.getAttribute('aria-current'), 'location');

  // 2) Settled pin where nextTargetY moves > 4px but scrollY is still within 4px of nextTargetY stays pinned.
  tail.doc.documentElement.scrollHeight = 2100;
  tail.win.scrollY = 1300;
  tail.win.dispatch('resize');
  tail.flushRaf();
  assert.equal(tail.tocLink2.getAttribute('aria-current'), 'location');

  // 3) Unsettled in-flight pin is NOT cleared by a resize callback mid-scroll.
  const inflight = makeHarness();
  inflight.win.scrollY = 0;
  inflight.sec1.rect = { top: 200, bottom: 500, height: 300 };
  inflight.sec2.rect = { top: 900, bottom: 1300, height: 400 };
  initTocScrollSpy(inflight.toc, inflight.win, inflight.doc, inflight.header);
  inflight.flushRaf();
  assert.equal(inflight.tocLink1.getAttribute('aria-current'), 'location');
  inflight.toc.dispatch('click', { target: inflight.tocLink2 });
  inflight.flushRaf();
  assert.equal(inflight.tocLink2.getAttribute('aria-current'), 'location');
  inflight.sec2.rect = { top: 1050, bottom: 1450, height: 400 };
  inflight.win.dispatch('resize');
  inflight.flushRaf();
  assert.equal(inflight.tocLink2.getAttribute('aria-current'), 'location');
});
