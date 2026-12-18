// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

export const VIEW_MODE_KEY = 'duguid-view-mode';
export const THEME_KEY = 'duguid-theme';

export function normalizeTheme(value) {
  return value === 'light' ? 'light' : 'dark';
}

export function normalizeMode(value) {
  return value === 'machine' ? 'machine' : 'human';
}

export function decodeFragment(href) {
  if (typeof href !== 'string' || !href.startsWith('#') || href.length < 2) return null;
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    return href.slice(1);
  }
}

export function measureHeaderThreshold(header) {
  const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
  return headerBottom + 32;
}

export function selectActiveTocTarget(entries, scrollState, threshold) {
  if (!entries.length) return -1;
  const { scrollY, innerHeight, scrollHeight } = scrollState;
  if (scrollY > 0 && scrollHeight > innerHeight && scrollY + innerHeight >= scrollHeight - 2) {
    return entries.length - 1;
  }
  const maxScroll = Math.max(0, scrollHeight - innerHeight);
  let effectiveThreshold = threshold;
  if (maxScroll > 0) {
    const lastDocTop = scrollY + entries.at(-1).top;
    const overflow = lastDocTop - (maxScroll + threshold);
    if (overflow > 0) {
      const rampSpan = Math.min(maxScroll, Math.max(overflow * 2, innerHeight));
      const rampStart = maxScroll - rampSpan;
      if (scrollY > rampStart) {
        const progress = Math.min(1, (scrollY - rampStart) / rampSpan);
        effectiveThreshold = threshold + overflow * progress;
      }
    }
  }
  let active = 0;
  for (const [index, entry] of entries.entries()) {
    if (entry.top <= effectiveThreshold) active = index;
  }
  return active;
}

export function collectTocEntries(toc, doc) {
  const entries = [];
  for (const link of toc.querySelectorAll('a')) {
    const id = decodeFragment(link.getAttribute('href'));
    if (!id) continue;
    const target = doc.getElementById(id);
    if (!target) continue;
    entries.push({ link, target });
  }
  return entries;
}

export function initTocDisclosure(toc, win, doc) {
  if (toc.querySelector('details')) return;
  // Moving links into a closed disclosure would interrupt a reader already using the index.
  if (toc.scrollTop > 0 || doc.activeElement?.closest('.question-sticky-index') === toc) return;
  const heading = toc.querySelector(':scope > p, :scope > h2');
  const items = [...toc.children].filter((child) => child !== heading);
  if (!items.length) return;
  const details = doc.createElement('details');
  details.className = 'toc-disclosure';
  const summary = doc.createElement('summary');
  summary.textContent = heading ? heading.textContent.trim() : 'On this page';
  const desktop = typeof win.matchMedia === 'function' ? win.matchMedia('(min-width: 56.0625rem)') : null;
  details.open = desktop ? desktop.matches : true;
  if (desktop && typeof desktop.addEventListener === 'function') {
    desktop.addEventListener('change', (event) => { details.open = event.matches; });
  }
  const list = doc.createElement('div');
  list.className = 'toc-disclosure__list';
  list.append(...items);
  if (heading) heading.remove();
  details.append(summary, list);
  toc.append(details);
}

function observeScrollSpyLayout(doc, win, entries, scheduleSync) {
  const layoutTarget = doc.querySelector('#main');
  const nodes = new Set([layoutTarget, ...entries.flatMap((entry) => [entry.target, entry.target.parentElement])].filter(Boolean));
  if (typeof win.ResizeObserver === 'function') {
    const resizeObserver = new win.ResizeObserver(scheduleSync);
    for (const node of nodes) resizeObserver.observe(node);
  }
  if (typeof win.MutationObserver === 'function' && layoutTarget) {
    // Observe visibility changes on headings and their containers, not every calculator edit.
    const observer = new win.MutationObserver(scheduleSync);
    for (const node of nodes) observer.observe(node, { attributeFilter: ['open', 'hidden', 'style', 'class'] });
  }
}

