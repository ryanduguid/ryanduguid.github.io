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
  let active = 0;
  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index].top <= threshold) active = index;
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

export function initTocScrollSpy(toc, win, doc, header) {
  const entries = collectTocEntries(toc, doc);
  if (!entries.length) return { refresh: () => {}, sync: () => -1 };
  let activeIndex = -1;
  let rafId = 0;
  let observer = null;
  let observedOffset = -1;

  const sync = () => {
    rafId = 0;
    const threshold = measureHeaderThreshold(header);
    const nextIndex = selectActiveTocTarget(
      entries.map((entry) => ({ top: entry.target.getBoundingClientRect().top })),
      {
        scrollY: win.scrollY ?? 0,
        innerHeight: win.innerHeight ?? 0,
        scrollHeight: doc.documentElement?.scrollHeight ?? 0,
      },
      threshold,
    );
    if (nextIndex !== activeIndex) {
      activeIndex = nextIndex;
      for (let index = 0; index < entries.length; index += 1) {
        if (index === activeIndex) entries[index].link.setAttribute('aria-current', 'location');
        else entries[index].link.removeAttribute('aria-current');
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
  sync();
  win.addEventListener('scroll', scheduleSync, { passive: true });
  win.addEventListener('hashchange', scheduleSync);
  win.addEventListener('resize', refresh, { passive: true });
  toc.addEventListener('toggle', sync, true);

  return { refresh, sync };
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

  function applyTheme(next) {
    theme = normalizeTheme(next);
    root.dataset.theme = theme;
    if (themeMeta) themeMeta.setAttribute('content', theme === 'light' ? '#e5e4e2' : '#000000');
    if (schemeMeta) schemeMeta.setAttribute('content', theme);
  }
  applyTheme(theme);

  const setup = () => {
    const header = doc.querySelector('.site-header');
    const toggle = doc.querySelector('.view-mode');
    const view = doc.querySelector('#machine-view');
    if (!header || !toggle || !view) return;

    const themeToggle = doc.querySelector('.theme-mode');
    const nav = doc.querySelector('.site-nav');
    const navToggle = doc.querySelector('.site-nav-toggle');
    const main = doc.querySelector('#main');
    const footer = doc.querySelector('.site-footer');
    const skip = doc.querySelector('.skip-link');
    const inactiveRegions = [main, footer, skip, nav, navToggle].filter(Boolean);
    const text = view.querySelector('.machine-view__text');
    const error = view.querySelector('.machine-view__error');
    const canonical = doc.querySelector('link[rel="canonical"]')?.href;
    const source = canonical || new URL(win.location.pathname, 'https://duguid.com.au').href;
    const footerNotes = [...doc.querySelectorAll('.site-footer__inner > p:not(.site-footer__motto)')]
      .map((paragraph) => paragraph.textContent.trim())
      .join('\n\n');
    const tocSpyList = [];
    const hasResizeObserver = typeof win.ResizeObserver === 'function';
    let loaded = false;
    let navOpen = false;
    let savedHumanScroll = null;

    // Anchor destinations must clear the header after text or viewport resizing.
    const measureHeader = () => {
      root.style.setProperty('--measured-header-height', `${header.getBoundingClientRect().height}px`);
      for (const spy of tocSpyList) spy.refresh();
    };
    if (hasResizeObserver) new win.ResizeObserver(measureHeader).observe(header);
    else win.addEventListener('resize', measureHeader);
    measureHeader();

    function setNavOpen(next) {
      navOpen = Boolean(next);
      if (navOpen) root.dataset.navOpen = 'true';
      else delete root.dataset.navOpen;
      if (navToggle) navToggle.setAttribute('aria-expanded', String(navOpen));
      if (!hasResizeObserver) measureHeader();
    }

    async function loadText() {
      if (loaded) return;
      loaded = true;
      error.hidden = true;
      text.hidden = false;
      text.textContent = 'Loading page text...';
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
      } catch {
        loaded = false;
        text.hidden = true;
        error.hidden = false;
      }
    }

    function setTheme(next) {
      applyTheme(next);
      if (!themeToggle) return;
      for (const button of themeToggle.querySelectorAll('[data-theme-value]')) {
        button.setAttribute('aria-pressed', String(button.dataset.themeValue === theme));
      }
    }

    function setMode(next, options = {}) {
      const prevMode = mode;
      mode = normalizeMode(next);
      if (options.userSwitch && mode === 'machine' && prevMode !== 'machine') {
        savedHumanScroll = win.scrollY ?? 0;
      }
      root.dataset.viewMode = mode;
      view.hidden = mode !== 'machine';
      for (const element of inactiveRegions) {
        element.hidden = mode === 'machine';
        element.inert = mode === 'machine';
      }
      if (mode === 'machine') {
        setNavOpen(false);
        view.setAttribute('role', 'main');
        // loadText reports its own failures in the error element.
        void loadText();
      } else {
        view.removeAttribute('role');
      }
      for (const radio of toggle.querySelectorAll('input')) radio.checked = radio.value === mode;
      if (options.syncHeader) measureHeader();
      if (options.userSwitch && prevMode !== mode) {
        if (mode === 'machine' && savedHumanScroll) {
          win.scrollTo?.({ top: 0, behavior: 'instant' });
        } else if (mode === 'human' && savedHumanScroll !== null) {
          win.scrollTo?.({ top: savedHumanScroll, behavior: 'instant' });
          savedHumanScroll = null;
        }
      }
    }

    toggle.addEventListener('change', (event) => {
      setMode(event.target.value, { syncHeader: !hasResizeObserver, userSwitch: true });
      // Only a user switch moves focus; the load and storage paths must not steal it.
      if (mode === 'machine') view.focus();
      try { win.localStorage.setItem(VIEW_MODE_KEY, mode); } catch { /* Keep the current view usable. */ }
    });

    if (themeToggle) {
      themeToggle.addEventListener('click', (event) => {
        const button = event.target?.closest?.('[data-theme-value]');
        if (!button) return;
        setTheme(button.dataset.themeValue);
        try { win.localStorage.setItem(THEME_KEY, theme); } catch { /* Keep the current theme usable. */ }
      });
    }

    if (navToggle && nav) {
      navToggle.addEventListener('click', () => { setNavOpen(!navOpen); });
      nav.addEventListener('click', (event) => {
        if (navOpen && event.target?.closest?.('a')) setNavOpen(false);
      });
      header.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && navOpen) {
          setNavOpen(false);
          navToggle.focus();
        }
      });
      if (typeof win.matchMedia === 'function') {
        const tabletOrUp = win.matchMedia('(min-width: 40.0625rem)');
        if (typeof tabletOrUp.addEventListener === 'function') {
          tabletOrUp.addEventListener('change', (event) => { if (event.matches) setNavOpen(false); });
        }
      }
    }

    win.addEventListener('storage', (event) => {
      if (event.key === VIEW_MODE_KEY || event.key === null) setMode(event.newValue);
      if (event.key === THEME_KEY || event.key === null) setTheme(event.newValue);
    });

    setTheme(theme);
    setMode(mode);

    for (const toc of doc.querySelectorAll('.article-toc')) {
      initTocDisclosure(toc, win, doc);
      tocSpyList.push(initTocScrollSpy(toc, win, doc, header));
    }
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initViewMode(window, document);
}