export function initTocScrollSpy(toc, win, doc, header) {
  const entries = collectTocEntries(toc, doc);
  if (!entries.length) return null;
  let activeIndex = -1;
  let rafId = 0;
  let observer = null;
  let observedOffset = -1;
  let pinned = null;

  const targetScrollY = (entry) => {
    const root = doc.documentElement;
    const scrollY = win.scrollY ?? 0;
    const maxScroll = Math.max(0, (root?.scrollHeight ?? 0) - (win.innerHeight ?? 0));
    let offset = 0;
    if (typeof win.getComputedStyle === 'function') {
      if (root) offset += parseFloat(win.getComputedStyle(root).scrollPaddingTop) || 0;
      offset += parseFloat(win.getComputedStyle(entry.target).scrollMarginTop) || 0;
    }
    return Math.max(0, Math.min(maxScroll, scrollY + entry.target.getBoundingClientRect().top - offset));
  };

  const findEntryByHash = (hash) => {
    const id = decodeFragment(hash);
    return id ? entries.find((entry) => entry.target.id === id) ?? null : null;
  };

  const sync = () => {
    rafId = 0;
    const threshold = measureHeaderThreshold(header);
    const visible = entries.filter((entry) => entry.target.getClientRects().length);
    const scrollY = win.scrollY ?? 0;
    if (pinned) {
      if (!visible.includes(pinned.entry)) {
        pinned = null;
      } else if (pinned.settled) {
        const nextTargetY = targetScrollY(pinned.entry);
        if (Math.abs(nextTargetY - pinned.targetY) > 4 && Math.abs(scrollY - nextTargetY) > 4) {
          pinned = null;
        }
      }
    }
    let nextIndex;
    if (pinned) {
      nextIndex = entries.indexOf(pinned.entry);
    } else {
      const current = selectActiveTocTarget(
        visible.map((entry) => ({ top: entry.target.getBoundingClientRect().top })),
        {
          scrollY,
          innerHeight: win.innerHeight ?? 0,
          scrollHeight: doc.documentElement?.scrollHeight ?? 0,
        },
        threshold,
      );
      nextIndex = entries.indexOf(visible.at(current));
    }
    if (nextIndex !== activeIndex) {
      activeIndex = nextIndex;
      for (const [index, entry] of entries.entries()) {
        if (index === activeIndex) entry.link.setAttribute('aria-current', 'location');
        else entry.link.removeAttribute('aria-current');
      }
    }
    return activeIndex;
  };

  const scheduleSync = () => {
    if (rafId) return;
    if (typeof win.requestAnimationFrame === 'function') {
      rafId = win.requestAnimationFrame(sync);
    } else {
      sync();
    }
  };

  const pinEntry = (entry) => {
    if (!entry || !entry.target.getClientRects().length) {
      pinned = null;
    } else {
      const targetY = targetScrollY(entry);
      const dist = Math.abs((win.scrollY ?? 0) - targetY);
      pinned = { entry, targetY, minDist: dist, settled: dist <= 4 };
    }
    scheduleSync();
  };

  const onScroll = () => {
    if (pinned) {
      const dist = Math.abs((win.scrollY ?? 0) - pinned.targetY);
      if (pinned.settled ? dist > 4 : dist > pinned.minDist + 2) {
        pinned = null;
      } else {
        if (dist < pinned.minDist) pinned.minDist = dist;
        if (dist <= 4) pinned.settled = true;
      }
    }
    scheduleSync();
  };

  const observeTargets = () => {
    if (typeof win.IntersectionObserver !== 'function') return;
    const offset = Math.round(measureHeaderThreshold(header));
    if (observer && offset === observedOffset) return;
    if (observer) observer.disconnect();
    observedOffset = offset;
    observer = new win.IntersectionObserver(scheduleSync, {
      rootMargin: `-${offset}px 0px 0px 0px`,
      threshold: [0, 1],
    });
    for (const entry of entries) observer.observe(entry.target);
    const footer = doc.querySelector('.site-footer');
    if (footer) observer.observe(footer);
  };

  const refresh = () => {
    observeTargets();
    scheduleSync();
  };

  observeTargets();
  const initial = findEntryByHash(win.location?.hash);
  if (initial) pinEntry(initial);
  else scheduleSync();
  win.addEventListener('scroll', onScroll, { passive: true });
  win.addEventListener('hashchange', () => pinEntry(findEntryByHash(win.location?.hash)));
  win.addEventListener('resize', refresh, { passive: true });
  toc.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target?.closest?.('a');
    const entry = entries.find((item) => item.link === link);
    if (entry) pinEntry(entry);
  });
  toc.addEventListener('toggle', scheduleSync, true);
  observeScrollSpyLayout(doc, win, entries, scheduleSync);

  return { refresh, sync };
}

function applyThemeTokens(root, themeMeta, schemeMeta, next) {
  const theme = normalizeTheme(next);
  root.dataset.theme = theme;
  if (themeMeta) themeMeta.setAttribute('content', theme === 'light' ? '#e5e4e2' : '#000000');
  if (schemeMeta) schemeMeta.setAttribute('content', theme);
  return theme;
}

function createMachineTextLoader({ win, doc, main, view, canonical }) {
  const text = view.querySelector('.machine-view__text');
  const error = view.querySelector('.machine-view__error');
  const status = view.querySelector('.machine-view__status');
  const source = canonical || `https://duguid.com.au/${win.location.pathname.replace(/^\/+/, '')}`;
  const footerNotes = [...doc.querySelectorAll('.site-footer__inner > p:not(.site-footer__motto)')]
    .map((paragraph) => paragraph.textContent.trim())
    .join('\n\n');
  let loaded = false;

  return async () => {
    if (loaded) return;
    loaded = true;
    error.hidden = true;
    text.hidden = false;
    status.className = 'machine-view__status';
    status.textContent = 'Loading page text…';
    text.setAttribute('aria-busy', 'true');
    try {
      let section;
      if (canonical) {
        // Each indexable page ships its own llms-full.txt entry as index.txt.
        const fetcher = win.fetch ?? fetch;
        const response = await fetcher(new URL('index.txt', win.location.href));
        if (!response.ok) throw new Error('Text unavailable');
        section = (await response.text()).replace(/\r\n/g, '\n');
      }
      // The unindexed 404 page has no entry in llms-full.txt.
      const content = section || `# ${doc.title}\n\nSource: ${source}\n\n${main.textContent.trim()}`;
      text.textContent = footerNotes ? `${content.trim()}\n\n${footerNotes}` : content.trim();
      status.className = 'machine-view__status visually-hidden';
      status.textContent = 'Page text loaded.';
    } catch {
      loaded = false;
      text.hidden = true;
      error.hidden = false;
      status.textContent = 'Page text could not be loaded. Select Human then Machine to try again.';
    } finally {
      text.removeAttribute('aria-busy');
    }
  };
}

function setupHeaderAndTocs(win, doc, header, root) {
  const tocSpyList = [];
  const hasResizeObserver = typeof win.ResizeObserver === 'function';
  let lastHeaderHeight = -1;
  // Anchor destinations must clear the header after text or viewport resizing.
  const measureHeader = (entries) => {
    const entry = Array.isArray(entries) ? entries[0] : null;
    const box = entry && Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : null;
    const height = box ? box.blockSize : header.getBoundingClientRect().height;
    if (height === lastHeaderHeight) return;
    lastHeaderHeight = height;
    root.style.setProperty('--measured-header-height', `${height}px`);
    for (const spy of tocSpyList) spy.refresh();
  };
  if (hasResizeObserver) new win.ResizeObserver(measureHeader).observe(header);
  else win.addEventListener('resize', measureHeader);

  for (const toc of doc.querySelectorAll('.article-toc')) {
    initTocDisclosure(toc, win, doc);
    const spy = initTocScrollSpy(toc, win, doc, header);
    if (spy) tocSpyList.push(spy);
  }
  return { hasResizeObserver, measureHeader };
}

function createThemeSetter(win, state, themeToggle) {
  const { root, themeMeta, schemeMeta } = state;
  const setTheme = (next) => {
    state.theme = applyThemeTokens(root, themeMeta, schemeMeta, next);
    if (!themeToggle) return;
    for (const button of themeToggle.querySelectorAll('[data-theme-value]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeValue === state.theme));
    }
  };
  if (themeToggle) {
    themeToggle.addEventListener('click', (event) => {
      const button = event.target?.closest?.('[data-theme-value]');
      if (!button) return;
      setTheme(button.dataset.themeValue);
      try { win.localStorage.setItem(THEME_KEY, state.theme); } catch { /* Keep the current theme usable. */ }
    });
  }
  return setTheme;
}

function createModeSetter({ win, state, toggle, view, inactiveRegions, loadText, navToggle, measureHeader, hasResizeObserver }) {
  let savedHumanScroll = null;
  const setMode = (next, options = {}) => {
    const prevMode = state.mode;
    state.mode = normalizeMode(next);
    if (options.userSwitch && state.mode === 'machine' && prevMode !== 'machine') {
      savedHumanScroll = win.scrollY ?? 0;
    }
    const isMachine = state.mode === 'machine';
    if (state.root.dataset.viewMode !== state.mode) state.root.dataset.viewMode = state.mode;
    if (view.hidden !== !isMachine) view.hidden = !isMachine;
    for (const element of inactiveRegions) {
      if (element.hidden !== isMachine) element.hidden = isMachine;
      if (element.inert !== isMachine) element.inert = isMachine;
    }
    if (state.mode === 'machine') {
      navToggle?.setAttribute('aria-expanded', 'false');
      view.setAttribute('role', 'main');
      // loadText reports its own failures in the error element.
      void loadText();
    } else {
      view.removeAttribute('role');
    }
    for (const radio of toggle.querySelectorAll('input')) radio.checked = radio.value === state.mode;
    if (!hasResizeObserver) measureHeader();
    if (options.userSwitch && prevMode !== state.mode) {
      if (state.mode === 'machine' && savedHumanScroll) {
        win.scrollTo?.({ top: 0, behavior: 'instant' });
      } else if (state.mode === 'human' && savedHumanScroll !== null) {
        win.scrollTo?.({ top: savedHumanScroll, behavior: 'instant' });
        savedHumanScroll = null;
      }
    }
  };

  const selectMode = (mode) => {
    setMode(mode, { userSwitch: true });
    try { win.localStorage.setItem(VIEW_MODE_KEY, state.mode); } catch { /* Keep the current view usable. */ }
  };
  toggle.addEventListener('change', (event) => selectMode(event.target.value));
  view.querySelector('.machine-view__return').addEventListener('click', () => {
    selectMode('human');
    toggle.querySelector('input[value="human"]').focus({ preventScroll: true });
  });
  return setMode;
}

function setupPageView(win, doc, state) {
  const header = doc.querySelector('.site-header');
  const toggle = doc.querySelector('.view-mode');
  const view = doc.querySelector('#machine-view');
  if (!header || !toggle || !view) return;

  const navToggle = doc.querySelector('.site-nav-toggle');
  const main = doc.querySelector('#main');
  const inactiveRegions = [main, doc.querySelector('.site-footer'), doc.querySelector('.skip-link')].filter(Boolean);
  const loadText = createMachineTextLoader({ win, doc, main, view, canonical: doc.querySelector('link[rel="canonical"]')?.href });
  const { hasResizeObserver, measureHeader } = setupHeaderAndTocs(win, doc, header, state.root);
  if (!hasResizeObserver && navToggle && typeof win.MutationObserver === 'function') {
    new win.MutationObserver(measureHeader).observe(navToggle, { attributeFilter: ['aria-expanded'] });
  }

  const setTheme = createThemeSetter(win, state, doc.querySelector('.theme-mode'));
  const setMode = createModeSetter({ win, state, toggle, view, inactiveRegions, loadText, navToggle, measureHeader, hasResizeObserver });
  win.addEventListener('storage', (event) => {
    if (event.key === VIEW_MODE_KEY || event.key === null) setMode(event.newValue);
    if (event.key === THEME_KEY || event.key === null) setTheme(event.newValue);
  });

  setTheme(state.theme);
  setMode(state.mode);
  state.root.dataset.controlsReady = 'true';
}

export function initViewMode(win, doc) {
  const root = doc.documentElement;
  const themeMeta = doc.querySelector('meta[name="theme-color"]');
  const schemeMeta = doc.querySelector('meta[name="color-scheme"]');
  let mode = 'human';
  let theme = 'dark';
  try {
    mode = normalizeMode(win.localStorage?.getItem(VIEW_MODE_KEY));
    theme = normalizeTheme(win.localStorage?.getItem(THEME_KEY));
  } catch { /* Use defaults when storage is unavailable. */ }
  root.dataset.viewMode = mode;
  theme = applyThemeTokens(root, themeMeta, schemeMeta, theme);
  const state = { root, themeMeta, schemeMeta, mode, theme };
  const setup = () => setupPageView(win, doc, state);

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', setup);
  else setup();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initViewMode(window, document);
}
